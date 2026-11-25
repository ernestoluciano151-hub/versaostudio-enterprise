// Segredo do Turnstile no servidor (SP-3.10, ADR-032 §2.3): só por ficheiro, só no contentor da app, nunca na
// linha de comando. O configure-turnstile.sh não corre fora do servidor; estes testes prendem as linhas que importam.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const compose = read("docker-compose.yml");
const script = read("deploy/configure-turnstile.sh");
const code = script.split("\n").filter((l) => !l.trimStart().startsWith("#"));

function service(name: string): string {
  const lines = compose.split("\n");
  const start = lines.indexOf(`  ${name}:`);
  const end = lines.findIndex((l, i) => i > start && /^ {2}[a-z][\w-]*:/.test(l));
  return lines.slice(start, end === -1 ? undefined : end).join("\n");
}

describe("docker-compose.yml", () => {
  it("só a app (e o auth-tools, sem Internet) monta turnstile_secret_key, por ficheiro", () => {
    for (const name of ["app", "auth-tools"]) {
      expect(service(name), name).toMatch(/TURNSTILE_SECRET_KEY_FILE: \/run\/secrets\/turnstile_secret_key/);
      expect(service(name), name).toMatch(/secrets: \[[^\]]*\bturnstile_secret_key\b[^\]]*\]/);
    }
    expect(service("auth-tools")).toMatch(/networks: \[internal\]/);
    for (const other of ["postgres", "redis", "migrate", "storage-tools", "nginx", "file-scanner"]) {
      expect(service(other), other).not.toContain("turnstile_secret_key");
    }
    expect(compose).not.toMatch(/TURNSTILE_SECRET_KEY:/);
    expect(compose).toMatch(/turnstile_secret_key:\n {4}file: \$\{SECRETS_DIR\}\/turnstile_secret_key/);
  });

  it("o setup-secrets.sh cria o ficheiro vazio e o deploy.sh exige-o (o Compose não arranca sem ele)", () => {
    expect(read("deploy/setup-secrets.sh")).toMatch(/printf '' \| put turnstile_secret_key "\$APP_GID" 440/);
    expect(read("deploy/deploy.sh")).toMatch(/for f in [^;]*\bturnstile_secret_key\b[^;]*; do\n {2}sudo test -f/);
  });
});

describe("deploy/configure-turnstile.sh", () => {
  it("lê o segredo sem o mostrar", () => {
    expect(code.some((l) => /read -rsp "[^"]*" SECRET;/.test(l))).toBe(true);
  });

  it("o segredo nunca vai na linha de comando do curl: só num ficheiro de configuração 600", () => {
    const curl = code.filter((l) => /\bcurl\b/.test(l));
    expect(curl.length).toBeGreaterThan(0);
    for (const l of curl) {
      expect(l).toContain('--config "$cfg"');
      expect(l).not.toMatch(/secret=|\$SECRET|\$1|turnstile_secret_key/);
    }
    expect(code.some((l) => /chmod 600 "\$cfg"/.test(l))).toBe(true);
  });

  it("nunca imprime o segredo", () => {
    for (const l of code.filter((l) => /\b(echo|printf)\b/.test(l))) {
      if (/> "\$cfg"/.test(l) || /\| replace_secret/.test(l)) continue;
      expect(l, l).not.toMatch(/\$SECRET|\$1|\$\(sudo cat "\$FILE"\)/);
    }
  });

  it("confirma o segredo na Cloudflare antes de mexer na app", () => {
    const set = script.slice(script.indexOf("  set)"), script.indexOf("  off)"));
    expect(set.indexOf('check_secret "$SECRET"')).toBeGreaterThan(-1);
    expect(set.indexOf('check_secret "$SECRET"')).toBeLessThan(set.indexOf("replace_secret"));
    expect(script).toMatch(/\*,invalid-input-secret,\*\) die/);
  });

  it("repõe o segredo anterior se a app não arrancar", () => {
    const set = script.slice(script.indexOf("  set)"), script.indexOf("  off)"));
    expect(set).toMatch(/if recreate_app; then[\s\S]*else[\s\S]*sudo mv "\$OLD_SECRET" "\$FILE"/);
  });
});
