import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { canInviteClients, readClient } from "@/application/clients/manage-clients";
import { INVITATION_LABELS, clientTypeLabel, luandaDate } from "@/domain/clients/clients";
import { clientsAdmin } from "@/infra/clients/container";
import { ActionForm } from "../../../_components/action-form";
import { Submit } from "../../../_components/submit";
import { Alert, Section, formatDate } from "../../../_components/ui";
import { pickNotice } from "../../../_lib/done-notice";
import { requireStaff } from "../../../_lib/guard";
import { revokeClientInvitationAction } from "../actions";
import { InviteForm } from "./invite-form";

export const metadata: Metadata = { title: "Cliente" };

// Ficha de um cliente (ADR-041): dados, pessoas com acesso à Área do Cliente e convites. Convidar e revogar:
// client:update de âmbito total (D2). Retirar o acesso a uma pessoa fica para depois (D5).

const NOTICES = {
  criado: "Cliente criado. Já pode convidar as pessoas da empresa para a Área do Cliente.",
  convidado: "Cliente criado e convite enviado por e-mail. A pessoa activa o acesso pelo botão do e-mail; o convite aparece abaixo, à espera de activação.",
  revogado: "Convite revogado. O código deixou de funcionar.",
} as const;

const STATUS_TONE: Record<string, string> = {
  pending: "border-gold/50 text-gold-light",
  accepted: "border-gold/30 text-cream",
  revoked: "border-danger/40 text-danger",
  expired: "border-brown-mid/50 text-on-surface-variant",
};

export default async function ClientPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { actor } = await requireStaff();
  const { id } = await params;
  const sp = await searchParams;
  const r = await readClient(clientsAdmin(), actor, decodeURIComponent(id));
  if (!r.ok) {
    if (r.code === "not_found") notFound();
    forbidden();
  }
  const { client, invitations } = r;
  const canInvite = canInviteClients(actor);
  const notice = pickNotice(NOTICES, sp.feito);
  const displayName = client.legalName ?? client.name;

  return (
    <>
      <div className="flex flex-col gap-2">
        <Link href="/admin/clientes" className="inline-flex min-h-11 items-center self-start text-sm text-gold-light underline underline-offset-4">← Clientes</Link>
        <h1 className="font-display text-3xl font-bold text-cream break-words">{displayName}</h1>
        <p className="text-sm text-on-surface-variant">{clientTypeLabel(client.type)} · cliente desde {luandaDate(client.createdAt)}</p>
      </div>
      {notice ? <Alert kind="success">{notice}</Alert> : null}

      <Section title="Dados">
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          {client.legalName && client.legalName !== client.name ? <div><dt className="text-on-surface-variant">Nome na equipa</dt><dd className="text-cream">{client.name}</dd></div> : null}
          <div><dt className="text-on-surface-variant">E-mail</dt><dd><a href={`mailto:${client.email}`} className="break-all text-gold-light underline">{client.email}</a></dd></div>
          <div><dt className="text-on-surface-variant">NIF</dt><dd className="text-cream">{client.taxId ?? "—"}</dd></div>
          {client.phone ? <div><dt className="text-on-surface-variant">Telefone</dt><dd><a href={`tel:${client.phone.replace(/[^\d+]/g, "")}`} className="text-gold-light underline">{client.phone}</a></dd></div> : null}
          {client.whatsapp ? <div><dt className="text-on-surface-variant">WhatsApp</dt><dd className="text-cream">{client.whatsapp}</dd></div> : null}
          <div><dt className="text-on-surface-variant">Gestor de conta</dt><dd className="text-cream">{client.accountManagerName ?? "Ainda sem gestor"}</dd></div>
        </dl>
      </Section>

      <Section
        title="Área do Cliente"
        description="Cada pessoa da empresa entra com o seu e-mail. O convite vale 7 dias e só funciona uma vez; quem o recebe escolhe a palavra-passe ao activar."
      >
        {canInvite ? <InviteForm clientId={client.id} defaultEmail={client.portalUsers.length === 0 && invitations.length === 0 ? client.email : ""} /> : (
          <p className="text-sm text-on-surface-variant">Só o titular, o administrador e o financeiro e comercial convidam pessoas.</p>
        )}

        <div className="flex flex-col gap-2">
          <h3 className="font-semibold text-cream">Pessoas com acesso</h3>
          {client.portalUsers.length === 0 ? (
            <p className="text-sm text-on-surface-variant">Ninguém activou ainda um convite desta empresa.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {client.portalUsers.map((u) => (
                <li key={u.email} className="flex flex-col rounded-xl border border-gold/15 p-3 text-sm">
                  <span className="text-cream">{u.name}{u.isPrimary ? " · contacto principal" : ""}</span>
                  <span className="break-all text-on-surface-variant">{u.email} · último acesso {u.lastLoginAt ? formatDate(u.lastLoginAt) : "ainda não entrou"}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <h3 className="font-semibold text-cream">Convites</h3>
          {invitations.length === 0 ? (
            <p className="text-sm text-on-surface-variant">Ainda não há convites para esta empresa.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {invitations.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gold/15 p-3" data-testid="convite">
                  <span className="flex min-w-0 flex-col text-sm">
                    <span className="break-all text-cream">{i.email}</span>
                    <span className="text-on-surface-variant">
                      Criado {formatDate(i.createdAt)}{i.createdByName ? ` por ${i.createdByName}` : ""}
                      {i.status === "pending" ? ` · válido até ${formatDate(i.expiresAt)}` : null}
                      {i.status === "accepted" && i.acceptedAt ? ` · activado ${formatDate(i.acceptedAt)}` : null}
                      {i.status === "revoked" && i.revokedAt ? ` · revogado ${formatDate(i.revokedAt)}` : null}
                    </span>
                  </span>
                  <span className="flex items-center gap-3">
                    <span className={`rounded-full border px-3 py-1 text-xs ${STATUS_TONE[i.status] ?? ""}`}>{INVITATION_LABELS[i.status]}</span>
                    {canInvite && i.status === "pending" ? (
                      <ActionForm action={revokeClientInvitationAction} className="flex items-center gap-2">
                        <input type="hidden" name="clientId" value={client.id} />
                        <input type="hidden" name="invitationId" value={i.id} />
                        <Submit variant="danger">Revogar</Submit>
                      </ActionForm>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {canInvite ? <p className="text-xs text-on-surface-variant">Para enviar um código novo a quem perdeu o anterior ou o deixou expirar, crie um convite para o mesmo e-mail: o anterior deixa de funcionar.</p> : null}
        </div>
      </Section>
    </>
  );
}
