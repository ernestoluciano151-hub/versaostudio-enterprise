// As consultas SQL dentro do deploy/checks/verify.sh e do deploy/monitor.sh correm contra a base dos
// testes (com todas as migrações). No monitor.sh os erros do psql vão para /dev/null: uma consulta
// partida (aspas, nome de coluna) deixava os alertas calados sem ninguém saber. Aqui parte o teste.
import { readFileSync } from "node:fs";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connect } from "./helpers";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
let owner: pg.Client;

beforeAll(async () => {
  owner = await connect("owner");
});
afterAll(async () => {
  await owner.end();
});

/** Desfaz o escape de uma string bash entre aspas: \" → " e \\ → \. */
const unescape = (s: string) => s.replace(/\\(["\\$`])/g, "$1");

/** As consultas `PG "<sql>"` do verify.sh, sem as que dependem de variáveis do shell. */
function verifyQueries(): string[] {
  const script = read("deploy/checks/verify.sh");
  const found: string[] = [];
  for (const m of script.matchAll(/\bPG "((?:[^"\\]|\\.)*)"/g)) {
    const sql = unescape(m[1]!);
    if (!sql.includes("$")) found.push(sql);
  }
  return found;
}

describe("consultas do verify.sh", () => {
  const queries = verifyQueries();

  it("encontra as consultas (incluindo as da fase 8)", () => {
    expect(queries.length).toBeGreaterThan(25);
    expect(queries.some((q) => q.includes("versaostudio_scanner"))).toBe(true);
    expect(queries.some((q) => q.includes("sha256VerifiedAt"))).toBe(true);
  });

  it.each(verifyQueries().map((q) => [q.slice(0, 90), q]))("corre: %s", async (_label, sql) => {
    await expect(owner.query(sql)).resolves.toBeDefined();
  });

  it("as da fase 8 dão o que o verify.sh espera numa base nova", async () => {
    const one = async (needle: string) => {
      const sql = queries.find((q) => q.includes(needle));
      expect(sql, needle).toBeDefined();
      return Object.values((await owner.query(sql!)).rows[0] as Record<string, unknown>)[0];
    };
    expect(await one("has_function_privilege('versaostudio_scanner'")).toBe("scanner_claim,scanner_fail,scanner_record");
    expect(String(await one("has_table_privilege('versaostudio_scanner'"))).toBe("0");
    expect(String(await one("'scanStatus','scanAttempts','scanStartedAt'"))).toBe("0");
    // ADR-024: a app não escreve «enviado por cliente»; a guarda está activa.
    expect(await one("'uploadedByClient', 'UPDATE'")).toBe(false);
    expect(String(await one("tgname = 'FileObject_origin_guard'"))).toBe("1");
    // ADR-025: a guarda da partilha com o cliente está activa.
    expect(String(await one("tgname = 'FileObject_share_guard'"))).toBe("1");
    expect(await one("has_function_privilege('versaostudio_app'")).toBe(
      "app_awaiting_payments,app_client_portal_links,app_conversation_email_orgs,app_current_org,app_find_client_invitation,app_find_invitation,app_payment_watch,app_project_balance,app_public_payment_request,app_queued_emails,app_request_rescan,app_set_tenant,app_storage_organizations,app_storage_usage_drift,app_user_client_links,app_user_memberships");
  });
});

describe("verify.sh: o que espera das migrações é o que uma base nova tem", () => {
  // Uma migração com tabelas novas deixava o verify.sh a esperar contagens antigas (66/66 e 62 depois da 015):
  // em produção, falhas depois de um deploy bom. Estas expectativas não dependem de dados.
  const script = read("deploy/checks/verify.sh");
  const value = async (sql: string) => {
    const row = (await owner.query({ text: sql, rowMode: "array" })).rows[0] as unknown[] | undefined;
    const v = row?.[0];
    return v === null || v === undefined ? "" : String(v);
  };

  it.each([
    "RLS activa e forçada (tabelas com org)", "políticas de isolamento", "painéis: guardas activas (ADR-034)",
    "produção, negócio e fluxo: guardas activas", "salários: guardas activas (ADR-039)", "salários: um por membro e mês (ADR-039)",
    "actualização automática: 36 avisos (ADR-038)", "AuditLog sem aviso (evita ciclos, ADR-038)",
    "atendimento: guardas activas (ADR-048)", "atendimento: regra de quem responde fechada ao público (ADR-048)",
    "Área do Cliente: 2 avisos por empresa (ADR-048)",
    "pedidos de pagamento: guardas activas (ADR-046)", "pedidos de pagamento: um em curso, um débito, um crédito (ADR-046)",
    "pagamentos: consultas sem contexto fechadas ao público (ADR-046)", "pagamentos: guarda do estado do pagamento activa (ADR-046)",
  ])("%s", async (label) => {
    const esc = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const m = new RegExp(`ok "${esc}"\\s+"\\$\\(PG "((?:[^"\\\\]|\\\\.)*)"\\)"\\s+"([^"]*)"`).exec(script);
    expect(m, label).not.toBeNull();
    expect(await value(unescape(m![1]!))).toBe(m![2]);
  });

  it("privilégios da app nas tabelas das migrações 013 a 017 (função PRIV)", async () => {
    const fn = /PRIV\(\) \{ PG "((?:[^"\\]|\\.)*)"; \}/.exec(script);
    expect(fn, "PRIV()").not.toBeNull();
    const priv = (table: string) => value(unescape(fn![1]!).replaceAll("$1", table));
    const expected: [string, string][] = [];
    for (const m of script.matchAll(/for t in ([A-Za-z ]+); do\n\s+ok "[^"]*"\s+"\$\(PRIV "\$t"\)" "([^"]*)"/g)) {
      for (const t of m[1]!.trim().split(/\s+/)) expected.push([t, m[2]!]);
    }
    for (const m of script.matchAll(/"\$\(PRIV ([A-Za-z]+)\)" "([^"]*)"/g)) expected.push([m[1]!, m[2]!]);
    expect(expected.length).toBeGreaterThanOrEqual(14);
    expect(expected).toContainEqual(["StaffSalary", "INSERT,SELECT"]);
    expect(expected).toContainEqual(["PaymentRequest", "INSERT,SELECT,UPDATE"]);
    for (const [table, want] of expected) expect(await priv(table), table).toBe(want);
  });
});

describe("consulta da verificação no monitor.sh", () => {
  it("corre e devolve 5 contagens", async () => {
    const script = read("deploy/monitor.sh");
    const m = /exec -T postgres psql -U versaostudio_owner -d versaostudio -At -F ' ' -c \\\n\s+"((?:[^"\\]|\\.)*)"/.exec(script);
    expect(m, "consulta do monitor").not.toBeNull();
    const sql = unescape(m![1]!).replaceAll("$scan_since", new Date(Date.now() - 300_000).toISOString());
    // Cinco colunas com o mesmo nome (count): em array, como o psql -At as imprime.
    const row = (await owner.query({ text: sql, rowMode: "array" })).rows[0] as unknown[];
    expect(row).toHaveLength(5);
    for (const v of row) expect(String(v)).toMatch(/^\d+$/);
  });
});
