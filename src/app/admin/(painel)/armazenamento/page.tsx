import type { Metadata } from "next";
import { type UsageView, getStoragePanel } from "@/application/storage/admin";
import { scopeOf } from "@/domain/identity/authorization";
import { hasDivergence } from "@/domain/storage/reconcile";
import { ALLOWED_EXTENSIONS, formatBytes, gigabytesInput, mebibytesInput } from "@/domain/storage/storage-policy";
import { storageAdmin } from "@/infra/storage/container";
import { ActionForm, KeptField } from "../../_components/action-form";
import { Submit } from "../../_components/submit";
import { Alert, Section, formatDate } from "../../_components/ui";
import { requireStaff } from "../../_lib/guard";
import { updateStoragePolicyAction } from "./actions";

export const metadata: Metadata = { title: "Armazenamento" };

// Painel de armazenamento (ST-4.4). Ocupação = usado + reservado (uploads em curso). As quotas são
// aplicadas pela base em cada upload; o aviso da conta só avisa.

const LEVEL_TONE = { ok: "bg-gold", attention: "bg-gold-light", full: "bg-danger" } as const;

function Meter({ view }: { view: UsageView }) {
  const { quota } = view;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <span className="text-cream">{formatBytes(quota.occupiedBytes)}{quota.quotaBytes !== null ? ` de ${formatBytes(quota.quotaBytes)}` : " · sem limite"}</span>
        <span className="text-on-surface-variant">
          {view.fileCount} {view.fileCount === 1 ? "ficheiro" : "ficheiros"}{view.reservedBytes > 0n ? ` · ${formatBytes(view.reservedBytes)} em envio` : ""}
          {quota.percent !== null ? ` · ${quota.percent} %` : ""}
        </span>
      </div>
      {quota.percent !== null ? (
        <div className="h-2 overflow-hidden rounded-full bg-espresso-low" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(quota.percent, 100)} aria-label="Ocupação da quota">
          <div className={`h-full ${LEVEL_TONE[quota.level]}`} style={{ width: `${Math.min(quota.percent, 100)}%` }} />
        </div>
      ) : null}
    </div>
  );
}

function UsageList({ rows, empty, unnamed }: { rows: readonly UsageView[]; empty: string; unnamed: string }) {
  if (rows.length === 0) return <p className="text-sm text-on-surface-variant">{empty}</p>;
  return (
    <ul className="flex flex-col gap-4">
      {rows.map((r) => (
        <li key={r.scopeId} className="flex flex-col gap-2">
          <span className="text-sm font-semibold text-cream">{r.name ?? unnamed}</span>
          <Meter view={r} />
        </li>
      ))}
    </ul>
  );
}

export default async function StoragePage() {
  const { actor } = await requireStaff();
  if (!scopeOf(actor, "org:read")) return <Alert kind="error">Não tem permissão para ver o armazenamento.</Alert>;
  const panel = await getStoragePanel(storageAdmin(), actor);
  const { policy, lastReconciliation: rec } = panel;

  return (
    <>
      <h1 className="font-display text-3xl font-bold text-cream">Armazenamento</h1>

      <Section title="Organização" description={`Aviso a partir de ${formatBytes(policy.alertBytes)}. O aviso não bloqueia envios.`}>
        {panel.alert ? <Alert kind="error">A ocupação passou o aviso de {formatBytes(policy.alertBytes)}. Reveja o que pode ir para retenção ou ser eliminado.</Alert> : null}
        <Meter view={panel.organization} />
      </Section>

      <Section title="Projectos" description={`Os que mais ocupam. Quota por projecto: ${policy.projectQuotaBytes === null ? "sem limite" : formatBytes(policy.projectQuotaBytes)}.`}>
        <UsageList rows={panel.projects} empty="Nenhum projecto com ficheiros." unnamed="Projecto removido" />
      </Section>

      <Section title="Clientes" description={`Os que mais ocupam. Quota por cliente: ${policy.clientQuotaBytes === null ? "sem limite" : formatBytes(policy.clientQuotaBytes)}.`}>
        <UsageList rows={panel.clients} empty="Nenhum cliente com ficheiros." unnamed="Cliente removido" />
      </Section>

      <Section title="Por categoria" description="Ficheiros concluídos e ainda no armazenamento.">
        {panel.categories.length === 0 ? <p className="text-sm text-on-surface-variant">Ainda não há ficheiros concluídos.</p> : (
          <ul className="flex flex-col divide-y divide-gold/10">
            {panel.categories.map((c) => (
              <li key={c.categoryId ?? "none"} className="flex items-baseline justify-between gap-3 py-2 text-sm">
                <span className="text-cream">{c.name ?? "Sem categoria"}</span>
                <span className="text-on-surface-variant">{formatBytes(c.bytes)} · {c.fileCount}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Reconciliação com o R2" description="Corre todos os dias às 04:30 (Luanda). Só reporta; nada é apagado nem corrigido sozinho.">
        {rec === null ? <Alert kind="info">Ainda não correu nenhuma reconciliação.</Alert> : (
          <div className="flex flex-col gap-2 text-sm">
            <p className="text-cream">Última: {formatDate(rec.finishedAt)} · {rec.objectCount} objectos · {formatBytes(rec.objectBytes)}</p>
            {hasDivergence(rec) ? (
              <Alert kind="error">
                Divergências: {rec.orphanObjects} objectos sem ficheiro, {rec.missingObjects} ficheiros sem objecto, {rec.sizeMismatches} tamanhos diferentes,
                {" "}{rec.staleUploads} envios abandonados, {rec.counterDrift} contadores desacertados. O detalhe está na base (StorageReconciliation).
              </Alert>
            ) : <Alert kind="success">Sem divergências.</Alert>}
          </div>
        )}
      </Section>

      <Section title="Limites" description={`Valores em GB (1 GB = 1000 MB). Vazio = sem limite. Última alteração: ${formatDate(panel.policyUpdatedAt)}.`}>
        {panel.canEdit ? (
          <ActionForm action={updateStoragePolicyAction}>
            <div className="grid gap-4 sm:grid-cols-2">
              <KeptField label="Máximo por ficheiro (GB)" name="maxFileGb" fallback={gigabytesInput(policy.maxFileBytes)} required maxLength={12} hint="Até 5 GB." />
              <KeptField label="Aviso de ocupação (GB)" name="alertGb" fallback={gigabytesInput(policy.alertBytes)} required maxLength={12} />
              <KeptField label="Quota por projecto (GB)" name="projectQuotaGb" fallback={gigabytesInput(policy.projectQuotaBytes)} maxLength={12} />
              <KeptField label="Quota por cliente (GB)" name="clientQuotaGb" fallback={gigabytesInput(policy.clientQuotaBytes)} maxLength={12} />
              <KeptField label="Quota da organização (GB)" name="organizationQuotaGb" fallback={gigabytesInput(policy.organizationQuotaBytes)} maxLength={12} />
              <KeptField label="Parte do envio (MiB)" name="partSizeMib" fallback={mebibytesInput(policy.partSizeBytes)} required inputMode="numeric" maxLength={5} hint="Entre 8 e 64." />
              <KeptField label="Envio em partes a partir de (MiB)" name="multipartThresholdMib" fallback={mebibytesInput(policy.multipartThresholdBytes)} required inputMode="numeric" maxLength={5} />
            </div>
            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-semibold text-cream">Tipos aceites</legend>
              <div className="flex flex-wrap gap-2">
                {ALLOWED_EXTENSIONS.map((ext) => (
                  <label key={ext} className="flex min-h-11 items-center gap-2 rounded-xl border border-gold/20 px-3 text-sm text-cream">
                    <input type="checkbox" name="ext" value={ext} defaultChecked={policy.allowedExtensions.includes(ext)} className="size-4 accent-gold" />
                    .{ext}
                  </label>
                ))}
              </div>
              <span className="text-xs text-on-surface-variant">Só da lista aprovada. Novos tipos exigem uma decisão nova.</span>
            </fieldset>
            <p className="text-xs text-on-surface-variant">Uma quota mais baixa não apaga nada: só recusa os envios seguintes enquanto a ocupação estiver acima.</p>
            <Submit>Guardar limites</Submit>
          </ActionForm>
        ) : (
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div><dt className="text-on-surface-variant">Máximo por ficheiro</dt><dd className="text-cream">{formatBytes(policy.maxFileBytes)}</dd></div>
            <div><dt className="text-on-surface-variant">Tipos aceites</dt><dd className="text-cream">{policy.allowedExtensions.map((e) => `.${e}`).join(" ")}</dd></div>
          </dl>
        )}
      </Section>
    </>
  );
}
