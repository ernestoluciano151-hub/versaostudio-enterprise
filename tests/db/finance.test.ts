// Integridade financeira na base (ADR-013 §4): faturas, linhas, IVA, livro-razão, pagamentos,
// reembolsos, notas de crédito, anulação e estornos. Os valores vêm do domínio
// (src/domain/billing), para provar que domínio e base calculam o mesmo.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { computeInvoiceTotals, type InvoiceLineInput } from "@/domain/billing/invoice-totals";
import { SQLSTATE, connect, connectTenant, id, inTenant, insert, seedTenant, sqlState, type Tenant } from "./helpers";

let app: pg.Client;
let owner: pg.Client;
let A: Tenant;
const now = () => new Date().toISOString();
const kz = (kwanzas: number) => BigInt(kwanzas) * 100n;

beforeAll(async () => {
  app = await connect("app");
  owner = await connect("owner");
  A = await seedTenant(app, "fin");
});
afterAll(async () => {
  await app.end();
  await owner.end();
});

let invoiceSeq = 0;
const nextNumber = () => `FT FIN2026/${String(++invoiceSeq).padStart(6, "0")}`;
const tx = <T>(work: () => Promise<T>) => inTenant(app, A.orgId, A.ownerUserId, work);

interface IssueOptions {
  discountMinor?: bigint;
  type?: "INVOICE" | "CREDIT_NOTE";
  creditNoteOfId?: string;
  currency?: string;
  /** Alterações para provocar falhas; o resto segue o domínio. */
  tamper?: { subtotalMinor?: bigint; taxMinor?: bigint; skipLedger?: boolean; ledgerAmount?: bigint };
}

/** Emite uma fatura como a aplicação deve: rascunho → linhas → número e saldo → movimento. Tudo numa transacção. */
async function issueInvoice(lines: InvoiceLineInput[], opts: IssueOptions = {}): Promise<{ id: string; totalMinor: bigint }> {
  const totals = computeInvoiceTotals(lines, opts.discountMinor ?? 0n);
  const invoiceId = id();
  const subtotal = opts.tamper?.subtotalMinor ?? totals.subtotalMinor;
  const tax = opts.tamper?.taxMinor ?? totals.taxMinor;
  const total = subtotal - totals.discountMinor + tax;
  const isCreditNote = opts.type === "CREDIT_NOTE";
  await tx(async () => {
    await insert(app, "Invoice", {
      id: invoiceId, organizationId: A.orgId, clientId: A.clientId, type: opts.type ?? "INVOICE",
      creditNoteOfId: opts.creditNoteOfId ?? null, currency: opts.currency ?? "AOA",
      subtotalMinor: subtotal.toString(), discountMinor: totals.discountMinor.toString(), taxRate: totals.taxRateBps,
      taxMinor: tax.toString(), totalMinor: total.toString(), updatedAt: now(),
    });
    for (const [i, line] of totals.lines.entries()) {
      await insert(app, "InvoiceLine", {
        id: id(), organizationId: A.orgId, invoiceId, description: `Linha ${i + 1}`, quantity: lines[i]!.quantity,
        unitAmountMinor: lines[i]!.unitAmountMinor.toString(), taxRate: line.taxRateBps, totalMinor: line.totalMinor.toString(), sortOrder: i,
      });
    }
    // Uma nota de crédito não fica em dívida: o crédito é lançado na fatura original.
    const due = isCreditNote ? 0n : total;
    await app.query(`UPDATE "Invoice" SET status = 'ISSUED', number = $2, "issuedAt" = now(), "dueMinor" = $3 WHERE id = $1`, [invoiceId, nextNumber(), due.toString()]);
    if (opts.tamper?.skipLedger) return;
    if (isCreditNote) {
      await ledger({ entryType: "CREDIT_NOTE", direction: "CREDIT", amountMinor: total, invoiceId: opts.creditNoteOfId! });
      await app.query(`UPDATE "Invoice" SET "dueMinor" = "dueMinor" - $2 WHERE id = $1`, [opts.creditNoteOfId, total.toString()]);
    } else {
      await ledger({ entryType: "INVOICE_ISSUED", direction: "DEBIT", amountMinor: opts.tamper?.ledgerAmount ?? total, invoiceId, currency: opts.currency });
    }
  });
  return { id: invoiceId, totalMinor: total };
}

async function ledger(e: { entryType: string; direction: "DEBIT" | "CREDIT"; amountMinor: bigint; invoiceId?: string; paymentId?: string; refundId?: string; reversalOfId?: string; currency?: string }): Promise<string> {
  const entryId = id();
  await insert(app, "LedgerEntry", {
    id: entryId, organizationId: A.orgId, entryType: e.entryType, direction: e.direction, amountMinor: e.amountMinor.toString(),
    currency: e.currency ?? "AOA", invoiceId: e.invoiceId ?? null, paymentId: e.paymentId ?? null, refundId: e.refundId ?? null,
    reversalOfId: e.reversalOfId ?? null, description: e.entryType,
  });
  return entryId;
}

/** Pagamento capturado da fatura: pagamento + movimento + saldo e estado da fatura, numa transacção. */
async function pay(invoiceId: string, amount: bigint, opts: { dueAfter?: bigint; status?: string } = {}): Promise<string> {
  const paymentId = id();
  await tx(async () => {
    const inv = (await app.query(`SELECT "dueMinor", "paidMinor", "totalMinor" FROM "Invoice" WHERE id = $1`, [invoiceId])).rows[0];
    const due = opts.dueAfter ?? BigInt(inv.dueMinor) - amount;
    const paid = BigInt(inv.paidMinor) + amount;
    await insert(app, "Payment", { id: paymentId, organizationId: A.orgId, invoiceId, clientId: A.clientId, provider: "EMIS", method: "MULTICAIXA_EXPRESS", status: "CAPTURED", amountMinor: amount.toString(), netMinor: amount.toString(), capturedAt: now(), updatedAt: now() });
    await ledger({ entryType: "PAYMENT_RECEIVED", direction: "CREDIT", amountMinor: amount, invoiceId, paymentId });
    await app.query(`UPDATE "Invoice" SET "dueMinor" = $2, "paidMinor" = $3, status = $4 WHERE id = $1`,
      [invoiceId, due.toString(), paid.toString(), opts.status ?? (due === 0n ? "PAID" : "PARTIALLY_PAID")]);
  });
  return paymentId;
}

const invoiceRow = async (invoiceId: string) =>
  (await owner.query(`SELECT status, "dueMinor", "paidMinor", "totalMinor" FROM "Invoice" WHERE id = $1`, [invoiceId])).rows[0];
const ledgerBalance = async (invoiceId: string) =>
  BigInt((await owner.query(`SELECT coalesce(sum(CASE direction WHEN 'DEBIT' THEN "amountMinor" ELSE -"amountMinor" END), 0) AS b FROM "LedgerEntry" WHERE "invoiceId" = $1`, [invoiceId])).rows[0].b);

const studio: InvoiceLineInput[] = [
  { quantity: 1, unitAmountMinor: kz(150_000), taxRateBps: 1400 },
  { quantity: 3, unitAmountMinor: kz(25_000), taxRateBps: 1400 },
];

describe("emissão de faturas", () => {
  it("rascunho → linhas → emissão → movimento, numa transacção: aceite e coerente", async () => {
    const inv = await issueInvoice(studio);
    expect(inv.totalMinor).toBe(kz(256_500));
    const row = await invoiceRow(inv.id);
    expect(row).toMatchObject({ status: "ISSUED", dueMinor: String(kz(256_500)), totalMinor: String(kz(256_500)) });
    expect(await ledgerBalance(inv.id)).toBe(kz(256_500));
  });

  it("emitir sem o movimento no livro-razão falha no COMMIT e não fica nada", async () => {
    const before = Number((await owner.query(`SELECT count(*) AS n FROM "Invoice" WHERE "organizationId" = $1`, [A.orgId])).rows[0].n);
    expect(await sqlState(() => issueInvoice(studio, { tamper: { skipLedger: true } }))).toBe(SQLSTATE.check);
    const after = Number((await owner.query(`SELECT count(*) AS n FROM "Invoice" WHERE "organizationId" = $1`, [A.orgId])).rows[0].n);
    expect(after).toBe(before);
  });

  it("movimento com valor diferente do total: recusado", async () => {
    expect(await sqlState(() => issueInvoice(studio, { tamper: { ledgerAmount: kz(1) } }))).toBe(SQLSTATE.check);
  });

  it("subtotal diferente da soma das linhas: recusado", async () => {
    expect(await sqlState(() => issueInvoice(studio, { tamper: { subtotalMinor: kz(225_001) } }))).toBe(SQLSTATE.check);
  });

  it("IVA diferente do calculado: recusado (mesmo com total coerente)", async () => {
    expect(await sqlState(() => issueInvoice(studio, { tamper: { taxMinor: kz(31_499) } }))).toBe(SQLSTATE.check);
  });

  it("total ≠ subtotal − desconto + IVA: recusado na própria linha", async () => {
    const bad = () => tx(() => insert(app, "Invoice", { id: id(), organizationId: A.orgId, clientId: A.clientId, subtotalMinor: "1000", taxMinor: "140", totalMinor: "1141", updatedAt: now() }));
    expect(await sqlState(bad)).toBe(SQLSTATE.check);
  });

  it("linha com total ≠ quantidade × preço: recusada", async () => {
    const invoiceId = id();
    const bad = () => tx(async () => {
      await insert(app, "Invoice", { id: invoiceId, organizationId: A.orgId, clientId: A.clientId, subtotalMinor: "0", totalMinor: "0", updatedAt: now() });
      await insert(app, "InvoiceLine", { id: id(), organizationId: A.orgId, invoiceId, description: "x", quantity: 2, unitAmountMinor: "100", totalMinor: "201" });
    });
    expect(await sqlState(bad)).toBe(SQLSTATE.check);
  });

  it("emitida sem linhas: recusada", async () => {
    const invoiceId = id();
    const bad = () => tx(async () => {
      await insert(app, "Invoice", { id: invoiceId, organizationId: A.orgId, clientId: A.clientId, subtotalMinor: "0", totalMinor: "0", updatedAt: now() });
      await app.query(`UPDATE "Invoice" SET status = 'ISSUED', number = $2, "issuedAt" = now() WHERE id = $1`, [invoiceId, nextNumber()]);
    });
    expect(await sqlState(bad)).toBe(SQLSTATE.check);
  });

  it("desconto global: aceite com uma taxa; com várias taxas, recusado", async () => {
    expect(await sqlState(() => issueInvoice([{ quantity: 2, unitAmountMinor: kz(50_000), taxRateBps: 1400 }], { discountMinor: kz(10_000) }))).toBe(SQLSTATE.ok);
    // Forçar desconto global com taxas misturadas (o domínio recusa antes; aqui prova-se a base).
    const invoiceId = id();
    const bad = () => tx(async () => {
      await insert(app, "Invoice", { id: invoiceId, organizationId: A.orgId, clientId: A.clientId, subtotalMinor: "2000", discountMinor: "100", taxRate: 1400, taxMinor: "266", totalMinor: "2166", updatedAt: now() });
      await insert(app, "InvoiceLine", { id: id(), organizationId: A.orgId, invoiceId, description: "a", quantity: 1, unitAmountMinor: "1000", taxRate: 1400, totalMinor: "1000" });
      await insert(app, "InvoiceLine", { id: id(), organizationId: A.orgId, invoiceId, description: "b", quantity: 1, unitAmountMinor: "1000", taxRate: 0, totalMinor: "1000" });
      await app.query(`UPDATE "Invoice" SET status = 'ISSUED', number = $2, "issuedAt" = now(), "dueMinor" = "totalMinor" WHERE id = $1`, [invoiceId, nextNumber()]);
      await ledger({ entryType: "INVOICE_ISSUED", direction: "DEBIT", amountMinor: 2166n, invoiceId });
    });
    expect(await sqlState(bad)).toBe(SQLSTATE.check);
  });

  it("domínio e base calculam o mesmo: 60 faturas geradas, todas aceites", async () => {
    let seed = 20261116;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % n;
    const rates = [0, 500, 700, 1400];
    for (let i = 0; i < 60; i++) {
      const multi = i % 3 === 0;
      const lines = Array.from({ length: 1 + rnd(4) }, () => ({
        quantity: 1 + rnd(9),
        unitAmountMinor: BigInt(1 + rnd(5_000_000)),
        taxRateBps: multi ? rates[rnd(4)]! : 1400,
      }));
      const subtotal = lines.reduce((s, l) => s + BigInt(l.quantity) * l.unitAmountMinor, 0n);
      const discount = multi ? 0n : BigInt(rnd(Number(subtotal / 3n) + 1));
      expect(await sqlState(() => issueInvoice(lines, { discountMinor: discount }))).toBe(SQLSTATE.ok);
    }
  });
});

describe("fatura emitida não se reescreve", () => {
  it("valores, cliente, número e linhas não mudam; não volta a rascunho; não se apaga", async () => {
    const inv = await issueInvoice(studio);
    const attempts = [
      `UPDATE "Invoice" SET "subtotalMinor" = "subtotalMinor" + 1, "totalMinor" = "totalMinor" + 1 WHERE id = $1`,
      `UPDATE "Invoice" SET number = 'FT OUTRO/1' WHERE id = $1`,
      `UPDATE "Invoice" SET "clientId" = "clientId" WHERE id = $1 AND false`, // controlo: não toca em nada
      `UPDATE "Invoice" SET status = 'DRAFT' WHERE id = $1`,
      `DELETE FROM "Invoice" WHERE id = $1`,
      `UPDATE "InvoiceLine" SET "unitAmountMinor" = 1, "totalMinor" = quantity WHERE "invoiceId" = $1`,
      `DELETE FROM "InvoiceLine" WHERE "invoiceId" = $1`,
    ];
    const results = [];
    for (const sql of attempts) results.push(await sqlState(() => tx(() => app.query(sql, [inv.id]))));
    expect(results).toEqual([SQLSTATE.integrity, SQLSTATE.integrity, SQLSTATE.ok, SQLSTATE.integrity, SQLSTATE.integrity, SQLSTATE.integrity, SQLSTATE.integrity]);
    const addLine = () => tx(() => insert(app, "InvoiceLine", { id: id(), organizationId: A.orgId, invoiceId: inv.id, description: "extra", quantity: 1, unitAmountMinor: "1", totalMinor: "1" }));
    expect(await sqlState(addLine)).toBe(SQLSTATE.integrity);
    expect(await invoiceRow(inv.id)).toMatchObject({ totalMinor: String(kz(256_500)) });
  });

  it("nem o dono do esquema reescreve uma fatura emitida", async () => {
    const inv = await issueInvoice(studio);
    expect(await sqlState(() => owner.query(`UPDATE "Invoice" SET "taxMinor" = 0, "totalMinor" = "subtotalMinor" WHERE id = $1`, [inv.id]))).toBe(SQLSTATE.integrity);
  });
});

describe("pagamentos e saldos", () => {
  it("pagamento parcial e final: saldo da fatura = livro-razão em cada passo", async () => {
    const inv = await issueInvoice(studio);
    await pay(inv.id, kz(100_000));
    expect(await invoiceRow(inv.id)).toMatchObject({ status: "PARTIALLY_PAID", dueMinor: String(kz(156_500)), paidMinor: String(kz(100_000)) });
    expect(await ledgerBalance(inv.id)).toBe(kz(156_500));
    await pay(inv.id, kz(156_500));
    expect(await invoiceRow(inv.id)).toMatchObject({ status: "PAID", dueMinor: "0" });
    expect(await ledgerBalance(inv.id)).toBe(0n);
  });

  it("saldo da fatura diferente do livro-razão: recusado e nada fica", async () => {
    const inv = await issueInvoice(studio);
    expect(await sqlState(() => pay(inv.id, kz(100_000), { dueAfter: kz(256_500) }))).toBe(SQLSTATE.check);
    const payments = await owner.query(`SELECT count(*) AS n FROM "Payment" WHERE "invoiceId" = $1`, [inv.id]);
    expect(Number(payments.rows[0].n)).toBe(0);
    expect(await ledgerBalance(inv.id)).toBe(kz(256_500));
  });

  it("pagar mais do que o devido: recusado (saldo negativo)", async () => {
    const inv = await issueInvoice(studio);
    expect(await sqlState(() => pay(inv.id, kz(256_501), { status: "PAID" }))).toBe(SQLSTATE.check);
  });

  it("PAID com saldo por pagar e PARTIALLY_PAID sem pagamento: recusados", async () => {
    const inv = await issueInvoice(studio);
    expect(await sqlState(() => pay(inv.id, kz(1_000), { status: "PAID" }))).toBe(SQLSTATE.check);
    expect(await sqlState(() => tx(() => app.query(`UPDATE "Invoice" SET status = 'PARTIALLY_PAID' WHERE id = $1`, [inv.id])))).toBe(SQLSTATE.check);
  });

  it("dois pagamentos simultâneos calculados sobre o mesmo saldo: só um confirma", async () => {
    const inv = await issueInvoice(studio);
    const c1 = await connectTenant(A.orgId);
    const c2 = await connectTenant(A.orgId);
    const payWith = async (c: pg.Client, amount: bigint) => {
      const paymentId = id();
      await insert(c, "Payment", { id: paymentId, organizationId: A.orgId, invoiceId: inv.id, provider: "EMIS", method: "MULTICAIXA_EXPRESS", status: "CAPTURED", amountMinor: amount.toString(), netMinor: amount.toString(), updatedAt: now() });
      await insert(c, "LedgerEntry", { id: id(), organizationId: A.orgId, entryType: "PAYMENT_RECEIVED", direction: "CREDIT", amountMinor: amount.toString(), invoiceId: inv.id, paymentId, description: "x" });
    };
    try {
      // Os dois leram saldo 256 500 e cada um paga 100 000 → ambos escrevem 156 500.
      await c1.query("BEGIN");
      await c2.query("BEGIN");
      await payWith(c1, kz(100_000));
      await payWith(c2, kz(100_000));
      const setDue = (c: pg.Client) => c.query(`UPDATE "Invoice" SET "dueMinor" = $2, "paidMinor" = $3, status = 'PARTIALLY_PAID' WHERE id = $1`, [inv.id, String(kz(156_500)), String(kz(100_000))]);
      await setDue(c1);
      const second = (async () => {
        await setDue(c2); // espera pelo bloqueio da linha da fatura
        return sqlState(() => c2.query("COMMIT"));
      })();
      await new Promise((r) => setTimeout(r, 200));
      const first = await sqlState(() => c1.query("COMMIT"));
      expect([first, await second].sort()).toEqual([SQLSTATE.ok, SQLSTATE.check].sort());
    } finally {
      await c1.query("ROLLBACK").catch(() => undefined);
      await c2.query("ROLLBACK").catch(() => undefined);
      await c1.end();
      await c2.end();
    }
    expect(await ledgerBalance(inv.id)).toBe(BigInt((await invoiceRow(inv.id)).dueMinor));
  });

  it("pagamento capturado: líquido = valor − comissão; comissão nunca acima do valor", async () => {
    const p = (row: Record<string, string>) => tx(() => insert(app, "Payment", { id: id(), organizationId: A.orgId, provider: "STRIPE", method: "CARD_INTERNATIONAL", status: "CAPTURED", amountMinor: "10000", updatedAt: now(), ...row }));
    expect(await sqlState(() => p({ feeMinor: "300", netMinor: "9700" }))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => p({ feeMinor: "300", netMinor: "10000" }))).toBe(SQLSTATE.check);
    expect(await sqlState(() => p({ feeMinor: "10001", netMinor: "0" }))).toBe(SQLSTATE.check);
  });

  it("pagamento numa moeda diferente da fatura: recusado", async () => {
    const inv = await issueInvoice(studio);
    const bad = () => tx(() => insert(app, "Payment", { id: id(), organizationId: A.orgId, invoiceId: inv.id, provider: "STRIPE", method: "CARD_INTERNATIONAL", currency: "EUR", amountMinor: "100", updatedAt: now() }));
    expect(await sqlState(bad)).toBe(SQLSTATE.check);
  });
});

describe("reembolsos", () => {
  it("reembolso concluído: pagamento reembolsado = soma dos reembolsos; fatura volta a ter dívida", async () => {
    const inv = await issueInvoice(studio);
    const paymentId = await pay(inv.id, kz(256_500));
    const refundId = id();
    const refund = () => tx(async () => {
      await insert(app, "Refund", { id: refundId, organizationId: A.orgId, paymentId, amountMinor: String(kz(56_500)), reason: "Sessão reduzida", status: "COMPLETED", requestedById: A.ownerUserId });
      await app.query(`UPDATE "Payment" SET "refundedMinor" = $2, status = 'PARTIALLY_REFUNDED' WHERE id = $1`, [paymentId, String(kz(56_500))]);
      await ledger({ entryType: "REFUND_ISSUED", direction: "DEBIT", amountMinor: kz(56_500), invoiceId: inv.id, paymentId, refundId });
      await app.query(`UPDATE "Invoice" SET "dueMinor" = $2, "paidMinor" = $3, status = 'PARTIALLY_PAID' WHERE id = $1`, [inv.id, String(kz(56_500)), String(kz(200_000))]);
    });
    expect(await sqlState(refund)).toBe(SQLSTATE.ok);
    expect(await ledgerBalance(inv.id)).toBe(kz(56_500));
  });

  it("reembolsado no pagamento sem o reembolso correspondente: recusado", async () => {
    const inv = await issueInvoice(studio);
    const paymentId = await pay(inv.id, kz(256_500));
    const bad = () => tx(() => app.query(`UPDATE "Payment" SET "refundedMinor" = 100, status = 'PARTIALLY_REFUNDED' WHERE id = $1`, [paymentId]));
    expect(await sqlState(bad)).toBe(SQLSTATE.check);
  });

  it("estado do pagamento coerente com o reembolsado", async () => {
    const p = (status: string, refunded: string) => () => tx(() => insert(app, "Payment", { id: id(), organizationId: A.orgId, provider: "EMIS", method: "MULTICAIXA_EXPRESS", status, amountMinor: "100", netMinor: "100", refundedMinor: refunded, updatedAt: now() }));
    expect(await sqlState(p("CAPTURED", "10"))).toBe(SQLSTATE.check);
    expect(await sqlState(p("REFUNDED", "50"))).toBe(SQLSTATE.check);
    expect(await sqlState(p("PARTIALLY_REFUNDED", "100"))).toBe(SQLSTATE.check);
  });
});

describe("correcções: nota de crédito, anulação, estorno", () => {
  it("nota de crédito reduz a dívida da fatura original; acima do total é recusada", async () => {
    const inv = await issueInvoice(studio);
    const partial: InvoiceLineInput[] = [{ quantity: 1, unitAmountMinor: kz(25_000), taxRateBps: 1400 }];
    expect(await sqlState(() => issueInvoice(partial, { type: "CREDIT_NOTE", creditNoteOfId: inv.id }))).toBe(SQLSTATE.ok);
    expect(await invoiceRow(inv.id)).toMatchObject({ status: "ISSUED", dueMinor: String(kz(256_500 - 28_500)) });
    expect(await ledgerBalance(inv.id)).toBe(kz(228_000));
    // O resto do total ainda cabe; mais um cêntimo, não.
    const tooMuch: InvoiceLineInput[] = [{ quantity: 1, unitAmountMinor: kz(200_000) + 1n, taxRateBps: 1400 }];
    expect(await sqlState(() => issueInvoice(tooMuch, { type: "CREDIT_NOTE", creditNoteOfId: inv.id }))).toBe(SQLSTATE.check);
  });

  it("nota de crédito sem fatura original, ou com saldo próprio: recusada", async () => {
    const bad = () => tx(() => insert(app, "Invoice", { id: id(), organizationId: A.orgId, clientId: A.clientId, type: "CREDIT_NOTE", subtotalMinor: "0", totalMinor: "0", updatedAt: now() }));
    expect(await sqlState(bad)).toBe(SQLSTATE.check);
  });

  it("anular: estornar os movimentos e marcar VOID com motivo; sem estornos ou sem motivo, recusado", async () => {
    const inv = await issueInvoice(studio);
    const issued = (await owner.query(`SELECT id FROM "LedgerEntry" WHERE "invoiceId" = $1`, [inv.id])).rows[0].id as string;
    const voidWithout = () => tx(() => app.query(`UPDATE "Invoice" SET status = 'VOID', "dueMinor" = 0, "voidedAt" = now(), "voidReason" = 'Erro no cliente' WHERE id = $1`, [inv.id]));
    expect(await sqlState(voidWithout)).toBe(SQLSTATE.check); // o livro-razão ainda diz que se deve o total
    const noReason = () => tx(async () => {
      await ledger({ entryType: "ADJUSTMENT", direction: "CREDIT", amountMinor: inv.totalMinor, invoiceId: inv.id, reversalOfId: issued });
      await app.query(`UPDATE "Invoice" SET status = 'VOID', "dueMinor" = 0, "voidedAt" = now() WHERE id = $1`, [inv.id]);
    });
    expect(await sqlState(noReason)).toBe(SQLSTATE.check);
    const proper = () => tx(async () => {
      await ledger({ entryType: "ADJUSTMENT", direction: "CREDIT", amountMinor: inv.totalMinor, invoiceId: inv.id, reversalOfId: issued });
      await app.query(`UPDATE "Invoice" SET status = 'VOID', "dueMinor" = 0, "voidedAt" = now(), "voidReason" = 'Erro no cliente' WHERE id = $1`, [inv.id]);
    });
    expect(await sqlState(proper)).toBe(SQLSTATE.ok);
    expect(await ledgerBalance(inv.id)).toBe(0n);
    // Anulada é definitiva.
    expect(await sqlState(() => tx(() => app.query(`UPDATE "Invoice" SET status = 'ISSUED', "dueMinor" = 0 WHERE id = $1`, [inv.id])))).toBe(SQLSTATE.integrity);
  });

  it("estorno: sentido oposto, mesmo valor e ligações, uma só vez, nunca de um estorno", async () => {
    const inv = await issueInvoice(studio);
    const paymentId = await pay(inv.id, kz(1_000));
    const original = (await owner.query(`SELECT id FROM "LedgerEntry" WHERE "paymentId" = $1`, [paymentId])).rows[0].id as string;
    const reverse = (fields: Partial<{ direction: "DEBIT" | "CREDIT"; amountMinor: bigint; invoiceId: string | undefined }>) => () => tx(async () => {
      await ledger({ entryType: "ADJUSTMENT", direction: "DEBIT", amountMinor: kz(1_000), invoiceId: inv.id, paymentId, reversalOfId: original, ...fields });
      await app.query(`UPDATE "Invoice" SET "dueMinor" = "dueMinor" + $2, "paidMinor" = 0, status = 'ISSUED' WHERE id = $1`, [inv.id, String(kz(1_000))]);
    });
    expect(await sqlState(reverse({ direction: "CREDIT" }))).toBe(SQLSTATE.check);
    expect(await sqlState(reverse({ amountMinor: kz(999) }))).toBe(SQLSTATE.check);
    expect(await sqlState(reverse({ invoiceId: undefined }))).toBe(SQLSTATE.check);
    expect(await sqlState(reverse({}))).toBe(SQLSTATE.ok);
    expect(await sqlState(reverse({}))).toBe(SQLSTATE.unique); // segunda vez
    const reversal = (await owner.query(`SELECT id FROM "LedgerEntry" WHERE "reversalOfId" = $1`, [original])).rows[0].id as string;
    const reverseReversal = () => tx(() => ledger({ entryType: "ADJUSTMENT", direction: "CREDIT", amountMinor: kz(1_000), invoiceId: inv.id, paymentId, reversalOfId: reversal }));
    expect(await sqlState(reverseReversal)).toBe(SQLSTATE.check);
    expect(await ledgerBalance(inv.id)).toBe(kz(256_500));
  });

  it("dois estornos simultâneos do mesmo movimento: só um confirma", async () => {
    const original = id();
    await tx(() => insert(app, "LedgerEntry", { id: original, organizationId: A.orgId, entryType: "ADJUSTMENT", direction: "CREDIT", amountMinor: "700", description: "x" }));
    const c1 = await connectTenant(A.orgId);
    const c2 = await connectTenant(A.orgId);
    const reversal = (c: pg.Client) => insert(c, "LedgerEntry", { id: id(), organizationId: A.orgId, entryType: "ADJUSTMENT", direction: "DEBIT", amountMinor: "700", reversalOfId: original, description: "estorno" });
    try {
      await c1.query("BEGIN");
      await c2.query("BEGIN");
      await reversal(c1);
      const second = (async () => {
        const s = await sqlState(() => reversal(c2)); // espera pelo bloqueio do original
        return s === SQLSTATE.ok ? sqlState(() => c2.query("COMMIT")) : s;
      })();
      await new Promise((r) => setTimeout(r, 200));
      const first = await sqlState(() => c1.query("COMMIT"));
      expect([first, await second].sort()).toEqual([SQLSTATE.ok, SQLSTATE.unique].sort());
    } finally {
      await c2.query("ROLLBACK").catch(() => undefined);
      await c1.end();
      await c2.end();
    }
  });

  it("movimento noutra moeda ou contra rascunho: recusado", async () => {
    const inv = await issueInvoice(studio);
    expect(await sqlState(() => tx(() => ledger({ entryType: "ADJUSTMENT", direction: "CREDIT", amountMinor: 1n, invoiceId: inv.id, currency: "EUR" })))).toBe(SQLSTATE.check);
    const draft = id();
    await tx(() => insert(app, "Invoice", { id: draft, organizationId: A.orgId, clientId: A.clientId, subtotalMinor: "0", totalMinor: "0", updatedAt: now() }));
    expect(await sqlState(() => tx(() => ledger({ entryType: "INVOICE_ISSUED", direction: "DEBIT", amountMinor: 1n, invoiceId: draft })))).toBe(SQLSTATE.check);
  });
});
