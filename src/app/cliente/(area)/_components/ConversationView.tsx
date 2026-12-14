import Link from "next/link";
import type { PortalMessage } from "@/application/portal/dto";
import { SITE, whatsappUrl } from "@/domain/content/site";
import { SERVICE_HOURS_NOTICE, withinServiceHours } from "@/domain/conversations/hours";
import { lastSeenMessage, seenLabel } from "@/domain/conversations/messages";
import { formatDateTime } from "@/domain/portal/format";
import { PortalIcon } from "../../_components/PortalIcon";
import { EmptyState, PortalCard } from "../../_components/primitives";
import { ClientLiveStatus } from "./ClientLive";
import { MessageComposer } from "./MessageComposer";

// Uma conversa com a equipa (ADR-048): a de um projecto ou a de atendimento da empresa. O histórico, o «Visto» por
// baixo da última mensagem da empresa que a equipa já leu (§3.3), o horário de atendimento fora de horas (§3.4) e o
// WhatsApp sempre à vista (D6). Actualiza-se sozinha de 5 em 5 s, com o estado por cima (Etapa 3, §3.5). Quem decide o
// que se vê é o caso de uso; isto só mostra.

export function ConversationView({ messages, conversation, emptyText, now }: {
  messages: readonly PortalMessage[];
  /** O valor do formulário: o id do projecto, ou «atendimento». */
  conversation: string;
  emptyText: string;
  now: Date;
}) {
  const seen = lastSeenMessage(messages.map((m) => ({ id: m.id, ownSide: m.fromClient, readAt: m.readAt })));
  const open = withinServiceHours(now);
  return (
    <PortalCard className="flex flex-col gap-4">
      <ClientLiveStatus />
      {messages.length === 0 ? <EmptyState title="Ainda sem mensagens" text={emptyText} /> : (
        <ol className="flex flex-col gap-3" aria-label="Mensagens">
          {messages.map((m) => (
            <li key={m.id} className={`flex max-w-[85%] flex-col gap-1 rounded-xl px-3.5 py-2.5 ${m.fromClient ? "self-end bg-primary/15" : "self-start bg-surface-container"}`}>
              <p className="text-body-sm font-semibold text-on-surface">{m.mine ? "Eu" : m.fromClient ? m.authorName : `${m.authorName} · Versão Digital`}</p>
              <p className="whitespace-pre-line break-words text-body-md text-on-surface">{m.body}</p>
              {m.fromRequest ? <Link href="/cliente/pedidos" className="text-body-sm text-primary underline-offset-4 hover:underline">Ver o estado do pedido</Link> : null}
              <p className="text-xs text-on-surface-variant">
                {formatDateTime(m.createdAt)}
                {seen?.id === m.id ? <span data-testid="visto"> · {seenLabel(seen.readAt, now)}</span> : m.mine && !m.read ? " · enviada" : ""}
              </p>
            </li>
          ))}
        </ol>
      )}
      <div className="flex flex-col gap-3 border-t border-outline-variant/60 pt-4">
        {open ? null : <p role="status" data-testid="horario" className="rounded-lg bg-surface-container px-3.5 py-2.5 text-body-sm text-on-surface">{SERVICE_HOURS_NOTICE}</p>}
        <MessageComposer projectId={conversation} />
        <a href={whatsappUrl("Olá, escrevo da Área do Cliente.")} target="_blank" rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center gap-1.5 self-start text-body-sm font-semibold text-primary hover:text-gold-light">
          <PortalIcon name="arrowRight" className="size-4" /> Prefere o WhatsApp? {SITE.phone}
        </a>
      </div>
    </PortalCard>
  );
}
