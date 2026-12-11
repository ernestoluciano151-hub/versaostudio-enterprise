import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { type InboxItem, canOpenInbox, listInbox } from "@/application/conversations/inbox";
import { panelSignal } from "@/application/panels/live";
import { formatDateTime } from "@/domain/portal/format";
import { conversationDeps } from "@/infra/conversations/container";
import { liveDeps } from "@/infra/realtime/panel-signal";
import { LiveRefresh } from "../../_components/panel/LiveRefresh";
import { DataTable, EmptyState, LinkTabs, PanelCard, StatusPill, type Column } from "../../_components/panel/primitives";
import { requireStaff } from "../../_lib/guard";
import { conversationKeyToString } from "@/domain/conversations/links";
import { INBOX_PATH, conversationHref, conversationLabel, inboxTabs, unreadLabel } from "./labels";

export const metadata: Metadata = { title: "Atendimento" };

// Caixa de atendimento (ADR-048, Etapa 1): as conversas com os clientes que a pessoa pode ler, as que têm mensagens
// por ler primeiro. Ver: conversation:read (🔒 = as do gestor de conta e da equipa do projecto). Quem protege é o
// caso de uso; a página só mostra. Actualiza-se sozinha pelo sinal dos painéis (ADR-038), de 20 em 20 s.

const columns: readonly Column<InboxItem>[] = [
  {
    key: "conversa", header: "Conversa", primary: true,
    cell: (r) => (
      <span className="flex min-w-0 flex-col">
        <Link href={conversationHref(r.key)} className="break-words text-primary underline-offset-4 hover:underline">{r.clientName}</Link>
        <span className="break-words text-body-sm text-on-surface-variant">{conversationLabel(r)}</span>
      </span>
    ),
  },
  { key: "gestor", header: "Gestor de conta", cell: (r) => r.accountManagerName ?? "Sem gestor (Financeiro e comercial)" },
  {
    key: "movimento", header: "Último movimento",
    cell: (r) => (
      <span className="flex flex-col">
        <span className="tabular-nums">{formatDateTime(r.lastMessageAt)}</span>
        <span className="text-body-sm text-on-surface-variant">{r.lastFromClient ? "Do cliente" : "Da equipa"}</span>
      </span>
    ),
  },
  {
    key: "estado", header: "Estado",
    cell: (r) => (
      <span className="flex flex-wrap gap-1.5">
        {r.unread > 0 ? <StatusPill tone="accent">{r.unread === 1 ? "1 por ler" : `${r.unread} por ler`}</StatusPill> : <StatusPill tone="neutral">Lida</StatusPill>}
        {r.canReply ? null : <StatusPill tone="neutral">Só leitura</StatusPill>}
      </span>
    ),
  },
];

export default async function InboxPage() {
  const { actor } = await requireStaff();
  if (!canOpenInbox(actor)) forbidden();
  // ADR-038: o sinal lê-se antes dos dados; uma mudança enquanto a página se desenha aparece na pergunta seguinte.
  const live = await panelSignal(liveDeps(), actor);
  const r = await listInbox(conversationDeps(), actor);
  if (!r.ok) forbidden();
  const waiting = r.items.filter((i) => i.unread > 0 && i.canReply).length;

  return (
    <div className="flex flex-col gap-4">
      <LiveRefresh token={live.token} />
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-headline-md font-bold text-on-surface">Atendimento</h1>
        <p className="text-body-sm text-on-surface-variant">
          As mensagens dos clientes na Área do Cliente. {waiting > 0 ? `${unreadLabel(waiting)} à espera de resposta.` : "Nada à espera de resposta."}
        </p>
      </div>
      <LinkTabs label="Atendimento" current={INBOX_PATH} items={inboxTabs(waiting)} />
      <PanelCard title="Conversas" description="Uma por projecto e uma de atendimento por empresa. Abrir uma conversa marca como lidas as mensagens do cliente, se puder responder nela.">
        <DataTable
          caption="Conversas com os clientes"
          columns={columns}
          rows={r.items}
          rowKey={(row) => conversationKeyToString(row.key)}
          empty={<EmptyState icon="chat" title="Ainda sem conversas" description="Quando um cliente escrever ou fizer um pedido, a conversa aparece aqui." />}
        />
      </PanelCard>
    </div>
  );
}
