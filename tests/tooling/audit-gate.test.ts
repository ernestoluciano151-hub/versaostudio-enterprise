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

  it("o ficheiro versionado só tem as excepções aprovadas do cross-spawn, válidas no máximo 7 dias", () => {
    // A do picomatch saiu a 23/11/2026 (alerta retirado pelo GitHub). A do cross-spawn
    // (GHSA-ghv9-86vm-4v8m) foi aprovada a 01/12/2026 e as do GHSA-m6qr-m48x-3xhh e do GHSA-w3gc-668g-rf8f a
    // 04/12/2026. Plano P-20: renovadas as três a 08/12 por 7 dias (até 15/12); a 13/12 força-se a 7.1.2 e saem.
    const file = JSON.parse(readFileSync(new URL("../../deploy/checks/audit-exceptions.json", import.meta.url), "utf8")) as {
      exceptions: AuditException[];
    };
    expect(file.exceptions.map((e) => [e.advisory, e.package])).toEqual([
      ["GHSA-ghv9-86vm-4v8m", "cross-spawn"],
      ["GHSA-m6qr-m48x-3xhh", "cross-spawn"],
      ["GHSA-w3gc-668g-rf8f", "cross-spawn"],
    ]);
    for (const ex of file.exceptions) {
      expect(ex.allowedPaths).toEqual(["node_modules/cross-spawn"]);
      expect([ex.approvedOn, ex.reviewBy]).toEqual(["2026-12-08", "2026-12-15"]);
      const days = (Date.parse(ex.reviewBy) - Date.parse(ex.approvedOn)) / 86_400_000;
      expect(days).toBeGreaterThan(0);
      expect(days).toBeLessThanOrEqual(7);
    }
  });
});
