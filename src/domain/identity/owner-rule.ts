// Uma organização tem sempre pelo menos um OWNER activo (ADR-013 §3). O domínio recusa a
// alteração antes de chegar à base, com uma mensagem útil; a base volta a verificar no COMMIT,
// para o caso de um caminho que não passe por aqui.

export type StaffRole =
  | "OWNER" | "ADMIN" | "FINANCE_MANAGER" | "PRODUCER" | "PHOTOGRAPHER" | "VIDEOGRAPHER"
  | "EDITOR" | "CONTENT_MANAGER" | "SALES" | "STAFF";

export interface MemberState {
  readonly userId: string;
  readonly role: StaffRole;
  /** Membership.isActive */
  readonly isActive: boolean;
  /** User.deletedAt === null */
  readonly userActive: boolean;
}

export type MembershipChange =
  | { readonly kind: "add"; readonly userId: string; readonly role: StaffRole }
  | { readonly kind: "changeRole"; readonly userId: string; readonly role: StaffRole }
  | { readonly kind: "deactivate"; readonly userId: string }
  | { readonly kind: "reactivate"; readonly userId: string }
  | { readonly kind: "remove"; readonly userId: string }
  | { readonly kind: "deactivateUser"; readonly userId: string };

export class LastOwnerError extends Error {
  constructor() {
    super("A organização tem de manter pelo menos um OWNER activo. Nomeie outro OWNER antes desta alteração.");
    this.name = "LastOwnerError";
  }
}

export class UnknownMemberError extends Error {
  constructor(userId: string) {
    super(`O utilizador ${userId} não é membro desta organização.`);
    this.name = "UnknownMemberError";
  }
}

const isActiveOwner = (m: MemberState): boolean => m.role === "OWNER" && m.isActive && m.userActive;

export function countActiveOwners(members: readonly MemberState[]): number {
  return members.filter(isActiveOwner).length;
}

/** Estado dos membros depois das alterações, aplicadas por ordem. */
export function applyChanges(members: readonly MemberState[], changes: readonly MembershipChange[]): MemberState[] {
  let next = [...members];
  for (const change of changes) {
    const exists = next.some((m) => m.userId === change.userId);
    if (change.kind === "add") {
      if (exists) throw new Error(`O utilizador ${change.userId} já é membro desta organização.`);
      next.push({ userId: change.userId, role: change.role, isActive: true, userActive: true });
      continue;
    }
    if (!exists) throw new UnknownMemberError(change.userId);
    if (change.kind === "remove") {
      next = next.filter((m) => m.userId !== change.userId);
      continue;
    }
    next = next.map((m) => {
      if (m.userId !== change.userId) return m;
      switch (change.kind) {
        case "changeRole":
          return { ...m, role: change.role };
        case "deactivate":
          return { ...m, isActive: false };
        case "reactivate":
          return { ...m, isActive: true };
        case "deactivateUser":
          return { ...m, userActive: false };
      }
    });
  }
  return next;
}

/** Lança LastOwnerError se, depois das alterações, não restar nenhum OWNER activo. */
export function assertKeepsActiveOwner(members: readonly MemberState[], changes: readonly MembershipChange[]): MemberState[] {
  const next = applyChanges(members, changes);
  if (countActiveOwners(next) === 0) throw new LastOwnerError();
  return next;
}
