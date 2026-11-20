// Categorias de ficheiros (fase 7, ST-7.2; decisão D5). Gerir: file_category:manage (OWNER e ADMIN).
// Uma categoria nunca se apaga (a aplicação não tem DELETE na tabela): desactiva-se, e os ficheiros
// que já a têm mantêm-na; deixa só de aparecer na escolha de novos envios.
import { type Actor, ForbiddenError, requirePermission } from "@/domain/identity/authorization";
import { categoryName, categorySlug } from "@/domain/storage/library";
import { LIBRARY_RATE_LIMIT } from "./library";
import type { CategoryRow, CategoryStore, RateLimiter, StorageRequestContext } from "./ports";

export interface CategoryDeps {
  readonly store: CategoryStore;
  /** Fase 8 (ST-8.1): o mesmo limite das alterações da biblioteca (60 por minuto, por utilizador). */
  readonly limiter: RateLimiter;
}

export type CategoryResult<T = object> =
  | ({ readonly ok: true } & T)
  | { readonly ok: false; readonly code: "forbidden" | "not_found" | "duplicate" | "rate_limited" }
  | { readonly ok: false; readonly code: "invalid_name"; readonly message: string };

const NAME_MESSAGES = { empty: "Escreva um nome.", too_long: "O nome pode ter até 80 caracteres." } as const;

function manage(actor: Actor): boolean {
  try {
    requirePermission(actor, "file_category:manage");
    return true;
  } catch (error) {
    if (error instanceof ForbiddenError) return false;
    throw error;
  }
}

/** Permissão e limite de frequência (partilhado com a biblioteca). */
async function manageChange(deps: CategoryDeps, actor: Actor): Promise<"ok" | "forbidden" | "rate_limited"> {
  if (!manage(actor)) return "forbidden";
  const hit = await deps.limiter.hit(`files:library:${actor.userId}`, LIBRARY_RATE_LIMIT.max, LIBRARY_RATE_LIMIT.windowSeconds);
  return hit.allowed ? "ok" : "rate_limited";
}

export async function listCategories(deps: CategoryDeps, actor: Actor): Promise<CategoryResult<{ categories: CategoryRow[] }>> {
  if (!manage(actor)) return { ok: false, code: "forbidden" };
  return { ok: true, categories: await deps.store.list(actor) };
}

export async function createCategory(deps: CategoryDeps, actor: Actor, rawName: string, request: StorageRequestContext): Promise<CategoryResult> {
  const gate = await manageChange(deps, actor);
  if (gate !== "ok") return { ok: false, code: gate };
  const n = categoryName(rawName);
  if (!n.ok) return { ok: false, code: "invalid_name", message: NAME_MESSAGES[n.problem] };
  return (await deps.store.create(actor, categorySlug(n.name), n.name, request)) ? { ok: true } : { ok: false, code: "duplicate" };
}

export async function renameCategory(deps: CategoryDeps, actor: Actor, categoryId: string, rawName: string, request: StorageRequestContext): Promise<CategoryResult> {
  const gate = await manageChange(deps, actor);
  if (gate !== "ok") return { ok: false, code: gate };
  const n = categoryName(rawName);
  if (!n.ok) return { ok: false, code: "invalid_name", message: NAME_MESSAGES[n.problem] };
  return (await deps.store.rename(actor, categoryId, n.name, request)) ? { ok: true } : { ok: false, code: "not_found" };
}

export async function setCategoryActive(deps: CategoryDeps, actor: Actor, categoryId: string, active: boolean, request: StorageRequestContext): Promise<CategoryResult> {
  const gate = await manageChange(deps, actor);
  if (gate !== "ok") return { ok: false, code: gate };
  return (await deps.store.setActive(actor, categoryId, active, request)) ? { ok: true } : { ok: false, code: "not_found" };
}
