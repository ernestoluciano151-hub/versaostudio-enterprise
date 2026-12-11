// Blocos da Área do Cliente (ADR-042 Fase 5, ecrã «Área do Cliente: Painel» do Stitch), partilhados pelo Início e
// pelas páginas. Componentes de servidor. No telemóvel as tabelas viram cartões: cada linha é um bloco com os
// rótulos visíveis; a partir de 768 px, colunas.
import Link from "next/link";
import type { ReactNode } from "react";
import type { PortalMonthlyReport } from "@/application/portal/read-portal";
import type { PortalDeliverable, PortalInvoice, PortalPayment, PortalProject, PortalProposal, PortalRequest, PortalThread } from "@/application/portal/dto";
import { groupReference } from "@/domain/billing/payment-request";
import { clientConversationHref } from "@/domain/conversations/links";
import { daysUntil, formatDateTime, formatFileSize, formatKz, formatShortDate } from "@/domain/portal/format";
import { PORTAL_PHASES, phaseIndex } from "@/domain/portal/project-phase";
import { PLATFORM_LABELS } from "@/domain/portal/social-report";
import { PortalIcon } from "../../_components/PortalIcon";
import { PortalCard, ProgressBar, StatusPill, type Tone } from "../../_components/primitives";

/** Montante em texto: Kz com ponto; outra moeda com o código ISO. */
export function money(amountMinor: bigint, currency: string): string {
  if (currency === "AOA") return formatKz(amountMinor);
  const units = (amountMinor / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const cents = (amountMinor % 100n).toString().padStart(2, "0");
  return `${currency} ${units},${cents}`;
}

/** As 6 fases, com a actual em destaque. Lista ordenada: o leitor de ecrã diz «passo 3 de 6». */
export function PhasePipeline({ phase }: { phase: PortalProject["phase"] }) {
  const current = phaseIndex(phase);
  return (
    <div className="flex flex-col gap-1.5">
      <ol className="grid grid-cols-6 gap-1" aria-label="Fases do projecto">
        {PORTAL_PHASES.map((p, i) => {
          const state = i < current ? "done" : i === current ? "current" : "next";
          return (
            <li key={p.key} className="flex min-w-0 flex-col items-center gap-1.5" aria-current={state === "current" ? "step" : undefined}>
              <span
                aria-hidden="true"
                className={`h-1.5 w-full rounded-full ${state === "done" ? "bg-primary/70" : state === "current" ? "bg-primary" : "bg-surface-highest"}`}
              />
              {/* No telemóvel os seis nomes não cabem: ficam para o leitor de ecrã e a linha de baixo diz a fase. A largura total
                  só a partir de sm: com w-full no telemóvel, o sr-only (absoluto) media o ecrã inteiro e alargava a página. */}
              <span className={`sr-only truncate sm:w-full text-center text-[11px] leading-tight sm:not-sr-only ${state === "current" ? "font-semibold text-primary" : state === "done" ? "text-on-surface-variant" : "text-outline"}`}>
                {p.label}
                <span className="sr-only">{state === "done" ? " (concluída)" : state === "current" ? " (fase actual)" : ""}</span>
              </span>
            </li>
          );
        })}
      </ol>
      <p aria-hidden="true" className="text-body-sm text-on-surface-variant sm:hidden">
        Fase actual: <span className="font-semibold text-primary">{PORTAL_PHASES[current]?.label}</span> ({current + 1} de {PORTAL_PHASES.length})
      </p>
    </div>
  );
}

export function ProjectCard({ project, manager, now }: { project: PortalProject; manager: string | null; now: Date }) {
  const deadline = project.nextMilestone?.dueAt ?? project.targetDate;
  const days = deadline ? daysUntil(deadline, now) : null;
  return (
    <PortalCard className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="label-caps text-outline">{project.code} · {project.typeLabel}</p>
          <h3 className="font-display text-headline-sm font-semibold text-on-surface">
            <Link href={`/cliente/projectos/${project.id}`} className="hover:text-primary">{project.name}</Link>
          </h3>
        </div>
        <StatusPill tone={project.active ? "accent" : "success"}>{project.phaseLabel}</StatusPill>
      </div>
      <dl className="grid grid-cols-2 gap-3 text-body-sm">
        <div className="flex flex-col gap-0.5">
          <dt className="text-on-surface-variant">{project.nextMilestone ? "Próxima etapa" : "Prazo"}</dt>
          <dd className="text-on-surface">
            {deadline ? formatShortDate(deadline) : "A definir"}
            {days !== null && project.active ? <span className="text-on-surface-variant"> · {days > 0 ? `faltam ${days} dias` : days === 0 ? "hoje" : `há ${-days} dias`}</span> : null}
          </dd>
          {project.nextMilestone ? <dd className="truncate text-on-surface-variant">{project.nextMilestone.title}</dd> : null}
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-on-surface-variant">Gestor</dt>
          <dd className="truncate text-on-surface">{manager ?? "Equipa Versão Digital"}</dd>
        </div>
      </dl>
      <ProgressBar value={project.progress} label={`Progresso de ${project.name}`} />
      <PhasePipeline phase={project.phase} />
      <Link href={`/cliente/projectos/${project.id}`} className="flex min-h-11 items-center gap-1.5 self-start text-label-ui text-primary hover:text-gold-light">
        Ver detalhes do projecto <PortalIcon name="arrowRight" className="size-4" />
      </Link>
    </PortalCard>
  );
}

const PROPOSAL_TONES: Readonly<Record<PortalProposal["state"], Tone>> = { pendente: "warning", alteracoes: "neutral", aceite: "success", recusada: "danger", expirada: "neutral" };

export function ProposalSummary({ proposal, children }: { proposal: PortalProposal; children?: ReactNode }) {
  return (
    <PortalCard className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="label-caps text-outline">Proposta {proposal.number}{proposal.version > 1 ? ` · versão ${proposal.version}` : ""}</p>
          <h3 className="font-display text-headline-sm font-semibold text-on-surface">{proposal.title}</h3>
        </div>
        <StatusPill tone={PROPOSAL_TONES[proposal.state]}>{proposal.stateLabel}</StatusPill>
      </div>
      <dl className="grid grid-cols-2 gap-3 text-body-sm sm:grid-cols-3">
        <div className="flex flex-col gap-0.5">
          <dt className="text-on-surface-variant">Valor total (com IVA)</dt>
          <dd className="font-display text-headline-sm font-semibold text-primary tabular-nums">{money(proposal.totalMinor, proposal.currency)}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-on-surface-variant">IVA</dt>
          <dd className="text-on-surface tabular-nums">{money(proposal.taxMinor, proposal.currency)}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-on-surface-variant">Válida até</dt>
          <dd className="text-on-surface">{formatShortDate(proposal.validUntil)}</dd>
        </div>
      </dl>
      {proposal.responseComment ? (
        <p className="rounded-lg bg-surface-container/60 px-3 py-2 text-body-sm text-on-surface">
          <span className="font-semibold">O seu comentário{proposal.respondedAt ? ` (${formatShortDate(proposal.respondedAt)})` : ""}:</span> {proposal.responseComment}
        </p>
      ) : null}
      {proposal.hasPdf ? (
        <a href={`/cliente/documentos/proposta/${proposal.id}`} className="flex min-h-11 items-center gap-2 self-start text-label-ui text-primary hover:text-gold-light">
          <PortalIcon name="download" className="size-4" /> Ver proposta completa (PDF)
        </a>
      ) : (
        <p className="text-body-sm text-on-surface-variant">O PDF desta proposta ainda está a ser preparado.</p>
      )}
      {children}
    </PortalCard>
  );
}

/** Ficheiros entregues, com download temporário só para a empresa dona. */
export function DeliverableList({ deliverables, limit }: { deliverables: readonly PortalDeliverable[]; limit?: number }) {
  const rows = deliverables.flatMap((d) => d.files.map((f) => ({ ...f, deliverable: d })));
  const shown = limit ? rows.slice(0, limit) : rows;
  return (
    <div className="flex flex-col">
      <div className="hidden grid-cols-[minmax(0,2fr)_minmax(0,1fr)_7rem_6rem_9rem] gap-3 border-b border-outline-variant/60 px-3 pb-2 md:grid">
        {["Ficheiro", "Tipo", "Data", "Tamanho", ""].map((h, i) => <span key={i} className="label-caps text-outline">{h}</span>)}
      </div>
      <ul className="flex flex-col gap-2 md:gap-0">
        {shown.map((f) => (
          <li key={f.id} className="grid gap-2 rounded-lg border border-outline-variant/60 p-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_7rem_6rem_9rem] md:items-center md:gap-3 md:rounded-none md:border-0 md:border-b">
            <div className="flex min-w-0 flex-col">
              <span className="break-words text-label-ui text-on-surface">{f.name}</span>
              <span className="truncate text-body-sm text-on-surface-variant">{f.deliverable.projectName} · {f.deliverable.title}</span>
            </div>
            <span className="text-body-sm text-on-surface-variant"><span className="md:hidden">Tipo: </span>{f.kindLabel}</span>
            <span className="text-body-sm text-on-surface-variant"><span className="md:hidden">Data: </span>{formatShortDate(f.date)}</span>
            <span className="text-body-sm text-on-surface-variant tabular-nums"><span className="md:hidden">Tamanho: </span>{formatFileSize(f.sizeBytes)}</span>
            {f.deliverable.awaitingPayment ? (
              // Protegido e por pagar (ADR-046 D10): o download daria 402. Leva ao que falta pagar.
              <Link href="/cliente/facturas" data-testid="download-por-pagar" className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-warning/60 px-3 text-label-ui text-on-surface hover:border-warning">
                <PortalIcon name="lock" className="size-4 text-warning" /> Depois de pago<span className="sr-only">: {f.name} descarrega-se quando o pagamento for confirmado. Ver o que falta pagar</span>
              </Link>
            ) : (
              <a href={`/cliente/ficheiros/${f.id}`} className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-primary px-3 text-label-ui text-primary hover:bg-primary hover:text-on-primary">
                <PortalIcon name="download" className="size-4" /> Descarregar<span className="sr-only"> {f.name}</span>
              </a>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-body-sm text-on-surface-variant">Cada download abre um link temporário, válido por poucos minutos e só para a sua empresa.</p>
    </div>
  );
}

const INVOICE_TONES: Readonly<Record<PortalInvoice["state"], Tone>> = { paga: "success", por_pagar: "warning", vencida: "danger" };

export function InvoiceList({ invoices, limit }: { invoices: readonly PortalInvoice[]; limit?: number }) {
  const shown = limit ? invoices.slice(0, limit) : invoices;
  return (
    <div className="flex flex-col">
      <div className="hidden grid-cols-[minmax(0,1.6fr)_minmax(0,1.4fr)_minmax(0,1fr)_7rem_7rem_6rem] gap-3 border-b border-outline-variant/60 px-3 pb-2 md:grid">
        {["Factura", "Referência Multicaixa", "Valor", "Data", "Estado", ""].map((h, i) => <span key={i} className="label-caps text-outline">{h}</span>)}
      </div>
      <ul className="flex flex-col gap-2 md:gap-0">
        {shown.map((inv) => (
          <li key={inv.id} className="grid gap-2 rounded-lg border border-outline-variant/60 p-3 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1.4fr)_minmax(0,1fr)_7rem_7rem_6rem] md:items-center md:gap-3 md:rounded-none md:border-0 md:border-b">
            <div className="flex min-w-0 flex-col">
              <span className="text-label-ui text-on-surface">{inv.number}</span>
              <span className="truncate text-body-sm text-on-surface-variant">{inv.typeLabel}{inv.projectName ? ` · ${inv.projectName}` : ""}</span>
            </div>
            <div className="text-body-sm text-on-surface">
              <span className="md:hidden text-on-surface-variant">Referência: </span>
              {inv.paymentReference ? (
                <span className="tabular-nums">
                  {inv.paymentReference.entity ? <>Entidade {inv.paymentReference.entity} · </> : null}Ref. {inv.paymentReference.reference}
                  <span className="block text-on-surface-variant">válida até {formatShortDate(inv.paymentReference.expiresAt)}</span>
                </span>
              ) : <span className="text-on-surface-variant">{inv.state === "paga" ? "—" : "Peça a referência ao seu gestor"}</span>}
            </div>
            <div className="flex flex-col">
              <span className="font-semibold text-on-surface tabular-nums">{money(inv.totalMinor, inv.currency)}</span>
              {inv.state !== "paga" && inv.dueMinor !== inv.totalMinor ? <span className="text-body-sm text-on-surface-variant tabular-nums">em falta {money(inv.dueMinor, inv.currency)}</span> : null}
            </div>
            <span className="text-body-sm text-on-surface-variant">
              <span className="md:hidden">{inv.state === "paga" ? "Paga a: " : "Vence a: "}</span>
              {inv.state === "paga" ? formatShortDate(inv.paidAt ?? inv.issuedAt) : inv.dueAt ? formatShortDate(inv.dueAt) : formatShortDate(inv.issuedAt)}
            </span>
            <span><StatusPill tone={INVOICE_TONES[inv.state]}>{inv.stateLabel}</StatusPill></span>
            {inv.hasPdf ? (
              <a href={`/cliente/documentos/factura/${inv.id}`} className="flex min-h-11 items-center gap-1.5 text-label-ui text-primary hover:text-gold-light">
                <PortalIcon name="download" className="size-4" /> PDF<span className="sr-only"> da factura {inv.number}</span>
              </a>
            ) : <span className="text-body-sm text-on-surface-variant">PDF em preparação</span>}
          </li>
        ))}
      </ul>
      <p className="mt-3 flex items-start gap-2 text-body-sm text-on-surface-variant">
        <PortalIcon name="wallet" className="mt-0.5 size-4 shrink-0 text-primary" />
        Pague no Multicaixa Express ou num ATM com a entidade e a referência de cada factura. Nesta área não se fazem pagamentos.
      </p>
    </div>
  );
}

/** Os dados para pagar de um pedido por pagar, ou o que fazer quando não há referência válida. */
function PaymentData({ payment }: { payment: PortalPayment }) {
  if (payment.state === "pago") return <p className="text-body-sm text-on-surface-variant">Pago a {formatShortDate(payment.paidAt ?? payment.createdAt)}.</p>;
  if (payment.reference) {
    return (
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-body-sm sm:grid-cols-3">
        <div><dt className="text-on-surface-variant">Entidade</dt><dd className="font-mono text-on-surface tabular-nums">{payment.reference.entity}</dd></div>
        <div><dt className="text-on-surface-variant">Referência</dt><dd className="font-mono text-on-surface tabular-nums">{groupReference(payment.reference.reference)}</dd></div>
        <div className="col-span-2 sm:col-span-1"><dt className="text-on-surface-variant">Válida até</dt><dd className="text-on-surface tabular-nums">{formatDateTime(payment.reference.expiresAt)}</dd></div>
      </dl>
    );
  }
  return (
    <p className="text-body-sm text-on-surface-variant">
      {payment.referenceState === "expired" ? "A referência expirou. Peça uma nova ao seu gestor: o valor continua o mesmo." : "A referência está a ser preparada. Volte daqui a pouco ou fale com o seu gestor."}
    </p>
  );
}

/** Pedidos de pagamento da empresa (ADR-046, requisito 8): o estado em texto, o montante e os dados para pagar. */
export function PaymentRequestList({ payments }: { payments: readonly PortalPayment[] }) {
  return (
    <ul className="flex flex-col gap-2">
      {payments.map((p) => (
        <li key={p.id} className="flex flex-col gap-2 rounded-lg border border-outline-variant/60 p-3" data-testid="pedido-pagamento">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex min-w-0 flex-col">
              <span className="break-words text-label-ui text-on-surface">{p.description}</span>
              <span className="text-body-sm text-on-surface-variant">{p.projectName ?? "Sem projecto"} · pedido a {formatShortDate(p.createdAt)}</span>
            </div>
            <div className="flex flex-col items-end gap-1">
              <span className="font-semibold text-on-surface tabular-nums">{money(p.amountMinor, p.currency)}</span>
              <StatusPill tone={p.state === "pago" ? "success" : "warning"}>{p.stateLabel}</StatusPill>
            </div>
          </div>
          <PaymentData payment={p} />
        </li>
      ))}
    </ul>
  );
}

/**
 * No entregável e no projecto (ADR-046, requisito 8): quanto falta pagar no projecto e os dados para pagar, sem o
 * cliente precisar do link. Só pedidos por pagar; sem nenhum, não mostra nada.
 */
export function ProjectDueNotice({ payments }: { payments: readonly PortalPayment[] }) {
  const open = payments.filter((p) => p.state === "por_pagar");
  if (open.length === 0) return null;
  const totals = new Map<string, bigint>();
  for (const p of open) totals.set(p.currency, (totals.get(p.currency) ?? 0n) + p.amountMinor);
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-warning/40 bg-warning-container/40 p-4" role="note" data-testid="por-pagar-projecto">
      <p className="flex items-start gap-2 text-body-sm text-on-surface">
        <PortalIcon name="wallet" className="mt-0.5 size-4 shrink-0 text-warning" />
        <span>
          Por pagar neste projecto: <strong className="tabular-nums">{[...totals].map(([c, v]) => money(v, c)).join(" · ")}</strong>.
          Os ficheiros protegidos descarregam-se depois de o pagamento ser confirmado, sem precisar de pedir à equipa.
        </span>
      </p>
      <PaymentRequestList payments={open} />
      <p className="text-body-sm text-on-surface-variant">Pague no Multicaixa Express, num ATM ou no banco, em «Pagamentos por referência». A confirmação pode levar alguns minutos.</p>
    </div>
  );
}

export function RequestList({ requests }: { requests: readonly PortalRequest[] }) {
  return (
    <ul className="flex flex-col gap-2">
      {requests.map((r) => (
        <li key={r.id} className="flex flex-col gap-1.5 rounded-lg border border-outline-variant/60 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-label-ui text-on-surface">{r.serviceName}</span>
            <StatusPill tone={r.status === "ACCEPTED" ? "success" : r.status === "DECLINED" ? "neutral" : "warning"}>{r.statusLabel}</StatusPill>
          </div>
          <p className="line-clamp-3 whitespace-pre-line text-body-sm text-on-surface-variant">{r.description}</p>
          <p className="text-body-sm text-outline">
            Enviado a {formatShortDate(r.createdAt)}{r.desiredBy ? ` · prazo desejado ${formatShortDate(r.desiredBy)}` : ""}{r.projectName ? ` · ${r.projectName}` : ""}
          </p>
        </li>
      ))}
    </ul>
  );
}

export function ThreadList({ threads }: { threads: readonly PortalThread[] }) {
  return (
    <ul className="flex flex-col gap-2">
      {threads.map((t) => (
        <li key={t.projectId ?? "atendimento"}>
          <Link href={clientConversationHref(t.projectId)} className="flex min-h-14 items-center justify-between gap-3 rounded-lg border border-outline-variant/60 px-3 py-2 hover:border-primary">
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-label-ui text-on-surface">{t.projectName ?? "Atendimento"}</span>
              <span className="text-body-sm text-on-surface-variant">Última mensagem a {formatDateTime(t.lastMessageAt)}</span>
            </span>
            {t.unread > 0 ? <StatusPill tone="accent">{t.unread} {t.unread === 1 ? "nova" : "novas"}</StatusPill> : <PortalIcon name="arrowRight" className="size-4 text-outline" />}
          </Link>
        </li>
      ))}
    </ul>
  );
}

const number = (n: number) => n.toLocaleString("pt-AO").replace(/\s/g, ".");
const rate = (perMille: number | null) => (perMille === null ? "—" : `${(perMille / 10).toFixed(1).replace(".", ",")} %`);

/** Resumo do relatório do mês: alcance, interacções e por plataforma. */
export function ReportSummary({ report }: { report: PortalMonthlyReport }) {
  const s = report.summary;
  const top = Math.max(1, ...s.byPlatform.map((p) => p.reach));
  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[["Alcance", number(s.reach)], ["Interacções", number(s.engagements)], ["Taxa de interacção", rate(s.engagementRatePerMille)], ["Publicações", number(s.posts)]].map(([label, value]) => (
          <div key={label} className="flex flex-col gap-1 rounded-lg bg-surface-container/60 p-3">
            <dt className="label-caps text-on-surface-variant">{label}</dt>
            <dd className="font-display text-headline-sm font-semibold text-on-surface tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {s.byPlatform.length > 0 ? (
        <ul className="flex flex-col gap-2" aria-label="Alcance por plataforma">
          {s.byPlatform.map((p) => (
            <li key={p.platform} className="grid grid-cols-[7rem_1fr_auto] items-center gap-3 text-body-sm">
              <span className="truncate text-on-surface">{PLATFORM_LABELS[p.platform]}</span>
              <span aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-surface-highest">
                <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.round((p.reach / top) * 100)}%` }} />
              </span>
              <span className="text-on-surface-variant tabular-nums">{number(p.reach)} de alcance · {p.posts} {p.posts === 1 ? "publicação" : "publicações"}</span>
            </li>
          ))}
        </ul>
      ) : <p className="text-body-sm text-on-surface-variant">Sem publicações neste mês.</p>}
    </div>
  );
}

/** Ligação de «ver tudo» no fim de uma secção. */
export function SeeAll({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="flex min-h-11 items-center gap-1.5 text-label-ui text-primary hover:text-gold-light">
      {children} <PortalIcon name="arrowRight" className="size-4" />
    </Link>
  );
}
