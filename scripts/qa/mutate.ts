// Corre o catálogo de mutações (fase 9, D3; tests/mutations/catalog.ts). Para cada mutação:
//   1. confirma que o texto original aparece exactamente uma vez no ficheiro;
//   2. troca-o, corre os testes da entrada e exige que falhem;
//   3. repõe o ficheiro byte a byte e confirma a reposição.
// Sai com 1 se alguma mutação sobreviver, se um texto original já não existir, ou se a reposição
// falhar. Corre directamente no Node (remoção de tipos), sem dependências.
//
//   node scripts/qa/mutate.ts --kind unit      # as do CI
//   node scripts/qa/mutate.ts --kind db        # precisam do Docker do test:db
//   node scripts/qa/mutate.ts --id release.permission
//   node scripts/qa/mutate.ts --check          # só confirma que os textos originais existem
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import type { Mutation } from "../../tests/mutations/catalog";

type Outcome = "killed" | "survived" | "stale" | "baseline_failed";

const root = new URL("../../", import.meta.url);
const args = process.argv.slice(2);
const flag = (name: string): string | null => {
  const i = args.indexOf(name);
  return i >= 0 ? (args[i + 1] ?? null) : null;
};

const { MUTATIONS } = (await import(new URL("tests/mutations/catalog.ts", root).href)) as { MUTATIONS: readonly Mutation[] };
const kind = flag("--kind") ?? "all";
const only = flag("--id");
const checkOnly = args.includes("--check");
if (!["unit", "db", "all"].includes(kind)) throw new Error(`--kind ${kind}: use unit, db ou all`);

const selected = MUTATIONS.filter((m) => (only ? m.id === only : kind === "all" || m.kind === kind));
if (selected.length === 0) throw new Error(only ? `Mutação desconhecida: ${only}` : "Nenhuma mutação seleccionada");
const ids = new Set<string>();
for (const m of MUTATIONS) {
  if (ids.has(m.id)) throw new Error(`id repetido no catálogo: ${m.id}`);
  ids.add(m.id);
}

/** Quantas vezes `needle` aparece em `hay`, sem sobreposição. */
function occurrences(hay: string, needle: string): number {
  let n = 0;
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + needle.length)) n++;
  return n;
}

function runTests(m: Mutation): boolean {
  const config = m.kind === "db" ? ["--config", "vitest.db.config.ts"] : [];
  const r = spawnSync("npx", ["vitest", "run", ...config, ...m.tests], { cwd: root, encoding: "utf8", env: { ...process.env, CI: "1" } });
  return r.status === 0;
}

// Se o processo for interrompido a meio, o ficheiro mutado volta ao original.
let pending: { path: URL; original: string } | null = null;
const restore = () => {
  if (pending) writeFileSync(pending.path, pending.original);
  pending = null;
};
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => { restore(); process.exit(130); });

// Antes de mutar: os testes têm de passar com o código como está, senão uma falha não prova nada.
const baseline = new Map<string, boolean>();
function baselineOk(m: Mutation): boolean {
  const key = `${m.kind}:${m.tests.join(",")}`;
  if (!baseline.has(key)) baseline.set(key, runTests(m));
  return baseline.get(key) === true;
}

const results: { m: Mutation; outcome: Outcome }[] = [];
for (const m of selected) {
  const path = new URL(m.file, root);
  const original = readFileSync(path, "utf8");
  if (occurrences(original, m.from) !== 1) {
    results.push({ m, outcome: "stale" });
    continue;
  }
  if (checkOnly) {
    results.push({ m, outcome: "killed" });
    continue;
  }
  if (!baselineOk(m)) {
    results.push({ m, outcome: "baseline_failed" });
    continue;
  }
  pending = { path, original };
  try {
    writeFileSync(path, original.replace(m.from, m.to));
    results.push({ m, outcome: runTests(m) ? "survived" : "killed" });
  } finally {
    restore();
  }
  if (readFileSync(path, "utf8") !== original) throw new Error(`${m.file} não ficou igual ao original depois de ${m.id}`);
}

const label: Record<Outcome, string> = {
  killed: checkOnly ? "texto encontrado" : "apanhada",
  survived: "SOBREVIVEU",
  stale: "TEXTO ORIGINAL NÃO ENCONTRADO (ou repetido)",
  baseline_failed: "OS TESTES JÁ FALHAVAM SEM A MUTAÇÃO",
};
for (const { m, outcome } of results) console.log(`${outcome === "killed" ? "✓" : "✗"} [${m.kind}] ${m.id}: ${label[outcome]} · ${m.rule}`);
const bad = results.filter((r) => r.outcome !== "killed");
console.log(`\n${results.length - bad.length}/${results.length} ${checkOnly ? "com o texto original" : "mutações apanhadas"}`);
process.exit(bad.length === 0 ? 0 : 1);
