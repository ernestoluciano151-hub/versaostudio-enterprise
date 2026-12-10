import "server-only";
import type { ConversationDeps } from "@/application/conversations/ports";
import { PrismaConversationStore } from "./store";

// Composição da caixa de atendimento da equipa (ADR-048, Etapa 1).

let cached: ConversationDeps | undefined;

export function conversationDeps(): ConversationDeps {
  cached ??= { store: new PrismaConversationStore() };
  return cached;
}
