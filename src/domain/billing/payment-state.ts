// Máquina de estados de um pagamento (payments-strategy.md §2, ADR-006, ADR-046). Função pura: diz se uma
// transição é permitida. Quem decide QUANDO transitar é o verificador, depois de consultar o gateway
// (CLAUDE.md, regra 3). Tudo o que não está na tabela é recusado.

export const PAYMENT_STATUSES = [
  "INITIATED", "PENDING", "CAPTURED", "FAILED", "EXPIRED", "CANCELLED", "PARTIALLY_REFUNDED", "REFUNDED", "DISPUTED",
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

const ALLOWED: Readonly<Record<PaymentStatus, readonly PaymentStatus[]>> = {
  INITIATED: ["PENDING", "CAPTURED", "FAILED", "EXPIRED", "CANCELLED"],
  PENDING: ["CAPTURED", "FAILED", "EXPIRED", "CANCELLED"],
  CAPTURED: ["PARTIALLY_REFUNDED", "REFUNDED", "DISPUTED"],
  PARTIALLY_REFUNDED: ["REFUNDED", "DISPUTED"],
  FAILED: [],
  EXPIRED: [],
  CANCELLED: [],
  REFUNDED: [],
  DISPUTED: ["REFUNDED"],
};

export class PaymentTransitionError extends Error {
  constructor(readonly from: PaymentStatus, readonly to: PaymentStatus) {
    super(`Transição de pagamento não permitida: ${from} → ${to}.`);
    this.name = "PaymentTransitionError";
  }
}

/** Um pagamento ainda por confirmar: é o que o verificador e a tarefa de reconciliação acompanham. */
export function isAwaitingConfirmation(status: PaymentStatus): boolean {
  return status === "INITIATED" || status === "PENDING";
}

export function canTransition(from: PaymentStatus, to: PaymentStatus): boolean {
  return ALLOWED[from].includes(to);
}

/**
 * Aplica uma transição. Repetir o estado actual não muda nada e não é erro (um aviso repetido do gateway
 * tem de ser inofensivo). Uma transição fora da tabela lança.
 */
export function transition(from: PaymentStatus, to: PaymentStatus): { readonly status: PaymentStatus; readonly changed: boolean } {
  if (from === to) return { status: from, changed: false };
  if (!canTransition(from, to)) throw new PaymentTransitionError(from, to);
  return { status: to, changed: true };
}
