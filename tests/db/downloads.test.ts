// Fase 6 do armazenamento (ST-6.1 a ST-6.3): saldo do projecto calculado do livro-razão, download
// com bloqueio financeiro e libertação administrativa, contra a base dos testes (RLS, triggers do
// livro-razão, privilégios por coluna) e o S3 local (Versity, global-setup.ts).
//
// As facturas, pagamentos, reembolsos e notas de crédito são feitos como a facturação os fará
// (ADR-013 §4.4): tudo numa transacção, com o saldo da factura igual ao do livro-razão.
import { createHash, randomBytes } from "node:crypto";
import { CreateBucketCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { DownloadDeps, DownloadResult } from "@/application/storage/download";
import type { Actor } from "@/domain/identity/authorization";
import { SQLSTATE, connect, id, inTenant, insert, newUser, seedTenant, sqlState, type Tenant } from "./helpers";

const bucket = "versaostudio-downloads";
const request = { ip: "10.1.2.3", userAgent: "vitest" };
const now = () => new Date().toISOString();

let app: pg.Client;
let owner: pg.Client;
let T: Tenant;
let other: Tenant;
let ownerActor: Actor;
let deps: DownloadDeps;
let s3: S3Client;
let dl: typeof import("@/application/storage/download");
let releases: import("@/infra/storage/download-store").PrismaReleaseStore;

const openLimiter = { hit: async () => ({ allowed: true, retryAfterSeconds: 0 }) };

beforeAll(async () => {
  process.env.DATABASE_URL = inject("appUrl");
  process.env.REDIS_URL = inject("redisUrl");
  process.env.APP_URL = "http://localhost:3000";
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("base64url");
  app = await connect("app");
  owner = await connect("owner");
  T = await seedTenant(app, `dl-${id().slice(0, 6)}`);
  other = await seedTenant(app, `dl2-${id().slice(0, 6)}`);
  ownerActor = { userId: T.ownerUserId, organizationId: T.orgId, role: "OWNER", grants: [] };
  dl = await import("@/application/storage/download");
  const { PrismaDownloadStore, PrismaReleaseStore } = await import("@/infra/storage/download-store");
  const { R2ObjectStorage } = await import("@/infra/storage/r2-storage");
  const endpoint = inject("s3Endpoint");
  const credentials = { accessKeyId: inject("s3AccessKey"), secretAccessKey: inject("s3SecretKey") };
  s3 = new S3Client({ region: "auto", endpoint, forcePathStyle: true, credentials });
  await s3.send(new CreateBucketCommand({ Bucket: bucket })).catch(() => undefined);
  deps = { store: new PrismaDownloadStore(), storage: new R2ObjectStorage({ endpoint, bucket, ...credentials }), limiter: openLimiter, clock: { now: () => new Date() } };
  releases = new PrismaReleaseStore();
});
afterAll(async () => {
  const { db } = await import("@/infra/db/prisma");
  await db().$disconnect();
  for (const c of [app, owner]) await c.end();
  s3.destroy();
});

// ── Dados de teste ──────────────────────────────────────────────────────────────────────────────

let seq = 0;
const tx = <R>(t: Tenant, work: () => Promise<R>) => inTenant(app, t.orgId, t.ownerUserId, work);

async function newProject(t: Tenant = T, clientId = t.clientId): Promise<string> {
  const projectId = id();
  await insert(owner, "Project", { id: projectId, organizationId: t.orgId, clientId, code: `DL-${++seq}-${projectId.slice(0, 6)}`, name: "Projecto", type: "PHOTOGRAPHY", updatedAt: now() });
  return projectId;
}

async function ledger(t: Tenant, e: { entryType: string; direction: "DEBIT" | "CREDIT"; amountMinor: bigint; invoiceId?: string | null; paymentId?: string | null; refundId?: string | null; projectId?: string | null; reversalOfId?: string; currency?: string }): Promise<string> {
  const entryId = id();
  await insert(app, "LedgerEntry", {
    id: entryId, organizationId: t.orgId, entryType: e.entryType, direction: e.direction, amountMinor: e.amountMinor.toString(),
    currency: e.currency ?? "AOA", invoiceId: e.invoiceId ?? null, paymentId: e.paymentId ?? null, refundId: e.refundId ?? null,
    projectId: e.projectId ?? null, reversalOfId: e.reversalOfId ?? null, description: e.entryType,
  });
  return entryId;
}

/** Factura emitida (rascunho → linha → número e saldo → movimento), com IVA a 0 para contas simples. */
async function issueInvoice(projectId: string | null, total: bigint, o: { t?: Tenant; currency?: string; clientId?: string; type?: "INVOICE" | "PROFORMA" } = {}): Promise<string> {
  const t = o.t ?? T;
  const invoiceId = id();
  await tx(t, async () => {
    await insert(app, "Invoice", {
      id: invoiceId, organizationId: t.orgId, clientId: o.clientId ?? t.clientId, projectId, type: o.type ?? "INVOICE", currency: o.currency ?? "AOA",
      subtotalMinor: total.toString(), taxRate: 0, taxMinor: "0", totalMinor: total.toString(), updatedAt: now(),
    });
    await insert(app, "InvoiceLine", { id: id(), organizationId: t.orgId, invoiceId, description: "Serviço", quantity: 1, unitAmountMinor: total.toString(), taxRate: 0, totalMinor: total.toString() });
    await app.query(`UPDATE "Invoice" SET status = 'ISSUED', number = $2, "issuedAt" = now(), "dueMinor" = "totalMinor" WHERE id = $1`, [invoiceId, `FT DL2026/${String(++seq).padStart(6, "0")}`]);
    await ledger(t, { entryType: "INVOICE_ISSUED", direction: "DEBIT", amountMinor: total, invoiceId, currency: o.currency });
  });
  return invoiceId;
}

async function pay(invoiceId: string, amount: bigint, t: Tenant = T): Promise<string> {
  const paymentId = id();
  await tx(t, async () => {
    const inv = (await app.query(`SELECT "dueMinor", "paidMinor", currency, "clientId" FROM "Invoice" WHERE id = $1`, [invoiceId])).rows[0];
    const due = BigInt(inv.dueMinor) - amount;
    await insert(app, "Payment", { id: paymentId, organizationId: t.orgId, invoiceId, clientId: inv.clientId, provider: "EMIS", method: "MULTICAIXA_EXPRESS", status: "CAPTURED", currency: inv.currency, amountMinor: amount.toString(), netMinor: amount.toString(), capturedAt: now(), updatedAt: now() });
    await ledger(t, { entryType: "PAYMENT_RECEIVED", direction: "CREDIT", amountMinor: amount, invoiceId, paymentId, currency: inv.currency });
    await app.query(`UPDATE "Invoice" SET "dueMinor" = $2, "paidMinor" = "paidMinor" + $3, status = $4 WHERE id = $1`,
      [invoiceId, due.toString(), amount.toString(), due === 0n ? "PAID" : "PARTIALLY_PAID"]);
  });
  return paymentId;
}

async function refund(invoiceId: string, paymentId: string, amount: bigint): Promise<string> {
  const refundId = id();
  await tx(T, async () => {
    await insert(app, "Refund", { id: refundId, organizationId: T.orgId, paymentId, amountMinor: amount.toString(), reason: "Reembolso parcial", status: "COMPLETED", requestedById: T.ownerUserId });
    const paid = BigInt((await app.query(`SELECT "amountMinor" FROM "Payment" WHERE id = $1`, [paymentId])).rows[0].amountMinor);
    await app.query(`UPDATE "Payment" SET "refundedMinor" = $2, status = $3 WHERE id = $1`, [paymentId, amount.toString(), amount === paid ? "REFUNDED" : "PARTIALLY_REFUNDED"]);
    // Só o reembolso: refundId, sem paymentId nem invoiceId (o projecto vem do pagamento → factura).
    await ledger(T, { entryType: "REFUND_ISSUED", direction: "DEBIT", amountMinor: amount, invoiceId, paymentId, refundId });
    await app.query(`UPDATE "Invoice" SET "dueMinor" = "dueMinor" + $2, "paidMinor" = "paidMinor" - $2, status = 'PARTIALLY_PAID' WHERE id = $1`, [invoiceId, amount.toString()]);
  });
  return refundId;
}

async function creditNote(originalId: string, amount: bigint): Promise<void> {
  const noteId = id();
  await tx(T, async () => {
    await insert(app, "Invoice", { id: noteId, organizationId: T.orgId, clientId: T.clientId, type: "CREDIT_NOTE", creditNoteOfId: originalId, subtotalMinor: amount.toString(), taxRate: 0, taxMinor: "0", totalMinor: amount.toString(), updatedAt: now() });
    await insert(app, "InvoiceLine", { id: id(), organizationId: T.orgId, invoiceId: noteId, description: "Crédito", quantity: 1, unitAmountMinor: amount.toString(), taxRate: 0, totalMinor: amount.toString() });
    await app.query(`UPDATE "Invoice" SET status = 'ISSUED', number = $2, "issuedAt" = now(), "dueMinor" = 0 WHERE id = $1`, [noteId, `NC DL2026/${String(++seq).padStart(6, "0")}`]);
    await ledger(T, { entryType: "CREDIT_NOTE", direction: "CREDIT", amountMinor: amount, invoiceId: originalId });
    await app.query(`UPDATE "Invoice" SET "dueMinor" = "dueMinor" - $2, status = CASE WHEN "dueMinor" - $2 = 0 THEN 'PAID'::"InvoiceStatus" ELSE status END WHERE id = $1`, [originalId, amount.toString()]);
  });
}

/** Saldo pela função da base, como a aplicação o lê. */
async function balance(projectId: string, t: Tenant = T): Promise<Record<string, string>> {
  const rows = await tx(t, async () => (await app.query<{ currency: string; balanceMinor: string }>(`SELECT currency, "balanceMinor"::text FROM app_project_balance($1)`, [projectId])).rows);
  return Object.fromEntries(rows.map((r) => [r.currency, r.balanceMinor]));
}
/** Saldo calculado à parte, pelo dono, directamente dos movimentos. */
async function ledgerSum(projectId: string): Promise<Record<string, string>> {
  const rows = (await owner.query<{ currency: string; s: string }>(
    `SELECT currency, sum(CASE direction WHEN 'DEBIT' THEN "amountMinor" ELSE -"amountMinor" END)::text AS s FROM "LedgerEntry" WHERE "projectId" = $1 GROUP BY currency`, [projectId])).rows;
  return Object.fromEntries(rows.map((r) => [r.currency, r.s]));
}

interface Delivery { projectId: string; deliverableId: string; fileId: string; body: Buffer }

/** Entregável publicado com um ficheiro concluído no S3. */
async function delivery(o: { t?: Tenant; projectId?: string; clientId?: string; isProtected?: boolean; status?: string; downloadLimit?: number | null; expiresAt?: string | null; withDeliverable?: boolean; fileStatus?: "COMPLETED" | "PENDING"; deleted?: boolean; scan?: "CLEAN" | "PENDING" | "NOT_SCANNED" | "CHECKSUM_MISMATCH" | "ERROR" } = {}): Promise<Delivery> {
  const t = o.t ?? T;
  const projectId = o.projectId ?? await newProject(t);
  const deliverableId = id();
  if (o.withDeliverable !== false) {
    await insert(owner, "Deliverable", {
      id: deliverableId, organizationId: t.orgId, projectId, title: "Masters", status: o.status ?? "PUBLISHED", isProtected: o.isProtected ?? true,
      publishedAt: (o.status ?? "PUBLISHED") === "DRAFT" ? null : now(), downloadLimit: o.downloadLimit ?? null, expiresAt: o.expiresAt ?? null, updatedAt: now(),
    });
  }
  const fileId = id();
  const key = `org/${t.orgId}/files/${fileId}`;
  const body = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(2000)]);
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body }));
  await insert(owner, "FileObject", {
    id: fileId, organizationId: t.orgId, projectId, clientId: o.clientId ?? t.clientId, deliverableId: o.withDeliverable === false ? null : deliverableId,
    bucket, storageKey: key, fileName: "Capa final — versão 2.png", mimeType: "image/png", kind: "PHOTO", sizeBytes: String(body.length), uploadedById: t.ownerUserId,
  });
  if ((o.fileStatus ?? "COMPLETED") === "COMPLETED") {
    await owner.query(`UPDATE "FileObject" SET status = 'COMPLETED', etag = $3, "checksumSha256" = $2, "completedAt" = now() WHERE id = $1`, [fileId, "0".repeat(64), createHash("md5").update(body).digest("hex")]);
    // Fase 8: só um ficheiro verificado se descarrega. Os testes da regra financeira partem de CLEAN
    // (o resultado, como o verificador o grava; aqui pelo dono do esquema).
    const scan = o.scan ?? "CLEAN";
    if (scan !== "PENDING") {
      await owner.query(`UPDATE "FileObject" SET "scanStatus" = $2::"FileScanStatus", "scannedAt" = now(),
        "sha256VerifiedAt" = CASE WHEN $2::text IN ('CLEAN', 'NOT_SCANNED') THEN now() END WHERE id = $1`, [fileId, scan]);
    }
  }
  if (o.deleted) await owner.query(`UPDATE "FileObject" SET "deletedAt" = now() WHERE id = $1`, [fileId]);
  return { projectId, deliverableId, fileId, body };
}

async function member(role: string, t: Tenant = T): Promise<Actor> {
  const userId = await newUser(owner, role.toLowerCase());
  await insert(owner, "Membership", { id: id(), organizationId: t.orgId, userId, role, updatedAt: now() });
  return { userId, organizationId: t.orgId, role: role as Actor["role"], grants: [] };
}

async function clientActor(clientId = T.clientId, t: Tenant = T): Promise<Actor> {
  const userId = await newUser(owner, "portal");
  await insert(owner, "ClientUser", { id: id(), organizationId: t.orgId, clientId, userId });
  return { userId, organizationId: t.orgId, role: "CLIENT", grants: [] };
}

/** Código e mensagem do erro da base (para provar QUAL regra recusou, não só que algo recusou). */
async function dbError(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return "OK";
  } catch (error) {
    return `${(error as { code?: string }).code}: ${(error as Error).message}`;
  }
}

const download = (actor: Actor, fileId: string, d: DownloadDeps = deps) => dl.downloadFile(d, actor, fileId, request);
const code = (r: DownloadResult) => (r.ok ? "ok" : r.code);
const accessLog = async (fileId: string) => (await owner.query<{ action: string; reason: string | null; bytesServed: string | null; userId: string }>(
  `SELECT action, reason, "bytesServed"::text, "userId" FROM "FileAccessLog" WHERE "fileId" = $1 ORDER BY at, id`, [fileId])).rows;

// ── ST-6.1: o saldo vem do livro-razão ──────────────────────────────────────────────────────────

describe("livro-razão por projecto (ST-6.1)", () => {
  it("o movimento herda o projecto da factura; um projecto diferente é recusado", async () => {
    const p = await newProject();
    const inv = await issueInvoice(p, 1000n);
    expect((await owner.query(`SELECT "projectId" FROM "LedgerEntry" WHERE "invoiceId" = $1`, [inv])).rows[0].projectId).toBe(p);
    const q = await newProject();
    // Um pagamento válido em tudo (saldo da factura acertado), excepto o projecto: só a regra nova o recusa.
    const payWithProject = (projectId: string) => tx(T, async () => {
      const payId = id();
      await insert(app, "Payment", { id: payId, organizationId: T.orgId, invoiceId: inv, clientId: T.clientId, provider: "EMIS", method: "MULTICAIXA_EXPRESS", status: "CAPTURED", amountMinor: "10", netMinor: "10", capturedAt: now(), updatedAt: now() });
      await ledger(T, { entryType: "PAYMENT_RECEIVED", direction: "CREDIT", amountMinor: 10n, invoiceId: inv, paymentId: payId, projectId });
      await app.query(`UPDATE "Invoice" SET "dueMinor" = "dueMinor" - 10, "paidMinor" = "paidMinor" + 10, status = 'PARTIALLY_PAID' WHERE id = $1`, [inv]);
    });
    expect(await dbError(() => payWithProject(q))).toBe("23514: o projecto do movimento tem de ser o da fatura");
    expect(await dbError(() => payWithProject(p))).toBe("OK");
  });

  it("pagamento e reembolso herdam o projecto pela factura; o estorno mantém-no", async () => {
    const p = await newProject();
    const inv = await issueInvoice(p, 1000n);
    const payment = await pay(inv, 400n);
    const refundId = await refund(inv, payment, 100n);
    const rows = (await owner.query(`SELECT "entryType", "projectId" FROM "LedgerEntry" WHERE "invoiceId" = $1 OR "refundId" = $2`, [inv, refundId])).rows;
    expect(rows.map((r) => r.projectId)).toEqual([p, p, p]);
    // Estorno do pagamento: mesmo projecto; com outro projecto, recusado.
    const paymentEntry = (await owner.query(`SELECT id FROM "LedgerEntry" WHERE "paymentId" = $1 AND "entryType" = 'PAYMENT_RECEIVED'`, [payment])).rows[0].id;
    const q = await newProject();
    expect(await sqlState(() => tx(T, async () => {
      await ledger(T, { entryType: "ADJUSTMENT", direction: "DEBIT", amountMinor: 400n, invoiceId: inv, paymentId: payment, reversalOfId: paymentEntry, projectId: q });
    }))).toBe(SQLSTATE.check);
  });

  it("pagamento sem factura: projecto explícito só do cliente do pagamento", async () => {
    const otherClient = id();
    await insert(owner, "Client", { id: otherClient, organizationId: T.orgId, name: "Outro cliente", email: `outro-${otherClient}@exemplo.ao`, updatedAt: now() });
    const mine = await newProject();
    const theirs = await newProject(T, otherClient);
    const advance = async (projectId: string, clientId: string | null) => tx(T, async () => {
      const payId = id();
      await insert(app, "Payment", { id: payId, organizationId: T.orgId, clientId, provider: "EMIS", method: "MULTICAIXA_EXPRESS", status: "CAPTURED", amountMinor: "50", netMinor: "50", capturedAt: now(), updatedAt: now() });
      await ledger(T, { entryType: "PAYMENT_RECEIVED", direction: "CREDIT", amountMinor: 50n, paymentId: payId, projectId });
    });
    expect(await sqlState(() => advance(mine, T.clientId))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => advance(theirs, T.clientId))).toBe(SQLSTATE.check);
    expect(await sqlState(() => advance(mine, null))).toBe(SQLSTATE.check);
    expect(await balance(mine)).toEqual({ AOA: "-50" });
  });

  it("saldo do download = soma do livro-razão: factura, pagamento, reembolso, nota de crédito, por moeda", async () => {
    const p = await newProject();
    expect(await balance(p)).toEqual({});
    const inv = await issueInvoice(p, 10_000n);
    expect(await balance(p)).toEqual({ AOA: "10000" });
    const payment = await pay(inv, 10_000n);
    expect(await balance(p)).toEqual({ AOA: "0" });
    await refund(inv, payment, 2_500n);
    expect(await balance(p)).toEqual({ AOA: "2500" });
    await creditNote(inv, 2_500n);
    expect(await balance(p)).toEqual({ AOA: "0" });
    await issueInvoice(p, 300n, { currency: "USD" });
    expect(await balance(p)).toEqual({ AOA: "0", USD: "300" });
    expect(await balance(p)).toEqual(await ledgerSum(p));
  });

  it("o saldo só se vê na organização do contexto; sem contexto, nada", async () => {
    const p = await newProject();
    await issueInvoice(p, 700n);
    expect(await balance(p)).toEqual({ AOA: "700" });
    expect(await balance(p, other)).toEqual({});
    const fresh = await connect("app");
    try {
      expect((await fresh.query(`SELECT * FROM app_project_balance($1)`, [p])).rows).toEqual([]);
    } finally {
      await fresh.end();
    }
  });

  it("Project.balanceMinor e Project.financialStatus: a aplicação não os escreve; o resto do projecto sim", async () => {
    const p = await newProject();
    const asApp = (sql: string, params: unknown[]) => sqlState(() => tx(T, () => app.query(sql, params)));
    expect(await asApp(`UPDATE "Project" SET "balanceMinor" = 0 WHERE id = $1`, [p])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await asApp(`UPDATE "Project" SET "financialStatus" = 'PAGO' WHERE id = $1`, [p])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await asApp(`INSERT INTO "Project" (id, "organizationId", "clientId", code, name, type, "financialStatus", "updatedAt") VALUES ($1, $2, $3, $4, 'x', 'PHOTOGRAPHY', 'PAGO', now())`, [id(), T.orgId, T.clientId, `X-${id().slice(0, 8)}`])).toBe(SQLSTATE.insufficientPrivilege);
    expect(await asApp(`UPDATE "Project" SET name = 'Novo nome' WHERE id = $1`, [p])).toBe(SQLSTATE.ok);
    expect(await asApp(`INSERT INTO "Project" (id, "organizationId", "clientId", code, name, type, "updatedAt") VALUES ($1, $2, $3, $4, 'x', 'PHOTOGRAPHY', now())`, [id(), T.orgId, T.clientId, `Y-${id().slice(0, 8)}`])).toBe(SQLSTATE.ok);
  });
});

// ── ST-6.2: download ────────────────────────────────────────────────────────────────────────────

describe("download pela equipa (ST-6.2)", () => {
  it("OWNER: URL do armazenamento de 5 min, anexo com o nome original, conteúdo certo; DOWNLOAD registado sem o URL", async () => {
    const d = await delivery();
    await issueInvoice(d.projectId, 5_000n); // em dívida: a equipa não é bloqueada (ADR-016 §2.8)
    const r = await download(ownerActor, d.fileId);
    if (!r.ok) throw new Error(r.code);
    expect(r.expiresInSeconds).toBe(300);
    const url = new URL(r.url);
    expect(url.origin).toBe(inject("s3Endpoint"));
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
    const res = await fetch(r.url);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).equals(d.body)).toBe(true);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("content-disposition")).toContain("filename*=UTF-8''Capa%20final%20%E2%80%94%20vers%C3%A3o%202.png");
    expect(await accessLog(d.fileId)).toEqual([{ action: "DOWNLOAD", reason: null, bytesServed: String(d.body.length), userId: T.ownerUserId }]);
    const logs = JSON.stringify((await owner.query(`SELECT * FROM "FileAccessLog" WHERE "fileId" = $1`, [d.fileId])).rows);
    expect(logs).not.toMatch(/X-Amz|Signature|http/i);
    // O download da equipa não gasta o limite do cliente.
    expect((await owner.query(`SELECT "downloadCount" FROM "Deliverable" WHERE id = $1`, [d.deliverableId])).rows[0].downloadCount).toBe(0);
  });

  it("Fotografia e conteúdo só nos projectos atribuídos; FINANCE_MANAGER não tem file:download", async () => {
    const d = await delivery();
    const editor = await member("CONTENT_MANAGER");
    expect(code(await download(editor, d.fileId))).toBe("not_found");
    await insert(owner, "ProjectAssignment", { id: id(), organizationId: T.orgId, projectId: d.projectId, userId: editor.userId, assignedById: T.ownerUserId });
    expect(code(await download(editor, d.fileId))).toBe("ok");
    expect(code(await download(await member("FINANCE_MANAGER"), d.fileId))).toBe("forbidden");
  });

  it("outra organização, ficheiro por concluir ou eliminado, id inexistente: 404 igual", async () => {
    const theirs = await delivery({ t: other });
    expect(code(await download(ownerActor, theirs.fileId))).toBe("not_found");
    expect(code(await download(ownerActor, (await delivery({ fileStatus: "PENDING" })).fileId))).toBe("not_found");
    expect(code(await download(ownerActor, (await delivery({ deleted: true })).fileId))).toBe("not_found");
    expect(code(await download(ownerActor, id()))).toBe("not_found");
  });

  it("limite de frequência: recusado com o tempo de espera, sem chegar à base", async () => {
    const d = await delivery();
    const limited = { ...deps, limiter: { hit: async () => ({ allowed: false, retryAfterSeconds: 42 }) } };
    expect(await download(ownerActor, d.fileId, limited)).toEqual({ ok: false, code: "rate_limited", retryAfterSeconds: 42 });
    expect(await accessLog(d.fileId)).toEqual([]);
  });

  it("Redis em baixo: o download lança antes do URL e não fica registo (falha fechado → 503 na rota)", async () => {
    const d = await delivery();
    const { Redis } = await import("ioredis");
    const { RedisRateLimiter } = await import("@/infra/cache/rate-limiter");
    // Porta 9 (discard) no loopback: nada a escutar nos testes. Opções de src/infra/cache/redis.ts.
    const redis = new Redis("redis://127.0.0.1:9", { maxRetriesPerRequest: 2, enableOfflineQueue: false, lazyConnect: true, retryStrategy: () => null });
    try {
      await expect(download(ownerActor, d.fileId, { ...deps, limiter: new RedisRateLimiter(redis) })).rejects.toThrow();
    } finally {
      redis.disconnect();
    }
    expect(await accessLog(d.fileId)).toEqual([]);
  });

  it("um URL de download expirado é recusado pelo armazenamento", async () => {
    const d = await delivery();
    const key = (await owner.query(`SELECT "storageKey" FROM "FileObject" WHERE id = $1`, [d.fileId])).rows[0].storageKey;
    const url = await deps.storage.presignGet({ key, expiresInSeconds: 1, contentDisposition: "attachment", contentType: "image/png" });
    await new Promise((r) => setTimeout(r, 2100));
    expect((await fetch(url)).status).toBe(403);
  });
});

describe("download pelo cliente: regra financeira (ST-6.2)", () => {
  it("sem factura → 402; factura em dívida → 402; pago → libertado; reembolso → 402; nota de crédito → libertado", async () => {
    const d = await delivery();
    const client = await clientActor();
    expect(code(await download(client, d.fileId))).toBe("payment_required");
    const inv = await issueInvoice(d.projectId, 8_000n);
    expect(code(await download(client, d.fileId))).toBe("payment_required");
    const payment = await pay(inv, 5_000n);
    expect(code(await download(client, d.fileId))).toBe("payment_required");
    await pay(inv, 3_000n);
    expect(code(await download(client, d.fileId))).toBe("ok");
    await refund(inv, payment, 1_000n);
    expect(code(await download(client, d.fileId))).toBe("payment_required");
    await creditNote(inv, 1_000n);
    expect(code(await download(client, d.fileId))).toBe("ok");
    const log = await accessLog(d.fileId);
    expect(log.map((l) => `${l.action}:${l.reason ?? ""}`)).toEqual([
      "ACCESS_DENIED:PAYMENT_REQUIRED", "ACCESS_DENIED:PAYMENT_REQUIRED", "ACCESS_DENIED:PAYMENT_REQUIRED", "DOWNLOAD:",
      "ACCESS_DENIED:PAYMENT_REQUIRED", "DOWNLOAD:",
    ]);
    expect((await owner.query(`SELECT "downloadCount" FROM "Deliverable" WHERE id = $1`, [d.deliverableId])).rows[0].downloadCount).toBe(2);
  });

  it("o estado guardado no projecto não conta: PAGO e saldo 0 em Project não libertam com dívida no livro-razão", async () => {
    const d = await delivery();
    await issueInvoice(d.projectId, 100n);
    await owner.query(`UPDATE "Project" SET "financialStatus" = 'PAGO', "balanceMinor" = 0 WHERE id = $1`, [d.projectId]);
    expect(code(await download(await clientActor(), d.fileId))).toBe("payment_required");
  });

  it("uma pró-forma não conta como factura emitida", async () => {
    const d = await delivery();
    // Pró-forma emitida (com número e linhas), sem movimentos: saldo 0, mas não é uma factura.
    const proforma = id();
    await tx(T, async () => {
      await insert(app, "Invoice", { id: proforma, organizationId: T.orgId, clientId: T.clientId, projectId: d.projectId, type: "PROFORMA", subtotalMinor: "0", taxRate: 0, taxMinor: "0", totalMinor: "0", updatedAt: now() });
      await insert(app, "InvoiceLine", { id: id(), organizationId: T.orgId, invoiceId: proforma, description: "Orçamento", quantity: 1, unitAmountMinor: "0", taxRate: 0, totalMinor: "0" });
      await app.query(`UPDATE "Invoice" SET status = 'ISSUED', number = $2, "issuedAt" = now() WHERE id = $1`, [proforma, `PP DL2026/${String(++seq).padStart(6, "0")}`]);
    });
    expect((await owner.query(`SELECT status FROM "Invoice" WHERE id = $1`, [proforma])).rows[0].status).toBe("ISSUED");
    expect(code(await download(await clientActor(), d.fileId))).toBe("payment_required");
  });

  // ADR-046 D10: as facturas são emitidas no VN INVOICE; no site, a cobrança é o pedido de pagamento.
  async function paymentRequest(projectId: string, amount: string): Promise<{ requestId: string; debitId: string }> {
    const requestId = id();
    const debitId = id();
    await tx(T, async () => {
      await insert(app, "PaymentRequest", {
        id: requestId, organizationId: T.orgId, clientId: T.clientId, projectId, description: "Masters do projecto", amountMinor: amount,
        codeHash: createHash("sha256").update(randomBytes(16)).digest("hex"), createdById: T.ownerUserId, updatedAt: now(),
      });
      await insert(app, "LedgerEntry", { id: debitId, organizationId: T.orgId, entryType: "PAYMENT_REQUESTED", direction: "DEBIT", amountMinor: amount, paymentRequestId: requestId, description: "Pedido de pagamento" });
    });
    return { requestId, debitId };
  }

  it("ADR-046 D10: um pedido de pagamento conta como cobrança; por pagar bloqueia e pago liberta, sem ninguém intervir", async () => {
    const client = await clientActor();
    const d = await delivery();
    expect(code(await download(client, d.fileId))).toBe("payment_required"); // sem cobrança nenhuma
    const { requestId } = await paymentRequest(d.projectId, "50000");
    expect(code(await download(client, d.fileId))).toBe("payment_required"); // em dívida
    expect(await balance(d.projectId)).toEqual({ AOA: "50000" });
    const paymentId = id();
    await tx(T, async () => {
      await insert(app, "Payment", {
        id: paymentId, organizationId: T.orgId, clientId: T.clientId, provider: "APPYPAY", method: "MULTICAIXA_REFERENCE", amountMinor: "50000", status: "INITIATED",
        merchantRef: `VD${randomBytes(7).toString("hex").toUpperCase().slice(0, 13)}`, paymentRequestId: requestId, updatedAt: now(),
      });
      await app.query(`UPDATE "Payment" SET status = 'CAPTURED', "netMinor" = "amountMinor", "capturedAt" = now() WHERE id = $1`, [paymentId]);
      await insert(app, "LedgerEntry", { id: id(), organizationId: T.orgId, entryType: "PAYMENT_RECEIVED", direction: "CREDIT", amountMinor: "50000", paymentId, description: "Pagamento por referência" });
      await app.query(`UPDATE "PaymentRequest" SET status = 'PAID', "updatedAt" = now() WHERE id = $1`, [requestId]);
    });
    expect(await balance(d.projectId)).toEqual({ AOA: "0" });
    expect(code(await download(client, d.fileId))).toBe("ok");
  });

  it("ADR-046 D10: um pedido cancelado deixa de contar; o projecto volta a não ter cobrança", async () => {
    const client = await clientActor();
    const d = await delivery();
    const { requestId, debitId } = await paymentRequest(d.projectId, "50000");
    await tx(T, async () => {
      await app.query(`UPDATE "PaymentRequest" SET status = 'CANCELLED', "cancelledById" = $2, "cancelReason" = 'Cliente desistiu do serviço', "updatedAt" = now() WHERE id = $1`, [requestId, T.ownerUserId]);
      await insert(app, "LedgerEntry", { id: id(), organizationId: T.orgId, entryType: "ADJUSTMENT", direction: "CREDIT", amountMinor: "50000", reversalOfId: debitId, description: "Pedido cancelado" });
    });
    // Saldo 0, mas a única cobrança foi cancelada: continua fechado (a brecha do ADR-016 §2.8).
    expect(await balance(d.projectId)).toEqual({ AOA: "0" });
    expect(code(await download(client, d.fileId))).toBe("payment_required");
  });

  it("várias moedas: uma em dívida bloqueia", async () => {
    const d = await delivery();
    const aoa = await issueInvoice(d.projectId, 100n);
    await pay(aoa, 100n);
    await issueInvoice(d.projectId, 50n, { currency: "USD" });
    expect(code(await download(await clientActor(), d.fileId))).toBe("payment_required");
  });

  it("pré-visualização não protegida: libertada mesmo com dívida", async () => {
    const d = await delivery({ isProtected: false });
    await issueInvoice(d.projectId, 900n);
    expect(code(await download(await clientActor(), d.fileId))).toBe("ok");
  });

  it("cliente de outro cliente da mesma organização, ou de outra organização: 404", async () => {
    const d = await delivery();
    const inv = await issueInvoice(d.projectId, 100n);
    await pay(inv, 100n);
    const someoneElse = id();
    await insert(owner, "Client", { id: someoneElse, organizationId: T.orgId, name: "Outro", email: `o-${someoneElse}@exemplo.ao`, updatedAt: now() });
    expect(code(await download(await clientActor(someoneElse), d.fileId))).toBe("not_found");
    const foreign = await clientActor(other.clientId, other);
    expect(code(await download(foreign, d.fileId))).toBe("not_found");
  });

  it("Área do Cliente (ADR-042 Fase 5): utilizador de duas empresas só descarrega da empresa activa", async () => {
    const second = id();
    await insert(owner, "Client", { id: second, organizationId: T.orgId, name: "Segunda empresa", email: `s-${second}@exemplo.ao`, updatedAt: now() });
    const ofFirst = await delivery({ isProtected: false });
    const ofSecond = await delivery({ isProtected: false, clientId: second, projectId: await newProject(T, second) });
    const base = await clientActor();
    await insert(owner, "ClientUser", { id: id(), organizationId: T.orgId, clientId: second, userId: base.userId });
    // Sem empresa activa (fluxo anterior ao portal): qualquer empresa a que o utilizador pertence.
    expect(code(await download(base, ofFirst.fileId))).toBe("ok");
    expect(code(await download(base, ofSecond.fileId))).toBe("ok");
    // Actor do portal: só a empresa escolhida; a outra é 404, como um ficheiro que não existe.
    const inFirst = { ...base, clientId: T.clientId } as Actor;
    const inSecond = { ...base, clientId: second } as Actor;
    expect(code(await download(inFirst, ofFirst.fileId))).toBe("ok");
    expect(code(await download(inFirst, ofSecond.fileId))).toBe("not_found");
    expect(code(await download(inSecond, ofSecond.fileId))).toBe("ok");
    expect(code(await download(inSecond, ofFirst.fileId))).toBe("not_found");
    // Uma empresa a que o utilizador não pertence não abre nada, mesmo indicada no actor.
    const stranger = id();
    await insert(owner, "Client", { id: stranger, organizationId: T.orgId, name: "Estranha", email: `e-${stranger}@exemplo.ao`, updatedAt: now() });
    const ofStranger = await delivery({ isProtected: false, clientId: stranger, projectId: await newProject(T, stranger) });
    expect(code(await download({ ...base, clientId: stranger } as Actor, ofStranger.fileId))).toBe("not_found");
  });

  it("fora de um entregável, ou num entregável por publicar: 404; prazo terminado: expirado", async () => {
    const client = await clientActor();
    for (const o of [{ withDeliverable: false }, { status: "DRAFT" }, { status: "ARCHIVED" }]) {
      const d = await delivery(o);
      const inv = await issueInvoice(d.projectId, 10n);
      await pay(inv, 10n);
      expect(code(await download(client, d.fileId))).toBe("not_found");
    }
    const late = await delivery({ expiresAt: new Date(Date.now() - 1000).toISOString() });
    await pay(await issueInvoice(late.projectId, 10n), 10n);
    expect(code(await download(client, late.fileId))).toBe("expired");
  });

  it("limite de downloads: o último passa uma só vez, mesmo com dois pedidos ao mesmo tempo", async () => {
    const d = await delivery({ downloadLimit: 2 });
    await pay(await issueInvoice(d.projectId, 10n), 10n);
    const client = await clientActor();
    expect(code(await download(client, d.fileId))).toBe("ok");
    const [a, b] = await Promise.all([download(client, d.fileId), download(client, d.fileId)]);
    expect([code(a), code(b)].sort()).toEqual(["limit_reached", "ok"]);
    expect(code(await download(client, d.fileId))).toBe("limit_reached");
    expect((await owner.query(`SELECT "downloadCount" FROM "Deliverable" WHERE id = $1`, [d.deliverableId])).rows[0].downloadCount).toBe(2);
    // A contagem é condicional na própria base: com o limite gasto, não sobe mesmo que a leitura
    // anterior (de outro pedido) o visse livre.
    expect(await deps.store.countDownload(client, d.deliverableId)).toBe(false);
    expect((await owner.query(`SELECT "downloadCount" FROM "Deliverable" WHERE id = $1`, [d.deliverableId])).rows[0].downloadCount).toBe(2);
  });

  it("dois pedidos que leram o limite livre ao mesmo tempo: só um URL", async () => {
    const d = await delivery({ downloadLimit: 1 });
    await pay(await issueInvoice(d.projectId, 10n), 10n);
    const client = await clientActor();
    // Os dois lêem o entregável antes de qualquer um contar (a corrida que a contagem condicional fecha).
    let reads = 0;
    let release!: () => void;
    const bothRead = new Promise<void>((r) => { release = r; });
    const racing: DownloadDeps = { ...deps, store: { ...deps.store,
      target: async (...args: Parameters<DownloadDeps["store"]["target"]>) => {
        const t = await deps.store.target(...args);
        if (++reads === 2) release();
        await bothRead;
        return t;
      },
      countDownload: (a, id2) => deps.store.countDownload(a, id2),
      logDownload: (a, t, r) => deps.store.logDownload(a, t, r),
      logDenied: (a, t, r, q) => deps.store.logDenied(a, t, r, q),
    } };
    const results = await Promise.all([download(client, d.fileId, racing), download(client, d.fileId, racing)]);
    expect(results.map(code).sort()).toEqual(["limit_reached", "ok"]);
    expect((await owner.query(`SELECT "downloadCount" FROM "Deliverable" WHERE id = $1`, [d.deliverableId])).rows[0].downloadCount).toBe(1);
  });
});

// ── ST-6.3: libertação administrativa ──────────────────────────────────────────────────────────

// ── Fase 8 (ADR-022, D3): só um ficheiro verificado se descarrega ───────────────────────────────

describe("download e verificação (fase 8)", () => {
  it("por verificar ou em erro: 409 «em verificação» para a equipa e para o cliente, ACCESS_DENIED SCAN_PENDING", async () => {
    for (const scan of ["PENDING", "ERROR"] as const) {
      const d = await delivery({ scan, isProtected: false });
      expect(code(await download(ownerActor, d.fileId)), scan).toBe("not_verified");
      expect(code(await download(await clientActor(), d.fileId)), scan).toBe("not_verified");
      expect((await accessLog(d.fileId)).map((l) => l.reason)).toEqual(["SCAN_PENDING", "SCAN_PENDING"]);
    }
  });

  it("SHA-256 diferente: 409 «bloqueado», sem URL", async () => {
    const d = await delivery({ scan: "CHECKSUM_MISMATCH", isProtected: false });
    expect(code(await download(ownerActor, d.fileId))).toBe("blocked");
    expect(code(await download(await clientActor(), d.fileId))).toBe("blocked");
    expect((await accessLog(d.fileId)).map((l) => l.reason)).toEqual(["SCAN_BLOCKED", "SCAN_BLOCKED"]);
  });

  it("vírus: o ficheiro foi eliminado logo (D4), por isso 404 igual a um que não existe", async () => {
    const d = await delivery({ scan: "PENDING", isProtected: false });
    await owner.query(`UPDATE "FileObject" SET "scanStatus" = 'BLOCKED', "scannedAt" = now(), "scanResult" = 'Eicar', "deletedAt" = now(), "purgeAt" = now() + interval '30 days' WHERE id = $1`, [d.fileId]);
    expect(code(await download(ownerActor, d.fileId))).toBe("not_found");
    expect(code(await download(await clientActor(), d.fileId))).toBe("not_found");
  });

  it("NOT_SCANNED enviado pela equipa (acima de 2 GB, SHA-256 verificado): a equipa descarrega; o cliente só com a partilha confirmada (D2; ADR-024 caso 2; ADR-025)", async () => {
    const d = await delivery({ scan: "NOT_SCANNED", isProtected: false });
    const client = await clientActor();
    expect(code(await download(ownerActor, d.fileId))).toBe("ok");
    expect(code(await download(client, d.fileId))).toBe("not_confirmed");
    await tx(T, () => app.query(`UPDATE "FileObject" SET "clientShareConfirmedAt" = now(), "clientShareConfirmedById" = $2 WHERE id = $1`, [d.fileId, T.ownerUserId]));
    expect(code(await download(client, d.fileId))).toBe("ok");
  });

  it("a verificação vem antes da regra financeira: um ficheiro por verificar não gasta o limite do cliente", async () => {
    const d = await delivery({ scan: "PENDING", isProtected: false, downloadLimit: 1 });
    expect(code(await download(await clientActor(), d.fileId))).toBe("not_verified");
    expect((await owner.query(`SELECT "downloadCount" FROM "Deliverable" WHERE id = $1`, [d.deliverableId])).rows[0].downloadCount).toBe(0);
  });
});

describe("libertação administrativa (ST-6.3)", () => {
  const reason = "Projecto institucional sem custo, aprovado pela direcção";

  it("só OWNER e FINANCE_MANAGER; liberta com dívida, AuditLog CRITICAL, nada financeiro mexe; revogar volta a bloquear", async () => {
    const d = await delivery();
    await issueInvoice(d.projectId, 2_000n);
    const client = await clientActor();
    expect(code(await download(client, d.fileId))).toBe("payment_required");

    expect(await dl.releaseDeliverable(releases, await member("ADMIN"), d.deliverableId, reason, request)).toEqual({ ok: false, code: "forbidden" });
    expect(await dl.releaseDeliverable(releases, await member("PRODUCER"), d.deliverableId, reason, request)).toEqual({ ok: false, code: "forbidden" });

    const financeBefore = (await owner.query(`SELECT (SELECT count(*) FROM "LedgerEntry" WHERE "projectId" = $1)::int AS n, (SELECT json_agg(i ORDER BY id) FROM "Invoice" i WHERE "projectId" = $1) AS inv`, [d.projectId])).rows[0];
    const finance = await member("FINANCE_MANAGER");
    expect(await dl.releaseDeliverable(releases, finance, d.deliverableId, reason, request)).toEqual({ ok: true, released: true });
    expect(code(await download(client, d.fileId))).toBe("ok");
    const financeAfter = (await owner.query(`SELECT (SELECT count(*) FROM "LedgerEntry" WHERE "projectId" = $1)::int AS n, (SELECT json_agg(i ORDER BY id) FROM "Invoice" i WHERE "projectId" = $1) AS inv`, [d.projectId])).rows[0];
    expect(financeAfter).toEqual(financeBefore);
    expect(await balance(d.projectId)).toEqual({ AOA: "2000" });

    expect(await dl.releaseDeliverable(releases, ownerActor, d.deliverableId, reason, request)).toMatchObject({ ok: false, code: "conflict" });
    expect(await dl.revokeRelease(releases, ownerActor, d.deliverableId, request)).toEqual({ ok: true, released: false });
    expect(code(await download(client, d.fileId))).toBe("payment_required");

    const audit = (await owner.query(`SELECT action, severity, "actorId", after FROM "AuditLog" WHERE "entityId" = $1 ORDER BY at, id`, [d.deliverableId])).rows;
    expect(audit).toEqual([
      { action: "deliverable.release", severity: "CRITICAL", actorId: finance.userId, after: { projectId: d.projectId, released: true, reason, balances: [{ currency: "AOA", balanceMinor: "2000" }] } },
      { action: "deliverable.release.revoke", severity: "CRITICAL", actorId: T.ownerUserId, after: { projectId: d.projectId, released: false, balances: [{ currency: "AOA", balanceMinor: "2000" }] } },
    ]);
  });

  it("justificação curta, entregável não protegido ou de outra organização: recusado", async () => {
    const d = await delivery();
    expect(await dl.releaseDeliverable(releases, ownerActor, d.deliverableId, "  curta  ", request)).toMatchObject({ ok: false, code: "invalid_input" });
    expect(await dl.releaseDeliverable(releases, ownerActor, (await delivery({ isProtected: false })).deliverableId, reason, request)).toMatchObject({ ok: false, code: "conflict" });
    expect(await dl.releaseDeliverable(releases, ownerActor, (await delivery({ t: other })).deliverableId, reason, request)).toEqual({ ok: false, code: "not_found" });
    expect(await dl.revokeRelease(releases, ownerActor, d.deliverableId, request)).toMatchObject({ ok: false, code: "conflict" });
  });

  it("a libertação não passa por cima do prazo nem do limite", async () => {
    const d = await delivery({ downloadLimit: 1 });
    await issueInvoice(d.projectId, 10n);
    await dl.releaseDeliverable(releases, ownerActor, d.deliverableId, reason, request);
    const client = await clientActor();
    expect(code(await download(client, d.fileId))).toBe("ok");
    expect(code(await download(client, d.fileId))).toBe("limit_reached");
  });

  it("CHECK: libertado sem quem nem porquê, ou com justificação curta, é recusado pela base", async () => {
    const d = await delivery();
    expect(await sqlState(() => owner.query(`UPDATE "Deliverable" SET "releasedAt" = now() WHERE id = $1`, [d.deliverableId]))).toBe(SQLSTATE.check);
    expect(await sqlState(() => owner.query(`UPDATE "Deliverable" SET "releasedAt" = now(), "releasedById" = $2, "releaseReason" = 'curta' WHERE id = $1`, [d.deliverableId, T.ownerUserId]))).toBe(SQLSTATE.check);
  });
});
