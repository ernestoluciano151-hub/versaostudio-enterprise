"use server";
// Server actions do backoffice. Só traduzem formulários ↔ casos de uso; as regras estão em
// src/application/identity e src/domain/identity. O Next valida a origem de cada action (CSRF).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { renderSVG } from "uqr";
import * as account from "@/application/identity/account";
import { failureMessage } from "@/application/identity/errors";
import * as members from "@/application/identity/members";
import { selectOrganization } from "@/application/identity/resolve-actor";
import * as auth from "@/application/identity/sign-in";
import { serverEnv } from "@/infra/config/env";
import { identity } from "@/infra/identity/container";
import { formatDate } from "./_components/ui";
import { type FormState, text } from "./_lib/form";
import { requireStaff } from "./_lib/guard";
import { requestContext } from "./_lib/request";

const link = (path: string, token: string) => `${serverEnv().APP_URL}${path}?token=${encodeURIComponent(token)}`;

function passwordsMatch(form: FormData): string | null {
  return text(form, "password", 1024) === text(form, "confirm", 1024) ? null : "As duas palavras-passe não coincidem.";
}

// ── Entrar ───────────────────────────────────────────────────────────────────────────────────
export async function signInAction(_: FormState, form: FormData): Promise<FormState> {
  const email = text(form, "email", 254);
  const result = await auth.signIn(identity(), { email, password: text(form, "password", 1024) }, await requestContext());
  if (!result.ok) return { error: failureMessage(result), kept: { email } };
  redirect(result.next === "mfa" ? "/admin/entrar/verificar" : "/admin");
}

export async function verifySecondFactorAction(_: FormState, form: FormData): Promise<FormState> {
  const kind = text(form, "kind") === "backup" ? "backup" : "totp";
  const result = await auth.verifySecondFactor(identity(), { kind, code: text(form, "code", 64) }, await requestContext());
  if (!result.ok) return { error: failureMessage(result) };
  redirect("/admin");
}

export async function signOutAction(): Promise<void> {
  await account.signOut(identity(), await requestContext());
  redirect("/admin/entrar");
}

// ── Palavra-passe ────────────────────────────────────────────────────────────────────────────
export async function requestResetAction(_: FormState, form: FormData): Promise<FormState> {
  const result = await account.requestPasswordReset(identity(), text(form, "email", 254), await requestContext(), (t) => link("/admin/redefinir-palavra-passe", t));
  if (!result.ok) return { error: failureMessage(result) };
  return { success: "Se o e-mail pertencer a uma conta activa, receberá um link para definir uma nova palavra-passe." };
}

export async function resetPasswordAction(_: FormState, form: FormData): Promise<FormState> {
  const mismatch = passwordsMatch(form);
  if (mismatch) return { error: mismatch };
  const result = await account.resetPassword(identity(), { token: text(form, "token", 256), password: text(form, "password", 1024) }, await requestContext());
  if (!result.ok) return { error: failureMessage(result) };
  return { success: "Palavra-passe definida. Todas as sessões anteriores foram terminadas. Já pode entrar." };
}

export async function changePasswordAction(_: FormState, form: FormData): Promise<FormState> {
  await requireStaff();
  const mismatch = passwordsMatch(form);
  if (mismatch) return { error: mismatch };
  const result = await account.changePassword(identity(), { current: text(form, "current", 1024), next: text(form, "password", 1024) }, await requestContext());
  if (!result.ok) return { error: failureMessage(result) };
  revalidatePath("/admin/conta");
  return { success: "Palavra-passe alterada. As outras sessões foram terminadas." };
}

// ── MFA ──────────────────────────────────────────────────────────────────────────────────────
export async function startMfaAction(_: FormState, form: FormData): Promise<FormState> {
  const result = await account.startMfaEnrollment(identity(), text(form, "password", 1024), await requestContext());
  if (!result.ok) return { error: failureMessage(result) };
  return { totpUri: result.totpUri, qrSvg: renderSVG(result.totpUri, { border: 2 }), backupCodes: result.backupCodes };
}

export async function confirmMfaAction(_: FormState, form: FormData): Promise<FormState> {
  const result = await account.confirmMfaEnrollment(identity(), text(form, "code", 16), await requestContext());
  if (!result.ok) return { error: failureMessage(result) };
  redirect("/admin");
}

// ── Organização e sessões ────────────────────────────────────────────────────────────────────
export async function chooseOrganizationAction(form: FormData): Promise<void> {
  const ok = await selectOrganization(identity(), (await requestContext()).headers, text(form, "organizationId", 64));
  redirect(ok ? "/admin" : "/admin/organizacao");
}

export async function revokeOtherSessionsAction(): Promise<void> {
  await requireStaff();
  await account.revokeOtherSessions(identity(), await requestContext());
  revalidatePath("/admin/conta");
}

// ── Convites ─────────────────────────────────────────────────────────────────────────────────
export async function acceptInvitationAction(_: FormState, form: FormData): Promise<FormState> {
  if (text(form, "existing") !== "1") {
    const mismatch = passwordsMatch(form);
    if (mismatch) return { error: mismatch };
  }
  const result = await members.acceptInvitation(identity(), { token: text(form, "token", 256), name: text(form, "name", 200), password: text(form, "password", 1024) }, await requestContext());
  if (!result.ok) return { error: failureMessage(result) };
  return { success: "Convite aceite. Entre com o seu e-mail e palavra-passe; a seguir vai configurar a verificação em dois passos." };
}

// ── Equipa (camada 3: requirePermission dentro de cada caso de uso) ─────────────────────────
async function teamAction<T extends { ok: boolean }>(run: (actor: Awaited<ReturnType<typeof requireStaff>>["actor"]) => Promise<T>) {
  const { actor } = await requireStaff();
  const result = await run(actor);
  revalidatePath("/admin/equipa");
  return result;
}

export async function inviteAction(_: FormState, form: FormData): Promise<FormState> {
  const request = await requestContext();
  const email = text(form, "email", 254);
  const result = await teamAction((actor) => members.inviteMember(identity(), actor, { email, role: text(form, "role", 32) }, request));
  if (!result.ok) return { error: failureMessage(result), kept: { email } };
  return { success: "Convite criado.", secretLink: link("/admin/convite", result.token), expiresAt: formatDate(result.expiresAt) };
}

export async function revokeInvitationAction(_: FormState, form: FormData): Promise<FormState> {
  const request = await requestContext();
  const result = await teamAction((actor) => members.revokeInvitation(identity(), actor, text(form, "invitationId", 64), request));
  return result.ok ? { success: "Convite revogado." } : { error: failureMessage(result) };
}

export async function changeRoleAction(_: FormState, form: FormData): Promise<FormState> {
  const request = await requestContext();
  const result = await teamAction((actor) => members.changeMemberRole(identity(), actor, { membershipId: text(form, "membershipId", 64), role: text(form, "role", 32) }, request));
  return result.ok ? { success: "Papel alterado. As sessões dessa pessoa foram terminadas." } : { error: failureMessage(result) };
}

export async function deactivateAction(_: FormState, form: FormData): Promise<FormState> {
  const request = await requestContext();
  const result = await teamAction((actor) => members.deactivateMember(identity(), actor, text(form, "membershipId", 64), request));
  return result.ok ? { success: "Membro desactivado e sessões terminadas." } : { error: failureMessage(result) };
}

export async function issuePasswordLinkAction(_: FormState, form: FormData): Promise<FormState> {
  const request = await requestContext();
  const result = await teamAction((actor) => members.issuePasswordLink(identity(), actor, text(form, "membershipId", 64), request));
  if (!result.ok) return { error: failureMessage(result) };
  return { success: "Link de palavra-passe criado.", secretLink: link("/admin/redefinir-palavra-passe", result.token), expiresAt: formatDate(result.expiresAt) };
}

export async function resetMfaAction(_: FormState, form: FormData): Promise<FormState> {
  const request = await requestContext();
  const result = await teamAction((actor) => members.resetMemberMfa(identity(), actor, text(form, "membershipId", 64), request));
  return result.ok ? { success: "Verificação em dois passos reposta. A pessoa configura-a de novo no próximo acesso." } : { error: failureMessage(result) };
}

export async function revokeSessionsAction(_: FormState, form: FormData): Promise<FormState> {
  const request = await requestContext();
  const result = await teamAction((actor) => members.revokeMemberSessions(identity(), actor, text(form, "membershipId", 64), request));
  return result.ok ? { success: `${result.revoked} sessão(ões) terminada(s).` } : { error: failureMessage(result) };
}
