import Link from "next/link";
import { notFound } from "next/navigation";
import { getPortalMessages, getPortalProject } from "@/application/portal/read-portal";
import { markProjectMessagesRead } from "@/application/portal/write-portal";
import { PortalIcon } from "../../../_components/PortalIcon";
import { clientContext } from "../../../_lib/portal";
import { ConversationView } from "../../_components/ConversationView";

export const metadata = { title: { absolute: "Mensagens · Área do Cliente" } };

// A conversa de um projecto da empresa. A de atendimento está em mensagens/atendimento (ADR-048 D2).
export default async function ThreadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { actor, clientName, deps } = await clientContext();
  const project = /^[A-Za-z0-9_-]{1,64}$/.test(id) ? await getPortalProject(deps, actor, id) : null;
  if (!project) notFound();
  const messages = (await getPortalMessages(deps, actor, project.id)) ?? [];
  // Abrir a conversa marca como lidas as mensagens da equipa (só deste projecto e desta empresa).
  if (messages.some((m) => !m.fromClient && !m.read)) await markProjectMessagesRead(deps, actor, project.id);
  return (
    <div className="flex flex-col gap-6">
      <Link href="/cliente/mensagens" className="flex min-h-11 items-center gap-1.5 self-start text-label-ui text-on-surface-variant hover:text-primary">
        <PortalIcon name="arrowLeft" className="size-4" /> Todas as conversas
      </Link>
      <div className="flex flex-col gap-1">
        <p className="label-caps text-outline">{clientName} · {project.code}</p>
        <h1 className="font-display text-headline-md font-bold text-on-surface">{project.name}</h1>
      </div>
      <ConversationView messages={messages} conversation={project.id} emptyText="Escreva a primeira mensagem à equipa deste projecto." now={new Date()} />
    </div>
  );
}
