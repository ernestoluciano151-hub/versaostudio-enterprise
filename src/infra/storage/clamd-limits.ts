import { Readable } from "node:stream";
import { crc32, createDeflateRaw } from "node:zlib";
import { parseClamdReply, type ClamdVerdict } from "@/domain/storage/scan";
import type { ClamdClient } from "./clamd";

// Prova dos limites de tamanho do clamd EM FUNCIONAMENTO (ADR-023 §2.3; falha de 20/11 em
// QUALITY-ASSURANCE.md). O clamd lê o clamd.conf só ao arrancar: o ficheiro do clone pode estar certo e
// o processo a correr com o anterior (20/11: o contentor ficou com o clamd.conf de antes do ADR-023,
// MaxScanSize 4000M). Um ZIP com um ficheiro interno maior que o MaxFileSize tem de dar o alerta de
// tamanho (NOT_SCANNED); com MaxFileSize < MaxScanSize dá «OK» (o ficheiro interno é cortado sem
// alerta). Tem de ser um ZIP: um gzip dá o alerta nas duas configurações (provado a 20/11 no clamd de
// produção), e não distinguiria.

const CHUNK = 8 * 1024 * 1024;
const NAME = Buffer.from("zeros.bin");
const MAX_ZIP32 = 0xffff_ffff;

/**
 * Um ZIP com um ficheiro `zeros.bin` de `bytes` zeros (deflate), gerado em fluxo: ~1 MB por GB, nada
 * em disco nem em memória. Tamanhos e CRC no descritor de dados (bit 3), como um ZIP escrito em fluxo.
 */
export async function* zippedZeros(bytes: number): AsyncIterable<Uint8Array> {
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > MAX_ZIP32) throw new RangeError("tamanho fora do ZIP sem zip64");
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4); // versão necessária
  header.writeUInt16LE(0x0008, 6); // tamanhos e CRC no descritor de dados
  header.writeUInt16LE(8, 8); // deflate
  header.writeUInt16LE(NAME.length, 26);
  yield header;
  yield NAME;

  let crc = 0;
  const zero = Buffer.alloc(CHUNK);
  async function* zeros() {
    for (let left = bytes; left > 0; left -= CHUNK) {
      const part = left >= CHUNK ? zero : zero.subarray(0, left);
      crc = crc32(part, crc);
      yield part;
    }
  }
  let compressed = 0;
  for await (const chunk of Readable.from(zeros()).pipe(createDeflateRaw({ level: 1 }))) {
    compressed += (chunk as Buffer).length;
    yield chunk as Buffer;
  }

  const descriptor = Buffer.alloc(16);
  descriptor.writeUInt32LE(0x08074b50, 0);
  descriptor.writeUInt32LE(crc >>> 0, 4);
  descriptor.writeUInt32LE(compressed, 8);
  descriptor.writeUInt32LE(bytes, 12);
  yield descriptor;

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4); // versão que criou
  central.writeUInt16LE(20, 6); // versão necessária
  central.writeUInt16LE(0x0008, 8);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc >>> 0, 16);
  central.writeUInt32LE(compressed, 20);
  central.writeUInt32LE(bytes, 24);
  central.writeUInt16LE(NAME.length, 28);
  // offset do cabeçalho local: 0 (bytes 42-45 já a zero)
  yield central;
  yield NAME;

  const centralOffset = header.length + NAME.length + compressed + descriptor.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + NAME.length, 12);
  end.writeUInt32LE(centralOffset, 16);
  yield end;
}

/** Envia ao clamd um ZIP com um ficheiro interno de `bytes` e devolve o veredicto. */
export async function probeSizeLimit(clamd: Pick<ClamdClient, "scan">, bytes: number): Promise<ClamdVerdict> {
  return parseClamdReply(await clamd.scan(zippedZeros(bytes)));
}
