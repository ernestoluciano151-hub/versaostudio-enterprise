// Limites de armazenamento por organização (ADR-016 §2.7, ST-0.4; STORAGE-ARCHITECTURE.md §6).
// As mesmas regras estão nos CHECK da base (migração 004): aqui servem para responder ao
// administrador com a razão, antes de a base recusar.
import { PART_BYTES_RANGE, R2_LIMITS, STORAGE_DEFAULTS } from "./upload-plan";

/** Tipos aceites (ST-0.4). Cada um tem a sua assinatura no código (ARQ §5.4): o painel só reduz. */
export const ALLOWED_EXTENSIONS = [
  "mp4", "mov", "mxf", "wav", "mp3", "m4a", "aac", "jpg", "jpeg", "png", "webp", "tiff", "heic", "pdf", "zip",
] as const;
export type AllowedExtension = (typeof ALLOWED_EXTENSIONS)[number];

export interface StoragePolicyValues {
  readonly maxFileBytes: bigint;
  /** null = sem limite */
  readonly projectQuotaBytes: bigint | null;
  readonly clientQuotaBytes: bigint | null;
  readonly organizationQuotaBytes: bigint | null;
  readonly alertBytes: bigint;
  readonly allowedExtensions: readonly AllowedExtension[];
  readonly partSizeBytes: bigint;
  readonly multipartThresholdBytes: bigint;
}

export const DEFAULT_STORAGE_POLICY: StoragePolicyValues = {
  maxFileBytes: STORAGE_DEFAULTS.maxFileBytes,
  projectQuotaBytes: STORAGE_DEFAULTS.projectQuotaBytes,
  clientQuotaBytes: null,
  organizationQuotaBytes: null,
  alertBytes: STORAGE_DEFAULTS.accountAlertBytes,
  allowedExtensions: ALLOWED_EXTENSIONS,
  partSizeBytes: STORAGE_DEFAULTS.partBytes,
  multipartThresholdBytes: STORAGE_DEFAULTS.multipartThresholdBytes,
};

/** Máximo por ficheiro que o painel aceita: o valor aprovado. Subir exige decisão e código. */
export const MAX_FILE_BYTES_CEILING = STORAGE_DEFAULTS.maxFileBytes;

export function isAllowedExtension(value: string): value is AllowedExtension {
  return (ALLOWED_EXTENSIONS as readonly string[]).includes(value);
}

/** Problemas de uma política, em português, por campo. Vazio = válida. */
export function policyProblems(p: StoragePolicyValues): Partial<Record<keyof StoragePolicyValues, string>> {
  const out: Partial<Record<keyof StoragePolicyValues, string>> = {};
  if (p.maxFileBytes < 1n || p.maxFileBytes > MAX_FILE_BYTES_CEILING) out.maxFileBytes = `O máximo por ficheiro fica entre 1 byte e ${formatBytes(MAX_FILE_BYTES_CEILING)}.`;
  for (const k of ["projectQuotaBytes", "clientQuotaBytes", "organizationQuotaBytes"] as const) {
    const v = p[k];
    if (v !== null && v <= 0n) out[k] = "Uma quota tem de ser maior do que zero, ou ficar sem limite.";
  }
  if (p.alertBytes <= 0n) out.alertBytes = "O aviso tem de ser maior do que zero.";
  if (p.allowedExtensions.length === 0) out.allowedExtensions = "Escolha pelo menos um tipo de ficheiro.";
  else if (p.allowedExtensions.some((e) => !isAllowedExtension(e))) out.allowedExtensions = "Só pode escolher tipos da lista aprovada.";
  if (p.partSizeBytes < PART_BYTES_RANGE.min || p.partSizeBytes > PART_BYTES_RANGE.max) out.partSizeBytes = "A parte do envio fica entre 8 e 64 MiB.";
  if (p.multipartThresholdBytes < PART_BYTES_RANGE.min || p.multipartThresholdBytes > R2_LIMITS.maxSinglePutBytes) {
    out.multipartThresholdBytes = "O envio em partes começa entre 8 MiB e 5 GiB.";
  }
  return out;
}

/** O que mudou entre duas políticas, para a auditoria (valores em texto: o JSON não tem BigInt). */
export function policyDiff(before: StoragePolicyValues, after: StoragePolicyValues): { before: Record<string, unknown>; after: Record<string, unknown> } {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const key of Object.keys(after) as (keyof StoragePolicyValues)[]) {
    const x = serialise(before[key]);
    const y = serialise(after[key]);
    if (JSON.stringify(x) !== JSON.stringify(y)) {
      b[key] = x;
      a[key] = y;
    }
  }
  return { before: b, after: a };
}

function serialise(v: StoragePolicyValues[keyof StoragePolicyValues]): unknown {
  if (typeof v === "bigint") return v.toString();
  if (Array.isArray(v)) return [...v];
  return v;
}

// --------------------------------------------------------------------------------------------
// Tamanhos: o painel fala em GB decimais (1 GB = 10^9 bytes), como a decisão da ST-0.4 e o R2.
// --------------------------------------------------------------------------------------------
const GB = 1_000_000_000n;

/** «20», «0,5» ou «2.25» GB → bytes. Até 3 casas decimais. null = vazio («sem limite»). */
export function parseGigabytes(input: string): bigint | null | "invalid" {
  const text = input.trim().replace(",", ".");
  if (text === "") return null;
  const m = /^(\d{1,6})(?:\.(\d{1,3}))?$/.exec(text);
  if (!m) return "invalid";
  const whole = BigInt(m[1]!);
  const fraction = BigInt((m[2] ?? "").padEnd(3, "0"));
  return whole * GB + fraction * 1_000_000n;
}

/** Bytes → texto do campo em GB («20», «0,5»), o inverso de parseGigabytes. null → vazio. */
export function gigabytesInput(bytes: bigint | null): string {
  if (bytes === null) return "";
  const whole = bytes / GB;
  const fraction = ((bytes % GB) / 1_000_000n).toString().padStart(3, "0").replace(/0+$/, "");
  return fraction === "" ? whole.toString() : `${whole},${fraction}`;
}

const MiB = 1024n * 1024n;

/** «8» MiB → bytes. Inteiro. */
export function parseMebibytes(input: string): bigint | "invalid" {
  const text = input.trim();
  if (!/^\d{1,5}$/.test(text)) return "invalid";
  return BigInt(text) * MiB;
}

/** Bytes → texto do campo em MiB, o inverso de parseMebibytes. */
export function mebibytesInput(bytes: bigint): string {
  return (bytes / MiB).toString();
}

/** Bytes legíveis em português de Angola: «1,5 GB», «820 MB», «12 KB», «0 B». */
export function formatBytes(bytes: bigint): string {
  const units: [bigint, string][] = [[1_000_000_000_000n, "TB"], [GB, "GB"], [1_000_000n, "MB"], [1_000n, "KB"]];
  for (const [size, unit] of units) {
    if (bytes >= size) {
      const tenths = (bytes * 10n + size / 2n) / size; // arredondado à décima
      const whole = tenths / 10n;
      const decimal = tenths % 10n;
      return `${whole.toLocaleString("pt-AO")}${decimal === 0n ? "" : `,${decimal}`} ${unit}`;
    }
  }
  return `${bytes} B`;
}

// --------------------------------------------------------------------------------------------
// Estado de uma quota e do aviso da conta
// --------------------------------------------------------------------------------------------
export type QuotaLevel = "ok" | "attention" | "full";

export interface QuotaStatus {
  readonly occupiedBytes: bigint;
  readonly quotaBytes: bigint | null;
  /** Percentagem inteira da quota (0–100+), ou null sem limite. */
  readonly percent: number | null;
  readonly level: QuotaLevel;
}

/** A quota conta o usado e o reservado. Atenção a partir de 80 %; cheia a partir de 100 %. */
export function quotaStatus(usedBytes: bigint, reservedBytes: bigint, quotaBytes: bigint | null): QuotaStatus {
  const occupiedBytes = usedBytes + reservedBytes;
  if (quotaBytes === null) return { occupiedBytes, quotaBytes, percent: null, level: "ok" };
  const percent = Number((occupiedBytes * 100n) / quotaBytes);
  return { occupiedBytes, quotaBytes, percent, level: occupiedBytes >= quotaBytes ? "full" : percent >= 80 ? "attention" : "ok" };
}

/** Aviso da conta R2 (§6.3): avisa, não bloqueia. */
export function accountAlert(totalBytes: bigint, alertBytes: bigint): boolean {
  return totalBytes >= alertBytes;
}
