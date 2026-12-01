// Estado que as server actions da entrada do cliente devolvem aos formulários (useActionState).
export type EntryState = {
  readonly error?: string;
  readonly success?: string;
  /** Valores não secretos para repor depois de um erro (o e-mail, o nome). Nunca senhas nem códigos. */
  readonly kept?: Readonly<Record<string, string>>;
  /** Convite validado: o que o segundo passo da activação mostra. O código volta num campo escondido. */
  readonly invite?: { readonly code: string; readonly companyName: string; readonly email: string; readonly companyHasTaxId: boolean };
  /** Código de acesso pedido: o e-mail para o passo seguinte. */
  readonly codeSentTo?: string;
  /** Um envio de código acabou de sair: o «Reenviar» volta a contar. */
  readonly sentAt?: number;
};

export const EMPTY_ENTRY: EntryState = {};
