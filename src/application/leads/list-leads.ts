// Lista dos pedidos de orçamento no backoffice (SP-3, ADR-032). Só para quem tem lead:read (rbac.md).
import { type Actor, scopeOf } from "@/domain/identity/authorization";

export interface LeadRow {
  readonly id: string;
  readonly createdAt: Date;
  readonly name: string;
  readonly phone: string | null;
  readonly email: string | null;
  readonly company: string | null;
  /** NIF indicado no site (ADR-036 D5). */
  readonly taxId: string | null;
  readonly serviceInterest: string | null;
  /** Chave da faixa de orçamento (BUDGET_RANGES); o rótulo vem de budgetLabel. */
  readonly budgetRange: string | null;
  readonly message: string | null;
  readonly status: string;
  readonly utmSource: string | null;
  readonly utmCampaign: string | null;
  readonly referrer: string | null;
  readonly landingPage: string | null;
  /** Responsável: quem o registou no backoffice (ADR-033) ou a quem foi atribuído. */
  readonly ownerName: string | null;
}

export interface LeadReader {
  /** Os mais recentes primeiro, só da organização do actor (filtro + RLS). */
  latest(actor: Actor, limit: number): Promise<readonly LeadRow[]>;
}

export const LEADS_PAGE_SIZE = 100;

export async function listLeads(reader: LeadReader, actor: Actor): Promise<{ ok: true; rows: readonly LeadRow[] } | { ok: false }> {
  if (!scopeOf(actor, "lead:read")) return { ok: false };
  return { ok: true, rows: await reader.latest(actor, LEADS_PAGE_SIZE) };
}
