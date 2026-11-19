// Ordem dos passos do deploy.sh que já falharam em produção. O deploy.sh não se testa de ponta a
// ponta fora do servidor; estes testes prendem a ordem das linhas que importam.
//
// - Fase 6 (19/11): o deploy.sh antigo fazia «compose up -d nginx» antes de validar a configuração
//   nova; com uma configuração inválida, o Nginx em funcionamento ficava em ciclo de reinício.
// - Fase 6 (19/11): o bash lê o deploy.sh inteiro antes do checkout, por isso um deploy.sh novo só
//   corre no deploy seguinte. A CSP saiu sem o R2 até ao segundo deploy; agora o deploy avisa.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const script = readFileSync(new URL("../../deploy/deploy.sh", import.meta.url), "utf8");
const lines = script.split("\n");
const lineOf = (pattern: RegExp): number => lines.findIndex((l) => pattern.test(l) && !l.trimStart().startsWith("#"));
const linesOf = (pattern: RegExp): number[] =>
  lines.flatMap((l, i) => (pattern.test(l) && !l.trimStart().startsWith("#") ? [i] : []));

describe("deploy.sh: Nginx", () => {
  const nginxStage = lineOf(/log "Nginx e certificados"/);
  const validate = lineOf(/compose run --rm --no-deps -T nginx nginx -t/);
  const recreate = lineOf(/compose up -d --force-recreate nginx/);

  it("valida a configuração nova antes de recriar o Nginx", () => {
    expect(nginxStage).toBeGreaterThan(0);
    expect(validate).toBeGreaterThan(nginxStage);
    expect(recreate).toBeGreaterThan(validate);
    expect(lines[validate + 1]).toMatch(/\|\| die /);
  });

  it("nenhum «compose up» do Nginx antes da validação", () => {
    const ups = linesOf(/compose up -d( --[a-z-]+)* nginx/);
    expect(ups.length).toBeGreaterThan(0);
    for (const i of ups) expect(i, lines[i]).toBeGreaterThan(validate);
  });

  it("a origem do R2 vem de deploy/lib/csp.sh e é exportada antes de qualquer compose do Nginx", () => {
    const origin = lineOf(/R2_FILES_ORIGIN="\$\(r2_files_origin /);
    const exported = lineOf(/^\s*export R2_FILES_ORIGIN$/);
    expect(origin).toBeGreaterThan(nginxStage);
    expect(exported).toBeGreaterThan(origin);
    expect(exported).toBeLessThan(validate);
  });
});

describe("deploy.sh: o próprio script mudou", () => {
  it("guarda a impressão do script antes do checkout e avisa no fim se mudou", () => {
    const before = lineOf(/^RUNNING_DEPLOY_SHA="\$\(sha256sum "\$APP_DIR\/deploy\/deploy.sh"/);
    const checkout = lineOf(/git checkout --quiet --detach "\$SHA"/);
    const compare = lineOf(/\[ "\$RUNNING_DEPLOY_SHA" != "\$\(sha256sum "\$APP_DIR\/deploy\/deploy.sh"/);
    const done = lineOf(/log "Deploy de \$TAG concluído"/);
    expect(before).toBeGreaterThan(0);
    expect(before).toBeLessThan(checkout);
    expect(compare).toBeGreaterThan(checkout);
    expect(compare).toBeLessThan(done);
  });

  it("o script corre dentro de um bloco { ... } lido de uma vez", () => {
    expect(lines.some((l) => l === "{")).toBe(true);
    expect(script.trimEnd().endsWith("exit 0\n}")).toBe(true);
  });
});
