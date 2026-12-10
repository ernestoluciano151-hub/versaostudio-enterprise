import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { openServiceRequest } from "@/application/conversations/inbox";
import { formatDateTime, formatShortDate } from "@/domain/portal/format";
import { conversationDeps } from "@/infra/conversations/container";
import { PanelCard, StatusPill } from "../../../../_components/panel/primitives";
import { Alert } from "../../../../_components/ui";
import { requireStaff } from "../../../../_lib/guard";
import { StatusForm } from "../../forms";
import { REQUESTS_PATH, REQUEST_STATUS, conversationHref } from "../../labels";

export const metadata: Metadata = { title: "Pedido de serviço" };

// Um pedido de serviço (ADR-048, Etapa 1): o que o cliente pediu, o estado e o botão para o mudar. O aviso da P-26
// de um pedido abre esta página. Um pedido de um projecto leva à conversa desse projecto; um pedido de um serviço
// novo ainda não tem conversa (a de atendimento chega na Etapa 2).

export default async function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  const { actor } = await requireStaff();
  const { id } = await params;
  const r = await openServiceRequest(conversationDeps(), actor, decodeURIComponent(id));
  if (!r.ok) {
    if (r.code === "not_found") notFound();
    forbidden();
  }
  const q = r.item;
  const status = REQUEST_STATUS[q.status];

  return (
    <div className="flex flex-col gap-4">
      <Link href={REQUESTS_PATH} className="flex min-h-11 items-center self-start text-label-ui text-on-surface-variant hover:text-primary">← Todos os pedidos</Link>
      <div className="flex flex-col gap-2">
        <p className="label-caps text-outline">{q.clientName}</p>
        <h1 className="break-words font-display text-headline-md font-bold text-on-surface">{q.serviceName}</h1>
        <div><StatusPill tone={status.tone}>{status.label}</StatusPill></div>
      </div>

      <PanelCard title="O pedido">
        <dl className="grid grid-cols-1 gap-3 text-body-sm sm:grid-cols-2">
          <div><dt className="text-on-surface-variant">Pedido por</dt><dd className="text-on-surface">{q.authorName}, a {formatDateTime(q.createdAt)}</dd></div>
          <div><dt className="text-on-surface-variant">Para</dt><dd className="text-on-surface">{q.desiredBy ? formatShortDate(q.desiredBy) : "Sem data pretendida"}</dd></div>
          <div><dt className="text-on-surface-variant">Projecto</dt><dd className="break-words text-on-surface">{q.projectCode ? `${q.projectCode} · ${q.projectName}` : "Serviço novo, sem projecto"}</dd></div>
          <div><dt className="text-on-surface-variant">Gestor de conta</dt><dd className="text-on-surface">{q.accountManagerName ?? "Sem gestor (Financeiro e comercial)"}</dd></div>
          {q.attachmentCount > 0 ? <div><dt className="text-on-surface-variant">Anexos</dt><dd className="text-on-surface">{q.attachmentCount} no projecto (em Ficheiros)</dd></div> : null}
        </dl>
        <div className="mt-4 flex flex-col gap-1">
          <p className="text-label-ui text-on-surface">Descrição</p>
          <p className="whitespace-pre-line break-words text-body-md text-on-surface">{q.description}</p>
        </div>
      </PanelCard>

      <PanelCard title="Estado" description="O cliente vê o estado do pedido na Área do Cliente.">
        {q.canReview
          ? <StatusForm requestId={q.id} current={q.status} options={q.nextStatuses} />
          : <p className="text-body-sm text-on-surface-variant">Só o titular, o administrador ou o gestor de conta desta empresa mudam o estado.</p>}
      </PanelCard>

      {q.conversationProjectId ? (
        <Link href={conversationHref(q.conversationProjectId)} className="btn-prestige inline-flex min-h-11 items-center self-start px-5 text-sm font-semibold">Abrir a conversa do projecto</Link>
      ) : q.projectId === null ? (
        <Alert kind="info">Este pedido é de um serviço novo, sem projecto. Para já, responda ao cliente pelo telefone, pelo WhatsApp ou por e-mail; a conversa de atendimento chega numa próxima actualização.</Alert>
      ) : null}
    </div>
  );
}
