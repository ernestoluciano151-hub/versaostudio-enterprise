// Fase 7 no bucket real (D1): a eliminação definitiva tira mesmo o objecto do R2. A base fica num
// registo em memória (as regras da base estão provadas em tests/db/library.test.ts); aqui prova-se o
// que só o R2 pode provar: o token dos ficheiros pode apagar (nenhuma regra de retenção do bucket o
// impede) e um objecto já ausente não é erro (repetir conclui).
//
// Cria 2 objectos pequenos em org/org_r2proof01/files/ e apaga-os. Custo: algumas operações.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import type { PurgeStore } from "@/application/storage/ports";
import { purgeDueFiles } from "@/application/storage/library";
import { R2ObjectStorage } from "@/infra/storage/r2-storage";

const env = process.env;
const configured = Boolean(env.R2_FILES_ENDPOINT && env.R2_FILES_BUCKET && env.R2_FILES_ACCESS_KEY_ID && env.R2_FILES_SECRET_ACCESS_KEY);
const ORG = "org_r2proof01";

const storage = new R2ObjectStorage(configured
  ? { endpoint: env.R2_FILES_ENDPOINT!, bucket: env.R2_FILES_BUCKET!, accessKeyId: env.R2_FILES_ACCESS_KEY_ID!, secretAccessKey: env.R2_FILES_SECRET_ACCESS_KEY! }
  : { endpoint: "https://invalido.example", bucket: "nenhum", accessKeyId: "x", secretAccessKey: "x" });

interface Row { id: string; storageKey: string; purgeAt: Date; requested: boolean; purged: boolean }

/** O contrato do PrismaPurgeStore, em memória. */
class MemoryPurgeStore implements PurgeStore {
  readonly rows: Row[] = [];
  async organizations() { return [ORG]; }
  async due(_: string, now: Date, limit: number) {
    return this.rows.filter((r) => !r.purged && (r.requested || r.purgeAt <= now)).slice(0, limit)
      .map((r) => ({ id: r.id, storageKey: r.storageKey, requested: r.requested }));
  }
  async requestPurge(_: string, id: string, now: Date) {
    const r = this.rows.find((x) => x.id === id);
    if (!r || r.requested || r.purgeAt > now) return false;
    r.requested = true;
    return true;
  }
  async markPurged(_: string, id: string) {
    const r = this.rows.find((x) => x.id === id);
    if (!r || !r.requested || r.purged) return false;
    r.purged = true;
    return true;
  }
}

const store = new MemoryPurgeStore();
const keys: string[] = [];

async function put(): Promise<string> {
  const id = `file_${randomUUID()}`;
  const key = `org/${ORG}/files/${id}`;
  const body = randomBytes(1024);
  const contentMd5 = createHash("md5").update(body).digest("base64");
  const url = await storage.presignPut({ key, contentLength: BigInt(body.length), contentMd5, expiresInSeconds: 300 });
  const res = await fetch(url, { method: "PUT", body: new Uint8Array(body), headers: { "content-md5": contentMd5 } });
  expect(res.ok).toBe(true);
  keys.push(key);
  return key;
}

afterAll(async () => {
  for (const k of keys) await storage.delete(k).catch(() => undefined);
  for (const k of keys) expect(await storage.head(k)).toBeNull();
});

describe.skipIf(!configured)("R2 real: eliminação definitiva (fase 7)", () => {
  it("só o que passou o prazo sai do bucket; repetir não é erro", async () => {
    const due = await put();
    const kept = await put();
    const now = Date.now();
    store.rows.push(
      { id: "due", storageKey: due, purgeAt: new Date(now - 60_000), requested: false, purged: false },
      { id: "kept", storageKey: kept, purgeAt: new Date(now + 86_400_000), requested: false, purged: false },
    );
    const [r] = await purgeDueFiles({ store, storage, clock: { now: () => new Date() } });
    expect(r).toEqual({ organizationId: ORG, purged: 1, failed: 0 });
    expect(await storage.head(due)).toBeNull();
    expect(await storage.head(kept)).not.toBeNull();
    // Um objecto que já não existe: DeleteObject continua a dar sucesso (o R2 responde 204).
    await expect(storage.delete(due)).resolves.toBeUndefined();
  });
});

describe.runIf(!configured)("R2 real: eliminação definitiva", () => {
  it("sem R2_FILES_* não há nada para provar (só corre no servidor)", () => {
    expect(configured).toBe(false);
  });
});
