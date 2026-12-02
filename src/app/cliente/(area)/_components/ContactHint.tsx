import { PORTAL_CONTACTS, type PortalContactKey, mailboxAddress, mailtoHref } from "@/domain/content/contacts";
import { PortalIcon } from "../../_components/PortalIcon";

/**
 * Para onde escrever sobre o assunto de cada página da Área do Cliente (ADR-044): projectos para as operações,
 * facturas para as finanças, pedidos novos para os pedidos. Com sessão, a ligação é directa (sem ofuscação).
 */
export function ContactHint({ topic, context }: { topic: Exclude<PortalContactKey, "support" | "access">; context?: string }) {
  const contact = PORTAL_CONTACTS[topic];
  const subject = context ? `${contact.subject}: ${context}` : contact.subject;
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body-sm text-on-surface-variant">
      <span>{contact.label}</span>
      <a href={mailtoHref(contact.mailbox, { subject })} className="inline-flex min-h-11 items-center gap-1.5 font-semibold break-all text-primary hover:text-gold-light">
        <PortalIcon name="mail" className="size-4" />
        {mailboxAddress(contact.mailbox)}
      </a>
    </p>
  );
}
