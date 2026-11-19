// Tipo de um ficheiro (ADR-016 §2.6, STORAGE-ARCHITECTURE.md §5.4). A extensão do nome escolhe o
// tipo; o MIME declarado pelo browser só tem de ser compatível; o tipo real confirma-se pelos
// primeiros 64 KiB do objecto, antes de COMPLETED. O MIME guardado e servido é sempre o da
// extensão confirmada, nunca o declarado.
import type { AllowedExtension } from "./storage-policy";
import { isAllowedExtension } from "./storage-policy";

export type FileKindName = "PHOTO" | "VIDEO" | "AUDIO" | "DOCUMENT" | "ARCHIVE";

interface TypeInfo {
  readonly mime: string;
  readonly kind: FileKindName;
  /** Outros MIME que os browsers enviam para esta extensão. Vazio e octet-stream valem sempre. */
  readonly aliases: readonly string[];
}

export const FILE_TYPES: Readonly<Record<AllowedExtension, TypeInfo>> = {
  mp4: { mime: "video/mp4", kind: "VIDEO", aliases: [] },
  mov: { mime: "video/quicktime", kind: "VIDEO", aliases: [] },
  mxf: { mime: "application/mxf", kind: "VIDEO", aliases: ["video/mxf"] },
  wav: { mime: "audio/wav", kind: "AUDIO", aliases: ["audio/x-wav", "audio/wave", "audio/vnd.wave"] },
  mp3: { mime: "audio/mpeg", kind: "AUDIO", aliases: ["audio/mp3"] },
  m4a: { mime: "audio/mp4", kind: "AUDIO", aliases: ["audio/x-m4a", "audio/m4a"] },
  aac: { mime: "audio/aac", kind: "AUDIO", aliases: ["audio/x-aac", "audio/aacp"] },
  jpg: { mime: "image/jpeg", kind: "PHOTO", aliases: ["image/jpg", "image/pjpeg"] },
  jpeg: { mime: "image/jpeg", kind: "PHOTO", aliases: ["image/jpg", "image/pjpeg"] },
  png: { mime: "image/png", kind: "PHOTO", aliases: [] },
  webp: { mime: "image/webp", kind: "PHOTO", aliases: [] },
  tiff: { mime: "image/tiff", kind: "PHOTO", aliases: [] },
  heic: { mime: "image/heic", kind: "PHOTO", aliases: ["image/heif"] },
  pdf: { mime: "application/pdf", kind: "DOCUMENT", aliases: [] },
  zip: { mime: "application/zip", kind: "ARCHIVE", aliases: ["application/x-zip-compressed", "application/x-zip", "multipart/x-zip"] },
};

/** Quantos bytes do início do objecto a confirmação lê (ARQ §5.4). */
export const SNIFF_BYTES = 64 * 1024;

/** Extensão aprovada do nome (minúsculas, depois do último ponto), ou null. */
export function extensionOf(fileName: string): AllowedExtension | null {
  const dot = fileName.lastIndexOf(".");
  if (dot <= 0 || dot === fileName.length - 1) return null;
  const ext = fileName.slice(dot + 1).toLowerCase();
  return isAllowedExtension(ext) ? ext : null;
}

/** O MIME que o browser declarou é compatível com a extensão? (mxf e heic chegam muitas vezes vazios.) */
export function declaredMimeAcceptable(ext: AllowedExtension, declared: string): boolean {
  const mime = declared.split(";")[0]!.trim().toLowerCase();
  if (mime === "" || mime === "application/octet-stream") return true;
  const info = FILE_TYPES[ext];
  return mime === info.mime || info.aliases.includes(mime);
}

const ascii = (bytes: Uint8Array, start: number, length: number): string => {
  let out = "";
  for (let i = start; i < start + length && i < bytes.length; i++) out += String.fromCharCode(bytes[i]!);
  return out;
};

const startsWith = (bytes: Uint8Array, signature: readonly number[], offset = 0): boolean =>
  bytes.length >= offset + signature.length && signature.every((b, i) => bytes[offset + i] === b);

/** Marcas do `ftyp` (ISO BMFF): a principal e as compatíveis, dentro da caixa. */
function ftypBrands(bytes: Uint8Array): string[] | null {
  if (bytes.length < 12 || ascii(bytes, 4, 4) !== "ftyp") return null;
  const boxSize = ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0;
  const end = Math.min(bytes.length, boxSize >= 16 ? boxSize : 16);
  const brands = [ascii(bytes, 8, 4)];
  for (let offset = 16; offset + 4 <= end; offset += 4) brands.push(ascii(bytes, offset, 4));
  return brands;
}

const MXF_PARTITION_KEY = [0x06, 0x0e, 0x2b, 0x34, 0x02, 0x05, 0x01, 0x01, 0x0d, 0x01, 0x02, 0x01, 0x01];

function containsAt(bytes: Uint8Array, signature: readonly number[], limit: number): boolean {
  const last = Math.min(bytes.length, limit) - signature.length;
  for (let i = 0; i <= last; i++) {
    if (startsWith(bytes, signature, i)) return true;
  }
  return false;
}

/** Tamanho de uma etiqueta ID3v2 no início (cabeçalho + corpo + rodapé), ou 0. */
function id3Length(bytes: Uint8Array): number {
  if (bytes.length < 10 || ascii(bytes, 0, 3) !== "ID3") return 0;
  const size = ((bytes[6]! & 0x7f) << 21) | ((bytes[7]! & 0x7f) << 14) | ((bytes[8]! & 0x7f) << 7) | (bytes[9]! & 0x7f);
  const footer = (bytes[5]! & 0x10) !== 0 ? 10 : 0;
  return 10 + size + footer;
}

const isAdts = (bytes: Uint8Array, offset: number): boolean =>
  bytes.length >= offset + 2 && bytes[offset] === 0xff && (bytes[offset + 1] === 0xf1 || bytes[offset + 1] === 0xf9);

/**
 * Os primeiros bytes do objecto (até 64 KiB) correspondem à extensão? Tabela de ARQ §5.4. Na
 * dúvida, não: um formato que não se reconhece fica FAILED.
 */
export function matchesSignature(ext: AllowedExtension, bytes: Uint8Array): boolean {
  switch (ext) {
    case "mp4":
    case "mov":
    case "m4a":
    case "heic": {
      const brands = ftypBrands(bytes);
      if (!brands) return false;
      const accept: Record<typeof ext, (brand: string) => boolean> = {
        mov: (b) => b === "qt  ",
        heic: (b) => ["heic", "heix", "mif1", "msf1"].includes(b),
        m4a: (b) => b === "M4A ",
        mp4: (b) => ["isom", "mp41", "mp42", "avc1"].includes(b) || /^iso[0-9a-z]$/.test(b),
      };
      return brands.some(accept[ext]);
    }
    case "wav": {
      const riff = ascii(bytes, 0, 4);
      return (riff === "RIFF" || riff === "RF64" || riff === "BW64") && ascii(bytes, 8, 4) === "WAVE";
    }
    case "mp3":
      return ascii(bytes, 0, 3) === "ID3" || (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0);
    case "aac": {
      if (isAdts(bytes, 0)) return true;
      const skip = id3Length(bytes);
      return skip > 0 && isAdts(bytes, skip);
    }
    case "jpg":
    case "jpeg":
      return startsWith(bytes, [0xff, 0xd8, 0xff]);
    case "png":
      return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "webp":
      return ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP";
    case "tiff":
      return [[0x49, 0x49, 0x2a, 0x00], [0x4d, 0x4d, 0x00, 0x2a], [0x49, 0x49, 0x2b, 0x00], [0x4d, 0x4d, 0x00, 0x2b]].some((s) => startsWith(bytes, s));
    case "pdf":
      return containsAt(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d], 1024);
    case "zip":
      return startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0x50, 0x4b, 0x05, 0x06]);
    case "mxf":
      return containsAt(bytes, MXF_PARTITION_KEY, SNIFF_BYTES);
  }
}
