import type { Metadata } from "next";
import { ConversationScreen } from "../../conversation-screen";

export const metadata: Metadata = { title: "Conversa" };

// A conversa de um projecto (ADR-048, Etapa 1). O ecrã é o mesmo da conversa de atendimento (conversation-screen.tsx).
export default async function ProjectConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ConversationScreen conversation={{ kind: "project", projectId: decodeURIComponent(id) }} />;
}
