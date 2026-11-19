// Reconciliação base ↔ R2 de uma organização (ST-4.4, STORAGE-ARCHITECTURE.md §6.3). Compara os
// ficheiros registados com os objectos do prefixo org/{id}/ e diz o que não bate. Só reporta: nada
// é apagado nem corrigido sozinho.

export type ReconcileFileStatus = "PENDING" | "UPLOADING" | "COMPLETED" | "ABORTED" | "FAILED";

export interface ReconcileFile {
  readonly id: string;
  readonly storageKey: string;
  readonly status: ReconcileFileStatus;
  readonly sizeBytes: bigint;
  readonly uploadedAt: Date;
  readonly completedAt: Date | null;
  /** O objecto já foi eliminado do R2 (retenção ou eliminação definitiva). */
  readonly purged: boolean;
}

export interface ReconcileObject {
  readonly key: string;
  readonly sizeBytes: bigint;
}

export interface ReconcileExample {
  readonly fileId?: string;
  readonly key: string;
  readonly expectedBytes?: string;
  readonly actualBytes?: string;
}

export interface ReconcileReport {
  readonly objectCount: number;
  readonly objectBytes: bigint;
  /** Objectos sem ficheiro que os explique (sem registo, ou registo cancelado, falhado ou eliminado). */
  readonly orphanObjects: number;
  /** Ficheiros concluídos, ainda no R2 segundo a base, sem objecto. */
  readonly missingObjects: number;
  readonly sizeMismatches: number;
  /** Uploads por concluir há mais de 24 h (ADR-016 §2.9). */
  readonly staleUploads: number;
  readonly counterDrift: number;
  /** Até MAX_EXAMPLES por tipo: ids e chaves opacas, nunca nomes de ficheiro nem URLs. */
  readonly examples: {
    readonly orphanObjects: readonly ReconcileExample[];
    readonly missingObjects: readonly ReconcileExample[];
    readonly sizeMismatches: readonly ReconcileExample[];
    readonly staleUploads: readonly ReconcileExample[];
  };
}

export const MAX_EXAMPLES = 20;
export const STALE_UPLOAD_MS = 24 * 60 * 60 * 1000;

/**
 * `listedAt`: quando os objectos foram listados. Os ficheiros lêem-se depois; um que tenha sido
 * concluído entre as duas leituras não está na listagem e não conta como «em falta».
 */
export function reconcile(files: readonly ReconcileFile[], objects: readonly ReconcileObject[], counterDrift: number, listedAt: Date): ReconcileReport {
  const byKey = new Map(files.map((f) => [f.storageKey, f]));
  const present = new Map(objects.map((o) => [o.key, o]));
  const orphan: ReconcileExample[] = [];
  const missing: ReconcileExample[] = [];
  const mismatch: ReconcileExample[] = [];
  const stale: ReconcileExample[] = [];
  let objectBytes = 0n;

  for (const o of objects) {
    objectBytes += o.sizeBytes;
    const f = byKey.get(o.key);
    if (!f || f.purged || f.status === "ABORTED" || f.status === "FAILED") {
      orphan.push({ ...(f ? { fileId: f.id } : {}), key: o.key, actualBytes: o.sizeBytes.toString() });
    }
  }
  for (const f of files) {
    if (f.purged) continue;
    const o = present.get(f.storageKey);
    if (f.status === "COMPLETED") {
      if (!o && f.completedAt !== null && f.completedAt >= listedAt) continue;
      if (!o) missing.push({ fileId: f.id, key: f.storageKey, expectedBytes: f.sizeBytes.toString() });
      else if (o.sizeBytes !== f.sizeBytes) mismatch.push({ fileId: f.id, key: f.storageKey, expectedBytes: f.sizeBytes.toString(), actualBytes: o.sizeBytes.toString() });
    } else if ((f.status === "PENDING" || f.status === "UPLOADING") && listedAt.getTime() - f.uploadedAt.getTime() > STALE_UPLOAD_MS) {
      stale.push({ fileId: f.id, key: f.storageKey });
    }
  }

  const cut = (list: ReconcileExample[]) => list.slice(0, MAX_EXAMPLES);
  return {
    objectCount: objects.length,
    objectBytes,
    orphanObjects: orphan.length,
    missingObjects: missing.length,
    sizeMismatches: mismatch.length,
    staleUploads: stale.length,
    counterDrift,
    examples: { orphanObjects: cut(orphan), missingObjects: cut(missing), sizeMismatches: cut(mismatch), staleUploads: cut(stale) },
  };
}

/** Há alguma divergência que mereça aviso? */
export function hasDivergence(r: Pick<ReconcileReport, "orphanObjects" | "missingObjects" | "sizeMismatches" | "staleUploads" | "counterDrift">): boolean {
  return r.orphanObjects + r.missingObjects + r.sizeMismatches + r.staleUploads + r.counterDrift > 0;
}
