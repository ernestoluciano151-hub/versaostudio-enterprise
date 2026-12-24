// scripts/audit-gate.ts: a excepção cobre um alerta, nos caminhos listados, até à data de revisão.
// Fora disso, qualquer alerta alto ou crítico continua a parar o CI.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { evaluateAudit, type AuditException, type AuditReport } from "../../scripts/audit-gate";

const URL_PICO = "https://github.com/advisories/GHSA-fc5q-39xc-vjpf";
const DEV_PATHS = [
  "node_modules/tinyglobby/node_modules/picomatch",
  "node_modules/vite/node_modules/picomatch",
  "node_modules/vitest/node_modules/picomatch",
];

const EXCEPTION: AuditException = {
  advisory: "GHSA-fc5q-39xc-vjpf",
  package: "picomatch",
  allowedPaths: DEV_PATHS,
  approvedOn: "2026-11-18",
  reviewBy: "2026-11-23",
  reason: "Só nas ferramentas de teste.",
};

// Forma real do `npm audit --omit=dev --json` de 18/11/2026, reduzida ao que o portão lê.
function report(picomatchNodes: string[] = DEV_PATHS, extra: AuditReport["vulnerabilities"] = {}): AuditReport {
  return {
    vulnerabilities: {
      picomatch: {
        name: "picomatch",
        via: [{ url: URL_PICO, severity: "high", title: "picomatch vulnerable to ReDoS" }],
        nodes: picomatchNodes,
      },
      vitest: { name: "vitest", via: ["picomatch", "tinyglobby"], nodes: ["node_modules/vitest"] },
      next: {
        name: "next",
        via: [{ url: "https://github.com/advisories/GHSA-mfr8-8qww-v76h", severity: "moderate", title: "cache" }],
        nodes: ["node_modules/next"],
      },
      ...extra,
    },
  };
}

describe("portão da auditoria de dependências", () => {
  it("passa sem alertas", () => {
    expect(evaluateAudit({ vulnerabilities: {} }, [], "2026-11-18")).toEqual({ ok: true, errors: [], warnings: [] });
  });

  it("sem excepção, um alerta alto pára o CI (o comportamento anterior)", () => {
    const r = evaluateAudit(report(), [], "2026-11-18");
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toMatch(/GHSA-fc5q-39xc-vjpf.*sem excepção/);
  });

  it("um alerta moderado não pára o CI (o nível continua a ser alto)", () => {
    const r = evaluateAudit(report(), [EXCEPTION], "2026-11-18");
    expect(r.errors.join()).not.toMatch(/GHSA-mfr8/);
  });

  it("aceita o alerta nos caminhos da excepção até à data de revisão, inclusive, e avisa", () => {
    for (const day of ["2026-11-18", "2026-11-23"]) {
      const r = evaluateAudit(report(), [EXCEPTION], day);
      expect(r.ok).toBe(true);
      expect(r.warnings.join()).toMatch(/aceite por excepção até 2026-11-23/);
    }
  });

  it("depois da data de revisão volta a falhar", () => {
    const r = evaluateAudit(report(), [EXCEPTION], "2026-11-24");
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toMatch(/expirou em 2026-11-23/);
  });

  it("falha se o alerta aparecer num caminho novo (por exemplo, numa dependência de produção)", () => {
    const r = evaluateAudit(report([...DEV_PATHS, "node_modules/picomatch"]), [EXCEPTION], "2026-11-18");
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toMatch(/fora dos caminhos da excepção: node_modules\/picomatch/);
  });

  it("falha com qualquer outro alerta alto ou crítico, mesmo no mesmo pacote", () => {
    const outro = { url: "https://github.com/advisories/GHSA-xxxx-yyyy-zzzz", severity: "critical", title: "outro" };
    const mesmoPacote = report(DEV_PATHS, {
      picomatch: { name: "picomatch", via: [{ url: URL_PICO, severity: "high", title: "t" }, outro], nodes: DEV_PATHS },
    });
    expect(evaluateAudit(mesmoPacote, [EXCEPTION], "2026-11-18").errors.join()).toMatch(/GHSA-xxxx-yyyy-zzzz \(critical/);

    const outroPacote = report(DEV_PATHS, { zod: { name: "zod", via: [outro], nodes: ["node_modules/zod"] } });
    expect(evaluateAudit(outroPacote, [EXCEPTION], "2026-11-18").ok).toBe(false);
  });

  it("a excepção é do alerta e do pacote: o mesmo id noutro pacote não passa", () => {
    const r = evaluateAudit(report(), [{ ...EXCEPTION, package: "micromatch" }], "2026-11-18");
    expect(r.ok).toBe(false);
  });

  it("recusa uma excepção sem motivo, sem caminhos ou com data mal escrita", () => {
    for (const bad of [{ reason: " " }, { allowedPaths: [] }, { reviewBy: "23/11/2026" }]) {
      expect(evaluateAudit(report(), [{ ...EXCEPTION, ...bad }], "2026-11-18").errors.join()).toMatch(/mal definida/);
    }
  });

  it("sem relatório (erro de rede do npm) não aprova", () => {
    expect(evaluateAudit({ error: { code: "ENOTFOUND" } }, [], "2026-11-18").ok).toBe(false);
    expect(evaluateAudit({}, [], "2026-11-18").ok).toBe(false);
  });

  it("avisa quando uma excepção já não corresponde a nenhum alerta", () => {
    const r = evaluateAudit({ vulnerabilities: {} }, [EXCEPTION], "2026-11-18");
    expect(r.ok).toBe(true);
    expect(r.warnings.join()).toMatch(/pode ser removida/);
  });

  it("o ficheiro versionado não tem excepções: as três do cross-spawn saíram a 13/12/2026 com a 7.1.2 forçada", () => {
    // A do picomatch saiu a 23/11/2026 (alerta retirado pelo GitHub). As do cross-spawn (GHSA-ghv9-86vm-4v8m,
    // GHSA-m6qr-m48x-3xhh e GHSA-w3gc-668g-rf8f) saíram a 13/12/2026 (plano P-20): a 7.1.2, que corrige as três,
    // passa a ser forçada em `overrides`. Se o override sair, o alerta volta e o CI pára sem excepção.
    const file = JSON.parse(readFileSync(new URL("../../deploy/checks/audit-exceptions.json", import.meta.url), "utf8")) as {
      exceptions: AuditException[];
    };
    expect(file.exceptions).toEqual([]);
    const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
      overrides?: Record<string, string>;
    };
    expect(pkg.overrides?.["cross-spawn"]).toBe("7.1.2");
  });

  it("o mysql2 do CLI do Prisma é forçado para a 3.26.1, que corrige o GHSA-f763-mv98-7rv9 (22/12/2026)", () => {
    // O prisma 7.10.1 fixa o mysql2 3.24.4 (alto: SQL injection com NO_BACKSLASH_ESCAPES; afectadas até à 3.24.6).
    // A 3.26.1 (03/12/2026) é a última que cumpre as duas semanas do ADR-011. Se o override sair, o CI pára.
    const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
      overrides?: Record<string, string>;
    };
    expect(pkg.overrides?.mysql2).toBe("3.26.1");
    const lock = JSON.parse(readFileSync(new URL("../../package-lock.json", import.meta.url), "utf8")) as {
      packages: Record<string, { version?: string }>;
    };
    const copies = Object.entries(lock.packages).filter(([path]) => path.endsWith("node_modules/mysql2"));
    expect(copies.length).toBeGreaterThan(0);
    for (const [, info] of copies) expect(info.version).toBe("3.26.1");
    // O sql-escaper que a 3.26.1 traz (^1.10.0) fica na 1.10.3 (03/12/2026): a 1.10.4 e a 1.10.5 ainda não têm duas semanas.
    expect(pkg.overrides?.["sql-escaper"]).toBe("1.10.3");
    const escaper = Object.entries(lock.packages).filter(([path]) => path.endsWith("node_modules/sql-escaper"));
    for (const [, info] of escaper) expect(info.version).toBe("1.10.3");
  });

  it("o better-auth está na 1.7.16, que corrige o GHSA-q747-mqgr-4gh7 (23/12/2026)", () => {
    // A 1.7.15 deixa reclamar um número de telefone antes de verificado (alto, publicado a 22/12).
    // A 1.7.16 (03/11/2026) é a primeira corrigida e cumpre as duas semanas do ADR-011.
    // Os pacotes @better-auth/* da série 1.7 têm de vir na mesma versão.
    const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
      dependencies?: Record<string, string>;
    };
    expect(pkg.dependencies?.["better-auth"]).toBe("1.7.16");
    const lock = JSON.parse(readFileSync(new URL("../../package-lock.json", import.meta.url), "utf8")) as {
      packages: Record<string, { version?: string }>;
    };
    const core = Object.entries(lock.packages).filter(([path]) => path.endsWith("node_modules/better-auth"));
    expect(core.length).toBeGreaterThan(0);
    for (const [, info] of core) expect(info.version).toBe("1.7.16");
    const family = Object.entries(lock.packages).filter(
      ([path, info]) => /node_modules\/@better-auth\/[^/]+$/.test(path) && info.version?.startsWith("1.7."),
    );
    expect(family.length).toBeGreaterThan(0);
    for (const [, info] of family) expect(info.version).toBe("1.7.16");
  });
});
