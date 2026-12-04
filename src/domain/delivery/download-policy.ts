// Regra de fecho de caixa (ST-0.3, ADR-016 §2.8, ADR-046 D10, STORAGE-ARCHITECTURE.md §5.5): nenhum cliente
// descarrega um entregável protegido de um projecto com saldo em dívida.
//
// Função pura: decide com os factos que recebe. Quem a chama carrega-os do servidor dentro do
// contexto da organização: o saldo vem de app_project_balance (livro-razão), nunca de
// Project.balanceMinor nem de Project.financialStatus, que deixaram de ser fonte.
//
// A permissão (file:download) e a posse já foram verificadas antes: um ficheiro que o actor não pode
// ver nunca chega aqui (404 na query).

/** Saldo de uma moeda: Σ débitos − Σ créditos, na menor unidade. Positivo = o cliente deve. */
export interface CurrencyBalance {
  readonly currency: string;
  readonly balanceMinor: bigint;
}

export type DownloadAudience = "team" | "client";

export interface ClientDeliverableFacts {
  readonly isProtected: boolean;
  /** Publicado ao cliente (estado de entrega e publishedAt preenchido). */
  readonly published: boolean;
  readonly accessType: "CLIENT_ONLY" | "PASSWORD" | "PUBLIC_LINK";
  readonly expiresAt: Date | null;
  readonly purged: boolean;
  readonly downloadLimit: number | null;
  readonly downloadCount: number;
  /** Libertação administrativa (ST-6.3), com justificação e AuditLog CRITICAL. */
  readonly released: boolean;
}

export interface DownloadFacts {
  readonly audience: DownloadAudience;
  /** Entregável do ficheiro; null quando o ficheiro não está num entregável. */
  readonly deliverable: ClientDeliverableFacts | null;
  /** Uma linha por moeda com movimentos. Sem linhas = saldo 0. */
  readonly balances: readonly CurrencyBalance[];
  /**
   * Pelo menos uma cobrança registada no projecto (ADR-046 D10, que substitui a alínea do ADR-016 §2.8): uma
   * factura emitida e não anulada, ou um pedido de pagamento não cancelado. Sem cobrança nenhuma o saldo é 0 e
   * o projecto ficava aberto antes de se cobrar.
   */
  readonly hasRegisteredCharge: boolean;
  readonly now: Date;
}

export type DownloadDenial =
  /** Não publicado, apagado ou num formato de acesso que o portal ainda não serve: sem dizer qual. */
  | "NOT_FOUND"
  | "EXPIRED"
  | "LIMIT_REACHED"
  | "PAYMENT_REQUIRED";

export type DownloadDecision =
  | { readonly allowed: true; readonly countsTowardLimit: boolean }
  | { readonly allowed: false; readonly reason: DownloadDenial };

export function decideDownload(facts: DownloadFacts): DownloadDecision {
  // A equipa precisa dos masters para trabalhar: não depende do saldo (ADR-016 §2.8). Cada
  // download fica em FileAccessLog.
  if (facts.audience === "team") return { allowed: true, countsTowardLimit: false };

  const d = facts.deliverable;
  // Um ficheiro fora de um entregável publicado não existe para o cliente.
  if (!d || !d.published || d.purged || d.accessType !== "CLIENT_ONLY") return deny("NOT_FOUND");
  if (d.expiresAt !== null && d.expiresAt.getTime() <= facts.now.getTime()) return deny("EXPIRED");
  if (d.downloadLimit !== null && d.downloadCount >= d.downloadLimit) return deny("LIMIT_REACHED");

  if (awaitingPayment({ isProtected: d.isProtected, released: d.released, balances: facts.balances, hasRegisteredCharge: facts.hasRegisteredCharge })) {
    return deny("PAYMENT_REQUIRED");
  }
  return { allowed: true, countsTowardLimit: true };
}

export interface PaymentLockFacts {
  readonly isProtected: boolean;
  readonly released: boolean;
  readonly balances: readonly CurrencyBalance[];
  readonly hasRegisteredCharge: boolean;
}

/**
 * Um entregável protegido fica fechado ao cliente até o projecto estar pago (ADR-046 D10): saldo ≤ 0 em todas as
 * moedas e pelo menos uma cobrança registada, ou a libertação da equipa. A mesma regra decide o download e o que o
 * cartão do entregável mostra na Área do Cliente, para os dois nunca dizerem coisas diferentes.
 */
export function awaitingPayment(f: PaymentLockFacts): boolean {
  return f.isProtected && !f.released && !(isSettled(f.balances) && f.hasRegisteredCharge);
}

/** Saldo em dívida ≤ 0 em todas as moedas. Um crédito a favor do cliente (negativo) conta como pago. */
export function isSettled(balances: readonly CurrencyBalance[]): boolean {
  return balances.every((b) => b.balanceMinor <= 0n);
}

function deny(reason: DownloadDenial): DownloadDecision {
  return { allowed: false, reason };
}
