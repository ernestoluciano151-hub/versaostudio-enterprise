import { randomUUID } from "node:crypto";
import pg from "pg";
import { inject } from "vitest";

export type Role = "owner" | "app";

export async function connect(role: Role): Promise<pg.Client> {
  const client = new pg.Client({
    connectionString: inject(role === "owner" ? "ownerUrl" : "appUrl"),
    options: "-c TimeZone=UTC",
  });
  await client.connect();
  return client;
}

export const id = (): string => randomUUID();

type Value = string | number | boolean | null;

/** INSERT com identificadores entre aspas e valores parametrizados. */
export async function insert(c: pg.Client, table: string, row: Record<string, Value>): Promise<void> {
  const cols = Object.keys(row);
  const sql = `INSERT INTO "${table}" (${cols.map((k) => `"${k}"`).join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})`;
  await c.query(sql, Object.values(row));
}

/** Corre a operação e devolve o SQLSTATE do erro do Postgres, ou "OK" se passou. */
export async function sqlState(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return "OK";
  } catch (error) {
    if (error instanceof pg.DatabaseError && error.code) return error.code;
    throw error;
  }
}

export const SQLSTATE = {
  ok: "OK",
  foreignKey: "23503",
  check: "23514",
  exclusion: "23P01",
  unique: "23505",
  insufficientPrivilege: "42501",
  invalidEnum: "22P02",
} as const;

export interface Tenant {
  orgId: string;
  clientId: string;
  resourceId: string;
  projectId: string;
  bookingId: string;
  paymentId: string;
}

/** Uma organização com o mínimo para os testes: cliente, recurso, projecto, reserva e pagamento. */
export async function seedTenant(c: pg.Client, label: string): Promise<Tenant> {
  const now = new Date().toISOString();
  const t: Tenant = { orgId: id(), clientId: id(), resourceId: id(), projectId: id(), bookingId: id(), paymentId: id() };
  await insert(c, "Organization", { id: t.orgId, name: `Org ${label}`, slug: `org-${label}-${t.orgId.slice(0, 8)}`, updatedAt: now });
  await insert(c, "Client", { id: t.clientId, organizationId: t.orgId, name: `Cliente ${label}`, email: `cliente-${label}@exemplo.ao`, updatedAt: now });
  await insert(c, "Resource", { id: t.resourceId, organizationId: t.orgId, type: "STUDIO", name: `Estúdio ${label}` });
  await insert(c, "Project", { id: t.projectId, organizationId: t.orgId, clientId: t.clientId, code: `P-${label}`, name: `Projecto ${label}`, type: "AUDIOVISUAL_PRODUCTION", updatedAt: now });
  await insert(c, "Booking", { id: t.bookingId, organizationId: t.orgId, clientId: t.clientId, reference: `VD-${label}`, scheduledStart: "2026-03-02T08:00:00+01:00", scheduledEnd: "2026-03-02T18:00:00+01:00", updatedAt: now });
  await insert(c, "Payment", { id: t.paymentId, organizationId: t.orgId, provider: "EMIS", method: "MULTICAIXA_EXPRESS", amountMinor: "150000", updatedAt: now });
  return t;
}
