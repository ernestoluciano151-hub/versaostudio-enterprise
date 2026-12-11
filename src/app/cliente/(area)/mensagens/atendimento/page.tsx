import Link from "next/link";
import { getPortalMessages } from "@/application/portal/read-portal";
import { markProjectMessagesRead } from "@/application/portal/write-portal";
import { CLIENT_SERVICE_CONVERSATION } from "@/domain/conversations/links";
import { PortalIcon } from "../../../_components/PortalIcon";
import { clientContext } from "../../../_lib/portal";
import { ConversationView } from "../../_components/ConversationView";

export const metadata = { title: { absolute: "Atendimento · Área do Cliente" } };

// A conversa de atendimento da empresa (ADR-048 D2): uma por empresa, sem projecto. É aqui que continuam os pedidos
// de serviços novos e qualquer assunto que não seja de um projecto. Lê o gestor de conta (sem ele, o Financeiro e
// comercial) e o titular.
export default async function ServiceConversationPage() {
  const { actor, clientName, deps } = await clientContext();
  const messages = (await getPortalMessages(deps, actor, null)) ?? [];
  if (messages.some((m) => !m.fromClient && !m.read)) await markProjectMessagesRead(deps, actor, CLIENT_SERVICE_CONVERSATION);
  return (
    <div className="flex flex-col gap-6">
      <Link href="/cliente/mensagens" className="flex min-h-11 items-center gap-1.5 self-start text-label-ui text-on-surface-variant hover:text-primary">
        <PortalIcon name="arrowLeft" className="size-4" /> Todas as conversas
      </Link>
      <div className="flex flex-col gap-1">
        <p className="label-caps text-outline">{clientName}</p>
        <h1 className="font-display text-headline-md font-bold text-on-surface">Atendimento</h1>
        <p className="text-body-sm text-on-surface-variant">Para pedidos novos e assuntos que não são de um projecto. Responde o seu gestor de conta.</p>
      </div>
      <ConversationView messages={messages} conversation={CLIENT_SERVICE_CONVERSATION} emptyText="Escreva à equipa: um pedido, uma dúvida, um assunto novo." now={new Date()} />
    </div>
  );
}
