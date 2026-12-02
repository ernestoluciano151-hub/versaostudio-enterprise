import "server-only";
import type { LeadNotifier, LeadDraft } from "@/application/leads/submit-public-lead";
import { budgetLabel } from "@/domain/content/quote";
import type { EmailMessage, ResendEmailSender } from "@/infra/email/resend";

// Aviso à equipa por e-mail quando entra um pedido (SP-3). Vai para o endereço de LEADS_NOTIFY_TO, com os dados
// do pedido e a ligação para o backoffice. O texto do cliente é escapado: nunca entra HTML de fora.
// ADR-044 D8: leva cópia para as caixas de QUOTE_COPY_TO (comercial) e, quando o pedido traz e-mail, a resposta
// vai para quem pediu (o endereço já foi validado pelo Zod do caso de uso).
const escapeHtml = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export function leadMessage(lead: LeadDraft & { id: string }, appUrl: string): EmailMessage {
  const link = `${appUrl.replace(/\/$/, "")}/admin/leads`;
  const what = lead.package ? `${lead.serviceLabel} · ${lead.package}` : lead.serviceLabel;
  const rows: [string, string | null][] = [
    ["Nome", lead.name],
    ["Telefone", lead.phone],
    ["E-mail", lead.email],
    ["Empresa", lead.company],
    ["NIF", lead.taxId],
    ["Serviço", what],
    ["Orçamento", budgetLabel(lead.budget) ?? null],
    ["Origem", lead.utmSource ?? lead.referrer],
  ];
  const filled = rows.filter((r): r is [string, string] => Boolean(r[1]));
  const subject = `Novo pedido de orçamento: ${what}`.replace(/[\r\n]+/g, " ").slice(0, 150);
  const text = [
    "Entrou um pedido de orçamento pelo site.",
    "",
    ...filled.map(([k, v]) => `${k}: ${v}`),
    "",
    "Mensagem:",
    lead.message,
    "",
    `Ver no backoffice: ${link}`,
  ].join("\n");
  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#2b1d12;max-width:560px">',
    "<p>Entrou um pedido de orçamento pelo site.</p>",
    '<table style="border-collapse:collapse">',
    ...filled.map(([k, v]) => `<tr><td style="padding:2px 12px 2px 0;color:#7a6a5a">${k}</td><td>${escapeHtml(v)}</td></tr>`),
    "</table>",
    `<p style="white-space:pre-wrap">${escapeHtml(lead.message)}</p>`,
    `<p><a href="${escapeHtml(link)}" style="color:#8a6420">Ver no backoffice</a></p>`,
    "</div>",
  ].join("");
  return { subject, text, html };
}

export class EmailLeadNotifier implements LeadNotifier {
  constructor(
    private readonly sender: ResendEmailSender,
    private readonly to: string,
    private readonly appUrl: string,
    private readonly copyTo: readonly string[] = [],
  ) {}

  notify(lead: LeadDraft & { id: string }): Promise<void> {
    return this.sender.send(this.to, leadMessage(lead, this.appUrl), { cc: this.copyTo, ...(lead.email ? { replyTo: lead.email } : {}) });
  }
}
