import "server-only";
import { randomBytes } from "node:crypto";
import { isAPIError } from "better-auth/api";
import type { AuthGateway, SecondFactorOutcome, SessionInfo, SessionSummary } from "@/application/identity/ports";
import { type Auth, TWO_FACTOR_LOCKOUT_SECONDS } from "@/infra/auth/auth";

// A porta AuthGateway sobre o Better Auth. Em produção os cookies que a biblioteca devolve são
// escritos pelo plugin nextCookies (server actions); `onHeaders` existe para os testes de
// integração os lerem e os enviarem no pedido seguinte, como um browser.
type HeadersSink = (headers: Headers) => void;

/**
 * Estado HTTP de um erro da biblioteca, ou undefined se não for dela.
 *
 * Não usar instanceof: o build do Next tem duas cópias da classe APIError (uma nas rotas, outra nas
 * server actions). A 19/11 o «Invalid code» do plugin de 2FA (401) falhava o instanceof e subia como
 * erro do servidor: a página «Algo correu mal» em vez de «código errado», e sem AuthEvent. O
 * isAPIError da biblioteca aceita as duas cópias e também o nome da classe.
 */
function apiStatus(error: unknown): number | undefined {
  if (!isAPIError(error)) return undefined;
  const status: unknown = error.statusCode;
  return typeof status === "number" ? status : undefined;
}

/** Erros da biblioteca que significam «credenciais ou código errados», não uma avaria. */
function isRejection(error: unknown): boolean {
  const status = apiStatus(error);
  return status === 400 || status === 401 || status === 403;
}

export class BetterAuthGateway implements AuthGateway {
  constructor(private readonly auth: () => Auth, private readonly onHeaders: HeadersSink = () => {}) {}

  async signInWithPassword(email: string, password: string, headers: Headers) {
    try {
      const { headers: out, response } = await this.auth().api.signInEmail({ body: { email, password, rememberMe: true }, headers, returnHeaders: true });
      this.onHeaders(out);
      if ("twoFactorRedirect" in response && response.twoFactorRedirect) return { status: "mfa_required" as const };
      if ("user" in response && response.user) return { status: "signed_in" as const, userId: response.user.id };
      return { status: "invalid" as const };
    } catch (error) {
      if (isRejection(error)) return { status: "invalid" as const };
      throw error;
    }
  }

  async verifySecondFactor(kind: "totp" | "backup", code: string, headers: Headers): Promise<SecondFactorOutcome> {
    try {
      // trustDevice nunca é pedido: o MFA não se salta durante 30 dias (ADR-014 §2.4).
      const { headers: out, response } = kind === "totp"
        ? await this.auth().api.verifyTOTP({ body: { code, trustDevice: false }, headers, returnHeaders: true })
        : await this.auth().api.verifyBackupCode({ body: { code, trustDevice: false }, headers, returnHeaders: true });
      this.onHeaders(out);
      return { status: "verified", userId: response.user.id };
    } catch (error) {
      if (isRejection(error)) return { status: "invalid" };
      // Conta bloqueada pelo plugin (429). Antes de 19/11 subia como erro do servidor.
      if (apiStatus(error) === 429) return { status: "locked", retryAfterSeconds: TWO_FACTOR_LOCKOUT_SECONDS };
      throw error;
    }
  }

  async getSession(headers: Headers, options: { readonly refresh?: boolean } = {}): Promise<SessionInfo | null> {
    const query = options.refresh === false ? { disableRefresh: true } : undefined;
    const { headers: out, response } = await this.auth().api.getSession({ headers, returnHeaders: true, ...(query ? { query } : {}) });
    this.onHeaders(out);
    if (!response) return null;
    const { session, user } = response;
    return {
      sessionId: session.id,
      userId: user.id,
      createdAt: new Date(session.createdAt),
      activeOrganizationId: session.activeOrganizationId ?? null,
      user: {
        email: user.email,
        name: user.name,
        twoFactorEnabled: user.twoFactorEnabled === true,
        deletedAt: user.deletedAt ? new Date(user.deletedAt) : null,
      },
    };
  }

  async signOut(headers: Headers): Promise<void> {
    try {
      const { headers: out } = await this.auth().api.signOut({ headers, returnHeaders: true });
      this.onHeaders(out);
    } catch (error) {
      if (!isRejection(error)) throw error;
    }
  }

  async startMfaEnrollment(password: string, headers: Headers) {
    try {
      const response = await this.auth().api.enableTwoFactor({ body: { password, method: "totp" }, headers });
      if (response.method !== "totp") return null;
      return { totpUri: response.totpURI, backupCodes: response.backupCodes };
    } catch (error) {
      if (isRejection(error)) return null;
      throw error;
    }
  }

  async confirmMfaEnrollment(code: string, headers: Headers): Promise<boolean> {
    try {
      // Com sessão e 2FA ainda por activar, o plugin activa-o e roda a sessão.
      const { headers: out } = await this.auth().api.verifyTOTP({ body: { code, trustDevice: false }, headers, returnHeaders: true });
      this.onHeaders(out);
      return true;
    } catch (error) {
      if (isRejection(error)) return false;
      throw error;
    }
  }

  async changePassword(current: string, next: string, headers: Headers): Promise<boolean> {
    try {
      const { headers: out } = await this.auth().api.changePassword({ body: { currentPassword: current, newPassword: next, revokeOtherSessions: true }, headers, returnHeaders: true });
      this.onHeaders(out);
      return true;
    } catch (error) {
      if (isRejection(error)) return false;
      throw error;
    }
  }

  async resetPassword(token: string, newPassword: string) {
    const context = await this.auth().$context;
    const verification = await context.internalAdapter.findVerificationValue(`reset-password:${token}`);
    if (!verification || verification.expiresAt < new Date()) return null;
    try {
      await this.auth().api.resetPassword({ body: { token, newPassword } });
      return { userId: verification.value };
    } catch (error) {
      if (isRejection(error)) return null;
      throw error;
    }
  }

  async createPasswordResetToken(userId: string, ttlSeconds: number): Promise<string> {
    // O mesmo formato que a biblioteca usa em /request-password-reset; o identificador fica com
    // hash na base (verification.storeIdentifier = "hashed").
    const token = randomBytes(32).toString("base64url");
    const context = await this.auth().$context;
    await context.internalAdapter.createVerificationValue({
      identifier: `reset-password:${token}`,
      value: userId,
      expiresAt: new Date(Date.now() + ttlSeconds * 1000),
    });
    return token;
  }

  async listSessions(headers: Headers): Promise<SessionSummary[]> {
    const current = await this.auth().api.getSession({ headers });
    const sessions = await this.auth().api.listSessions({ headers });
    return sessions.map((s) => ({
      id: s.id,
      createdAt: new Date(s.createdAt),
      updatedAt: new Date(s.updatedAt),
      ipAddress: s.ipAddress ?? null,
      userAgent: s.userAgent ?? null,
      current: s.id === current?.session.id,
    }));
  }

  async revokeOtherSessions(headers: Headers): Promise<void> {
    await this.auth().api.revokeOtherSessions({ headers });
  }
}
