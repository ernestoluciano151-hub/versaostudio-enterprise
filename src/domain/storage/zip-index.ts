// Índice de um ZIP (ADR-026, falha 19). O ClamAV 1.4.7 não lê ZIP64: basta um marcador ZIP64
// (0xFFFFFFFF num tamanho ou offset do cabeçalho local ou central, 0xFFFF no fim do directório) para
// responder «OK» sem abrir o arquivo, mesmo com o EICAR lá dentro (provado a 21/11 no clamd dos testes
// e com ZIPs do Info-ZIP). Também não decifra ficheiros cifrados. O que o antivírus não consegue abrir
// por inteiro fica «não analisado», nunca CLEAN (decisão do responsável, 21/11).
//
// Regras puras sobre bytes: encontrar o fim do directório, ler o directório central e dizer o que
// impede o antivírus de abrir o arquivo. Sem rede nem Node.

export type ZipProblem =
  | "zip64"
  | "encrypted"
  | "unsupported_method"
  | "member_too_large"
  | "total_too_large"
  | "too_many_entries"
  | "too_deep"
  | "nested_too_large"
  | "index_too_large"
  | "unreadable";

/** Limites do clamd (deploy/clamav/clamd.conf) que o verificador aplica ao que o clamd não abre. */
export interface ArchiveLimits {
  /** MaxFileSize: um ficheiro interno acima disto não é analisado. */
  readonly maxFileBytes: number;
  /** MaxScanSize: total analisado por arquivo. */
  readonly maxScanBytes: number;
  /** MaxFiles. */
  readonly maxFiles: number;
  /** MaxRecursion: arquivos dentro de arquivos. */
  readonly maxDepth: number;
}

export interface ZipEntry {
  readonly flags: number;
  readonly method: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  /** Posição do cabeçalho local no objecto (já com os bytes antes do ZIP, se os houver). */
  readonly localOffset: number;
}

export type ZipIndex =
  | { readonly kind: "not_zip" }
  | { readonly kind: "problem"; readonly problem: ZipProblem }
  | { readonly kind: "zip"; readonly entries: readonly ZipEntry[]; readonly centralStart: number };

export const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_CENTRAL = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const END_SIZE = 22;
const MAX_COMMENT = 0xffff;
const U16_MARK = 0xffff;
const U32_MARK = 0xffffffff;

/** Os 4 primeiros bytes são um cabeçalho local de ZIP? */
export function startsWithLocalHeader(head: Uint8Array): boolean {
  return head.length >= 4 && new DataView(head.buffer, head.byteOffset, 4).getUint32(0, true) === LOCAL_HEADER;
}

/** Cifrado: bit 0 (tradicional), bit 6 (forte) ou método 99 (AES). */
export function isEncrypted(flags: number, method: number): boolean {
  return (flags & 0x0001) !== 0 || (flags & 0x0040) !== 0 || method === 99;
}

/** Só «stored» (0) e «deflate» (8), os que o verificador também lê. */
export function isSupportedMethod(method: number): boolean {
  return method === 0 || method === 8;
}

/**
 * Lê o índice do ZIP a partir do fim do objecto.
 * @param tail os últimos bytes do objecto (o directório central tem de estar todo aqui)
 * @param tailStart posição do primeiro byte de `tail` no objecto
 * @param localHeaderFirst o objecto começa por um cabeçalho local (é um ZIP, mesmo sem índice)
 */
export function readZipIndex(tail: Uint8Array, tailStart: number, localHeaderFirst: boolean, limits: ArchiveLimits): ZipIndex {
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  const end = findEndOfCentral(view);
  if (end === null) return localHeaderFirst ? problem("unreadable") : { kind: "not_zip" };

  const disk = view.getUint16(end + 4, true);
  const centralDisk = view.getUint16(end + 6, true);
  const onDisk = view.getUint16(end + 8, true);
  const count = view.getUint16(end + 10, true);
  const centralSize = view.getUint32(end + 12, true);
  const centralOffset = view.getUint32(end + 16, true);
  if (count === U16_MARK || onDisk === U16_MARK || centralSize === U32_MARK || centralOffset === U32_MARK) return problem("zip64");
  if (end >= 20 && view.getUint32(end - 20, true) === ZIP64_LOCATOR) return problem("zip64");
  if (disk !== 0 || centralDisk !== 0 || onDisk !== count) return problem("unreadable");
  if (count > limits.maxFiles) return problem("too_many_entries");

  const centralAt = end - centralSize; // no buffer
  if (centralAt < 0) return tailStart > 0 ? problem("index_too_large") : problem("unreadable");
  const centralStart = tailStart + centralAt;
  // Bytes antes do ZIP (auto-extraível, lixo à frente): os offsets do índice contam a partir do ZIP.
  const shift = centralStart - centralOffset;
  if (shift < 0) return problem("unreadable");

  const entries: ZipEntry[] = [];
  let total = 0;
  let p = centralAt;
  for (let i = 0; i < count; i++) {
    if (p + 46 > end || view.getUint32(p, true) !== CENTRAL_HEADER) return problem("unreadable");
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const compressedSize = view.getUint32(p + 20, true);
    const uncompressedSize = view.getUint32(p + 24, true);
    const nameLength = view.getUint16(p + 28, true);
    const extraLength = view.getUint16(p + 30, true);
    const commentLength = view.getUint16(p + 32, true);
    const startDisk = view.getUint16(p + 34, true);
    const localOffset = view.getUint32(p + 42, true);
    if (compressedSize === U32_MARK || uncompressedSize === U32_MARK || localOffset === U32_MARK || startDisk === U16_MARK) return problem("zip64");
    if (startDisk !== 0) return problem("unreadable");
    if (isEncrypted(flags, method)) return problem("encrypted");
    if (!isSupportedMethod(method)) return problem("unsupported_method");
    if (uncompressedSize > limits.maxFileBytes) return problem("member_too_large");
    total += uncompressedSize;
    if (total > limits.maxScanBytes) return problem("total_too_large");
    const at = shift + localOffset;
    if (at + 30 + compressedSize > centralStart) return problem("unreadable");
    entries.push({ flags, method, compressedSize, uncompressedSize, localOffset: at });
    p += 46 + nameLength + extraLength + commentLength;
  }
  if (p !== end) return problem("unreadable");
  entries.sort((a, b) => a.localOffset - b.localOffset);
  return { kind: "zip", entries, centralStart };
}

/** O fim do directório central: a última assinatura cujo comentário acaba no fim do objecto. */
function findEndOfCentral(view: DataView): number | null {
  const last = view.byteLength - END_SIZE;
  for (let i = last; i >= 0 && i >= last - MAX_COMMENT; i--) {
    if (view.getUint32(i, true) === END_OF_CENTRAL && i + END_SIZE + view.getUint16(i + 20, true) === view.byteLength) return i;
  }
  return null;
}

function problem(p: ZipProblem): ZipIndex {
  return { kind: "problem", problem: p };
}

/** O que fica gravado no ficheiro (scanResult) e se mostra à equipa, depois do prefixo. */
export const ZIP_PROBLEM_TEXT: Record<ZipProblem, string> = {
  zip64: "formato ZIP64, que o antivírus não lê",
  encrypted: "ficheiro interno cifrado",
  unsupported_method: "compressão que o antivírus não abre",
  member_too_large: "ficheiro interno acima do limite do antivírus",
  total_too_large: "conteúdo acima do limite do antivírus",
  too_many_entries: "ficheiros internos a mais",
  too_deep: "arquivos dentro de arquivos a mais",
  nested_too_large: "arquivo interno grande demais para verificar",
  index_too_large: "índice grande demais para verificar",
  unreadable: "estrutura que não se consegue ler",
};
