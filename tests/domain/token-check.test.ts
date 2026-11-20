// Ajuste à fase 8 (20/11): prova de que o token do R2 do verificador só lê
// (src/application/storage/token-check.ts). O processo empacotado contra um S3 real está em
// tests/db/file-scanner-process.test.ts.
import { describe, expect, it } from "vitest";
import { type ProbeResult, type TokenProbe, checkReadOnlyToken, probeKeyFor } from "@/application/storage/token-check";

function probe(r: { list: ProbeResult; put: ProbeResult; del: ProbeResult }) {
  const calls: string[] = [];
  const p: TokenProbe = {
    list: async () => { calls.push("list"); return r.list; },
    put: async (k) => { calls.push(`put ${k}`); return r.put; },
    delete: async (k) => { calls.push(`delete ${k}`); return r.del; },
  };
  return { p, calls };
}
const KEY = probeKeyFor("0b5d0c3e-6c49-4b0e-9d0a-4b8e0b1c2d3e");

describe("token do verificador: só de leitura", () => {
  it("lê, e escrever e apagar são recusados → ok", async () => {
    const { p, calls } = probe({ list: "ok", put: "denied", del: "denied" });
    expect(await checkReadOnlyToken(p, KEY)).toEqual({ ok: true, message: "token do verificador: lê, não escreve nem apaga" });
    expect(calls).toEqual(["list", `put ${KEY}`, `delete ${KEY}`]);
  });

  it("escreve → falha, e a prova é apagada logo", async () => {
    const { p, calls } = probe({ list: "ok", put: "ok", del: "ok" });
    const r = await checkReadOnlyToken(p, KEY);
    expect(r.ok).toBe(false);
    expect(r.message).toContain("escreve");
    expect(calls).toEqual(["list", `put ${KEY}`, `delete ${KEY}`]);
  });

  it("não escreve mas apaga → falha", async () => {
    const r = await checkReadOnlyToken(probe({ list: "ok", put: "denied", del: "ok" }).p, KEY);
    expect(r).toMatchObject({ ok: false });
    expect(r.message).toContain("apaga");
  });

  it("não lê → falha, sem tentar escrever", async () => {
    const { p, calls } = probe({ list: "denied", put: "denied", del: "denied" });
    expect(await checkReadOnlyToken(p, KEY)).toMatchObject({ ok: false, message: "o token não lê o bucket dos ficheiros" });
    expect(calls).toEqual(["list"]);
  });

  it("um erro que não é de permissões (R2 indisponível) não passa por «só leitura»", async () => {
    const p: TokenProbe = { list: async () => "ok", put: async () => { throw new Error("rede"); }, delete: async () => "denied" };
    await expect(checkReadOnlyToken(p, KEY)).rejects.toThrow("rede");
  });

  it("a chave de prova fica fora de org/ e não aceita nada estranho", () => {
    expect(KEY).toBe("_probe/scanner-read-only-0b5d0c3e-6c49-4b0e-9d0a-4b8e0b1c2d3e");
    expect(KEY.startsWith("org/")).toBe(false);
    expect(() => probeKeyFor("../org/x")).toThrow();
  });
});
