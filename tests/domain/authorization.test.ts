import { describe, expect, it } from "vitest";
import {
  ForbiddenError, assertCanAssignRole, assertCanGrant, assertCanManageMember, effectivePermissions, requirePermission, scopeOf,
} from "@/domain/identity/authorization";
import { STAFF_ROLES } from "@/domain/identity/permissions";

const actor = (role: Parameters<typeof scopeOf>[0]["role"], grants: Parameters<typeof scopeOf>[0]["grants"] = []) => ({ userId: "u1", role, grants });

describe("requirePermission", () => {
  it("devolve o âmbito quando o papel tem a permissão", () => {
    expect(requirePermission(actor("OWNER"), "org:delete")).toBe("all");
    expect(requirePermission(actor("CONTENT_MANAGER"), "booking:read")).toBe("own");
  });

  it("lança ForbiddenError (403) quando não tem; nunca devolve falso", () => {
    expect(() => requirePermission(actor("CONTENT_MANAGER"), "payment:override")).toThrow(ForbiddenError);
    try { requirePermission(actor("ADMIN"), "payment:override"); } catch (error) { expect((error as ForbiddenError).status).toBe(403); }
  });

  it("ADMIN não tem as permissões financeiras críticas (separação de funções)", () => {
    for (const p of ["payment:override", "payment:refund", "invoice:void"] as const) expect(() => requirePermission(actor("ADMIN"), p)).toThrow(ForbiddenError);
  });

  it("uma concessão acrescenta com âmbito total e não retira nada", () => {
    expect(scopeOf(actor("CONTENT_MANAGER", ["ledger:read"]), "ledger:read")).toBe("all");
    expect(scopeOf(actor("CONTENT_MANAGER", ["booking:read"]), "booking:read")).toBe("all");
    expect(scopeOf(actor("OWNER", []), "org:delete")).toBe("all");
  });

  it("effectivePermissions junta papel e concessões (só para a UI)", () => {
    const map = effectivePermissions(actor("CONTENT_MANAGER", ["audit:read"]));
    expect(map.get("audit:read")).toBe("all");
    expect(map.has("org:delete")).toBe(false);
  });
});

describe("gestão de papéis (ADR-014 §2.7)", () => {
  it("só um OWNER atribui o papel OWNER", () => {
    expect(() => assertCanAssignRole(actor("ADMIN"), "OWNER")).toThrow(ForbiddenError);
    expect(() => assertCanAssignRole(actor("OWNER"), "OWNER")).not.toThrow();
    for (const role of STAFF_ROLES.filter((r) => r !== "OWNER")) expect(() => assertCanAssignRole(actor("ADMIN"), role)).not.toThrow();
  });

  it("ninguém gere o próprio papel ou conta", () => {
    expect(() => assertCanManageMember({ userId: "u1", role: "OWNER" }, { userId: "u1", role: "OWNER" })).toThrow(ForbiddenError);
  });

  it("um ADMIN não mexe num OWNER; um OWNER mexe noutro OWNER", () => {
    expect(() => assertCanManageMember({ userId: "a", role: "ADMIN" }, { userId: "b", role: "OWNER" })).toThrow(ForbiddenError);
    expect(() => assertCanManageMember({ userId: "a", role: "OWNER" }, { userId: "b", role: "OWNER" })).not.toThrow();
    expect(() => assertCanManageMember({ userId: "a", role: "ADMIN" }, { userId: "b", role: "PRODUCER" })).not.toThrow();
  });

  it("só se concede o que se tem com âmbito total", () => {
    expect(() => assertCanGrant(actor("ADMIN"), ["payment:override"])).toThrow(ForbiddenError);
    expect(() => assertCanGrant(actor("CONTENT_MANAGER"), ["booking:read"])).toThrow(ForbiddenError); // só tem "own"
    expect(() => assertCanGrant(actor("ADMIN"), ["lead:read", "client:read"])).not.toThrow();
  });
});
