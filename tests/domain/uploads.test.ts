// Regras da fase 5 sem base nem rede: tipo real pela assinatura (ARQ §5.4), plano do multipart,
// contrato HTTP estrito (a chave nunca vem do browser) e regras de origem das rotas /api/files.
import { describe, expect, it } from "vitest";
import { completeUploadSchema, partUrlsSchema, startUploadSchema } from "@/application/storage/upload-contract";
import { failureResponse, isJsonContentType, sameOriginRequest } from "@/app/api/files/_lib/request-rules";
import { ALLOWED_EXTENSIONS } from "@/domain/storage/storage-policy";
import { FILE_TYPES, declaredMimeAcceptable, extensionOf, matchesSignature } from "@/domain/storage/file-type";
import { expectedPartBytes, multipartPlanOf } from "@/domain/storage/upload-plan";

const bytes = (...parts: (number[] | string)[]): Uint8Array => {
  const out: number[] = [];
  for (const p of parts) out.push(...(typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p));
  return Uint8Array.from(out);
};
const ftyp = (major: string, ...compatible: string[]) => {
  const size = 16 + 4 * compatible.length;
  return bytes([0, 0, 0, size], "ftyp", major, [0, 0, 0, 0], ...compatible);
};
const pad = (b: Uint8Array, length = 64) => { const out = new Uint8Array(Math.max(length, b.length)); out.set(b); return out; };

describe("tipo real pelos primeiros bytes (ARQ §5.4)", () => {
  const good: [string, Uint8Array][] = [
    ["mp4", ftyp("isom", "iso2", "mp41")], ["mp4", ftyp("XAVC", "mp42", "iso2")], ["mp4", ftyp("iso6")],
    ["mov", ftyp("qt  ", "qt  ")], ["m4a", ftyp("M4A ", "mp42", "isom")], ["heic", ftyp("heic", "mif1")], ["heic", ftyp("mif1", "heic")],
    ["wav", bytes("RIFF", [0, 0, 0, 0], "WAVE")], ["wav", bytes("RF64", [0xff, 0xff, 0xff, 0xff], "WAVE")], ["wav", bytes("BW64", [0, 0, 0, 0], "WAVE")],
    ["mp3", bytes("ID3", [4, 0, 0, 0, 0, 0, 0])], ["mp3", bytes([0xff, 0xfb, 0x90])],
    ["aac", bytes([0xff, 0xf1, 0x50])], ["aac", bytes([0xff, 0xf9, 0x50])],
    ["jpg", bytes([0xff, 0xd8, 0xff, 0xe0])], ["jpeg", bytes([0xff, 0xd8, 0xff, 0xe1])],
    ["png", bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], ["webp", bytes("RIFF", [0, 0, 0, 0], "WEBP")],
    ["tiff", bytes("II*", [0])], ["tiff", bytes("MM", [0], "*")], ["tiff", bytes("II+", [0])],
    ["pdf", bytes("%PDF-1.7")], ["pdf", pad(bytes([0xef, 0xbb, 0xbf], "\n%PDF-1.4"), 100)],
    ["zip", bytes("PK", [3, 4])], ["zip", bytes("PK", [5, 6])],
    ["mxf", bytes([0x06, 0x0e, 0x2b, 0x34, 0x02, 0x05, 0x01, 0x01, 0x0d, 0x01, 0x02, 0x01, 0x01, 0x02, 0x04, 0x00])],
  ];
  it.each(good)("%s reconhecido", (ext, b) => {
    expect(matchesSignature(ext as never, pad(b))).toBe(true);
  });

  it("aac com etiqueta ID3 antes do ADTS", () => {
    const id3 = bytes("ID3", [4, 0, 0, 0, 0, 0, 20]);
    const b = new Uint8Array(10 + 20 + 4);
    b.set(id3);
    b.set([0xff, 0xf1], 30);
    expect(matchesSignature("aac", b)).toBe(true);
  });

  it("mxf com run-in antes da chave de partição (dentro dos 64 KiB)", () => {
    const b = new Uint8Array(64 * 1024);
    b.set([0x06, 0x0e, 0x2b, 0x34, 0x02, 0x05, 0x01, 0x01, 0x0d, 0x01, 0x02, 0x01, 0x01], 40_000);
    expect(matchesSignature("mxf", b)).toBe(true);
    expect(matchesSignature("mxf", b.subarray(0, 40_000))).toBe(false);
  });

  const bad: [string, Uint8Array][] = [
    ["mp4", ftyp("qt  ")], ["mov", ftyp("isom", "mp42")], ["m4a", ftyp("isom")], ["heic", ftyp("isom")], ["mp4", bytes("moov")],
    ["wav", bytes("RIFF", [0, 0, 0, 0], "AVI ")], ["webp", bytes("RIFF", [0, 0, 0, 0], "WAVE")], ["mp3", bytes("OggS")],
    ["aac", bytes([0xff, 0xfb])], ["jpg", bytes([0x89, 0x50])], ["png", bytes([0xff, 0xd8, 0xff])], ["tiff", bytes("II", [0, 0])],
    ["zip", bytes("MZ")], ["mxf", bytes([0x06, 0x0e, 0x2b, 0x34])], ["pdf", bytes("<html>")],
  ];
  it.each(bad)("%s recusado com outro conteúdo", (ext, b) => {
    expect(matchesSignature(ext as never, pad(b))).toBe(false);
  });

  it("um executável com extensão de imagem ou de vídeo nunca passa", () => {
    const exe = pad(bytes("MZ", [0x90, 0, 3, 0, 0, 0, 4, 0]), 1024);
    for (const ext of ALLOWED_EXTENSIONS) expect(matchesSignature(ext, exe)).toBe(false);
  });

  it("um objecto vazio ou mais curto do que a assinatura não passa", () => {
    for (const ext of ALLOWED_EXTENSIONS) expect(matchesSignature(ext, new Uint8Array())).toBe(false);
  });
});

describe("extensão e MIME declarado", () => {
  it.each([
    ["Master FINAL.MOV", "mov"], ["a.b.c.mp4", "mp4"], ["foto.JpEg", "jpeg"], ["sem", null], [".mp4", null], ["fim.", null], ["x.exe", null], ["x.mp4.exe", null],
  ] as const)("%s → %s", (name, ext) => {
    expect(extensionOf(name)).toBe(ext);
  });

  it("vazio e octet-stream valem sempre; outro tipo não", () => {
    expect(declaredMimeAcceptable("mxf", "")).toBe(true);
    expect(declaredMimeAcceptable("heic", "application/octet-stream")).toBe(true);
    expect(declaredMimeAcceptable("wav", "audio/x-wav")).toBe(true);
    expect(declaredMimeAcceptable("png", "image/png; charset=binary")).toBe(true);
    expect(declaredMimeAcceptable("png", "video/mp4")).toBe(false);
    expect(declaredMimeAcceptable("pdf", "text/html")).toBe(false);
  });

  it("cada tipo aprovado tem MIME e categoria", () => {
    for (const ext of ALLOWED_EXTENSIONS) expect(FILE_TYPES[ext].mime).toMatch(/^[a-z]+\/[a-z0-9.+-]+$/);
  });
});

describe("plano do multipart reconstruído da base", () => {
  it("7 partes de 8 MiB, a última mais pequena", () => {
    const MiB = 1024n * 1024n;
    const plan = multipartPlanOf(48n * MiB + 777n, 8n * MiB);
    expect(plan).toMatchObject({ partCount: 7, lastPartBytes: 777n });
    expect(expectedPartBytes(plan, 1)).toBe(8n * MiB);
    expect(expectedPartBytes(plan, 7)).toBe(777n);
    expect(expectedPartBytes(plan, 8)).toBeNull();
  });
  it("5 GB em partes de 8 MiB: 597 partes, abaixo das 10 000", () => {
    expect(multipartPlanOf(5_000_000_000n, 8n * 1024n * 1024n).partCount).toBe(597);
  });
});

describe("contrato HTTP estrito (a chave nunca vem do browser)", () => {
  const start = { projectId: "proj_12345678", fileName: "a.mp4", sizeBytes: "100", mimeType: "video/mp4" };
  it("aceita o pedido normal", () => {
    expect(startUploadSchema.safeParse(start).success).toBe(true);
  });
  it("aceita uma nova versão de um ficheiro (ST-7.3)", () => {
    expect(startUploadSchema.safeParse({ ...start, replacesFileId: "file_12345678" }).success).toBe(true);
    expect(startUploadSchema.safeParse({ ...start, replacesFileId: null }).success).toBe(true);
  });
  it.each([
    [{ storageKey: "org/outra/files/x" }], [{ key: "org/x/files/y" }], [{ bucket: "versaostudio-backups" }], [{ partSizeBytes: "5242880" }], [{ organizationId: "org_outra000" }],
  ])("campo a mais %o → recusado", (extra) => {
    expect(startUploadSchema.safeParse({ ...start, ...extra }).success).toBe(false);
  });
  it.each([
    [{ sizeBytes: "-1" }], [{ sizeBytes: "1e9" }], [{ sizeBytes: "0" }], [{ projectId: "../../etc" }], [{ fileName: "" }], [{ fileName: "x".repeat(256) }],
    [{ replacesFileId: "../x" }], [{ replacesFileId: 7 }],
  ])("valor inválido %o → recusado", (bad) => {
    expect(startUploadSchema.safeParse({ ...start, ...bad }).success).toBe(false);
  });
  it("lotes de partes: 1 a 20, MD5 em base64, sem campos a mais", () => {
    const part = { partNumber: 1, md5: "1B2M2Y8AsgTpgAmY7PhCfg==" };
    expect(partUrlsSchema.safeParse({ parts: [part] }).success).toBe(true);
    expect(partUrlsSchema.safeParse({ parts: [] }).success).toBe(false);
    expect(partUrlsSchema.safeParse({ parts: Array.from({ length: 21 }, (_, i) => ({ ...part, partNumber: i + 1 })) }).success).toBe(false);
    expect(partUrlsSchema.safeParse({ parts: [{ ...part, md5: "d41d8cd98f00b204e9800998ecf8427e" }] }).success).toBe(false);
    expect(partUrlsSchema.safeParse({ parts: [{ ...part, contentLength: "999" }] }).success).toBe(false);
    expect(partUrlsSchema.safeParse({ parts: [{ ...part, partNumber: 10_001 }] }).success).toBe(false);
  });
  it("SHA-256 em hexadecimal minúsculo", () => {
    expect(completeUploadSchema.safeParse({ sha256: "a".repeat(64) }).success).toBe(true);
    expect(completeUploadSchema.safeParse({ sha256: "A".repeat(64) }).success).toBe(false);
    expect(completeUploadSchema.safeParse({ sha256: "a".repeat(64), etag: "x" }).success).toBe(false);
  });
});

describe("origem dos pedidos às rotas de ficheiros", () => {
  const APP = "https://versaodigitallda.com";
  const h = (init: Record<string, string>) => new Headers(init);
  it("POST da própria aplicação passa", () => {
    expect(sameOriginRequest(h({ origin: APP, "sec-fetch-site": "same-origin" }), APP, "POST")).toBe(true);
  });
  it.each([
    [{ origin: "https://atacante.example", "sec-fetch-site": "cross-site" }], [{ origin: "https://atacante.example" }], [{}], [{ "sec-fetch-site": "same-site", origin: APP }],
    [{ origin: "https://versaodigitallda.com.atacante.example" }], [{ origin: "null" }],
  ])("POST com %o → recusado", (headers) => {
    expect(sameOriginRequest(h(headers), APP, "POST")).toBe(false);
  });
  it("GET sem Origin passa; GET de outro site não", () => {
    expect(sameOriginRequest(h({ "sec-fetch-site": "same-origin" }), APP, "GET")).toBe(true);
    expect(sameOriginRequest(h({}), APP, "GET")).toBe(true);
    expect(sameOriginRequest(h({ "sec-fetch-site": "cross-site" }), APP, "GET")).toBe(false);
  });
  it("só JSON", () => {
    expect(isJsonContentType(h({ "content-type": "application/json; charset=utf-8" }))).toBe(true);
    expect(isJsonContentType(h({ "content-type": "text/plain" }))).toBe(false);
    expect(isJsonContentType(h({ "content-type": "multipart/form-data; boundary=x" }))).toBe(false);
  });
});

describe("recusas em HTTP", () => {
  it.each([
    [{ ok: false, code: "forbidden" }, 403], [{ ok: false, code: "not_found" }, 404], [{ ok: false, code: "unsupported_type", message: "x" }, 415],
    [{ ok: false, code: "too_large", limitBytes: 5_000_000_000n }, 413], [{ ok: false, code: "quota", scope: "PROJECT", limitBytes: 20_000_000_000n, freeBytes: 1_500_000_000n }, 507],
    [{ ok: false, code: "rate_limited", retryAfterSeconds: 9 }, 429], [{ ok: false, code: "incomplete", missingParts: [3] }, 409],
    [{ ok: false, code: "rejected", reason: "r" }, 422], [{ ok: false, code: "unavailable" }, 503],
  ] as const)("%o → %i", (failure, status) => {
    expect(failureResponse(failure).status).toBe(status);
  });
  it("quota: mensagem com o espaço livre, em português", () => {
    expect(failureResponse({ ok: false, code: "quota", scope: "PROJECT", limitBytes: 20_000_000_000n, freeBytes: 1_500_000_000n }).body)
      .toEqual({ error: "quota", message: "Sem espaço na quota do projecto (20 GB): livres 1,5 GB.", limitBytes: "20000000000", freeBytes: "1500000000" });
  });
  it("429 leva Retry-After", () => {
    expect(failureResponse({ ok: false, code: "rate_limited", retryAfterSeconds: 9 }).headers).toEqual({ "Retry-After": "9" });
  });
});
