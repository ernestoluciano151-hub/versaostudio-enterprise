// Estrutura do docker-compose.yml. Regressão de 23/11 (IndexNow, 09db38a): ao inserir o serviço indexnow-tools,
// o «read_only: true» do storage-tools ficou no serviço novo, que passou a ter dois. O Docker Compose recusa
// chaves repetidas e o deploy parou antes da base («mapping key "read_only" already defined»); com YAML
// tolerante, o storage-tools ficaria com o disco gravável. Nenhum teste lia o ficheiro como YAML estrito.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const compose = readFileSync(new URL("../../docker-compose.yml", import.meta.url), "utf8");

/** Blocos dos serviços: nome → linhas (sem comentários), entre «services:» e a secção de topo seguinte. */
function services(): Map<string, string[]> {
  const lines = compose.split("\n");
  const start = lines.indexOf("services:");
  const end = lines.findIndex((l, i) => i > start && /^[a-z]/.test(l));
  const result = new Map<string, string[]>();
  let current: string | undefined;
  for (const line of lines.slice(start + 1, end)) {
    if (line.trimStart().startsWith("#") || line.trim() === "") continue;
    const name = /^ {2}([a-z][\w-]*):$/.exec(line)?.[1];
    if (name) {
      expect(result.has(name), `serviço ${name} repetido`).toBe(false);
      result.set(name, []);
      current = name;
    } else if (current) result.get(current)!.push(line);
  }
  return result;
}

describe("docker-compose.yml", () => {
  it("nenhum serviço repete uma chave (o Compose recusa o ficheiro)", () => {
    for (const [name, lines] of services()) {
      const keys = lines.map((l) => /^ {4}([a-z_]+):/.exec(l)?.[1]).filter((k): k is string => k !== undefined);
      expect(keys.filter((k, i) => keys.indexOf(k) !== i), name).toEqual([]);
    }
  });

  it("a app, o verificador e as tarefas que saem para a Internet correm com o disco só de leitura", () => {
    const all = services();
    for (const name of ["app", "file-scanner", "storage-tools", "indexnow-tools"]) {
      expect(all.get(name)?.filter((l) => l === "    read_only: true"), name).toHaveLength(1);
    }
  });
});
