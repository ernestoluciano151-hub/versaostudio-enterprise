import "server-only";
import type { EmailSender } from "@/application/identity/ports";

// Envio de e-mail pela API HTTP do Resend (ADR-020), sem SDK: um POST com a chave no cabeçalho.
// Os erros têm só o estado HTTP. Nunca a chave, o destinatário, o link ou a resposta do Resend.

const ENDPOINT = "https://api.resend.com/emails";
const TIMEOUT_MS = 10_000;

export interface ResendConfig {
  readonly apiKey: string;
  readonly from: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

export interface EmailMessage {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

/** Cópia e resposta (ADR-044 D8): o aviso de um pedido leva cópia para o comercial e responde-se a quem pediu. */
export interface SendOptions {
  readonly cc?: readonly string[];
  readonly replyTo?: string;
}

const escapeHtml = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** O e-mail de recuperação: o link vale 60 min e só uma vez (account.ts). */
export function passwordResetMessage(link: string): EmailMessage {
  const subject = "Definir uma nova palavra-passe — Versão Digital";
  const lines = [
    "Recebemos um pedido para definir uma nova palavra-passe na sua conta do backoffice da Versão Digital.",
    "",
    "Abra este link nos próximos 60 minutos. Só funciona uma vez:",
    link,
    "",
    "Se não fez este pedido, ignore este e-mail: a palavra-passe continua a mesma.",
    "Depois de a mudar, a entrada continua a pedir o código da aplicação autenticadora.",
    "",
    "Versão Digital, Lda. · Luanda",
  ];
  const safe = escapeHtml(link);
  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#2b1d12;max-width:520px">',
    "<p>Recebemos um pedido para definir uma nova palavra-passe na sua conta do backoffice da Versão Digital.</p>",
    "<p>Abra este link nos próximos 60 minutos. Só funciona uma vez:</p>",
    `<p><a href="${safe}" style="color:#8a6420">${safe}</a></p>`,
    "<p>Se não fez este pedido, ignore este e-mail: a palavra-passe continua a mesma. Depois de a mudar, a entrada continua a pedir o código da aplicação autenticadora.</p>",
    '<p style="color:#7a6a5a;font-size:13px">Versão Digital, Lda. · Luanda</p>',
    "</div>",
  ].join("");
  return { subject, text: lines.join("\n"), html };
}

export class ResendEmailSender implements EmailSender {
  readonly configured = true;

  constructor(private readonly config: ResendConfig) {}

  async send(to: string, message: EmailMessage, options: SendOptions = {}): Promise<void> {
    const cc = (options.cc ?? []).filter((address) => address.toLowerCase() !== to.toLowerCase());
    const doFetch = this.config.fetch ?? fetch;
    let response: Response;
    try {
      response = await doFetch(ENDPOINT, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.config.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: this.config.from, to: [to], subject: message.subject, text: message.text, html: message.html,
          ...(cc.length > 0 ? { cc } : {}),
          ...(options.replyTo ? { reply_to: options.replyTo } : {}),
        }),
        signal: AbortSignal.timeout(this.config.timeoutMs ?? TIMEOUT_MS),
        redirect: "error",
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : "unknown";
      throw new Error(`resend_network:${name}`);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`resend_${response.status}`);
    }
    await response.body?.cancel().catch(() => {});
  }

  sendPasswordReset(to: string, link: string): Promise<void> {
    return this.send(to, passwordResetMessage(link));
  }
}

/** Sem chave nem remetente: a recuperação diz que o envio não está configurado. */
export const disabledEmailSender: EmailSender = {
  configured: false,
  async sendPasswordReset() {
    throw new Error("Envio de e-mail não configurado.");
  },
};

export function emailSender(env: { readonly RESEND_API_KEY?: string | undefined; readonly EMAIL_FROM?: string | undefined }): EmailSender {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) return disabledEmailSender;
  return new ResendEmailSender({ apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM });
}
