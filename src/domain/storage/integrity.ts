// Integridade do envio (ADR-016 §2.5). O R2 recusa uma parte cujo Content-MD5 não bate; na
// conclusão, o ETag do objecto tem de ser o que as partes recebidas dão:
//   PUT único  → ETag = MD5 do ficheiro (hex)
//   multipart  → ETag = MD5(MD5 binário da parte 1 ‖ … ‖ parte N) em hex, seguido de "-N"
// (docs.cloudflare.com/r2/objects/multipart-objects, verificado a 2026-11-17).
import { createHash } from "node:crypto";

const MD5_HEX = /^[0-9a-f]{32}$/;
const MD5_BASE64 = /^[A-Za-z0-9+/]{22}==$/;

/** Os ETags chegam entre aspas e por vezes em maiúsculas. */
export function normalizeEtag(etag: string): string {
  return etag.trim().replace(/^W\//, "").replace(/^"|"$/g, "").toLowerCase();
}

export function isMd5Base64(value: string): boolean {
  return MD5_BASE64.test(value);
}

/** Content-MD5 (base64, 16 bytes) → hex, para comparar com ETags. null se não for um MD5. */
export function md5Base64ToHex(value: string): string | null {
  if (!isMd5Base64(value)) return null;
  const hex = Buffer.from(value, "base64").toString("hex");
  return MD5_HEX.test(hex) ? hex : null;
}

/** ETag esperado de um objecto multipart a partir dos ETags (MD5 hex) das partes, por ordem. */
export function compositeEtag(partMd5Hex: readonly string[]): string {
  if (partMd5Hex.length === 0) throw new Error("multipart sem partes");
  const hash = createHash("md5");
  for (const part of partMd5Hex) {
    const hex = normalizeEtag(part);
    if (!MD5_HEX.test(hex)) throw new Error("ETag de parte inválido");
    hash.update(Buffer.from(hex, "hex"));
  }
  return `${hash.digest("hex")}-${partMd5Hex.length}`;
}
