"use server";
// Server actions dos painéis de negócio (ADR-036, Fase 7): financeiro, comercial, conteúdo e as metas do Centro de
// Comando. Só traduzem o formulário para os casos de uso; as regras estão em src/application/panels/ e na base.
// Agem sempre em nome de quem está na sessão. Uma acção que tira o formulário da página redirecciona com ?feito=
// (padrão da falha 20, done-notice.ts).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { BusinessFailure } from "@/application/panels/business-common";
import { decideExpense, type CommandFailure } from "@/application/panels/command-center";
import { advancePost, createIdea, requestPiece, schedulePiece, sendContentReport, setPostMetrics, updatePostText } from "@/application/panels/content";
import { createPayable, sendFinanceReport, settlePayable } from "@/application/panels/finance";
import { startProduction } from "@/application/panels/flow";
import { authorizePayroll, setStaffSalary } from "@/application/panels/payroll";
import { addFollowUp, claimLead, completeFollowUp, moveLeadStage, setLeadValue, setSalesTarget } from "@/application/panels/sales";
import type { StaffRole } from "@/domain/identity/permissions";
import { panelPath } from "@/domain/panels/access";
import { commandDeps } from "@/infra/panels/command-store";
import { contentDeps } from "@/infra/panels/content-store";
import { financeDeps } from "@/infra/panels/finance-store";
import { flowDeps } from "@/infra/panels/flow-store";
import { payrollDeps } from "@/infra/panels/payroll-store";
import { salesDeps } from "@/infra/panels/sales-store";
import { workDeps } from "@/infra/panels/work-store";
import { type FormState, text } from "../../../_lib/form";
import { requireStaff } from "../../../_lib/guard";
import { requestContext } from "../../../_lib/request";

function message(f: BusinessFailure | CommandFailure): string {
  switch (f.code) {
    case "own": return "Ninguém decide o próprio pedido.";
    case "forbidden": return "Não tem permissão para esta acção.";
    case "invalid": return f.message;
    case "not_found": return "Já não existe ou não é seu. Actualize a página.";
    case "conflict": return "Mudou entretanto. Actualize a página e tente de novo.";
    case "rate_limited": return `Demasiadas acções seguidas. Tente daqui a ${Math.max(1, Math.ceil(f.retryAfterSeconds / 60))} min.`;
    default: return "Não foi possível concluir. Tente de novo.";
  }
}

const refresh = () => revalidatePath("/admin/painel/[papel]", "page");

/** O painel de quem está na sessão, no mesmo separador, com o aviso de texto fixo (a página volta a validar a vista). */
function back(role: string, form: FormData, key: string): string {
  const vista = text(form, "vista", 20);
  const v = /^[a-z]{3,20}$/.test(vista) ? `vista=${vista}&` : "";
  return `${panelPath(role as StaffRole)}?${v}feito=${key}`;
}

// ── Financeiro ────────────────────────────────────────────────────────────────────────────────

export async function createPayableAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const raw = {
    kind: text(form, "kind", 20), payee: text(form, "payee", 220), description: text(form, "description", 600),
    amount: text(form, "amount", 30), dueOn: text(form, "dueOn", 10), projectId: text(form, "projectId", 64),
  };
  const r = await createPayable(financeDeps(), actor, raw, await requestContext());
  if (!r.ok) return { error: message(r), kept: { payee: raw.payee, description: raw.description } };
  refresh();
  redirect(back(actor.role, form, "conta-registada"));
}

export async function settlePayableAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await settlePayable(financeDeps(), actor, text(form, "payableId", 64), text(form, "to", 12), await requestContext());
  if (!r.ok) return { error: message(r) };
  refresh();
  redirect(back(actor.role, form, r.status === "PAID" ? "conta-paga" : "conta-cancelada"));
}

export async function financeReportAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await sendFinanceReport(financeDeps(), workDeps(), actor, text(form, "note", 1100));
  if (!r.ok) return { error: message(r) };
  refresh();
  return { success: r.notified > 0 ? "Relatório enviado ao Titular." : "Relatório registado. Não há outro titular activo para avisar agora." };
}

/** A mesma decisão do Centro de Comando, a voltar ao separador «Despesas» do painel de quem decide. */
export async function decideFinanceExpenseAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await decideExpense(commandDeps(), actor, text(form, "id", 64), { decision: text(form, "decision", 10), note: text(form, "note", 400) }, await requestContext());
  if (!r.ok) return { error: message(r) };
  refresh();
  redirect(`${panelPath(actor.role as StaffRole)}?vista=despesas&feito=${r.decision === "approve" ? "despesa-aprovada" : "despesa-rejeitada"}`);
}

// ── Comercial ─────────────────────────────────────────────────────────────────────────────────

export async function moveLeadAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await moveLeadStage(salesDeps(), actor, text(form, "leadId", 64), text(form, "to", 20), await requestContext());
  if (!r.ok) return { error: message(r) };
  refresh();
  redirect(back(actor.role, form, r.status === "WON" ? "negocio-ganho" : r.status === "LOST" ? "negocio-perdido" : "negocio-movido"));
}

/** «Proposta ganha → Passar para Produção» (ADR-037 F1): o negócio ganho passa a projecto em Briefing. */
export async function startProductionAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const raw = { name: text(form, "name", 130), type: text(form, "type", 40), target: text(form, "target", 10), email: text(form, "email", 260) };
  const r = await startProduction(flowDeps(), actor, text(form, "leadId", 64), raw, await requestContext());
  if (!r.ok) return { error: message(r), kept: { name: raw.name, email: raw.email } };
  refresh();
  redirect(back(actor.role, form, "passado-producao"));
}

export async function leadValueAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await setLeadValue(salesDeps(), actor, text(form, "leadId", 64), text(form, "amount", 30), await requestContext());
  if (!r.ok) return { error: message(r) };
  refresh();
  return { success: "Valor guardado." };
}

export async function claimLeadAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await claimLead(salesDeps(), actor, text(form, "leadId", 64), await requestContext());
  if (!r.ok) return { error: message(r) };
  refresh();
  redirect(back(actor.role, form, "pedido-assumido"));
}

export async function addFollowUpAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const subject = text(form, "subject", 220);
  const r = await addFollowUp(salesDeps(), actor, { leadId: text(form, "leadId", 64), type: text(form, "type", 20), subject, dueAt: text(form, "dueAt", 20) });
  if (!r.ok) return { error: message(r), kept: { subject } };
  refresh();
  return { success: "Follow-up marcado." };
}

export async function completeFollowUpAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await completeFollowUp(salesDeps(), actor, text(form, "activityId", 64));
  if (!r.ok) return { error: message(r) };
  refresh();
  redirect(back(actor.role, form, "follow-up-concluido"));
}

export async function setTargetAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await setSalesTarget(salesDeps(), actor, {
    userId: text(form, "userId", 64), month: text(form, "month", 7), target: text(form, "target", 30),
  }, await requestContext());
  if (!r.ok) return { error: message(r) };
  refresh();
  return { success: "Meta guardada. O comercial foi avisado." };
}

// ── Salários (Centro de Comando, só o titular; ADR-039) ──────────────────────────────────────

export async function setSalaryAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const raw = { userId: text(form, "userId", 64), amount: text(form, "amount", 30), from: text(form, "from", 7) };
  const r = await setStaffSalary(payrollDeps(), actor, raw, await requestContext());
  if (!r.ok) return { error: message(r), kept: { amount: raw.amount } };
  refresh();
  return { success: "Salário guardado." };
}

export async function authorizePayrollAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const month = text(form, "month", 7);
  const r = await authorizePayroll(payrollDeps(), actor, { month, dueOn: text(form, "dueOn", 10), assigneeId: text(form, "assigneeId", 64) }, await requestContext());
  if (!r.ok) return { error: message(r) };
  refresh();
  const mes = /^\d{4}-\d{2}$/.test(month) ? `&mes=${month}` : "";
  redirect(`${panelPath("OWNER")}?vista=salarios${mes}&feito=${r.taskCreated ? "salarios-autorizados" : "salarios-autorizados-sem-tarefa"}`);
}

// ── Conteúdo ──────────────────────────────────────────────────────────────────────────────────

const postFields = (form: FormData) => ({
  clientId: text(form, "clientId", 64), platform: text(form, "platform", 20), format: text(form, "format", 20),
  caption: text(form, "caption", 2300), hashtags: text(form, "hashtags", 2000),
});

export async function createIdeaAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const raw = postFields(form);
  const r = await createIdea(contentDeps(), actor, raw, await requestContext());
  if (!r.ok) return { error: message(r), kept: { caption: raw.caption, hashtags: raw.hashtags } };
  refresh();
  redirect(back(actor.role, form, "ideia-criada"));
}

export async function schedulePieceAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await schedulePiece(contentDeps(), actor, { ...postFields(form), editJobId: text(form, "editJobId", 64), scheduledFor: text(form, "scheduledFor", 20) }, await requestContext());
  if (!r.ok) return { error: message(r) };
  refresh();
  redirect(back(actor.role, form, "peca-agendada"));
}

export async function advancePostAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await advancePost(contentDeps(), actor, text(form, "postId", 64), {
    to: text(form, "to", 20), scheduledFor: text(form, "scheduledFor", 20), externalUrl: text(form, "externalUrl", 520),
  }, await requestContext());
  if (!r.ok) return { error: message(r) };
  refresh();
  redirect(back(actor.role, form, r.status === "PUBLISHED" ? "publicacao-publicada" : r.status === "ARCHIVED" ? "publicacao-arquivada" : "publicacao-movida"));
}

export async function updatePostAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const { platform, format, caption, hashtags } = postFields(form);
  const r = await updatePostText(contentDeps(), actor, text(form, "postId", 64), { platform, format, caption, hashtags }, await requestContext());
  if (!r.ok) return { error: message(r) };
  refresh();
  return { success: "Texto guardado." };
}

export async function postMetricsAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await setPostMetrics(contentDeps(), actor, text(form, "postId", 64), {
    reach: text(form, "reach", 15), impressions: text(form, "impressions", 15), engagements: text(form, "engagements", 15),
    clicks: text(form, "clicks", 15), saves: text(form, "saves", 15), shares: text(form, "shares", 15), externalUrl: text(form, "externalUrl", 520),
  }, await requestContext());
  if (!r.ok) return { error: message(r) };
  refresh();
  return { success: "Métricas guardadas." };
}

export async function requestPieceAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const title = text(form, "title", 220);
  const description = text(form, "description", 2100);
  const r = await requestPiece(contentDeps(), actor, {
    postId: text(form, "postId", 64), producerId: text(form, "producerId", 64), title, description, due: text(form, "due", 10),
  }, await requestContext());
  if (!r.ok) return { error: message(r), kept: { title, description } };
  refresh();
  return { success: r.notified > 0 ? "Pedido enviado. O produtor foi avisado." : "Pedido registado." };
}

export async function contentReportAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await sendContentReport(contentDeps(), workDeps(), actor, text(form, "month", 7));
  if (!r.ok) return { error: message(r) };
  refresh();
  return { success: r.notified > 0 ? "Relatório enviado ao Titular." : "Relatório registado. Não há outro titular activo para avisar agora." };
}
