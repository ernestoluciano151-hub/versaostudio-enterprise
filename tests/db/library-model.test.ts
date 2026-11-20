// Fase 7 do armazenamento (ST-7.1 a ST-7.3): regras da biblioteca impostas pela base, migração
// 20261120090000_biblioteca_st7 (docs/migrations/006-biblioteca-st7.md, ADR-021). Os dados entram
// pelo papel da aplicação no contexto da organização, como em produção.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SQLSTATE, connect, id, insert, seedTenant, sqlState, type Tenant } from "./helpers";

let app: pg.Client;
let appB: pg.Client;
let owner: pg.Client;
let A: Tenant;
let B: Tenant;
const now = () => new Date().toISOString();
const MD5 = "9e107d9d372bb6826bd81d3542a419d6";
const SHA = "a".repeat(64);
const completed = { status: "COMPLETED", checksumSha256: SHA, etag: MD5, completedAt: "2026-11-20T09:00:00Z" };

beforeAll(async () => {
  app = await connect("app");
  appB = await connect("app");
  owner = await connect("owner");
  A = await seedTenant(app, `lib-a-${id().slice(0, 6)}`);
  B = await seedTenant(appB, `lib-b-${id().slice(0, 6)}`);
});
afterAll(async () => {
  for (const c of [app, appB, owner]) await c.end();
});

type Row = Record<string, string | number | boolean | null>;

async function newFile(c: pg.Client, t: Tenant, over: Row = {}): Promise<string> {
  const fileId = typeof over.id === "string" ? over.id : id();
  await insert(c, "FileObject", {
    id: fileId, organizationId: t.orgId, projectId: t.projectId, clientId: t.clientId, bucket: "versaostudio-app",
    storageKey: `org/${t.orgId}/files/${fileId}`, fileName: "master.mov", mimeType: "video/quicktime", sizeBytes: "1048576",
    uploadedById: t.ownerUserId, ...completed, ...over,
  });
  return fileId;
}
const update = (c: pg.Client, fileId: string, set: string, params: unknown[] = []) =>
  c.query(`UPDATE "FileObject" SET ${set} WHERE id = $1`, [fileId, ...params]);

async function newProject(c: pg.Client, t: Tenant, clientId = t.clientId): Promise<string> {
  const projectId = id();
  await insert(c, "Project", { id: projectId, organizationId: t.orgId, clientId, code: `P-${projectId.slice(0, 8)}`, name: "Outro", type: "AUDIOVISUAL_PRODUCTION", updatedAt: now() });
  return projectId;
}

/** Corre `work` numa transacção; devolve o SQLSTATE do COMMIT (os triggers adiados correm aí). */
async function inTx(c: pg.Client, work: () => Promise<unknown>): Promise<string> {
  await c.query("BEGIN");
  try {
    await work();
  } catch (error) {
    await c.query("ROLLBACK");
    throw error;
  }
  return sqlState(() => c.query("COMMIT"));
}

describe("ST-7.3: versões", () => {
  it("a primeira é a 1 sem grupo; as seguintes apontam para a primeira com número > 1", async () => {
    const root = await newFile(app, A);
    expect(await sqlState(() => newFile(app, A, { versionOfId: root, version: 2 }))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => newFile(app, A, { versionOfId: root, version: 1 }))).toBe(SQLSTATE.check);
    expect(await sqlState(() => newFile(app, A, { version: 2 }))).toBe(SQLSTATE.check);
  });

  it("o número é único no grupo", async () => {
    const root = await newFile(app, A);
    await newFile(app, A, { versionOfId: root, version: 2 });
    expect(await sqlState(() => newFile(app, A, { versionOfId: root, version: 2 }))).toBe(SQLSTATE.unique);
  });

  it("uma versão aponta para a primeira (não para outra versão) e fica no mesmo projecto", async () => {
    const root = await newFile(app, A);
    const v2 = await newFile(app, A, { versionOfId: root, version: 2 });
    expect(await sqlState(() => newFile(app, A, { versionOfId: v2, version: 3 }))).toBe(SQLSTATE.check);
    const p2 = await newProject(app, A);
    expect(await sqlState(() => newFile(app, A, { versionOfId: root, version: 3, projectId: p2 }))).toBe(SQLSTATE.check);
  });

  it("uma versão não aponta para um ficheiro de outra organização", async () => {
    const theirs = await newFile(appB, B);
    // O trigger das versões corre antes da chave estrangeira e não vê o ficheiro (RLS): recusa ele.
    expect(await sqlState(() => newFile(app, A, { versionOfId: theirs, version: 2 }))).toBe(SQLSTATE.check);
    // Sem o trigger (dono do esquema, sem RLS), a chave estrangeira composta recusaria na mesma.
    await owner.query("BEGIN");
    await owner.query(`ALTER TABLE "FileObject" DISABLE TRIGGER "FileObject_version_check"`);
    expect(await sqlState(() => newFile(owner, A, { versionOfId: theirs, version: 2 }))).toBe(SQLSTATE.foreignKey);
    await owner.query("ROLLBACK");
  });

  it("a versão e o grupo não mudam", async () => {
    const root = await newFile(app, A);
    const v2 = await newFile(app, A, { versionOfId: root, version: 2 });
    expect(await sqlState(() => update(app, v2, `version = 5`))).toBe(SQLSTATE.check);
    const other = await newFile(app, A);
    expect(await sqlState(() => update(app, v2, `"versionOfId" = $2`, [other]))).toBe(SQLSTATE.check);
  });

  it("mover só uma versão é recusado no fim da transacção; mover o grupo inteiro passa", async () => {
    const root = await newFile(app, A);
    const v2 = await newFile(app, A, { versionOfId: root, version: 2 });
    const p2 = await newProject(app, A);
    expect(await inTx(app, () => update(app, root, `"projectId" = $2`, [p2]))).toBe(SQLSTATE.check);
    expect(await inTx(app, async () => {
      await update(app, root, `"projectId" = $2`, [p2]);
      await update(app, v2, `"projectId" = $2`, [p2]);
    })).toBe(SQLSTATE.ok);
    const rows = (await app.query(`SELECT DISTINCT "projectId" FROM "FileObject" WHERE id = ANY($1)`, [[root, v2]])).rows;
    expect(rows).toEqual([{ projectId: p2 }]);
  });
});

describe("ST-7.3: nome", () => {
  it("sem barras nem caracteres de controlo, entre 1 e 255", async () => {
    const f = await newFile(app, A);
    expect(await sqlState(() => update(app, f, `"fileName" = 'Entrevista final (corte 2).mov'`))).toBe(SQLSTATE.ok);
    for (const bad of ["../x.mov", "a/b.mov", "a\\b.mov", "a\nb.mov", "a\u0007b.mov", "", "x".repeat(256)]) {
      expect(await sqlState(() => update(app, f, `"fileName" = $2`, [bad])), JSON.stringify(bad)).toBe(SQLSTATE.check);
    }
  });
});

describe("ST-7.3: eliminação lógica, restauro e eliminação definitiva", () => {
  it("cada passo exige o anterior", async () => {
    const f = await newFile(app, A);
    expect(await sqlState(() => update(app, f, `"purgeAt" = now()`))).toBe(SQLSTATE.check);
    expect(await sqlState(() => update(app, f, `"purgeRequestedAt" = now()`))).toBe(SQLSTATE.check);
    expect(await sqlState(() => update(app, f, `"deletedAt" = now(), "purgedAt" = now()`))).toBe(SQLSTATE.check);
    expect(await sqlState(() => update(app, f, `"deletedAt" = now(), "purgeAt" = now() + interval '30 days'`))).toBe(SQLSTATE.ok);
  });

  it("antes do pedido de eliminação definitiva, restaura-se", async () => {
    const f = await newFile(app, A, { deletedAt: now() });
    expect(await sqlState(() => update(app, f, `"deletedAt" = NULL, "purgeAt" = NULL`))).toBe(SQLSTATE.ok);
  });

  it("depois do pedido, não se restaura nem se desfaz o pedido; o objecto fora do R2 não volta", async () => {
    const f = await newFile(app, A, { deletedAt: now(), purgeAt: now() });
    expect(await sqlState(() => update(app, f, `"purgeRequestedAt" = now()`))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => update(app, f, `"deletedAt" = NULL, "purgeAt" = NULL`))).toBe(SQLSTATE.check);
    expect(await sqlState(() => update(app, f, `"purgeRequestedAt" = NULL`))).toBe(SQLSTATE.check);
    expect(await sqlState(() => update(app, f, `"purgeAt" = now() + interval '1 day'`))).toBe(SQLSTATE.check);
    expect(await sqlState(() => update(app, f, `"purgedAt" = now()`))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => update(app, f, `"purgedAt" = NULL`))).toBe(SQLSTATE.check);
  });

  it("a aplicação nunca apaga linhas de ficheiros nem de categorias", async () => {
    const f = await newFile(app, A);
    expect(await sqlState(() => app.query(`DELETE FROM "FileObject" WHERE id = $1`, [f]))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => app.query(`DELETE FROM "FileCategory" WHERE "organizationId" = $1`, [A.orgId]))).toBe(SQLSTATE.insufficientPrivilege);
  });

  it("o histórico aceita as acções novas", async () => {
    const f = await newFile(app, A);
    for (const action of ["RENAMED", "MOVED", "CATEGORY_CHANGED", "VERSION_ADDED", "RESTORED", "PURGE_REQUESTED", "PURGED"]) {
      expect(await sqlState(() => insert(app, "FileAccessLog", { id: id(), organizationId: A.orgId, fileId: f, userId: A.ownerUserId, action })), action).toBe(SQLSTATE.ok);
    }
  });
});

describe("ST-7.2: categorias iniciais (decisão D5)", () => {
  const SLUGS = ["4k", "6k", "8k", "arquivo", "documentos", "mp4", "podcasts", "prores", "raw", "verticais", "wav"];

  it("cada organização nova nasce com as 11, activas", async () => {
    for (const [c, t] of [[app, A], [appB, B]] as const) {
      const rows = (await c.query(`SELECT slug, "isActive" FROM "FileCategory" WHERE "organizationId" = $1 ORDER BY slug`, [t.orgId])).rows;
      expect(rows.map((r) => r.slug)).toEqual(SLUGS);
      expect(rows.every((r) => r.isActive)).toBe(true);
    }
  });

  it("os nomes são os do plano", async () => {
    const names = (await app.query(`SELECT name FROM "FileCategory" WHERE "organizationId" = $1 ORDER BY name`, [A.orgId])).rows.map((r) => r.name);
    expect(names).toEqual(["4K", "6K", "8K", "Arquivo", "Documentos", "MP4", "Podcasts", "ProRes", "RAW", "Verticais", "WAV"]);
  });

  it("repetir a criação das iniciais não duplica nem repõe uma desactivada", async () => {
    await app.query(`UPDATE "FileCategory" SET "isActive" = false WHERE "organizationId" = $1 AND slug = 'wav'`, [A.orgId]);
    await owner.query(`SELECT file_categories_defaults($1)`, [A.orgId]);
    const r = (await app.query(`SELECT count(*)::int AS n, bool_and("isActive") FILTER (WHERE slug = 'wav') AS wav FROM "FileCategory" WHERE "organizationId" = $1`, [A.orgId])).rows[0];
    expect(r).toEqual({ n: 11, wav: false });
  });

  it("um nome vazio é recusado", async () => {
    expect(await sqlState(() => insert(app, "FileCategory", { id: id(), organizationId: A.orgId, slug: `x-${id().slice(0, 6)}`, name: "   ", updatedAt: now() }))).toBe(SQLSTATE.check);
  });

  it("a aplicação não executa a função das iniciais", async () => {
    expect(await sqlState(() => app.query(`SELECT file_categories_defaults($1)`, [A.orgId]))).toBe(SQLSTATE.insufficientPrivilege);
  });
});

describe("ST-7.1: índices da biblioteca", () => {
  it("pesquisa pelo nome com trigramas e filtro por tipo", async () => {
    const idx = (await owner.query(`SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'FileObject' AND indexname IN ('FileObject_fileName_idx', 'FileObject_organizationId_kind_uploadedAt_idx') ORDER BY 1`)).rows;
    expect(idx.map((r) => r.indexname)).toEqual(["FileObject_fileName_idx", "FileObject_organizationId_kind_uploadedAt_idx"]);
    expect(idx[0].indexdef).toContain("USING gin");
    expect(idx[0].indexdef).toContain("gin_trgm_ops");
  });
});
