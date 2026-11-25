"use server";
// Server actions do painel de cada membro (ADR-034, Fase 4). Só traduzem o formulário para os casos de uso;
// as regras estão em src/application/panels/work.ts e na base. Agem sempre em nome de quem está na sessão:
// em supervisão não há formulários, e mesmo que alguém os forje a acção é do próprio, nunca do supervisionado.
import { revalidatePath } from "next/cache";
import { type WorkFailure, logWork, markNotificationsRead, reportToOwner, updateTaskStatus } from "@/application/panels/work";
import { workDeps } from "@/infra/panels/work-store";
import { type FormState, text } from "../../../_lib/form";
import { requireStaff } from "../../../_lib/guard";

function message(f: WorkFailure): string {
  switch (f.code) {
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
