// Convite de acesso à Área do Cliente (ADR-036 Fase 3). A equipa gera um código para um contacto de uma empresa
// cliente; a pessoa valida o código, confirma o nome, o NIF (se a empresa ainda não o tiver), escolhe a senha e
// aceita os termos e a política. A conta nasce só com acesso ao portal: nunca com Membership.
import { ForbiddenError, requirePermission, type Actor } from "@/domain/identity/authorization";
import { invitationStatus, normalizeEmail } from "@/domain/identity/auth-policies";
import {
  CLIENT_INVITATION_TTL_SECONDS, formatInviteCode, normalizeInviteCode, normalizePersonName,
} from "@/domain/identity/client-access";
import { checkPassword, PASSWORD_MESSAGES } from "@/domain/identity/password-policy";
import { isTaxId, normalizeTaxId, PRIVACY_VERSION } from "@/domain/content/quote";
import { TERMS_VERSION } from "@/domain/content/terms";
import type { Result } from "@/application/identity/errors";
import { ipKey } from "@/application/identity/limits";
import type { RequestContext } from "@/application/identity/ports";
import { PORTAL_LIMITS } from "./limits";
import { type ClientAuthDeps, type ClientInvitationLookup, InvitationNotPendingError } from "./ports";

/** O que o ecrã mostra depois de validar o código. Nada mais sai da base para quem tem só o código. */
export interface InvitationPreview {
  readonly companyName: string;
  readonly email: string;
  /** A empresa já tem NIF: o campo não aparece. */
  readonly companyHasTaxId: boolean;
}

async function pendingInvitation(deps: ClientAuthDeps, rawCode: string, request: RequestContext): Promise<Result<{ invitation: ClientInvitationLookup }>> {
  const rate = await deps.attempts.hit(`rl:portal:invite:ip:${ipKey(request.ip)}`, PORTAL_LIMITS.invitePerIp.max, PORTAL_LIMITS.invitePerIp.windowSeconds);
  if (!rate.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: rate.retryAfterSeconds };
  const code = normalizeInviteCode(rawCode);
  if (!code) return { ok: false, code: "invalid_token" };
  const invitation = await deps.directory.findInvitation(deps.codes.hash(code));
  if (!invitation || !invitation.clientActive || invitationStatus(invitation, deps.clock.now()) !== "pending") {
    await deps.events.record({ type: "LOGIN_FAILED", success: false, email: invitation?.email ?? null, reason: invitation ? "portal_invite_not_pending" : "portal_invite_unknown" }, request);
    return { ok: false, code: "invalid_token" };
  }
  return { ok: true, invitation };
}

export async function previewInvitation(deps: ClientAuthDeps, rawCode: string, request: RequestContext): Promise<Result<{ preview: InvitationPreview }>> {
  const found = await pendingInvitation(deps, rawCode, request);
  if (!found.ok) return found;
  const { invitation } = found;
  return { ok: true, preview: { companyName: invitation.clientName, email: invitation.email, companyHasTaxId: invitation.clientHasTaxId } };
}

export interface ActivationInput {
  readonly code: string;
  readonly name: string;
  readonly taxId: string;
  readonly password: string;
  readonly acceptTerms: boolean;
}

/** Activa o convite. A sessão abre-se a seguir com a senha (sem «Lembrar»): `signedIn` diz se correu bem. */
export async function activateInvitation(deps: ClientAuthDeps, input: ActivationInput, request: RequestContext): Promise<Result<{ signedIn: boolean; email: string }>> {
  const found = await pendingInvitation(deps, input.code, request);
  if (!found.ok) return found;
  const { invitation } = found;

  const name = normalizePersonName(input.name);
  if (!name) return { ok: false, code: "invalid_input", message: "Indique o seu nome (pelo menos 2 letras)." };
  let taxId: string | null = null;
  if (!invitation.clientHasTaxId && input.taxId.trim()) {
    taxId = normalizeTaxId(input.taxId);
    if (!isTaxId(taxId)) return { ok: false, code: "invalid_input", message: "O NIF tem 10 dígitos (empresa) ou o número do bilhete de identidade (9 dígitos, 2 letras e 3 dígitos)." };
  }
  if (input.password.length > 1024) return { ok: false, code: "weak_password", message: PASSWORD_MESSAGES.too_long };
  const problem = checkPassword(input.password, { email: invitation.email });
  if (problem) return { ok: false, code: "weak_password", message: PASSWORD_MESSAGES[problem] };
  if (!input.acceptTerms) return { ok: false, code: "invalid_input", message: "Para activar o acesso, aceite os Termos de utilização e a Política de privacidade." };

  // Uma conta com este e-mail já existe (da equipa ou de outro convite): não se junta por aqui.
  if (await deps.directory.emailInUse(invitation.email)) {
    await deps.events.record({ type: "LOGIN_FAILED", success: false, email: invitation.email, reason: "portal_invite_email_in_use" }, request);
    return { ok: false, code: "conflict", message: "Já existe uma conta com este e-mail. Entre com a sua palavra-passe ou fale com o seu gestor de conta." };
  }

  const passwordHash = await deps.hasher.hash(input.password);
  let userId: string;
  try {
    ({ userId } = await deps.directory.activateInvitation({
      invitationId: invitation.id, organizationId: invitation.organizationId, clientId: invitation.clientId, email: invitation.email,
      name, passwordHash, taxId, termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION, now: deps.clock.now(),
    }, request));
  } catch (error) {
    if (error instanceof InvitationNotPendingError) return { ok: false, code: "invalid_token" };
    throw error;
  }

  // A conta existe; a entrada a seguir é uma comodidade. Se falhar, a pessoa entra no separador «Entrar».
  try {
    const outcome = await deps.client.signInWithPassword(invitation.email, input.password, false, request.headers);
    if (outcome.status === "signed_in") {
      await deps.directory.touchLastLogin(userId);
      await deps.events.record({ type: "LOGIN_SUCCESS", success: true, userId, email: invitation.email, method: "PASSWORD", reason: "portal_invite_activated" }, request);
      return { ok: true, signedIn: true, email: invitation.email };
    }
  } catch (error) {
    console.error(`[portal] entrada depois do convite: ${error instanceof Error ? error.name : "erro"}`);
  }
  return { ok: true, signedIn: false, email: invitation.email };
}

/**
 * Gerar um convite. Usado pelo ecrã dos clientes no backoffice (src/application/clients/manage-clients.ts), pelo
 * script de desenvolvimento e pelos testes. Precisa de `client:update` com âmbito total: o CLIENT tem «own» e não
 * convida ninguém. O código só aparece aqui, uma vez; na base fica o hash. Um e-mail que já tem conta (da equipa
 * ou de outra empresa) é recusado já aqui: a activação recusá-lo-ia depois, com o convite gasto.
 */
export async function createClientInvitation(
  deps: Pick<ClientAuthDeps, "codes" | "clock" | "directory">,
  actor: Actor,
  input: { clientId: string; email: string },
  request: RequestContext,
): Promise<Result<{ code: string; expiresAt: Date; invitationId: string; clientName: string }>> {
  if (requirePermission(actor, "client:update") !== "all") throw new ForbiddenError("client:update");
  const email = normalizeEmail(input.email);
  if (!email) return { ok: false, code: "invalid_input", message: "Indique um e-mail válido." };
  if (await deps.directory.emailInUse(email)) {
    return { ok: false, code: "conflict", message: "Já existe uma conta com este e-mail. Se é de outra empresa ou da equipa, use outro e-mail para esta pessoa." };
  }
  const { code, hash } = deps.codes.create();
  const expiresAt = new Date(deps.clock.now().getTime() + CLIENT_INVITATION_TTL_SECONDS * 1000);
  const created = await deps.directory.createInvitation(actor, { clientId: input.clientId, email, codeHash: hash, expiresAt }, request);
  if (!created) return { ok: false, code: "not_found" };
  if (created === "busy") return { ok: false, code: "conflict", message: "Acabou de ser criado outro convite para este e-mail. Actualize a página para o ver." };
  return { ok: true, code: formatInviteCode(code), expiresAt, invitationId: created.id, clientName: created.clientName };
}
