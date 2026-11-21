"use server";
// Server actions dos entregáveis (ADR-027). Só traduzem o formulário para os casos de uso; as regras
// estão em src/application/delivery/deliverables.ts e na base.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type DeliverableFailure, deleteDeliverable, detachDeliverableFile, withdrawDeliverable } from "@/application/delivery/deliverables";
import { deliverables } from "@/infra/storage/container";
import { type FormState, text } from "../../_lib/form";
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
  return done(id, "Retirado do cliente. Deixa de o ver e de o descarregar; um link já aberto expira em 5 minutos.");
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
  const r = await deleteDeliverable(deliverables(), actor, id, typed, request);
  if (!r.ok) return { error: message(r), kept: { confirm: typed } };
  done(id, "");
  redirect(`/admin/entregaveis?eliminado=${r.mode === "hard" ? "apagado" : "purgado"}&ficheiros=${r.files}`);
}
