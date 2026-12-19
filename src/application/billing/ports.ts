// Portas dos pagamentos por referência (ADR-046 §3). A aplicação descreve o que precisa; a infra implementa
// (src/infra/payments). Nada aqui conhece a AppyPay, o Prisma nem o Redis.
import type { Clock } from "@/application/identity/ports";
import type { RateLimiter, StorageRequestContext } from "@/application/storage/ports";
import type { Actor } from "@/domain/identity/authorization";
import type { CaptureAlert, ManualPaymentKind, PaymentRequestStatus, RequestPaymentMethod } from "@/domain/billing/payment-request";
import type { PaymentStatus } from "@/domain/billing/payment-state";
import type { GatewayCharge, VerificationAlert } from "@/domain/billing/payment-verification";

// ── Gateway ─────────────────────────────────────────────────────────────────────────────────────

/** Validade pedida ao gateway (D4). O site não a assume: guarda e mostra a data que vier na resposta. */
export const REQUESTED_VALIDITY_HOURS = 72;

/** Os dados para pagar, como o gateway os devolveu. */
export interface GatewayReference {
  readonly entity: string;
  readonly reference: string;
  readonly expiresAt: Date;
}

/** Uma cobrança lida do gateway, já traduzida para os termos do domínio. */
export interface GatewayChargeSnapshot extends GatewayCharge {
  /** Identificador da cobrança no gateway. */
  readonly providerRef: string | null;
  /** O estado tal como veio, para registo. Nunca decide nada. */
  readonly rawStatus: string | null;
  readonly reference: GatewayReference | null;
}

export interface CreateChargeInput {
  /** Identificador nosso, com o prefixo do site (D9). */
  readonly merchantRef: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  /** Já limpa por `gatewayDescription`. */
  readonly description: string;
  readonly validityHours: number;
}

export type CreateChargeResult =
  | { readonly outcome: "created"; readonly charge: GatewayChargeSnapshot }
  /** O gateway respondeu que não. É definitivo: não há cobrança. */
  | { readonly outcome: "rejected"; readonly code: string }
  /** Não se sabe se a cobrança ficou criada (tempo limite, rede, erro do gateway). Consulta-se antes de repetir. */
  | { readonly outcome: "unconfirmed" };

export type GetChargeResult =
  | { readonly outcome: "found"; readonly charge: GatewayChargeSnapshot }
  | { readonly outcome: "not_found" }
  | { readonly outcome: "unavailable" };

/**
 * O gateway de pagamentos visto pela aplicação. O ADR-006 chama-lhe `PaymentProvider`; aqui o nome é outro
 * porque `PaymentProvider` já é o enum do Prisma. Nenhum método lança por falha do gateway: devolve o desfecho.
 */
export interface PaymentGateway {
  createCharge(input: CreateChargeInput): Promise<CreateChargeResult>;
  /**
   * A consulta que confirma tudo (CLAUDE.md, regra 3). Pelo identificador nosso; com `providerRef` (o identificador
   * da cobrança que o gateway devolveu ao criá-la), o adaptador pode ir por ele primeiro. Só conta a cobrança que
   * traz o identificador nosso.
   */
  getCharge(merchantRef: string, providerRef?: string | null): Promise<GetChargeResult>;
}

// ── Base de dados ───────────────────────────────────────────────────────────────────────────────

export interface ReferenceView {
  readonly entity: string;
  readonly reference: string;
  readonly expiresAt: Date;
}

export interface RequestPaymentRow {
  readonly id: string;
  readonly status: PaymentStatus;
  /** Referência, cash ou TPA (ADR-049). */
  readonly method: RequestPaymentMethod;
  /** O n.º do talão, num pagamento por TPA. */
  readonly slip: string | null;
  /** Quem deu o pagamento por recebido ao balcão (cash ou TPA). */
  readonly confirmedByName: string | null;
  readonly merchantRef: string;
  readonly initiatedAt: Date;
  readonly expiresAt: Date | null;
  readonly capturedAt: Date | null;
  readonly reference: ReferenceView | null;
}

export interface PaymentRequestRow {
  readonly id: string;
  readonly clientId: string;
  readonly clientName: string;
  readonly projectId: string | null;
  readonly projectCode: string | null;
  readonly description: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly status: PaymentRequestStatus;
  readonly createdAt: Date;
  readonly paidAt: Date | null;
  readonly cancelledAt: Date | null;
}

export interface PaymentRequestDetail extends PaymentRequestRow {
  readonly createdByName: string | null;
  readonly cancelledByName: string | null;
  readonly cancelReason: string | null;
  /** Do mais recente para o mais antigo. */
  readonly payments: readonly RequestPaymentRow[];
}

export interface PaymentRequestFilters {
  readonly status: PaymentRequestStatus | null;
  readonly clientId: string | null;
}

export interface NewRequestDraft {
  readonly clientId: string;
  readonly projectId: string | null;
  readonly description: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  /** SHA-256 do código do link. O código só existe na resposta dada a quem criou o pedido. */
  readonly codeHash: string;
  readonly merchantRef: string;
  readonly idempotencyKey: string;
}

/** O que é preciso para pedir a cobrança de um pagamento ao gateway e para o verificar. */
export interface PaymentUnderWatch {
  readonly paymentId: string;
  readonly organizationId: string;
  readonly requestId: string;
  readonly status: PaymentStatus;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly merchantRef: string;
  readonly initiatedAt: Date;
  readonly expiresAt: Date | null;
  /** Descrição do pedido, para pedir a cobrança ao gateway. */
  readonly description: string;
}

export type OpenRequestOutcome =
  | { readonly outcome: "created"; readonly requestId: string; readonly payment: PaymentUnderWatch }
  /** A mesma chave e os mesmos dados: devolve o que já existe, sem criar nada. */
  | { readonly outcome: "replayed"; readonly requestId: string; readonly payment: PaymentUnderWatch }
  /** A mesma chave com outros dados. */
  | { readonly outcome: "key_reused" }
  | { readonly outcome: "client_not_found" }
  | { readonly outcome: "project_not_found" };

export type AddPaymentOutcome =
  | { readonly outcome: "created"; readonly payment: PaymentUnderWatch }
  | { readonly outcome: "replayed"; readonly payment: PaymentUnderWatch }
  | { readonly outcome: "key_reused" }
  | { readonly outcome: "not_found" }
  | { readonly outcome: "not_open" }
  /** Já há um pagamento em curso ou confirmado neste pedido (D11; índice único na base). */
  | { readonly outcome: "payment_in_course" };

export type CancelRequestOutcome = "ok" | "not_found" | "not_open";

/** Cash ou TPA (ADR-049): a forma e, no TPA, o n.º do talão já normalizado. */
export interface ManualPayment {
  readonly kind: ManualPaymentKind;
  readonly slip: string | null;
}

export type OpenPaidRequestOutcome =
  | { readonly outcome: "created"; readonly requestId: string; readonly paymentId: string }
  /** A mesma chave e os mesmos dados: devolve o que já existe, sem criar nada. */
  | { readonly outcome: "replayed"; readonly requestId: string; readonly paymentId: string }
  | { readonly outcome: "key_reused" }
  | { readonly outcome: "client_not_found" }
  | { readonly outcome: "project_not_found" }
  /** Este talão já está noutro pagamento. */
  | { readonly outcome: "slip_used" };

export type ManualPaymentOutcome =
  | { readonly outcome: "recorded"; readonly paymentId: string }
  | { readonly outcome: "replayed"; readonly paymentId: string }
  | { readonly outcome: "key_reused" }
  | { readonly outcome: "not_found" }
  | { readonly outcome: "not_open" }
  | { readonly outcome: "slip_used" };

export interface ReferenceToAttach extends GatewayReference {
  readonly providerRef: string | null;
  readonly rawStatus: string | null;
}

/** Resposta a uma mudança de estado: se foi esta chamada a mudar, e o estado em que o pagamento ficou. */
export interface PaymentChange {
  readonly applied: boolean;
  readonly status: PaymentStatus;
}

export interface CaptureChange extends PaymentChange {
  /** Estado do pedido depois da confirmação. */
  readonly requestStatus: PaymentRequestStatus;
  readonly alert: CaptureAlert | null;
}

/** O que a página pública pode saber de um pedido. Sem identificadores internos nem contactos. */
export interface PublicRequestRecord {
  readonly clientName: string;
  readonly description: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly status: PaymentRequestStatus;
  /** O pagamento mais recente do pedido. */
  readonly lastPayment: { readonly status: PaymentStatus; readonly expiresAt: Date | null; readonly reference: ReferenceView | null } | null;
  /** O pagamento em curso, se houver: é o que o verificador acompanha. */
  readonly watch: PaymentUnderWatch | null;
}

/** O que o formulário do pedido oferece: os clientes da organização e os projectos do cliente escolhido. */
export interface RequestTargets {
  readonly clients: readonly { readonly id: string; readonly name: string }[];
  readonly projects: readonly { readonly id: string; readonly code: string; readonly name: string }[];
}

export interface PaymentsStore {
  // ── Com actor (backoffice): a base impõe a organização (RLS) e as regras do pedido (migração 025). ──

  list(actor: Actor, filters: PaymentRequestFilters, limit: number): Promise<readonly PaymentRequestRow[]>;
  find(actor: Actor, requestId: string): Promise<PaymentRequestDetail | null>;
  /**
   * Na mesma transacção: o pedido (por pagar), o débito no livro-razão, o primeiro pagamento (iniciado, com o
   * identificador e a chave de idempotência) e o AuditLog.
   */
  openRequest(actor: Actor, draft: NewRequestDraft, request: StorageRequestContext): Promise<OpenRequestOutcome>;
  /** Outro pagamento no mesmo pedido (D11), com AuditLog. A dívida não muda: não há débito novo. */
  addPayment(actor: Actor, requestId: string, input: { readonly merchantRef: string; readonly idempotencyKey: string }, request: StorageRequestContext): Promise<AddPaymentOutcome>;
  /**
   * Na mesma transacção: o pedido passa a cancelado, com motivo e quem cancelou, entra o estorno do débito e o
   * AuditLog. O pagamento em curso não muda: a referência continua a poder ser paga no banco até expirar.
   */
  cancelRequest(actor: Actor, requestId: string, reason: string, request: StorageRequestContext): Promise<CancelRequestOutcome>;
  /**
   * Cash ou TPA no «Novo pedido» (ADR-049), na mesma transacção: o pedido, o débito, o pagamento já confirmado por
   * quem o regista e tudo o que `capturePayment` faz a seguir (crédito, pedido pago, AuditLog CRITICAL, evento, aviso
   * ao Financeiro e comprovativo). Não pede nada ao gateway.
   */
  openPaidRequest(actor: Actor, draft: NewRequestDraft, payment: ManualPayment, request: StorageRequestContext): Promise<OpenPaidRequestOutcome>;
  /**
   * Cash ou TPA num pedido por pagar (ADR-049), na mesma transacção: o pagamento já confirmado e o mesmo que em
   * `openPaidRequest`. A referência já dada fica como está, até expirar (D6).
   */
  recordManualPayment(
    actor: Actor, requestId: string, input: ManualPayment & { readonly merchantRef: string; readonly idempotencyKey: string }, request: StorageRequestContext,
  ): Promise<ManualPaymentOutcome>;
  /** Clientes activos da organização e, com um cliente, os seus projectos não cancelados. Só para escolher; quem valida é o openRequest. */
  requestTargets(actor: Actor, clientId: string | null, limit: number): Promise<RequestTargets>;

  // ── Sem actor (verificador, página pública, tarefa): por funções de consulta próprias, sem dados de contacto. ──

  findWatch(by: { readonly paymentId: string } | { readonly merchantRef: string }): Promise<PaymentUnderWatch | null>;
  /** Os pagamentos por confirmar, do mais antigo para o mais recente. */
  listAwaiting(limit: number): Promise<readonly PaymentUnderWatch[]>;
  publicView(codeHash: string): Promise<PublicRequestRecord | null>;
  /** O identificador da cobrança no gateway, guardado quando a referência foi criada. `null` se ainda não há. */
  findProviderRef(payment: Pick<PaymentUnderWatch, "paymentId" | "organizationId">): Promise<string | null>;

  /** Iniciado → pendente, com a referência guardada. Repetir não muda nada. */
  attachReference(payment: Pick<PaymentUnderWatch, "paymentId" | "organizationId">, reference: ReferenceToAttach): Promise<PaymentChange>;
  /**
   * Por confirmar → falhado ou expirado. O pedido e a dívida ficam como estão (D11). Só fecha se o pagamento
   * ainda estiver no estado em que foi visto (`payment.status`): quem decidiu com dados velhos não muda nada.
   */
  closePayment(payment: Pick<PaymentUnderWatch, "paymentId" | "organizationId" | "status">, to: "FAILED" | "EXPIRED", detail: { readonly code: string; readonly rawStatus: string | null }): Promise<PaymentChange>;
  /**
   * Na mesma transacção, e só se o pagamento ainda estiver por confirmar: pagamento confirmado, crédito no
   * livro-razão (um só por pagamento), pedido pago (ou alerta, se já estava fechado), AuditLog e o evento
   * `PaymentCaptured` no outbox. Com `feeMinor` > 0, também a comissão no pagamento e no livro-razão (fora do
   * saldo do projecto). Ainda na mesma transacção: o aviso «pago, por facturar» ao Financeiro (D6) e o
   * comprovativo por enviar ao cliente (fila `NotificationEvent`). Repetir não duplica nada.
   */
  capturePayment(
    payment: Pick<PaymentUnderWatch, "paymentId" | "organizationId">,
    detail: { readonly providerRef: string | null; readonly rawStatus: string | null; readonly feeMinor: bigint },
  ): Promise<CaptureChange>;
}

// ── Outras peças ────────────────────────────────────────────────────────────────────────────────

/** O código do link /pagar/<código>. Com pelo menos 128 bits de aleatoriedade; só o SHA-256 fica na base. */
export interface PayCodeFactory {
  create(): { readonly code: string; readonly hash: string };
  hash(code: string): string;
}

export type PaymentAlertKind = VerificationAlert | CaptureAlert;

/** Um alerta de dinheiro: alguém da equipa tem de olhar. Sem segredos nem contactos. */
export interface PaymentAlerts {
  raise(alert: { readonly kind: PaymentAlertKind; readonly organizationId: string; readonly paymentId: string; readonly merchantRef: string }): Promise<void>;
}

// ── Avisos do gateway (webhook) ─────────────────────────────────────────────────────────────────

/** Um aviso aceite, pronto a guardar. Nada do que traz decide o estado de um pagamento. */
export interface GatewayNotice {
  /** SHA-256 do corpo recebido: dois avisos iguais são o mesmo aviso. */
  readonly eventId: string;
  /** O corpo, como JSON. */
  readonly payload: Readonly<Record<string, unknown>>;
  readonly sourceIp: string | null;
}

export interface NoticeReceipt {
  /** Já tinha chegado um aviso igual. */
  readonly repeated: boolean;
  /** O aviso igual já foi tratado até ao fim: a verificação que pediu foi feita. */
  readonly processed: boolean;
}

export type NoticeSettlement = { readonly processed: true } | { readonly processed: false; readonly error: string };

/** O registo dos avisos recebidos (PaymentProviderEvent), sempre na organização do pagamento. */
export interface GatewayNotices {
  /** Guarda o aviso, ou conta mais uma chegada se já existir um igual. */
  record(payment: Pick<PaymentUnderWatch, "paymentId" | "organizationId">, notice: GatewayNotice): Promise<NoticeReceipt>;
  /** Como acabou o tratamento: verificado, ou o motivo por que ficou por verificar. */
  settle(payment: Pick<PaymentUnderWatch, "paymentId" | "organizationId">, eventId: string, result: NoticeSettlement): Promise<void>;
}

/** O valor secreto do cabeçalho do aviso. Fica fechado na infra: a aplicação só pergunta se o que veio é igual. */
export interface NoticeSecret {
  /** Comparação em tempo constante. */
  matches(candidate: string): boolean;
}

export interface PaymentsDeps {
  readonly store: PaymentsStore;
  readonly gateway: PaymentGateway;
  readonly limiter: RateLimiter;
  readonly clock: Clock;
  readonly codes: PayCodeFactory;
  /** 16 bytes de um gerador criptográfico, para o identificador de cada cobrança. */
  readonly entropy: { bytes(length: number): Uint8Array };
  readonly alerts: PaymentAlerts;
  /** APP_URL: o endereço que o link leva. */
  readonly siteUrl: string;
}

/** O que o verificador usa. O webhook, a página aberta e a tarefa periódica recebem todos isto. */
export type VerifierDeps = Pick<PaymentsDeps, "store" | "gateway" | "limiter" | "clock" | "alerts">;

export interface NoticeDeps extends VerifierDeps {
  readonly notices: GatewayNotices;
  readonly secret: NoticeSecret;
}
