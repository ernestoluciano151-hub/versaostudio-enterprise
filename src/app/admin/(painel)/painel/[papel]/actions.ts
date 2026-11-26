"use server";
// Server actions dos painéis (ADR-034, Fases 4 e 5). Só traduzem o formulário para os casos de uso; as regras
// estão em src/application/panels/ e na base. Agem sempre em nome de quem está na sessão: em supervisão o único
// formulário é o comentário de quem supervisiona, e mesmo que alguém forje outro a acção é do próprio, nunca do
// supervisionado.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createTask, reassignTask, type AdminFailure } from "@/application/panels/admin-panel";
import { commentOnMember, decideApproval, decideExpense, markReportRead, type CommandFailure } from "@/application/panels/command-center";
import {
  type ProductionFailure, addEditVersion, addProductionNote, advanceEdit, advanceShoot, attachShootFile, commentVersion, createEditJob, createShoot,
  decideEquipmentRequest, requestEquipment, resolveComment, sendApprovedToContent, sendShootToEdit, setProductionBudget, setShootFavorite,
  toggleShootItem,
} from "@/application/panels/production";
import { moveProjectStage } from "@/application/panels/flow";
import { type WorkFailure, logTime, logWork, markNotificationsRead, reportToOwner, updateTaskStatus } from "@/application/panels/work";
import type { StaffRole } from "@/domain/identity/permissions";
import { panelPath } from "@/domain/panels/access";
import { adminDeps } from "@/infra/panels/admin-store";
import { commandDeps } from "@/infra/panels/command-store";
import { flowDeps } from "@/infra/panels/flow-store";
import { productionDeps } from "@/infra/panels/production-store";
import { workDeps } from "@/infra/panels/work-store";
import { type FormState, text } from "../../../_lib/form";
import { requireStaff } from "../../../_lib/guard";
import { requestContext } from "../../../_lib/request";

function message(f: WorkFailure | CommandFailure | AdminFailure | ProductionFailure): string {
  switch (f.code) {
    case "busy": return "Esse equipamento já está reservado nesse período (noutra sessão ou numa reserva).";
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

// ── Fase 6: produção ──────────────────────────────────────────────────────────────────────────

/**
 * Para onde voltar depois de uma acção que tira o formulário da página (padrão da falha 20): o painel de quem está
 * na sessão, no mesmo separador, com o aviso de texto fixo. A vista só passa se for uma palavra curta; a página
 * volta a validá-la contra as vistas do papel.
 */
function back(role: string, form: FormData, key: string): string {
  const vista = text(form, "vista", 20);
  const v = /^[a-z]{3,20}$/.test(vista) ? `vista=${vista}&` : "";
  return `${panelPath(role as StaffRole)}?${v}feito=${key}`;
}

const many = (form: FormData, name: string, max: number) =>
  form.getAll(name).filter((v): v is string => typeof v === "string").slice(0, max).map((v) => v.slice(0, 64));

/** Fase do projecto, um passo (ADR-037 F3). Ao chegar a Entrega, o financeiro é avisado (F5). */
export async function moveProjectStageAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await moveProjectStage(flowDeps(), actor, text(form, "projectId", 64), text(form, "direction", 10), await requestContext());
  if (!r.ok) {
    if (r.code === "invalid" || r.code === "forbidden" || r.code === "not_found" || r.code === "conflict" || r.code === "rate_limited") return { error: message(r) };
    return { error: "Não foi possível concluir. Tente de novo." };
  }
  refresh();
  redirect(back(actor.role, form, r.to !== "DELIVERED" ? "fase-mudada" : r.notified > 0 ? "projecto-entregue" : "projecto-entregue-sem-aviso"));
}

export async function createShootAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const raw = {
    projectId: text(form, "projectId", 64), kind: text(form, "kind", 10), title: text(form, "title", 220),
    briefing: text(form, "briefing", 4100), location: text(form, "location", 220), startsAt: text(form, "startsAt", 20), endsAt: text(form, "endsAt", 20),
    shotList: text(form, "shotList", 12_000), checklist: text(form, "checklist", 12_000), crew: many(form, "crew", 25), equipment: many(form, "equipment", 35),
  };
  const r = await createShoot(productionDeps(), actor, raw, await requestContext());
  if (!r.ok) return { error: message(r) };
  refresh();
  redirect(back(actor.role, form, "sessao-criada"));
}

export async function advanceShootAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const to = text(form, "to", 20);
  const r = await advanceShoot(productionDeps(), actor, text(form, "shootId", 64), to, await requestContext());
  if (!r.ok) return { error: message(r) };
  refresh();
  redirect(back(actor.role, form, to === "CANCELLED" ? "sessao-cancelada" : "sessao-avancada"));
}

export async function toggleShootItemAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await toggleShootItem(productionDeps(), actor, text(form, "shootId", 64), text(form, "field", 20), text(form, "index", 3), text(form, "done", 1) === "1");
  if (!r.ok) return { error: message(r) };
  refresh();
  return {};
}

export async function attachShootFileAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await attachShootFile(productionDeps(), actor, text(form, "shootId", 64), text(form, "fileId", 64));
  if (!r.ok) return { error: message(r) };
  refresh();
  return { success: "Ficheiro ligado." };
}

export async function favoriteAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await setShootFavorite(productionDeps(), actor, text(form, "shootId", 64), text(form, "fileId", 64), text(form, "favorite", 1) === "1");
  if (!r.ok) return { error: message(r) };
  refresh();
  return {};
}

export async function productionNoteAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const body = text(form, "text", 1100);
  const r = await addProductionNote(productionDeps(), actor, text(form, "shootId", 64), { kind: text(form, "kind", 10), text: body });
  if (!r.ok) return { error: message(r), kept: { text: body } };
  refresh();
  return { success: r.notified > 0 ? "Registado. O produtor foi avisado." : "Registado." };
}

export async function sendToEditAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await sendShootToEdit(productionDeps(), actor, text(form, "shootId", 64), {
    editorId: text(form, "editorId", 64), format: text(form, "format", 100), due: text(form, "due", 10),
  }, await requestContext());
  if (!r.ok) return { error: message(r) };
  refresh();
  redirect(back(actor.role, form, "enviado-edicao"));
}

export async function createEditJobAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await createEditJob(productionDeps(), actor, {
    projectId: text(form, "projectId", 64), title: text(form, "title", 220), format: text(form, "format", 100),
    priority: text(form, "priority", 10), due: text(form, "due", 10), editorId: text(form, "editorId", 64),
  }, await requestContext());
  if (!r.ok) return { error: message(r) };
  refresh();
  redirect(back(actor.role, form, "edicao-criada"));
}

export async function advanceEditAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const to = text(form, "to", 20);
  const r = await advanceEdit(productionDeps(), actor, text(form, "jobId", 64), to);
  if (!r.ok) return { error: message(r) };
  refresh();
  redirect(back(actor.role, form, to === "CANCELLED" ? "edicao-cancelada" : "edicao-avancada"));
}

export async function editVersionAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await addEditVersion(productionDeps(), actor, text(form, "jobId", 64), { fileId: text(form, "fileId", 64), note: text(form, "note", 600) });
  if (!r.ok) return { error: message(r) };
  refresh();
  return { success: `Versão V${r.number} enviada.` };
}

export async function reviewCommentAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const body = text(form, "text", 1100);
  const r = await commentVersion(productionDeps(), actor, text(form, "versionId", 64), { timecode: text(form, "timecode", 14), text: body });
  if (!r.ok) return { error: message(r), kept: { text: body } };
  refresh();
  return { success: "Comentário guardado." };
}

export async function resolveCommentAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await resolveComment(productionDeps(), actor, text(form, "commentId", 64));
  if (!r.ok) return { error: message(r) };
  refresh();
  return {};
}

export async function sendApprovedAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await sendApprovedToContent(productionDeps(), actor, text(form, "jobId", 64));
  if (!r.ok) return { error: message(r) };
  refresh();
  redirect(back(actor.role, form, r.notified > 0 ? "enviado-conteudo" : "enviado-conteudo-sem-gestor"));
}

export async function requestEquipmentAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const description = text(form, "description", 600);
  const r = await requestEquipment(productionDeps(), actor, {
    description, resourceId: text(form, "resourceId", 64), shootId: text(form, "shootId", 64), from: text(form, "from", 20), until: text(form, "until", 20),
  });
  if (!r.ok) return { error: message(r), kept: { description } };
  refresh();
  return { success: r.notified > 0 ? "Pedido enviado. O Administrador foi avisado." : "Pedido registado. Não há administrador activo para avisar agora." };
}

export async function decideEquipmentAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await decideEquipmentRequest(productionDeps(), actor, text(form, "requestId", 64), decision(form), await requestContext());
  if (!r.ok) return { error: message(r) };
  refresh();
  redirect(back(actor.role, form, r.decision === "approve" ? "pedido-aprovado" : "pedido-recusado"));
}

export async function setBudgetAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const r = await setProductionBudget(productionDeps(), actor, text(form, "projectId", 64), text(form, "amount", 30), await requestContext());
  if (!r.ok) return { error: message(r) };
  refresh();
  return { success: "Orçamento guardado." };
}

export async function logTimeAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor } = await requireStaff();
  const description = text(form, "description", 320);
  const r = await logTime(workDeps(), actor, { day: text(form, "day", 10), duration: text(form, "duration", 20), description });
  if (!r.ok) return { error: message(r), kept: { description } };
  refresh();
  return { success: "Horas registadas." };
}
