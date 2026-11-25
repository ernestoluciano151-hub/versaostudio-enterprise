"use server";
// Server actions da biblioteca (fase 7). Só traduzem o formulário para os casos de uso; as regras
// estão em src/application/storage/library.ts e categories.ts, e na base (migração 20261120090000).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createCategory, renameCategory, setCategoryActive } from "@/application/storage/categories";
import {
  type LibraryFailure, confirmClientShare, deleteFile, moveFile, purgeFile, releaseUnscannedFile, renameFile, rescanFile, restoreFile, setFileCategory,
} from "@/application/storage/library";
import { formatBytes } from "@/domain/storage/storage-policy";
import { categories, library, purges } from "@/infra/storage/container";
import { doneUrl } from "../../_lib/done-notice";
import { type FormState, reasonOf, text } from "../../_lib/form";
import { requireStaff } from "../../_lib/guard";
import { requestContext } from "../../_lib/request";

const SCOPE_LABEL = { PROJECT: "do projecto de destino", CLIENT: "do cliente", ORGANIZATION: "da organização" } as const;

function message(f: LibraryFailure): string {
  switch (f.code) {
    case "forbidden": return "Não tem permissão para esta operação.";
    case "not_found": return "O ficheiro já não existe ou não está disponível para si.";
    case "invalid_name": return f.message;
    case "in_deliverable": return "O ficheiro está num entregável; retire-o do entregável antes de o mover.";
    case "in_published_deliverable": return "O ficheiro está num entregável publicado ao cliente; não se move nem se elimina.";
    case "category_not_found": return "Essa categoria não existe ou está desactivada.";
    case "other_client": return "Só pode mover para um projecto do mesmo cliente.";
    case "quota_exceeded": return `Não cabe: a quota ${SCOPE_LABEL[f.scope]} ficaria cheia (livre: ${formatBytes(f.freeBytes)}).`;
    case "not_deleted": return "Elimine o ficheiro primeiro; a eliminação definitiva é o segundo passo.";
    case "purge_requested": return "A eliminação definitiva já foi pedida; o ficheiro já não se restaura.";
    case "confirmation_mismatch": return "O nome escrito não é igual ao do ficheiro. Nada foi eliminado.";
    case "conflict": return "O ficheiro mudou entretanto. Actualize a página e tente de novo.";
    case "blocked": return "Este ficheiro está bloqueado pela verificação e não se restaura.";
    case "not_error": return "A verificação só se repete depois de um erro.";
    case "not_releasable": return "Só se liberta um ficheiro não analisado, enviado por um cliente, activo e ainda não libertado.";
    case "invalid_reason": return f.message;
    case "not_confirmable": return "Só se confirma a partilha de um ficheiro não analisado, enviado pela equipa, activo e ainda por confirmar.";
    case "confirmation_required": return "Marque a confirmação para disponibilizar o ficheiro ao cliente.";
    case "rate_limited": return "Demasiadas alterações seguidas. Tente daqui a um minuto.";
    case "already_requested": return "Já há um pedido de eliminação deste ficheiro à espera do titular.";
  }
}

const REQUESTED = "Pedido de eliminação enviado ao titular. O ficheiro fica como está até ele aprovar em «Autorizações».";

const fileIdOf = (form: FormData) => text(form, "fileId", 64);

async function context() {
  const { actor } = await requireStaff();
  const { ip, userAgent } = await requestContext();
  return { actor, request: { ip, userAgent } };
}

function done(fileId: string, success: string): FormState {
  revalidatePath("/admin/ficheiros");
  revalidatePath(`/admin/ficheiros/${fileId}`);
  return { success };
}

export async function renameFileAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const fileId = fileIdOf(form);
  const r = await renameFile(library(), actor, fileId, text(form, "name", 400), request);
  if (!r.ok) return { error: message(r), kept: { name: text(form, "name", 400) } };
  return done(fileId, r.changed ? "Nome alterado." : "Nada mudou.");
}

export async function setFileCategoryAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const fileId = fileIdOf(form);
  const raw = text(form, "categoryId", 64);
  const r = await setFileCategory(library(), actor, fileId, raw === "" ? null : raw, request);
  if (!r.ok) return { error: message(r) };
  return done(fileId, r.changed ? "Categoria alterada em todas as versões." : "Nada mudou.");
}

export async function moveFileAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const fileId = fileIdOf(form);
  const r = await moveFile(library(), actor, fileId, text(form, "projectId", 64), request);
  if (!r.ok) return { error: message(r) };
  return done(fileId, r.changed ? "Ficheiro movido, com todas as versões." : "Já está nesse projecto.");
}

export async function deleteFileAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const fileId = fileIdOf(form);
  const reason = reasonOf(form);
  const r = await deleteFile(library(), actor, fileId, reason, request);
  if (!r.ok) return { error: message(r), kept: { note: reason.note } };
  if (r.requested) return done(fileId, REQUESTED);
  return done(fileId, r.changed ? "Ficheiro eliminado. Pode restaurá-lo durante 30 dias." : "Já estava eliminado.");
}

export async function restoreFileAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const fileId = fileIdOf(form);
  const r = await restoreFile(library(), actor, fileId, request);
  if (!r.ok) return { error: message(r) };
  return done(fileId, r.changed ? "Ficheiro restaurado." : "O ficheiro não estava eliminado.");
}

export async function rescanFileAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const fileId = fileIdOf(form);
  const r = await rescanFile(library(), actor, fileId, request);
  if (!r.ok) return { error: message(r) };
  done(fileId, "");
  redirect(doneUrl("/admin/ficheiros", fileId, "verificacao"));
}

export async function releaseUnscannedFileAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const fileId = fileIdOf(form);
  const reason = text(form, "reason", 2000);
  const r = await releaseUnscannedFile(library(), actor, fileId, reason, request);
  if (!r.ok) return { error: message(r), kept: { reason } };
  done(fileId, "");
  redirect(doneUrl("/admin/ficheiros", fileId, "libertado"));
}

export async function confirmClientShareAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const fileId = fileIdOf(form);
  const r = await confirmClientShare(library(), actor, fileId, form.get("confirm") === "sim", request);
  if (!r.ok) return { error: message(r) };
  done(fileId, "");
  redirect(doneUrl("/admin/ficheiros", fileId, "partilha"));
}

export async function purgeFileAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const fileId = fileIdOf(form);
  const deps = purges();
  if (!deps) return { error: "O armazenamento de ficheiros não está configurado neste servidor." };
  const typed = text(form, "confirm", 400);
  const reason = reasonOf(form);
  const r = await purgeFile(deps, actor, fileId, typed, reason, request);
  if (!r.ok) return { error: message(r), kept: { confirm: typed, note: reason.note } };
  if (r.requested) return done(fileId, REQUESTED);
  revalidatePath("/admin/ficheiros");
  if (!r.removed) {
    revalidatePath(`/admin/ficheiros/${fileId}`);
    return { success: "Eliminação definitiva registada. O armazenamento não respondeu; a tarefa horária conclui-a." };
  }
  redirect("/admin/ficheiros?eliminados=1");
}

// ── Categorias ──────────────────────────────────────────────────────────────────────────────────

const CATEGORY_ERRORS = {
  forbidden: "Não tem permissão para gerir categorias.",
  not_found: "Essa categoria não existe.",
  duplicate: "Já existe uma categoria com esse nome.",
  rate_limited: "Demasiadas alterações seguidas. Tente daqui a um minuto.",
} as const;

export async function createCategoryAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const name = text(form, "name", 200);
  const r = await createCategory(categories(), actor, name, request);
  if (!r.ok) return { error: r.code === "invalid_name" ? r.message : CATEGORY_ERRORS[r.code], kept: { name } };
  revalidatePath("/admin/ficheiros/categorias");
  return { success: "Categoria criada." };
}

export async function renameCategoryAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const r = await renameCategory(categories(), actor, text(form, "categoryId", 64), text(form, "name", 200), request);
  if (!r.ok) return { error: r.code === "invalid_name" ? r.message : CATEGORY_ERRORS[r.code] };
  revalidatePath("/admin/ficheiros/categorias");
  return { success: "Nome guardado." };
}

export async function toggleCategoryAction(_: FormState, form: FormData): Promise<FormState> {
  const { actor, request } = await context();
  const active = text(form, "active", 8) === "1";
  const r = await setCategoryActive(categories(), actor, text(form, "categoryId", 64), active, request);
  if (!r.ok) return { error: r.code === "invalid_name" ? r.message : CATEGORY_ERRORS[r.code] };
  revalidatePath("/admin/ficheiros/categorias");
  return { success: active ? "Categoria activada." : "Categoria desactivada. Os ficheiros que a têm mantêm-na." };
}
