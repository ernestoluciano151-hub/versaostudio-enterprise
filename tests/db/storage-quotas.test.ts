// Quotas e consumo do armazenamento (fase 4: ST-4.1 a ST-4.3 e a parte da base da ST-4.4).
// ADR-016 §2.7, STORAGE-ARCHITECTURE.md §6, migração 20261119120000_quotas_st4.
//
// O consumo é mantido pelo trigger de FileObject. Estes testes entram pelo papel da aplicação, no
// contexto da organização, como a aplicação fará na ST-5.1: criar o ficheiro PENDING é a reserva.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SQLSTATE, connect, freshDatabase, id, inTenant, insert, seedTenant, sqlState, type Tenant } from "./helpers";

const GB = 1_000_000_000n;
const MD5 = "9e107d9d372bb6826bd81d3542a419d6";
const SHA = "b".repeat(64);
const now = () => new Date().toISOString();

let app: pg.Client;
let appB: pg.Client;
let owner: pg.Client;
let A: Tenant;
let B: Tenant;

beforeAll(async () => {
  app = await connect("app");
  appB = await connect("app");
  owner = await connect("owner");
  A = await seedTenant(app, "quota-a");
  B = await seedTenant(appB, "quota-b");
});
afterAll(async () => {
  for (const c of [app, appB, owner]) await c.end();
});

type Usage = { used: bigint; reserved: bigint; files: number };

async function usage(c: pg.Client, t: Tenant, scope: "PROJECT" | "CLIENT" | "ORGANIZATION", scopeId: string): Promise<Usage> {
  const r = await c.query(`SELECT "usedBytes", "reservedBytes", "fileCount" FROM "StorageUsage" WHERE "organizationId" = $1 AND scope = $2 AND "scopeId" = $3`, [t.orgId, scope, scopeId]);
  const row = r.rows[0];
  return row ? { used: BigInt(row.usedBytes), reserved: BigInt(row.reservedBytes), files: row.fileCount } : { used: 0n, reserved: 0n, files: 0 };
}

async function newClient(c: pg.Client, t: Tenant): Promise<string> {
  const clientId = id();
  await insert(c, "Client", { id: clientId, organizationId: t.orgId, name: "Cliente", email: `c-${clientId}@exemplo.ao`, updatedAt: now() });
  return clientId;
}
async function newProject(c: pg.Client, t: Tenant, clientId: string): Promise<string> {
  const projectId = id();
  await insert(c, "Project", { id: projectId, organizationId: t.orgId, clientId, code: `Q-${projectId.slice(0, 8)}`, name: "Projecto", type: "AUDIOVISUAL_PRODUCTION", updatedAt: now() });
  return projectId;
}

/** O início de um upload: o ficheiro nasce PENDING com o tamanho declarado (a reserva). */
async function reserve(c: pg.Client, t: Tenant, projectId: string, clientId: string, sizeBytes: bigint): Promise<string> {
  const fileId = id();
  await insert(c, "FileObject", {
    id: fileId, organizationId: t.orgId, projectId, clientId, bucket: "versaostudio-app", storageKey: `org/${t.orgId}/files/${fileId}`,
    fileName: "master.mov", mimeType: "video/quicktime", sizeBytes: sizeBytes.toString(), uploadedById: t.ownerUserId,
  });
  return fileId;
}
const complete = (c: pg.Client, fileId: string) =>
  c.query(`UPDATE "FileObject" SET status = 'COMPLETED', "checksumSha256" = $2, etag = $3, "completedAt" = now() WHERE id = $1`, [fileId, SHA, MD5]);
const setStatus = (c: pg.Client, fileId: string, status: string) => c.query(`UPDATE "FileObject" SET status = $2 WHERE id = $1`, [fileId, status]);

/** Erro do Postgres com a constraint e o DETAIL (JSON) que a aplicação vai traduzir. */
async function pgError(run: () => Promise<unknown>): Promise<{ code?: string; constraint?: string; detail: Record<string, string> }> {
  try {
    await run();
  } catch (error) {
    if (error instanceof pg.DatabaseError) return { code: error.code, constraint: error.constraint, detail: error.detail ? JSON.parse(error.detail) : {} };
    throw error;
  }
  throw new Error("esperava um erro do Postgres");
}

async function setPolicy(t: Tenant, set: string, params: unknown[] = []): Promise<void> {
  await owner.query(`UPDATE "StoragePolicy" SET ${set}, "updatedAt" = now() WHERE "organizationId" = $1`, [t.orgId, ...params]);
}

describe("ST-4.1: a política nasce com a organização", () => {
  it("com os valores da ST-0.4 (5 GB por ficheiro, 20 GB por projecto, sem limite por cliente e organização, aviso aos 8 GB)", async () => {
    const r = await app.query(`SELECT "maxFileBytes", "projectQuotaBytes", "clientQuotaBytes", "organizationQuotaBytes", "alertBytes",
                                      "allowedExtensions", "partSizeBytes", "multipartThresholdBytes" FROM "StoragePolicy" WHERE "organizationId" = $1`, [A.orgId]);
    expect(r.rows).toEqual([{
      maxFileBytes: "5000000000", projectQuotaBytes: "20000000000", clientQuotaBytes: null, organizationQuotaBytes: null, alertBytes: "8000000000",
      allowedExtensions: ["mp4", "mov", "mxf", "wav", "mp3", "m4a", "aac", "jpg", "jpeg", "png", "webp", "tiff", "heic", "pdf", "zip"],
      partSizeBytes: 8388608, multipartThresholdBytes: "33554432",
    }]);
  });

  it("os limites ficam nos intervalos da arquitectura e os tipos só podem ser reduzidos", async () => {
    const upd = (set: string) => sqlState(() => app.query(`UPDATE "StoragePolicy" SET ${set} WHERE "organizationId" = $1`, [A.orgId]));
    expect(await upd(`"maxFileBytes" = 5000000001`)).toBe(SQLSTATE.check);
    expect(await upd(`"projectQuotaBytes" = 0`)).toBe(SQLSTATE.check);
    expect(await upd(`"partSizeBytes" = 4194304`)).toBe(SQLSTATE.check);
    expect(await upd(`"multipartThresholdBytes" = 6000000000`)).toBe(SQLSTATE.check);
    expect(await upd(`"allowedExtensions" = ARRAY['mp4','exe']`)).toBe(SQLSTATE.check);
    expect(await upd(`"allowedExtensions" = ARRAY[]::text[]`)).toBe(SQLSTATE.check);
    expect(await upd(`"allowedExtensions" = NULL`)).toBe(SQLSTATE.check);
    expect(await upd(`"allowedExtensions" = ARRAY['mp4','mov'], "updatedAt" = now()`)).toBe(SQLSTATE.ok);
    await app.query(`UPDATE "StoragePolicy" SET "allowedExtensions" = DEFAULT WHERE "organizationId" = $1`, [A.orgId]);
  });

  it("a aplicação lê e altera a política, mas não a cria nem apaga", async () => {
    expect(await sqlState(() => app.query(`DELETE FROM "StoragePolicy" WHERE "organizationId" = $1`, [A.orgId]))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => insert(app, "StoragePolicy", { organizationId: A.orgId, updatedAt: now() }))).toBe(SQLSTATE.insufficientPrivilege);
  });
});

describe("ST-4.1: reserva no início, uso na conclusão", () => {
  it("o ficheiro PENDING reserva o tamanho no projecto, no cliente e na organização", async () => {
    const clientId = await newClient(app, A);
    const projectId = await newProject(app, A, clientId);
    await reserve(app, A, projectId, clientId, 3n * GB);
    const expected = { used: 0n, reserved: 3n * GB, files: 1 };
    expect(await usage(app, A, "PROJECT", projectId)).toEqual(expected);
    expect(await usage(app, A, "CLIENT", clientId)).toEqual(expected);
    expect((await usage(app, A, "ORGANIZATION", A.orgId)).reserved).toBeGreaterThanOrEqual(3n * GB);
  });

  it("concluir troca a reserva por uso; o total não muda", async () => {
    const clientId = await newClient(app, A);
    const projectId = await newProject(app, A, clientId);
    const f = await reserve(app, A, projectId, clientId, 2n * GB);
    await setStatus(app, f, "UPLOADING");
    await complete(app, f);
    expect(await usage(app, A, "PROJECT", projectId)).toEqual({ used: 2n * GB, reserved: 0n, files: 1 });
    expect(await usage(app, A, "CLIENT", clientId)).toEqual({ used: 2n * GB, reserved: 0n, files: 1 });
  });

  it.each(["ABORTED", "FAILED"])("%s liberta a reserva", async (status) => {
    const clientId = await newClient(app, A);
    const projectId = await newProject(app, A, clientId);
    const f = await reserve(app, A, projectId, clientId, 1n * GB);
    await setStatus(app, f, status);
    expect(await usage(app, A, "PROJECT", projectId)).toEqual({ used: 0n, reserved: 0n, files: 0 });
  });

  it("a eliminação lógica continua a contar; a eliminação do R2 (purgedAt) deixa de contar", async () => {
    const clientId = await newClient(app, A);
    const projectId = await newProject(app, A, clientId);
    const f = await reserve(app, A, projectId, clientId, 1n * GB);
    await complete(app, f);
    await app.query(`UPDATE "FileObject" SET "deletedAt" = now() WHERE id = $1`, [f]);
    expect(await usage(app, A, "PROJECT", projectId)).toEqual({ used: 1n * GB, reserved: 0n, files: 1 });
    await app.query(`UPDATE "FileObject" SET "purgeRequestedAt" = now() WHERE id = $1`, [f]);
    expect(await usage(app, A, "PROJECT", projectId)).toEqual({ used: 1n * GB, reserved: 0n, files: 1 });
    await app.query(`UPDATE "FileObject" SET "purgedAt" = now() WHERE id = $1`, [f]);
    expect(await usage(app, A, "PROJECT", projectId)).toEqual({ used: 0n, reserved: 0n, files: 0 });
  });

  it("renomear ou mudar de categoria não mexe no consumo", async () => {
    const clientId = await newClient(app, A);
    const projectId = await newProject(app, A, clientId);
    const f = await reserve(app, A, projectId, clientId, 1n * GB);
    await app.query(`UPDATE "FileObject" SET "fileName" = 'novo.mov' WHERE id = $1`, [f]);
    expect(await usage(app, A, "PROJECT", projectId)).toEqual({ used: 0n, reserved: 1n * GB, files: 1 });
  });

  it("apagar a linha de um ficheiro tira-o do consumo", async () => {
    const clientId = await newClient(app, A);
    const projectId = await newProject(app, A, clientId);
    const f = await reserve(app, A, projectId, clientId, 1n * GB);
    await owner.query(`DELETE FROM "FileObject" WHERE id = $1`, [f]);
    expect(await usage(app, A, "PROJECT", projectId)).toEqual({ used: 0n, reserved: 0n, files: 0 });
  });
});

describe("ST-4.1 a 4.3: limites", () => {
  it("acima da quota do projecto (20 GB) o ficheiro é recusado e nada fica reservado", async () => {
    const clientId = await newClient(app, A);
    const projectId = await newProject(app, A, clientId);
    for (let i = 0; i < 4; i++) await reserve(app, A, projectId, clientId, 5n * GB); // 20 GB, no limite
    const before = await usage(app, A, "PROJECT", projectId);
    const e = await pgError(() => reserve(app, A, projectId, clientId, 1n));
    expect(e).toMatchObject({ code: SQLSTATE.check, constraint: "storage_quota_exceeded" });
    expect(e.detail).toMatchObject({ reason: "storage_quota_exceeded", scope: "PROJECT", scopeId: projectId, quotaBytes: "20000000000", requestedBytes: "1" });
    expect(await usage(app, A, "PROJECT", projectId)).toEqual(before);
    expect(Number((await app.query(`SELECT count(*) FROM "FileObject" WHERE "projectId" = $1`, [projectId])).rows[0].count)).toBe(4);
  });

  // Mapa das regras (fase 9), ADR-016 §2.7: o aviso dos 8 GB não é um tecto. Com o aviso a 1 GB e a
  // organização acima dele, um envio que cabe nas quotas é aceite.
  it("acima do aviso da conta, um envio que cabe nas quotas é aceite (o aviso não bloqueia)", async () => {
    const clientId = await newClient(app, A);
    const projectId = await newProject(app, A, clientId);
    await owner.query(`UPDATE "StoragePolicy" SET "alertBytes" = $2 WHERE "organizationId" = $1`, [A.orgId, String(1n * GB)]);
    try {
      await reserve(app, A, projectId, clientId, 2n * GB);
      await reserve(app, A, projectId, clientId, 2n * GB);
      expect((await usage(app, A, "ORGANIZATION", A.orgId)).reserved).toBeGreaterThan(1n * GB);
    } finally {
      await owner.query(`UPDATE "StoragePolicy" SET "alertBytes" = DEFAULT WHERE "organizationId" = $1`, [A.orgId]);
    }
  });

  it("acima do máximo por ficheiro (5 GB) é recusado", async () => {
    const clientId = await newClient(app, A);
    const projectId = await newProject(app, A, clientId);
    const e = await pgError(() => reserve(app, A, projectId, clientId, 5n * GB + 1n));
    expect(e).toMatchObject({ code: SQLSTATE.check, constraint: "storage_file_too_large" });
    expect(e.detail).toEqual({ reason: "storage_file_too_large", maxFileBytes: "5000000000", requestedBytes: "5000000001" });
  });

  it("um ficheiro tem pelo menos um byte", async () => {
    const clientId = await newClient(app, A);
    const projectId = await newProject(app, A, clientId);
    expect(await sqlState(() => reserve(app, A, projectId, clientId, 0n))).toBe(SQLSTATE.check);
  });

  it("ST-4.2: a quota do cliente soma os projectos do cliente", async () => {
    const t = await seedTenant(await connect("app"), `quota-cli-${id().slice(0, 6)}`);
    const c = await connect("app");
    await c.query("SELECT set_config('app.organization_id', $1, false)", [t.orgId]);
    try {
      await setPolicy(t, `"clientQuotaBytes" = $2`, [(6n * GB).toString()]);
      const p1 = await newProject(c, t, t.clientId);
      const p2 = await newProject(c, t, t.clientId);
      await reserve(c, t, p1, t.clientId, 4n * GB);
      const e = await pgError(() => reserve(c, t, p2, t.clientId, 3n * GB));
      expect(e).toMatchObject({ constraint: "storage_quota_exceeded" });
      expect(e.detail).toMatchObject({ scope: "CLIENT", scopeId: t.clientId, quotaBytes: "6000000000" });
      await reserve(c, t, p2, t.clientId, 2n * GB); // cabe exactamente
      expect(await usage(c, t, "CLIENT", t.clientId)).toEqual({ used: 0n, reserved: 6n * GB, files: 2 });
    } finally {
      await c.end();
    }
  });

  it("a quota da organização soma todos os clientes", async () => {
    const t = await seedTenant(await connect("app"), `quota-org-${id().slice(0, 6)}`);
    const c = await connect("app");
    await c.query("SELECT set_config('app.organization_id', $1, false)", [t.orgId]);
    try {
      await setPolicy(t, `"organizationQuotaBytes" = $2`, [(5n * GB).toString()]);
      const otherClient = await newClient(c, t);
      const otherProject = await newProject(c, t, otherClient);
      await reserve(c, t, t.projectId, t.clientId, 3n * GB);
      const e = await pgError(() => reserve(c, t, otherProject, otherClient, 3n * GB));
      expect(e.detail).toMatchObject({ scope: "ORGANIZATION", scopeId: t.orgId });
    } finally {
      await c.end();
    }
  });

  it("baixar a quota abaixo do uso recusa uploads novos, mas um upload já reservado conclui", async () => {
    const t = await seedTenant(await connect("app"), `quota-baixa-${id().slice(0, 6)}`);
    const c = await connect("app");
    await c.query("SELECT set_config('app.organization_id', $1, false)", [t.orgId]);
    try {
      const f = await reserve(c, t, t.projectId, t.clientId, 3n * GB);
      await setPolicy(t, `"projectQuotaBytes" = $2`, [(1n * GB).toString()]);
      expect((await pgError(() => reserve(c, t, t.projectId, t.clientId, 1n))).constraint).toBe("storage_quota_exceeded");
      await complete(c, f);
      expect(await usage(c, t, "PROJECT", t.projectId)).toEqual({ used: 3n * GB, reserved: 0n, files: 1 });
    } finally {
      await c.end();
    }
  });
});

describe("ST-4.1: uploads simultâneos", () => {
  it("8 reservas de 3 GB ao mesmo tempo numa quota de 20 GB: passam exactamente 6", async () => {
    const t = await seedTenant(await connect("app"), `quota-conc-${id().slice(0, 6)}`);
    const conns = await Promise.all(Array.from({ length: 8 }, () => connect("app")));
    try {
      // Cada ligação abre a sua transacção com o contexto e só depois tentam todas ao mesmo tempo;
      // cada uma espera um pouco antes do COMMIT, para que as transacções se sobreponham de facto.
      await Promise.all(conns.map(async (c) => { await c.query("BEGIN"); await c.query("SELECT app_set_tenant($1, $2)", [t.orgId, t.ownerUserId]); }));
      const results = await Promise.allSettled(conns.map(async (c) => {
        try {
          await reserve(c, t, t.projectId, t.clientId, 3n * GB);
          await c.query("SELECT pg_sleep(0.05)");
          await c.query("COMMIT");
        } catch (error) {
          await c.query("ROLLBACK");
          throw error;
        }
      }));
      const passed = results.filter((r) => r.status === "fulfilled").length;
      const refused = results.flatMap((r) => (r.status === "rejected" && r.reason instanceof pg.DatabaseError ? [r.reason.constraint] : []));
      expect(passed).toBe(6);
      expect(refused).toEqual(["storage_quota_exceeded", "storage_quota_exceeded"]);
      const u = await usage(owner, t, "PROJECT", t.projectId);
      expect(u).toEqual({ used: 0n, reserved: 18n * GB, files: 6 });
    } finally {
      for (const c of conns) await c.end();
    }
  });

  it("dois movimentos cruzados ao mesmo tempo (P1→P2 e P2→P1) não se bloqueiam", async () => {
    const t = await seedTenant(await connect("app"), `quota-cruz-${id().slice(0, 6)}`);
    const setup = await connect("app");
    await setup.query("SELECT set_config('app.organization_id', $1, false)", [t.orgId]);
    const p2 = await newProject(setup, t, t.clientId);
    const f1 = await reserve(setup, t, t.projectId, t.clientId, 1n * GB);
    const f2 = await reserve(setup, t, p2, t.clientId, 2n * GB);
    await setup.end();
    const [c1, c2] = await Promise.all([connect("app"), connect("app")]);
    try {
      const move = (c: pg.Client, fileId: string, to: string) => inTenant(c, t.orgId, t.ownerUserId, async () => {
        await c.query(`UPDATE "FileObject" SET "projectId" = $2 WHERE id = $1`, [fileId, to]);
        await c.query("SELECT pg_sleep(0.05)");
      });
      const r = await Promise.allSettled([move(c1, f1, p2), move(c2, f2, t.projectId)]);
      expect(r.map((x) => x.status)).toEqual(["fulfilled", "fulfilled"]);
      expect(await usage(owner, t, "PROJECT", t.projectId)).toEqual({ used: 0n, reserved: 2n * GB, files: 1 });
      expect(await usage(owner, t, "PROJECT", p2)).toEqual({ used: 0n, reserved: 1n * GB, files: 1 });
    } finally {
      await c1.end();
      await c2.end();
    }
  });
});

describe("ST-4.3: mover e eliminar mantêm as somas iguais às dos ficheiros", () => {
  it("mover para outro projecto de outro cliente passa o consumo dos dois âmbitos", async () => {
    const c1 = await newClient(app, A);
    const c2 = await newClient(app, A);
    const p1 = await newProject(app, A, c1);
    const p2 = await newProject(app, A, c2);
    const f = await reserve(app, A, p1, c1, 2n * GB);
    await complete(app, f);
    await app.query(`UPDATE "FileObject" SET "projectId" = $2, "clientId" = $3 WHERE id = $1`, [f, p2, c2]);
    expect(await usage(app, A, "PROJECT", p1)).toEqual({ used: 0n, reserved: 0n, files: 0 });
    expect(await usage(app, A, "CLIENT", c1)).toEqual({ used: 0n, reserved: 0n, files: 0 });
    expect(await usage(app, A, "PROJECT", p2)).toEqual({ used: 2n * GB, reserved: 0n, files: 1 });
    expect(await usage(app, A, "CLIENT", c2)).toEqual({ used: 2n * GB, reserved: 0n, files: 1 });
  });

  it("mover para um projecto sem espaço é recusado e o ficheiro fica onde estava", async () => {
    const clientId = await newClient(app, A);
    const full = await newProject(app, A, clientId);
    const source = await newProject(app, A, clientId);
    for (let i = 0; i < 4; i++) await reserve(app, A, full, clientId, 5n * GB);
    const f = await reserve(app, A, source, clientId, 1n * GB);
    const e = await pgError(() => app.query(`UPDATE "FileObject" SET "projectId" = $2 WHERE id = $1`, [f, full]));
    expect(e.detail).toMatchObject({ scope: "PROJECT", scopeId: full });
    expect((await app.query(`SELECT "projectId" FROM "FileObject" WHERE id = $1`, [f])).rows[0].projectId).toBe(source);
  });

  it("depois de tudo isto, os contadores da organização batem certo com os ficheiros", async () => {
    expect((await inTenant(app, A.orgId, null, () => app.query(`SELECT * FROM app_storage_usage_drift()`))).rows).toEqual([]);
  });

  it("consumo por categoria: soma dos ficheiros concluídos, por categoria", async () => {
    const clientId = await newClient(app, A);
    const projectId = await newProject(app, A, clientId);
    const cat = id();
    await insert(app, "FileCategory", { id: cat, organizationId: A.orgId, slug: `bruto-${cat.slice(0, 8)}`, name: "Bruto", updatedAt: now() });
    for (const size of [1n * GB, 2n * GB]) {
      const f = await reserve(app, A, projectId, clientId, size);
      await app.query(`UPDATE "FileObject" SET "categoryId" = $2 WHERE id = $1`, [f, cat]);
      await complete(app, f);
    }
    const r = await app.query(`SELECT sum("sizeBytes")::text AS bytes, count(*)::int AS files FROM "FileObject"
                                WHERE "organizationId" = $1 AND "categoryId" = $2 AND status = 'COMPLETED' AND "purgedAt" IS NULL`, [A.orgId, cat]);
    expect(r.rows[0]).toEqual({ bytes: (3n * GB).toString(), files: 2 });
  });
});

describe("ST-4.4 (base): divergências e isolamento", () => {
  it("um contador alterado por fora aparece no detector de divergências", async () => {
    const t = await seedTenant(await connect("app"), `quota-drift-${id().slice(0, 6)}`);
    const c = await connect("app");
    try {
      await c.query("SELECT set_config('app.organization_id', $1, false)", [t.orgId]);
      await reserve(c, t, t.projectId, t.clientId, 1n * GB);
      expect((await c.query(`SELECT * FROM app_storage_usage_drift()`)).rows).toEqual([]);
      // Só o dono do esquema consegue: a aplicação não escreve nos contadores.
      await owner.query(`UPDATE "StorageUsage" SET "reservedBytes" = 7 WHERE "organizationId" = $1 AND scope = 'PROJECT'`, [t.orgId]);
      const drift = (await c.query(`SELECT scope, "scopeId", "reservedBytes"::text AS r, "expectedReservedBytes"::text AS e FROM app_storage_usage_drift()`)).rows;
      expect(drift).toEqual([{ scope: "PROJECT", scopeId: t.projectId, r: "7", e: GB.toString() }]);
    } finally {
      // Repor o contador: a base é partilhada por todos os ficheiros, e a limpeza dos abandonados
      // (uploads.test.ts) corre sobre todas as organizações. Com 7 bytes reservados e 1 GB em curso,
      // abortar esse ficheiro levaria o contador abaixo de zero (StorageUsage_non_negative).
      await owner.query(`UPDATE "StorageUsage" SET "reservedBytes" = $2 WHERE "organizationId" = $1 AND scope = 'PROJECT'`, [t.orgId, GB.toString()]);
      expect((await c.query(`SELECT * FROM app_storage_usage_drift()`)).rows).toEqual([]);
      await c.end();
    }
  });

  it("a aplicação não escreve nos contadores", async () => {
    expect(await sqlState(() => app.query(`UPDATE "StorageUsage" SET "usedBytes" = 0 WHERE "organizationId" = $1`, [A.orgId]))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => insert(app, "StorageUsage", { id: id(), organizationId: A.orgId, scope: "PROJECT", scopeId: A.projectId }))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => app.query(`DELETE FROM "StorageUsage" WHERE "organizationId" = $1`, [A.orgId]))).toBe(SQLSTATE.insufficientPrivilege);
  });

  it("outra organização não vê o consumo, a política nem as reconciliações de A", async () => {
    await insert(app, "StorageReconciliation", {
      id: id(), organizationId: A.orgId, startedAt: now(), finishedAt: now(), objectCount: 0, objectBytes: "0",
      orphanObjects: 0, missingObjects: 0, sizeMismatches: 0, counterDrift: 0, staleUploads: 0,
    });
    for (const table of ["StorageUsage", "StoragePolicy", "StorageReconciliation"]) {
      expect((await appB.query(`SELECT count(*)::int AS n FROM "${table}" WHERE "organizationId" = $1`, [A.orgId])).rows[0].n).toBe(0);
      expect((await app.query(`SELECT count(*)::int AS n FROM "${table}" WHERE "organizationId" = $1`, [A.orgId])).rows[0].n).toBeGreaterThan(0);
    }
    expect((await appB.query(`SELECT * FROM app_storage_usage_drift() WHERE "scopeId" = $1`, [A.projectId])).rows).toEqual([]);
  });

  it("os ficheiros de B contam só em B", async () => {
    await reserve(appB, B, B.projectId, B.clientId, 1n * GB);
    expect(await usage(owner, B, "ORGANIZATION", B.orgId)).toEqual({ used: 0n, reserved: 1n * GB, files: 1 });
    expect(await sqlState(() => reserve(appB, A, A.projectId, A.clientId, 1n))).toBe(SQLSTATE.rls);
  });

  it("TRUNCATE de FileObject é recusado (saltaria os contadores)", async () => {
    expect(await sqlState(() => owner.query(`BEGIN; TRUNCATE "FileObject" CASCADE; ROLLBACK`))).toBe(SQLSTATE.insufficientPrivilege);
    await owner.query("ROLLBACK");
  });

  it("a lista de organizações para a reconciliação devolve só ids", async () => {
    const r = await app.query(`SELECT * FROM app_storage_organizations()`);
    expect(r.rows.map((x) => x.app_storage_organizations)).toEqual(expect.arrayContaining([A.orgId, B.orgId]));
    expect(Object.keys(r.rows[0])).toEqual(["app_storage_organizations"]);
  });
});

// Teste de mutação: os mesmos ataques com a protecção retirada passam. Assim se sabe que os testes
// acima falhariam numa regressão. O primeiro corre numa transacção desfeita no fim; o da
// concorrência precisa de várias ligações e corre numa base própria, apagada no fim.
describe("ST-4.1: teste de mutação — sem a protecção, a tentativa passaria", () => {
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

  it("acima da quota do projecto (trigger FileObject_storage_usage)", async () => {
    const clientId = await newClient(app, A);
    const projectId = await newProject(app, A, clientId);
    for (let i = 0; i < 4; i++) await reserve(app, A, projectId, clientId, 5n * GB);
    const probe = (c: pg.Client) => sqlState(() => reserve(c, A, projectId, clientId, 1n));
    expect(await attempt(null, probe)).toBe(SQLSTATE.check);
    expect(await attempt('DROP TRIGGER "FileObject_storage_usage" ON "FileObject"', probe)).toBe(SQLSTATE.ok);
  });

  it("uma verificação sem bloqueio (soma lida antes de escrever) deixa passar as 8 reservas de 3 GB", async () => {
    const fresh = await freshDatabase();
    const admin = new pg.Client({ connectionString: fresh.ownerUrl });
    await admin.connect();
    const conns: pg.Client[] = [];
    try {
      const userId = id();
      await admin.query(`INSERT INTO "User" (id, name, email, "updatedAt") VALUES ($1, 'Dona', $2, now())`, [userId, `m-${userId}@exemplo.ao`]);
      const orgId = (await admin.query(`SELECT app_create_organization('Mutação', $1, $2) AS id`, [`mut-${userId.slice(0, 8)}`, userId])).rows[0].id as string;
      const clientId = id();
      const projectId = id();
      await admin.query(`INSERT INTO "Client" (id, "organizationId", name, email, "updatedAt") VALUES ($1, $2, 'C', $3, now())`, [clientId, orgId, `c-${clientId}@exemplo.ao`]);
      await admin.query(`INSERT INTO "Project" (id, "organizationId", "clientId", code, name, type, "updatedAt") VALUES ($1, $2, $3, 'M-1', 'P', 'AUDIOVISUAL_PRODUCTION', now())`, [projectId, orgId, clientId]);
      // A mutação: confirma a quota pela soma dos ficheiros visíveis, ANTES de bloquear o contador.
      await admin.query(`
        CREATE OR REPLACE FUNCTION "storage_bump"(p_org text, p_scope "StorageScope", p_scope_id text, d_used bigint, d_reserved bigint, d_count integer) RETURNS void
          LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $f$
        DECLARE seen bigint; quota bigint;
        BEGIN
          IF p_scope_id IS NULL OR (d_used = 0 AND d_reserved = 0 AND d_count = 0) THEN RETURN; END IF;
          SELECT "projectQuotaBytes" INTO quota FROM "StoragePolicy" WHERE "organizationId" = p_org;
          SELECT coalesce(sum("sizeBytes"), 0) INTO seen FROM "FileObject" WHERE "projectId" = p_scope_id AND "status" IN ('PENDING','UPLOADING','COMPLETED');
          IF p_scope = 'PROJECT' AND quota IS NOT NULL AND seen > quota THEN
            RAISE EXCEPTION 'quota' USING ERRCODE = 'check_violation', CONSTRAINT = 'storage_quota_exceeded';
          END IF;
          INSERT INTO "StorageUsage" ("id", "organizationId", "scope", "scopeId") VALUES (gen_random_uuid()::text, p_org, p_scope, p_scope_id)
            ON CONFLICT ("organizationId", "scope", "scopeId") DO NOTHING;
          UPDATE "StorageUsage" SET "usedBytes" = "usedBytes" + d_used, "reservedBytes" = "reservedBytes" + d_reserved, "fileCount" = "fileCount" + d_count
           WHERE "organizationId" = p_org AND "scope" = p_scope AND "scopeId" = p_scope_id;
        END $f$`);
      for (let i = 0; i < 8; i++) {
        const c = new pg.Client({ connectionString: fresh.appUrl });
        await c.connect();
        conns.push(c);
      }
      await Promise.all(conns.map(async (c) => { await c.query("BEGIN"); await c.query("SELECT app_set_tenant($1, $2)", [orgId, userId]); }));
      const results = await Promise.allSettled(conns.map(async (c) => {
        const fileId = id();
        await c.query(`INSERT INTO "FileObject" (id, "organizationId", "projectId", "clientId", bucket, "storageKey", "fileName", "mimeType", "sizeBytes")
                       VALUES ($1, $2, $3, $4, 'b', 'org/' || $2 || '/files/' || $1, 'm.mov', 'video/quicktime', $5)`, [fileId, orgId, projectId, clientId, (3n * GB).toString()]);
        await c.query("SELECT pg_sleep(0.05)");
        await c.query("COMMIT");
      }));
      expect(results.filter((r) => r.status === "fulfilled").length).toBe(8); // 24 GB numa quota de 20 GB
    } finally {
      for (const c of conns) await c.end();
      await admin.end();
      await fresh.drop();
    }
  }, 120_000);
});
