import "server-only";
import { isAPIError } from "better-auth/api";
import type { ClientAuthGateway } from "@/application/client-auth/ports";
import type { SecondFactorOutcome } from "@/application/identity/ports";
import { type Auth, TWO_FACTOR_LOCKOUT_SECONDS } from "@/infra/auth/auth";
import { captureSecondFactorCode } from "./code-capture";

// A porta do portal sobre o Better Auth (ADR-036 Fase 3). Mesmas regras do gateway da equipa: os cookies que a
// biblioteca devolve são escritos pelo nextCookies nas server actions; `onHeaders` serve os testes.
type HeadersSink = (headers: Headers) => void;

function apiStatus(error: unknown): number | undefined {
  if (!isAPIError(error)) return undefined;
  const status: unknown = error.statusCode;
  return typeof status === "number" ? status : undefined;
}

/** «Credenciais ou código errados», não uma avaria. */
function isRejection(error: unknown): boolean {
  const status = apiStatus(error);
  return status === 400 || status === 401 || status === 403;
}

/**
 * Os cabeçalhos do pedido com os cookies que a resposta acabou de definir: o cookie do desafio do 2FA nasce na
 * entrada com senha e é preciso logo a seguir, na mesma acção, para gerar o código.
 */
export function withResponseCookies(request: Headers, response: Headers): Headers {
  const jar = new Map<string, string>();
  for (const part of (request.get("cookie") ?? "").split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0) jar.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
  }
  for (const line of response.getSetCookie()) {
    const [pair, ...attrs] = line.split(";").map((p) => p.trim());
    const eq = pair!.indexOf("=");
    if (eq <= 0) continue;
    const name = pair!.slice(0, eq);
    const value = pair!.slice(eq + 1);
    if (value === "" || attrs.some((a) => /^max-age=0$/i.test(a))) jar.delete(name);
    else jar.set(name, value);
  }
  const out = new Headers(request);
  if (jar.size) out.set("cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
  else out.delete("cookie");
  return out;
}

export class BetterAuthClientGateway implements ClientAuthGateway {
  constructor(private readonly auth: () => Auth, private readonly onHeaders: HeadersSink = () => {}) {}

  async signInWithPassword(email: string, password: string, remember: boolean, headers: Headers) {
    try {
      const { headers: out, response } = await this.auth().api.signInEmail({ body: { email, password, rememberMe: remember }, headers, returnHeaders: true });
      this.onHeaders(out);
      if ("twoFactorRedirect" in response && response.twoFactorRedirect) return { status: "mfa_required" as const, headers: withResponseCookies(headers, out) };
      if ("user" in response && response.user) return { status: "signed_in" as const, userId: response.user.id };
      return { status: "invalid" as const };
    } catch (error) {
      if (isRejection(error)) return { status: "invalid" as const };
      throw error;
    }
  }

  async createSecondFactorCode(headers: Headers): Promise<{ userId: string; code: string } | null> {
    try {
      // trustDevice nunca: o segundo passo pede-se em cada entrada, como na equipa.
      const { userId, code } = await captureSecondFactorCode(() => this.auth().api.sendTwoFactorOTP({ body: { trustDevice: false }, headers }));
      return userId && code ? { userId, code } : null;
    } catch (error) {
      if (isRejection(error)) return null;
      throw error;
    }
  }

  async verifySecondFactorCode(code: string, headers: Headers): Promise<SecondFactorOutcome> {
    try {
      const { headers: out, response } = await this.auth().api.verifyTwoFactorOTP({ body: { code, trustDevice: false }, headers, returnHeaders: true });
      this.onHeaders(out);
      return { status: "verified", userId: response.user.id };
    } catch (error) {
      if (isRejection(error)) return { status: "invalid" };
      if (apiStatus(error) === 429) return { status: "locked", retryAfterSeconds: TWO_FACTOR_LOCKOUT_SECONDS };
      throw error;
    }
  }

  async createAccessCode(email: string): Promise<string> {
    return this.auth().api.createVerificationOTP({ body: { email, type: "sign-in" } });
  }

  async signInWithAccessCode(email: string, code: string, headers: Headers) {
    try {
      const { headers: out, response } = await this.auth().api.signInEmailOTP({ body: { email, otp: code }, headers, returnHeaders: true });
      this.onHeaders(out);
      return { status: "signed_in" as const, userId: response.user.id };
    } catch (error) {
      if (isRejection(error)) return { status: "invalid" as const };
      throw error;
    }
  }

  async setEmailSecondStep(enabled: boolean, password: string, headers: Headers): Promise<boolean> {
    try {
      // «otp»: o segundo passo do portal é o código por e-mail (ADR-036 D6); liga-se logo, sem leitura de QR.
      const { headers: out } = enabled
        ? await this.auth().api.enableTwoFactor({ body: { password, method: "otp" }, headers, returnHeaders: true })
        : await this.auth().api.disableTwoFactor({ body: { password }, headers, returnHeaders: true });
      this.onHeaders(out);
      return true;
    } catch (error) {
      if (isRejection(error)) return false;
      throw error;
    }
  }
}
