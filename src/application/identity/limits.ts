// Limites de tentativas (ADR-014 §2.5). Ficam aqui, à frente de cada chamada à biblioteca,
// porque a API HTTP do Better Auth não é montada.
export const LIMITS = {
  /** Entrar: por IP. */
  signInPerIp: { max: 10, windowSeconds: 60 },
  /** Código 2FA: por IP. O plugin bloqueia ainda a conta após 5 falhas durante 15 min. */
  secondFactorPerIp: { max: 3, windowSeconds: 10 },
  /** Pedir recuperação: por IP e por e-mail. */
  resetRequestPerIp: { max: 3, windowSeconds: 3600 },
  resetRequestPerEmail: { max: 3, windowSeconds: 3600 },
  /** Definir senha com token (recuperação, convite): por IP. */
  tokenUsePerIp: { max: 10, windowSeconds: 3600 },
  /** Alterar a própria senha: por utilizador. */
  passwordChangePerUser: { max: 5, windowSeconds: 900 },
} as const;

export function ipKey(ip: string | null): string {
  return ip ?? "sem-ip";
}
