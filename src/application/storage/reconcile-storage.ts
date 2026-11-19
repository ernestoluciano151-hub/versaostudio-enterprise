// Reconciliação diária base ↔ R2 (ST-4.4, STORAGE-ARCHITECTURE.md §6.3). Tarefa de sistema:
// percorre as organizações, lista os objectos do prefixo de cada uma, compara com os ficheiros e
// com os contadores, e grava o resultado em StorageReconciliation. Reporta; nunca apaga nem corrige.
import { type ReconcileReport, hasDivergence, reconcile } from "@/domain/storage/reconcile";
import type { ObjectLister, ReconcileStore } from "./ports";

export interface ReconcileDeps {
  readonly store: ReconcileStore;
  readonly objects: ObjectLister;
  readonly clock: { now(): Date };
}

export interface OrganizationReconciliation {
  readonly organizationId: string;
  readonly report: ReconcileReport;
  readonly divergent: boolean;
}

export async function reconcileStorage(deps: ReconcileDeps): Promise<OrganizationReconciliation[]> {
  const out: OrganizationReconciliation[] = [];
  for (const organizationId of await deps.store.organizations()) {
    const startedAt = deps.clock.now();
    // Os objectos primeiro, os ficheiros depois: um ficheiro criado entre as duas leituras já está
    // na base quando o seu objecto é procurado, e um concluído entretanto é ignorado pelo domínio.
    const objects = await deps.objects.listObjects(`org/${organizationId}/`);
    const [files, drift] = await Promise.all([deps.store.files(organizationId), deps.store.counterDrift(organizationId)]);
    const report = reconcile(files, objects, drift, startedAt);
    await deps.store.save(organizationId, startedAt, deps.clock.now(), report);
    out.push({ organizationId, report, divergent: hasDivergence(report) });
  }
  return out;
}
