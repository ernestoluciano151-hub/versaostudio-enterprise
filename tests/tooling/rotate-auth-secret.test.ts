// Rotação do BETTER_AUTH_SECRET em produção (deploy/rotate-auth-secret.sh). O script só corre no
// servidor; estes testes prendem as garantias pedidas para o ensaio de 19/11:
// cópia protegida antes da troca, reposição automática se a app não arrancar, só a impressão
// digital no ecrã, verificação dos 2FA sem entrar em contas, e a cópia só apagada a pedido.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const script = read("deploy/rotate-auth-secret.sh");
const code = script.split("\n").filter((l) => !l.trimStart().startsWith("#"));
const branch = (name: string) => {
  const start = script.indexOf(`\n  ${name})`);
  const end = script.indexOf("\n    ;;", start);
  expect(start, name).toBeGreaterThan(-1);
  return script.slice(start, end);
};

describe("deploy/rotate-auth-secret.sh", () => {
  it("add: guarda o ficheiro actual numa cópia com o mesmo dono e modo antes de o trocar", () => {
    const add = branch("add");
    expect(add).toMatch(/sudo cp -p "\$FILE" "\$BACKUP"[\s\S]*replace_file/);
  });

  it("add: se a app não ficar saudável, repõe a cópia e recria a app", () => {
    expect(branch("add")).toMatch(/if ! recreate_app; then[\s\S]*sudo cp -p "\$BACKUP" "\$FILE"[\s\S]*recreate_app/);
  });

  it("mostra só a impressão digital (12 primeiros do SHA-256), nunca o valor", () => {
    expect(script).toMatch(/sha256sum \| cut -c1-12/);
    for (const l of code.filter((l) => /\b(echo|printf)\b/.test(l))) {
      if (/\| (replace_file|sha256sum)/.test(l)) continue;
      expect(l, l).not.toMatch(/\$NEW\b|\$\{NEW\}|\$secret\b/);
    }
  });

  it("check: verifica os 2FA só com a versão actual, sem entrar em contas", () => {
    expect(script).toMatch(/\ncheck\(\) \{[^}]*auth-tools node dist\/ops\/check-two-factor\.mjs/);
    expect(branch("check")).toMatch(/\n {4}check$/);
    // O retire também verifica, depois de recifrar e antes de tirar as versões anteriores.
    expect(branch("retire")).toMatch(/reencrypt\n {4}check\n {4}head -1 "\$FILE" \| replace_file/);
  });

  it("retire não apaga a cópia; só o forget, e só depois de retirar as versões anteriores", () => {
    expect(branch("retire")).not.toMatch(/-delete|\brm\b/);
    const forget = branch("forget");
    expect(forget).toMatch(/versions \| wc -w\)" -eq 1 \] \|\| die/);
    expect(forget).toMatch(/-name '\.better_auth_secret\.antes-v\*' -delete/);
    expect(script.match(/-delete/g)).toHaveLength(1);
  });
});

describe("build das ferramentas", () => {
  it("o check-two-factor entra na imagem (build:ops)", () => {
    expect(JSON.parse(read("package.json")).scripts["build:ops"]).toContain("scripts/ops/check-two-factor.ts");
  });
});
