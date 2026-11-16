import { describe, expect, it } from "vitest";
import { PASSWORD_MAX, PASSWORD_MIN, checkPassword, normalizeForCheck } from "@/domain/identity/password-policy";
import {
  INVITATION_TTL_SECONDS, STAFF_SESSION_ABSOLUTE_SECONDS, invitationStatus, lockoutSeconds, normalizeEmail, sessionWithinAbsoluteLifetime,
} from "@/domain/identity/auth-policies";

describe("política de palavras-passe (authentication.md §2)", () => {
  it("12 a 128 caracteres, contados como caracteres e não bytes", () => {
    expect(checkPassword("a".repeat(PASSWORD_MIN - 1))).toBe("too_short");
    expect(checkPassword("x".repeat(PASSWORD_MAX + 1))).toBe("too_long");
    expect(checkPassword("pão de ló com café")).toBeNull();
    expect(checkPassword("ção".repeat(4))).toBe("common"); // 12 caracteres, bloco repetido
    expect(checkPassword("abcabcabcabc")).toBe("common");
    expect(checkPassword("xk7qxk7qxk7q")).toBe("common");
  });

  it("sem regras de composição: uma frase longa passa", () => {
    expect(checkPassword("cavalo bateria grampo correcto")).toBeNull();
    expect(checkPassword("o estúdio abre às nove em Talatona")).toBeNull();
  });

  it("recusa senhas comuns mesmo disfarçadas", () => {
    for (const p of ["Password12345!", "p@ssw0rd2024!!", "Versaodigital2026", "angola123456", "qwertyuiop12", "123456789012", "aaaaaaaaaaaa", "passwordpassword", "Luanda@2026!!"]) {
      expect(checkPassword(p), p).toBe("common");
    }
    expect(normalizeForCheck("P@ssw0rd!")).toBe("password");
  });

  it("recusa senhas que contêm o e-mail", () => {
    expect(checkPassword("joaquim-do-estudio-99", { email: "joaquim@versaodigitallda.com" })).toBe("contains_email");
  });
});

describe("bloqueio progressivo (authentication.md §8)", () => {
  it("1–4 falhas sem bloqueio; 5=1 min; 6=5 min; 7=15 min; ≥8=60 min", () => {
    expect([0, 1, 2, 3, 4].map(lockoutSeconds)).toEqual([0, 0, 0, 0, 0]);
    expect([5, 6, 7, 8, 20].map(lockoutSeconds)).toEqual([60, 300, 900, 3600, 3600]);
  });
});

describe("sessões e convites", () => {
  it("duração absoluta de 12 h", () => {
    const created = new Date("2026-11-16T08:00:00Z");
    expect(sessionWithinAbsoluteLifetime(created, new Date("2026-11-16T19:59:59Z"))).toBe(true);
    expect(sessionWithinAbsoluteLifetime(created, new Date(created.getTime() + STAFF_SESSION_ABSOLUTE_SECONDS * 1000))).toBe(false);
  });

  it("estado do convite: aceite > revogado > expirado > pendente", () => {
    const now = new Date("2026-11-16T12:00:00Z");
    const future = new Date(now.getTime() + INVITATION_TTL_SECONDS * 1000);
    expect(invitationStatus({ acceptedAt: now, revokedAt: null, expiresAt: future }, now)).toBe("accepted");
    expect(invitationStatus({ acceptedAt: null, revokedAt: now, expiresAt: future }, now)).toBe("revoked");
    expect(invitationStatus({ acceptedAt: null, revokedAt: null, expiresAt: now }, now)).toBe("expired");
    expect(invitationStatus({ acceptedAt: null, revokedAt: null, expiresAt: future }, now)).toBe("pending");
  });

  it("e-mails normalizados e validados", () => {
    expect(normalizeEmail("  Ana@VersaoDigitalLDA.com ")).toBe("ana@versaodigitallda.com");
    expect(normalizeEmail("sem-arroba")).toBeNull();
    expect(normalizeEmail(`${"a".repeat(250)}@x.co`)).toBeNull();
  });
});
