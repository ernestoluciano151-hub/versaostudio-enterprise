// Fase 8 no bucket real (ST-8.5, ST-8.6): o verificador lê do R2 em fluxo com o token dos ficheiros,
// calcula o SHA-256 e envia ao clamd de produção (assinaturas oficiais). A fila fica em memória (as
// regras da base estão provadas em tests/db/scan-model.test.ts e tests/db/scanner.test.ts); aqui
// prova-se o que só o R2 e o clamd real podem provar:
//   - um ficheiro limpo → CLEAN, com o SHA-256 confirmado;
//   - o EICAR → BLOCKED pela assinatura oficial «Eicar-Test-Signature»;
//   - um SHA-256 declarado errado → CHECKSUM_MISMATCH;
//   - ADR-026: o EICAR num ZIP normal → BLOCKED; num ZIP64 o clamd de produção responde «OK», e o
//     verificador → NOT_SCANNED, nunca CLEAN.
// Corre pelo deploy/checks/r2-real-proof.sh, com o contentor ligado à rede «scan» (CLAMD_HOST).
// Cria 5 objectos pequenos em org/org_r2proof01/files/ e apaga-os no fim.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import type { ScanJob, ScanResultStatus, ScanStore } from "@/application/storage/ports";
import { scanNextFile } from "@/application/storage/scan";
import { ClamdClient } from "@/infra/storage/clamd";
import { R2ObjectStorage } from "@/infra/storage/r2-storage";
import { PRODUCTION_INSPECTION_LIMITS } from "@/application/storage/archive-inspect";
import { NOT_SCANNED_UNOPENED_PREFIX } from "@/domain/storage/scan";
import { buildZip, zip64 } from "../zip-builders";

const env = process.env;
const configured = Boolean(env.R2_FILES_ENDPOINT && env.R2_FILES_BUCKET && env.R2_FILES_ACCESS_KEY_ID && env.R2_FILES_SECRET_ACCESS_KEY && env.CLAMD_HOST);
const ORG = "org_r2proof01";

const storage = new R2ObjectStorage(configured
  ? { endpoint: env.R2_FILES_ENDPOINT!, bucket: env.R2_FILES_BUCKET!, accessKeyId: env.R2_FILES_ACCESS_KEY_ID!, secretAccessKey: env.R2_FILES_SECRET_ACCESS_KEY! }
  : { endpoint: "https://invalido.example", bucket: "nenhum", accessKeyId: "x", secretAccessKey: "x" });

/** O contrato do PrismaScanStore, em memória: uma fila e os resultados gravados. */
class MemoryScanStore implements ScanStore {
  readonly queue: ScanJob[] = [];
  readonly results = new Map<string, { status: ScanResultStatus; result: string | null; sha256Verified: boolean }>();
  async claim() { return this.queue.shift() ?? null; }
  async record(job: ScanJob, status: ScanResultStatus, result: string | null, sha256Verified: boolean) {
    this.results.set(job.fileId, { status, result, sha256Verified });
    return true;
  }
  async fail() { return "retry" as const; }
}

const keys: string[] = [];
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
// O EICAR em dois pedaços, para nenhum antivírus apanhar este ficheiro.
const EICAR = Buffer.from(["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"].join(""), "latin1");

async function put(body: Buffer, declaredSha = sha(body)): Promise<ScanJob> {
  const fileId = `file_${randomUUID()}`;
  const key = `org/${ORG}/files/${fileId}`;
  const contentMd5 = createHash("md5").update(body).digest("base64");
  const url = await storage.presignPut({ key, contentLength: BigInt(body.length), contentMd5, expiresInSeconds: 300 });
  const res = await fetch(url, { method: "PUT", body: new Uint8Array(body), headers: { "content-md5": contentMd5 } });
  expect(res.ok).toBe(true);
  keys.push(key);
  return { fileId, organizationId: ORG, storageKey: key, sizeBytes: BigInt(body.length), checksumSha256: declaredSha, attempts: 1 };
}

afterAll(async () => {
  for (const k of keys) await storage.delete(k).catch(() => undefined);
  for (const k of keys) expect(await storage.head(k)).toBeNull();
});

describe.skipIf(!configured)("R2 real + clamd de produção: verificação (fase 8)", () => {
  it("limpo → CLEAN; EICAR → BLOCKED; SHA-256 errado → CHECKSUM_MISMATCH", async () => {
    const store = new MemoryScanStore();
    const clean = await put(randomBytes(64 * 1024));
    const infected = await put(EICAR);
    const wrong = await put(randomBytes(4096), "0".repeat(64));
    store.queue.push(clean, infected, wrong);
    const deps = {
      store, reader: storage,
      scanner: new ClamdClient({ host: env.CLAMD_HOST!, port: Number(env.CLAMD_PORT ?? "3310") }),
      clock: { now: () => Date.now() },
      archive: PRODUCTION_INSPECTION_LIMITS,
    };
    for (let i = 0; i < 3; i++) expect((await scanNextFile(deps)).kind).toBe("done");
    expect(await scanNextFile(deps)).toEqual({ kind: "idle" });

    expect(store.results.get(clean.fileId)).toEqual({ status: "CLEAN", result: null, sha256Verified: true });
    expect(store.results.get(infected.fileId)).toMatchObject({ status: "BLOCKED", result: expect.stringMatching(/^Eicar-Test-Signature/) });
    expect(store.results.get(wrong.fileId)).toMatchObject({ status: "CHECKSUM_MISMATCH", sha256Verified: false });
  });

  it("ADR-026: EICAR num ZIP → BLOCKED; num ZIP64 o clamd de produção não o vê, e o verificador → NOT_SCANNED", async () => {
    const store = new MemoryScanStore();
    const plain = await put(buildZip([{ name: "eicar.txt", data: EICAR }]));
    const wide = await put(zip64([{ name: "eicar.txt", data: EICAR }]));
    store.queue.push(plain, wide);
    const deps = {
      store, reader: storage,
      scanner: new ClamdClient({ host: env.CLAMD_HOST!, port: Number(env.CLAMD_PORT ?? "3310") }),
      clock: { now: () => Date.now() },
      archive: PRODUCTION_INSPECTION_LIMITS,
    };
    for (let i = 0; i < 2; i++) expect((await scanNextFile(deps)).kind).toBe("done");
    expect(store.results.get(plain.fileId)).toMatchObject({ status: "BLOCKED", result: expect.stringMatching(/^Eicar-Test-Signature/) });
    expect(store.results.get(wide.fileId)).toEqual({ status: "NOT_SCANNED", result: `${NOT_SCANNED_UNOPENED_PREFIX}: formato ZIP64, que o antivírus não lê`, sha256Verified: true });
  });
});
