// Regra de fecho de caixa (REFERENCES-ANALYSIS §4, blueprint Hetzner, regra de ouro 1):
// nenhum cliente descarrega um entregável protegido de um projecto com saldo em aberto.
// Função pura: decide com os factos que recebe. Quem a chama carrega-os do servidor, nunca do cliente.

import type { Money } from "../shared/money";

export type FinancialStatus = "PAGO" | "PARCIAL" | "PENDENTE" | "BLOQUEADO";

export interface DownloadRequest {
  readonly actor: {
    readonly userId: string;
    readonly organizationId: string;
    /** Resultado de requirePermission(actor, "delivery:download"), resolvido no servidor. */
    readonly hasDownloadPermission: boolean;
  };
  /** null quando o entregável não existe (ou foi pedido com um id inválido). */
  readonly deliverable: {
    readonly id: string;
    readonly projectId: string;
    readonly isProtected: boolean;
  } | null;
  readonly project: {
    readonly id: string;
    readonly organizationId: string;
    readonly financialStatus: FinancialStatus;
    readonly balance: Money;
  } | null;
}

export type DownloadDecision =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly reason: DownloadDenial };

export type DownloadDenial =
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "PAYMENT_REQUIRED";

export function decideDownload(request: DownloadRequest): DownloadDecision {
  const { actor, deliverable, project } = request;

  // Sem entregável ou projecto, ou de outra organização: a resposta é a mesma (NOT_FOUND),
  // para não confirmar a quem não tem acesso que o ficheiro existe (IDOR).
  if (!deliverable || !project || deliverable.projectId !== project.id) return deny("NOT_FOUND");
  if (project.organizationId !== actor.organizationId) return deny("NOT_FOUND");

  if (!actor.hasDownloadPermission) return deny("FORBIDDEN");

  if (deliverable.isProtected && !isSettled(project)) return deny("PAYMENT_REQUIRED");

  return { allowed: true };
}

/** financialStatus === 'PAGO' && saldo === 0. As duas condições, não uma ou outra. */
export function isSettled(project: NonNullable<DownloadRequest["project"]>): boolean {
  return project.financialStatus === "PAGO" && project.balance.amountMinor === 0n;
}

function deny(reason: DownloadDenial): DownloadDecision {
  return { allowed: false, reason };
}
