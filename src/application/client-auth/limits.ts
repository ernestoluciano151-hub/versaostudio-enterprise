// Limites da entrada do cliente (ADR-042 Fase 3), no Redis, à frente de cada chamada à biblioteca. Chaves com
// prefixo «portal:», separadas das da equipa. O bloqueio progressivo por IP + conta é o mesmo (lockoutSeconds).
export const PORTAL_LIMITS = {
  /** Entrar com senha: por IP. */
  signInPerIp: { max: 10, windowSeconds: 60 },
  /** Código do segundo passo: por IP. A biblioteca bloqueia ainda a conta após 5 códigos errados (15 min). */
  secondFactorPerIp: { max: 3, windowSeconds: 10 },
  /** Envio de códigos (acesso sem senha e «Reenviar código»): por IP, por hora. */
  codeSendPerIp: { max: 5, windowSeconds: 3600 },
  /** Código de acesso sem senha: por e-mail, por hora. */
  codeSendPerEmail: { max: 3, windowSeconds: 3600 },
  /** «Reenviar código»: um por minuto, por IP. */
  resendPerIp: { max: 1, windowSeconds: 60 },
  /** Usar um código de acesso: por IP. Cada código aceita ainda só 3 tentativas. */
  codeUsePerIp: { max: 10, windowSeconds: 600 },
  /** Validar ou activar um convite: por IP. */
  invitePerIp: { max: 10, windowSeconds: 3600 },
  /** Pedir recuperação da senha: por IP e por e-mail. */
  resetRequestPerIp: { max: 3, windowSeconds: 3600 },
  resetRequestPerEmail: { max: 3, windowSeconds: 3600 },
  /** Ligar ou desligar o segundo passo nas Definições (pede a senha): por utilizador. */
  secondStepChangePerUser: { max: 5, windowSeconds: 600 },
} as const;
