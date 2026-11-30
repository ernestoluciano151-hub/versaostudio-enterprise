// Painéis de produção (ADR-035, Fase 6): Produtor, Fotógrafo, Videógrafo e Editor. Cada leitura e cada escrita
// passa pela matriz aqui, com o âmbito «own» resolvido na consulta (sou da equipa da sessão, ou o editor da
// edição); as guardas da migração 013 repetem as regras de estado e de identidade na base. Nenhuma porta devolve
// valores financeiros, salvo o orçamento de produção e o gasto real, e só com `production:budget`.
import { z } from "zod";
import { type Actor, scopeOf } from "@/domain/identity/authorization";
import type { Permission, StaffRole } from "@/domain/identity/permissions";
import {
  type EditStatus, type EquipmentRequestStatus, type ListItem, PERIOD_LIMIT_DAYS, PRODUCTION_LIMITS, type ShootKind, type ShootStatus,
  SHOOT_KINDS, editIsOpen, editTransitions, fromLuandaLocal, nextShootStatus, parseAmountMinor, parseListLines, parseTimecode,
  periodProblem, setListItem, shootAdvanceBlocker, shootIsOpen,
} from "@/domain/panels/production";
import { TASK_PRIORITIES, type TaskPriority, luandaDay } from "@/domain/panels/work";
import type { RateLimiter, StorageRequestContext } from "@/application/storage/ports";

// ── Portas ────────────────────────────────────────────────────────────────────────────────────

export interface Person {
  readonly userId: string;
  readonly name: string;
  readonly role: StaffRole;
}

export interface ProjectRef {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly client: string | null;
}

export interface ShootFileRow {
  readonly fileId: string;
  readonly name: string;
  readonly kind: string;
  readonly sizeBytes: bigint;
  readonly favorite: boolean;
  /** Envio concluído e soma de verificação registada: a cópia está no armazenamento. */
  readonly backedUp: boolean;
}

export interface NoteRow {
  readonly id: string;
  readonly kind: "NOTE" | "PROBLEM";
  readonly text: string;
  readonly author: string;
  readonly createdAt: Date;
}

export interface ShootRow {
  readonly id: string;
  readonly kind: ShootKind;
  readonly title: string;
  readonly status: ShootStatus;
  readonly briefing: string | null;
  readonly location: string | null;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly project: ProjectRef;
  readonly crew: readonly Person[];
  readonly equipment: readonly { id: string; name: string }[];
  readonly shotList: readonly ListItem[];
  readonly checklist: readonly ListItem[];
  readonly files: readonly ShootFileRow[];
  readonly notes: readonly NoteRow[];
  readonly createdById: string;
}

export interface CommentRow {
  readonly id: string;
  readonly author: string;
  readonly timecodeMs: number | null;
  readonly text: string;
  readonly resolvedAt: Date | null;
  readonly createdAt: Date;
}

export interface VersionRow {
  readonly id: string;
  readonly number: number;
  readonly fileId: string;
  readonly fileName: string;
  readonly note: string | null;
  readonly author: string;
  readonly createdAt: Date;
  readonly comments: readonly CommentRow[];
}

export interface EditJobRow {
  readonly id: string;
  readonly title: string;
  readonly format: string;
  readonly status: EditStatus;
  readonly priority: TaskPriority;
  readonly dueAt: Date | null;
  readonly project: ProjectRef;
  readonly editor: { userId: string; name: string } | null;
  readonly shoot: { id: string; title: string; kind: ShootKind } | null;
  readonly versions: readonly VersionRow[];
  /** Material recebido: os ficheiros da sessão de origem. */
  readonly received: readonly ShootFileRow[];
  readonly approvedAt: Date | null;
  readonly sentToContentAt: Date | null;
}

export interface EquipmentRequestRow {
  readonly id: string;
  readonly requesterId: string;
  readonly requester: string;
  readonly description: string;
  readonly neededFrom: Date;
  readonly neededUntil: Date;
  readonly status: EquipmentRequestStatus;
  readonly shoot: string | null;
  readonly resource: string | null;
  readonly decisionNote: string | null;
  readonly createdAt: Date;
}

export interface ProductionProjectRow extends ProjectRef {
  readonly status: string;
  readonly targetDate: Date | null;
  readonly people: readonly string[];
  readonly openShoots: number;
  readonly openEdits: number;
  /** Só com `production:budget`. */
  readonly budget: { currency: string; budgetMinor: bigint | null; spentMinor: bigint } | null;
}

export interface Option {
  readonly id: string;
  readonly label: string;
}

export interface NewShoot {
  readonly projectId: string;
  readonly kind: ShootKind;
  readonly title: string;
  readonly briefing: string | null;
  readonly location: string | null;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly shotList: readonly ListItem[];
  readonly checklist: readonly ListItem[];
  readonly crew: readonly Person[];
  readonly equipmentIds: readonly string[];
}

export interface NewEditJob {
  readonly projectId: string;
  readonly shootId: string | null;
  readonly title: string;
  readonly format: string;
  readonly priority: TaskPriority;
  readonly dueAt: Date | null;
  readonly editor: Person | null;
}

/** O que é preciso saber de uma sessão para decidir uma escrita. */
export interface ShootFacts {
  readonly id: string;
  readonly kind: ShootKind;
  readonly status: ShootStatus;
  readonly title: string;
  readonly projectId: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly crewIds: readonly string[];
  readonly shotList: readonly ListItem[];
  readonly checklist: readonly ListItem[];
  readonly favorites: number;
  readonly backedUp: number;
}

export interface EditJobFacts {
  readonly id: string;
  readonly title: string;
  readonly status: EditStatus;
  readonly projectId: string;
  readonly editorId: string | null;
  readonly versions: number;
}

export type WriteOutcome = "ok" | "conflict" | "busy";

export interface ProductionStore {
  projects(actor: Actor, withBudget: boolean): Promise<ProductionProjectRow[]>;
  /** `crewOf`: só as sessões onde esta pessoa está escalada; null = todas. */
  shoots(actor: Actor, q: { crewOf: string | null; from: Date; kinds: readonly ShootKind[]; take: number }): Promise<ShootRow[]>;
  /** `editorOf`: só as edições desta pessoa; null = todas. */
  editJobs(actor: Actor, q: { editorOf: string | null; openOnly: boolean; take: number }): Promise<EditJobRow[]>;
  equipmentRequests(actor: Actor, q: { requesterId: string | null; pendingOnly: boolean; take: number }): Promise<EquipmentRequestRow[]>;
  /** Membros activos com estes papéis (todos, se vazio). */
  people(actor: Actor, roles: readonly StaffRole[]): Promise<Person[]>;
  equipmentOptions(actor: Actor): Promise<Option[]>;
  projectOptions(actor: Actor): Promise<Option[]>;
  /** Ficheiros concluídos e não eliminados do projecto; `uploadedBy` limita aos de uma pessoa. */
  projectFiles(actor: Actor, projectId: string, uploadedBy: string | null): Promise<Option[]>;
  /** Ficheiros de uma categoria «marca» do projecto (assets da marca). */
  brandAssets(actor: Actor, projectIds: readonly string[]): Promise<{ projectId: string; files: Option[] }[]>;

  shootFacts(actor: Actor, shootId: string): Promise<ShootFacts | null>;
  editJobFacts(actor: Actor, editJobId: string): Promise<EditJobFacts | null>;
  /** A versão e a edição a que pertence (para comentar e resolver). */
  versionJob(actor: Actor, versionId: string): Promise<EditJobFacts | null>;
  commentJob(actor: Actor, commentId: string): Promise<(EditJobFacts & { resolved: boolean }) | null>;
  projectExists(actor: Actor, projectId: string): Promise<boolean>;
  fileInProject(actor: Actor, fileId: string, projectId: string, uploadedBy: string | null): Promise<boolean>;
  equipmentExists(actor: Actor, resourceId: string): Promise<boolean>;
  requestFacts(actor: Actor, requestId: string): Promise<{ id: string; requesterId: string; status: EquipmentRequestStatus; shootId: string | null; resourceId: string | null; description: string } | null>;

  createShoot(actor: Actor, shoot: NewShoot, request: StorageRequestContext): Promise<{ id: string } | "busy">;
  advanceShoot(actor: Actor, shoot: ShootFacts, to: ShootStatus, request: StorageRequestContext): Promise<WriteOutcome>;
  setShootList(actor: Actor, shoot: ShootFacts, field: "shotList" | "checklist", items: readonly ListItem[]): Promise<WriteOutcome>;
  attachFile(actor: Actor, shoot: ShootFacts, fileId: string): Promise<WriteOutcome>;
  setFavorite(actor: Actor, shootId: string, fileId: string, favorite: boolean): Promise<WriteOutcome>;
  addNote(actor: Actor, shoot: ShootFacts, kind: "NOTE" | "PROBLEM", text: string): Promise<{ notified: number }>;
  /** Cria a edição a partir da sessão; no vídeo, a sessão passa a «Enviado para edição» na mesma transacção. */
  sendToEdit(actor: Actor, shoot: ShootFacts, job: NewEditJob, request: StorageRequestContext): Promise<{ id: string } | "conflict">;
  createEditJob(actor: Actor, job: NewEditJob, request: StorageRequestContext): Promise<{ id: string }>;
  advanceEdit(actor: Actor, job: EditJobFacts, to: EditStatus): Promise<WriteOutcome>;
  addVersion(actor: Actor, job: EditJobFacts, fileId: string, note: string | null): Promise<{ number: number } | "conflict">;
  addComment(actor: Actor, versionId: string, timecodeMs: number | null, text: string): Promise<void>;
  resolveComment(actor: Actor, commentId: string): Promise<WriteOutcome>;
  sendApproved(actor: Actor, job: EditJobFacts): Promise<{ notified: number } | "conflict">;
  requestEquipment(actor: Actor, r: { shootId: string | null; resourceId: string | null; description: string; neededFrom: Date; neededUntil: Date }): Promise<{ notified: number }>;
  decideEquipment(actor: Actor, requestId: string, decision: "approve" | "reject", note: string | null, request: StorageRequestContext): Promise<WriteOutcome>;
  setBudget(actor: Actor, projectId: string, budgetMinor: bigint | null, request: StorageRequestContext): Promise<"ok" | "not_found">;
}

export interface ProductionDeps {
  readonly store: ProductionStore;
  readonly limiter: RateLimiter;
  readonly clock: { now(): Date };
}

export const PRODUCTION_RATE_LIMITS = { write: { max: 60, windowSeconds: 600 }, request: { max: 10, windowSeconds: 3600 } } as const;

export type ProductionFailure =
  | { readonly ok: false; readonly code: "forbidden" }
  | { readonly ok: false; readonly code: "invalid"; readonly message: string }
  | { readonly ok: false; readonly code: "not_found" }
  | { readonly ok: false; readonly code: "conflict" }
  | { readonly ok: false; readonly code: "own" }
  | { readonly ok: false; readonly code: "busy" }
  | { readonly ok: false; readonly code: "rate_limited"; readonly retryAfterSeconds: number };

export type ProductionResult<T = object> = ({ readonly ok: true } & T) | ProductionFailure;

const ID = /^[A-Za-z0-9_-]{8,64}$/;
const FORBIDDEN: ProductionFailure = { ok: false, code: "forbidden" };
const NOT_FOUND: ProductionFailure = { ok: false, code: "not_found" };
const invalid = (message: string): ProductionFailure => ({ ok: false, code: "invalid", message });
const all = (actor: Actor, p: Permission) => scopeOf(actor, p) === "all";
const can = (actor: Actor, p: Permission) => scopeOf(actor, p) !== null;
const DAY_MS = 86_400_000;
const noTags = (v: string) => !/[<>]/.test(v);
const optionalText = (max: number) => z.string().trim().max(max, `Até ${max} caracteres.`).refine(noTags, "Sem os sinais < e >.").transform((v) => (v ? v : null));

async function limited(deps: ProductionDeps, actor: Actor, bucket: keyof typeof PRODUCTION_RATE_LIMITS): Promise<ProductionFailure | null> {
  const l = PRODUCTION_RATE_LIMITS[bucket];
  const r = await deps.limiter.hit(`production:${bucket}:${actor.userId}`, l.max, l.windowSeconds);
  return r.allowed ? null : { ok: false, code: "rate_limited", retryAfterSeconds: r.retryAfterSeconds };
}

/** Âmbito numa sessão: «all» vê e mexe em todas; «own» só se estiver escalado. */
const onShoot = (actor: Actor, p: Permission, shoot: Pick<ShootFacts, "crewIds">) =>
  all(actor, p) || (scopeOf(actor, p) === "own" && shoot.crewIds.includes(actor.userId));
/** Âmbito numa edição: «own» é ser o editor. */
const onEdit = (actor: Actor, p: Permission, job: Pick<EditJobFacts, "editorId">) =>
  all(actor, p) || (scopeOf(actor, p) === "own" && job.editorId === actor.userId);

// ── Leituras ──────────────────────────────────────────────────────────────────────────────────

/** Sessões a partir do início de ontem (Luanda): as de hoje e as que acabaram de passar continuam à vista. */
export async function loadShoots(deps: ProductionDeps, actor: Actor, kinds: readonly ShootKind[] = SHOOT_KINDS): Promise<ShootRow[] | null> {
  const scope = scopeOf(actor, "production:read");
  if (!scope) return null;
  const from = new Date(luandaDay(deps.clock.now()).start.getTime() - DAY_MS);
  return deps.store.shoots(actor, { crewOf: scope === "all" ? null : actor.userId, from, kinds, take: 60 });
}

export async function loadEditQueue(deps: ProductionDeps, actor: Actor, openOnly = true): Promise<EditJobRow[] | null> {
  const scope = scopeOf(actor, "production:read");
  if (!scope) return null;
  return deps.store.editJobs(actor, { editorOf: scope === "all" ? null : actor.userId, openOnly, take: 60 });
}

export interface ProducerOverview {
  readonly projects: readonly ProductionProjectRow[] | null;
  readonly canSeeBudget: boolean;
}

/** Projectos em produção com fase, prazo, responsáveis e, com `production:budget`, orçamento vs gasto real. */
export async function loadProductionProjects(deps: ProductionDeps, actor: Actor): Promise<ProducerOverview> {
  if (!all(actor, "production:read") || !all(actor, "project:read")) return { projects: null, canSeeBudget: false };
  const canSeeBudget = all(actor, "production:budget");
  return { projects: await deps.store.projects(actor, canSeeBudget), canSeeBudget };
}

export interface ShootForm {
  readonly projects: readonly Option[];
  readonly people: readonly Person[];
  readonly equipment: readonly Option[];
}

/** Quem entra na equipa de uma sessão e quem recebe edições (ADR-040 D5): os dois papéis de produção. */
export const CREW_ROLES: readonly StaffRole[] = ["PRODUCER", "CONTENT_MANAGER"];
export const EDITOR_ROLES: readonly StaffRole[] = ["PRODUCER"];

/** Opções do formulário «Nova folha de produção»: só para quem a pode criar. */
export async function loadShootForm(deps: ProductionDeps, actor: Actor): Promise<ShootForm | null> {
  if (!all(actor, "production:assign") || !all(actor, "project:read")) return null;
  const projects = await deps.store.projectOptions(actor);
  const people = await deps.store.people(actor, CREW_ROLES);
  const equipment = all(actor, "resource:read") ? await deps.store.equipmentOptions(actor) : [];
  return { projects, people, equipment };
}

export async function loadEditors(deps: ProductionDeps, actor: Actor): Promise<Person[] | null> {
  if (!can(actor, "production:update")) return null;
  return deps.store.people(actor, EDITOR_ROLES);
}

/** Os ficheiros que a pessoa pode ligar a uma sessão ou dar como versão: os do projecto (os seus, se «own»). */
export async function loadAttachableFiles(deps: ProductionDeps, actor: Actor, projectIds: readonly string[]): Promise<Map<string, Option[]>> {
  const out = new Map<string, Option[]>();
  const scope = scopeOf(actor, "production:update");
  if (!scope) return out;
  for (const id of [...new Set(projectIds)].slice(0, 20)) {
    out.set(id, await deps.store.projectFiles(actor, id, scope === "all" && all(actor, "file:read") ? null : actor.userId));
  }
  return out;
}

export async function loadBrandAssets(deps: ProductionDeps, actor: Actor, projectIds: readonly string[]) {
  if (!can(actor, "production:read") || !can(actor, "file:read")) return null;
  return deps.store.brandAssets(actor, [...new Set(projectIds)].slice(0, 20));
}

/** Pedidos de equipamento: os próprios; quem decide (`resource:manage`) vê também os pendentes de todos. */
export async function loadEquipmentRequests(deps: ProductionDeps, actor: Actor) {
  const mine = can(actor, "resource:read") ? await deps.store.equipmentRequests(actor, { requesterId: actor.userId, pendingOnly: false, take: 20 }) : null;
  const toDecide = all(actor, "resource:manage") ? await deps.store.equipmentRequests(actor, { requesterId: null, pendingOnly: true, take: 50 }) : null;
  const equipment = can(actor, "resource:read") ? await deps.store.equipmentOptions(actor) : [];
  return { mine, toDecide, equipment };
}

// ── Folha de produção ─────────────────────────────────────────────────────────────────────────

const localDateTime = z.string().trim().min(1, "Indique a data e a hora.");
const idList = (max: number) => z.array(z.string().regex(ID, "Escolha da lista.")).max(max);

export const newShootSchema = z.object({
  projectId: z.string().trim().regex(ID, "Escolha o projecto."),
  kind: z.enum(SHOOT_KINDS, { error: "Escolha o tipo." }),
  title: z.string().trim().min(3, "Escreva o título (pelo menos 3 caracteres).").max(PRODUCTION_LIMITS.title, `Até ${PRODUCTION_LIMITS.title} caracteres.`).refine(noTags, "Sem os sinais < e >."),
  briefing: optionalText(PRODUCTION_LIMITS.briefing),
  location: optionalText(PRODUCTION_LIMITS.location),
  startsAt: localDateTime,
  endsAt: localDateTime,
  shotList: z.string().max(12_000),
  checklist: z.string().max(12_000),
  crew: idList(20),
  equipment: idList(30),
});

/** O que chega do formulário: texto; o esquema decide o resto. */
export type NewShootInput = Omit<z.input<typeof newShootSchema>, "kind"> & { kind: string };

export async function createShoot(deps: ProductionDeps, actor: Actor, raw: NewShootInput, request: StorageRequestContext): Promise<ProductionResult<{ id: string }>> {
  if (!all(actor, "production:assign") || !all(actor, "project:read")) return FORBIDDEN;
  const parsed = newShootSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Dados inválidos.");
  const d = parsed.data;
  const startsAt = fromLuandaLocal(d.startsAt);
  const endsAt = fromLuandaLocal(d.endsAt);
  if (!startsAt || !endsAt) return invalid("Data ou hora inválida.");
  const period = periodProblem(startsAt, endsAt, PERIOD_LIMIT_DAYS.shoot);
  if (period) return invalid(period);
  if (endsAt <= deps.clock.now()) return invalid("A sessão não pode acabar no passado.");
  const shotList = parseListLines(d.shotList);
  if (!shotList.ok) return invalid(`Shot list: ${shotList.message}`);
  const checklist = parseListLines(d.checklist);
  if (!checklist.ok) return invalid(`Checklist: ${checklist.message}`);
  const blocked = await limited(deps, actor, "write");
  if (blocked) return blocked;
  if (!(await deps.store.projectExists(actor, d.projectId))) return invalid("Escolha um projecto da lista.");
  const people = await deps.store.people(actor, []);
  const crew = [...new Set(d.crew)].map((uid) => people.find((p) => p.userId === uid));
  if (crew.some((p) => !p)) return invalid("Escolha membros activos da equipa.");
  const equipmentIds = [...new Set(d.equipment)];
  if (equipmentIds.length > 0 && !all(actor, "resource:read")) return FORBIDDEN;
  for (const id of equipmentIds) if (!(await deps.store.equipmentExists(actor, id))) return invalid("Escolha equipamento activo da lista.");
  const r = await deps.store.createShoot(actor, {
    projectId: d.projectId, kind: d.kind, title: d.title, briefing: d.briefing, location: d.location, startsAt, endsAt,
    shotList: shotList.items, checklist: checklist.items, crew: crew as Person[], equipmentIds,
  }, request);
  if (r === "busy") return { ok: false, code: "busy" };
  return { ok: true, id: r.id };
}

/** Avança um passo, ou cancela (só quem cria folhas cancela). */
export async function advanceShoot(deps: ProductionDeps, actor: Actor, shootId: string, rawTo: string, request: StorageRequestContext): Promise<ProductionResult<{ status: ShootStatus }>> {
  if (!can(actor, "production:update")) return FORBIDDEN;
  if (!ID.test(shootId)) return NOT_FOUND;
  const blocked = await limited(deps, actor, "write");
  if (blocked) return blocked;
  const shoot = await deps.store.shootFacts(actor, shootId);
  if (!shoot || !onShoot(actor, "production:read", shoot)) return NOT_FOUND;
  if (!onShoot(actor, "production:update", shoot)) return FORBIDDEN;
  let to: ShootStatus;
  if (rawTo === "CANCELLED") {
    if (!all(actor, "production:assign")) return FORBIDDEN;
    if (!shootIsOpen(shoot.kind, shoot.status)) return { ok: false, code: "conflict" };
    to = "CANCELLED";
  } else {
    const next = nextShootStatus(shoot.kind, shoot.status);
    if (!next || rawTo !== next) return { ok: false, code: "conflict" };
    const blocker = shootAdvanceBlocker(shoot.kind, shoot.status, shoot);
    if (blocker) return invalid(blocker);
    to = next;
  }
  const r = await deps.store.advanceShoot(actor, shoot, to, request);
  return r === "ok" ? { ok: true, status: to } : { ok: false, code: "conflict" };
}

/** Marca ou desmarca uma linha da shot list ou da checklist. */
export async function toggleShootItem(deps: ProductionDeps, actor: Actor, shootId: string, rawField: string, rawIndex: string, done: boolean): Promise<ProductionResult> {
  if (!can(actor, "production:update")) return FORBIDDEN;
  if (!ID.test(shootId)) return NOT_FOUND;
  const field = rawField === "shotList" || rawField === "checklist" ? rawField : null;
  const index = /^\d{1,2}$/.test(rawIndex) ? Number(rawIndex) : -1;
  if (!field) return invalid("Lista desconhecida.");
  const blocked = await limited(deps, actor, "write");
  if (blocked) return blocked;
  const shoot = await deps.store.shootFacts(actor, shootId);
  if (!shoot || !onShoot(actor, "production:read", shoot)) return NOT_FOUND;
  if (!onShoot(actor, "production:update", shoot)) return FORBIDDEN;
  if (shoot.status === "CANCELLED") return { ok: false, code: "conflict" };
  const items = setListItem(shoot[field], index, done);
  if (!items) return { ok: false, code: "conflict" };
  const r = await deps.store.setShootList(actor, shoot, field, items);
  return r === "ok" ? { ok: true } : { ok: false, code: "conflict" };
}

/** Liga um ficheiro do projecto à sessão (os próprios, para quem tem âmbito «own»). */
export async function attachShootFile(deps: ProductionDeps, actor: Actor, shootId: string, fileId: string): Promise<ProductionResult> {
  if (!can(actor, "production:update")) return FORBIDDEN;
  if (!ID.test(shootId)) return NOT_FOUND;
  if (!ID.test(fileId)) return invalid("Escolha um ficheiro da lista.");
  const blocked = await limited(deps, actor, "write");
  if (blocked) return blocked;
  const shoot = await deps.store.shootFacts(actor, shootId);
  if (!shoot || !onShoot(actor, "production:read", shoot)) return NOT_FOUND;
  if (!onShoot(actor, "production:update", shoot)) return FORBIDDEN;
  if (shoot.status === "CANCELLED") return { ok: false, code: "conflict" };
  const own = !(all(actor, "production:update") && all(actor, "file:read"));
  if (!(await deps.store.fileInProject(actor, fileId, shoot.projectId, own ? actor.userId : null))) {
    return invalid("Escolha um ficheiro deste projecto, já enviado.");
  }
  const r = await deps.store.attachFile(actor, shoot, fileId);
  return r === "ok" ? { ok: true } : { ok: false, code: "conflict" };
}

export async function setShootFavorite(deps: ProductionDeps, actor: Actor, shootId: string, fileId: string, favorite: boolean): Promise<ProductionResult> {
  if (!can(actor, "production:update")) return FORBIDDEN;
  if (!ID.test(shootId) || !ID.test(fileId)) return NOT_FOUND;
  const blocked = await limited(deps, actor, "write");
  if (blocked) return blocked;
  const shoot = await deps.store.shootFacts(actor, shootId);
  if (!shoot || !onShoot(actor, "production:read", shoot)) return NOT_FOUND;
  if (!onShoot(actor, "production:update", shoot)) return FORBIDDEN;
  if (shoot.status === "CANCELLED") return { ok: false, code: "conflict" };
  const r = await deps.store.setFavorite(actor, shootId, fileId, favorite);
  return r === "ok" ? { ok: true } : NOT_FOUND;
}

export const noteSchema = z.object({
  kind: z.enum(["NOTE", "PROBLEM"], { error: "Escolha: nota ou problema." }),
  text: z.string().trim().min(3, "Escreva a nota (pelo menos 3 caracteres).").max(PRODUCTION_LIMITS.note, `Até ${PRODUCTION_LIMITS.note} caracteres.`).refine(noTags, "Sem os sinais < e >."),
});

/** Nota ou problema no local; um problema avisa os produtores e os titulares. */
export async function addProductionNote(deps: ProductionDeps, actor: Actor, shootId: string, raw: { kind: string; text: string }): Promise<ProductionResult<{ notified: number }>> {
  if (!can(actor, "production:update")) return FORBIDDEN;
  if (!ID.test(shootId)) return NOT_FOUND;
  const parsed = noteSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Dados inválidos.");
  const blocked = await limited(deps, actor, "write");
  if (blocked) return blocked;
  const shoot = await deps.store.shootFacts(actor, shootId);
  if (!shoot || !onShoot(actor, "production:read", shoot)) return NOT_FOUND;
  if (!onShoot(actor, "production:update", shoot)) return FORBIDDEN;
  const r = await deps.store.addNote(actor, shoot, parsed.data.kind, parsed.data.text);
  return { ok: true, notified: r.notified };
}

// ── Para a edição ─────────────────────────────────────────────────────────────────────────────

const dueDate = z.string().trim().refine((v) => v === "" || /^\d{4}-\d{2}-\d{2}$/.test(v), "Data inválida.");
const optionalId = z.string().trim().transform((v) => (v ? v : null)).refine((v) => v === null || ID.test(v), "Escolha da lista.");

/** «2026-11-30» → o fim desse dia em Luanda (23:59). */
function dueFrom(value: string): Date | null | undefined {
  if (!value) return null;
  const d = new Date(`${value}T22:59:00.000Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value ? undefined : d;
}

export const sendToEditSchema = z.object({
  editorId: optionalId,
  format: z.string().trim().min(2, "Indique o formato (por exemplo «Reels 9:16»).").max(PRODUCTION_LIMITS.format, `Até ${PRODUCTION_LIMITS.format} caracteres.`).refine(noTags, "Sem os sinais < e >."),
  due: dueDate,
});

/**
 * «Enviar para retoque» (fotografia seleccionada) e «Enviar para edição» (vídeo com backup): cria a edição na
 * fila, com a sessão de origem, e avisa o editor (ou os produtores, se ainda não houver editor).
 */
export async function sendShootToEdit(deps: ProductionDeps, actor: Actor, shootId: string, raw: z.input<typeof sendToEditSchema>, request: StorageRequestContext): Promise<ProductionResult<{ id: string }>> {
  if (!can(actor, "production:update")) return FORBIDDEN;
  if (!ID.test(shootId)) return NOT_FOUND;
  const parsed = sendToEditSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Dados inválidos.");
  const dueAt = dueFrom(parsed.data.due);
  if (dueAt === undefined) return invalid("Data inválida.");
  if (dueAt && dueAt < luandaDay(deps.clock.now()).start) return invalid("O prazo não pode ser no passado.");
  const blocked = await limited(deps, actor, "write");
  if (blocked) return blocked;
  const shoot = await deps.store.shootFacts(actor, shootId);
  if (!shoot || !onShoot(actor, "production:read", shoot)) return NOT_FOUND;
  if (!onShoot(actor, "production:update", shoot)) return FORBIDDEN;
  const ready = (shoot.kind === "PHOTO" && shoot.status === "SELECTED") || (shoot.kind === "VIDEO" && shoot.status === "BACKED_UP");
  if (!ready) return invalid(shoot.kind === "PHOTO" ? "Só uma sessão seleccionada vai para retoque." : "Só uma captação com backup vai para edição.");
  let editor: Person | null = null;
  if (parsed.data.editorId) {
    editor = (await deps.store.people(actor, EDITOR_ROLES)).find((p) => p.userId === parsed.data.editorId) ?? null;
    if (!editor) return invalid("Escolha um editor activo da lista.");
  }
  const r = await deps.store.sendToEdit(actor, shoot, {
    projectId: shoot.projectId, shootId: shoot.id, title: `${shoot.kind === "PHOTO" ? "Retoque" : "Edição"}: ${shoot.title}`.slice(0, PRODUCTION_LIMITS.title),
    format: parsed.data.format, priority: "NORMAL", dueAt, editor,
  }, request);
  return r === "conflict" ? { ok: false, code: "conflict" } : { ok: true, id: r.id };
}

export const newEditJobSchema = z.object({
  projectId: z.string().trim().regex(ID, "Escolha o projecto."),
  title: z.string().trim().min(3, "Escreva o título (pelo menos 3 caracteres).").max(PRODUCTION_LIMITS.title, `Até ${PRODUCTION_LIMITS.title} caracteres.`).refine(noTags, "Sem os sinais < e >."),
  format: sendToEditSchema.shape.format,
  priority: z.enum(TASK_PRIORITIES, { error: "Escolha a prioridade." }),
  due: dueDate,
  editorId: optionalId,
});

/** O produtor (ou quem tem `production:assign`) põe um trabalho na fila e atribui-o a um editor. */
export async function createEditJob(deps: ProductionDeps, actor: Actor, raw: Omit<z.input<typeof newEditJobSchema>, "priority"> & { priority: string }, request: StorageRequestContext): Promise<ProductionResult<{ id: string }>> {
  if (!all(actor, "production:assign") || !all(actor, "project:read")) return FORBIDDEN;
  const parsed = newEditJobSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Dados inválidos.");
  const d = parsed.data;
  const dueAt = dueFrom(d.due);
  if (dueAt === undefined) return invalid("Data inválida.");
  if (dueAt && dueAt < luandaDay(deps.clock.now()).start) return invalid("O prazo não pode ser no passado.");
  const blocked = await limited(deps, actor, "write");
  if (blocked) return blocked;
  if (!(await deps.store.projectExists(actor, d.projectId))) return invalid("Escolha um projecto da lista.");
  let editor: Person | null = null;
  if (d.editorId) {
    editor = (await deps.store.people(actor, EDITOR_ROLES)).find((p) => p.userId === d.editorId) ?? null;
    if (!editor) return invalid("Escolha um editor activo da lista.");
  }
  const r = await deps.store.createEditJob(actor, { projectId: d.projectId, shootId: null, title: d.title, format: d.format, priority: d.priority, dueAt, editor }, request);
  return { ok: true, id: r.id };
}

/** Muda o estado da edição pelos passos que a base aceita; cancelar é de quem atribui. */
export async function advanceEdit(deps: ProductionDeps, actor: Actor, jobId: string, rawTo: string): Promise<ProductionResult<{ status: EditStatus }>> {
  if (!can(actor, "production:update")) return FORBIDDEN;
  if (!ID.test(jobId)) return NOT_FOUND;
  const blocked = await limited(deps, actor, "write");
  if (blocked) return blocked;
  const job = await deps.store.editJobFacts(actor, jobId);
  if (!job || !onEdit(actor, "production:read", job)) return NOT_FOUND;
  if (!onEdit(actor, "production:update", job)) return FORBIDDEN;
  let to: EditStatus;
  if (rawTo === "CANCELLED") {
    if (!all(actor, "production:assign")) return FORBIDDEN;
    if (!editIsOpen(job.status)) return { ok: false, code: "conflict" };
    to = "CANCELLED";
  } else {
    const allowed = editTransitions(job.status);
    if (!(allowed as string[]).includes(rawTo)) return { ok: false, code: "conflict" };
    to = rawTo as EditStatus;
    if (to === "APPROVED" && job.versions === 0) return invalid("Para aprovar, envie primeiro uma versão.");
  }
  const r = await deps.store.advanceEdit(actor, job, to);
  return r === "ok" ? { ok: true, status: to } : { ok: false, code: "conflict" };
}

export const versionSchema = z.object({
  fileId: z.string().trim().regex(ID, "Escolha o ficheiro da versão."),
  note: optionalText(PRODUCTION_LIMITS.versionNote),
});

/** Uma versão nova (V1, V2…): um ficheiro concluído do projecto (os próprios, para o editor). */
export async function addEditVersion(deps: ProductionDeps, actor: Actor, jobId: string, raw: z.input<typeof versionSchema>): Promise<ProductionResult<{ number: number }>> {
  if (!can(actor, "production:update")) return FORBIDDEN;
  if (!ID.test(jobId)) return NOT_FOUND;
  const parsed = versionSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Dados inválidos.");
  const blocked = await limited(deps, actor, "write");
  if (blocked) return blocked;
  const job = await deps.store.editJobFacts(actor, jobId);
  if (!job || !onEdit(actor, "production:read", job)) return NOT_FOUND;
  if (!onEdit(actor, "production:update", job)) return FORBIDDEN;
  if (!editIsOpen(job.status)) return { ok: false, code: "conflict" };
  const own = !(all(actor, "production:update") && all(actor, "file:read"));
  if (!(await deps.store.fileInProject(actor, parsed.data.fileId, job.projectId, own ? actor.userId : null))) {
    return invalid("Escolha um ficheiro deste projecto, já enviado.");
  }
  const r = await deps.store.addVersion(actor, job, parsed.data.fileId, parsed.data.note);
  return r === "conflict" ? { ok: false, code: "conflict" } : { ok: true, number: r.number };
}

export const commentSchema = z.object({
  timecode: z.string().trim().max(14),
  text: z.string().trim().min(2, "Escreva o comentário.").max(PRODUCTION_LIMITS.comment, `Até ${PRODUCTION_LIMITS.comment} caracteres.`).refine(noTags, "Sem os sinais < e >."),
});

/** Comentário numa versão, com timecode opcional («01:23» ou «1:02:03»). */
export async function commentVersion(deps: ProductionDeps, actor: Actor, versionId: string, raw: z.input<typeof commentSchema>): Promise<ProductionResult> {
  if (!can(actor, "production:update")) return FORBIDDEN;
  if (!ID.test(versionId)) return NOT_FOUND;
  const parsed = commentSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Dados inválidos.");
  const timecodeMs = parseTimecode(parsed.data.timecode);
  if (timecodeMs === undefined) return invalid("Timecode como 01:23 ou 1:02:03.");
  const blocked = await limited(deps, actor, "write");
  if (blocked) return blocked;
  const job = await deps.store.versionJob(actor, versionId);
  if (!job || !onEdit(actor, "production:read", job)) return NOT_FOUND;
  if (!onEdit(actor, "production:update", job)) return FORBIDDEN;
  await deps.store.addComment(actor, versionId, timecodeMs, parsed.data.text);
  return { ok: true };
}

export async function resolveComment(deps: ProductionDeps, actor: Actor, commentId: string): Promise<ProductionResult> {
  if (!can(actor, "production:update")) return FORBIDDEN;
  if (!ID.test(commentId)) return NOT_FOUND;
  const blocked = await limited(deps, actor, "write");
  if (blocked) return blocked;
  const job = await deps.store.commentJob(actor, commentId);
  if (!job || !onEdit(actor, "production:read", job)) return NOT_FOUND;
  if (!onEdit(actor, "production:update", job)) return FORBIDDEN;
  if (job.resolved) return { ok: false, code: "conflict" };
  const r = await deps.store.resolveComment(actor, commentId);
  return r === "ok" ? { ok: true } : { ok: false, code: "conflict" };
}

/** «Enviar versão aprovada»: avisa os gestores de conteúdo (uma vez). */
export async function sendApprovedToContent(deps: ProductionDeps, actor: Actor, jobId: string): Promise<ProductionResult<{ notified: number }>> {
  if (!can(actor, "production:update")) return FORBIDDEN;
  if (!ID.test(jobId)) return NOT_FOUND;
  const blocked = await limited(deps, actor, "write");
  if (blocked) return blocked;
  const job = await deps.store.editJobFacts(actor, jobId);
  if (!job || !onEdit(actor, "production:read", job)) return NOT_FOUND;
  if (!onEdit(actor, "production:update", job)) return FORBIDDEN;
  if (job.status !== "APPROVED") return invalid("Só uma edição aprovada se envia ao conteúdo.");
  const r = await deps.store.sendApproved(actor, job);
  return r === "conflict" ? { ok: false, code: "conflict" } : { ok: true, notified: r.notified };
}

// ── Equipamento ───────────────────────────────────────────────────────────────────────────────

export const equipmentRequestSchema = z.object({
  description: z.string().trim().min(3, "Diga o que precisa (pelo menos 3 caracteres).").max(PRODUCTION_LIMITS.request, `Até ${PRODUCTION_LIMITS.request} caracteres.`).refine(noTags, "Sem os sinais < e >."),
  resourceId: optionalId,
  shootId: optionalId,
  from: localDateTime,
  until: localDateTime,
});

/** Requisição de equipamento ao Administrador (avisa os administradores; sem nenhum, os titulares). */
export async function requestEquipment(deps: ProductionDeps, actor: Actor, raw: z.input<typeof equipmentRequestSchema>): Promise<ProductionResult<{ notified: number }>> {
  if (!can(actor, "resource:read") || !can(actor, "production:update")) return FORBIDDEN;
  const parsed = equipmentRequestSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Dados inválidos.");
  const d = parsed.data;
  const neededFrom = fromLuandaLocal(d.from);
  const neededUntil = fromLuandaLocal(d.until);
  if (!neededFrom || !neededUntil) return invalid("Data ou hora inválida.");
  const period = periodProblem(neededFrom, neededUntil, PERIOD_LIMIT_DAYS.request);
  if (period) return invalid(period);
  if (neededUntil <= deps.clock.now()) return invalid("O período não pode ter acabado.");
  const blocked = await limited(deps, actor, "request");
  if (blocked) return blocked;
  if (d.resourceId && !(await deps.store.equipmentExists(actor, d.resourceId))) return invalid("Escolha equipamento activo da lista.");
  if (d.shootId) {
    const shoot = await deps.store.shootFacts(actor, d.shootId);
    if (!shoot || !onShoot(actor, "production:read", shoot)) return invalid("Escolha uma das suas sessões.");
  }
  const r = await deps.store.requestEquipment(actor, { shootId: d.shootId, resourceId: d.resourceId, description: d.description, neededFrom, neededUntil });
  return { ok: true, notified: r.notified };
}

export const equipmentDecisionSchema = z.object({
  decision: z.enum(["approve", "reject"], { error: "Escolha aprovar ou recusar." }),
  note: optionalText(PRODUCTION_LIMITS.decisionNote),
}).refine((d) => d.decision === "approve" || d.note !== null, { message: "Para recusar, diga porquê.", path: ["note"] });

/** Decide um pedido (nunca o próprio). Aprovar um pedido com sessão e equipamento reserva-o nessa sessão. */
export async function decideEquipmentRequest(deps: ProductionDeps, actor: Actor, requestId: string, raw: { decision: string; note: string }, request: StorageRequestContext): Promise<ProductionResult<{ decision: "approve" | "reject" }>> {
  if (!all(actor, "resource:manage")) return FORBIDDEN;
  if (!ID.test(requestId)) return NOT_FOUND;
  const parsed = equipmentDecisionSchema.safeParse(raw);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Dados inválidos.");
  const blocked = await limited(deps, actor, "write");
  if (blocked) return blocked;
  const req = await deps.store.requestFacts(actor, requestId);
  if (!req) return NOT_FOUND;
  if (req.requesterId === actor.userId) return { ok: false, code: "own" };
  if (req.status !== "PENDING") return { ok: false, code: "conflict" };
  const r = await deps.store.decideEquipment(actor, requestId, parsed.data.decision, parsed.data.note, request);
  if (r === "busy") return { ok: false, code: "busy" };
  return r === "ok" ? { ok: true, decision: parsed.data.decision } : { ok: false, code: "conflict" };
}

// ── Orçamento de produção ─────────────────────────────────────────────────────────────────────

/** Define (ou tira) o orçamento de produção de um projecto: `production:budget` e `finance:amounts`. */
export async function setProductionBudget(deps: ProductionDeps, actor: Actor, projectId: string, rawAmount: string, request: StorageRequestContext): Promise<ProductionResult> {
  if (!all(actor, "production:budget") || !all(actor, "finance:amounts")) return FORBIDDEN;
  if (!ID.test(projectId)) return NOT_FOUND;
  const amount = parseAmountMinor(rawAmount);
  if (amount === null) return invalid("Valor em Kz, por exemplo 250 000 ou 250 000,50.");
  const blocked = await limited(deps, actor, "write");
  if (blocked) return blocked;
  const r = await deps.store.setBudget(actor, projectId, amount === "empty" ? null : amount, request);
  return r === "ok" ? { ok: true } : NOT_FOUND;
}

// ── Vistas de cada painel de produção (?vista=) ───────────────────────────────────────────────

export const PRODUCTION_VIEW_LABEL = {
  producao: "Produção", sessoes: "Sessões", edicao: "Edição", equipamento: "Equipamento", trabalho: "O meu trabalho",
} as const;
export type ProductionView = keyof typeof PRODUCTION_VIEW_LABEL;

/** A primeira é a vista por omissão. Desde o ADR-040 só o painel de produção e vídeo usa estas vistas; o de
 *  fotografia e conteúdo mostra as sessões e o equipamento entre os seus separadores. */
export const PRODUCTION_VIEWS = {
  PRODUCER: ["producao", "sessoes", "edicao", "equipamento", "trabalho"],
} as const satisfies Partial<Record<StaffRole, readonly ProductionView[]>>;
export type ProductionRole = keyof typeof PRODUCTION_VIEWS;

export const isProductionRole = (role: StaffRole): role is ProductionRole => Object.hasOwn(PRODUCTION_VIEWS, role);

export function parseProductionView(role: ProductionRole, value: unknown): ProductionView {
  const views: readonly ProductionView[] = PRODUCTION_VIEWS[role];
  return typeof value === "string" && (views as readonly string[]).includes(value) ? (value as ProductionView) : views[0]!;
}
