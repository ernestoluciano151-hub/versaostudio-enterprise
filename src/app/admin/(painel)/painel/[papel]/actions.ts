"use server";
// Server actions dos painéis (ADR-034, Fases 4 e 5). Só traduzem o formulário para os casos de uso; as regras
// estão em src/application/panels/ e na base. Agem sempre em nome de quem está na sessão: em supervisão o único
// formulário é o comentário de quem supervisiona, e mesmo que alguém forje outro a acção é do próprio, nunca do
// supervisionado.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createTask, reassignTask, type AdminFailure } from "@/application/panels/admin-panel";
import { commentOnMember, decideApproval, decideExpense, markReportRead, type CommandFailure } from "@/application/panels/command-center";
import { type WorkFailure, logWork, markNotificationsRead, reportToOwner, updateTaskStatus } from "@/application/panels/work";
import { panelPath } from "@/domain/panels/access";
import { adminDeps } from "@/infra/panels/admin-store";
import { commandDeps } from "@/infra/panels/command-store";
import { workDeps } from "@/infra/panels/work-store";
import { type FormState, text } from "../../../_lib/form";
import { requireStaff } from "../../../_lib/guard";
import { requestContext } from "../../../_lib/request";

function message(f: WorkFailure | CommandFailure | AdminFailure): string {
  switch (f.code) {
    case "own": return "Ninguém decide o próprio pedido.";
    case "forbidden": return "Não tem permissão para esta acção.";
    case "invalid": return f.message;
    case "not_found": return "Já não existe ou não é sua. Actualize a página.";
    case "conflict": return "Mudou entretanto. Actualize a página e tente de novo.";
    case "rate_limited": return `Demasiadas acções seguidas. Tente daqui a ${Math.max(1, Math.ceil(f.retryAfterSeconds / 60))} min.`;
  }
}

const refresh = () => revalidatePath("/admin/painel/[papel]", "page");

export async function updateTaskStatusAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await updateTaskStatus(workDeps(), actor, text(form, "taskId", 64), text(form, "status", 20));
  if (!r.ok) return { error: message(r) };
  refresh();
  return { success: "Estado guardado." };
}

export async function logWorkAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const summary = text(form, "summary", 600);
  const r = await logWork(workDeps(), actor, summary);
  if (!r.ok) return { error: message(r), kept: { summary } };
  refresh();
  return { success: "Registado." };
}

export async function reportAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const attachment = text(form, "attachment", 64);
  const r = await reportToOwner(workDeps(), actor, {
    kind: text(form, "kind", 30),
    urgent: text(form, "urgent", 5) === "sim",
    message: text(form, "message", 4100),
    attachmentFileId: attachment ? attachment : null,
  });
  if (!r.ok) return { error: message(r) };
  refresh();
  return { success: r.notified > 0 ? "Enviado ao Titular." : "Registado. Não há outro titular activo para avisar agora." };
}

export async function markReadAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const id = text(form, "notificationId", 64);
  const r = await markNotificationsRead(workDeps(), actor, id ? id : null);
  if (!r.ok) return { error: message(r) };
  refresh();
  return {};
}

// ── Fase 5: Centro de Comando e painel do Administrador ───────────────────────────────────────

const decision = (form: FormData) => ({ decision: text(form, "decision", 10), note: text(form, "note", 400) });

export async function decideApprovalAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await decideApproval(commandDeps(), actor, text(form, "id", 64), decision(form), await requestContext());
  if (!r.ok) return { error: message(r) };
  // O pedido sai da fila e o formulário com ele: a confirmação vai no endereço (done-notice.ts).
  refresh();
  redirect(`${panelPath("OWNER")}?feito=${r.decision === "approve" ? "aprovado" : "rejeitado"}`);
}

export async function decideExpenseAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await decideExpense(commandDeps(), actor, text(form, "id", 64), decision(form), await requestContext());
  if (!r.ok) return { error: message(r) };
  refresh();
  redirect(`${panelPath("OWNER")}?feito=${r.decision === "approve" ? "despesa-aprovada" : "despesa-rejeitada"}`);
}

export async function markReportReadAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await markReportRead(commandDeps(), actor, text(form, "reportId", 64));
  if (!r.ok) return { error: message(r) };
  refresh();
  return {};
}

export async function commentAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const body = text(form, "text", 1100);
  const r = await commentOnMember(commandDeps(), actor, text(form, "memberId", 64), body);
  if (!r.ok) return { error: message(r), kept: { text: body } };
  return { success: "Comentário enviado." };
}

export async function createTaskAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await createTask(adminDeps(), actor, {
    title: text(form, "title", 220), description: text(form, "description", 4100), priority: text(form, "priority", 10),
    due: text(form, "due", 10), assigneeId: text(form, "assigneeId", 64), projectId: text(form, "projectId", 64),
  }, await requestContext());
  if (!r.ok) return { error: message(r) };
  refresh();
  return { success: "Tarefa criada." };
}

export async function reassignTaskAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await reassignTask(adminDeps(), actor, text(form, "taskId", 64), text(form, "assigneeId", 64), await requestContext());
  if (!r.ok) return { error: message(r) };
  refresh();
  return { success: "Responsável guardado." };
}
