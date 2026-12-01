"use server";
// Server actions dos clientes e dos convites (ADR-040). Só traduzem o formulário para os casos de uso; as regras
// estão em src/application/clients/manage-clients.ts e na base (migrações 015 e 019).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  type ClientsFailure, type EmailOutcome, createClient, inviteClientContact, revokeClientInvitation,
} from "@/application/clients/manage-clients";
import { luandaDate } from "@/domain/clients/clients";
import { clientsAdmin } from "@/infra/clients/container";
import { type FormState, text } from "../../_lib/form";
import { requireStaff } from "../../_lib/guard";
import { requestContext } from "../../_lib/request";

const FIELD_LABELS: Record<string, string> = {
  type: "Tipo", name: "Nome", legalName: "Nome legal", taxId: "NIF", email: "E-mail", phone: "Telefone", whatsapp: "WhatsApp",
};

function message(f: ClientsFailure): string {
  switch (f.code) {
    case "forbidden": return "Não tem permissão para esta operação.";
    case "invalid": return Object.entries(f.fieldErrors).map(([k, v]) => `${FIELD_LABELS[k] ?? k}: ${v}`).join(" ");
    case "not_found": return "O cliente ou o convite já não existe.";
    case "conflict": return f.message;
    case "not_open": return "Este convite já foi activado ou revogado.";
    case "rate_limited": return "Demasiadas alterações seguidas. Tente daqui a um minuto.";
  }
}

async function context() {
  const { actor } = await requireStaff();
  return { actor, request: await requestContext() };
}

const CLIENT_FIELDS = ["type", "name", "legalName", "taxId", "email", "phone", "whatsapp"] as const;

export async function createClientAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const raw: Record<string, string> = {};
  for (const f of CLIENT_FIELDS) raw[f] = text(form, f, 260);
  const r = await createClient(clientsAdmin(), actor, raw, request);
  if (!r.ok) return { error: message(r), kept: Object.fromEntries(Object.entries(raw).filter(([k]) => k !== "type")) };
  revalidatePath("/admin/clientes");
  redirect(`/admin/clientes/${encodeURIComponent(r.id)}?feito=criado`);
}

/** O resultado do convite: a mensagem e o código aparecem uma vez e nunca se guardam. */
export type InviteState = {
  readonly error?: string;
  readonly kept?: Readonly<Record<string, string>>;
  readonly invite?: { readonly email: string; readonly code: string; readonly message: string; readonly validUntil: string; readonly emailOutcome: EmailOutcome };
};

export async function inviteClientAction(_: InviteState, form: FormData): Promise<InviteState> {
  const { actor, request } = await context();
  const clientId = text(form, "clientId", 64);
  const email = text(form, "email", 254);
  const r = await inviteClientContact(clientsAdmin(), actor, { clientId, email }, request);
  if (!r.ok) return { error: message(r), kept: { email } };
  revalidatePath(`/admin/clientes/${clientId}`);
  revalidatePath("/admin/clientes");
  return { invite: { email: r.email, code: r.code, message: r.message, validUntil: luandaDate(r.expiresAt), emailOutcome: r.emailOutcome } };
}

export async function revokeClientInvitationAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const clientId = text(form, "clientId", 64);
  const r = await revokeClientInvitation(clientsAdmin(), actor, text(form, "invitationId", 64), request);
  if (!r.ok) return { error: message(r) };
  revalidatePath("/admin/clientes");
  // Pelo endereço: o formulário «Revogar» sai da página com o convite revogado e o aviso iria com ele.
  redirect(`/admin/clientes/${encodeURIComponent(clientId)}?feito=revogado`);
}
