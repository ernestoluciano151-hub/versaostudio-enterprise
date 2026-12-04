import "server-only";
import type { ClientEmailSender } from "@/application/client-auth/ports";
import { nameEndingSentence } from "@/domain/clients/clients";
import { type EmailMessage, ResendEmailSender } from "@/infra/email/resend";

// E-mails da Área do Cliente (ADR-042 Fase 3), pelo Resend como os da equipa (ADR-021). Texto de cliente: nada
// de «backoffice» nem de aplicação autenticadora. Os códigos e os links nunca vão para os registos.

const escapeHtml = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const FOOTER = "Versão Digital, Lda. · Luanda";

function message(subject: string, paragraphs: readonly string[], highlight?: { text: string; href?: string }): EmailMessage {
  const lines = [...paragraphs.slice(0, 1), "", ...(highlight ? [highlight.text, ""] : []), ...paragraphs.slice(1).flatMap((p) => [p, ""]), FOOTER];
  const block = highlight
    ? highlight.href
      ? `<p><a href="${escapeHtml(highlight.href)}" style="color:#8a6420">${escapeHtml(highlight.text)}</a></p>`
      : `<p style="font-size:28px;letter-spacing:6px;font-weight:bold;color:#2b1d12">${escapeHtml(highlight.text)}</p>`
    : "";
  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#2b1d12;max-width:520px">',
    `<p>${escapeHtml(paragraphs[0] ?? "")}</p>`,
    block,
    ...paragraphs.slice(1).map((p) => `<p>${escapeHtml(p)}</p>`),
    `<p style="color:#7a6a5a;font-size:13px">${FOOTER}</p>`,
    "</div>",
  ].join("");
  return { subject, text: lines.join("\n"), html };
}

export function accessCodeMessage(code: string): EmailMessage {
  return message("O seu código de acesso — Área do Cliente Versão Digital", [
    "Este é o seu código para entrar na Área do Cliente da Versão Digital:",
    "O código vale 10 minutos e só funciona uma vez.",
    "Se não pediu este código, ignore este e-mail: ninguém entra sem ele.",
  ], { text: code });
}

export function secondFactorCodeMessage(code: string): EmailMessage {
  return message("Código de verificação — Área do Cliente Versão Digital", [
    "Para concluir a entrada na Área do Cliente da Versão Digital, introduza este código:",
    "O código vale 10 minutos e só funciona uma vez.",
    "Se não tentou entrar agora, mude a palavra-passe e avise o seu gestor de conta.",
  ], { text: code });
}

export function clientPasswordResetMessage(link: string): EmailMessage {
  return message("Definir uma nova palavra-passe — Área do Cliente Versão Digital", [
    "Recebemos um pedido para definir uma nova palavra-passe na sua conta da Área do Cliente da Versão Digital.",
    "Abra o link acima nos próximos 60 minutos. Só funciona uma vez.",
    "Se não fez este pedido, ignore este e-mail: a palavra-passe continua a mesma.",
  ], { text: link, href: link });
}

/**
 * O convite para a Área do Cliente (ADR-041 D3, ADR-047 D2). O botão abre a activação com o código no fragmento do
 * link (`link`), que o browser não envia; por baixo, o código em destaque e o link sem ele (`manualLink`), para quem
 * abre noutro aparelho.
 */
export function clientInvitationMessage(input: { companyName: string; code: string; link: string; manualLink: string; validUntil: string }): EmailMessage {
  const subject = `Convite para a Área do Cliente — ${input.companyName}`;
  const intro = `A Versão Digital convidou-o para a Área do Cliente, em nome de ${nameEndingSentence(input.companyName)}. Para activar o seu acesso e escolher a palavra-passe, carregue no botão:`;
  const button = "Activar o meu acesso";
  const manual = `Se o botão não abrir, ou noutro aparelho, abra ${input.manualLink}, escolha «Activar convite» e escreva este código:`;
  const after = [
    `O convite é válido até ${input.validUntil} e só funciona uma vez.`,
    "Na Área do Cliente acompanha os projectos, aprova propostas, descarrega as entregas e vê as facturas.",
    "Se não esperava este convite, ignore este e-mail e não o reencaminhe: o botão e o código dão acesso à conta.",
  ];
  const text = [intro, "", `${button}: ${input.link}`, "", manual, "", input.code, "", ...after.flatMap((p) => [p, ""]), FOOTER].join("\n");
  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#2b1d12;max-width:520px">',
    `<p>${escapeHtml(intro)}</p>`,
    `<p style="margin:24px 0"><a href="${escapeHtml(input.link)}" style="display:inline-block;background:#B8862A;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 24px;border-radius:6px">${escapeHtml(button)}</a></p>`,
    `<p>${escapeHtml(manual)}</p>`,
    `<p style="font-size:28px;letter-spacing:6px;font-weight:bold;color:#2b1d12">${escapeHtml(input.code)}</p>`,
    ...after.map((p) => `<p>${escapeHtml(p)}</p>`),
    `<p style="color:#7a6a5a;font-size:13px">${FOOTER}</p>`,
    "</div>",
  ].join("");
  return { subject, text, html };
}

export class ResendClientEmailSender implements ClientEmailSender {
  readonly configured = true;
  constructor(private readonly resend: ResendEmailSender) {}

  sendAccessCode(to: string, code: string) {
    return this.resend.send(to, accessCodeMessage(code));
  }

  sendSecondFactorCode(to: string, code: string) {
    return this.resend.send(to, secondFactorCodeMessage(code));
  }

  sendPasswordReset(to: string, link: string) {
    return this.resend.send(to, clientPasswordResetMessage(link));
  }
}

const notConfigured = async (): Promise<void> => {
  throw new Error("Envio de e-mail não configurado.");
};

/** Sem chave nem remetente: a entrada diz que não consegue enviar e manda falar com o gestor de conta. */
export const disabledClientEmailSender: ClientEmailSender = {
  configured: false,
  sendAccessCode: notConfigured,
  sendSecondFactorCode: notConfigured,
  sendPasswordReset: notConfigured,
};

export function clientEmailSender(env: { readonly RESEND_API_KEY?: string | undefined; readonly EMAIL_FROM?: string | undefined }): ClientEmailSender {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) return disabledClientEmailSender;
  return new ResendClientEmailSender(new ResendEmailSender({ apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM }));
}
