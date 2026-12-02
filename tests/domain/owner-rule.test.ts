import { describe, expect, it } from "vitest";
import {
  LastOwnerError,
  UnknownMemberError,
  assertKeepsActiveOwner,
  countActiveOwners,
  type MemberState,
} from "@/domain/identity/owner-rule";

const member = (userId: string, role: MemberState["role"], extra: Partial<MemberState> = {}): MemberState => ({
  userId, role, isActive: true, userActive: true, ...extra,
});

const oneOwner = [member("ana", "OWNER"), member("rui", "ADMIN"), member("eva", "FINANCE_MANAGER")];
const twoOwners = [member("ana", "OWNER"), member("rui", "OWNER")];

describe("pelo menos um OWNER activo", () => {
  it("conta só OWNER com membership activa e utilizador activo", () => {
    expect(countActiveOwners([
      member("a", "OWNER"),
      member("b", "OWNER", { isActive: false }),
      member("c", "OWNER", { userActive: false }),
      member("d", "ADMIN"),
    ])).toBe(1);
  });

  it("criação: uma organização nova começa com o seu OWNER", () => {
    expect(() => assertKeepsActiveOwner([], [{ kind: "add", userId: "ana", role: "OWNER" }])).not.toThrow();
    expect(() => assertKeepsActiveOwner([], [{ kind: "add", userId: "ana", role: "ADMIN" }])).toThrow(LastOwnerError);
  });

  it.each([
    ["despromover", { kind: "changeRole", userId: "ana", role: "ADMIN" }],
    ["desactivar a membership", { kind: "deactivate", userId: "ana" }],
    ["desactivar o utilizador", { kind: "deactivateUser", userId: "ana" }],
    ["remover", { kind: "remove", userId: "ana" }],
  ] as const)("o único OWNER não pode %s", (_label, change) => {
    expect(() => assertKeepsActiveOwner(oneOwner, [change])).toThrow(LastOwnerError);
  });

  it.each([
    ["despromover", { kind: "changeRole", userId: "ana", role: "ADMIN" }],
    ["desactivar", { kind: "deactivate", userId: "ana" }],
    ["remover", { kind: "remove", userId: "ana" }],
  ] as const)("com dois OWNER, um pode %s", (_label, change) => {
    expect(countActiveOwners(assertKeepsActiveOwner(twoOwners, [change]))).toBe(1);
  });

  it("trocar de OWNER numa só operação: promover primeiro, despromover depois", () => {
    const after = assertKeepsActiveOwner(oneOwner, [
      { kind: "changeRole", userId: "rui", role: "OWNER" },
      { kind: "changeRole", userId: "ana", role: "ADMIN" },
    ]);
    expect(after.filter((m) => m.role === "OWNER").map((m) => m.userId)).toEqual(["rui"]);
  });

  it("o resultado conta, não a ordem intermédia", () => {
    // Despromover primeiro e promover depois também termina com um OWNER: a base verifica no COMMIT.
    expect(() => assertKeepsActiveOwner(oneOwner, [
      { kind: "changeRole", userId: "ana", role: "ADMIN" },
      { kind: "changeRole", userId: "rui", role: "OWNER" },
    ])).not.toThrow();
  });

  it("reactivar um OWNER desactivado repõe a regra", () => {
    const state = [member("ana", "OWNER", { isActive: false }), member("rui", "OWNER")];
    expect(() => assertKeepsActiveOwner(state, [{ kind: "remove", userId: "rui" }])).toThrow(LastOwnerError);
    expect(() => assertKeepsActiveOwner(state, [{ kind: "reactivate", userId: "ana" }, { kind: "remove", userId: "rui" }])).not.toThrow();
  });

  it("alterações a quem não é membro e membros duplicados são recusados", () => {
    expect(() => assertKeepsActiveOwner(oneOwner, [{ kind: "deactivate", userId: "zé" }])).toThrow(UnknownMemberError);
    expect(() => assertKeepsActiveOwner(oneOwner, [{ kind: "add", userId: "ana", role: "CONTENT_MANAGER" }])).toThrow(/já é membro/);
  });

  it("outros membros mudam sem restrição", () => {
    expect(() => assertKeepsActiveOwner(oneOwner, [{ kind: "remove", userId: "eva" }, { kind: "deactivate", userId: "rui" }])).not.toThrow();
  });
});
