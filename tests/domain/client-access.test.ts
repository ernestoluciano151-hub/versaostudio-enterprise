// Regras do acesso do cliente (ADR-042 Fase 3): código de convite, códigos por e-mail, nome, indicador de força e
// limite da sessão.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CLIENT_INVITATION_TTL_SECONDS, CLIENT_SESSION_ABSOLUTE_SECONDS, INVITE_CODE_ALPHABET, INVITE_CODE_LENGTH, formatInviteCode,
  normalizeAccessCode, normalizeInviteCode, normalizePersonName, passwordStrength,
} from "@/domain/identity/client-access";
import { sessionWithinAbsoluteLifetime } from "@/domain/identity/auth-policies";
import { checkPassword } from "@/domain/identity/password-policy";
import { TERMS_APPROVED, TERMS_PAGE, TERMS_PATH, TERMS_VERSION } from "@/domain/content/terms";

describe("código de convite", () => {
  it("alfabeto sem símbolos que se confundem (0/O, 1/I/L) e 12 símbolos em três grupos", () => {
    expect(INVITE_CODE_ALPHABET).toHaveLength(31);
    for (const ch of "01OIL") expect(INVITE_CODE_ALPHABET).not.toContain(ch);
    expect(INVITE_CODE_LENGTH).toBe(12);
    expect(formatInviteCode("K7PQM2XD9RTA")).toBe("K7PQ-M2XD-9RTA");
  });

  it("aceita o código como a pessoa o escreve: minúsculas, espaços e hífenes", () => {
    expect(normalizeInviteCode("k7pq-m2xd-9rta")).toBe("K7PQM2XD9RTA");
    expect(normalizeInviteCode(" K7PQ M2XD 9RTA ")).toBe("K7PQM2XD9RTA");
  });

  it("recusa o que não pode ser um código (comprimento, símbolos fora do alfabeto)", () => {
    for (const bad of ["", "K7PQ-M2XD", "K7PQ-M2XD-9RTA-X", "K7PQ-M2XD-9RT0", "K7PQ-M2XD-9RTI", "K7PQ/M2XD/9RTA", "K7PQ-M2XD-9RT€"]) {
      expect(normalizeInviteCode(bad), bad).toBeNull();
    }
  });

  it("vale 7 dias", () => {
    expect(CLIENT_INVITATION_TTL_SECONDS).toBe(7 * 24 * 3600);
  });
});

describe("códigos por e-mail", () => {
  it("6 dígitos, espaços ignorados", () => {
    expect(normalizeAccessCode("123 456")).toBe("123456");
    expect(normalizeAccessCode("12345")).toBeNull();
    expect(normalizeAccessCode("12345a")).toBeNull();
    expect(normalizeAccessCode("1234567")).toBeNull();
  });
});

describe("nome de quem activa o convite", () => {
  it("2 a 120 caracteres com letras, espaços normalizados", () => {
    expect(normalizePersonName("  Ana   Exemplo ")).toBe("Ana Exemplo");
    expect(normalizePersonName("A")).toBeNull();
    expect(normalizePersonName("12345")).toBeNull();
    expect(normalizePersonName("x".repeat(121))).toBeNull();
  });
});

describe("indicador de força", () => {
  it("o que o servidor recusa nunca passa de «Fraca»", () => {
    for (const p of ["Password12345!", "curta", "angola123456", "qwertyuiop12"]) {
      expect(checkPassword(p), p).not.toBeNull();
      expect(passwordStrength(p).score, p).toBeLessThanOrEqual(1);
    }
    expect(passwordStrength("ana.exemplo-segura-2026", "ana.exemplo@exemplo.ao").label).toBe("Fraca");
  });

  it("uma frase longa é «Forte»; o campo vazio não tem força", () => {
    expect(passwordStrength("").score).toBe(0);
    expect(passwordStrength("cacimbo no miradouro da lua").label).toBe("Forte");
    expect(passwordStrength("xk7-qmz-82ty").score).toBeGreaterThanOrEqual(2);
  });
});

describe("sessão do cliente", () => {
  it("30 dias no máximo, com o mesmo cálculo da equipa", () => {
    const created = new Date("2026-11-01T08:00:00Z");
    expect(CLIENT_SESSION_ABSOLUTE_SECONDS).toBe(30 * 24 * 3600);
    expect(sessionWithinAbsoluteLifetime(created, new Date("2026-11-30T07:59:00Z"), CLIENT_SESSION_ABSOLUTE_SECONDS)).toBe(true);
    expect(sessionWithinAbsoluteLifetime(created, new Date("2026-12-01T08:00:00Z"), CLIENT_SESSION_ABSOLUTE_SECONDS)).toBe(false);
  });
});

describe("termos de utilização", () => {
  it("estão publicados: o responsável aprovou o texto da versão 2026-11-26.1 a 02/12/2026", () => {
    // Um texto novo muda a TERMS_VERSION e volta a TERMS_APPROVED = false até ser aprovado: este teste obriga a rever os dois.
    expect(TERMS_APPROVED).toBe(true);
    expect(TERMS_VERSION).toBe("2026-11-26.1");
    expect(TERMS_PATH).toBe("/termos");
    expect(TERMS_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}\.\d+$/);
    const text = TERMS_PAGE.sections.flatMap((s) => s.paragraphs).join(" ");
    expect(text).toContain("Não há pagamento online");
    expect(text).toMatch(/confidenciais/);
  });
  it("o verify.sh lê do código se os Termos estão publicados, em vez de o ter escrito à mão", () => {
    const root = join(__dirname, "..", "..");
    const verify = readFileSync(join(root, "deploy/checks/verify.sh"), "utf8");
    const source = readFileSync(join(root, "src/domain/content/terms.ts"), "utf8");
    expect(verify).toContain("s/^export const TERMS_APPROVED = (true|false);$/\\1/p' src/domain/content/terms.ts");
    expect(source.split("\n").filter((l) => /^export const TERMS_APPROVED = (true|false);$/.test(l))).toHaveLength(1);
    expect(verify).toContain('"https://$D/termos")" "$TERMS_HTTP"');
  });
});
