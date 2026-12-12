"use server";
// Server actions da caixa de atendimento (ADR-048, Etapa 1). Só traduzem o formulário para os casos de uso; as regras
// estão em src/application/conversations/inbox.ts e na base (migração 029).
import { revalidatePath } from "next/cache";
import { type ConversationFailure, changeServiceRequestStatus, replyToConversation } from "@/application/conversations/inbox";
import { MESSAGE_MAX } from "@/domain/portal/messages";
import { conversationDeps } from "@/infra/conversations/container";
import type { FormState } from "../../_lib/form";
import { text } from "../../_lib/form";
import { requireStaff } from "../../_lib/guard";
import { requestContext } from "../../_lib/request";
import { INBOX_PATH, REQUEST_STATUS } from "./labels";

async function context() {
  const { actor } = await requireStaff();
  const { headers, ip, userAgent } = await requestContext();
  return { actor, request: { headers, ip, userAgent } };
}

const failure = (f: ConversationFailure): string => f.message;

/** O que a resposta devolve ao formulário: o texto volta depois de um erro, para não se perder. */
export type ReplyState = { readonly error?: string; readonly sent?: number; readonly kept?: string };

export async function replyAction(prev: ReplyState, form: FormData): Promise<ReplyState> {
  const { actor, request } = await context();
  const conversation = text(form, "conversation", 70);
  // Um pouco acima do limite, para o caso de uso dizer «tem mais de 2000 caracteres» em vez de cortar o texto.
  const body = text(form, "body", MESSAGE_MAX + 100);
  const r = await replyToConversation(conversationDeps(), actor, conversation, body, request);
  if (!r.ok) return { error: failure(r), kept: body };
  revalidatePath(INBOX_PATH, "layout");
  return { sent: (prev.sent ?? 0) + 1 };
}

export async function changeStatusAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const status = text(form, "status", 20);
  const r = await changeServiceRequestStatus(conversationDeps(), actor, text(form, "requestId", 64), status, request);
  if (!r.ok) return { error: failure(r) };
  revalidatePath(INBOX_PATH, "layout");
  const label = REQUEST_STATUS[status as keyof typeof REQUEST_STATUS]?.label ?? status;
  return { success: r.changed ? `Estado mudado para «${label}». O cliente vê-o na Área do Cliente.` : `O pedido já estava em «${label}».` };
}
