import type { Metadata } from "next";
import { listOwnSessions } from "@/application/identity/account";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/domain/identity/password-policy";
import { identity } from "@/infra/identity/container";
import { changePasswordAction, revokeOtherSessionsAction } from "../../actions";
import { ActionForm } from "../../_components/action-form";
import { Submit } from "../../_components/submit";
import { Field, Section, formatDate } from "../../_components/ui";
import { requireStaff } from "../../_lib/guard";
import { requestContext } from "../../_lib/request";

export const metadata: Metadata = { title: "A minha conta" };

export default async function AccountPage() {
  const { session } = await requireStaff();
  const sessions = await listOwnSessions(identity(), (await requestContext()).headers);
  return (
    <>
      <h1 className="font-display text-3xl font-bold text-cream">A minha conta</h1>
      <Section title="Dados">
        <p className="text-sm text-on-surface-variant">{session.user.name} · {session.user.email} · verificação em dois passos activa</p>
      </Section>
      <Section title="Alterar palavra-passe" description="As outras sessões terminam ao alterar.">
        <ActionForm action={changePasswordAction}>
          <Field label="Palavra-passe actual" name="current" type="password" autoComplete="current-password" required maxLength={PASSWORD_MAX} />
          <Field label="Nova palavra-passe" name="password" type="password" autoComplete="new-password" required minLength={PASSWORD_MIN} maxLength={PASSWORD_MAX} />
          <Field label="Repetir a nova palavra-passe" name="confirm" type="password" autoComplete="new-password" required minLength={PASSWORD_MIN} maxLength={PASSWORD_MAX} />
          <Submit>Alterar</Submit>
        </ActionForm>
      </Section>
      <Section title="Sessões activas" description="Sessões expiram após 8 h sem uso e, no máximo, 12 h depois de entrar.">
        <ul className="flex flex-col gap-2 text-sm">
          {sessions.map((s) => (
            <li key={s.id} className="rounded-xl border border-gold/15 p-3">
              <span className="text-cream">{s.current ? "Esta sessão" : "Outra sessão"}</span>
              <span className="block text-xs text-on-surface-variant">Início {formatDate(s.createdAt)} · IP {s.ipAddress ?? "—"} · {s.userAgent?.slice(0, 80) ?? "—"}</span>
            </li>
          ))}
        </ul>
        {sessions.length > 1 ? <form action={revokeOtherSessionsAction}><Submit variant="ghost">Terminar as outras sessões</Submit></form> : null}
      </Section>
    </>
  );
}
