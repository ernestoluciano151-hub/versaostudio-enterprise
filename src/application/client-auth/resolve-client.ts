// O actor da Área do Cliente, a cada pedido (ADR-042 D2 e Fase 3): sessão válida → utilizador activo → sem
// Membership → ligação ClientUser a uma Client não apagada. Tudo lido no servidor; do cookie só vem o token.
// O papel é sempre CLIENT e as permissões são as do rbac.md para CLIENT (âmbito «own»): quem filtra pela empresa
// é cada caso de uso, com organizationId e clientId no where.
import type { Actor } from "@/domain/identity/authorization";
import { sessionWithinAbsoluteLifetime } from "@/domain/identity/auth-policies";
import { CLIENT_SESSION_ABSOLUTE_SECONDS } from "@/domain/identity/client-access";
import type { AuthGateway, Clock, SessionInfo } from "@/application/identity/ports";
import type { ClientDirectory } from "./ports";

/** O actor do portal leva a empresa cliente; nunca vem do pedido. */
export interface ClientActor extends Actor {
  readonly role: "CLIENT";
  readonly clientId: string;
}

export type ClientResolution =
  | { readonly status: "anonymous" }
  /** Sessão válida, mas não é do portal (equipa, ou sem empresa cliente activa). */
  | { readonly status: "not_client"; readonly session: SessionInfo }
  | { readonly status: "ok"; readonly session: SessionInfo; readonly actor: ClientActor; readonly clientName: string };

export interface ResolveClientDeps {
  readonly gateway: AuthGateway;
  readonly directory: ClientDirectory;
  readonly clock: Clock;
}

/** read.refresh: false para perguntas automáticas (o sinal da Área do Cliente, ADR-048 §3.5): não prolongam a sessão. */
export async function resolveClientActor(deps: ResolveClientDeps, headers: Headers, read: { readonly refresh?: boolean } = {}): Promise<ClientResolution> {
  const session = await deps.gateway.getSession(headers, read);
  if (!session) return { status: "anonymous" };

  // 30 dias no máximo, e utilizador desactivado: a sessão acaba aqui, não só no ecrã.
  if (!sessionWithinAbsoluteLifetime(session.createdAt, deps.clock.now(), CLIENT_SESSION_ABSOLUTE_SECONDS) || session.user.deletedAt) {
    await deps.gateway.signOut(headers);
    return { status: "anonymous" };
  }

  const access = await deps.directory.portalAccess(session.userId);
  // Uma conta da equipa nunca é cliente, mesmo que alguém a ligue a uma Client por engano.
  if (access.isStaff) return { status: "not_client", session };
  const link = access.links[0];
  if (!link) return { status: "not_client", session };

  const actor: ClientActor = { userId: session.userId, organizationId: link.organizationId, role: "CLIENT", grants: [], clientId: link.clientId };
  return { status: "ok", session, actor, clientName: link.clientName };
}
