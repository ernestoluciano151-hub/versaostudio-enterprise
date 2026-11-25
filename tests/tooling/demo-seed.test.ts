// Seed de demonstração (ADR-034, D4): só nesta máquina, fora de produção, com confirmação explícita;
// tudo marcado e sem credenciais. A guarda é pura; o script inteiro é verificado no código-fonte.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEMO_CONFIRM_FLAG, demoSeedRefusal } from "../../scripts/dev/seed-demo";

const LOCAL = "postgresql://app:segredo-de-teste@localhost:5432/versaostudio";
const ok = { nodeEnv: "development", databaseUrl: LOCAL, argv: ["--titular", "a@b.ao", DEMO_CONFIRM_FLAG] };

describe("guarda do seed de demonstração", () => {
  it("corre só em local, fora de produção e com a confirmação", () => {
    expect(demoSeedRefusal(ok)).toBeNull();
    expect(demoSeedRefusal({ ...ok, databaseUrl: LOCAL.replace("localhost", "127.0.0.1") })).toBeNull();
    expect(demoSeedRefusal({ ...ok, nodeEnv: undefined })).toBeNull();
  });

  it.each([
    ["produção", { ...ok, nodeEnv: "production" }, /produção/],
    ["sem confirmação", { ...ok, argv: ["--titular", "a@b.ao"] }, /confirmação explícita/],
    ["base remota", { ...ok, databaseUrl: LOCAL.replace("localhost", "10.0.0.5") }, /nesta máquina/],
    ["base com nome parecido", { ...ok, databaseUrl: LOCAL.replace("localhost", "localhost.example.com") }, /nesta máquina/],
    ["sem base", { ...ok, databaseUrl: undefined }, /em falta/],
    ["ligação inválida", { ...ok, databaseUrl: "não é url" }, /inválida/],
    ["outro protocolo", { ...ok, databaseUrl: "mysql://localhost/x" }, /Postgres/],
  ])("recusa: %s", (_label, input, reason) => {
    expect(demoSeedRefusal(input)).toMatch(reason);
  });

  it("a recusa nunca repete a ligação (tem a palavra-passe)", () => {
    const remote = demoSeedRefusal({ ...ok, databaseUrl: "postgresql://app:segredo-de-teste@db.exemplo.ao/x" }) ?? "";
    expect(remote).not.toContain("segredo-de-teste");
    expect(remote).not.toContain("db.exemplo.ao");
  });

  it("o script recusa e sai com 2 antes de ligar à base", () => {
    const run = spawnSync(process.execPath, ["scripts/dev/seed-demo.ts", "--titular", "a@b.ao", DEMO_CONFIRM_FLAG], {
      env: { PATH: process.env.PATH, NODE_ENV: "production", DATABASE_URL: LOCAL },
      encoding: "utf8",
    });
    expect(run.status).toBe(2);
    expect(run.stderr).toMatch(/recusado: NODE_ENV=production/);
    expect(run.stderr + run.stdout).not.toContain("segredo-de-teste");
  });
});

describe("conteúdo marcado e sem credenciais", () => {
  const src = readFileSync("scripts/dev/seed-demo.ts", "utf8");
  it("não cria contas, palavras-passe nem sessões", () => {
    expect(src).not.toMatch(/"Account"|"Session"|password|hashPassword/i);
  });
  it("só e-mails @demo.invalid e tudo com [DEMO]", () => {
    expect(src).toContain('DEMO_EMAIL_DOMAIN = "demo.invalid"');
    expect(src.match(/@exemplo|@gmail|@versaodigital/g)).toBeNull();
    expect(src).toContain('DEMO_MARK = "[DEMO]"');
  });
  it("escreve pelo caminho da aplicação (app_set_tenant), nunca pelo dono do esquema", () => {
    expect(src).toContain("app_set_tenant($1, $2)");
    expect(src).not.toContain("MIGRATION_DATABASE_URL");
  });
});
