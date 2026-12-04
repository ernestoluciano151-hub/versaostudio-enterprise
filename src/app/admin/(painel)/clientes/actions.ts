"use server";
// Server actions dos clientes e dos convites (ADR-041). Só traduzem o formulário para os casos de uso; as regras
// estão em src/application/clients/manage-clients.ts e na base (migrações 021 e 019).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  type ClientsFailure, type EmailOutcome, type InviteOutcome, createClient, inviteClientContact, revokeClientInvitation,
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

/** O convite tal como o ecrã o mostra: a mensagem e o código aparecem uma vez e nunca se guardam. */
export type InviteView = { readonly email: string; readonly code: string; readonly message: string; readonly validUntil: string; readonly emailOutcome: EmailOutcome };

const inviteView = (r: InviteOutcome): InviteView =>
  ({ email: r.email, code: r.code, message: r.message, validUntil: luandaDate(r.expiresAt), emailOutcome: r.emailOutcome });

// «invite» é a caixa «Enviar já o convite por e-mail» (ADR-047): «on» quando marcada, vazio quando não.
const CLIENT_FIELDS = ["type", "name", "legalName", "taxId", "email", "phone", "whatsapp", "invite"] as const;

/**
 * O «Novo cliente». Sem a caixa, ou com o e-mail do convite enviado, abre a ficha com o aviso (nada pessoal no
 * endereço). Se o convite não seguiu por e-mail, ou não foi feito, o cliente já existe: o ecrã mostra o código e a
 * mensagem uma vez, ou a razão, com o link para a ficha.
 */
export type NewClientState = {
  readonly error?: string;
  readonly kept?: Readonly<Record<string, string>>;
  readonly created?: { readonly id: string; readonly name: string };
  readonly invite?: InviteView;
  readonly inviteError?: string;
};

export async function createClientAction(_: NewClientState, form: FormData): Promise<NewClientState> {
  const { actor, request } = await context();
  const raw: Record<string, string> = {};
  for (const f of CLIENT_FIELDS) raw[f] = text(form, f, 260);
  const r = await createClient(clientsAdmin(), actor, raw, request);
  if (!r.ok) return { error: message(r), kept: Object.fromEntries(Object.entries(raw).filter(([k]) => k !== "type")) };
  revalidatePath("/admin/clientes");
  if (!r.invite) redirect(`/admin/clientes/${encodeURIComponent(r.id)}?feito=criado`);
  if (r.invite.ok && r.invite.emailOutcome === "sent") redirect(`/admin/clientes/${encodeURIComponent(r.id)}?feito=convidado`);
  const created = { id: r.id, name: raw.name?.trim() ?? "" };
  return r.invite.ok ? { created, invite: inviteView(r.invite) } : { created, inviteError: message(r.invite) };
}

/** O resultado do «Criar convite» na ficha. */
export type InviteState = {
  readonly error?: string;
  readonly kept?: Readonly<Record<string, string>>;
  readonly invite?: InviteView;
};

export async function inviteClientAction(_: InviteState, form: FormData): Promise<InviteState> {
  const { actor, request } = await context();
  const clientId = text(form, "clientId", 64);
  const email = text(form, "email", 254);
  const r = await inviteClientContact(clientsAdmin(), actor, { clientId, email }, request);
  if (!r.ok) return { error: message(r), kept: { email } };
  revalidatePath(`/admin/clientes/${clientId}`);
  revalidatePath("/admin/clientes");
  return { invite: inviteView(r) };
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
