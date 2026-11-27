import "server-only";
import { randomUUID } from "node:crypto";
import type {
  FlowCounts, FlowDeps, FlowFacts, FlowStore, LeadForProject, NewProjectFromLead, ProjectStageFacts, ReadyToInvoiceRow, StartOutcome, WonLead,
} from "@/application/panels/flow";
import type { StorageRequestContext } from "@/application/storage/ports";
import type { Actor } from "@/domain/identity/authorization";
import type { StaffRole } from "@/domain/identity/permissions";
import { PIPELINE_STAGES, type ProjectStatus } from "@/domain/panels/command";
import { PROJECT_STATUS_LABEL, type StageCause, nextProjectCode, projectCodeBase } from "@/domain/panels/flow";
import { WORK_LIMITS, clip } from "@/domain/panels/work";
import { RedisRateLimiter } from "@/infra/cache/rate-limiter";
import { redis } from "@/infra/cache/redis";
import { pgError } from "@/infra/db/pg-error";
import { type TenantClient, withTenant } from "@/infra/db/tenant";

// Fluxo entre painéis (ADR-037, Fase 8). Tudo com o contexto do actor (RLS) e o filtro da organização. O histórico
// das fases e a linha do feed escreve-os a base (project_stage_log, migração 015), em nome de quem está na sessão;
// aqui escrevem-se o projecto, o cliente, o AuditLog e as notificações, na mesma transacção. Uma recusa esperada
// (o negócio já passou, a fase mudou entretanto, dois códigos iguais ao mesmo tempo) apanha-se fora da transacção.

const ctx = (actor: Actor) => ({ organizationId: actor.organizationId, userId: actor.userId });
const requestFields = (r: StorageRequestContext) => ({ ip: r.ip?.slice(0, 64) ?? null, userAgent: r.userAgent?.slice(0, 512) ?? null });
const PIPELINE: ProjectStatus[] = PIPELINE_STAGES.map((s) => s.status);
const ACTIVE: ProjectStatus[] = PIPELINE.filter((s) => s !== "DELIVERED");
const OPEN_SHOOT = ["SCHEDULED", "CAPTURED", "SELECTED", "RETOUCHED", "BACKED_UP"] as const;
const OPEN_EDIT = ["NOT_STARTED", "EDITING", "INTERNAL_REVIEW", "CLIENT_REVIEW"] as const;

class Refused extends Error {
  constructor() {
    super("conflict");
  }
}

/** A escrita perdeu a corrida (o negócio já passou, a fase mudou, código repetido): «conflict». O resto sobe. */
async function guarded<T>(run: () => Promise<T>): Promise<T | "conflict"> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof Refused) return "conflict";
    const code = pgError(error)?.code;
    if (code === "23514" || code === "23505" || (error as { code?: unknown })?.code === "P2002") return "conflict";
    throw error;
  }
}

async function audit(
  tx: TenantClient, actor: Actor, request: StorageRequestContext, action: string, entityType: string, entityId: string,
  before: Record<string, string> | null, after: Record<string, string>,
) {
  await tx.auditLog.create({
    data: {
      organizationId: actor.organizationId, actorId: actor.userId, actorType: "USER", action, entityType, entityId,
      before: before ?? undefined, after, severity: "INFO", ...requestFields(request),
    },
    select: { id: true },
  });
}

/** Membros activos com estes papéis, sem o actor. */
async function membersWith(tx: TenantClient, actor: Actor, roles: readonly StaffRole[]): Promise<string[]> {
  const rows = await tx.membership.findMany({
    where: { organizationId: actor.organizationId, role: { in: [...roles] }, isActive: true, user: { deletedAt: null }, userId: { not: actor.userId } },
    select: { userId: true },
  });
  return rows.map((r) => r.userId);
}

async function notify(
  tx: TenantClient, actor: Actor, recipients: readonly string[], kind: "NEW_PROJECT" | "READY_TO_INVOICE", title: string, body: string | null, projectId: string,
): Promise<number> {
  const ids = [...new Set(recipients)];
  if (ids.length === 0) return 0;
  await tx.teamNotification.createMany({
    data: ids.map((recipientId) => ({
      organizationId: actor.organizationId, recipientId, actorId: actor.userId, kind,
      title: clip(title, WORK_LIMITS.notificationTitle), body: body ? clip(body, WORK_LIMITS.notificationBody) : null, entityType: "Project", entityId: projectId,
    })),
  });
  return ids.length;
}

export class PrismaFlowStore implements FlowStore {
  // ── Negócio ganho → projecto ────────────────────────────────────────────────────────────────

  wonWithoutProject(actor: Actor, ownerId: string, take: number): Promise<WonLead[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.lead.findMany({
        where: { organizationId: actor.organizationId, ownerId, status: "WON", deletedAt: null, project: null },
        select: { id: true, name: true, company: true, closedAt: true, email: true, convertedClient: { select: { name: true } } },
        orderBy: { closedAt: "desc" }, take,
      });
      return rows.map((r) => ({ id: r.id, name: r.name, company: r.company, closedAt: r.closedAt, client: r.convertedClient?.name ?? null, hasEmail: r.email !== null && r.email !== "" }));
    });
  }

  leadForProject(actor: Actor, leadId: string): Promise<LeadForProject | null> {
    return withTenant(ctx(actor), async (tx) => {
      const r = await tx.lead.findFirst({
        where: { organizationId: actor.organizationId, id: leadId, deletedAt: null },
        select: { id: true, name: true, company: true, email: true, phone: true, status: true, ownerId: true, convertedClientId: true, project: { select: { id: true } } },
      });
      return r ? {
        id: r.id, name: r.name, company: r.company, email: r.email || null, phone: r.phone || null, status: r.status, ownerId: r.ownerId,
        convertedClientId: r.convertedClientId, projectId: r.project?.id ?? null,
      } : null;
    });
  }

  async startProduction(actor: Actor, p: NewProjectFromLead, request: StorageRequestContext): Promise<StartOutcome> {
    const org = actor.organizationId;
    return guarded(() => withTenant(ctx(actor), async (tx): Promise<StartOutcome> => {
      const lead = p.lead;
      let clientId: string;
      let clientName: string;
      let clientCreated = false;
      if (lead.convertedClientId) {
        const c = await tx.client.findFirst({ where: { organizationId: org, id: lead.convertedClientId, deletedAt: null }, select: { id: true, name: true } });
        if (!c) throw new Refused();
        clientId = c.id;
        clientName = c.name;
      } else {
        const email = p.clientEmail!;
        const existing = await tx.client.findFirst({ where: { organizationId: org, email }, select: { id: true, name: true, deletedAt: true } });
        if (existing?.deletedAt) return "client_deleted";
        if (existing) {
          clientId = existing.id;
          clientName = existing.name;
        } else {
          const name = clip(lead.company ?? lead.name, 200);
          const created = await tx.client.create({
            data: { organizationId: org, name, type: lead.company ? "COMPANY" : "INDIVIDUAL", email, phone: lead.phone },
            select: { id: true, name: true },
          });
          await audit(tx, actor, request, "client.create_from_lead", "Client", created.id, null, { leadId: lead.id, name: created.name });
          clientId = created.id;
          clientName = created.name;
          clientCreated = true;
        }
        // O negócio fica convertido neste cliente; outro separador que o tenha feito primeiro ganha.
        const u = await tx.lead.updateMany({
          where: { organizationId: org, id: lead.id, status: "WON", deletedAt: null, convertedClientId: null },
          data: { convertedClientId: clientId, convertedAt: new Date() },
        });
        if (u.count !== 1) throw new Refused();
      }
      const base = projectCodeBase(clientName);
      const taken = await tx.project.findMany({ where: { organizationId: org, code: { startsWith: `${base}-${p.year}-` } }, select: { code: true } });
      const code = nextProjectCode(base, p.year, taken.map((t) => t.code));
      // A base confirma: negócio ganho, desta organização, convertido neste cliente, um só projecto, em Briefing.
      // Em SQL e com as colunas uma a uma: o Prisma mandaria também as que têm valor por omissão, e a app não pode
      // escrever o saldo nem o estado financeiro do projecto (ADR-019; deploy/postgres/app-privileges.sql).
      const project = { id: randomUUID() };
      await tx.$executeRaw`
        INSERT INTO "Project" ("id", "organizationId", "clientId", "leadId", "code", "name", "type", "status", "startDate", "targetDate", "updatedAt")
        VALUES (${project.id}, ${org}, ${clientId}, ${lead.id}, ${code}, ${p.name}, ${p.type}::"ProjectType", 'BRIEFING', now(), ${p.targetDate}, now())`;
      await audit(tx, actor, request, "project.create_from_lead", "Project", project.id, null, {
        leadId: lead.id, clientId, code, type: p.type, targetDate: p.targetDate?.toISOString() ?? "",
      });
      const to = await membersWith(tx, actor, ["PRODUCER", "OWNER"]);
      const notified = await notify(tx, actor, to, "NEW_PROJECT", `Novo projecto: ${code} · ${p.name}`, `Do negócio ganho «${lead.name}». Está em Briefing.`, project.id);
      return { projectId: project.id, code, clientCreated, notified };
    }));
  }

  // ── Fases ───────────────────────────────────────────────────────────────────────────────────

  projectStageFacts(actor: Actor, projectId: string): Promise<ProjectStageFacts | null> {
    return withTenant(ctx(actor), async (tx) => {
      const r = await tx.project.findFirst({ where: { organizationId: actor.organizationId, id: projectId }, select: { id: true, code: true, name: true, status: true } });
      return r ? { ...r, status: r.status as ProjectStatus } : null;
    });
  }

  async moveStage(actor: Actor, project: ProjectStageFacts, to: ProjectStatus, request: StorageRequestContext): Promise<{ notified: number } | "conflict"> {
    return guarded(() => withTenant(ctx(actor), async (tx) => {
      // Só se a fase ainda é a que se leu (outro separador, outra pessoa ou a passagem automática).
      const u = await tx.project.updateMany({ where: { organizationId: actor.organizationId, id: project.id, status: project.status }, data: { status: to } });
      if (u.count !== 1) throw new Refused();
      await audit(tx, actor, request, "project.stage", "Project", project.id, { status: project.status }, { status: to });
      if (to !== "DELIVERED") return { notified: 0 };
      // «Pronto a facturar» ao Gestor financeiro; sem nenhum, aos titulares (ADR-037 F5).
      let to2 = await membersWith(tx, actor, ["FINANCE_MANAGER"]);
      if (to2.length === 0) to2 = await membersWith(tx, actor, ["OWNER"]);
      const notified = await notify(tx, actor, to2, "READY_TO_INVOICE", `Pronto a facturar: ${project.code} · ${project.name}`, "O projecto passou a Entrega. VN INVOICE por ligar.", project.id);
      return { notified };
    }));
  }

  // ── Prontos a facturar ──────────────────────────────────────────────────────────────────────

  readyToInvoice(actor: Actor, take: number): Promise<ReadyToInvoiceRow[]> {
    return withTenant(ctx(actor), async (tx) => {
      const rows = await tx.project.findMany({
        where: { organizationId: actor.organizationId, status: "DELIVERED", invoices: { none: { status: { not: "VOID" } } } },
        select: {
          id: true, code: true, name: true, client: { select: { name: true } },
          transitions: { where: { toStatus: "DELIVERED" }, orderBy: { at: "desc" }, take: 1, select: { at: true } },
        },
        orderBy: { updatedAt: "asc" }, take,
      });
      return rows.map((r) => ({ id: r.id, code: r.code, name: r.name, client: r.client?.name ?? null, deliveredAt: r.transitions[0]?.at ?? null }));
    });
  }

  // ── Mapa de Fluxo ───────────────────────────────────────────────────────────────────────────

  flow(actor: Actor, projectId: string | null): Promise<FlowFacts> {
    const org = actor.organizationId;
    return withTenant(ctx(actor), async (tx) => {
      const options = await tx.project.findMany({
        where: { organizationId: org, status: { in: PIPELINE } },
        select: { id: true, code: true, name: true }, orderBy: { updatedAt: "desc" }, take: 30,
      });
      let chosenId = projectId;
      if (!chosenId) {
        const last = await tx.projectStageTransition.findFirst({ where: { organizationId: org, project: { status: { in: PIPELINE } } }, orderBy: { at: "desc" }, select: { projectId: true } });
        chosenId = last?.projectId ?? options[0]?.id ?? null;
      }
      const p = chosenId ? await tx.project.findFirst({
        where: { organizationId: org, id: chosenId },
        select: {
          id: true, code: true, name: true, status: true, targetDate: true, client: { select: { name: true } },
          transitions: { orderBy: { at: "asc" }, take: 60, select: { at: true, fromStatus: true, toStatus: true, cause: true, actor: { select: { name: true } } } },
        },
      }) : null;

      const members = await tx.membership.findMany({
        where: { organizationId: org, isActive: true, role: { not: "CLIENT" }, user: { deletedAt: null } },
        select: { role: true, user: { select: { name: true } } }, orderBy: { user: { name: "asc" } }, take: 200,
      });
      const people: Partial<Record<StaffRole, string[]>> = {};
      for (const m of members) (people[m.role as StaffRole] ??= []).push(m.user.name);

      // Uma consulta de cada vez: a transacção tem uma só ligação.
      const counts: FlowCounts = {
        wonToProduce: await tx.lead.count({ where: { organizationId: org, status: "WON", deletedAt: null, project: null } }),
        briefing: await tx.project.count({ where: { organizationId: org, status: "BRIEFING" } }),
        activeProjects: await tx.project.count({ where: { organizationId: org, status: { in: ACTIVE } } }),
        openShoots: await tx.shoot.count({ where: { organizationId: org, status: { in: [...OPEN_SHOOT] } } }),
        openEdits: await tx.editJob.count({ where: { organizationId: org, status: { in: [...OPEN_EDIT] } } }),
        readyForContent: await tx.editJob.count({ where: { organizationId: org, status: "APPROVED", sentToContentAt: { not: null }, posts: { none: { status: { not: "ARCHIVED" } } } } }),
        readyToInvoice: await tx.project.count({ where: { organizationId: org, status: "DELIVERED", invoices: { none: { status: { not: "VOID" } } } } }),
        pendingApprovals: await tx.approval.count({ where: { organizationId: org, status: "PENDING" } }),
      };

      const projectOptions = options.map((o) => ({ id: o.id, label: `${o.code} · ${o.name}` }));
      if (p && !options.some((o) => o.id === p.id)) projectOptions.unshift({ id: p.id, label: `${p.code} · ${p.name} (${PROJECT_STATUS_LABEL[p.status as ProjectStatus]})` });
      return {
        project: p ? {
          id: p.id, code: p.code, name: p.name, client: p.client?.name ?? null, status: p.status as ProjectStatus, targetDate: p.targetDate,
          transitions: p.transitions.map((t) => ({
            at: t.at, from: (t.fromStatus as ProjectStatus | null) ?? null, to: t.toStatus as ProjectStatus, cause: t.cause as StageCause, actor: t.actor?.name ?? null,
          })),
        } : null,
        projectOptions,
        people,
        counts,
      };
    });
  }
}

export function flowDeps(): FlowDeps {
  return { store: new PrismaFlowStore(), limiter: new RedisRateLimiter(redis()), clock: { now: () => new Date() } };
}
