// Como enviar um ficheiro para o R2 (ADR-016 §2.4). Limites do R2 verificados a 2026-11-17
// (docs/STORAGE-ARCHITECTURE.md §3): PUT único até 5 GiB; multipart com partes de 5 MiB a 5 GiB,
// todas iguais excepto a última, até 10 000 partes.

const MiB = 1024n * 1024n;
const GiB = 1024n * MiB;

export const R2_LIMITS = {
  maxSinglePutBytes: 5n * GiB,
  minPartBytes: 5n * MiB,
  maxPartBytes: 5n * GiB,
  maxParts: 10_000n,
} as const;

/** Valores por omissão aprovados (ST-0.4, ADR-016 §2.7). Configuráveis por organização (StoragePolicy). */
export const STORAGE_DEFAULTS = {
  maxFileBytes: 5_000_000_000n, // 5 GB
  projectQuotaBytes: 20_000_000_000n, // 20 GB
  accountAlertBytes: 8_000_000_000n, // 8 GB
  partBytes: 8n * MiB,
  multipartThresholdBytes: 32n * MiB,
} as const;

/** O tamanho da parte configurável pelo administrador fica entre 8 e 64 MiB (ARQ §6.1). */
export const PART_BYTES_RANGE = { min: 8n * MiB, max: 64n * MiB } as const;

export type UploadPlan =
  | { readonly mode: "single"; readonly sizeBytes: bigint }
  | {
      readonly mode: "multipart";
      readonly sizeBytes: bigint;
      readonly partBytes: bigint;
      readonly partCount: number;
      readonly lastPartBytes: bigint;
    };

export type UploadPlanProblem = "empty" | "too_large";

export interface UploadPlanPolicy {
  readonly maxFileBytes: bigint;
  readonly partBytes: bigint;
  readonly multipartThresholdBytes: bigint;
}

export function planUpload(sizeBytes: bigint, policy: UploadPlanPolicy = STORAGE_DEFAULTS): UploadPlan | UploadPlanProblem {
  if (sizeBytes <= 0n) return "empty";
  if (sizeBytes > policy.maxFileBytes || sizeBytes > R2_LIMITS.maxParts * R2_LIMITS.maxPartBytes) return "too_large";
  if (sizeBytes <= policy.multipartThresholdBytes && sizeBytes <= R2_LIMITS.maxSinglePutBytes) {
    return { mode: "single", sizeBytes };
  }
  // A parte configurada, mas nunca abaixo do mínimo do R2 e grande o bastante para caber em
  // 10 000 partes (arredondada ao MiB).
  let partBytes = clamp(policy.partBytes, R2_LIMITS.minPartBytes, R2_LIMITS.maxPartBytes);
  const needed = ceilDiv(sizeBytes, R2_LIMITS.maxParts);
  if (partBytes < needed) partBytes = ceilDiv(needed, MiB) * MiB;
  const partCount = ceilDiv(sizeBytes, partBytes);
  const lastPartBytes = sizeBytes - (partCount - 1n) * partBytes;
  return { mode: "multipart", sizeBytes, partBytes, partCount: Number(partCount), lastPartBytes };
}

/** Reconstrói o plano de um multipart a partir do que a base guarda (tamanho e parte, fixos no início). */
export function multipartPlanOf(sizeBytes: bigint, partBytes: bigint): Extract<UploadPlan, { mode: "multipart" }> {
  if (sizeBytes <= 0n || partBytes <= 0n) throw new Error("plano multipart inválido");
  const partCount = ceilDiv(sizeBytes, partBytes);
  return { mode: "multipart", sizeBytes, partBytes, partCount: Number(partCount), lastPartBytes: sizeBytes - (partCount - 1n) * partBytes };
}

/** Tamanho esperado da parte `partNumber` (1..partCount) de um plano multipart. */
export function expectedPartBytes(plan: Extract<UploadPlan, { mode: "multipart" }>, partNumber: number): bigint | null {
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > plan.partCount) return null;
  return partNumber === plan.partCount ? plan.lastPartBytes : plan.partBytes;
}

function ceilDiv(a: bigint, b: bigint): bigint {
  return (a + b - 1n) / b;
}

function clamp(value: bigint, min: bigint, max: bigint): bigint {
  return value < min ? min : value > max ? max : value;
}
