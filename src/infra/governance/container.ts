import "server-only";
import type { ApprovalDeps, DeletionDeps, DeletionExecutor } from "@/application/governance/deletions";
import { runDeliverableDelete } from "@/application/delivery/deliverables";
import { runLeadDelete } from "@/application/leads/manage-leads";
import { runFileDelete, runFilePurge } from "@/application/storage/library";
import { RedisRateLimiter } from "@/infra/cache/rate-limiter";
import { redis } from "@/infra/cache/redis";
import { leadAdmin } from "@/infra/leads/container";
import { deliverables, library, purges } from "@/infra/storage/container";
import { PrismaDeletionStore } from "./deletion-store";

// Composição das autorizações de eliminação (ADR-033). Aprovar executa a eliminação com o caso de uso de cada
// tipo, em nome de quem aprova; o texto de cada recusa é o que o OWNER lê na página «Autorizações».

export function deletionDeps(): DeletionDeps {
  return { deletions: new PrismaDeletionStore(), limiter: new RedisRateLimiter(redis()), clock: { now: () => new Date() } };
}

const FAILURES: Record<string, string> = {
  not_found: "O registo já não existe.",
  linked: "O pedido já tem proposta ou cliente associado: os dados seguem a conservação da facturação.",
  in_published_deliverable: "O ficheiro está num entregável publicado ao cliente: retire o entregável do cliente primeiro.",
  not_deleted: "O ficheiro já não está eliminado (foi restaurado).",
  already_purged: "O entregável já foi eliminado.",
  conflict: "O registo mudou entretanto. Actualize a página e tente de novo.",
  forbidden: "Não tem permissão para esta eliminação.",
  unavailable: "O armazenamento de ficheiros está indisponível. Tente mais tarde.",
};

const failure = (code: string) => ({ ok: false as const, message: FAILURES[code] ?? "Não foi possível eliminar. Tente de novo." });

const executors: Record<string, DeletionExecutor> = {
  LEAD: async (actor, id, approval, request) => {
    const r = await runLeadDelete(leadAdmin(), actor, id, approval, request);
    return r.ok ? { ok: true } : failure(r.code);
  },
  FILE: async (actor, id, approval, request) => {
    const r = await runFileDelete(library(), actor, id, approval, request);
    if (!r.ok) return failure(r.code);
    return r.changed ? { ok: true } : failure("conflict");
  },
  FILE_PURGE: async (actor, id, approval, request) => {
    const deps = purges();
    if (!deps) return failure("unavailable");
    const r = await runFilePurge(deps, actor, id, approval, request);
    return r.ok ? { ok: true } : failure(r.code);
  },
  DELIVERABLE: async (actor, id, approval, request) => {
    const r = await runDeliverableDelete(deliverables(), actor, id, null, approval, request);
    return r.ok ? { ok: true } : failure(r.code);
  },
};

export function approvalDeps(): ApprovalDeps {
  return { ...deletionDeps(), executors: executors as ApprovalDeps["executors"] };
}
