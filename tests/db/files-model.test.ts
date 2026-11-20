// Modelo dos ficheiros (ST-3.1) e isolamento (ST-3.2): ADR-016, STORAGE-ARCHITECTURE.md §4,
// migração 20261118090000_ficheiros_st3. Os dados entram pelo papel da aplicação, cada organização
// pela sua ligação (contexto da RLS), como em produção. No fim, um teste de mutação mostra que estes
// testes falham se a protecção correspondente for retirada.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SQLSTATE, connect, id, insert, newUser, seedTenant, sqlState, type Tenant } from "./helpers";

let app: pg.Client; // contexto da organização A
let appB: pg.Client; // contexto da organização B
let owner: pg.Client;
let A: Tenant;
let B: Tenant;
const now = () => new Date().toISOString();
const NOT_NULL = "23502";
const MD5 = "9e107d9d372bb6826bd81d3542a419d6";
const SHA = "a".repeat(64);
const MiB = 1024 * 1024;

beforeAll(async () => {
  app = await connect("app");
  appB = await connect("app");
  owner = await connect("owner");
  A = await seedTenant(app, "files-a");
  B = await seedTenant(appB, "files-b");
});
afterAll(async () => {
  for (const c of [app, appB, owner]) await c.end();
});

type Row = Record<string, string | number | boolean | null>;

/** Um ficheiro válido em PENDING, como o início de um upload; `over` muda o que o teste precisa. */
function fileRow(t: Tenant, over: Row = {}): Row {
  const fileId = typeof over.id === "string" ? over.id : id();
  return {
    id: fileId, organizationId: t.orgId, projectId: t.projectId, clientId: t.clientId, bucket: "versaostudio-app",
    storageKey: `org/${t.orgId}/files/${fileId}`, fileName: "master.mov", mimeType: "video/quicktime", sizeBytes: "52428800",
    uploadedById: t.ownerUserId, ...over,
  };
}
const completed: Row = { status: "COMPLETED", checksumSha256: SHA, etag: MD5, completedAt: "2026-11-18T09:00:00Z" };

async function newFile(c: pg.Client, t: Tenant, over: Row = {}): Promise<string> {
  const row = fileRow(t, over);
  await insert(c, "FileObject", row);
  return row.id as string;
}
const update = (c: pg.Client, fileId: string, set: string, params: unknown[] = []) =>
  c.query(`UPDATE "FileObject" SET ${set} WHERE id = $1`, [fileId, ...params]);

async function newProject(c: pg.Client, t: Tenant, clientId = t.clientId): Promise<string> {
  const projectId = id();
  await insert(c, "Project", { id: projectId, organizationId: t.orgId, clientId, code: `P-${projectId.slice(0, 8)}`, name: "Outro", type: "AUDIOVISUAL_PRODUCTION", updatedAt: now() });
  return projectId;
}
async function newClient(c: pg.Client, t: Tenant): Promise<string> {
  const clientId = id();
  await insert(c, "Client", { id: clientId, organizationId: t.orgId, name: "Outro cliente", email: `outro-${clientId}@exemplo.ao`, updatedAt: now() });
  return clientId;
}
async function newDeliverable(c: pg.Client, t: Tenant, projectId = t.projectId): Promise<string> {
  const d = id();
  await insert(c, "Deliverable", { id: d, organizationId: t.orgId, projectId, title: "Master", updatedAt: now() });
  return d;
}
async function newCategory(c: pg.Client, t: Tenant, slug = `cat-${id().slice(0, 8)}`): Promise<string> {
  const categoryId = id();
  await insert(c, "FileCategory", { id: categoryId, organizationId: t.orgId, slug, name: "ProRes 4K", updatedAt: now() });
  return categoryId;
}

describe("ST-3.1: um ficheiro novo", () => {
  it("nasce PENDING, versão 1, classe STANDARD, com projecto, cliente e autor", async () => {
    const f = await newFile(app, A);
    const r = (await app.query('SELECT status, version, "storageClass", "projectId", "clientId", "uploadedById" FROM "FileObject" WHERE id = $1', [f])).rows[0];
    expect(r).toEqual({ status: "PENDING", version: 1, storageClass: "STANDARD", projectId: A.projectId, clientId: A.clientId, uploadedById: A.ownerUserId });
  });

  it("sem projecto ou sem cliente é recusado", async () => {
    expect(await sqlState(() => newFile(app, A, { projectId: null }))).toBe(NOT_NULL);
    expect(await sqlState(() => newFile(app, A, { clientId: null }))).toBe(NOT_NULL);
  });

  it("a chave é sempre org/{organização}/files/{id}: outra forma, outro id ou outra organização são recusados", async () => {
    const f = id();
    expect(await sqlState(() => newFile(app, A, { id: f, storageKey: `org/${A.orgId}/files/${id()}` }))).toBe(SQLSTATE.check);
    expect(await sqlState(() => newFile(app, A, { id: f, storageKey: `org/${B.orgId}/files/${f}` }))).toBe(SQLSTATE.check);
    expect(await sqlState(() => newFile(app, A, { id: f, storageKey: `org/${A.orgId}/projects/${A.projectId}/master.mov` }))).toBe(SQLSTATE.check);
    expect(await sqlState(() => newFile(app, A, { id: f }))).toBe(SQLSTATE.ok);
  });

  it("COMPLETED exige SHA-256 declarado, ETag e data de conclusão; a data só existe em COMPLETED", async () => {
    for (const missing of ["checksumSha256", "etag", "completedAt"]) {
      expect(await sqlState(() => newFile(app, A, { ...completed, [missing]: null })), missing).toBe(SQLSTATE.check);
    }
    expect(await sqlState(() => newFile(app, A, completed))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => newFile(app, A, { completedAt: "2026-11-18T09:00:00Z" }))).toBe(SQLSTATE.check);
  });

  it("ETag: MD5 em minúsculas, sem aspas, com «-N» de 1 a 10 000 partes", async () => {
    for (const etag of [`"${MD5}"`, MD5.toUpperCase(), `${MD5}-0`, `${MD5}-100000`, "abc"]) {
      expect(await sqlState(() => newFile(app, A, { ...completed, etag })), etag).toBe(SQLSTATE.check);
    }
    for (const etag of [MD5, `${MD5}-1`, `${MD5}-597`, `${MD5}-10000`]) {
      expect(await sqlState(() => newFile(app, A, { ...completed, etag })), etag).toBe(SQLSTATE.ok);
    }
  });

  it("parte de 8 a 64 MiB; um multipart tem sempre o tamanho da parte; versão ≥ 1", async () => {
    expect(await sqlState(() => newFile(app, A, { partSizeBytes: 5 * MiB }))).toBe(SQLSTATE.check);
    expect(await sqlState(() => newFile(app, A, { partSizeBytes: 128 * MiB }))).toBe(SQLSTATE.check);
    expect(await sqlState(() => newFile(app, A, { multipartUploadId: "upl-1" }))).toBe(SQLSTATE.check);
    expect(await sqlState(() => newFile(app, A, { multipartUploadId: "upl-1", partSizeBytes: 8 * MiB }))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => newFile(app, A, { version: 0 }))).toBe(SQLSTATE.check);
  });

  it("FileAccessLog aceita os eventos de upload e de recusa, com motivo curto e sem assinatura", async () => {
    const f = await newFile(app, A);
    const log = (action: string, reason: string | null) =>
      insert(app, "FileAccessLog", { id: id(), organizationId: A.orgId, fileId: f, userId: A.ownerUserId, action, reason });
    for (const action of ["UPLOAD_STARTED", "UPLOAD_COMPLETED", "UPLOAD_ABORTED", "UPLOAD_REJECTED", "ACCESS_DENIED"]) {
      expect(await sqlState(() => log(action, action === "UPLOAD_REJECTED" ? "tamanho diferente do declarado" : null)), action).toBe(SQLSTATE.ok);
    }
    expect(await sqlState(() => log("UPLOAD_REJECTED", "x".repeat(201)))).toBe(SQLSTATE.check);
    expect(await sqlState(() => log("ACCESS_DENIED", "https://x.r2.cloudflarestorage.com/k?X-Amz-Signature=abc"))).toBe(SQLSTATE.check);
    expect(await sqlState(() => log("ACCESS_DENIED", "x-amz-credential=AKIA"))).toBe(SQLSTATE.check);
  });
});

describe("ST-3.1: estados e campos imutáveis (trigger)", () => {
  it("PENDING → UPLOADING → COMPLETED; PENDING → COMPLETED (envio único)", async () => {
    const f = await newFile(app, A, { multipartUploadId: "upl", partSizeBytes: 8 * MiB });
    expect(await sqlState(() => update(app, f, `status = 'UPLOADING'`))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => update(app, f, `status = 'COMPLETED', "checksumSha256" = $2, etag = $3, "completedAt" = now()`, [SHA, `${MD5}-7`]))).toBe(SQLSTATE.ok);
    const g = await newFile(app, A);
    expect(await sqlState(() => update(app, g, `status = 'COMPLETED', "checksumSha256" = $2, etag = $3, "completedAt" = now()`, [SHA, MD5]))).toBe(SQLSTATE.ok);
  });

  it("COMPLETED, ABORTED e FAILED são finais; UPLOADING não volta a PENDING", async () => {
    const back = [
      ["COMPLETED", "UPLOADING"], ["COMPLETED", "FAILED"], ["ABORTED", "UPLOADING"], ["ABORTED", "COMPLETED"],
      ["FAILED", "PENDING"], ["FAILED", "COMPLETED"], ["UPLOADING", "PENDING"],
    ];
    for (const [from, to] of back) {
      const f = await newFile(app, A, from === "COMPLETED" ? completed : { status: from! });
      const extra = to === "COMPLETED" ? `, "checksumSha256" = '${SHA}', etag = '${MD5}', "completedAt" = now()` : "";
      expect(await sqlState(() => update(app, f, `status = '${to}'${extra}`)), `${from} → ${to}`).toBe(SQLSTATE.check);
    }
  });

  it("chave, bucket, tamanho, parte e autor não mudam; o id do multipart só se define uma vez", async () => {
    const f = await newFile(app, A, { partSizeBytes: 8 * MiB });
    const other = await newUser(owner, "files-outro");
    for (const [set, params] of [
      [`"storageKey" = $2`, [`org/${A.orgId}/files/${id()}`]],
      [`bucket = 'outro'`, []],
      [`"sizeBytes" = 1`, []],
      [`"partSizeBytes" = $2`, [16 * MiB]],
      [`"uploadedById" = $2`, [other]],
      [`"uploadedAt" = now() - interval '1 day'`, []],
    ] as const) {
      expect(await sqlState(() => update(app, f, set, [...params])), set).toBe(SQLSTATE.check);
    }
    expect(await sqlState(() => update(app, f, `"multipartUploadId" = 'upl-1'`))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => update(app, f, `"multipartUploadId" = 'upl-2'`))).toBe(SQLSTATE.check);
  });

  it("concluído: ETag, SHA-256 e data não mudam; um objecto eliminado do R2 não volta", async () => {
    const f = await newFile(app, A, completed);
    expect(await sqlState(() => update(app, f, `etag = $2`, [`${MD5}-2`]))).toBe(SQLSTATE.check);
    expect(await sqlState(() => update(app, f, `"checksumSha256" = $2`, ["b".repeat(64)]))).toBe(SQLSTATE.check);
    expect(await sqlState(() => update(app, f, `"completedAt" = now()`))).toBe(SQLSTATE.check);
    // Desde a fase 7 (migração 20261120090000) a saída do R2 exige a eliminação lógica e o pedido.
    expect(await sqlState(() => update(app, f, `"deletedAt" = now(), "purgeRequestedAt" = now(), "purgedAt" = now()`))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => update(app, f, `"purgedAt" = NULL`))).toBe(SQLSTATE.check);
  });

  it("concluído: mudar de projecto, entregável, categoria e nome, eliminar e reter continuam possíveis", async () => {
    const f = await newFile(app, A, completed);
    const p2 = await newProject(app, A);
    const d2 = await newDeliverable(app, A, p2);
    const cat = await newCategory(app, A);
    expect(await sqlState(() => update(app, f, `"projectId" = $2, "deliverableId" = $3, "categoryId" = $4, "fileName" = 'final.mov'`, [p2, d2, cat]))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => update(app, f, `"deletedAt" = now(), "purgeAt" = now() + interval '30 days', "storageClass" = 'INFREQUENT_ACCESS'`))).toBe(SQLSTATE.ok);
  });
});

describe("ST-3.2: referências — nada aponta para outra organização nem para o projecto errado", () => {
  it("projecto de outra organização: recusado", async () => {
    expect(await sqlState(() => newFile(appB, B, { projectId: A.projectId, clientId: A.clientId }))).toBe(SQLSTATE.foreignKey);
  });

  it("o cliente é sempre o do projecto, mesmo dentro da organização", async () => {
    const other = await newClient(app, A);
    expect(await sqlState(() => newFile(app, A, { clientId: other }))).toBe(SQLSTATE.foreignKey);
  });

  it("entregável de outro projecto (mesma organização) ou de outra organização: recusado", async () => {
    const p2 = await newProject(app, A);
    const dOtherProject = await newDeliverable(app, A, p2);
    const dB = await newDeliverable(appB, B);
    expect(await sqlState(() => newFile(app, A, { deliverableId: dOtherProject }))).toBe(SQLSTATE.foreignKey);
    expect(await sqlState(() => newFile(app, A, { deliverableId: dB }))).toBe(SQLSTATE.foreignKey);
    const own = await newDeliverable(app, A);
    expect(await sqlState(() => newFile(app, A, { deliverableId: own }))).toBe(SQLSTATE.ok);
  });

  it("mudar o ficheiro para outro projecto sem trocar o cliente, ou deixar o entregável no projecto antigo: recusado", async () => {
    const otherClient = await newClient(app, A);
    const p2 = await newProject(app, A, otherClient);
    const f = await newFile(app, A, { deliverableId: await newDeliverable(app, A) });
    expect(await sqlState(() => update(app, f, `"projectId" = $2, "deliverableId" = NULL`, [p2]))).toBe(SQLSTATE.foreignKey);
    expect(await sqlState(() => update(app, f, `"projectId" = $2, "clientId" = $3`, [p2, otherClient]))).toBe(SQLSTATE.foreignKey);
    expect(await sqlState(() => update(app, f, `"projectId" = $2, "clientId" = $3, "deliverableId" = NULL`, [p2, otherClient]))).toBe(SQLSTATE.ok);
  });

  it("categoria de outra organização ou autor inexistente: recusado", async () => {
    const catB = await newCategory(appB, B);
    expect(await sqlState(() => newFile(app, A, { categoryId: catB }))).toBe(SQLSTATE.foreignKey);
    expect(await sqlState(() => newFile(app, A, { uploadedById: id() }))).toBe(SQLSTATE.foreignKey);
    const own = await newCategory(app, A);
    expect(await sqlState(() => newFile(app, A, { categoryId: own }))).toBe(SQLSTATE.ok);
  });

  it("apagar projecto, entregável ou categoria com ficheiros, ou trocar o cliente do projecto: recusado", async () => {
    // Projecto só com o ficheiro (sem entregável, que também o prenderia): prova a FK do ficheiro.
    const p = await newProject(app, A);
    const cat = await newCategory(app, A);
    await newFile(app, A, { projectId: p, categoryId: cat });
    const d = await newDeliverable(app, A);
    await newFile(app, A, { deliverableId: d });
    const other = await newClient(app, A);
    expect(await sqlState(() => app.query('DELETE FROM "Deliverable" WHERE id = $1', [d]))).toBe(SQLSTATE.foreignKey);
    // Desde a fase 7 a aplicação nem tem DELETE nas categorias; o dono do esquema esbarra na FK.
    expect(await sqlState(() => app.query('DELETE FROM "FileCategory" WHERE id = $1', [cat]))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => owner.query('DELETE FROM "FileCategory" WHERE id = $1', [cat]))).toBe(SQLSTATE.foreignKey);
    expect(await sqlState(() => app.query('DELETE FROM "Project" WHERE id = $1', [p]))).toBe(SQLSTATE.foreignKey);
    expect(await sqlState(() => app.query('UPDATE "Project" SET "clientId" = $2 WHERE id = $1', [p, other]))).toBe(SQLSTATE.foreignKey);
  });

  it("categorias: identificador curto, nome legível, único por organização", async () => {
    const cat = (c: pg.Client, t: Tenant, slug: string, name = "RAW") =>
      insert(c, "FileCategory", { id: id(), organizationId: t.orgId, slug, name, updatedAt: now() });
    for (const slug of ["ProRes", "4k pro", "-raw", "raw-", "a".repeat(65)]) expect(await sqlState(() => cat(app, A, slug)), slug).toBe(SQLSTATE.check);
    expect(await sqlState(() => cat(app, A, "raw", "   "))).toBe(SQLSTATE.check);
    expect(await sqlState(() => cat(app, A, "prores-4k"))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => cat(app, A, "prores-4k"))).toBe(SQLSTATE.unique);
    expect(await sqlState(() => cat(appB, B, "prores-4k"))).toBe(SQLSTATE.ok);
  });
});

describe("ST-3.2: Row-Level Security nos ficheiros e nas categorias", () => {
  const count = async (c: pg.Client, table: string): Promise<number> => Number((await c.query(`SELECT count(*) AS n FROM "${table}"`)).rows[0].n);
  const orgs = async (c: pg.Client, table: string): Promise<string[]> =>
    (await c.query<{ o: string }>(`SELECT DISTINCT "organizationId" AS o FROM "${table}"`)).rows.map((r) => r.o);

  it("cada organização só vê o seu, mesmo sem filtro; pedir um id de B a partir de A devolve vazio", async () => {
    const fB = await newFile(appB, B);
    const catB = await newCategory(appB, B);
    await newFile(app, A);
    await newCategory(app, A);
    for (const table of ["FileObject", "FileCategory"]) {
      expect(await orgs(app, table), table).toEqual([A.orgId]);
      expect(await orgs(appB, table), table).toEqual([B.orgId]);
    }
    expect((await app.query('SELECT 1 FROM "FileObject" WHERE id = $1', [fB])).rowCount).toBe(0);
    expect((await app.query('SELECT 1 FROM "FileCategory" WHERE id = $1', [catB])).rowCount).toBe(0);
  });

  it("A não escreve linhas de B: INSERT recusado; UPDATE e DELETE não tocam em nada; mudar de organização recusado", async () => {
    const fB = await newFile(appB, B);
    const catB = await newCategory(appB, B);
    expect(await sqlState(() => insert(app, "FileObject", fileRow(B)))).toBe(SQLSTATE.rls);
    expect(await sqlState(() => insert(app, "FileCategory", { id: id(), organizationId: B.orgId, slug: "x", name: "X", updatedAt: now() }))).toBe(SQLSTATE.rls);
    expect((await app.query(`UPDATE "FileObject" SET "fileName" = 'roubado' WHERE id = $1`, [fB])).rowCount).toBe(0);
    expect((await app.query(`UPDATE "FileCategory" SET name = 'roubado' WHERE id = $1`, [catB])).rowCount).toBe(0);
    // Desde a fase 7 a aplicação não tem DELETE nas categorias (nem nas de A).
    expect(await sqlState(() => app.query(`DELETE FROM "FileCategory" WHERE id = $1`, [catB]))).toBe(SQLSTATE.insufficientPrivilege);
    const fA = await newFile(app, A);
    expect(await sqlState(() => update(app, fA, `"organizationId" = $2`, [B.orgId]))).not.toBe(SQLSTATE.ok);
    expect((await appB.query('SELECT "fileName" FROM "FileObject" WHERE id = $1', [fB])).rows[0]?.fileName).toBe("master.mov");
  });

  it("sem contexto, a aplicação não vê nenhum ficheiro nem categoria", async () => {
    const c = await connect("app");
    try {
      expect(await count(c, "FileObject")).toBe(0);
      expect(await count(c, "FileCategory")).toBe(0);
    } finally {
      await c.end();
    }
  });
});

// Teste de mutação: com o dono (superutilizador), numa transacção que acaba em ROLLBACK, retira-se
// uma protecção e repete-se a mesma tentativa como papel da aplicação no contexto de A. A tentativa
// que era recusada passa: os testes acima apanhariam a regressão. Nada fica alterado.
describe("ST-3.2: teste de mutação — sem a protecção, a tentativa passaria", () => {
  async function attempt(mutation: string | null, probe: (c: pg.Client) => Promise<string>): Promise<string> {
    await owner.query("BEGIN");
    try {
      if (mutation) await owner.query(mutation);
      await owner.query("SET LOCAL ROLE versaostudio_app");
      await owner.query("SELECT set_config('app.organization_id', $1, true)", [A.orgId]);
      return await probe(owner);
    } finally {
      await owner.query("ROLLBACK");
    }
  }

  it("chave fora do prefixo da organização (CHECK FileObject_storage_key)", async () => {
    const probe = (c: pg.Client) => sqlState(() => insert(c, "FileObject", fileRow(A, { storageKey: `org/${B.orgId}/files/${id()}` })));
    expect(await attempt(null, probe)).toBe(SQLSTATE.check);
    expect(await attempt('ALTER TABLE "FileObject" DROP CONSTRAINT "FileObject_storage_key"', probe)).toBe(SQLSTATE.ok);
  });

  it("concluído sem SHA-256 (CHECK FileObject_completed_fields)", async () => {
    const probe = (c: pg.Client) => sqlState(() => insert(c, "FileObject", fileRow(A, { ...completed, checksumSha256: null })));
    expect(await attempt(null, probe)).toBe(SQLSTATE.check);
    expect(await attempt('ALTER TABLE "FileObject" DROP CONSTRAINT "FileObject_completed_fields"', probe)).toBe(SQLSTATE.ok);
  });

  it("cliente que não é o do projecto (FK composta com o projecto)", async () => {
    const other = await newClient(app, A);
    const probe = (c: pg.Client) => sqlState(() => insert(c, "FileObject", fileRow(A, { clientId: other })));
    expect(await attempt(null, probe)).toBe(SQLSTATE.foreignKey);
    expect(await attempt('ALTER TABLE "FileObject" DROP CONSTRAINT "FileObject_organizationId_projectId_clientId_fkey"', probe)).toBe(SQLSTATE.ok);
  });

  // ABORTED, porque reabrir um COMPLETED também é apanhado pelo CHECK da data de conclusão.
  it("estado final reaberto (trigger FileObject_guard)", async () => {
    const f = await newFile(app, A, { status: "ABORTED" });
    const probe = (c: pg.Client) => sqlState(() => update(c, f, `status = 'UPLOADING'`));
    expect(await attempt(null, probe)).toBe(SQLSTATE.check);
    expect(await attempt('DROP TRIGGER "FileObject_guard" ON "FileObject"', probe)).toBe(SQLSTATE.ok);
  });

  it("categoria de B visível a partir de A (RLS em FileCategory)", async () => {
    const catB = await newCategory(appB, B);
    const probe = async (c: pg.Client) => ((await c.query('SELECT 1 FROM "FileCategory" WHERE id = $1', [catB])).rowCount ? "visível" : "invisível");
    expect(await attempt(null, probe)).toBe("invisível");
    expect(await attempt('ALTER TABLE "FileCategory" DISABLE ROW LEVEL SECURITY', probe)).toBe("visível");
  });
});
