import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { openConversation } from "@/application/conversations/inbox";
import { panelSignal } from "@/application/panels/live";
import { seenLabel } from "@/domain/conversations/messages";
import { formatDateTime, formatShortDate } from "@/domain/portal/format";
import { conversationDeps } from "@/infra/conversations/container";
import { liveDeps } from "@/infra/realtime/panel-signal";
import { LiveRefresh } from "../../../../_components/panel/LiveRefresh";
import { EmptyState, PanelCard, StatusPill } from "../../../../_components/panel/primitives";
import { Alert } from "../../../../_components/ui";
import { requireStaff } from "../../../../_lib/guard";
import { requestContext } from "../../../../_lib/request";
import { ReplyForm, StatusForm } from "../../forms";
import { INBOX_PATH, REQUEST_STATUS, requestHref } from "../../labels";

export const metadata: Metadata = { title: "Conversa" };

// Uma conversa de projecto (ADR-048, Etapa 1): o histórico, o «Visto» do cliente, os pedidos do projecto com o estado
// e o campo para responder. Quem pode responder marca como lidas as mensagens do cliente ao abrir; quem só lê (o
// administrador fora das suas conversas) não marca nada. Uma conversa que a pessoa não pode ler dá 404.

export default async function ConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const { actor } = await requireStaff();
  const live = await panelSignal(liveDeps(), actor);
  const { id } = await params;
  const r = await openConversation(conversationDeps(), actor, decodeURIComponent(id), await requestContext());
  if (!r.ok) {
    if (r.code === "not_found") notFound();
    forbidden();
  }
  const v = r.view;
  const now = new Date();

  return (
    <div className="flex flex-col gap-4">
      <LiveRefresh token={live.token} />
      <Link href={INBOX_PATH} className="flex min-h-11 items-center self-start text-label-ui text-on-surface-variant hover:text-primary">← Todas as conversas</Link>
      <div className="flex flex-col gap-1">
        <p className="label-caps text-outline">{v.clientName} · {v.projectCode}</p>
        <h1 className="break-words font-display text-headline-md font-bold text-on-surface">{v.projectName}</h1>
        <p className="text-body-sm text-on-surface-variant">Gestor de conta: {v.accountManagerName ?? "sem gestor (responde o Financeiro e comercial)"}.</p>
      </div>
      {v.access.reply ? null : (
        <Alert kind="info">Pode ler esta conversa, mas só respondem o gestor de conta, a equipa do projecto e o titular. A sua leitura não marca as mensagens como lidas.</Alert>
      )}

      {v.requests.length > 0 ? (
        <PanelCard title="Pedidos deste projecto" description="O cliente vê o estado na Área do Cliente.">
          <ul className="flex flex-col gap-3">
            {v.requests.map((q) => (
              <li key={q.id} className="flex flex-col gap-3 rounded-lg border border-outline-variant/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Link href={requestHref(q.id)} className="break-words text-label-ui text-primary underline-offset-4 hover:underline">{q.serviceName}</Link>
                  <StatusPill tone={REQUEST_STATUS[q.status].tone}>{REQUEST_STATUS[q.status].label}</StatusPill>
                </div>
                <p className="text-body-sm text-on-surface-variant">
                  Pedido a {formatShortDate(q.createdAt)} por {q.authorName}{q.desiredBy ? ` · para ${formatShortDate(q.desiredBy)}` : ""}
                </p>
                {q.canReview ? <StatusForm requestId={q.id} current={q.status} options={q.nextStatuses} /> : null}
              </li>
            ))}
          </ul>
        </PanelCard>
      ) : null}

      <PanelCard title="Mensagens" description={`As últimas ${v.messages.length === 1 ? "mensagem" : `${v.messages.length} mensagens`}, da mais antiga para a mais recente.`}>
        {v.messages.length === 0 ? (
          <EmptyState icon="chat" title="Ainda sem mensagens" description={v.access.reply ? "Escreva a primeira mensagem ao cliente." : undefined} />
        ) : (
          <ol className="flex flex-col gap-3" aria-label="Mensagens">
            {v.messages.map((m) => (
              <li key={m.id} className={`flex max-w-[85%] flex-col gap-1 rounded-xl px-3.5 py-2.5 ${m.fromClient ? "self-start bg-surface-container" : "self-end bg-primary/15"}`}>
                <p className="text-body-sm font-semibold text-on-surface">{m.mine ? "Eu" : m.fromClient ? `${m.authorName} · ${v.clientName}` : m.authorName}</p>
                <p className="whitespace-pre-line break-words text-body-md text-on-surface">{m.body}</p>
                <p className="text-xs text-on-surface-variant">
                  {formatDateTime(m.createdAt)}
                  {m.seenAt ? <span data-testid="visto"> · {seenLabel(m.seenAt, now)}</span> : null}
                </p>
              </li>
            ))}
          </ol>
        )}
        {v.access.reply ? <div className="mt-4 border-t border-outline-variant/60 pt-4"><ReplyForm projectId={v.projectId} /></div> : null}
      </PanelCard>
    </div>
  );
}
