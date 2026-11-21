// O que o antivírus não consegue abrir por inteiro (ADR-026, falha 19). Corre no verificador depois de
// o clamd responder «OK» e só a ZIPs (incluindo .docx, .xlsx, .jar e auto-extraíveis):
//   1. o índice (directório central), lido do fim do objecto que a primeira leitura guardou;
//   2. uma segunda leitura em fluxo do R2: cada cabeçalho local (o ClamAV também falha com os marcadores
//      ZIP64 só aí) e o conteúdo de cada ficheiro interno, descomprimido e contado, para encontrar ZIPs
//      dentro de ZIPs (verificados da mesma maneira, em memória, até `nestedBufferBytes`).
// Limites iguais aos do clamd.conf. Nada vai ao disco. Uma falha do R2 sobe (o ficheiro volta à fila).
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createInflateRaw } from "node:zlib";
import { CLAMD_ARCHIVE_LIMITS } from "@/domain/storage/scan";
import {
  type ArchiveLimits, LOCAL_HEADER, type ZipEntry, type ZipProblem, isEncrypted, readZipIndex, startsWithLocalHeader,
} from "@/domain/storage/zip-index";

export interface InspectionLimits extends ArchiveLimits {
  /** Bytes do fim do objecto guardados na primeira leitura (o índice tem de caber). */
  readonly tailBytes: number;
  /** Tamanho máximo de um ZIP dentro de um ZIP verificado em memória. */
  readonly nestedBufferBytes: number;
}

/** Produção: os limites do clamd.conf, 4 MiB do fim do objecto e ZIPs internos até 32 MiB (contentor de 256 MiB). */
export const PRODUCTION_INSPECTION_LIMITS: InspectionLimits = { ...CLAMD_ARCHIVE_LIMITS, tailBytes: 4 * 1024 * 1024, nestedBufferBytes: 32 * 1024 * 1024 };

export type ArchiveFinding = { readonly ok: true } | { readonly ok: false; readonly problem: ZipProblem };

export interface ArchiveSource {
  readonly head: Uint8Array;
  readonly tail: Uint8Array;
  readonly tailStart: number;
  /** Abre o objecto do princípio (segunda leitura). */
  open(): Promise<AsyncIterable<Uint8Array>>;
}

const U32_MARK = 0xffffffff;
const OK: ArchiveFinding = { ok: true };

/** Interrompe a leitura quando a decisão já está tomada. */
class Found extends Error {
  constructor(readonly problem: ZipProblem) {
    super(problem);
  }
}

interface Budget {
  files: number;
  bytes: number;
}

export async function inspectArchive(source: ArchiveSource, limits: InspectionLimits): Promise<ArchiveFinding> {
  try {
    await inspectLevel(source, limits, { files: 0, bytes: 0 }, 0);
    return OK;
  } catch (error) {
    if (error instanceof Found) return { ok: false, problem: error.problem };
    if (error instanceof SourceError) throw error.original;
    throw error;
  }
}

async function inspectLevel(source: ArchiveSource, limits: InspectionLimits, budget: Budget, depth: number): Promise<void> {
  const index = readZipIndex(source.tail, source.tailStart, startsWithLocalHeader(source.head), limits);
  if (index.kind === "not_zip") return;
  if (index.kind === "problem") throw new Found(index.problem);
  if (depth > limits.maxDepth) throw new Found("too_deep");
  budget.files += index.entries.length;
  if (budget.files > limits.maxFiles) throw new Found("too_many_entries");
  if (index.entries.length === 0) return;

  const reader = new ByteReader(await source.open());
  try {
    for (const entry of index.entries) await inspectEntry(reader, entry, limits, budget, depth);
  } finally {
    await reader.close();
  }
}

async function inspectEntry(reader: ByteReader, entry: ZipEntry, limits: InspectionLimits, budget: Budget, depth: number): Promise<void> {
  // Ficheiros internos sobrepostos (técnica das «zip bombs»): o mesmo byte contado duas vezes.
  if (reader.position > entry.localOffset) throw new Found("unreadable");
  await reader.skip(entry.localOffset - reader.position);
  const header = await reader.read(30);
  if (!header) throw new Found("unreadable");
  const h = new DataView(header.buffer, header.byteOffset, 30);
  if (h.getUint32(0, true) !== LOCAL_HEADER) throw new Found("unreadable");
  const flags = h.getUint16(6, true);
  const method = h.getUint16(8, true);
  if (h.getUint32(18, true) === U32_MARK || h.getUint32(22, true) === U32_MARK) throw new Found("zip64");
  if (isEncrypted(flags, method)) throw new Found("encrypted");
  if (method !== entry.method) throw new Found("unreadable");
  await reader.skip(h.getUint16(26, true) + h.getUint16(28, true));

  const dataEnd = reader.position + entry.compressedSize;
  const out = { produced: 0, sniff: new Uint8Array(0) as Uint8Array, nested: null as Uint8Array[] | null, nestedBytes: 0 };
  const take = (chunk: Uint8Array) => {
    out.produced += chunk.byteLength;
    budget.bytes += chunk.byteLength;
    if (out.produced > limits.maxFileBytes) throw new Found("member_too_large");
    if (budget.bytes > limits.maxScanBytes) throw new Found("total_too_large");
    if (out.sniff.byteLength < 4) {
      out.sniff = concat([out.sniff, chunk.subarray(0, 4 - out.sniff.byteLength)]);
      if (out.sniff.byteLength === 4 && startsWithLocalHeader(out.sniff)) out.nested = [];
    }
    if (out.nested) {
      out.nestedBytes += chunk.byteLength;
      if (out.nestedBytes > limits.nestedBufferBytes) throw new Found("nested_too_large");
      out.nested.push(chunk.slice());
    }
  };

  const data = reader.take(entry.compressedSize);
  if (method === 0) {
    for await (const chunk of data) take(chunk);
  } else {
    try {
      await pipeline(Readable.from(data), createInflateRaw(), async (inflated: AsyncIterable<Buffer>) => {
        for await (const chunk of inflated) take(chunk);
      });
    } catch (error) {
      if (error instanceof Found || error instanceof SourceError) throw error;
      // Dados comprimidos inválidos ou com bytes a mais: o antivírus também não os lê.
      throw new Found("unreadable");
    }
  }
  if (reader.position > dataEnd) throw new Found("unreadable");
  await reader.skip(dataEnd - reader.position);
  if (out.produced !== entry.uncompressedSize) throw new Found("unreadable");

  if (out.nested) {
    const buffer = concat(out.nested);
    await inspectLevel(
      { head: buffer.subarray(0, 4), tail: buffer, tailStart: 0, open: async () => (async function* () { yield buffer; })() },
      limits, budget, depth + 1,
    );
  }
}

/** Falha da leitura do R2 (não do conteúdo): sobe tal como veio, para o ficheiro voltar à fila. */
class SourceError extends Error {
  constructor(readonly original: unknown) {
    super("falha na leitura do objecto");
  }
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

/** Leitura sequencial de um fluxo de blocos, com a posição absoluta. */
class ByteReader {
  position = 0;
  private buffer: Uint8Array = new Uint8Array(0);
  private readonly it: AsyncIterator<Uint8Array>;
  private done = false;

  constructor(source: AsyncIterable<Uint8Array>) {
    this.it = source[Symbol.asyncIterator]();
  }

  private async fill(): Promise<boolean> {
    if (this.done) return false;
    let next: IteratorResult<Uint8Array>;
    try {
      next = await this.it.next();
    } catch (error) {
      throw new SourceError(error);
    }
    if (next.done) {
      this.done = true;
      return false;
    }
    this.buffer = this.buffer.byteLength === 0 ? next.value : concat([this.buffer, next.value]);
    return true;
  }

  async read(n: number): Promise<Uint8Array | null> {
    while (this.buffer.byteLength < n) if (!(await this.fill())) return null;
    const out = this.buffer.subarray(0, n);
    this.buffer = this.buffer.subarray(n);
    this.position += n;
    return out;
  }

  async skip(n: number): Promise<void> {
    let left = n;
    while (left > 0) {
      if (this.buffer.byteLength === 0 && !(await this.fill())) throw new Found("unreadable");
      const step = Math.min(left, this.buffer.byteLength);
      this.buffer = this.buffer.subarray(step);
      this.position += step;
      left -= step;
    }
  }

  /** Exactamente `n` bytes, em blocos (o fim antes disso é um ZIP truncado). */
  async *take(n: number): AsyncGenerator<Uint8Array> {
    let left = n;
    while (left > 0) {
      if (this.buffer.byteLength === 0 && !(await this.fill())) throw new Found("unreadable");
      const step = Math.min(left, this.buffer.byteLength);
      const out = this.buffer.subarray(0, step);
      this.buffer = this.buffer.subarray(step);
      this.position += step;
      left -= step;
      yield out;
    }
  }

  async close(): Promise<void> {
    if (!this.done) await this.it.return?.();
  }
}
