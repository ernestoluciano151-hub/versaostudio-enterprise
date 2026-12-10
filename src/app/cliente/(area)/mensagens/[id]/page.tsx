import Link from "next/link";
import { notFound } from "next/navigation";
import { getPortalMessages, getPortalProject } from "@/application/portal/read-portal";
import { markProjectMessagesRead } from "@/application/portal/write-portal";
import { lastSeenMessage, seenLabel } from "@/domain/conversations/messages";
import { formatDateTime } from "@/domain/portal/format";
import { PortalIcon } from "../../../_components/PortalIcon";
import { EmptyState, PortalCard } from "../../../_components/primitives";
import { clientContext } from "../../../_lib/portal";
import { MessageComposer } from "../../_components/MessageComposer";

export const metadata = { title: { absolute: "Mensagens · Área do Cliente" } };

export default async function ThreadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { actor, clientName, deps } = await clientContext();
  const project = /^[A-Za-z0-9_-]{1,64}$/.test(id) ? await getPortalProject(deps, actor, id) : null;
  if (!project) notFound();
  const messages = (await getPortalMessages(deps, actor, project.id)) ?? [];
  // Abrir a conversa marca como lidas as mensagens da equipa (só deste projecto e desta empresa).
  if (messages.some((m) => !m.fromClient && !m.read)) await markProjectMessagesRead(deps, actor, project.id);
  // ADR-048 §3.3: «Visto» por baixo da última mensagem da empresa que a equipa já leu (só uma, para não encher a conversa).
  const seen = lastSeenMessage(messages.map((m) => ({ id: m.id, ownSide: m.fromClient, readAt: m.readAt })));
  const now = new Date();
  return (
    <div className="flex flex-col gap-6">
      <Link href="/cliente/mensagens" className="flex min-h-11 items-center gap-1.5 self-start text-label-ui text-on-surface-variant hover:text-primary">
        <PortalIcon name="arrowLeft" className="size-4" /> Todas as conversas
      </Link>
      <div className="flex flex-col gap-1">
        <p className="label-caps text-outline">{clientName} · {project.code}</p>
        <h1 className="font-display text-headline-md font-bold text-on-surface">{project.name}</h1>
      </div>
      <PortalCard className="flex flex-col gap-4">
        {messages.length === 0 ? <EmptyState title="Ainda sem mensagens" text="Escreva a primeira mensagem à equipa deste projecto." /> : (
          <ol className="flex flex-col gap-3" aria-label="Mensagens">
            {messages.map((m) => (
              <li key={m.id} className={`flex max-w-[85%] flex-col gap-1 rounded-xl px-3.5 py-2.5 ${m.fromClient ? "self-end bg-primary/15" : "self-start bg-surface-container"}`}>
                <p className="text-body-sm font-semibold text-on-surface">{m.mine ? "Eu" : m.fromClient ? m.authorName : `${m.authorName} · Versão Digital`}</p>
                <p className="whitespace-pre-line break-words text-body-md text-on-surface">{m.body}</p>
                <p className="text-xs text-on-surface-variant">
                  {formatDateTime(m.createdAt)}
                  {seen?.id === m.id ? <span data-testid="visto"> · {seenLabel(seen.readAt, now)}</span> : m.mine && !m.read ? " · enviada" : ""}
                </p>
              </li>
            ))}
          </ol>
        )}
        <div className="border-t border-outline-variant/60 pt-4"><MessageComposer projectId={project.id} /></div>
      </PortalCard>
    </div>
  );
}
