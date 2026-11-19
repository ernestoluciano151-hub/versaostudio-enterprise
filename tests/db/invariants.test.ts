// Invariantes impostos pela base, provados com dados (ADR-012, ADR-013). Os dados de negócio entram
// com o papel da aplicação (versaostudio_app), como em produção, cada organização pela sua ligação
// (contexto da RLS); o dono só é usado onde o teste é sobre ele.
import { PrismaPg } from "@prisma/adapter-pg";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";
import { SQLSTATE, connect, connectTenant, id, inTenant, insert, newUser, seedTenant, sqlState, type Tenant } from "./helpers";

let app: pg.Client; // contexto da organização A
let appB: pg.Client; // contexto da organização B
let owner: pg.Client;
let A: Tenant;
let B: Tenant;
const now = () => new Date().toISOString();

beforeAll(async () => {
  app = await connect("app");
  appB = await connect("app");
  owner = await connect("owner");
  A = await seedTenant(app, "a");
  B = await seedTenant(appB, "b");
});
afterAll(async () => {
  await app.end();
  await appB.end();
  await owner.end();
});

// Ocupação de um recurso por uma reserva. As horas são de Luanda (+01:00).
const occupy = (c: pg.Client, t: Tenant, bookingId: string, start: string, end: string, resourceId = t.resourceId) =>
  insert(c, "BookingResource", { organizationId: t.orgId, bookingId, resourceId, periodStart: start, periodEnd: end });

async function newBooking(c: pg.Client, t: Tenant): Promise<string> {
  const bookingId = id();
  await insert(c, "Booking", { id: bookingId, organizationId: t.orgId, reference: `VD-${bookingId.slice(0, 8)}`, scheduledStart: "2026-03-02T08:00:00+01:00", scheduledEnd: "2026-03-02T20:00:00+01:00", updatedAt: now() });
  return bookingId;
}

describe("reservas: o mesmo recurso nunca é ocupado duas vezes no mesmo intervalo", () => {
  it("sobreposição recusada; 12:00→12:00 aceite; outro recurso aceite; cancelar liberta", async () => {
    const first = await newBooking(app, A);
    await occupy(app, A, first, "2026-03-02T10:00:00+01:00", "2026-03-02T12:00:00+01:00");

    const overlap = await newBooking(app, A);
    expect(await sqlState(() => occupy(app, A, overlap, "2026-03-02T11:30:00+01:00", "2026-03-02T13:00:00+01:00"))).toBe(SQLSTATE.exclusion);
    expect(await sqlState(() => occupy(app, A, overlap, "2026-03-02T09:00:00+01:00", "2026-03-02T14:00:00+01:00"))).toBe(SQLSTATE.exclusion);
    // O mesmo instante noutro fuso continua a ser sobreposição (timestamptz compara instantes).
    expect(await sqlState(() => occupy(app, A, overlap, "2026-03-02T10:30:00Z", "2026-03-02T10:45:00Z"))).toBe(SQLSTATE.exclusion);

    const adjacent = await newBooking(app, A);
    expect(await sqlState(() => occupy(app, A, adjacent, "2026-03-02T12:00:00+01:00", "2026-03-02T14:00:00+01:00"))).toBe(SQLSTATE.ok);

    const otherResource = id();
    await insert(app, "Resource", { id: otherResource, organizationId: A.orgId, type: "PHOTOGRAPHER", name: "Fotógrafo" });
    const parallel = await newBooking(app, A);
    expect(await sqlState(() => occupy(app, A, parallel, "2026-03-02T10:00:00+01:00", "2026-03-02T12:00:00+01:00", otherResource))).toBe(SQLSTATE.ok);

    // Cancelar = apagar a ocupação; o horário fica livre.
    await app.query('DELETE FROM "BookingResource" WHERE "bookingId" = $1', [first]);
    expect(await sqlState(() => occupy(app, A, overlap, "2026-03-02T11:30:00+01:00", "2026-03-02T12:00:00+01:00"))).toBe(SQLSTATE.ok);
  });

  it("intervalo vazio ou invertido recusado", async () => {
    const b = await newBooking(app, A);
    expect(await sqlState(() => occupy(app, A, b, "2026-03-03T10:00:00+01:00", "2026-03-03T10:00:00+01:00"))).toBe(SQLSTATE.check);
    expect(await sqlState(() => occupy(app, A, b, "2026-03-03T11:00:00+01:00", "2026-03-03T10:00:00+01:00"))).toBe(SQLSTATE.check);
    expect(await sqlState(() => insert(app, "Booking", { id: id(), organizationId: A.orgId, reference: "VD-inv", scheduledStart: "2026-03-03T11:00:00Z", scheduledEnd: "2026-03-03T10:00:00Z", updatedAt: now() }))).toBe(SQLSTATE.check);
  });

  it("duas transacções simultâneas no mesmo horário: só uma confirma", async () => {
    const second = await connectTenant(A.orgId);
    try {
      const b1 = await newBooking(app, A);
      const b2 = await newBooking(app, A);
      await app.query("BEGIN");
      await second.query("BEGIN");
      await occupy(app, A, b1, "2026-03-04T10:00:00+01:00", "2026-03-04T12:00:00+01:00");
      // A segunda fica à espera da primeira; quando a primeira confirma, a segunda falha.
      const pending = sqlState(() => occupy(second, A, b2, "2026-03-04T11:00:00+01:00", "2026-03-04T13:00:00+01:00"));
      await new Promise((r) => setTimeout(r, 300));
      await app.query("COMMIT");
      expect(await pending).toBe(SQLSTATE.exclusion);
      await second.query("ROLLBACK");
      const count = await app.query('SELECT count(*) AS n FROM "BookingResource" WHERE "bookingId" = ANY($1)', [[b1, b2]]);
      expect(Number(count.rows[0].n)).toBe(1);
    } finally {
      await second.end();
    }
  });
});

describe("isolamento: nada aponta para dados de outra organização", () => {
  it("reserva de B não pode usar o cliente de A", async () => {
    expect(await sqlState(() => insert(appB, "Booking", { id: id(), organizationId: B.orgId, clientId: A.clientId, reference: "VD-x1", scheduledStart: "2026-03-05T10:00:00Z", scheduledEnd: "2026-03-05T11:00:00Z", updatedAt: now() }))).toBe(SQLSTATE.foreignKey);
  });

  it("reserva de B não pode ocupar o recurso de A", async () => {
    const b = await newBooking(appB, B);
    expect(await sqlState(() => occupy(appB, B, b, "2026-03-05T10:00:00Z", "2026-03-05T11:00:00Z", A.resourceId))).toBe(SQLSTATE.foreignKey);
  });

  it("entregável de B não pode pertencer ao projecto de A (regra de fecho de caixa)", async () => {
    expect(await sqlState(() => insert(appB, "Deliverable", { id: id(), organizationId: B.orgId, projectId: A.projectId, title: "Master", updatedAt: now() }))).toBe(SQLSTATE.foreignKey);
  });

  it("movimento do livro-razão de B não pode referir o pagamento de A", async () => {
    expect(await sqlState(() => insert(appB, "LedgerEntry", { id: id(), organizationId: B.orgId, entryType: "PAYMENT_RECEIVED", direction: "CREDIT", amountMinor: "150000", paymentId: A.paymentId, description: "x" }))).toBe(SQLSTATE.foreignKey);
  });

  it("fatura de B não pode ser do cliente de A", async () => {
    expect(await sqlState(() => insert(appB, "Invoice", { id: id(), organizationId: B.orgId, clientId: A.clientId, subtotalMinor: "1000", taxMinor: "140", totalMinor: "1140", updatedAt: now() }))).toBe(SQLSTATE.foreignKey);
  });

  it("acesso ao portal (ClientUser) de B não pode apontar para o cliente de A", async () => {
    const userId = await newUser(app, "cliente");
    expect(await sqlState(() => insert(appB, "ClientUser", { id: id(), organizationId: B.orgId, clientId: A.clientId, userId }))).toBe(SQLSTATE.foreignKey);
    expect(await sqlState(() => insert(app, "ClientUser", { id: id(), organizationId: A.orgId, clientId: A.clientId, userId }))).toBe(SQLSTATE.ok);
  });

  it("uma consulta filtrada pela organização só devolve dados dessa organização", async () => {
    const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: inject("appUrl"), options: "-c TimeZone=UTC" }) });
    try {
      const [clients, foreign] = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT app_set_tenant(${B.orgId}, ${B.ownerUserId})::text`;
        return [
          await tx.client.findMany({ where: { organizationId: B.orgId }, select: { id: true, organizationId: true } }),
          await tx.project.findFirst({ where: { organizationId: B.orgId, id: A.projectId } }),
        ];
      });
      expect(clients.map((c) => c.id)).toEqual([B.clientId]);
      expect(foreign).toBeNull();
    } finally {
      await prisma.$disconnect();
    }
  });
});

describe("dinheiro", () => {
  it("bigint até 9 223 372 036 854 775 807 (unidade menor), sem perda, pelo Prisma", async () => {
    const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: inject("appUrl"), options: "-c TimeZone=UTC" }) });
    try {
      const max = 9223372036854775807n;
      const back = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT app_set_tenant(${A.orgId}, ${A.ownerUserId})::text`;
        const p = await tx.payment.create({
          data: { organizationId: A.orgId, provider: "BANK_TRANSFER", method: "BANK_TRANSFER", amountMinor: max },
          select: { id: true },
        });
        return tx.payment.findUniqueOrThrow({ where: { id: p.id }, select: { amountMinor: true } });
      });
      expect(back.amountMinor).toBe(max);
      expect(typeof back.amountMinor).toBe("bigint");
    } finally {
      await prisma.$disconnect();
    }
  });

  it("montantes negativos, moeda inválida e reembolso acima do pago são recusados", async () => {
    const pay = (row: Record<string, string>) => insert(app, "Payment", { id: id(), organizationId: A.orgId, provider: "EMIS", method: "MULTICAIXA_EXPRESS", updatedAt: now(), ...row });
    expect(await sqlState(() => pay({ amountMinor: "-1" }))).toBe(SQLSTATE.check);
    expect(await sqlState(() => pay({ amountMinor: "0" }))).toBe(SQLSTATE.check);
    expect(await sqlState(() => pay({ amountMinor: "100", currency: "aoa" }))).toBe(SQLSTATE.check);
    expect(await sqlState(() => pay({ amountMinor: "100", currency: "KZ" }))).toBe(SQLSTATE.check);
    expect(await sqlState(() => pay({ amountMinor: "100", refundedMinor: "101" }))).toBe(SQLSTATE.check);
    // Reembolsado = pago: só no estado REFUNDED e com reembolsos concluídos que o somem (ADR-013 §4).
    const paymentId = id();
    expect(await sqlState(() => inTenant(app, A.orgId, A.ownerUserId, async () => {
      await insert(app, "Payment", { id: paymentId, organizationId: A.orgId, provider: "EMIS", method: "MULTICAIXA_EXPRESS", status: "REFUNDED", amountMinor: "100", netMinor: "100", refundedMinor: "100", updatedAt: now() });
      await insert(app, "Refund", { id: id(), organizationId: A.orgId, paymentId, amountMinor: "100", reason: "Sessão cancelada", status: "COMPLETED", requestedById: A.ownerUserId });
    }))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => insert(app, "Client", { id: id(), organizationId: A.orgId, name: "x", email: `neg-${id()}@exemplo.ao`, lifetimeValueMinor: "-5", updatedAt: now() }))).toBe(SQLSTATE.check);
  });

  // A CHECK continua na base. Desde a fase 6 (ADR-019) só o dono do esquema escreve estas duas
  // colunas: a aplicação perdeu o direito (provado em downloads.test.ts), por isso o teste usa o dono.
  it("projecto PAGO só com saldo zero", async () => {
    const project = (financialStatus: string, balanceMinor: string) =>
      insert(owner, "Project", { id: id(), organizationId: A.orgId, clientId: A.clientId, code: `P-${id().slice(0, 8)}`, name: "x", type: "PHOTOGRAPHY", financialStatus, balanceMinor, updatedAt: now() });
    expect(await sqlState(() => project("PAGO", "1"))).toBe(SQLSTATE.check);
    expect(await sqlState(() => project("PAGO", "0"))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => project("PARCIAL", "1"))).toBe(SQLSTATE.ok);
  });

  it("fatura emitida tem de ter número; rascunho pode não ter", async () => {
    const invoice = (row: Record<string, string>) => insert(app, "Invoice", { id: id(), organizationId: A.orgId, clientId: A.clientId, subtotalMinor: "1000", taxMinor: "140", totalMinor: "1140", updatedAt: now(), ...row });
    expect(await sqlState(() => invoice({ status: "ISSUED", issuedAt: now() }))).toBe(SQLSTATE.check);
    expect(await sqlState(() => invoice({ status: "DRAFT" }))).toBe(SQLSTATE.ok);
    // Emitir = rascunho + linhas + número + movimento, na mesma transacção (ADR-013 §4).
    const issue = (number: string) => inTenant(app, A.orgId, A.ownerUserId, async () => {
      const invoiceId = id();
      await invoice({ id: invoiceId, status: "DRAFT" });
      await insert(app, "InvoiceLine", { id: id(), organizationId: A.orgId, invoiceId, description: "Sessão", quantity: 1, unitAmountMinor: "1000", totalMinor: "1000" });
      await app.query(`UPDATE "Invoice" SET status = 'ISSUED', number = $2, "issuedAt" = now(), "dueMinor" = "totalMinor" WHERE id = $1`, [invoiceId, number]);
      await insert(app, "LedgerEntry", { id: id(), organizationId: A.orgId, entryType: "INVOICE_ISSUED", direction: "DEBIT", amountMinor: "1140", invoiceId, description: `Fatura ${number}` });
    });
    expect(await sqlState(() => issue("FT VD2026/000001"))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => issue("FT VD2026/000001"))).toBe(SQLSTATE.unique);
  });
});

describe("tabelas só de acrescentar", () => {
  const appendOnly: Array<[string, () => Record<string, string | boolean>]> = [
    ["LedgerEntry", () => ({ id: id(), organizationId: A.orgId, entryType: "PAYMENT_RECEIVED", direction: "CREDIT", amountMinor: "150000", paymentId: A.paymentId, description: "Pagamento" })],
    ["AuditLog", () => ({ id: id(), organizationId: A.orgId, action: "booking.confirm", entityType: "Booking", entityId: A.bookingId })],
    ["AuthEvent", () => ({ id: id(), email: "x@exemplo.ao", type: "LOGIN_FAILED", success: false })],
    ["FileAccessLog", () => ({ id: id(), organizationId: A.orgId, action: "DOWNLOAD" })],
  ];

  it.each(appendOnly)("%s: a aplicação insere e lê; UPDATE, DELETE e TRUNCATE recusados", async (table, row) => {
    const r = row();
    expect(await sqlState(() => insert(app, table, r))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => app.query(`SELECT * FROM "${table}" WHERE id = $1`, [r.id]))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => app.query(`UPDATE "${table}" SET id = id WHERE id = $1`, [r.id]))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => app.query(`DELETE FROM "${table}" WHERE id = $1`, [r.id]))).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(() => app.query(`TRUNCATE "${table}"`))).toBe(SQLSTATE.insufficientPrivilege);
  });

  it.each(appendOnly)("%s: nem o dono do esquema altera ou apaga (trigger)", async (table, row) => {
    const r = row();
    await insert(app, table, r);
    for (const sql of [`UPDATE "${table}" SET id = id WHERE id = $1`, `DELETE FROM "${table}" WHERE id = $1`]) {
      const err = await owner.query(sql, [r.id]).then(() => null, (e: Error) => e.message);
      expect(err).toMatch(/só de acrescentar/);
    }
    expect(await owner.query(`TRUNCATE "${table}" CASCADE`).then(() => null, (e: Error) => e.message)).toMatch(/só de acrescentar/);
    const still = await owner.query(`SELECT count(*) AS n FROM "${table}" WHERE id = $1`, [r.id]);
    expect(Number(still.rows[0].n)).toBe(1);
  });

  it("uma correcção é uma nova entrada que reverte a anterior", async () => {
    const original = id();
    await insert(app, "LedgerEntry", { id: original, organizationId: A.orgId, entryType: "PAYMENT_RECEIVED", direction: "CREDIT", amountMinor: "5000", description: "Pagamento" });
    expect(await sqlState(() => insert(app, "LedgerEntry", { id: id(), organizationId: A.orgId, entryType: "ADJUSTMENT", direction: "DEBIT", amountMinor: "5000", reversalOfId: original, description: "Estorno" }))).toBe(SQLSTATE.ok);
    // Reverter um movimento de outra organização é impossível.
    expect(await sqlState(() => insert(appB, "LedgerEntry", { id: id(), organizationId: B.orgId, entryType: "ADJUSTMENT", direction: "DEBIT", amountMinor: "5000", reversalOfId: original, description: "x" }))).toBe(SQLSTATE.foreignKey);
  });

  it("apagar uma organização com livro-razão é recusado (não há apagamento em cascata do histórico)", async () => {
    // Recusado pela chave estrangeira do livro-razão ou, havendo faturas emitidas, pela protecção
    // delas (ADR-013 §4) — conforme o Postgres processe primeiro uma ou outra. Nunca apaga.
    expect([SQLSTATE.foreignKey, SQLSTATE.integrity]).toContain(await sqlState(() => owner.query('DELETE FROM "Organization" WHERE id = $1', [A.orgId])));
    expect((await owner.query('SELECT 1 FROM "Organization" WHERE id = $1', [A.orgId])).rowCount).toBe(1);
  });
});

describe("identidade e outras regras", () => {
  it("um CLIENT nunca é membro da equipa", async () => {
    const userId = await newUser(app, "membro");
    expect(await sqlState(() => insert(app, "Membership", { id: id(), organizationId: A.orgId, userId, role: "CLIENT", updatedAt: now() }))).toBe(SQLSTATE.check);
    expect(await sqlState(() => insert(app, "Membership", { id: id(), organizationId: A.orgId, userId, role: "PRODUCER", updatedAt: now() }))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => insert(app, "Membership", { id: id(), organizationId: A.orgId, userId, role: "INEXISTENTE", updatedAt: now() }))).toBe(SQLSTATE.invalidEnum);
  });

  it("datas guardam o instante: 08:00 em Luanda é 07:00 UTC", async () => {
    const r = await app.query<{ s: Date }>('SELECT "scheduledStart" AS s FROM "Booking" WHERE id = $1', [A.bookingId]);
    expect(r.rows[0]?.s.toISOString()).toBe("2026-03-02T07:00:00.000Z");
  });

  it("disponibilidade: regra semanal OU data, hora HH:MM, fim depois do início", async () => {
    const rule = (row: Record<string, string | number>) => insert(app, "AvailabilityRule", { id: id(), organizationId: A.orgId, resourceId: A.resourceId, ...row });
    expect(await sqlState(() => rule({ weekday: 1, startTime: "08:00", endTime: "18:00" }))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => rule({ specificDate: "2026-12-25", startTime: "08:00", endTime: "12:00" }))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => rule({ weekday: 1, specificDate: "2026-12-25", startTime: "08:00", endTime: "18:00" }))).toBe(SQLSTATE.check);
    expect(await sqlState(() => rule({ weekday: 7, startTime: "08:00", endTime: "18:00" }))).toBe(SQLSTATE.check);
    expect(await sqlState(() => rule({ weekday: 1, startTime: "8h", endTime: "18:00" }))).toBe(SQLSTATE.check);
    expect(await sqlState(() => rule({ weekday: 1, startTime: "18:00", endTime: "08:00" }))).toBe(SQLSTATE.check);
  });

  it("entregável: contagem de downloads nunca passa o limite", async () => {
    const d = id();
    await insert(app, "Deliverable", { id: d, organizationId: A.orgId, projectId: A.projectId, title: "Master", downloadLimit: 2, updatedAt: now() });
    const bump = () => app.query('UPDATE "Deliverable" SET "downloadCount" = "downloadCount" + 1 WHERE id = $1', [d]);
    expect(await sqlState(bump)).toBe(SQLSTATE.ok);
    expect(await sqlState(bump)).toBe(SQLSTATE.ok);
    expect(await sqlState(bump)).toBe(SQLSTATE.check);
  });

  it("ficheiro: SHA-256 com 64 hexadecimais", async () => {
    const file = (checksumSha256: string) => {
      const fileId = id();
      return insert(app, "FileObject", { id: fileId, organizationId: A.orgId, projectId: A.projectId, clientId: A.clientId, bucket: "versaostudio-app", storageKey: `org/${A.orgId}/files/${fileId}`, fileName: "a.mov", mimeType: "video/quicktime", sizeBytes: "10", checksumSha256 });
    };
    expect(await sqlState(() => file("a".repeat(64)))).toBe(SQLSTATE.ok);
    expect(await sqlState(() => file("A".repeat(64)))).toBe(SQLSTATE.check);
    expect(await sqlState(() => file("abc"))).toBe(SQLSTATE.check);
  });
});
