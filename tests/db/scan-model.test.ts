// Fase 8 (ST-8.5, ST-8.6): regras da verificação impostas pela base, migração
// 20261121090000_seguranca_st8 (docs/migrations/007-seguranca-st8.md, ADR-022). Os dados entram pelo
// papel da aplicação no contexto da organização; o resultado só pelo papel do verificador.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { SQLSTATE, connect, id, inTenant, insert, seedTenant, sqlState, type Tenant } from "./helpers";

let app: pg.Client;
let owner: pg.Client;
let scanner: pg.Client;
let A: Tenant;
let B: Tenant;
const MD5 = "9e107d9d372bb6826bd81d3542a419d6";
const SHA = "b".repeat(64);
const completed = { status: "COMPLETED", checksumSha256: SHA, etag: MD5, completedAt: "2026-11-21T09:00:00Z" };

beforeAll(async () => {
  app = await connect("app");
  owner = await connect("owner");
  scanner = new pg.Client({ connectionString: inject("scannerUrl"), options: "-c TimeZone=UTC" });
  await scanner.connect();
  B = await seedTenant(app, `scan-b-${id().slice(0, 6)}`);
  A = await seedTenant(app, `scan-a-${id().slice(0, 6)}`);
  // Começar com a fila vazia: o que outros testes deixaram PENDING fica tratado (CLEAN) pelo dono.
  await owner.query(`UPDATE "FileObject" SET "scanStatus" = 'CLEAN', "scannedAt" = now(), "sha256VerifiedAt" = now()
                      WHERE "scanStatus" = 'PENDING' AND status = 'COMPLETED'`);
});
afterAll(async () => {
  for (const c of [app, owner, scanner]) await c.end();
});

type Row = Record<string, string | number | boolean | null>;

async function newFile(t: Tenant, over: Row = {}): Promise<string> {
  const fileId = id();
  await inTenant(app, t.orgId, t.ownerUserId, () => insert(app, "FileObject", {
    id: fileId, organizationId: t.orgId, projectId: t.projectId, clientId: t.clientId, bucket: "versaostudio-app",
    storageKey: `org/${t.orgId}/files/${fileId}`, fileName: "master.mov", mimeType: "video/quicktime", sizeBytes: "1048576",
    uploadedById: t.ownerUserId, ...completed, ...over,
  }));
  return fileId;
}
const scanOf = async (fileId: string) =>
  (await owner.query(`SELECT "scanStatus", "scanAttempts", "scanResult", "deletedAt", "purgeAt", "sha256VerifiedAt", "scannedAt", "scanStartedAt" FROM "FileObject" WHERE id = $1`, [fileId])).rows[0];
const claim = async () => (await scanner.query(`SELECT * FROM scanner_claim()`)).rows as { file_id: string; organization_id: string; attempts: number }[];
const record = (t: Tenant, fileId: string, status: string, result: string | null, verified: boolean) =>
  scanner.query(`SELECT scanner_record($1, $2, $3::"FileScanStatus", $4, $5) AS ok`, [t.orgId, fileId, status, result, verified]).then((r) => r.rows[0].ok as boolean);
const fail = (t: Tenant, fileId: string, reason: string) =>
  scanner.query(`SELECT scanner_fail($1, $2, $3) AS r`, [t.orgId, fileId, reason]).then((r) => r.rows[0].r as string);
/** Reserva até apanhar este ficheiro (a fila é partilhada pelos testes deste ficheiro). */
// Os ficheiros dos outros testes (a correr antes, na mesma base) também nascem PENDING e estão à
// frente na fila: são dados como CLEAN até chegar ao ficheiro do teste.
async function claimUntil(fileId: string): Promise<void> {
  for (let i = 0; i < 10_000; i++) {
    const rows = await claim();
    if (rows.length === 0) break;
    if (rows[0]!.file_id === fileId) return;
    await scanner.query(`SELECT scanner_record($1, $2, 'CLEAN', NULL, true)`, [rows[0]!.organization_id, rows[0]!.file_id]);
  }
  throw new Error("ficheiro não reservado");
}

describe("estado inicial", () => {
  it("um ficheiro novo nasce PENDING, sem resultado", async () => {
    const f = await newFile(A);
    expect(await scanOf(f)).toMatchObject({ scanStatus: "PENDING", scanAttempts: 0, scanResult: null, scannedAt: null });
  });

  it("nem o dono do esquema insere um ficheiro já verificado (trigger)", async () => {
    const fileId = id();
    expect(await sqlState(() => insert(owner, "FileObject", {
      id: fileId, organizationId: A.orgId, projectId: A.projectId, clientId: A.clientId, bucket: "b", storageKey: `org/${A.orgId}/files/${fileId}`,
      fileName: "x.mov", mimeType: "video/quicktime", sizeBytes: "1", ...completed, scanStatus: "CLEAN", scannedAt: "2026-11-21T09:00:00Z", sha256VerifiedAt: "2026-11-21T09:00:00Z",
    }))).toBe(SQLSTATE.check);
  });
});

describe("a aplicação não escreve o resultado (D5)", () => {
  it("UPDATE das colunas da verificação pelo papel da aplicação: 42501", async () => {
    const f = await newFile(A);
    for (const set of [`"scanStatus" = 'CLEAN'`, `"scanResult" = 'x'`, `"sha256VerifiedAt" = now()`, `"scanAttempts" = 1`, `"scannedAt" = now()`, `"scanStartedAt" = now()`]) {
      expect(await sqlState(() => inTenant(app, A.orgId, A.ownerUserId, () => app.query(`UPDATE "FileObject" SET ${set} WHERE id = $1`, [f]))), set)
        .toBe(SQLSTATE.insufficientPrivilege);
    }
  });

  it("INSERT pela aplicação: só PENDING e sem resultado (o trigger recusa o resto)", async () => {
    expect(await sqlState(() => newFile(A, { scanStatus: "PENDING", scanAttempts: 0 }))).toBe(SQLSTATE.ok);
    for (const over of <Row[]>[{ scanStatus: "CLEAN" }, { scanStatus: "NOT_SCANNED" }, { scanAttempts: 3 }, { scanResult: "x" }, { sha256VerifiedAt: "2026-11-21T09:00:00Z" }]) {
      expect(await sqlState(() => newFile(A, over)), JSON.stringify(over)).toBe(SQLSTATE.check);
    }
  });

  it("as outras colunas continuam editáveis (nome, categoria, eliminação lógica)", async () => {
    const f = await newFile(A);
    expect(await sqlState(() => inTenant(app, A.orgId, A.ownerUserId, () => app.query(`UPDATE "FileObject" SET "fileName" = 'novo.mov' WHERE id = $1`, [f])))).toBe(SQLSTATE.ok);
  });

  it("a aplicação não executa as funções do verificador", async () => {
    expect(await sqlState(() => app.query(`SELECT * FROM scanner_claim()`))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => app.query(`SELECT scanner_record('a', 'b', 'CLEAN', NULL, true)`))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => app.query(`SELECT scanner_fail('a', 'b', 'x')`))).toBe(SQLSTATE.insufficientPrivilege);
  });

  it("o verificador não lê nem escreve nenhuma tabela directamente", async () => {
    expect(await sqlState(() => scanner.query(`SELECT 1 FROM "FileObject" LIMIT 1`))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => scanner.query(`UPDATE "FileObject" SET "scanStatus" = 'CLEAN'`))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => scanner.query(`SELECT 1 FROM "AuditLog" LIMIT 1`))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => scanner.query(`SELECT app_request_rescan('x')`))).toBe(SQLSTATE.insufficientPrivilege);
  });

  it("privilégios no catálogo: o verificador só tem EXECUTE nas três funções", async () => {
    const tables = await owner.query(`SELECT count(*)::int AS n FROM information_schema.role_table_grants WHERE grantee = 'versaostudio_scanner'`);
    expect(tables.rows[0].n).toBe(0);
    const columns = await owner.query(`SELECT count(*)::int AS n FROM information_schema.column_privileges WHERE grantee = 'versaostudio_scanner'`);
    expect(columns.rows[0].n).toBe(0);
    // A aplicação: UPDATE em nenhuma coluna da verificação, nem ao nível da tabela.
    const appUpdate = await owner.query(`SELECT column_name FROM information_schema.column_privileges
      WHERE grantee = 'versaostudio_app' AND table_name = 'FileObject' AND privilege_type = 'UPDATE'
        AND column_name IN ('scanStatus', 'scanAttempts', 'scanStartedAt', 'scannedAt', 'scanResult', 'sha256VerifiedAt')`);
    expect(appUpdate.rows).toEqual([]);
    expect((await owner.query(`SELECT has_table_privilege('versaostudio_app', '"FileObject"', 'UPDATE') AS u`)).rows[0].u).toBe(false);
    const fns = await owner.query(`SELECT p.proname FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
      AND has_function_privilege('versaostudio_scanner', p.oid, 'EXECUTE') AND NOT EXISTS (
        SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e') ORDER BY 1`);
    expect(fns.rows.map((r) => r.proname)).toEqual(["scanner_claim", "scanner_fail", "scanner_record"]);
    const role = await owner.query(`SELECT rolsuper, rolcreatedb, rolcreaterole, rolbypassrls, rolinherit FROM pg_roles WHERE rolname = 'versaostudio_scanner'`);
    expect(role.rows[0]).toEqual({ rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolbypassrls: false, rolinherit: false });
  });
});

describe("reserva e resultado", () => {
  it("reserva o mais antigo, conta a tentativa e marca o início", async () => {
    const f = await newFile(A);
    await claimUntil(f);
    expect(await scanOf(f)).toMatchObject({ scanStatus: "PENDING", scanAttempts: 1 });
    expect((await scanOf(f)).scanStartedAt).not.toBeNull();
  });

  it("CLEAN grava a data, o SHA-256 verificado e o histórico (FileAccessLog + AuditLog)", async () => {
    const f = await newFile(A);
    await claimUntil(f);
    expect(await record(A, f, "CLEAN", null, true)).toBe(true);
    expect(await scanOf(f)).toMatchObject({ scanStatus: "CLEAN" });
    const s = await scanOf(f);
    expect(s.sha256VerifiedAt).not.toBeNull();
    const log = await owner.query(`SELECT action, "userId" FROM "FileAccessLog" WHERE "fileId" = $1 AND action::text LIKE 'SCAN_%'`, [f]);
    expect(log.rows).toEqual([{ action: "SCAN_CLEAN", userId: null }]);
    const audit = await owner.query(`SELECT action, "actorType", severity FROM "AuditLog" WHERE "entityId" = $1`, [f]);
    expect(audit.rows).toEqual([{ action: "file.scan.clean", actorType: "SYSTEM", severity: "INFO" }]);
  });

  it("BLOCKED elimina logicamente no mesmo momento (30 dias), CRITICAL", async () => {
    const f = await newFile(A);
    await claimUntil(f);
    expect(await record(A, f, "BLOCKED", "Eicar-Test-Signature", false)).toBe(true);
    const s = await scanOf(f);
    expect(s.scanStatus).toBe("BLOCKED");
    expect(s.deletedAt).not.toBeNull();
    const days = (s.purgeAt.getTime() - s.deletedAt.getTime()) / 86_400_000;
    expect(Math.round(days)).toBe(30);
    const audit = await owner.query(`SELECT severity FROM "AuditLog" WHERE "entityId" = $1 AND action = 'file.scan.blocked'`, [f]);
    expect(audit.rows).toEqual([{ severity: "CRITICAL" }]);
  });

  it("CHECKSUM_MISMATCH fica bloqueado sem eliminação automática (D4)", async () => {
    const f = await newFile(A);
    await claimUntil(f);
    expect(await record(A, f, "CHECKSUM_MISMATCH", "SHA-256 diferente do declarado", false)).toBe(true);
    expect(await scanOf(f)).toMatchObject({ scanStatus: "CHECKSUM_MISMATCH", deletedAt: null });
  });

  it("o resultado é gravado uma só vez; outro estado não é resultado", async () => {
    const f = await newFile(A);
    await claimUntil(f);
    expect(await record(A, f, "CLEAN", null, true)).toBe(true);
    expect(await record(A, f, "BLOCKED", "x", false)).toBe(false);
    expect(await sqlState(() => record(A, f, "PENDING", null, false))).toBe("22023");
    expect(await sqlState(() => record(A, f, "ERROR", null, false))).toBe("22023");
  });

  it("organização errada: não grava (filtro de posse dentro da função)", async () => {
    const f = await newFile(A);
    await claimUntil(f);
    expect(await record(B, f, "CLEAN", null, true)).toBe(false);
    expect((await scanOf(f)).scanStatus).toBe("PENDING");
  });

  it("um resultado nunca guarda um URL nem uma assinatura de pedido", async () => {
    const f = await newFile(A);
    await claimUntil(f);
    expect(await sqlState(() => record(A, f, "BLOCKED", "https://x/?X-Amz-Signature=1", false))).toBe(SQLSTATE.check);
  });

  it("CLEAN sem SHA-256 verificado é recusado (CHECK)", async () => {
    const f = await newFile(A);
    await claimUntil(f);
    expect(await sqlState(() => record(A, f, "CLEAN", null, false))).toBe(SQLSTATE.check);
  });
});

describe("falhas e repetição", () => {
  it("1.ª e 2.ª falha: volta à fila daqui a 5 min; 3.ª: ERROR com WARNING", async () => {
    const f = await newFile(A);
    await claimUntil(f);
    expect(await fail(A, f, "R2 ou antivírus indisponível")).toBe("retry");
    const s = await scanOf(f);
    expect(s.scanStatus).toBe("PENDING");
    // Medido com o relógio da base (não o do anfitrião: o da VM do Docker pode ir uns ms à frente).
    const waitMin = Number((await owner.query(
      `SELECT extract(epoch FROM "scanStartedAt" + interval '2 hours' - clock_timestamp()) / 60 AS m FROM "FileObject" WHERE id = $1`, [f],
    )).rows[0].m);
    expect(waitMin).toBeGreaterThan(4);
    expect(waitMin).toBeLessThanOrEqual(5);
    // Simula a passagem do tempo (dono): duas reservas mais.
    for (const n of [2, 3]) {
      await owner.query(`UPDATE "FileObject" SET "scanStartedAt" = now() - interval '3 hours' WHERE id = $1`, [f]);
      await claimUntil(f);
      expect((await scanOf(f)).scanAttempts).toBe(n);
      expect(await fail(A, f, "clamd indisponível")).toBe(n < 3 ? "retry" : "error");
    }
    expect(await scanOf(f)).toMatchObject({ scanStatus: "ERROR", scanResult: "clamd indisponível" });
    const audit = await owner.query(`SELECT severity FROM "AuditLog" WHERE "entityId" = $1 AND action = 'file.scan.error'`, [f]);
    expect(audit.rows).toEqual([{ severity: "WARNING" }]);
  });

  it("um verificador que parou a meio da 3.ª tentativa: a reserva expira e o ficheiro passa a ERROR", async () => {
    const f = await newFile(A);
    await owner.query(`UPDATE "FileObject" SET "scanAttempts" = 3, "scanStartedAt" = now() - interval '3 hours' WHERE id = $1`, [f]);
    await claim();
    expect((await scanOf(f)).scanStatus).toBe("ERROR");
  });

  it("dois verificadores ao mesmo tempo nunca reservam o mesmo ficheiro (SKIP LOCKED)", async () => {
    const files = [await newFile(A), await newFile(A), await newFile(A)];
    const s2 = new pg.Client({ connectionString: inject("scannerUrl") });
    await s2.connect();
    try {
      const got: string[] = [];
      for (let i = 0; i < 10; i++) {
        const [a, b] = await Promise.all([claim(), s2.query(`SELECT * FROM scanner_claim()`).then((r) => r.rows as { file_id: string }[])]);
        for (const r of [...a, ...b]) got.push(r.file_id);
        if (files.every((f) => got.includes(f))) break;
      }
      expect(new Set(got).size).toBe(got.length);
      for (const f of files) expect(got).toContain(f);
    } finally {
      await s2.end();
    }
  });

  it("ERROR → PENDING só pela aplicação, limpo, na organização do contexto", async () => {
    const f = await newFile(A);
    await owner.query(`UPDATE "FileObject" SET "scanAttempts" = 3, "scanStartedAt" = now() - interval '3 hours' WHERE id = $1`, [f]);
    await claim();
    expect((await scanOf(f)).scanStatus).toBe("ERROR");
    // Outra organização ou sem contexto: nada.
    expect((await inTenant(app, B.orgId, B.ownerUserId, () => app.query(`SELECT app_request_rescan($1) AS ok`, [f]))).rows[0].ok).toBe(false);
    const bare = await connect("app");
    try {
      expect((await bare.query(`SELECT app_request_rescan($1) AS ok`, [f])).rows[0].ok).toBe(false);
    } finally {
      await bare.end();
    }
    expect((await inTenant(app, A.orgId, A.ownerUserId, () => app.query(`SELECT app_request_rescan($1) AS ok`, [f]))).rows[0].ok).toBe(true);
    expect(await scanOf(f)).toMatchObject({ scanStatus: "PENDING", scanAttempts: 0, scanResult: null, scannedAt: null });
    // De CLEAN não volta.
    await claimUntil(f);
    await record(A, f, "CLEAN", null, true);
    expect((await inTenant(app, A.orgId, A.ownerUserId, () => app.query(`SELECT app_request_rescan($1) AS ok`, [f]))).rows[0].ok).toBe(false);
  });
});

describe("transições recusadas pelo trigger (mesmo ao dono do esquema)", () => {
  async function scanned(status: string): Promise<string> {
    const f = await newFile(A);
    await claimUntil(f);
    await record(A, f, status, status === "BLOCKED" ? "Eicar" : null, status === "CLEAN" || status === "NOT_SCANNED");
    return f;
  }

  it.each(["CLEAN", "BLOCKED", "CHECKSUM_MISMATCH", "NOT_SCANNED"])("%s não volta a PENDING nem muda para outro", async (status) => {
    const f = await scanned(status);
    for (const to of ["PENDING", "CLEAN", "ERROR"].filter((s) => s !== status)) {
      expect(await sqlState(() => owner.query(`UPDATE "FileObject" SET "scanStatus" = $2, "scannedAt" = now(), "sha256VerifiedAt" = now(), "deletedAt" = coalesce("deletedAt", now()) WHERE id = $1`, [f, to])), `${status} → ${to}`)
        .toBe(SQLSTATE.check);
    }
    expect(await sqlState(() => owner.query(`UPDATE "FileObject" SET "scanResult" = 'outro' WHERE id = $1`, [f]))).toBe(SQLSTATE.check);
  });

  it("BLOCKED e CHECKSUM_MISMATCH eliminados não se restauram (D4)", async () => {
    const blocked = await scanned("BLOCKED");
    expect(await sqlState(() => owner.query(`UPDATE "FileObject" SET "deletedAt" = NULL, "purgeAt" = NULL WHERE id = $1`, [blocked]))).toBe(SQLSTATE.check);
    const mismatch = await scanned("CHECKSUM_MISMATCH");
    // Preparação sem utilizador (caminho de sistema): com sessão, eliminar exige a autorização do OWNER (ADR-033).
    await inTenant(app, A.orgId, null, () => app.query(`UPDATE "FileObject" SET "deletedAt" = now(), "purgeAt" = now() + interval '30 days' WHERE id = $1`, [mismatch]));
    expect(await sqlState(() => inTenant(app, A.orgId, A.ownerUserId, () => app.query(`UPDATE "FileObject" SET "deletedAt" = NULL, "purgeAt" = NULL WHERE id = $1`, [mismatch]))))
      .toBe(SQLSTATE.check);
  });

  it("um CLEAN eliminado restaura-se normalmente", async () => {
    const f = await scanned("CLEAN");
    await inTenant(app, A.orgId, null, () => app.query(`UPDATE "FileObject" SET "deletedAt" = now(), "purgeAt" = now() + interval '30 days' WHERE id = $1`, [f]));
    expect(await sqlState(() => inTenant(app, A.orgId, A.ownerUserId, () => app.query(`UPDATE "FileObject" SET "deletedAt" = NULL, "purgeAt" = NULL WHERE id = $1`, [f]))))
      .toBe(SQLSTATE.ok);
  });

  it("um envio por concluir não sai de PENDING", async () => {
    const f = await newFile(A, { status: "PENDING", checksumSha256: null, etag: null, completedAt: null });
    expect(await sqlState(() => owner.query(`UPDATE "FileObject" SET "scanStatus" = 'ERROR', "scannedAt" = now() WHERE id = $1`, [f]))).toBe(SQLSTATE.check);
  });
});

describe("entregáveis: só ficheiros verificados (D3)", () => {
  async function deliverable(t: Tenant): Promise<string> {
    const d = id();
    await inTenant(app, t.orgId, t.ownerUserId, () => insert(app, "Deliverable", {
      id: d, organizationId: t.orgId, projectId: t.projectId, title: "Entrega", status: "DRAFT", updatedAt: new Date().toISOString(),
    }));
    return d;
  }
  const publish = (t: Tenant, d: string) => inTenant(app, t.orgId, t.ownerUserId, () =>
    app.query(`UPDATE "Deliverable" SET status = 'PUBLISHED', "publishedAt" = now() WHERE id = $1`, [d]));

  it("publicar com um ficheiro por verificar: recusado; depois de CLEAN: aceite", async () => {
    const d = await deliverable(A);
    const f = await newFile(A, { deliverableId: d });
    expect(await sqlState(() => publish(A, d))).toBe(SQLSTATE.check);
    await claimUntil(f);
    await record(A, f, "CLEAN", null, true);
    expect(await sqlState(() => publish(A, d))).toBe(SQLSTATE.ok);
  });

  it("um ficheiro bloqueado (eliminado) não impede publicar o resto", async () => {
    const d = await deliverable(A);
    const f = await newFile(A, { deliverableId: d });
    await claimUntil(f);
    await record(A, f, "BLOCKED", "Eicar", false);
    expect(await sqlState(() => publish(A, d))).toBe(SQLSTATE.ok);
  });

  // Mapa das regras (fase 9): o outro lado do §2.6. O envio cria a linha já com o deliverableId (o
  // startUpload passa-o no INSERT); a base aceita-o por verificar, e o download espera pelo resultado
  // (downloads.test.ts › «por verificar ou em erro: 409 «em verificação» para a equipa e para o cliente, …»).
  it("um envio novo para um entregável já publicado: aceite por verificar; o entregável continua publicado", async () => {
    const d = await deliverable(A);
    await publish(A, d);
    const f = await newFile(A, { deliverableId: d });
    expect((await scanOf(f)).scanStatus).toBe("PENDING");
    const row = (await owner.query(`SELECT d.status, f."deliverableId" FROM "FileObject" f JOIN "Deliverable" d ON d.id = f."deliverableId" WHERE f.id = $1`, [f])).rows[0];
    expect(row).toEqual({ status: "PUBLISHED", deliverableId: d });
  });

  it("associar um ficheiro por verificar a um entregável já publicado: recusado", async () => {
    const d = await deliverable(A);
    await publish(A, d);
    const f = await newFile(A);
    expect(await sqlState(() => inTenant(app, A.orgId, A.ownerUserId, () => app.query(`UPDATE "FileObject" SET "deliverableId" = $2 WHERE id = $1`, [f, d]))))
      .toBe(SQLSTATE.check);
    await claimUntil(f);
    await record(A, f, "CLEAN", null, true);
    expect(await sqlState(() => inTenant(app, A.orgId, A.ownerUserId, () => app.query(`UPDATE "FileObject" SET "deliverableId" = $2 WHERE id = $1`, [f, d]))))
      .toBe(SQLSTATE.ok);
  });
});
