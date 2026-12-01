import type { Metadata } from "next";
import Link from "next/link";
import { listTeam } from "@/application/identity/members";
import { scopeOf } from "@/domain/identity/authorization";
import { STAFF_ROLES } from "@/domain/identity/permissions";
import { isSupervisable, panelPath } from "@/domain/panels/access";
import { identity } from "@/infra/identity/container";
import {
  changeRoleAction, deactivateAction, inviteAction, issuePasswordLinkAction, resetMfaAction, revokeInvitationAction, revokeSessionsAction,
} from "../../actions";
import { ActionForm, KeptField } from "../../_components/action-form";
import { Submit } from "../../_components/submit";
import { Alert, ROLE_LABELS, Section, formatDate } from "../../_components/ui";
import { requireStaff } from "../../_lib/guard";

export const metadata: Metadata = { title: "Equipa" };

const select = "min-h-11 rounded-xl border border-gold/30 bg-espresso-low px-3 text-sm text-cream";

export default async function TeamPage() {
  const { actor } = await requireStaff();
  if (!scopeOf(actor, "user:read")) return <Alert kind="error">Não tem permissão para ver a equipa.</Alert>;
  const { members, invitations } = await listTeam(identity(), actor);
  const can = (p: Parameters<typeof scopeOf>[1]) => !!scopeOf(actor, p);
  const assignable = STAFF_ROLES.filter((r) => r !== "OWNER" || actor.role === "OWNER");

  return (
    <>
      <h1 className="font-display text-3xl font-bold text-cream">Equipa</h1>

      {can("user:invite") ? (
        <Section title="Convidar" description="O link é mostrado uma vez para o enviar pelo WhatsApp. Válido 7 dias, uso único.">
          <ActionForm action={inviteAction} className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1"><KeptField label="E-mail" name="email" type="email" inputMode="email" required maxLength={254} /></div>
            <label className="flex flex-col gap-1.5"><span className="text-sm font-semibold text-cream">Papel</span>
              <select name="role" className={select} defaultValue="CONTENT_MANAGER">{assignable.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</select>
            </label>
            <Submit>Criar convite</Submit>
          </ActionForm>
        </Section>
      ) : null}

      {invitations.length > 0 ? (
        <Section title="Convites pendentes">
          <ul className="flex flex-col gap-3">
            {invitations.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gold/15 p-3">
                <span className="flex flex-col text-sm"><span className="break-all text-cream">{i.email}</span><span className="text-on-surface-variant">{ROLE_LABELS[i.role]} · expira {formatDate(i.expiresAt)}</span></span>
                {can("user:invite") ? (
                  <ActionForm action={revokeInvitationAction} className="flex items-center gap-2"><input type="hidden" name="invitationId" value={i.id} /><Submit variant="danger">Revogar</Submit></ActionForm>
                ) : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section title="Membros">
        <ul className="flex flex-col gap-4">
          {members.map((m) => {
            const self = m.userId === actor.userId;
            const managed = !self && (m.role !== "OWNER" || actor.role === "OWNER");
            return (
              <li key={m.membershipId} className="flex flex-col gap-3 rounded-xl border border-gold/15 p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="flex min-w-0 flex-col">
                    <span className="break-words text-cream">{m.name}{self ? " (você)" : ""}</span>
                    <span className="break-all text-xs text-on-surface-variant">{m.email}</span>
                  </span>
                  <span className="text-xs text-on-surface-variant">
                    {ROLE_LABELS[m.role]} · {m.isActive ? "activo" : "desactivado"} · 2FA {m.twoFactorEnabled ? "activo" : "por configurar"} · último acesso {formatDate(m.lastLoginAt)}
                  </span>
                </div>
                {/* Supervisão (ADR-034, Fase 3): só de leitura; a página decide o acesso e regista-o. O titular fica fora (ADR-039). */}
                {!self && m.isActive && isSupervisable(m.role) && can("panel:supervise") ? (
                  <Link href={panelPath(m.role, m.userId)} className="inline-flex min-h-11 items-center self-start text-sm font-semibold text-gold-light underline underline-offset-4">Ver o painel de {m.name}</Link>
                ) : null}
                {managed && m.isActive ? (
                  <div className="flex flex-col gap-3">
                    {can("user:change_role") ? (
                      <ActionForm action={changeRoleAction} className="flex flex-wrap items-end gap-2">
                        <input type="hidden" name="membershipId" value={m.membershipId} />
                        <select name="role" defaultValue={m.role} className={select} aria-label={`Papel de ${m.name}`}>{assignable.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</select>
                        <Submit variant="ghost">Mudar papel</Submit>
                      </ActionForm>
                    ) : null}
                    <div className="flex flex-wrap gap-2">
                      {can("user:update") ? <ActionForm action={issuePasswordLinkAction} className="flex flex-col gap-2"><input type="hidden" name="membershipId" value={m.membershipId} /><Submit variant="ghost">Link de palavra-passe</Submit></ActionForm> : null}
                      {can("session:revoke_any") ? <ActionForm action={revokeSessionsAction} className="flex flex-col gap-2"><input type="hidden" name="membershipId" value={m.membershipId} /><Submit variant="ghost">Terminar sessões</Submit></ActionForm> : null}
                      {can("user:reset_mfa") ? <ActionForm action={resetMfaAction} className="flex flex-col gap-2"><input type="hidden" name="membershipId" value={m.membershipId} /><Submit variant="danger">Repor 2FA</Submit></ActionForm> : null}
                      {can("user:deactivate") ? <ActionForm action={deactivateAction} className="flex flex-col gap-2"><input type="hidden" name="membershipId" value={m.membershipId} /><Submit variant="danger">Desactivar</Submit></ActionForm> : null}
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      </Section>
    </>
  );
}
