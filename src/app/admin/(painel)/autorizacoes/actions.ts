"use server";
// Server actions da página «Autorizações» (ADR-033). Só traduzem o formulário para os casos de uso; as regras estão
// em src/application/governance/deletions.ts e na base (trigger DeletionRequest_guard).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type DeletionFailure, approveDeletion, cancelDeletion, rejectDeletion } from "@/application/governance/deletions";
import { approvalDeps, deletionDeps } from "@/infra/governance/container";
import { type FormState, text } from "../../_lib/form";
import { requireStaff } from "../../_lib/guard";
import { requestContext } from "../../_lib/request";

function message(f: DeletionFailure): string {
  switch (f.code) {
    case "forbidden": return "Só o titular (OWNER) aprova ou recusa eliminações.";
    case "not_found": return "O pedido já não existe ou não é seu.";
    case "not_pending": return "O pedido já foi decidido.";
    case "own_request": return "Ninguém decide o próprio pedido.";
    case "expired": return "O pedido caducou. Quem pediu pode fazer um novo.";
    case "conflict": return "O pedido mudou entretanto. Actualize a página.";
    case "invalid_note": return f.message;
    case "rate_limited": return "Demasiadas alterações seguidas. Tente daqui a um minuto.";
    case "execution_failed": return `Não foi possível eliminar: ${f.message} O pedido continua pendente.`;
  }
}

async function context() {
  const { actor } = await requireStaff();
  const { ip, userAgent } = await requestContext();
  return { actor, request: { ip, userAgent } };
}

function refresh() {
  for (const path of ["/admin/autorizacoes", "/admin/leads", "/admin/ficheiros", "/admin/entregaveis"]) revalidatePath(path, "layout");
}

const idOf = (form: FormData) => text(form, "requestId", 64);

export async function approveDeletionAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const r = await approveDeletion(approvalDeps(), actor, idOf(form), request);
  if (!r.ok) return { error: message(r) };
  refresh();
  redirect("/admin/autorizacoes?feito=aprovado");
}

export async function rejectDeletionAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const note = text(form, "decisionNote", 400);
  const r = await rejectDeletion(deletionDeps(), actor, idOf(form), note, request);
  if (!r.ok) return { error: message(r), kept: { decisionNote: note } };
  refresh();
  redirect("/admin/autorizacoes?feito=recusado");
}

export async function cancelDeletionAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const r = await cancelDeletion(deletionDeps(), actor, idOf(form), request);
  if (!r.ok) return { error: message(r) };
  refresh();
  redirect("/admin/autorizacoes?feito=cancelado");
}
