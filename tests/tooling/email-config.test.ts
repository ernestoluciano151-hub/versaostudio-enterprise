// Chave do Resend no servidor (ADR-020): só por ficheiro, só no contentor da app, nunca na linha de
// comando. O configure-email.sh não se corre fora do servidor; estes testes prendem as linhas que importam.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const compose = read("docker-compose.yml");
const script = read("deploy/configure-email.sh");
const code = script.split("\n").filter((l) => !l.trimStart().startsWith("#"));

function service(name: string): string {
  const lines = compose.split("\n");
  const start = lines.indexOf(`  ${name}:`);
  const end = lines.findIndex((l, i) => i > start && /^ {2}[a-z][\w-]*:/.test(l));
  return lines.slice(start, end === -1 ? undefined : end).join("\n");
}

describe("docker-compose.yml", () => {
  it("só a app (e o auth-tools, sem Internet) monta resend_api_key, por ficheiro", () => {
    for (const name of ["app", "auth-tools"]) {
      expect(service(name), name).toMatch(/RESEND_API_KEY_FILE: \/run\/secrets\/resend_api_key/);
      expect(service(name), name).toMatch(/secrets: \[[^\]]*\bresend_api_key\b[^\]]*\]/);
    }
    // O auth-tools valida a configuração da app inteira (tests/tooling/rotate-auth-secret.test.ts).
    expect(service("auth-tools")).toMatch(/networks: \[internal\]/);
    for (const other of ["postgres", "redis", "migrate", "storage-tools", "nginx"]) {
      expect(service(other), other).not.toContain("resend_api_key");
    }
    expect(compose).not.toMatch(/RESEND_API_KEY:/);
  });
});

describe("deploy/configure-email.sh", () => {
  it("lê a chave sem a mostrar", () => {
    expect(code.some((l) => /read -rsp "[^"]*" KEY;/.test(l))).toBe(true);
  });

  it("a chave nunca vai na linha de comando do curl: só num ficheiro de configuração 600", () => {
    const curl = code.filter((l) => /\bcurl\b/.test(l));
    expect(curl.length).toBeGreaterThan(0);
    for (const l of curl) {
      expect(l).toContain('--config "$cfg"');
      expect(l).not.toMatch(/Authorization|Bearer|\$KEY|resend_api_key/);
    }
    expect(code.some((l) => /chmod 600 "\$cfg"/.test(l))).toBe(true);
  });

  it("nunca imprime a chave", () => {
    for (const l of code.filter((l) => /\b(echo|printf)\b/.test(l))) {
      if (/> "\$cfg"/.test(l) || /\| replace_key/.test(l)) continue;
      expect(l, l).not.toMatch(/\$KEY|\$\(sudo cat "\$FILE"\)/);
    }
  });

  it("repõe a chave e o remetente anteriores se a app não arrancar", () => {
    const set = script.slice(script.indexOf("  set)"), script.indexOf("  test)"));
    expect(set).toMatch(/if recreate_app; then[\s\S]*else[\s\S]*sudo mv "\$OLD_KEY" "\$FILE"[\s\S]*write_from "\$OLD_FROM"/);
  });
});
