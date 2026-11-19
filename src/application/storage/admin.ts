// Painel de armazenamento e política de limites (ST-4.4 e ST-0.4; STORAGE-ARCHITECTURE.md §6).
// Ver exige org:read; alterar exige org:update e fica no AuditLog com o antes e o depois.
// As quotas em si são aplicadas pela base (migração 004), em cada upload; aqui só se lêem e configuram.
import { type Actor, ForbiddenError, requirePermission } from "@/domain/identity/authorization";
import {
  ALLOWED_EXTENSIONS, type AllowedExtension, type QuotaStatus, type StoragePolicyValues, accountAlert, isAllowedExtension, parseGigabytes,
  parseMebibytes, policyDiff, policyProblems, quotaStatus,
} from "@/domain/storage/storage-policy";
import type { CategoryUsageRow, ReconciliationSummary, StorageAdminStore, StorageRequestContext, UsageRow } from "./ports";

export interface StorageAdminDeps {
  readonly store: StorageAdminStore;
}

/** Quantas linhas por cliente e por projecto o painel mostra (as que mais ocupam). */
export const PANEL_TOP = 20;

export interface UsageView extends UsageRow {
  readonly quota: QuotaStatus;
}

export interface StoragePanel {
  readonly policy: StoragePolicyValues;
  readonly policyUpdatedAt: Date;
  readonly organization: UsageView;
  /** A ocupação desta organização já passou o aviso (o total da conta R2 é vigiado pelo monitor.sh). */
  readonly alert: boolean;
  readonly clients: readonly UsageView[];
  readonly projects: readonly UsageView[];
  readonly categories: readonly CategoryUsageRow[];
  readonly lastReconciliation: ReconciliationSummary | null;
  readonly canEdit: boolean;
}

export async function getStoragePanel(deps: StorageAdminDeps, actor: Actor): Promise<StoragePanel> {
  requirePermission(actor, "org:read");
  const [{ values, updatedAt }, usage, categories, lastReconciliation] = await Promise.all([
    deps.store.getPolicy(actor),
    deps.store.usage(actor, PANEL_TOP),
    deps.store.categoryUsage(actor),
    deps.store.lastReconciliation(actor),
  ]);
  const view = (row: UsageRow, quota: bigint | null): UsageView => ({ ...row, quota: quotaStatus(row.usedBytes, row.reservedBytes, quota) });
  const organization = view(usage.organization, values.organizationQuotaBytes);
  let canEdit = true;
  try {
    requirePermission(actor, "org:update");
  } catch {
    canEdit = false;
  }
  return {
    policy: values,
    policyUpdatedAt: updatedAt,
    organization,
    alert: accountAlert(organization.quota.occupiedBytes, values.alertBytes),
    clients: usage.clients.map((r) => view(r, values.clientQuotaBytes)),
    projects: usage.projects.map((r) => view(r, values.projectQuotaBytes)),
    categories,
    lastReconciliation,
    canEdit,
  };
}

/** O formulário do painel: tamanhos em GB (decimais) e MiB, tipos marcados. Vazio = sem limite. */
export interface PolicyForm {
  readonly maxFileGb: string;
  readonly projectQuotaGb: string;
  readonly clientQuotaGb: string;
  readonly organizationQuotaGb: string;
  readonly alertGb: string;
  readonly partSizeMib: string;
  readonly multipartThresholdMib: string;
  readonly allowedExtensions: readonly string[];
}

export type PolicyResult =
  | { readonly ok: true; readonly changed: boolean }
  | { readonly ok: false; readonly code: "forbidden" }
  | { readonly ok: false; readonly code: "invalid_input"; readonly message: string };

export async function updateStoragePolicy(deps: StorageAdminDeps, actor: Actor, form: PolicyForm, request: StorageRequestContext): Promise<PolicyResult> {
  try {
    requirePermission(actor, "org:update");
  } catch (error) {
    if (error instanceof ForbiddenError) return { ok: false, code: "forbidden" };
    throw error;
  }
  const parsed = parseForm(form);
  if (typeof parsed === "string") return { ok: false, code: "invalid_input", message: parsed };
  const problems = Object.values(policyProblems(parsed));
  if (problems.length > 0) return { ok: false, code: "invalid_input", message: problems[0]! };

  const current = await deps.store.getPolicy(actor);
  const diff = policyDiff(current.values, parsed);
  if (Object.keys(diff.after).length === 0) return { ok: true, changed: false };
  await deps.store.updatePolicy(actor, parsed, diff, request);
  return { ok: true, changed: true };
}

function parseForm(form: PolicyForm): StoragePolicyValues | string {
  const required = (value: string, label: string): bigint | string => {
    const v = parseGigabytes(value);
    if (v === "invalid") return `${label}: indique um número de GB (até 3 casas decimais).`;
    if (v === null) return `${label}: indique um valor.`;
    return v;
  };
  const optional = (value: string, label: string): bigint | null | string => {
    const v = parseGigabytes(value);
    return v === "invalid" ? `${label}: indique um número de GB, ou deixe vazio para «sem limite».` : v;
  };
  const mib = (value: string, label: string): bigint | string => {
    const v = parseMebibytes(value);
    return v === "invalid" ? `${label}: indique um número inteiro de MiB.` : v;
  };
  const maxFileBytes = required(form.maxFileGb, "Máximo por ficheiro");
  const projectQuotaBytes = optional(form.projectQuotaGb, "Quota por projecto");
  const clientQuotaBytes = optional(form.clientQuotaGb, "Quota por cliente");
  const organizationQuotaBytes = optional(form.organizationQuotaGb, "Quota da organização");
  const alertBytes = required(form.alertGb, "Aviso de ocupação");
  const partSizeBytes = mib(form.partSizeMib, "Parte do envio");
  const multipartThresholdBytes = mib(form.multipartThresholdMib, "Envio em partes a partir de");
  for (const v of [maxFileBytes, projectQuotaBytes, clientQuotaBytes, organizationQuotaBytes, alertBytes, partSizeBytes, multipartThresholdBytes]) {
    if (typeof v === "string") return v;
  }
  const unknown = form.allowedExtensions.filter((e) => !isAllowedExtension(e));
  if (unknown.length > 0) return "Só pode escolher tipos da lista aprovada.";
  // Pela ordem da lista aprovada, sem repetidos.
  const allowedExtensions: AllowedExtension[] = ALLOWED_EXTENSIONS.filter((e) => form.allowedExtensions.includes(e));
  return {
    maxFileBytes: maxFileBytes as bigint,
    projectQuotaBytes: projectQuotaBytes as bigint | null,
    clientQuotaBytes: clientQuotaBytes as bigint | null,
    organizationQuotaBytes: organizationQuotaBytes as bigint | null,
    alertBytes: alertBytes as bigint,
    allowedExtensions,
    partSizeBytes: partSizeBytes as bigint,
    multipartThresholdBytes: multipartThresholdBytes as bigint,
  };
}
