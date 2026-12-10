// A matriz de docs/security/rbac.md §4 é a fonte única (CLAUDE.md regra 9). Este teste volta a
// ler a tabela do documento e compara cada célula com ROLE_PERMISSIONS: uma diferença parte o CI.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PERMISSIONS, RETIRED_ROLES, ROLES, ROLE_PERMISSIONS, STAFF_ROLES, UNIFIED_ROLE, activeRole, isPermission, type Permission, type Scope } from "@/domain/identity/permissions";
import before from "./fixtures/role-permissions-before-adr-040.json";

const doc = readFileSync(new URL("../../docs/security/rbac.md", import.meta.url), "utf8");
const section = doc.slice(doc.indexOf("## 4. Matriz"), doc.indexOf("### Decisões explicadas"));

function parseMatrix(): Map<string, (Scope | null)[]> {
  const rows = new Map<string, (Scope | null)[]>();
  for (const line of section.split("\n")) {
    const match = /^\|\s*(?:\*\*)?`([a-z_:]+)`(?:\*\*)?\s*\|(.*)\|\s*$/.exec(line);
    if (!match) continue;
    const cells = match[2]!.split("|").map((cell) => cell.trim());
    rows.set(match[1]!, cells.map((cell) => (cell.includes("✅") ? "all" : cell.includes("🔒") ? "own" : cell.includes("—") ? null : (() => { throw new Error(`célula desconhecida «${cell}» em ${match[1]}`); })())));
  }
  return rows;
}

describe("matriz de permissões = docs/security/rbac.md", () => {
  const matrix = parseMatrix();

  it("o documento e o código têm as mesmas 108 permissões", () => {
    expect([...matrix.keys()].sort()).toEqual([...PERMISSIONS].sort());
    expect(PERMISSIONS).toHaveLength(108);
  });

  it("as colunas do documento seguem a ordem de ROLES (6 papéis activos, ADR-040)", () => {
    const header = section.split("\n").find((line) => line.startsWith("| Permissão"))!;
    expect(header.split("|").slice(2, -1).map((c) => c.trim())).toEqual(["OWN", "ADM", "FIN", "PRD", "CNT", "CLI"]);
    expect(ROLES).toEqual(["OWNER", "ADMIN", "FINANCE_MANAGER", "PRODUCER", "CONTENT_MANAGER", "CLIENT"]);
  });

  it("as 648 células coincidem", () => {
    let compared = 0;
    for (const [permission, cells] of matrix) {
      expect(cells, permission).toHaveLength(ROLES.length);
      ROLES.forEach((role, i) => {
        expect(ROLE_PERMISSIONS[role][permission as Permission] ?? null, `${role} × ${permission}`).toBe(cells[i]);
        compared++;
      });
    }
    expect(compared).toBe(648);
  });

  it("o código não tem permissões fora do catálogo", () => {
    for (const role of ROLES) for (const key of Object.keys(ROLE_PERMISSIONS[role])) expect(isPermission(key), `${role}: ${key}`).toBe(true);
  });

  it("CLIENT não é papel da equipa", () => {
    expect(STAFF_ROLES).not.toContain("CLIENT");
    expect(STAFF_ROLES).toEqual(["OWNER", "ADMIN", "FINANCE_MANAGER", "PRODUCER", "CONTENT_MANAGER"]);
  });

  it("ADR-040: os papéis retirados não são papéis activos e não dão acesso", () => {
    expect(RETIRED_ROLES).toEqual(["PHOTOGRAPHER", "VIDEOGRAPHER", "EDITOR", "SALES", "STAFF"]);
    for (const r of RETIRED_ROLES) {
      expect(ROLES as readonly string[], r).not.toContain(r);
      expect(activeRole(r), r).toBeNull();
      expect((ROLE_PERMISSIONS as Record<string, unknown>)[r], r).toBeUndefined();
      expect(doc.slice(doc.indexOf("## 4. Matriz"), doc.indexOf("### Decisões explicadas")), r).not.toMatch(new RegExp(`\\| ${r} \\|`));
    }
    for (const r of ROLES) expect(activeRole(r)).toBe(r);
    expect(activeRole("DESCONHECIDO")).toBeNull();
    expect(UNIFIED_ROLE).toEqual({ PHOTOGRAPHER: "CONTENT_MANAGER", STAFF: "CONTENT_MANAGER", VIDEOGRAPHER: "PRODUCER", EDITOR: "PRODUCER", SALES: "FINANCE_MANAGER" });
  });

  it("ADR-040 D2: cada papel unificado é exactamente a união dos papéis que juntou, com o maior âmbito", () => {
    // ADR-046: o pedido de pagamento é do Financeiro e comercial. ADR-048: a conversa com o cliente (🔒 = as conversas
    // em que a pessoa é gestor de conta ou está na equipa do projecto).
    const CONVERSATION = { "conversation:read": "own", "conversation:reply": "own" } as const;
    const ADDED_AFTER_ADR_040: Record<"PRODUCER" | "CONTENT_MANAGER" | "FINANCE_MANAGER", Record<string, Scope>> = {
      PRODUCER: { ...CONVERSATION }, CONTENT_MANAGER: { ...CONVERSATION },
      FINANCE_MANAGER: { "payment:request": "all", ...CONVERSATION, "service_request:review": "own" },
    };
    const old = before as unknown as Record<string, Record<string, Scope>>;
    const rank = (s: Scope | undefined) => (s === "all" ? 2 : s === "own" ? 1 : 0);
    for (const unified of ["PRODUCER", "CONTENT_MANAGER", "FINANCE_MANAGER"] as const) {
      const merged = [unified, ...RETIRED_ROLES.filter((r) => UNIFIED_ROLE[r] === unified)];
      const expected: Record<string, Scope> = {};
      for (const r of merged) for (const [p, s] of Object.entries(old[r]!)) if (rank(s) > rank(expected[p])) expected[p] = s;
      // Permissões dadas depois do ADR-040, cada uma por um ADR próprio. Fora desta lista, a união tem de ser exacta.
      Object.assign(expected, ADDED_AFTER_ADR_040[unified]);
      expect({ ...ROLE_PERMISSIONS[unified] }, unified).toEqual(expected);
    }
    expect(Object.keys(ROLE_PERMISSIONS.FINANCE_MANAGER)).toHaveLength(52);
    expect(Object.keys(ROLE_PERMISSIONS.CONTENT_MANAGER)).toHaveLength(36);
    expect(Object.keys(ROLE_PERMISSIONS.PRODUCER)).toHaveLength(36);
  });

  it("CLIENT não envia ficheiros enquanto faltar o SHA-256 no servidor e o antivírus (ADR-019 §4)", () => {
    // Condição 5 da aprovação da fase 6 (19/11). Conceder file:upload a CLIENT exige primeiro a
    // ST-8.5 e a ST-8.6 concluídas e o ADR-019 §4 actualizado; este teste muda com eles.
    expect(ROLE_PERMISSIONS.CLIENT["file:upload"]).toBeUndefined();
  });

  it("biblioteca (fase 7, decisão D4): eliminação definitiva só OWNER; clientes e financeiro sem biblioteca", () => {
    const holders = (p: Permission) => ROLES.filter((r) => ROLE_PERMISSIONS[r][p] !== undefined);
    expect(holders("file:purge")).toEqual(["OWNER"]);
    // ADR-024: só o OWNER liberta um ficheiro não analisado de um cliente.
    expect(holders("file:release_unscanned")).toEqual(["OWNER"]);
    expect(holders("file:update")).toEqual(["OWNER", "ADMIN", "PRODUCER"]);
    expect(holders("file_category:manage")).toEqual(["OWNER", "ADMIN"]);
    expect(holders("file:read")).toEqual(["OWNER", "ADMIN", "PRODUCER", "CONTENT_MANAGER"]);
    expect(ROLE_PERMISSIONS.CONTENT_MANAGER["file:read"]).toBe("own");
  });

  it("ADR-040 (substitui ADR-034 D2 no comercial): valores só para o titular e o financeiro e comercial, com âmbito total", () => {
    const holders = (p: Permission) => ROLES.filter((r) => ROLE_PERMISSIONS[r][p] !== undefined);
    expect(holders("finance:amounts")).toEqual(["OWNER", "FINANCE_MANAGER"]);
    expect(ROLE_PERMISSIONS.FINANCE_MANAGER["finance:amounts"]).toBe("all");
    expect(ROLE_PERMISSIONS.FINANCE_MANAGER["invoice:read"]).toBe("all");
    // Poderes completos (resposta do responsável a 30/11): o mesmo papel vende e mexe no dinheiro.
    for (const p of ["payment:override", "payment:refund", "invoice:void", "payable:manage", "lead:create", "proposal:send", "project:create"] as const) {
      expect(ROLE_PERMISSIONS.FINANCE_MANAGER[p], p).toBe("all");
    }
  });

  it("ADR-034 D2: o administrador não lê nenhum valor financeiro", () => {
    const financial: Permission[] = [
      "finance:amounts", "invoice:read", "invoice:create", "invoice:issue", "invoice:void", "payment:read", "payment:refund",
      "payment:override", "ledger:read", "reconciliation:run", "analytics:financial", "deliverable:release", "expense:read", "expense:approve",
    ];
    for (const p of financial) expect(ROLE_PERMISSIONS.ADMIN[p], p).toBeUndefined();
  });

  it("ADR-034: a produção e a fotografia e conteúdo continuam sem dados financeiros (só as próprias despesas)", () => {
    for (const r of ["PRODUCER", "CONTENT_MANAGER"] as const) {
      for (const p of ["finance:amounts", "invoice:read", "payment:read", "ledger:read", "analytics:financial", "expense:approve"] as const) {
        expect(ROLE_PERMISSIONS[r][p], `${r} × ${p}`).toBeUndefined();
      }
      expect(ROLE_PERMISSIONS[r]["expense:read"], r).toBe("own");
    }
  });

  it("ADR-034: aprovações só do titular; despesas do titular e do financeiro; relatórios só o titular lê", () => {
    const holders = (p: Permission) => ROLES.filter((r) => ROLE_PERMISSIONS[r][p] !== undefined);
    expect(holders("approval:decide")).toEqual(["OWNER"]);
    expect(holders("expense:approve")).toEqual(["OWNER", "FINANCE_MANAGER"]);
    expect(holders("report:read")).toEqual(["OWNER"]);
    expect(holders("panel:supervise")).toEqual(["OWNER", "ADMIN"]);
    expect(holders("activity:read_team")).toEqual(["OWNER", "ADMIN"]);
    expect(holders("task:assign")).toEqual(["OWNER", "ADMIN", "PRODUCER"]);
  });

  it("ADR-034 e ADR-040: a fotografia e conteúdo só vê as suas tarefas, horas, despesas e sessões atribuídas", () => {
    for (const p of ["task:read", "task:update", "time:read", "expense:read", "booking:read", "production:read", "production:update", "client:read", "deliverable:read", "file:download"] as const) {
      expect(ROLE_PERMISSIONS.CONTENT_MANAGER[p], p).toBe("own");
    }
    expect(ROLE_PERMISSIONS.CONTENT_MANAGER["task:assign"]).toBeUndefined();
    expect(ROLE_PERMISSIONS.CONTENT_MANAGER["panel:supervise"]).toBeUndefined();
  });

  it("ADR-034: o cliente não tem nenhuma das permissões dos painéis", () => {
    // Do primeiro dos painéis (ADR-034) ao último (ADR-039); as do portal (ADR-042 Área do Cliente) vêm a seguir e são do CLIENT.
    const panel = PERMISSIONS.slice(PERMISSIONS.indexOf("finance:amounts"), PERMISSIONS.indexOf("payroll:manage") + 1);
    expect(panel).toHaveLength(20);
    for (const p of panel) expect(ROLE_PERMISSIONS.CLIENT[p], p).toBeUndefined();
  });

  it("ADR-039: só o titular define e autoriza salários; ninguém mais, nem o gestor financeiro (que só os credita)", () => {
    expect(ROLES.filter((r) => ROLE_PERMISSIONS[r]["payroll:manage"] !== undefined)).toEqual(["OWNER"]);
    expect(ROLE_PERMISSIONS.OWNER["payroll:manage"]).toBe("all");
    expect(ROLE_PERMISSIONS.FINANCE_MANAGER["payable:manage"]).toBe("all");
  });

  it("ADR-035: o orçamento de produção é do titular, do financeiro e do produtor; o produtor continua sem valores", () => {
    const holders = (p: Permission) => ROLES.filter((r) => ROLE_PERMISSIONS[r][p] !== undefined);
    expect(holders("production:budget")).toEqual(["OWNER", "FINANCE_MANAGER", "PRODUCER"]);
    expect(ROLE_PERMISSIONS.PRODUCER["production:budget"]).toBe("all");
    expect(ROLE_PERMISSIONS.PRODUCER["finance:amounts"]).toBeUndefined();
    expect(ROLE_PERMISSIONS.ADMIN["production:budget"]).toBeUndefined();
  });

  it("ADR-036: contas a pagar do titular e do financeiro; metas só do titular; pedidos de peças do conteúdo", () => {
    const holders = (p: Permission) => ROLES.filter((r) => ROLE_PERMISSIONS[r][p] !== undefined);
    expect(holders("payable:manage")).toEqual(["OWNER", "FINANCE_MANAGER"]);
    expect(holders("sales:target")).toEqual(["OWNER"]);
    expect(holders("content:request")).toEqual(["OWNER", "CONTENT_MANAGER"]);
    // O administrador continua sem valores; o conteúdo não atribui tarefas a ninguém.
    expect(ROLE_PERMISSIONS.ADMIN["finance:amounts"]).toBeUndefined();
    expect(ROLE_PERMISSIONS.CONTENT_MANAGER["task:assign"]).toBeUndefined();
    expect(ROLE_PERMISSIONS.CONTENT_MANAGER["finance:amounts"]).toBeUndefined();
  });

  it("ADR-033: só o OWNER aprova e faz eliminações; quem pode eliminar sem ela só pede", () => {
    const holders = (p: Permission) => ROLES.filter((r) => ROLE_PERMISSIONS[r][p] !== undefined);
    expect(holders("deletion:approve")).toEqual(["OWNER"]);
    expect(holders("lead:delete")).toEqual(["OWNER", "ADMIN"]);
    expect(holders("file:delete")).toEqual(["OWNER", "ADMIN"]);
    expect(holders("deliverable:delete")).toEqual(["OWNER", "ADMIN"]);
  });

  it("isPermission recusa valores fora do catálogo", () => {
    expect(isPermission("file:download")).toBe(true);
    expect(isPermission("delivery:download")).toBe(false);
    expect(isPermission("")).toBe(false);
  });

  it("ADR-042 Fase 5: as acções do portal são só do cliente, sempre sobre o que é seu", () => {
    const holders = (p: Permission) => ROLES.filter((r) => ROLE_PERMISSIONS[r][p] !== undefined);
    for (const p of ["proposal:respond", "review:respond", "service_request:create", "project_message:send"] as const) {
      expect(holders(p), p).toEqual(["CLIENT"]);
      expect(ROLE_PERMISSIONS.CLIENT[p]).toBe("own");
    }
  });
});
