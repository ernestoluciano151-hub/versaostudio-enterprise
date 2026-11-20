// Prova de que o token do R2 do verificador só lê (ajuste à fase 8, 20/11). O verificador só chama
// GetObject; escrever e apagar ficam com o token da aplicação (envios) e o das tarefas (limpeza e
// eliminação definitiva). Corre no contentor file-scanner (scripts/ops/r2-token-check.ts), chamado
// pelo deploy/checks/verify.sh e pelo deploy/configure-r2-scanner.sh.

/** «denied» = o R2 recusou por permissões (403 / AccessDenied). Outros erros lançam. */
export type ProbeResult = "ok" | "denied";

export interface TokenProbe {
  /** Lista uma chave do bucket. */
  list(): Promise<ProbeResult>;
  /** Escreve um objecto de prova pequeno nesta chave. */
  put(key: string): Promise<ProbeResult>;
  /** Apaga esta chave. */
  delete(key: string): Promise<ProbeResult>;
}

export type TokenCheck = { readonly ok: boolean; readonly message: string };

/**
 * Lê: tem de listar. Escrever e apagar: têm de ser recusados. Se a escrita passar, apaga logo a
 * prova (com o mesmo token, que então escreve) e falha. A chave de prova fica fora de org/, onde
 * nenhum ficheiro vive.
 */
export async function checkReadOnlyToken(probe: TokenProbe, probeKey: string): Promise<TokenCheck> {
  if ((await probe.list()) !== "ok") return { ok: false, message: "o token não lê o bucket dos ficheiros" };
  if ((await probe.put(probeKey)) === "ok") {
    await probe.delete(probeKey).catch(() => undefined);
    return { ok: false, message: "o token escreve no bucket: tem de ser só de leitura («Object Read only»)" };
  }
  if ((await probe.delete(probeKey)) === "ok") return { ok: false, message: "o token apaga no bucket: tem de ser só de leitura («Object Read only»)" };
  return { ok: true, message: "token do verificador: lê, não escreve nem apaga" };
}

/** A chave de prova: fora de org/ (nenhum ficheiro vive lá), única por execução. */
export function probeKeyFor(id: string): string {
  if (!/^[0-9a-f-]{8,64}$/.test(id)) throw new Error("identificador de prova inválido");
  return `_probe/scanner-read-only-${id}`;
}
