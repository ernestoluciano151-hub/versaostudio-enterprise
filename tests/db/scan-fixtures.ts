// Dados de teste da verificação (fase 8): o EICAR e os limites do clamd dos testes.

/** Limites dos testes: o resto do clamd.conf é o de produção. */
export { TEST_CLAMD_LIMITS } from "../clamd-test-limits";
import type { InspectionLimits } from "@/application/storage/archive-inspect";
import { TEST_CLAMD_LIMITS } from "../clamd-test-limits";

const MiB = 1024 * 1024;
/** ADR-026: os mesmos limites do clamd dos testes, para o verificador os aplicar ao que o clamd não abre. */
export const TEST_INSPECTION_LIMITS: InspectionLimits = {
  maxFileBytes: Number.parseInt(TEST_CLAMD_LIMITS.MaxFileSize, 10) * MiB,
  maxScanBytes: Number.parseInt(TEST_CLAMD_LIMITS.MaxScanSize, 10) * MiB,
  maxFiles: Number.parseInt(TEST_CLAMD_LIMITS.MaxFiles, 10),
  maxDepth: 16,
  tailBytes: 4 * MiB,
  nestedBufferBytes: 32 * MiB,
};

/** O ficheiro de teste EICAR, montado em memória (não fica no repositório). */
export function eicar(): Buffer {
  return Buffer.from(["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"].join(""), "latin1");
}

