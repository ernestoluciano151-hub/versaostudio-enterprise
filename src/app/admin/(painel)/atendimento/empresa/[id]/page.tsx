import type { Metadata } from "next";
import { ConversationScreen } from "../../conversation-screen";

export const metadata: Metadata = { title: "Atendimento" };

// A conversa de atendimento de uma empresa, sem projecto (ADR-048 D2, Etapa 2). O id é o da empresa; o caso de uso
// decide se a pessoa a pode ler (404 se não puder).
export default async function ServiceConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ConversationScreen conversation={{ kind: "service", clientId: decodeURIComponent(id) }} />;
}
