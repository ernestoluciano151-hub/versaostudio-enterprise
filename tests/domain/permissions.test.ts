// A matriz de docs/security/rbac.md §4 é a fonte única (CLAUDE.md regra 9). Este teste volta a
// ler a tabela do documento e compara cada célula com ROLE_PERMISSIONS: uma diferença parte o CI.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PERMISSIONS, ROLES, ROLE_PERMISSIONS, STAFF_ROLES, isPermission, type Permission, type Scope } from "@/domain/identity/permissions";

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

  it("o documento e o código têm as mesmas 84 permissões", () => {
    expect([...matrix.keys()].sort()).toEqual([...PERMISSIONS].sort());
    expect(PERMISSIONS).toHaveLength(84);
  });

  it("as colunas do documento seguem a ordem de ROLES (11 papéis)", () => {
    const header = section.split("\n").find((line) => line.startsWith("| Permissão"))!;
    expect(header.split("|").slice(2, -1).map((c) => c.trim())).toEqual(["OWN", "ADM", "FIN", "PRD", "PHO", "VID", "EDT", "CNT", "SAL", "STF", "CLI"]);
    expect(ROLES).toEqual(["OWNER", "ADMIN", "FINANCE_MANAGER", "PRODUCER", "PHOTOGRAPHER", "VIDEOGRAPHER", "EDITOR", "CONTENT_MANAGER", "SALES", "STAFF", "CLIENT"]);
  });

  it("as 924 células coincidem", () => {
    let compared = 0;
    for (const [permission, cells] of matrix) {
      expect(cells, permission).toHaveLength(ROLES.length);
      ROLES.forEach((role, i) => {
        expect(ROLE_PERMISSIONS[role][permission as Permission] ?? null, `${role} × ${permission}`).toBe(cells[i]);
        compared++;
      });
    }
    expect(compared).toBe(924);
  });

  it("o código não tem permissões fora do catálogo", () => {
    for (const role of ROLES) for (const key of Object.keys(ROLE_PERMISSIONS[role])) expect(isPermission(key), `${role}: ${key}`).toBe(true);
  });

  it("CLIENT não é papel da equipa", () => {
    expect(STAFF_ROLES).not.toContain("CLIENT");
    expect(STAFF_ROLES).toHaveLength(10);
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
    expect(holders("file:read")).toEqual(["OWNER", "ADMIN", "PRODUCER", "PHOTOGRAPHER", "VIDEOGRAPHER", "EDITOR", "STAFF"]);
    for (const r of ["PHOTOGRAPHER", "VIDEOGRAPHER", "EDITOR", "STAFF"] as const) expect(ROLE_PERMISSIONS[r]["file:read"]).toBe("own");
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

  it("ADR-036 Fase 5: as acções do portal são só do cliente, sempre sobre o que é seu", () => {
    const holders = (p: Permission) => ROLES.filter((r) => ROLE_PERMISSIONS[r][p] !== undefined);
    for (const p of ["proposal:respond", "review:respond", "service_request:create", "project_message:send"] as const) {
      expect(holders(p), p).toEqual(["CLIENT"]);
      expect(ROLE_PERMISSIONS.CLIENT[p]).toBe("own");
    }
  });
});
