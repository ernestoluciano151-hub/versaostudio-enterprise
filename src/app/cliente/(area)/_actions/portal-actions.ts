"use server";
// Acções da Área do Cliente (ADR-042 Fase 5). Cada acção resolve o actor no servidor (nunca confia no formulário
// para saber quem é ou de que empresa), chama o caso de uso e devolve um estado para o formulário. As server
// actions do Next já recusam pedidos de outra origem.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { setClientSecondStep } from "@/application/client-auth/second-step";
import {
  addReviewNote, respondToProposal, respondToReview, sendProjectMessage, submitServiceRequest,
} from "@/application/portal/write-portal";
import type { RequestField } from "@/domain/portal/service-request";
import { clientAuth } from "@/infra/client-auth/container";
import { portal } from "@/infra/portal/container";
import { currentClient } from "../../_lib/guard";
import { clientRequestContext } from "../../_lib/request";

export interface FormState {
  readonly status: "idle" | "ok" | "error";
  readonly message?: string;
  readonly fields?: Partial<Record<RequestField, string>>;
  /** A acção não guardou nada (item de exemplo, só fora de produção). */
  readonly example?: boolean;
  /** Muda a cada envio, para o formulário saber que deve limpar-se. */
  readonly nonce?: number;
}

const SESSION_ENDED: FormState = { status: "error", message: "A sua sessão terminou. Entre de novo." };
const text = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
};

async function actorOrNull() {
  const r = await currentClient();
  return r.status === "ok" ? r.actor : null;
}

export async function submitRequestAction(_prev: FormState, form: FormData): Promise<FormState> {
  const actor = await actorOrNull();
  if (!actor) return SESSION_ENDED;
  const projectId = text(form, "projectId");
  const r = await submitServiceRequest(portal(), actor, {
    serviceKey: text(form, "serviceKey"), description: text(form, "description"), desiredBy: text(form, "desiredBy") || null,
    projectId: projectId === "" ? null : projectId,
  }, new Date(), await clientRequestContext());
  if (!r.ok) return { status: "error", message: r.message, ...(r.code === "invalid_input" && r.fields ? { fields: r.fields } : {}) };
  revalidatePath("/cliente", "layout");
  // ADR-048 §3.1: o pedido entra na conversa certa como primeira mensagem; a resposta chega lá.
  const where = projectId === "" ? "na conversa de atendimento" : "na conversa do projecto";
  return { status: "ok", message: `Pedido enviado. O seu gestor de conta vai analisá-lo e responder-lhe ${where}, em Mensagens.`, nonce: Date.now() };
}

export async function sendMessageAction(_prev: FormState, form: FormData): Promise<FormState> {
  const actor = await actorOrNull();
  if (!actor) return SESSION_ENDED;
  const projectId = text(form, "projectId");
  const r = await sendProjectMessage(portal(), actor, projectId, text(form, "body"), await clientRequestContext());
  if (!r.ok) return { status: "error", message: r.message };
  revalidatePath(`/cliente/mensagens/${projectId}`);
  return { status: "ok", nonce: Date.now() };
}

export async function respondProposalAction(_prev: FormState, form: FormData): Promise<FormState> {
  const actor = await actorOrNull();
  if (!actor) return SESSION_ENDED;
  const decision = text(form, "decision");
  const r = await respondToProposal(portal(), actor, text(form, "proposalId"), decision, text(form, "comment"), await clientRequestContext());
  if (!r.ok) return { status: "error", message: r.message };
  revalidatePath("/cliente", "layout");
  // A proposta respondida sai da lista «por responder» (e o formulário com ela): a confirmação fica no topo das
  // Aprovações, onde a proposta aparece com a resposta. O endereço só leva o tipo de resposta.
  redirect(`/cliente/aprovacoes?resposta=${decision === "approve" ? "aprovada" : "alteracoes"}`);
}

export async function respondReviewAction(_prev: FormState, form: FormData): Promise<FormState> {
  const actor = await actorOrNull();
  if (!actor) return SESSION_ENDED;
  const decision = text(form, "decision");
  const r = await respondToReview(portal(), actor, text(form, "reviewId"), decision, text(form, "comment"), await clientRequestContext());
  if (!r.ok) return { status: "error", message: r.message };
  if (r.saved) revalidatePath("/cliente", "layout");
  const done = decision === "approve" ? "Versão aprovada." : "Pedido de alterações enviado.";
  return { status: "ok", nonce: Date.now(), example: !r.saved, message: r.saved ? done : `${done} Como este item é um exemplo, nada ficou guardado.` };
}

export async function addReviewNoteAction(_prev: FormState, form: FormData): Promise<FormState> {
  const actor = await actorOrNull();
  if (!actor) return SESSION_ENDED;
  const timecodeMs = Number(text(form, "timecodeMs"));
  const durationRaw = text(form, "durationSec");
  const durationSec = durationRaw === "" ? null : Number(durationRaw);
  const r = await addReviewNote(portal(), actor, text(form, "reviewId"), timecodeMs, text(form, "text"),
    durationSec !== null && Number.isInteger(durationSec) && durationSec >= 0 ? durationSec : null, await clientRequestContext());
  if (!r.ok) return { status: "error", message: r.message };
  return { status: "ok", nonce: Date.now(), example: !r.saved, message: r.saved ? "Nota registada." : "Nota registada só neste ecrã (exemplo)." };
}

export async function secondStepAction(_prev: FormState, form: FormData): Promise<FormState> {
  const actor = await actorOrNull();
  if (!actor) return SESSION_ENDED;
  const enable = text(form, "enable") === "true";
  const r = await setClientSecondStep(clientAuth(), actor, enable, form.get("password"), await clientRequestContext());
  if (!r.ok) return { status: "error", message: r.message };
  revalidatePath("/cliente/definicoes");
  return {
    status: "ok", nonce: Date.now(),
    message: enable ? "Segundo passo ligado. Na próxima entrada enviamos um código para o seu e-mail." : "Segundo passo desligado.",
  };
}
