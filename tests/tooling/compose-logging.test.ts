// Logs da app no docker-compose.yml. Regressão de 19/11: com json-file, os logs vivem dentro do
// contentor e o deploy recria-o; o erro de entrada do primeiro OWNER (referência 1918543999) ficou
// sem diagnóstico. O journald do servidor é persistente e tem tecto (deploy/checks/verify.sh).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const compose = readFileSync(new URL("../../docker-compose.yml", import.meta.url), "utf8");

/** As linhas de um serviço: da linha «  nome:» até ao serviço seguinte (mesma indentação). */
function service(name: string): string {
  const lines = compose.split("\n");
  const start = lines.indexOf(`  ${name}:`);
  expect(start, `serviço ${name}`).toBeGreaterThan(0);
  const end = lines.findIndex((l, i) => i > start && /^ {2}[a-z][\w-]*:/.test(l));
  return lines.slice(start, end === -1 ? undefined : end).filter((l) => !l.trimStart().startsWith("#")).join("\n");
}

describe("logs da app", () => {
  it("vão para o journald com a etiqueta versaostudio-app", () => {
    const app = service("app");
    expect(app).toMatch(/\n {4}logging:\n {6}driver: journald\n {6}options:\n {8}tag: versaostudio-app(\n|$)/);
    expect(app).not.toContain("logging: *logging");
  });
});
