"use server";
// Server actions dos pedidos de orçamento (ADR-033). Só traduzem o formulário para os casos de uso; as regras
// estão em src/application/leads/manage-leads.ts e na base.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type LeadAdminFailure, createManualLead, deleteLead } from "@/application/leads/manage-leads";
import { leadAdmin } from "@/infra/leads/container";
import { type FormState, reasonOf, text } from "../../_lib/form";
import { requireStaff } from "../../_lib/guard";
import { requestContext } from "../../_lib/request";

const FIELD_LABELS: Record<string, string> = {
  name: "Nome", phone: "Telefone", email: "E-mail", company: "Empresa", service: "Serviço", package: "Pacote", message: "Mensagem",
  channel: "Como chegou", informed: "Política de privacidade",
};

function message(f: LeadAdminFailure): string {
  switch (f.code) {
    case "forbidden": return "Não tem permissão para esta operação.";
    case "invalid": return Object.entries(f.fieldErrors).map(([k, v]) => `${FIELD_LABELS[k] ?? k}: ${v}`).join(" ");
    case "not_found": return "O pedido já não existe.";
    case "linked": return "Este pedido já tem proposta ou cliente associado: os dados seguem a conservação da facturação e não se apagam aqui.";
    case "confirmation_mismatch": return "O nome escrito não é igual ao do pedido. Nada foi eliminado.";
    case "invalid_reason": return f.message;
    case "already_requested": return "Já há um pedido de eliminação deste pedido à espera do titular.";
    case "conflict": return "O pedido mudou entretanto. Actualize a página e tente de novo.";
    case "rate_limited": return "Demasiadas alterações seguidas. Tente daqui a um minuto.";
  }
}

async function context() {
  const { actor } = await requireStaff();
  const { ip, userAgent } = await requestContext();
  return { actor, request: { ip, userAgent } };
}

const FIELDS = ["name", "phone", "email", "company", "service", "package", "message", "channel"] as const;

export async function createLeadAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const raw: Record<string, string> = {};
  for (const f of FIELDS) raw[f] = text(form, f, f === "message" ? 2100 : 260);
  raw.informed = text(form, "informed", 10);
  const r = await createManualLead(leadAdmin(), actor, raw, request);
  if (!r.ok) {
    // As listas não se repõem pelo defaultValue; os campos de texto sim.
    const kept = Object.fromEntries(Object.entries(raw).filter(([k]) => k !== "service" && k !== "channel"));
    return { error: message(r), kept };
  }
  revalidatePath("/admin/leads");
  return { success: "Pedido registado. Aparece na lista com a origem e consigo como responsável." };
}

export async function deleteLeadAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const typed = text(form, "confirm", 200);
  const reason = reasonOf(form);
  const r = await deleteLead(leadAdmin(), actor, text(form, "leadId", 64), typed, reason, request);
  if (!r.ok) return { error: message(r), kept: { confirm: typed, note: reason.note } };
  revalidatePath("/admin/leads");
  revalidatePath("/admin/autorizacoes");
  // O cartão (e o formulário com a mensagem) muda ou desaparece: o aviso vai pelo URL (falha 20).
  redirect(`/admin/leads?feito=${r.requested ? "pedido" : "eliminado"}`);
}
