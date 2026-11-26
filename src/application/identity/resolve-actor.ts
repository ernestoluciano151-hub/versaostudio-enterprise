// O actor de cada pedido (ADR-014 §2.6): sessão válida + utilizador activo + membership activa na
// organização da sessão. Tudo lido no servidor; nada vem do cookie além do token opaco.
import type { Actor } from "@/domain/identity/authorization";
import { sessionWithinAbsoluteLifetime } from "@/domain/identity/auth-policies";
import type { StaffRole } from "@/domain/identity/permissions";
import type { AuthGateway, Clock, IdentityStore, MembershipView, SessionInfo } from "./ports";

export type ActorResolution =
  | { readonly status: "anonymous" }
  | { readonly status: "no_access"; readonly session: SessionInfo }
  | { readonly status: "choose_organization"; readonly session: SessionInfo; readonly options: readonly MembershipView[] }
  | { readonly status: "mfa_setup"; readonly session: SessionInfo; readonly actor: Actor; readonly organizationName: string }
  | { readonly status: "ok"; readonly session: SessionInfo; readonly actor: Actor; readonly organizationName: string };

export interface ResolveDeps {
  readonly gateway: AuthGateway;
  readonly store: IdentityStore;
  readonly clock: Clock;
}

const isStaff = (m: MembershipView): m is MembershipView & { role: StaffRole } => m.isActive && m.role !== "CLIENT";

/** read.refresh: false para perguntas automáticas (o sinal dos painéis, ADR-038): não prolongam a sessão. */
export async function resolveActor(deps: ResolveDeps, headers: Headers, read: { readonly refresh?: boolean } = {}): Promise<ActorResolution> {
  const session = await deps.gateway.getSession(headers, read);
  if (!session) return { status: "anonymous" };

  // Limite absoluto de 12 h e utilizador desactivado: a sessão acaba aqui, não só no ecrã.
  if (!sessionWithinAbsoluteLifetime(session.createdAt, deps.clock.now()) || session.user.deletedAt) {
    await deps.gateway.signOut(headers);
    return { status: "anonymous" };
  }

  const options = (await deps.store.memberships(session.userId)).filter(isStaff);
  if (options.length === 0) return { status: "no_access", session };

  let membership = options.find((m) => m.organizationId === session.activeOrganizationId);
  if (!membership) {
    if (options.length > 1) return { status: "choose_organization", session, options };
    membership = options[0]!;
    await deps.store.setActiveOrganization(session.sessionId, membership.organizationId);
  }

  const actor: Actor = {
    userId: session.userId,
    organizationId: membership.organizationId,
    role: membership.role,
    grants: membership.grantedPermissions,
  };
  // Invariante: equipa ⇒ 2FA activo. Sem ele, só a página de configuração (ADR-014 §2.4).
  if (!session.user.twoFactorEnabled) return { status: "mfa_setup", session, actor, organizationName: membership.organizationName };
  return { status: "ok", session, actor, organizationName: membership.organizationName };
}

/** Escolher a organização activa: só uma onde o utilizador é membro activo da equipa. */
export async function selectOrganization(deps: ResolveDeps, headers: Headers, organizationId: string): Promise<boolean> {
  const session = await deps.gateway.getSession(headers);
  if (!session) return false;
  const allowed = (await deps.store.memberships(session.userId)).filter(isStaff).some((m) => m.organizationId === organizationId);
  if (!allowed) return false;
  await deps.store.setActiveOrganization(session.sessionId, organizationId);
  return true;
}
