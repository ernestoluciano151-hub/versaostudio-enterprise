// Portão da auditoria de dependências (CI, «Auditoria de dependências»).
// Corre `npm audit --omit=dev --json` e falha com qualquer alerta alto ou crítico, excepto os
// listados em deploy/checks/audit-exceptions.json: cada excepção vale para um alerta, só nos
// caminhos listados, e só até à data de revisão. Regras: docs/security/dependency-audit.md.
// Corre directamente no Node 24 (remoção de tipos), sem dependências: só usa módulos node:.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

export type AuditException = {
  advisory: string;
  package: string;
  allowedPaths: string[];
  approvedOn: string;
  reviewBy: string;
  reason: string;
};

type Advisory = { url?: unknown; severity?: unknown; title?: unknown };
type Vulnerability = { name?: unknown; via?: unknown; nodes?: unknown };
export type AuditReport = { error?: unknown; vulnerabilities?: Record<string, Vulnerability> };

export type GateResult = { ok: boolean; errors: string[]; warnings: string[] };

const BLOCKING = new Set(["high", "critical"]);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function advisoryId(url: string): string {
  return url.split("/").pop() ?? url;
}

/** `today` em AAAA-MM-DD (UTC). Datas no mesmo formato comparam-se como texto. */
export function evaluateAudit(report: AuditReport, exceptions: AuditException[], today: string): GateResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (report.error !== undefined || report.vulnerabilities === undefined) {
    return { ok: false, errors: ["O npm audit não devolveu um relatório (rede ou registo). Sem relatório não há aprovação."], warnings };
  }

  for (const ex of exceptions) {
    if (!DATE.test(ex.reviewBy) || !DATE.test(ex.approvedOn) || ex.allowedPaths.length === 0 || ex.reason.trim() === "") {
      errors.push(`Excepção ${ex.advisory} mal definida: precisa de approvedOn, reviewBy (AAAA-MM-DD), allowedPaths e reason.`);
    } else if (today > ex.reviewBy) {
      errors.push(`Excepção ${ex.advisory} expirou em ${ex.reviewBy}: rever (actualizar a dependência ou renovar com nova aprovação).`);
    }
  }

  // Cada alerta, com os caminhos onde aparece. Os pacotes que só dependem de outro vulnerável
  // (via em texto) herdam o alerta da origem e não precisam de ser avaliados à parte.
  const found = new Map<string, { pkg: string; severity: string; title: string; paths: Set<string> }>();
  for (const [name, vuln] of Object.entries(report.vulnerabilities)) {
    const via = Array.isArray(vuln.via) ? vuln.via : [];
    const nodes = Array.isArray(vuln.nodes) ? vuln.nodes.filter((n): n is string => typeof n === "string") : [];
    for (const item of via) {
      if (typeof item !== "object" || item === null) continue;
      const adv = item as Advisory;
      if (typeof adv.url !== "string" || typeof adv.severity !== "string") continue;
      if (!BLOCKING.has(adv.severity)) continue;
      const id = advisoryId(adv.url);
      const entry = found.get(id) ?? { pkg: name, severity: adv.severity, title: String(adv.title ?? ""), paths: new Set<string>() };
      nodes.forEach((n) => entry.paths.add(n));
      found.set(id, entry);
    }
  }

  for (const [id, info] of found) {
    const ex = exceptions.find((e) => e.advisory === id && e.package === info.pkg);
    const label = `${id} (${info.severity}, ${info.pkg}): ${info.title}`;
    if (!ex) {
      errors.push(`${label} — sem excepção.`);
      continue;
    }
    const outside = [...info.paths].filter((p) => !ex.allowedPaths.includes(p));
    if (outside.length > 0) {
      errors.push(`${label} — aparece fora dos caminhos da excepção: ${outside.join(", ")}.`);
      continue;
    }
    if (today <= ex.reviewBy) {
      warnings.push(`${label} — aceite por excepção até ${ex.reviewBy}: ${ex.reason}`);
    }
  }

  for (const ex of exceptions) {
    if (!found.has(ex.advisory)) {
      warnings.push(`Excepção ${ex.advisory} já não corresponde a nenhum alerta: pode ser removida.`);
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}

function main(): void {
  const exceptionsPath = new URL("../deploy/checks/audit-exceptions.json", import.meta.url);
  const { exceptions } = JSON.parse(readFileSync(exceptionsPath, "utf8")) as { exceptions: AuditException[] };

  const run = spawnSync("npm", ["audit", "--omit=dev", "--json"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  let report: AuditReport;
  try {
    report = JSON.parse(run.stdout) as AuditReport;
  } catch {
    report = { error: "saída inválida" };
  }

  const today = new Date().toISOString().slice(0, 10);
  const result = evaluateAudit(report, exceptions, today);
  result.warnings.forEach((w) => console.log(`::warning::${w}`));
  result.errors.forEach((e) => console.log(`::error::${e}`));
  if (!result.ok) process.exit(1);
  console.log("OK — nenhum alerta alto ou crítico fora das excepções em vigor.");
}

if (import.meta.main) main();
