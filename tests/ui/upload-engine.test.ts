// Motor de envio (src/app/admin/_upload/engine.ts) sem rede: a leitura e os hashes não podem parar
// os envios. Regressão da falha encontrada com o ficheiro de 4,5 GB (19/11): com leituras que
// resolvem logo, os hashes das 537 partes corriam seguidos e a API (que precisa do ciclo de eventos)
// só respondia no fim; a base desistia da transacção (P2028).
import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { StartUploadResponse } from "@/application/storage/upload-contract";
import { type FileSource, type PartSender, type UploadApi, uploadFile } from "@/app/admin/_upload/engine";

const PART = 1024 * 1024;

function fakeApi(partCount: number, size: number): UploadApi {
  // Cada resposta só chega por um temporizador, como uma resposta de rede.
  const later = <T,>(value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), 1));
  const start: StartUploadResponse = { fileId: "file_12345678", mode: "multipart", sizeBytes: String(size), partSizeBytes: String(PART), partCount };
  return {
    start: () => later(start),
    status: () => later({ fileId: start.fileId, fileName: "x.mp4", status: "UPLOADING", mode: "multipart", sizeBytes: String(size), partSizeBytes: String(PART), partCount, uploadedParts: [] }),
    partUrls: (_, parts) => later({ urls: parts.map((p) => ({ partNumber: p.partNumber, url: `https://r2.example/x?partNumber=${p.partNumber}` })), expiresInSeconds: 900 }),
    complete: () => later({ fileId: start.fileId, status: "COMPLETED", mimeType: "video/mp4" }),
    abort: () => later(undefined),
  };
}

describe("o motor não fica preso nos hashes", () => {
  // A prova é a ordem (a primeira parte sai antes de metade lida), não o tempo: com a cobertura
  // ligada (fase 9, D2), os MD5 de 40 MiB passam dos 5 s por omissão.
  it("a primeira parte sai antes de o ficheiro inteiro estar lido", { timeout: 30_000 }, async () => {
    const partCount = 40;
    const data = randomBytes(partCount * PART);
    const file: FileSource = { name: "x.mp4", size: data.length, type: "", bytes: async (s, e) => data.subarray(s, e), body: (s, e) => data.subarray(s, e) };
    let hashed = 0;
    let hashedAtFirstPut: number | null = null;
    const sender: PartSender = {
      async put(_url, body, contentMd5, onProgress) {
        hashedAtFirstPut ??= hashed;
        expect(createHash("md5").update(body as Uint8Array).digest("base64")).toBe(contentMd5);
        onProgress((body as Uint8Array).length);
      },
    };
    await uploadFile(file, fakeApi(partCount, data.length), sender, {
      target: { projectId: "proj_12345678" }, concurrency: 2, signal: new AbortController().signal,
      onProgress: (p) => { hashed = p.hashedBytes; },
    });
    expect(hashedAtFirstPut).not.toBeNull();
    expect(hashedAtFirstPut!).toBeLessThan(data.length / 2);
  });
});
