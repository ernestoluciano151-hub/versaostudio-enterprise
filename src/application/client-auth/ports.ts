// Portas da entrada do cliente (ADR-042 Fase 3). A sessão, as senhas e o segundo passo são os do Better Auth,
// os mesmos da equipa (ADR-014); estas portas acrescentam só o que o portal precisa. Nada aqui conhece Better
// Auth, Prisma, Redis nem o Resend.
import type { Actor } from "@/domain/identity/authorization";
import type {
  AttemptStore, AuthEventLog, AuthGateway, Clock, PasswordHasher, RequestContext, SecondFactorOutcome,
} from "@/application/identity/ports";

/** Uma conta vista pelo portal. `isStaff`: tem alguma Membership (activa ou não) — nunca entra como cliente. */
export interface ClientAccount {
  readonly userId: string;
  readonly email: string;
  readonly name: string;
  readonly deletedAt: Date | null;
  readonly twoFactorEnabled: boolean;
  readonly isStaff: boolean;
  /** Tem pelo menos uma ligação ClientUser a uma Client não apagada. */
  readonly hasPortalAccess: boolean;
}

/** Empresa cliente a que o utilizador tem acesso (a principal primeiro, depois a mais antiga). */
export interface ClientPortalLink {
  readonly organizationId: string;
  readonly clientId: string;
  readonly clientName: string;
  readonly isPrimary: boolean;
}

export interface ClientInvitationLookup {
  readonly id: string;
  readonly organizationId: string;
  readonly clientId: string;
  readonly clientName: string;
  readonly clientHasTaxId: boolean;
  readonly clientActive: boolean;
  readonly email: string;
  readonly expiresAt: Date;
  readonly acceptedAt: Date | null;
  readonly revokedAt: Date | null;
}

export interface ActivateInvitationInput {
  readonly invitationId: string;
  readonly organizationId: string;
  readonly clientId: string;
  readonly email: string;
  readonly name: string;
  readonly passwordHash: string;
  /** NIF declarado na activação: só se grava se a Client ainda não tiver. */
  readonly taxId: string | null;
  readonly termsVersion: string;
  readonly privacyVersion: string;
  readonly now: Date;
}

/** O convite já não estava pendente quando a activação o tentou marcar (dois pedidos em paralelo, expirou). */
export class InvitationNotPendingError extends Error {
  constructor() {
    super("invitation_not_pending");
    this.name = "InvitationNotPendingError";
  }
}

/** Contas, ligações e convites do portal (Postgres). */
export interface ClientDirectory {
  accountByEmail(email: string): Promise<ClientAccount | null>;
  accountById(userId: string): Promise<ClientAccount | null>;
  /** Por pedido: tem Membership? e as empresas do portal. */
  portalAccess(userId: string): Promise<{ readonly isStaff: boolean; readonly links: readonly ClientPortalLink[] }>;
  emailInUse(email: string): Promise<boolean>;
  touchLastLogin(userId: string): Promise<void>;
  findInvitation(codeHash: string): Promise<ClientInvitationLookup | null>;
  /** User + conta com a senha + ClientUser + convite aceite + AuditLog, numa transacção. */
  activateInvitation(input: ActivateInvitationInput, request: RequestContext): Promise<{ readonly userId: string }>;
  /**
   * Convite novo para um contacto de uma Client da organização do actor. Revoga, na mesma transacção, o convite em
   * aberto que houver para a mesma empresa e e-mail (migração 019: só um em aberto). null = a Client não existe ou
   * foi apagada; "busy" = outro convite para a mesma empresa e e-mail foi criado ao mesmo tempo (o índice recusou).
   */
  createInvitation(actor: Actor, input: { clientId: string; email: string; codeHash: string; expiresAt: Date }, request: RequestContext): Promise<{ readonly id: string; readonly clientName: string } | null | "busy">;
}

/** O que o portal pede à biblioteca, além da porta da equipa (sessão, sair, links de senha). */
export interface ClientAuthGateway {
  /**
   * Entrar com senha. `remember` false: o cookie acaba ao fechar o browser. Com 2FA, devolve os cabeçalhos do
   * pedido já com o cookie do desafio, para pedir o código na mesma acção.
   */
  signInWithPassword(email: string, password: string, remember: boolean, headers: Headers):
    Promise<{ status: "signed_in"; userId: string } | { status: "mfa_required"; headers: Headers } | { status: "invalid" }>;
  /** Gera o código do segundo passo do desafio em curso e devolve-o com o dono. null = sem desafio válido. */
  createSecondFactorCode(headers: Headers): Promise<{ userId: string; code: string } | null>;
  verifySecondFactorCode(code: string, headers: Headers): Promise<SecondFactorOutcome>;
  /** Código de acesso sem senha (6 dígitos, 10 min, guardado com hash). */
  createAccessCode(email: string): Promise<string>;
  signInWithAccessCode(email: string, code: string, headers: Headers): Promise<{ status: "signed_in"; userId: string } | { status: "invalid" }>;
  /** Ligar (código por e-mail) ou desligar o segundo passo da sessão actual, com a palavra-passe. false = senha errada. */
  setEmailSecondStep(enabled: boolean, password: string, headers: Headers): Promise<boolean>;
}

export interface ClientEmailSender {
  readonly configured: boolean;
  sendAccessCode(to: string, code: string): Promise<void>;
  sendSecondFactorCode(to: string, code: string): Promise<void>;
  sendPasswordReset(to: string, link: string): Promise<void>;
}

/** Envio por WhatsApp: ainda não existe (ADR-042 D6). TODO: ligar quando houver fornecedor aprovado. */
export interface WhatsAppSender {
  readonly configured: boolean;
}

export interface InviteCodeFactory {
  /** Código novo (12 símbolos do alfabeto, sem hífenes) e o seu SHA-256 em hexadecimal. */
  create(): { code: string; hash: string };
  hash(normalizedCode: string): string;
}

export interface ClientAuthDeps {
  /** A porta da equipa: sessão, sair, token de senha. */
  readonly gateway: AuthGateway;
  readonly client: ClientAuthGateway;
  readonly attempts: AttemptStore;
  readonly events: AuthEventLog;
  readonly directory: ClientDirectory;
  readonly email: ClientEmailSender;
  readonly whatsapp: WhatsAppSender;
  readonly codes: InviteCodeFactory;
  readonly hasher: PasswordHasher;
  readonly clock: Clock;
}

/** Pode entrar no portal: activo, sem Membership e com uma empresa cliente. */
export function isPortalAccount(account: ClientAccount | null): account is ClientAccount {
  return !!account && !account.deletedAt && !account.isStaff && account.hasPortalAccess;
}
