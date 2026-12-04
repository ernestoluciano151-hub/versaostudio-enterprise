// Regressão (fase 5, 19/11): a regra `uploads/` do .gitignore (para ficheiros de clientes) também
// apanhava src/app/api/files/uploads/. As rotas existiam no Mac, os testes passavam, mas nunca
// entraram no git: o CI e a imagem de produção foram construídos sem elas (404 em produção).
//
// Duas verificações: os ficheiros existem (falha no CI e no `docker build`, que só vêem o que está
// no git) e, onde há repositório, nenhum ficheiro de src/, tests/, scripts/ ou deploy/ é ignorado.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";

const FILE_ROUTES = [
  "src/app/api/files/uploads/route.ts",
  "src/app/api/files/uploads/[id]/route.ts",
  "src/app/api/files/uploads/[id]/parts/route.ts",
  "src/app/api/files/uploads/[id]/complete/route.ts",
  "src/app/api/files/uploads/[id]/abort/route.ts",
  "src/app/api/files/[id]/download/route.ts",
  // O aviso do gateway de pagamentos (ADR-046 §3): sem a rota na imagem, os avisos dariam 404 em silêncio.
  "src/app/api/payments/appypay/webhook/route.ts",
];

function inGitRepo(): boolean {
  try {
    execFileSync("git", ["rev-parse", "--is-inside-work-tree"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

describe("fontes que têm de chegar ao git, ao CI e à imagem", () => {
  it.each(FILE_ROUTES)("%s existe", (path) => {
    expect(existsSync(path)).toBe(true);
  });

  it.runIf(inGitRepo())("nenhum ficheiro de código, testes ou deploy está ignorado pelo .gitignore", () => {
    const ignored = execFileSync("git", ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "src", "tests", "scripts", "deploy", "prisma"], { encoding: "utf8" })
      .split("\n").filter(Boolean)
      // Gerado pelo Prisma, segredos do servidor e lixo do macOS: ignorados de propósito.
      .filter((p) => !p.startsWith("src/generated/") && !p.startsWith("deploy/secrets/") && !p.endsWith(".DS_Store"));
    expect(ignored).toEqual([]);
  });
});
