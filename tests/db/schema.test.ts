// Estrutura da base depois de `prisma migrate deploy` do zero, lida do catálogo do Postgres.
// Verifica regras que valem para TODAS as tabelas, para que uma tabela nova que as esqueça falhe aqui.
import { execFileSync } from "node:child_process";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { connect } from "./helpers";

let owner: pg.Client;
beforeAll(async () => {
  owner = await connect("owner");
});
afterAll(async () => {
  await owner.end();
});

async function rows<T extends Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await owner.query<T>(sql, params)).rows;
}

const unquote = (name: string): string => name.replaceAll('"', "");

// Tabelas sem organizationId NOT NULL, de propósito (ADR-012 §3).
const GLOBAL_TABLES = [
  "Account", // identidade (Better Auth): um utilizador pode pertencer a várias organizações
  "AuditLog", // eventos de sistema podem não ter organização
  "AuthEvent",
  "DomainEvent",
  "IdempotencyRecord", // formulários públicos antes de haver organização no contexto
  "Organization",
  "PaymentProviderEvent", // chega do provedor antes de se saber a organização
  "Session",
  "TwoFactor",
  "User",
  "Verification",
].sort();

const APPEND_ONLY = ["AuditLog", "AuthEvent", "FileAccessLog", "LedgerEntry", "StorageReconciliation", "TeamActivity"];

describe("migrações", () => {
  it("aplicam-se do zero numa base vazia", async () => {
    expect(inject("migrateOutput")).toMatch(/All migrations have been successfully applied|applied/);
    const applied = await rows<{ migration_name: string }>(
      "SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL",
    );
    expect(applied.map((r) => r.migration_name).sort()).toEqual([expect.stringMatching(/_inicial$/), expect.stringMatching(/_rls_owner_financeiro$/), expect.stringMatching(/_auth_etapa6$/), expect.stringMatching(/_ficheiros_st3$/), expect.stringMatching(/_quotas_st4$/), expect.stringMatching(/_download_st6$/), expect.stringMatching(/_biblioteca_st7$/), expect.stringMatching(/_seguranca_st8$/), expect.stringMatching(/_nao_analisado_origem$/), expect.stringMatching(/_partilha_nao_analisado$/), expect.stringMatching(/_eliminacao_autorizada$/), expect.stringMatching(/_paineis_equipa$/), expect.stringMatching(/_notificacoes_equipa$/), expect.stringMatching(/_producao$/), expect.stringMatching(/_lead_nif_orcamento$/), expect.stringMatching(/_negocio$/), expect.stringMatching(/_convite_cliente$/), expect.stringMatching(/_dados_portal$/), expect.stringMatching(/_resposta_proposta$/), expect.stringMatching(/_fluxo$/), expect.stringMatching(/_tempo_real$/), expect.stringMatching(/_salarios$/), expect.stringMatching(/_permissoes_portal$/), expect.stringMatching(/_papeis_unificados$/), expect.stringMatching(/_convites_clientes$/), expect.stringMatching(/_pagamentos_enums$/), expect.stringMatching(/_pedido_pagamento$/), expect.stringMatching(/_pagamentos_consultas$/), expect.stringMatching(/_pagamentos_comissao_comprovativo$/), expect.stringMatching(/_avisos_cliente_enums$/), expect.stringMatching(/_avisos_cliente$/), expect.stringMatching(/_conversa_atendimento$/), expect.stringMatching(/_conversa_atendimento_empresa$/), expect.stringMatching(/_sinal_do_cliente$/), expect.stringMatching(/_pagamento_tpa_enum$/), expect.stringMatching(/_pagamento_cash_tpa$/)]);
  });

  // ST-3.1: o modelo Prisma e a base migrada não divergem (o que o Prisma não exprime, como CHECK,
  // triggers e políticas, fica fora da comparação e é testado à parte).
  it("prisma migrate diff entre a base migrada e o schema está vazio", () => {
    const run = () => execFileSync("npx", ["prisma", "migrate", "diff", "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--exit-code"], {
      encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, MIGRATION_DATABASE_URL: inject("ownerUrl") },
    });
    expect(run).not.toThrow();
  }, 60_000);

  it("criam as 94 tabelas do modelo", async () => {
    const tables = await rows<{ n: string }>(
      "SELECT count(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations'",
    );
    expect(Number(tables[0]?.n)).toBe(94); // 62 + StoragePolicy, StorageUsage e StorageReconciliation (ST-4) + DeletionRequest (ADR-033) + 7 dos painéis (ADR-034, 6 na 011 e TeamNotification na 012) + 9 da produção (ADR-035, 013) + Payable e SalesTarget (ADR-042, 014) + ProjectStageTransition (ADR-037, 015) + StaffSalary (ADR-039, 017) + ClientInvitation, as 4 do portal e ClientProposalResponse (ADR-042 Área do Cliente) + PaymentRequest (ADR-046, 025) + ClientConversationEmail (ADR-048, 030)
  });
});

describe("tipos", () => {
  it("todas as datas com hora são timestamptz (nenhuma timestamp sem fuso)", async () => {
    const naive = await rows<{ c: string }>(
      "SELECT table_name || '.' || column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND data_type = 'timestamp without time zone'",
    );
    expect(naive).toEqual([]);
    const tz = await rows<{ n: string }>(
      "SELECT count(*) AS n FROM information_schema.columns WHERE table_schema = 'public' AND data_type = 'timestamp with time zone'",
    );
    expect(Number(tz[0]?.n)).toBeGreaterThan(100);
  });

  it("nenhuma coluna de vírgula flutuante ou decimal", async () => {
    const floats = await rows<{ c: string }>(
      "SELECT table_name || '.' || column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND data_type IN ('real', 'double precision', 'numeric')",
    );
    expect(floats).toEqual([]);
  });

  it("todo o dinheiro (*Minor) é bigint e tem CHECK ≥ 0", async () => {
    const money = await rows<{ t: string; c: string; data_type: string; has_check: boolean }>(`
      SELECT col.table_name AS t, col.column_name AS c, col.data_type,
             EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = col.table_name || '_' || col.column_name || '_nonnegative') AS has_check
      FROM information_schema.columns col
      WHERE col.table_schema = 'public' AND col.column_name LIKE '%Minor'`);
    expect(money.length).toBeGreaterThanOrEqual(30);
    expect(money.filter((m) => m.data_type !== "bigint")).toEqual([]);
    expect(money.filter((m) => !m.has_check)).toEqual([]);
  });

  it("toda a coluna de moeda tem CHECK ISO-4217", async () => {
    const currency = await rows<{ t: string; c: string; has_check: boolean }>(`
      SELECT col.table_name AS t, col.column_name AS c,
             EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = col.table_name || '_' || col.column_name || '_iso4217') AS has_check
      FROM information_schema.columns col
      WHERE col.table_schema = 'public' AND col.column_name IN ('currency', 'baseCurrency')`);
    expect(currency.length).toBe(19); // Organization.baseCurrency + 18 tabelas com montantes (Expense, ADR-034; Payable e SalesTarget, ADR-036; StaffSalary, ADR-039; PaymentRequest, ADR-046)
    expect(currency.filter((c) => !c.has_check)).toEqual([]);
  });
});

describe("isolamento entre organizações (estrutura)", () => {
  it("todas as tabelas de negócio têm organizationId NOT NULL; as excepções são só as globais", async () => {
    const without = await rows<{ t: string }>(`
      SELECT t.table_name AS t FROM information_schema.tables t
      WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND t.table_name <> '_prisma_migrations'
        AND NOT EXISTS (SELECT 1 FROM information_schema.columns c
                        WHERE c.table_schema = 'public' AND c.table_name = t.table_name
                          AND c.column_name = 'organizationId' AND c.is_nullable = 'NO')
      ORDER BY 1`);
    expect(without.map((r) => r.t)).toEqual(GLOBAL_TABLES);
  });

  it("toda a chave estrangeira entre tabelas de negócio inclui organizationId", async () => {
    const fks = await rows<{ name: string; child: string; parent: string; cols: string[] }>(`
      SELECT c.conname AS name, c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent,
             array(SELECT a.attname::text FROM unnest(c.conkey) k JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k) AS cols
      FROM pg_constraint c WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace`);
    const scoped = new Set(
      (await rows<{ t: string }>(
        "SELECT table_name AS t FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'organizationId'",
      )).map((r) => r.t),
    );
    const crossTenantCapable = fks.filter((fk) => {
      const child = unquote(fk.child);
      const parent = unquote(fk.parent);
      if (parent === "Organization" || parent === "User") return false;
      if (!scoped.has(child) || !scoped.has(parent)) return false;
      if (GLOBAL_TABLES.includes(child)) return false; // organizationId opcional: sem garantia possível
      return !fk.cols.includes("organizationId");
    });
    expect(crossTenantCapable.map((fk) => fk.name)).toEqual([]);
    expect(fks.filter((fk) => fk.cols.includes("organizationId") && fk.cols.length === 2).length).toBeGreaterThanOrEqual(60);
  });
});

describe("reservas", () => {
  it("existe a constraint de exclusão de sobreposição em BookingResource", async () => {
    const x = await rows<{ conname: string; def: string }>(
      `SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE contype = 'x' AND conrelid = '"BookingResource"'::regclass`,
    );
    expect(x).toHaveLength(1);
    expect(x[0]?.def).toContain("tstzrange");
    expect(x[0]?.def).toContain("'[)'");
  });
});

describe("papel da aplicação", () => {
  it("não cria tabelas no esquema", async () => {
    const r = await rows<{ can: boolean }>("SELECT has_schema_privilege('versaostudio_app', 'public', 'CREATE') AS can");
    expect(r[0]?.can).toBe(false);
  });

  it("lê e escreve nas tabelas normais", async () => {
    const r = await rows<{ p: string }>(`SELECT string_agg(p, ',' ORDER BY p) AS p FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p
                                          WHERE has_table_privilege('versaostudio_app', '"Booking"', p)`);
    expect(r[0]?.p).toBe("DELETE,INSERT,SELECT,UPDATE");
  });

  it.each(APPEND_ONLY)("%s: só SELECT e INSERT; trigger contra UPDATE, DELETE e TRUNCATE", async (table) => {
    const r = await rows<{ p: string }>(
      `SELECT string_agg(p, ',' ORDER BY p) AS p FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p
       WHERE has_table_privilege('versaostudio_app', $1, p)`,
      [`"${table}"`],
    );
    expect(r[0]?.p).toBe("INSERT,SELECT");
    const triggers = await rows<{ tgname: string }>(
      "SELECT tgname FROM pg_trigger WHERE tgrelid = $1::regclass AND NOT tgisinternal ORDER BY 1",
      [`"${table}"`],
    );
    // As tabelas só de acrescentar podem ter outros triggers (o livro-razão tem os da ADR-013); estes dois são obrigatórios.
    expect(triggers.map((t) => t.tgname)).toEqual(expect.arrayContaining([`${table}_append_only_row`, `${table}_append_only_truncate`]));
  });
});

describe("Row-Level Security (estrutura, ADR-013)", () => {
  it("toda a tabela com organizationId tem RLS activa e forçada, com política para a aplicação", async () => {
    const r = await rows<{ t: string; rls: boolean; force: boolean; policies: string }>(`
      SELECT c.relname AS t, c.relrowsecurity AS rls, c.relforcerowsecurity AS force,
             coalesce((SELECT string_agg(p.policyname || ':' || p.cmd || ':' || array_to_string(p.roles, '|'), ',' ORDER BY p.policyname)
                         FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname), '') AS policies
        FROM pg_class c
       WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
         AND EXISTS (SELECT 1 FROM information_schema.columns col
                      WHERE col.table_schema = 'public' AND col.table_name = c.relname AND col.column_name = 'organizationId')
       ORDER BY 1`);
    expect(r.length).toBe(87); // 83 com organizationId obrigatório (FileCategory na ST-3; 3 da ST-4; DeletionRequest, ADR-033; 6 dos painéis e TeamNotification, ADR-034; 9 da produção, ADR-035; 2 do negócio, ADR-036; ProjectStageTransition, ADR-037; StaffSalary, ADR-039; ClientInvitation e as 5 do portal, ADR-042 Área do Cliente; PaymentRequest, ADR-046; ClientConversationEmail, ADR-048) + 4 com opcional
    expect(r.filter((x) => !x.rls || !x.force).map((x) => x.t)).toEqual([]);
    // Excepções com políticas mais estreitas do que «tudo na organização» (migração 004): a aplicação
    // só lê o consumo; lê e altera a política, sem a criar nem apagar.
    const narrower: Record<string, string> = {
      StoragePolicy: "StoragePolicy_tenant_read:SELECT:versaostudio_app,StoragePolicy_tenant_update:UPDATE:versaostudio_app",
      StorageUsage: "StorageUsage_tenant_read:SELECT:versaostudio_app",
      // Migração 012: além da organização, só o destinatário lê e marca como lida (políticas restritivas).
      TeamNotification: "TeamNotification_recipient_read:SELECT:versaostudio_app,TeamNotification_recipient_update:UPDATE:versaostudio_app,TeamNotification_tenant_isolation:ALL:versaostudio_app",
    };
    expect(r.filter((x) => x.policies !== (narrower[x.t] ?? `${x.t}_tenant_isolation:ALL:versaostudio_app`)).map((x) => `${x.t} → ${x.policies}`)).toEqual([]);
  });

  it("Organization: a aplicação lê e altera só a do contexto; não cria nem apaga", async () => {
    const r = await rows<{ p: string }>(`SELECT policyname || ':' || cmd AS p FROM pg_policies WHERE tablename = 'Organization' ORDER BY 1`);
    expect(r.map((x) => x.p)).toEqual(["Organization_tenant_read:SELECT", "Organization_tenant_update:UPDATE"]);
  });

  it("sem RLS ficam só as tabelas de identidade (Better Auth), que não têm dados de negócio", async () => {
    const r = await rows<{ t: string }>(`SELECT relname AS t FROM pg_class WHERE relnamespace = 'public'::regnamespace
                                          AND relkind = 'r' AND NOT relrowsecurity AND relname <> '_prisma_migrations' ORDER BY 1`);
    expect(r.map((x) => x.t)).toEqual(["Account", "AuthEvent", "Session", "TwoFactor", "User", "Verification"]);
  });

  it("a aplicação executa só as funções previstas; as internas não", async () => {
    const r = await rows<{ f: string }>(`
      SELECT p.proname AS f FROM pg_proc p
       WHERE p.pronamespace = 'public'::regnamespace
         AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
         AND has_function_privilege('versaostudio_app', p.oid, 'EXECUTE')
       ORDER BY 1`);
    // app_request_rescan: fase 8, só ERROR → PENDING na organização do contexto (ADR-022).
    // app_payment_watch, app_awaiting_payments, app_public_payment_request: ADR-046, migração 026.
    // app_queued_emails: ADR-046 etapa 9, migração 027 (a fila dos comprovativos).
    // app_conversation_email_orgs: ADR-048 Etapa 2, migração 030 (a tarefa dos e-mails de aviso das conversas).
    expect(r.map((x) => x.f)).toEqual(["app_awaiting_payments", "app_client_portal_links", "app_conversation_email_orgs", "app_current_org", "app_find_client_invitation", "app_find_invitation", "app_payment_watch", "app_project_balance", "app_public_payment_request", "app_queued_emails", "app_request_rescan", "app_set_tenant", "app_storage_organizations", "app_storage_usage_drift", "app_user_client_links", "app_user_memberships"]);
  });

  it("funções SECURITY DEFINER fixam o search_path", async () => {
    const r = await rows<{ f: string }>(`SELECT proname AS f FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND prosecdef
                                          AND NOT coalesce(proconfig::text, '') LIKE '%search_path=public, pg_temp%' ORDER BY 1`);
    expect(r).toEqual([]);
  });
});

describe("regras OWNER e financeiras (estrutura, ADR-013)", () => {
  it("triggers diferidos (verificados no COMMIT) existem", async () => {
    const r = await rows<{ t: string }>(`SELECT tgname AS t FROM pg_trigger WHERE NOT tgisinternal AND tgdeferrable AND tginitdeferred ORDER BY 1`);
    expect(r.map((x) => x.t)).toEqual([
      "FileObject_group_project", "InvoiceLine_consistent", "Invoice_consistent", "LedgerEntry_invoice_consistent", "Membership_keeps_owner",
      "Organization_requires_owner", "Payment_consistent", "Refund_payment_consistent", "User_deactivation_keeps_owner",
    ]);
  });
});
