// ADR-033: eliminação com autorização prévia (regras puras e casos de uso com portas em memória) e pedidos
// registados no backoffice. A base volta a impor o essencial: tests/db/deletions.test.ts.
import { describe, expect, it } from "vitest";
import {
  type ApprovalDeps, type DeletionRequestRow, type DeletionRequestStore, approveDeletion, cancelDeletion, canSeeDeletions, deletionMode,
  rejectDeletion, requestDeletion,
} from "@/application/governance/deletions";
import { type LeadAdminDeps, type LeadAdminStore, createManualLead, deleteLead, manualLeadSchema } from "@/application/leads/manage-leads";
import { PRIVACY_PAGE } from "@/domain/content/pages";
import { PRIVACY_UPDATED, PRIVACY_VERSION } from "@/domain/content/quote";
import {
  DELETION_NOTE_MAX, type DeletionReasonInput, luandaDay, nameConfirmed, parseDeletionReason, pendingExpiry, reasonLabel, subjectDaysLeft,
} from "@/domain/governance/deletion";
import type { Actor } from "@/domain/identity/authorization";
import { ROLES } from "@/domain/identity/permissions";
import { MANUAL_LEAD_CHANNELS, manualChannelLabel, manualSource } from "@/domain/leads/manual-lead";

const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2026-11-25T10:00:00Z");
const actor = (role: Actor["role"], userId = `user_${role.toLowerCase()}`): Actor => ({ userId, organizationId: "org_1234567", role, grants: [] });
const req = { ip: null, userAgent: null };
const codeOf = (r: { ok: boolean; code?: string }) => (r.ok ? "ok" : r.code);

describe("motivo da eliminação (D3)", () => {
  const today = "2026-11-25";

  it("exige um motivo da lista", () => {
    expect(parseDeletionReason({}, today)).toEqual({ ok: false, problem: "reason" });
    expect(parseDeletionReason({ reason: "QUALQUER" }, today)).toEqual({ ok: false, problem: "reason" });
    expect(parseDeletionReason({ reason: "TEST" }, today)).toEqual({ ok: true, value: { reason: "TEST", channel: null, subjectRequestedAt: null, note: null } });
  });

  it("canal e dia só com o pedido do titular; ignorados nos outros motivos", () => {
    expect(parseDeletionReason({ reason: "DUPLICATE", channel: "EMAIL", subjectRequestedAt: "2026-11-20" }, today))
      .toEqual({ ok: true, value: { reason: "DUPLICATE", channel: null, subjectRequestedAt: null, note: null } });
    expect(parseDeletionReason({ reason: "SUBJECT_REQUEST" }, today)).toEqual({ ok: false, problem: "channel" });
    expect(parseDeletionReason({ reason: "SUBJECT_REQUEST", channel: "FAX", subjectRequestedAt: "2026-11-20" }, today)).toEqual({ ok: false, problem: "channel" });
    expect(parseDeletionReason({ reason: "SUBJECT_REQUEST", channel: "EMAIL" }, today)).toEqual({ ok: false, problem: "date" });
    expect(parseDeletionReason({ reason: "SUBJECT_REQUEST", channel: "EMAIL", subjectRequestedAt: "2026-02-30" }, today)).toEqual({ ok: false, problem: "date" });
    expect(parseDeletionReason({ reason: "SUBJECT_REQUEST", channel: "EMAIL", subjectRequestedAt: "20/11/2026" }, today)).toEqual({ ok: false, problem: "date" });
    expect(parseDeletionReason({ reason: "SUBJECT_REQUEST", channel: "EMAIL", subjectRequestedAt: "2026-11-26" }, today)).toEqual({ ok: false, problem: "date_future" });
    const ok = parseDeletionReason({ reason: "SUBJECT_REQUEST", channel: "WHATSAPP", subjectRequestedAt: "2026-11-25", note: " por mensagem " }, today);
    expect(ok).toEqual({ ok: true, value: { reason: "SUBJECT_REQUEST", channel: "WHATSAPP", subjectRequestedAt: new Date("2026-11-25T11:00:00Z"), note: "por mensagem" } });
  });

  it("nota: obrigatória com «Outro», curta e sem < >", () => {
    expect(parseDeletionReason({ reason: "OTHER", note: "   " }, today)).toEqual({ ok: false, problem: "note_required" });
    expect(parseDeletionReason({ reason: "TEST", note: "x".repeat(DELETION_NOTE_MAX + 1) }, today)).toEqual({ ok: false, problem: "note_too_long" });
    expect(parseDeletionReason({ reason: "TEST", note: "x".repeat(DELETION_NOTE_MAX) }, today).ok).toBe(true);
    expect(parseDeletionReason({ reason: "SPAM", note: "<script>" }, today)).toEqual({ ok: false, problem: "note_tags" });
  });

  it("o pendente caduca em 14 dias; o do titular nunca; o prazo da política conta do dia do pedido", () => {
    expect(pendingExpiry("TEST", now)).toEqual(new Date(now.getTime() + 14 * DAY));
    expect(pendingExpiry("SUBJECT_REQUEST", now)).toBeNull();
    expect(subjectDaysLeft(new Date("2026-11-25T11:00:00Z"), new Date("2026-11-25T11:00:00Z"))).toBe(30);
    expect(subjectDaysLeft(new Date("2026-10-01T11:00:00Z"), now)).toBeLessThan(0);
  });

  it("dia em Luanda, confirmação pelo nome e rótulo do motivo por tipo", () => {
    expect(luandaDay(new Date("2026-11-25T23:30:00Z"))).toBe("2026-11-26");
    expect(nameConfirmed("Ana Silva", "  Ana Silva ")).toBe(true);
    expect(nameConfirmed("Ana Silva", "ana silva")).toBe(false);
    expect(nameConfirmed("Ana Silva", "  ")).toBe(false);
    expect(reasonLabel("SUBJECT_REQUEST", "LEAD")).toBe("A pessoa pediu para apagar os seus dados");
    expect(reasonLabel("SUBJECT_REQUEST", "FILE")).toBe("O cliente pediu para apagar");
  });
});

describe("quem elimina e quem pede (D2)", () => {
  it("só o OWNER elimina já; ADMIN pede; os outros papéis não vêem a acção", () => {
    for (const role of ROLES) {
      const a = actor(role);
      const expected = role === "OWNER" ? "direct" : role === "ADMIN" ? "request" : null;
      for (const type of ["LEAD", "FILE", "DELIVERABLE"] as const) expect(deletionMode(a, type)).toBe(expected);
      // A eliminação definitiva continua só do OWNER (ADR-021).
      expect(deletionMode(a, "FILE_PURGE")).toBe(role === "OWNER" ? "direct" : null);
      expect(canSeeDeletions(a)).toBe(role === "OWNER" || role === "ADMIN");
    }
  });
});

// ── Casos de uso com o store em memória ────────────────────────────────────────────────────────

const REASON: DeletionReasonInput = { reason: "TEST", channel: null, subjectRequestedAt: null, note: null };

function memory() {
  const rows = new Map<string, DeletionRequestRow>();
  const calls: string[] = [];
  const store: DeletionRequestStore = {
    create: async (a, type, entityId, reason, expiresAt) => {
      if ([...rows.values()].some((r) => r.entityId === entityId && r.status === "PENDING")) return "duplicate";
      const id = `delreq_${rows.size + 1}`;
      rows.set(id, {
        id, entityType: type, entityId, reason, status: "PENDING", direct: false, requestedById: a.userId, requestedByName: "Quem pediu",
        decidedByName: null, decidedAt: null, decisionNote: null, expiresAt, createdAt: now, label: null, href: null,
      });
      calls.push(`create:${type}`);
      return { id };
    },
    get: async (_, id) => rows.get(id) ?? null,
    decide: async (_, id, decision, note) => {
      const r = rows.get(id);
      if (!r) return "not_found";
      rows.set(id, { ...r, status: decision, decisionNote: note });
      calls.push(`decide:${decision}`);
      return "ok";
    },
    list: async () => ({ pending: [...rows.values()].filter((r) => r.status === "PENDING"), recent: [] }),
    pendingFor: async () => new Map(),
    countPending: async () => [...rows.values()].filter((r) => r.status === "PENDING").length,
  };
  let allowed = true;
  const executed: Array<{ actor: string; id: string; kind: string }> = [];
  const execute = async (a: Actor, id: string, approval: { kind: string }) => { executed.push({ actor: a.userId, id, kind: approval.kind }); return { ok: true as const }; };
  const deps: ApprovalDeps = {
    deletions: store,
    limiter: { hit: async () => ({ allowed, retryAfterSeconds: 30 }) },
    clock: { now: () => now },
    executors: { LEAD: execute, FILE: execute, FILE_PURGE: execute, DELIVERABLE: execute },
  };
  return { deps, rows, calls, executed, limit: (v: boolean) => { allowed = !v; } };
}

describe("pedir, aprovar, recusar, cancelar", () => {
  it("o pedido do titular não caduca; um segundo pendente do mesmo registo é recusado", async () => {
    const m = memory();
    const subject: DeletionReasonInput = { reason: "SUBJECT_REQUEST", channel: "EMAIL", subjectRequestedAt: now, note: null };
    const r = await requestDeletion(m.deps, actor("ADMIN"), "LEAD", "lead_1", subject, req);
    if (!r.ok) throw new Error(r.code);
    expect(m.rows.get(r.requestId)?.expiresAt).toBeNull();
    expect(await requestDeletion(m.deps, actor("ADMIN"), "LEAD", "lead_1", REASON, req)).toEqual({ ok: false, code: "duplicate" });
    const t = await requestDeletion(m.deps, actor("ADMIN"), "FILE", "file_1", REASON, req);
    expect(t.ok && m.rows.get(t.requestId)?.expiresAt).toEqual(new Date(now.getTime() + 14 * DAY));
    m.limit(true);
    expect(codeOf(await requestDeletion(m.deps, actor("ADMIN"), "FILE", "file_2", REASON, req))).toBe("rate_limited");
  });

  it("aprovar: só o OWNER, nunca o próprio pedido; executa em nome de quem aprova", async () => {
    const m = memory();
    const r = await requestDeletion(m.deps, actor("ADMIN"), "DELIVERABLE", "deliv_1", REASON, req);
    if (!r.ok) throw new Error(r.code);
    expect(codeOf(await approveDeletion(m.deps, actor("ADMIN", "user_other_admin"), r.requestId, req))).toBe("forbidden");
    expect(codeOf(await approveDeletion(m.deps, actor("OWNER"), "delreq_x", req))).toBe("not_found");
    expect(m.executed).toEqual([]);
    expect(await approveDeletion(m.deps, actor("OWNER"), r.requestId, req)).toEqual({ ok: true, type: "DELIVERABLE" });
    expect(m.executed).toEqual([{ actor: "user_owner", id: "deliv_1", kind: "approve" }]);

    // Um OWNER que pediu (por exemplo, com outro OWNER na organização) não aprova o seu.
    const own = await requestDeletion(m.deps, actor("OWNER"), "LEAD", "lead_9", REASON, req);
    if (!own.ok) throw new Error(own.code);
    expect(codeOf(await approveDeletion(m.deps, actor("OWNER"), own.requestId, req))).toBe("own_request");
    expect(codeOf(await rejectDeletion(m.deps, actor("OWNER"), own.requestId, "", req))).toBe("own_request");
  });

  it("caducado ou já decidido: não se aprova", async () => {
    const m = memory();
    const r = await requestDeletion(m.deps, actor("ADMIN"), "FILE", "file_1", REASON, req);
    if (!r.ok) throw new Error(r.code);
    const later = { ...m.deps, clock: { now: () => new Date(now.getTime() + 15 * DAY) } };
    expect(codeOf(await approveDeletion(later, actor("OWNER"), r.requestId, req))).toBe("expired");
    expect(codeOf(await rejectDeletion(m.deps, actor("OWNER"), r.requestId, "não é duplicado", req))).toBe("ok");
    expect(m.rows.get(r.requestId)).toMatchObject({ status: "REJECTED", decisionNote: "não é duplicado" });
    expect(codeOf(await approveDeletion(m.deps, actor("OWNER"), r.requestId, req))).toBe("not_pending");
    expect(m.executed).toEqual([]);
  });

  it("recusar valida a nota; cancelar é só de quem pediu", async () => {
    const m = memory();
    const r = await requestDeletion(m.deps, actor("ADMIN"), "LEAD", "lead_1", REASON, req);
    if (!r.ok) throw new Error(r.code);
    expect(codeOf(await rejectDeletion(m.deps, actor("ADMIN", "user_b"), r.requestId, "", req))).toBe("forbidden");
    expect(codeOf(await rejectDeletion(m.deps, actor("OWNER"), r.requestId, "<b>", req))).toBe("invalid_note");
    expect(codeOf(await cancelDeletion(m.deps, actor("ADMIN", "user_b"), r.requestId, req))).toBe("not_found");
    expect(codeOf(await cancelDeletion(m.deps, actor("PRODUCER"), r.requestId, req))).toBe("forbidden");
    expect(codeOf(await cancelDeletion(m.deps, actor("ADMIN"), r.requestId, req))).toBe("ok");
    expect(codeOf(await cancelDeletion(m.deps, actor("ADMIN"), r.requestId, req))).toBe("not_pending");
    expect(m.calls).toEqual(["create:LEAD", "decide:CANCELLED"]);
  });
});

// ── Pedidos de orçamento no backoffice (D1, D4) ─────────────────────────────────────────────────

describe("registar um pedido no backoffice (D1)", () => {
  const valid = { name: "Ana Silva", phone: "+244 923 000 000", email: "", company: "", service: "fotografia", package: "", message: "", channel: "presencial", informed: "sim" };

  it("o canal vai na origem e volta como rótulo; o que vem do site não tem rótulo", () => {
    for (const c of MANUAL_LEAD_CHANNELS) expect(manualChannelLabel(manualSource(c.key))).toBe(c.label);
    expect(manualChannelLabel("google")).toBeNull();
    expect(manualChannelLabel(null)).toBeNull();
    expect(manualChannelLabel("backoffice:outra-coisa")).toBeNull();
  });

  it("nome, serviço, canal, telefone ou e-mail, e a pessoa informada da política", () => {
    expect(manualLeadSchema.safeParse(valid).success).toBe(true);
    const fails = (patch: Record<string, string>, field: string) => {
      const r = manualLeadSchema.safeParse({ ...valid, ...patch });
      expect(r.success).toBe(false);
      expect(r.success ? [] : r.error.issues.map((i) => i.path[0])).toContain(field);
    };
    fails({ informed: "" }, "informed");
    fails({ phone: "", email: "" }, "phone");
    fails({ phone: "123" }, "phone");
    fails({ email: "não-é-email" }, "email");
    fails({ channel: "fax" }, "channel");
    fails({ service: "inexistente" }, "service");
    fails({ name: "A" }, "name");
    fails({ message: "<script>" }, "message");
    expect(manualLeadSchema.parse({ ...valid, phone: "", email: "ANA@Exemplo.AO" }).email).toBe("ana@exemplo.ao");
  });

  it("caso de uso: lead:create; inválido não chega à porta", async () => {
    const created: unknown[] = [];
    const store: LeadAdminStore = {
      createManual: async (_, draft, privacyVersion) => { created.push({ ...draft, privacyVersion }); return { id: "lead_1" }; },
      find: async () => null, remove: async () => "ok",
    };
    const deps: LeadAdminDeps = { store, deletions: memory().deps.deletions, limiter: { hit: async () => ({ allowed: true, retryAfterSeconds: 0 }) }, clock: { now: () => now } };
    expect(codeOf(await createManualLead(deps, actor("PRODUCER"), valid, req))).toBe("forbidden");
    expect(codeOf(await createManualLead(deps, actor("OWNER"), { ...valid, informed: "" }, req))).toBe("invalid");
    expect(created).toEqual([]);
    expect(await createManualLead(deps, actor("OWNER"), valid, req)).toEqual({ ok: true, id: "lead_1" });
    expect(created).toEqual([expect.objectContaining({ name: "Ana Silva", phone: "+244 923 000 000", email: null, serviceKey: "fotografia", channel: "presencial", privacyVersion: PRIVACY_VERSION })]);
  });
});

describe("eliminar um pedido (D2 a D4)", () => {
  function leads(linked = false) {
    const removed: Array<{ actor: string; kind: string }> = [];
    const store: LeadAdminStore = {
      createManual: async () => ({ id: "x" }),
      find: async (_, id) => (id === "lead_1" ? { id, name: "Ana Silva", linked } : null),
      remove: async (a, _, approval) => { removed.push({ actor: a.userId, kind: approval.kind }); return "ok"; },
    };
    const m = memory();
    const deps: LeadAdminDeps = { store, deletions: m.deps.deletions, limiter: m.deps.limiter, clock: m.deps.clock };
    return { deps, removed, m };
  }
  const reason = { reason: "TEST" };

  it("OWNER elimina já; ADMIN pede e nada se apaga", async () => {
    const l = leads();
    expect(await deleteLead(l.deps, actor("ADMIN"), "lead_1", "Ana Silva", reason, req)).toEqual({ ok: true, requested: true });
    expect(l.removed).toEqual([]);
    expect(codeOf(await deleteLead(l.deps, actor("ADMIN"), "lead_1", "Ana Silva", reason, req))).toBe("already_requested");
    expect(await deleteLead(l.deps, actor("OWNER"), "lead_1", "Ana Silva", reason, req)).toEqual({ ok: true, requested: false });
    expect(l.removed).toEqual([{ actor: "user_owner", kind: "direct" }]);
  });

  it("sem permissão, outro nome, sem motivo, inexistente ou com proposta: nada chega à porta", async () => {
    const l = leads();
    expect(codeOf(await deleteLead(l.deps, actor("PRODUCER"), "lead_1", "Ana Silva", reason, req))).toBe("forbidden");
    expect(codeOf(await deleteLead(l.deps, actor("OWNER"), "lead_1", "Ana", reason, req))).toBe("confirmation_mismatch");
    expect(codeOf(await deleteLead(l.deps, actor("OWNER"), "lead_1", "Ana Silva", {}, req))).toBe("invalid_reason");
    expect(codeOf(await deleteLead(l.deps, actor("OWNER"), "lead_2", "Ana Silva", reason, req))).toBe("not_found");
    const linked = leads(true);
    expect(codeOf(await deleteLead(linked.deps, actor("OWNER"), "lead_1", "Ana Silva", reason, req))).toBe("linked");
    expect(codeOf(await deleteLead(linked.deps, actor("ADMIN"), "lead_1", "Ana Silva", reason, req))).toBe("linked");
    expect([...l.removed, ...linked.removed]).toEqual([]);
    expect(l.m.calls).toEqual([]);
  });
});

describe("política de privacidade, revisão 2 (ADR-033)", () => {
  it("nova versão com os pedidos registados no estúdio e o que fica depois de apagar", () => {
    expect(PRIVACY_VERSION >= "2026-11-25.2").toBe(true); // revisões seguintes: ADR-036 (leads.test.ts)
    expect(PRIVACY_PAGE.version).toBe(PRIVACY_VERSION);
    expect(PRIVACY_PAGE.updated).toBe(PRIVACY_UPDATED);
    const all = JSON.stringify(PRIVACY_PAGE);
    expect(all).toContain("Se nos fizer um pedido em pessoa, por telefone, WhatsApp ou e-mail");
    expect(all).toContain("Fica só o registo de que foi apagado, sem os seus dados.");
  });
});
