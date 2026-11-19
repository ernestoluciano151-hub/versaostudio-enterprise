// Autorização (docs/security/rbac.md §6, camada 3). `requirePermission` é a ÚNICA função que
// decide se um actor pode fazer uma acção (CLAUDE.md regra 10): lança, não devolve booleano.
// A posse ("own") não se decide aqui: o caso de uso filtra a query por organização e por
// atribuição, e devolve 404 quando o registo não é do actor (rbac.md §7).
import { ROLE_PERMISSIONS, STAFF_ROLES, type Permission, type Role, type Scope, type StaffRole } from "./permissions";

/** Quem está a pedir. Construído no servidor a cada pedido, nunca a partir do cliente. */
export interface Actor {
  readonly userId: string;
  readonly organizationId: string;
  readonly role: Role;
  /** Concessões pontuais (Membership.grantedPermissions): só acrescentam. */
  readonly grants: readonly Permission[];
}

export class ForbiddenError extends Error {
  readonly status = 403;
  constructor(readonly permission: Permission | "role-management") {
    super("Não tem permissão para esta acção.");
    this.name = "ForbiddenError";
  }
}

/** Âmbito efectivo de uma permissão: papel ∪ concessões. Uma concessão dá âmbito total. */
export function scopeOf(actor: Pick<Actor, "role" | "grants">, permission: Permission): Scope | null {
  if (actor.grants.includes(permission)) return "all";
  return ROLE_PERMISSIONS[actor.role][permission] ?? null;
}

/**
 * Autoriza ou lança ForbiddenError. Devolve o âmbito: com "own", o chamador TEM de restringir a
 * operação aos registos próprios ou atribuídos.
 */
export function requirePermission(actor: Pick<Actor, "role" | "grants">, permission: Permission): Scope {
  const scope = scopeOf(actor, permission);
  if (!scope) throw new ForbiddenError(permission);
  return scope;
}

/**
 * Equipa ou cliente do portal. Decide regras de negócio que a matriz não cobre (o bloqueio pelo saldo
 * só se aplica a clientes, ADR-016 §2.8); nunca autoriza nada sozinho.
 */
export function audienceOf(actor: Pick<Actor, "role">): "team" | "client" {
  return (STAFF_ROLES as readonly Role[]).includes(actor.role) ? "team" : "client";
}

/** Todas as permissões efectivas (para a UI esconder o que não se pode usar; não protege nada). */
export function effectivePermissions(actor: Pick<Actor, "role" | "grants">): ReadonlyMap<Permission, Scope> {
  const result = new Map<Permission, Scope>(Object.entries(ROLE_PERMISSIONS[actor.role]) as [Permission, Scope][]);
  for (const grant of actor.grants) result.set(grant, "all");
  return result;
}

// ── Gestão de papéis (ADR-014 §2.7) ───────────────────────────────────────────────────────────
// Além da permissão (user:invite / user:change_role / user:deactivate), estas regras impedem a
// escalada: só um OWNER cria ou mexe num OWNER, ninguém altera o próprio papel, e uma concessão
// só pode dar o que quem a concede já tem com âmbito total.

/** Pode `actor` atribuir `role` a alguém (convite ou mudança de papel)? */
export function assertCanAssignRole(actor: Pick<Actor, "role" | "grants">, role: StaffRole): void {
  if (role === "OWNER" && actor.role !== "OWNER") throw new ForbiddenError("role-management");
}

/** Pode `actor` alterar o papel, desactivar ou mexer nas sessões do membro `target`? */
export function assertCanManageMember(
  actor: Pick<Actor, "userId" | "role">,
  target: { readonly userId: string; readonly role: StaffRole },
): void {
  if (actor.userId === target.userId) throw new ForbiddenError("role-management");
  if (target.role === "OWNER" && actor.role !== "OWNER") throw new ForbiddenError("role-management");
}

/** Pode `actor` conceder estas permissões? Só as que ele próprio tem com âmbito total. */
export function assertCanGrant(actor: Pick<Actor, "role" | "grants">, grants: readonly Permission[]): void {
  for (const permission of grants) {
    if (scopeOf(actor, permission) !== "all") throw new ForbiddenError(permission);
  }
}
