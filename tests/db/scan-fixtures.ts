// Dados de teste da verificação (fase 8): o EICAR e os limites do clamd dos testes.

/** Limites dos testes: o resto do clamd.conf é o de produção. */
export { TEST_CLAMD_LIMITS } from "../clamd-test-limits";

/** O ficheiro de teste EICAR, montado em memória (não fica no repositório). */
export function eicar(): Buffer {
  return Buffer.from(["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"].join(""), "latin1");
}

