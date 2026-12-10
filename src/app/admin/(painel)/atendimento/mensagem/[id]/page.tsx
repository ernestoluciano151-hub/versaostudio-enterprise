import { notFound, redirect } from "next/navigation";
import { locateMessage } from "@/application/conversations/inbox";
import { conversationDeps } from "@/infra/conversations/container";
import { requireStaff } from "../../../../_lib/guard";
import { conversationHref } from "../../labels";

// O aviso da P-26 de uma mensagem do cliente abre aqui (ADR-048 §6): leva à conversa dessa mensagem, se a pessoa a
// puder ler; senão, 404, como se a mensagem não existisse.

export default async function MessageLinkPage({ params }: { params: Promise<{ id: string }> }) {
  const { actor } = await requireStaff();
  const { id } = await params;
  const projectId = await locateMessage(conversationDeps(), actor, decodeURIComponent(id));
  if (projectId === null) notFound();
  redirect(conversationHref(projectId));
}
