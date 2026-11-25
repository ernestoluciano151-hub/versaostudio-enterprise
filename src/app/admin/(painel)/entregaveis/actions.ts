"use server";
// Server actions dos entregáveis (ADR-027). Só traduzem o formulário para os casos de uso; as regras
// estão em src/application/delivery/deliverables.ts e na base.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  type DeliverableFailure, deleteDeliverable, detachDeliverableFile, releaseFromDeliverablePage, revokeFromDeliverablePage, setDeliverableRetention,
  withdrawDeliverable,
} from "@/application/delivery/deliverables";
import { RETENTION_MAX_YEARS } from "@/domain/delivery/deliverable-admin";
import { formatDay } from "../ficheiros/format";
import { deliverables } from "@/infra/storage/container";
import { doneUrl } from "../../_lib/done-notice";
import { type FormState, reasonOf, text } from "../../_lib/form";
import { requireStaff } from "../../_lib/guard";
import { requestContext } from "../../_lib/request";

function message(f: DeliverableFailure): string {
  switch (f.code) {
    case "forbidden": return "Não tem permissão para esta operação.";
    case "not_found": return "O entregável ou o ficheiro já não existe ou não está disponível para si.";
    case "not_published": return "O entregável já não está com o cliente.";
    case "published": return "O entregável está com o cliente: retire-o do cliente antes de lhe tirar ficheiros.";
    case "already_purged": return "O entregável já foi eliminado.";
    case "confirmation_required": return "Marque a confirmação para retirar o entregável do cliente.";
    case "confirmation_mismatch": return "O título escrito não é igual ao do entregável. Nada foi eliminado.";
    case "conflict": return "O entregável mudou entretanto. Actualize a página e tente de novo.";
    case "rate_limited": return "Demasiadas alterações seguidas. Tente daqui a um minuto.";
    case "invalid_retention":
      return f.reason === "not_future" ? "A data de retenção tem de ser depois de hoje."
        : f.reason === "too_far" ? `A data de retenção pode ir até ${RETENTION_MAX_YEARS} anos a partir de hoje.`
        : "A data de retenção não é válida.";
    case "invalid_reason": return f.message;
    case "not_protected": return "Este entregável não está protegido: o cliente não precisa de libertação.";
    case "already_released": return "Este entregável já está libertado.";
    case "not_released": return "Este entregável não está libertado.";
    case "already_requested": return "Já há um pedido de eliminação deste entregável à espera do titular.";
  }
}

const idOf = (form: FormData) => text(form, "deliverableId", 64);

async function context() {
  const { actor } = await requireStaff();
  const { ip, userAgent } = await requestContext();
  return { actor, request: { ip, userAgent } };
}

function done(id: string, success: string): FormState {
  revalidatePath("/admin/entregaveis");
  revalidatePath(`/admin/entregaveis/${id}`);
  revalidatePath("/admin/ficheiros", "layout");
  return { success };
}

export async function withdrawDeliverableAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const id = idOf(form);
  const r = await withdrawDeliverable(deliverables(), actor, id, form.get("confirm") === "sim", request);
  if (!r.ok) return { error: message(r) };
  done(id, "");
  redirect(doneUrl("/admin/entregaveis", id, "retirado"));
}

export async function detachDeliverableFileAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const id = idOf(form);
  const r = await detachDeliverableFile(deliverables(), actor, id, text(form, "fileId", 64), request);
  if (!r.ok) return { error: message(r) };
  return done(id, "Ficheiro tirado do entregável. Continua na biblioteca.");
}

export async function deleteDeliverableAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const id = idOf(form);
  const typed = text(form, "confirm", 400);
  const reason = reasonOf(form);
  const r = await deleteDeliverable(deliverables(), actor, id, typed, reason, request);
  if (!r.ok) return { error: message(r), kept: { confirm: typed, note: reason.note } };
  if (r.requested) return done(id, "Pedido de eliminação enviado ao titular. O entregável fica como está até ele aprovar em «Autorizações».");
  done(id, "");
  redirect(`/admin/entregaveis?eliminado=${r.mode === "hard" ? "apagado" : "purgado"}&ficheiros=${r.files}`);
}

export async function setRetentionAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const id = idOf(form);
  const raw = text(form, "purgeAt", 20);
  const r = await setDeliverableRetention(deliverables(), actor, id, raw, request);
  if (!r.ok) return { error: message(r), kept: { purgeAt: raw } };
  return done(id, r.purgeAt
    ? `Data de retenção: ${formatDay(r.purgeAt)}. Nada é eliminado sozinho; nesse dia o entregável aparece em «Retenção vencida».`
    : "Data de retenção tirada.");
}

export async function releaseAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const id = idOf(form);
  const reason = text(form, "reason", 600);
  const r = await releaseFromDeliverablePage(deliverables(), actor, id, reason, request);
  if (!r.ok) return { error: message(r), kept: { reason } };
  done(id, "");
  redirect(doneUrl("/admin/entregaveis", id, "libertado"));
}

export async function revokeReleaseAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const id = idOf(form);
  const r = await revokeFromDeliverablePage(deliverables(), actor, id, form.get("confirm") === "sim", request);
  if (!r.ok) return { error: message(r) };
  done(id, "");
  redirect(doneUrl("/admin/entregaveis", id, "revogado"));
}
