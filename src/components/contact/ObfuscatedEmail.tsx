"use client";
import { type ReactNode, useSyncExternalStore } from "react";
import { type MailboxKey, mailboxAddress, mailboxSpelledOut, mailtoHref } from "@/domain/content/contacts";

// E-mail das páginas públicas (ADR-044 D4). O HTML que sai do servidor não leva o endereço nem o «mailto:»:
// leva «suporte (arroba) versaodigitallda.com», que uma pessoa e um leitor de ecrã entendem. Depois de o
// JavaScript arrancar, passa a ser a ligação normal, com o assunto já escrito. Sem JavaScript fica o texto.
// Nas áreas com sessão (Área do Cliente, backoffice) não é preciso: aí usa-se mailtoHref directamente.

export interface EmailProps {
  readonly mailbox: MailboxKey;
  readonly subject?: string;
  /** Texto antes do endereço, dentro da ligação: «Reservar estúdio». */
  readonly label?: string;
  /** O rótulo numa linha e o endereço por baixo: para cartões estreitos, onde os dois não cabem lado a lado. */
  readonly stacked?: boolean;
  readonly className?: string;
  /** Ícone ou outro enfeite, antes do texto. */
  readonly children?: ReactNode;
}

/** O desenho dos dois estados. `ready` só é verdadeiro no browser, depois de a página arrancar. */
export function EmailView({ ready, mailbox, subject, label, stacked, className, children }: EmailProps & { readonly ready: boolean }) {
  const prefix = label ? <span className="font-semibold">{label}: </span> : null;
  const text = stacked ? "flex min-w-0 flex-col" : "min-w-0";
  if (!ready) {
    return (
      <span className={className} data-email="pendente">
        {children}
        <span className={text}>{prefix}<span className="break-words">{mailboxSpelledOut(mailbox)}</span></span>
      </span>
    );
  }
  return (
    <a href={mailtoHref(mailbox, subject ? { subject } : {})} className={className} data-email="pronto">
      {children}
      <span className={text}>{prefix}<span className="break-all">{mailboxAddress(mailbox)}</span></span>
    </a>
  );
}

const subscribe = () => () => {};

export function ObfuscatedEmail(props: EmailProps) {
  const ready = useSyncExternalStore(subscribe, () => true, () => false);
  return <EmailView {...props} ready={ready} />;
}
