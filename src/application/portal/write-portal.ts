// Escritas da Área do Cliente (ADR-042 Fase 5): pedidos de serviço, mensagens, respostas a propostas e a versões em
// revisão, e os PDFs das propostas e das facturas. Cada caso de uso autoriza com requirePermission (permissões do
// CLIENT no rbac.md, âmbito «own»), valida a entrada com as regras do domínio e escreve só na empresa do actor: o
// âmbito vem do ClientActor, nunca do pedido. O AuditLog é escrito pela camada de dados na mesma transacção.
//
// Fase 6: cada escrita avisa a equipa (notifyTeam, ADR-042 §4) na mesma transacção, dentro da camada de dados. As
// respostas a versões de exemplo não guardam nada e por isso não avisam ninguém; a implementação real da
// ClientReviewSource (depois da fusão) tem de chamar notifyTeam como as outras escritas.
import type { RequestContext } from "@/application/identity/ports";
import type { ClientActor } from "@/application/client-auth/resolve-client";
import { ForbiddenError, requirePermission } from "@/domain/identity/authorization";
import type { Permission } from "@/domain/identity/permissions";
import { CLIENT_SERVICE_CONVERSATION } from "@/domain/conversations/links";
import { validateMessageBody } from "@/domain/portal/messages";
import { isActiveProject } from "@/domain/portal/project-phase";
import { validateResponse, validateTimecodeNote } from "@/domain/portal/responses";
import { type RequestDraft, type RequestField, validateServiceRequest } from "@/domain/portal/service-request";
import { toPortalCompanyUser, type PortalCompanyUser } from "./dto";
import type { DocumentKind, PortalDeps } from "./ports";
import { scopeOf } from "./read-portal";

export type WriteFailure =
  | { readonly ok: false; readonly code: "forbidden"; readonly message: string }
  | { readonly ok: false; readonly code: "not_found"; readonly message: string }
  | { readonly ok: false; readonly code: "closed"; readonly message: string }
  | { readonly ok: false; readonly code: "unavailable"; readonly message: string }
  | { readonly ok: false; readonly code: "invalid_input"; readonly message: string; readonly fields?: Partial<Record<RequestField, string>> };

export type WriteResult<T extends object = object> = ({ readonly ok: true } & T) | WriteFailure;

const FORBIDDEN: WriteFailure = { ok: false, code: "forbidden", message: "Não tem permissão para esta acção." };
const NOT_FOUND: WriteFailure = { ok: false, code: "not_found", message: "Não encontrámos este item na sua área." };

function allowed(actor: ClientActor, permission: Permission): boolean {
  try {
    requirePermission(actor, permission);
    return true;
  } catch (error) {
    if (error instanceof ForbiddenError) return false;
    throw error;
  }
}

const ID = /^[A-Za-z0-9_-]{1,120}$/;
const validId = (value: unknown): value is string => typeof value === "string" && ID.test(value);

/** «Novo pedido de serviço». Os anexos ficam para quando o cliente puder enviar ficheiros (ADR-019 §4). */
export async function submitServiceRequest(
  deps: PortalDeps, actor: ClientActor, draft: Omit<RequestDraft, "attachments">, now: Date, request: RequestContext,
): Promise<WriteResult<{ id: string }>> {
  if (!allowed(actor, "service_request:create")) return FORBIDDEN;
  if (draft.projectId !== null && !validId(draft.projectId)) return { ok: false, code: "invalid_input", message: "Escolha um dos seus projectos.", fields: {} };
  const v = validateServiceRequest({ ...draft, attachments: [] }, now);
  if (!v.ok) return { ok: false, code: "invalid_input", message: "Reveja os campos assinalados.", fields: v.errors };
  const created = await deps.store.createServiceRequest(scopeOf(actor), v.value, request);
  if (!created) return { ok: false, code: "invalid_input", message: "Escolha um dos seus projectos.", fields: {} };
  return { ok: true, id: created.id };
}

/**
 * A conversa pedida: «atendimento» é a conversa de atendimento da empresa (`null`, ADR-048 D2); senão, o id de um
 * projecto. `undefined` = não é nem uma coisa nem outra.
 */
export function conversationProject(raw: unknown): string | null | undefined {
  if (raw === CLIENT_SERVICE_CONVERSATION) return null;
  return validId(raw) && raw.length <= 64 ? raw : undefined;
}

/** Escrever numa conversa: a de um projecto da empresa ou a de atendimento («atendimento»). */
export async function sendProjectMessage(
  deps: PortalDeps, actor: ClientActor, conversation: unknown, body: unknown, request: RequestContext,
): Promise<WriteResult<{ id: string }>> {
  if (!allowed(actor, "project_message:send")) return FORBIDDEN;
  const projectId = conversationProject(conversation);
  if (projectId === undefined) return NOT_FOUND;
  const v = validateMessageBody(typeof body === "string" ? body : "");
  if (!v.ok) return { ok: false, code: "invalid_input", message: v.error };
  const created = await deps.store.postProjectMessage(scopeOf(actor), projectId, v.body, request);
  return created ? { ok: true, id: created.id } : NOT_FOUND;
}

/** Ao abrir a conversa: as mensagens da equipa passam a lidas. */
export async function markProjectMessagesRead(deps: PortalDeps, actor: ClientActor, conversation: unknown): Promise<WriteResult<{ marked: number }>> {
  if (!allowed(actor, "project_message:send")) return FORBIDDEN;
  const projectId = conversationProject(conversation);
  if (projectId === undefined) return NOT_FOUND;
  const marked = await deps.store.markProjectMessagesRead(scopeOf(actor), projectId);
  return marked === null ? NOT_FOUND : { ok: true, marked };
}

const CLOSED_PROPOSAL: WriteFailure = { ok: false, code: "closed", message: "Esta proposta já não aguarda resposta (foi respondida, substituída por uma versão nova ou passou o prazo)." };

/** Aprovar a proposta ou pedir alterações (comentário obrigatório). Uma resposta por versão. */
export async function respondToProposal(
  deps: PortalDeps, actor: ClientActor, proposalId: unknown, decision: unknown, comment: unknown, request: RequestContext,
): Promise<WriteResult> {
  if (!allowed(actor, "proposal:respond")) return FORBIDDEN;
  if (!validId(proposalId)) return NOT_FOUND;
  const v = validateResponse(decision, comment);
  if (!v.ok) return { ok: false, code: "invalid_input", message: v.error };
  const outcome = await deps.store.respondToProposal(scopeOf(actor), proposalId, v.value, request);
  if (outcome === "not_found") return NOT_FOUND;
  if (outcome === "closed") return CLOSED_PROPOSAL;
  return { ok: true };
}

async function activeProjects(deps: PortalDeps, actor: ClientActor) {
  return (await deps.store.projects(scopeOf(actor))).filter((p) => isActiveProject(p.status));
}

/** Aprovar uma versão ou pedir alterações (comentário obrigatório). `saved` = false num item de exemplo. */
export async function respondToReview(
  deps: PortalDeps, actor: ClientActor, reviewId: unknown, decision: unknown, comment: unknown, request: RequestContext,
): Promise<WriteResult<{ saved: boolean }>> {
  if (!allowed(actor, "review:respond")) return FORBIDDEN;
  if (!validId(reviewId)) return NOT_FOUND;
  const v = validateResponse(decision, comment);
  if (!v.ok) return { ok: false, code: "invalid_input", message: v.error };
  const outcome = await deps.reviews.respond(scopeOf(actor), await activeProjects(deps, actor), reviewId, v.value, request);
  if (outcome === "not_found") return NOT_FOUND;
  if (outcome === "closed") return { ok: false, code: "closed", message: "Esta versão já não aguarda resposta." };
  return { ok: true, saved: outcome === "ok" };
}

/** Nota num momento do vídeo. `saved` = false num item de exemplo. */
export async function addReviewNote(
  deps: PortalDeps, actor: ClientActor, reviewId: unknown, timecodeMs: unknown, text: unknown, durationSec: number | null, request: RequestContext,
): Promise<WriteResult<{ saved: boolean }>> {
  if (!allowed(actor, "review:respond")) return FORBIDDEN;
  if (!validId(reviewId)) return NOT_FOUND;
  const v = validateTimecodeNote(timecodeMs, text, durationSec);
  if (!v.ok) return { ok: false, code: "invalid_input", message: v.error };
  const outcome = await deps.reviews.addNote(scopeOf(actor), await activeProjects(deps, actor), reviewId, v.value, request);
  if (outcome === "not_found") return NOT_FOUND;
  if (outcome === "closed") return { ok: false, code: "closed", message: "Esta versão já não aguarda resposta." };
  return { ok: true, saved: outcome === "ok" };
}

const DOCUMENT_PERMISSION: Readonly<Record<DocumentKind, Permission>> = { proposal: "proposal:read", invoice: "invoice:read" };

/** Link temporário (5 min) para o PDF de uma proposta ou factura da empresa. Fica registado no AuditLog. */
export async function documentDownloadLink(
  deps: PortalDeps, actor: ClientActor, kind: DocumentKind, id: unknown, request: RequestContext,
): Promise<WriteResult<{ url: string }>> {
  if (!allowed(actor, DOCUMENT_PERMISSION[kind]) || !allowed(actor, "file:download")) return FORBIDDEN;
  if (!validId(id)) return NOT_FOUND;
  const scope = scopeOf(actor);
  const doc = await deps.store.document(scope, kind, id);
  if (!doc) return NOT_FOUND;
  if (!deps.documents) return { ok: false, code: "unavailable", message: "O PDF não está disponível de momento. Tente daqui a pouco." };
  const url = await deps.documents.presign(doc);
  await deps.store.logDocumentDownload(scope, kind, id, request);
  return { ok: true, url };
}

/**
 * Depois de um download bem-sucedido de um ficheiro de entrega (pelo caso de uso downloadFile, que já escreveu o
 * FileAccessLog): o evento para a equipa. Numa transacção à parte, porque o download é código partilhado com a
 * equipa; um erro aqui não desfaz o download, e quem chama regista-o.
 */
export async function notifyDeliverableDownloaded(deps: PortalDeps, actor: ClientActor, fileId: unknown): Promise<boolean> {
  if (!allowed(actor, "file:download") || !validId(fileId)) return false;
  return deps.store.recordDeliverableDownload(scopeOf(actor), fileId);
}

/** Definições: os utilizadores da empresa com acesso ao portal. */
export async function listCompanyUsers(deps: PortalDeps, actor: ClientActor): Promise<PortalCompanyUser[]> {
  requirePermission(actor, "client:read");
  return (await deps.store.companyUsers(scopeOf(actor))).map((u) => toPortalCompanyUser(u, actor.userId));
}
