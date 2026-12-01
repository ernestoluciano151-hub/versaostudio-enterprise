// Números dos ADR e dos documentos de migração (01/12): cada número identifica um só documento. Dois ramos em
// paralelo usaram duas vezes o mesmo número (ADR-036 e as migrações 014 a 018; depois ADR-041 e a 019), e as
// referências «ADR-036» deixaram de dizer de que decisão se falava. Este teste falha no ramo que chega em segundo
// lugar, quando se junta à base: renumera-se esse, antes de entrar.
//
// A pasta docs/ não entra na imagem Docker (.dockerignore): dentro dela o teste é ignorado.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Os números que aparecem mais de uma vez, com os ficheiros de cada um. */
function repeated(dir: string, pattern: RegExp): Record<string, string[]> {
  const byNumber = new Map<string, string[]>();
  for (const name of readdirSync(dir).sort()) {
    const number = pattern.exec(name)?.[1];
    if (number) byNumber.set(number, [...(byNumber.get(number) ?? []), name]);
  }
  return Object.fromEntries([...byNumber].filter(([, files]) => files.length > 1));
}

describe.runIf(existsSync("docs/adr") && existsSync("docs/migrations"))("números dos documentos", () => {
  it("cada ADR tem um número só seu", () => {
    expect(repeated("docs/adr", /^ADR-(\d{3})-/)).toEqual({});
  });

  it("cada documento de migração tem um número só seu", () => {
    expect(repeated("docs/migrations", /^(\d{3})-/)).toEqual({});
  });

  it("o índice das migrações lista todos os documentos a partir do 011, e só os que existem", () => {
    const index = readFileSync("docs/migrations/README.md", "utf8");
    const listed = [...index.matchAll(/\]\((\d{3}-[a-z0-9-]+\.md)\)/g)].map((m) => m[1]!).sort();
    const files = readdirSync("docs/migrations").filter((f) => /^\d{3}-/.test(f) && Number(f.slice(0, 3)) >= 11).sort();
    expect([...new Set(listed)]).toEqual(files);
  });
});
