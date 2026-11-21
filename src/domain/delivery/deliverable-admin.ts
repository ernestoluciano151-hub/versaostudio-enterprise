// Entregáveis no backoffice (ADR-027): regras puras de retirar do cliente, tirar um ficheiro e
// eliminar, e o que o cliente vê agora. Quem chama carrega os factos dentro do contexto da
// organização; a base volta a impor o que importa (updates condicionais, FKs RESTRICT, triggers).
import { type CurrencyBalance, type DownloadDenial, decideDownload } from "./download-policy";

/** Como na base (enum DeliverableStatus). */
export const DELIVERABLE_STATUSES = ["DRAFT", "PUBLISHED", "CLIENT_REVIEW", "REVISION_REQUESTED", "APPROVED", "ARCHIVED", "PURGED"] as const;
export type DeliverableStatus = (typeof DELIVERABLE_STATUSES)[number];
export type AccessType = "CLIENT_ONLY" | "PASSWORD" | "PUBLIC_LINK";

/** Estados em que o entregável está com o cliente (com publishedAt preenchido). */
export const CLIENT_FACING: ReadonlySet<DeliverableStatus> = new Set(["PUBLISHED", "CLIENT_REVIEW", "REVISION_REQUESTED", "APPROVED"]);

export const DELIVERABLE_STATUS_LABELS: Record<DeliverableStatus, string> = {
  DRAFT: "Rascunho",
  PUBLISHED: "Publicado",
  CLIENT_REVIEW: "Em revisão pelo cliente",
  REVISION_REQUESTED: "Revisão pedida",
  APPROVED: "Aprovado",
  ARCHIVED: "Retirado do cliente",
  PURGED: "Eliminado",
};

export const ACCESS_TYPE_LABELS: Record<AccessType, string> = {
  CLIENT_ONLY: "Só o cliente, no portal",
  PASSWORD: "Com palavra-passe",
  PUBLIC_LINK: "Link público",
};

export interface DeliverableState {
  readonly status: DeliverableStatus;
  readonly publishedAt: Date | null;
}

/** Com o cliente: estado de entrega e data de publicação (a mesma regra do download). */
export function isClientFacing(d: DeliverableState): boolean {
  return CLIENT_FACING.has(d.status) && d.publishedAt !== null;
}

/** D1: «Retirar do cliente» só num entregável com o cliente. Passa a ARCHIVED; publishedAt fica. */
export function canWithdraw(d: DeliverableState): boolean {
  return isClientFacing(d);
}

/** Tirar um ficheiro: só com o entregável fora do cliente e não eliminado. */
export function canDetachFile(d: DeliverableState): boolean {
  return !isClientFacing(d) && d.status !== "PURGED";
}

export type DeleteMode = "hard" | "purge";

/**
 * D2: nunca publicado e sem registos de acesso → apaga-se a linha (os ficheiros saem do entregável e
 * ficam na biblioteca). Caso contrário → PURGED: o FileAccessLog é só de acrescentar e a FK é
 * RESTRICT, por isso a linha fica; os ficheiros saem e ficam eliminados com 30 dias de restauro.
 * null = já eliminado.
 */
export function deleteMode(d: DeliverableState, hasAccessLogs: boolean): DeleteMode | null {
  if (d.status === "PURGED") return null;
  return d.publishedAt === null && !hasAccessLogs ? "hard" : "purge";
}

/** O título escrito para confirmar a eliminação: igual, sem contar espaços nas pontas. */
export function deleteConfirmed(title: string, typed: string): boolean {
  return typed.trim() !== "" && typed.trim() === title.trim();
}

// ── O que o cliente vê agora (D3, ajustado pelo responsável a 21/11) ──────────────────────────

export interface ClientViewFacts {
  readonly status: DeliverableStatus;
  readonly publishedAt: Date | null;
  readonly accessType: AccessType;
  readonly isProtected: boolean;
  readonly expiresAt: Date | null;
  readonly downloadLimit: number | null;
  readonly downloadCount: number;
  readonly released: boolean;
  readonly balances: readonly CurrencyBalance[];
  readonly hasIssuedInvoice: boolean;
  readonly now: Date;
}

export type ClientView =
  | { readonly kind: "available"; readonly released: boolean }
  | { readonly kind: "hidden" | "expired" | "limit_reached" | "payment_pending" };

/** A mesma decisão do download do cliente (decideDownload), para mostrar à equipa o que ele vê. */
export function clientView(f: ClientViewFacts): ClientView {
  const decision = decideDownload({
    audience: "client",
    deliverable: {
      isProtected: f.isProtected, published: isClientFacing(f), accessType: f.accessType, expiresAt: f.expiresAt,
      purged: f.status === "PURGED", downloadLimit: f.downloadLimit, downloadCount: f.downloadCount, released: f.released,
    },
    balances: f.balances,
    hasIssuedInvoice: f.hasIssuedInvoice,
    now: f.now,
  });
  if (decision.allowed) return { kind: "available", released: f.isProtected && f.released };
  const map: Record<DownloadDenial, Exclude<ClientView["kind"], "available">> = {
    NOT_FOUND: "hidden", EXPIRED: "expired", LIMIT_REACHED: "limit_reached", PAYMENT_REQUIRED: "payment_pending",
  };
  return { kind: map[decision.reason] };
}

/** Texto para toda a equipa com deliverable:read. Sem valores: o detalhe financeiro é à parte. */
export function clientViewLabel(v: ClientView): string {
  switch (v.kind) {
    case "available": return v.released ? "Disponível ao cliente (libertado pela administração)" : "Disponível ao cliente";
    case "hidden": return "O cliente não o vê";
    case "expired": return "Prazo terminado: o cliente já não descarrega";
    case "limit_reached": return "Limite de downloads atingido";
    case "payment_pending": return "Bloqueado: pagamento pendente";
  }
}

// ── Saldo para quem tem ledger:read (D3) ────────────────────────────────────────────────────────

/** Casas decimais da menor unidade (ISO 4217). As moedas do estúdio (AOA, USD, EUR) têm 2. */
const MINOR_DIGITS: Record<string, number> = { JPY: 0, KRW: 0, XOF: 0, XAF: 0, CVE: 0, KWD: 3, BHD: 3, OMR: 3, TND: 3 };

/** Montante na menor unidade, à maneira de Angola: «1 234 567,89 AOA». Sem Float (CLAUDE.md regra 1). */
export function formatMinor(amountMinor: bigint, currency: string): string {
  const digits = MINOR_DIGITS[currency] ?? 2;
  const negative = amountMinor < 0n;
  const abs = negative ? -amountMinor : amountMinor;
  const unit = 10n ** BigInt(digits);
  const whole = (abs / unit).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const fraction = digits > 0 ? `,${(abs % unit).toString().padStart(digits, "0")}` : "";
  return `${negative ? "−" : ""}${whole}${fraction} ${currency}`;
}

/** Uma linha por moeda: positivo = o cliente deve; negativo = crédito a favor do cliente. */
export function balanceLabel(b: CurrencyBalance): string {
  if (b.balanceMinor > 0n) return `Em dívida: ${formatMinor(b.balanceMinor, b.currency)}`;
  if (b.balanceMinor < 0n) return `Crédito do cliente: ${formatMinor(-b.balanceMinor, b.currency)}`;
  return `Liquidado (${b.currency})`;
}
