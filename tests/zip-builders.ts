// ZIPs construídos byte a byte para os testes do ADR-026 (falha 19). Cada variante liga um dos marcadores
// ZIP64 que o ClamAV 1.4.7 não lê (provado a 21/11 com o clamd dos testes): no cabeçalho local, no
// directório central e no fim do directório. Todos são ZIPs válidos (o `zipfile` do Python lê-os).
import { crc32, deflateRawSync } from "node:zlib";

export interface ZipItem {
  readonly name: string;
  readonly data: Buffer;
  /** 0 = stored, 8 = deflate (omissão), outro = método que o verificador não lê (o conteúdo fica stored). */
  readonly method?: number;
  readonly flags?: number;
  /** Tamanho declarado nos cabeçalhos, quando não é o real (ZIP que mente). */
  readonly declaredSize?: number;
}

export interface ZipOptions {
  /** Tamanhos a 0xFFFFFFFF no cabeçalho local, com o campo extra ZIP64. */
  readonly local64?: boolean;
  /** Tamanhos e offset a 0xFFFFFFFF no directório central, com o campo extra ZIP64. */
  readonly cd64?: boolean;
  /** Fim do directório ZIP64 com o localizador, e o fim normal com 0xFFFF/0xFFFFFFFF. */
  readonly eocd64?: boolean;
  /** Bytes antes do ZIP (auto-extraível). */
  readonly prefix?: Buffer;
}

const u64 = (n: number) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};

export function buildZip(items: readonly ZipItem[], o: ZipOptions = {}): Buffer {
  const prefix = o.prefix ?? Buffer.alloc(0);
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0; // a contar do início do ZIP (sem o prefixo), como os offsets do índice
  for (const e of items) {
    const name = Buffer.from(e.name);
    const method = e.method ?? 8;
    const packed = method === 8 ? deflateRawSync(e.data) : e.data;
    const size = e.declaredSize ?? e.data.length;
    const crc = crc32(e.data);
    const localExtra = o.local64 ? Buffer.concat([Buffer.from([1, 0, 16, 0]), u64(size), u64(packed.length)]) : Buffer.alloc(0);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(o.local64 ? 45 : 20, 4);
    local.writeUInt16LE(e.flags ?? 0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(o.local64 ? 0xffffffff : packed.length, 18);
    local.writeUInt32LE(o.local64 ? 0xffffffff : size, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(localExtra.length, 28);
    const centralExtra = o.cd64 ? Buffer.concat([Buffer.from([1, 0, 24, 0]), u64(size), u64(packed.length), u64(offset)]) : Buffer.alloc(0);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(45, 4);
    central.writeUInt16LE(o.cd64 ? 45 : 20, 6);
    central.writeUInt16LE(e.flags ?? 0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(o.cd64 ? 0xffffffff : packed.length, 20);
    central.writeUInt32LE(o.cd64 ? 0xffffffff : size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(centralExtra.length, 30);
    central.writeUInt32LE(o.cd64 ? 0xffffffff : offset, 42);
    locals.push(local, name, localExtra, packed);
    centrals.push(central, name, centralExtra);
    offset += local.length + name.length + localExtra.length + packed.length;
  }
  const cd = Buffer.concat(centrals);
  const tail: Buffer[] = [];
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  if (o.eocd64) {
    const end64 = Buffer.alloc(56);
    end64.writeUInt32LE(0x06064b50, 0);
    end64.writeBigUInt64LE(44n, 4);
    end64.writeUInt16LE(45, 12);
    end64.writeUInt16LE(45, 14);
    end64.writeBigUInt64LE(BigInt(items.length), 24);
    end64.writeBigUInt64LE(BigInt(items.length), 32);
    end64.writeBigUInt64LE(BigInt(cd.length), 40);
    end64.writeBigUInt64LE(BigInt(offset), 48);
    const locator = Buffer.alloc(20);
    locator.writeUInt32LE(0x07064b50, 0);
    locator.writeBigUInt64LE(BigInt(offset + cd.length), 8);
    locator.writeUInt32LE(1, 16);
    tail.push(end64, locator);
    end.writeUInt16LE(0xffff, 8);
    end.writeUInt16LE(0xffff, 10);
    end.writeUInt32LE(0xffffffff, 12);
    end.writeUInt32LE(0xffffffff, 16);
  } else {
    end.writeUInt16LE(items.length, 8);
    end.writeUInt16LE(items.length, 10);
    end.writeUInt32LE(cd.length, 12);
    end.writeUInt32LE(offset, 16);
  }
  return Buffer.concat([prefix, ...locals, cd, ...tail, end]);
}

/** Um ZIP64 completo (os três marcadores), como o Info-ZIP escreve em fluxo ou com `zip -fz`. */
export function zip64(items: readonly ZipItem[], prefix?: Buffer): Buffer {
  return buildZip(items, { local64: true, cd64: true, eocd64: true, ...(prefix ? { prefix } : {}) });
}
