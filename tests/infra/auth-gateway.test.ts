// BetterAuthGateway com a classe APIError duplicada, como no build do Next. Regressão de 19/11: o
// build tem duas cópias da classe (rotas e server actions); o «Invalid code» do plugin de 2FA (401)
// falhava o instanceof e o OWNER de reserva via «Algo correu mal» ou «Não foi possível concluir a
// entrada» em vez de «código errado» (journal: «[auth] segundo passo: error:APIError:401»).
import { describe, expect, it } from "vitest";
import type { Auth } from "@/infra/auth/auth";
import { BetterAuthGateway } from "@/infra/identity/auth-gateway";

/** Outra cópia da classe da biblioteca: mesmo nome e forma, outra identidade. */
class APIError extends Error {
  constructor(readonly status: string, readonly statusCode: number, message: string) {
    super(message);
    this.name = "APIError";
  }
}

function gatewayThrowing(error: unknown): BetterAuthGateway {
  const fail = async () => { throw error; };
  const auth = { api: { signInEmail: fail, verifyTOTP: fail, verifyBackupCode: fail } } as unknown as Auth;
  return new BetterAuthGateway(() => auth);
}

const headers = new Headers();

describe("erros da biblioteca vindos de outra cópia da classe", () => {
  it("código TOTP errado (401) é «invalid», não uma avaria", async () => {
    const g = gatewayThrowing(new APIError("UNAUTHORIZED", 401, "Invalid code"));
    await expect(g.verifySecondFactor("totp", "123456", headers)).resolves.toEqual({ status: "invalid" });
  });

  it("código de recuperação errado (401) é «invalid»", async () => {
    const g = gatewayThrowing(new APIError("UNAUTHORIZED", 401, "Invalid backup code"));
    await expect(g.verifySecondFactor("backup", "abcde-fghij", headers)).resolves.toEqual({ status: "invalid" });
  });

  it("desafio expirado ou sem cookie (401) é «invalid»", async () => {
    const g = gatewayThrowing(new APIError("UNAUTHORIZED", 401, "Invalid two factor cookie"));
    await expect(g.verifySecondFactor("totp", "123456", headers)).resolves.toEqual({ status: "invalid" });
  });

  it("conta bloqueada (429) é «locked» com 15 min", async () => {
    const g = gatewayThrowing(new APIError("TOO_MANY_REQUESTS", 429, "Account temporarily locked"));
    await expect(g.verifySecondFactor("totp", "123456", headers)).resolves.toEqual({ status: "locked", retryAfterSeconds: 900 });
  });

  it("palavra-passe errada (401) é «invalid»", async () => {
    const g = gatewayThrowing(new APIError("UNAUTHORIZED", 401, "Invalid email or password"));
    await expect(g.signInWithPassword("a@b.ao", "x", headers)).resolves.toEqual({ status: "invalid" });
  });

  it("avaria da biblioteca (500) e erros que não são dela continuam a subir", async () => {
    await expect(gatewayThrowing(new APIError("INTERNAL_SERVER_ERROR", 500, "x")).verifySecondFactor("totp", "123456", headers)).rejects.toThrow();
    await expect(gatewayThrowing(Object.assign(new Error("x"), { statusCode: 401 })).verifySecondFactor("totp", "123456", headers)).rejects.toThrow();
    await expect(gatewayThrowing(new TypeError("x")).signInWithPassword("a@b.ao", "x", headers)).rejects.toThrow();
  });
});
