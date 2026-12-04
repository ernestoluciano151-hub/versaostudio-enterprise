// ADR-027: regras puras dos entregáveis no backoffice (D1, D2, D3 ajustado) e os casos de uso com
// uma porta em memória (autorização e confirmações antes de tocar na base).
import { describe, expect, it } from "vitest";
import type { DeliverableDetail, DeliverableStore } from "@/application/delivery/ports";
import {
  type ClientViewFacts, type DeliverableStatus, DELIVERABLE_STATUSES, balanceLabel, canDetachFile, canRelease, canRevokeRelease, canWithdraw,
  clientView, clientViewLabel, deleteConfirmed, deleteMode, formatMinor, isClientFacing, luandaDay, parseRetentionDate, retentionState,
} from "@/domain/delivery/deliverable-admin";
import type { Actor } from "@/domain/identity/authorization";

const at = new Date("2026-11-21T10:00:00Z");
const state = (status: DeliverableStatus, published = status !== "DRAFT") => ({ status, publishedAt: published ? at : null });
const CLIENT_SIDE: DeliverableStatus[] = ["PUBLISHED", "CLIENT_REVIEW", "REVISION_REQUESTED", "APPROVED"];

describe("D1: retirar do cliente", () => {
  it("só com o cliente: os quatro estados de entrega com data de publicação", () => {
    for (const s of DELIVERABLE_STATUSES) expect(canWithdraw(state(s))).toBe(CLIENT_SIDE.includes(s));
    // Um estado de entrega sem data não está com o cliente (a mesma regra do download).
    expect(isClientFacing(state("PUBLISHED", false))).toBe(false);
    expect(canWithdraw(state("PUBLISHED", false))).toBe(false);
  });

  it("tirar um ficheiro só fora do cliente e não eliminado", () => {
    for (const s of DELIVERABLE_STATUSES) expect(canDetachFile(state(s))).toBe(!CLIENT_SIDE.includes(s) && s !== "PURGED");
  });
});

describe("D2: eliminar", () => {
  it("apaga só o que nunca foi publicado e não tem registos; o resto passa a PURGED", () => {
    expect(deleteMode(state("DRAFT"), false)).toBe("hard");
    expect(deleteMode(state("DRAFT"), true)).toBe("purge");
    expect(deleteMode(state("ARCHIVED", true), false)).toBe("purge");
    expect(deleteMode(state("ARCHIVED", false), false)).toBe("hard");
    for (const s of CLIENT_SIDE) expect(deleteMode(state(s), false)).toBe("purge");
    expect(deleteMode(state("PURGED"), false)).toBeNull();
  });

  it("o título escrito tem de ser igual (sem contar espaços nas pontas); vazio nunca confirma", () => {
    expect(deleteConfirmed("Masters", "Masters")).toBe(true);
    expect(deleteConfirmed("Masters", "  Masters ")).toBe(true);
    expect(deleteConfirmed("Masters", "masters")).toBe(false);
    expect(deleteConfirmed("Masters", "Master")).toBe(false);
    expect(deleteConfirmed("  ", "")).toBe(false);
  });
});

describe("D3: o que o cliente vê", () => {
  const facts = (o: Partial<ClientViewFacts> = {}): ClientViewFacts => ({
    status: "PUBLISHED", publishedAt: at, accessType: "CLIENT_ONLY", isProtected: true, expiresAt: null, downloadLimit: null, downloadCount: 0,
    released: false, balances: [], hasRegisteredCharge: true, now: at, ...o,
  });

  it("a mesma decisão do download do cliente", () => {
    expect(clientView(facts())).toEqual({ kind: "available", released: false });
    expect(clientView(facts({ balances: [{ currency: "AOA", balanceMinor: 1n }] }))).toEqual({ kind: "payment_pending" });
    expect(clientView(facts({ hasRegisteredCharge: false }))).toEqual({ kind: "payment_pending" });
    expect(clientView(facts({ hasRegisteredCharge: false, released: true }))).toEqual({ kind: "available", released: true });
    expect(clientView(facts({ isProtected: false, hasRegisteredCharge: false }))).toEqual({ kind: "available", released: false });
    expect(clientView(facts({ status: "ARCHIVED" }))).toEqual({ kind: "hidden" });
    expect(clientView(facts({ status: "PURGED" }))).toEqual({ kind: "hidden" });
    expect(clientView(facts({ accessType: "PUBLIC_LINK" }))).toEqual({ kind: "hidden" });
    expect(clientView(facts({ expiresAt: at }))).toEqual({ kind: "expired" });
    expect(clientView(facts({ downloadLimit: 2, downloadCount: 2 }))).toEqual({ kind: "limit_reached" });
  });

  it("o texto para toda a equipa não tem valores", () => {
    expect(clientViewLabel({ kind: "payment_pending" })).toBe("Bloqueado: pagamento pendente");
    for (const k of ["hidden", "expired", "limit_reached", "payment_pending"] as const) expect(clientViewLabel({ kind: k })).not.toMatch(/\d/);
  });

  it("montantes em BigInt, à maneira de Angola", () => {
    expect(formatMinor(123456789n, "AOA")).toBe("1 234 567,89 AOA");
    expect(formatMinor(5n, "USD")).toBe("0,05 USD");
    expect(formatMinor(-100n, "EUR")).toBe("−1,00 EUR");
    expect(formatMinor(1500n, "JPY")).toBe("1 500 JPY");
    // Acima de 2^53: sem perder precisão.
    expect(formatMinor(9007199254740993n, "AOA")).toBe("90 071 992 547 409,93 AOA");
    expect(balanceLabel({ currency: "AOA", balanceMinor: 15_000_00n })).toBe("Em dívida: 15 000,00 AOA");
    expect(balanceLabel({ currency: "AOA", balanceMinor: -50n })).toBe("Crédito do cliente: 0,50 AOA");
    expect(balanceLabel({ currency: "AOA", balanceMinor: 0n })).toBe("Liquidado (AOA)");
  });
});

// ── Casos de uso, com a porta em memória ────────────────────────────────────────────────────────

describe("casos de uso: autorização e confirmações antes da base", async () => {
  const uc = await import("@/application/delivery/deliverables");
  const actor = (role: Actor["role"]): Actor => ({ userId: "user_1234567", organizationId: "org_1234567", role, grants: [] });
  const detail: DeliverableDetail = {
    id: "deliv_1234567", title: "Masters", status: "PUBLISHED", isProtected: true, projectId: "proj_1234567", projectCode: "P-1", projectName: "Projecto",
    clientId: "client_1234567", clientName: "Cliente", publishedAt: at, createdAt: at, fileCount: 1, description: null, accessType: "CLIENT_ONLY",
    expiresAt: null, approvedAt: null, purgedAt: null, downloadLimit: null, downloadCount: 0, releasedAt: null, releaseReason: null, hasAccessLogs: true, files: [], purgeAt: null,
  };
  const calls: string[] = [];
  const store: DeliverableStore = {
    list: async () => ({ rows: [], hasMore: false }),
    options: async () => ({ clients: [], projects: [] }),
    find: async () => detail,
    finance: async () => ({ balances: [{ currency: "AOA", balanceMinor: 10n }], hasRegisteredCharge: true }),
    withdraw: async () => { calls.push("withdraw"); return "ok"; },
    detachFile: async () => { calls.push("detach"); return "ok"; },
    remove: async () => { calls.push("remove"); return { outcome: "ok", mode: "purge", files: 1 }; },
    setRetention: async () => { calls.push("retention"); return "ok"; },
  };
  let limited = false;
  const releases = {
    find: async () => ({ deliverableId: detail.id, projectId: detail.projectId, isProtected: true, released: false }),
    setRelease: async () => { calls.push("release"); return true; },
  };
  // ADR-033: quem não é OWNER só cria um pedido de eliminação (aqui, em memória).
  const deletions = {
    create: async () => { calls.push("request"); return { id: "delreq_1234567" }; },
    get: async () => null, decide: async () => "ok" as const, list: async () => ({ pending: [], recent: [] }),
    pendingFor: async () => new Map(), countPending: async () => 0,
  };
  const deps = { store, releases, deletions, clock: { now: () => at }, limiter: { hit: async () => ({ allowed: !limited, retryAfterSeconds: 30 }) } };
  const REASON = { reason: "TEST" } as const;
  const req = { ip: null, userAgent: null };
  const codeOf = (r: { ok: boolean; code?: string }) => (r.ok ? "ok" : r.code);

  it("cada acção exige a sua permissão e nada chega à porta sem ela", async () => {
    calls.length = 0;
    expect(codeOf(await uc.withdrawDeliverable(deps, actor("CONTENT_MANAGER"), detail.id, true, req))).toBe("forbidden");
    expect(codeOf(await uc.detachDeliverableFile(deps, actor("CONTENT_MANAGER"), detail.id, "file_1234567", req))).toBe("forbidden");
    expect(codeOf(await uc.deleteDeliverable(deps, actor("PRODUCER"), detail.id, "Masters", REASON, req))).toBe("forbidden");
    expect(codeOf(await uc.getDeliverablePage(deps, actor("FINANCE_MANAGER"), detail.id))).toBe("forbidden");
    expect(calls).toEqual([]);
  });

  it("confirmações: sem a caixa marcada ou com outro título, nada chega à porta", async () => {
    calls.length = 0;
    expect(codeOf(await uc.withdrawDeliverable(deps, actor("OWNER"), detail.id, false, req))).toBe("confirmation_required");
    expect(codeOf(await uc.deleteDeliverable(deps, actor("OWNER"), detail.id, "Master", REASON, req))).toBe("confirmation_mismatch");
    expect(codeOf(await uc.detachDeliverableFile(deps, actor("OWNER"), detail.id, "file_1234567", req))).toBe("published");
    expect(calls).toEqual([]);
    expect(codeOf(await uc.withdrawDeliverable(deps, actor("PRODUCER"), detail.id, true, req))).toBe("ok");
    expect(codeOf(await uc.deleteDeliverable(deps, actor("OWNER"), detail.id, "Masters", {}, req))).toBe("invalid_reason");
    expect(calls).toEqual(["withdraw"]);
    // ADR-033: o ADMIN pede (nada chega a remove); o OWNER elimina já.
    expect(await uc.deleteDeliverable(deps, actor("ADMIN"), detail.id, "Masters", REASON, req)).toEqual({ ok: true, requested: true, requestId: "delreq_1234567" });
    expect(codeOf(await uc.deleteDeliverable(deps, actor("OWNER"), detail.id, "Masters", REASON, req))).toBe("ok");
    expect(calls).toEqual(["withdraw", "request", "remove"]);
  });

  it("limite por utilizador nas alterações", async () => {
    limited = true;
    expect(codeOf(await uc.withdrawDeliverable(deps, actor("OWNER"), detail.id, true, req))).toBe("rate_limited");
    limited = false;
  });

  it("D3: o saldo só sai para ledger:read; a etiqueta é a mesma para todos", async () => {
    const producer = await uc.getDeliverablePage(deps, actor("PRODUCER"), detail.id);
    const owner = await uc.getDeliverablePage(deps, actor("OWNER"), detail.id);
    expect(producer.ok && producer.page.finance).toBeNull();
    expect(owner.ok && owner.page.finance).toEqual({ balances: [{ currency: "AOA", balanceMinor: 10n }], hasRegisteredCharge: true });
    expect(producer.ok && producer.page.clientView).toEqual({ kind: "payment_pending" });
    expect(owner.ok && owner.page.clientView).toEqual({ kind: "payment_pending" });
  });

  it("filtros do URL: um valor inválido é ignorado", () => {
    expect(uc.parseDeliverableQuery({ estado: "ARCHIVED", cliente: "client_1234567", projecto: "x" })).toEqual({ status: "ARCHIVED", clientId: "client_1234567", projectId: null, retention: null });
    expect(uc.parseDeliverableQuery({ estado: "QUALQUER" }).status).toBeNull();
    expect(uc.parseDeliverableQuery({ retencao: "vencida" }).retention).toBe("due");
    expect(uc.parseDeliverableQuery({ retencao: "outra" }).retention).toBeNull();
    // Um eliminado nunca tem a retenção «vencida».
    expect(uc.parseDeliverableQuery({ retencao: "vencida", estado: "PURGED" }).retention).toBeNull();
  });

  it("ADR-028 retenção: só deliverable:delete; uma data inválida não chega à porta", async () => {
    calls.length = 0;
    expect(codeOf(await uc.setDeliverableRetention(deps, actor("PRODUCER"), detail.id, "2027-01-10", req))).toBe("forbidden");
    expect(codeOf(await uc.setDeliverableRetention(deps, actor("OWNER"), detail.id, "2026-11-21", req))).toBe("invalid_retention");
    expect(codeOf(await uc.setDeliverableRetention(deps, actor("OWNER"), detail.id, "31/12/2026", req))).toBe("invalid_retention");
    expect(calls).toEqual([]);
    const r = await uc.setDeliverableRetention(deps, actor("ADMIN"), detail.id, "2027-01-10", req);
    expect(r).toEqual({ ok: true, purgeAt: new Date("2027-01-09T23:00:00Z") });
    expect(await uc.setDeliverableRetention(deps, actor("ADMIN"), detail.id, "", req)).toEqual({ ok: true, purgeAt: null });
    expect(calls).toEqual(["retention", "retention"]);
  });

  it("ADR-028 libertação: só deliverable:release (OWNER, FINANCE_MANAGER); justificação e confirmação antes da porta", async () => {
    calls.length = 0;
    const reason = "Projecto sem custo acordado com o cliente";
    for (const role of ["ADMIN", "PRODUCER"] as const) {
      expect(codeOf(await uc.releaseFromDeliverablePage(deps, actor(role), detail.id, reason, req))).toBe("forbidden");
      expect(codeOf(await uc.revokeFromDeliverablePage(deps, actor(role), detail.id, true, req))).toBe("forbidden");
    }
    expect(codeOf(await uc.releaseFromDeliverablePage(deps, actor("OWNER"), detail.id, "  curta  ", req))).toBe("invalid_reason");
    expect(codeOf(await uc.revokeFromDeliverablePage(deps, actor("OWNER"), detail.id, false, req))).toBe("confirmation_required");
    expect(codeOf(await uc.revokeFromDeliverablePage(deps, actor("OWNER"), detail.id, true, req))).toBe("not_released");
    expect(calls).toEqual([]);
    expect(codeOf(await uc.releaseFromDeliverablePage(deps, actor("OWNER"), detail.id, reason, req))).toBe("ok");
    expect(calls).toEqual(["release"]);
    limited = true;
    expect(codeOf(await uc.releaseFromDeliverablePage(deps, actor("OWNER"), detail.id, reason, req))).toBe("rate_limited");
    limited = false;
  });
});

describe("ADR-028: libertação e retenção (regras puras)", () => {
  const d = (status: DeliverableStatus, o: { isProtected?: boolean; releasedAt?: Date | null } = {}) => ({
    status, publishedAt: at, isProtected: o.isProtected ?? true, releasedAt: o.releasedAt ?? null,
  });

  it("libertar só um protegido, não eliminado e por libertar; revogar só uma libertação em vigor", () => {
    for (const s of DELIVERABLE_STATUSES) {
      expect(canRelease(d(s))).toBe(s !== "PURGED");
      expect(canRelease(d(s, { releasedAt: at }))).toBe(false);
      expect(canRelease(d(s, { isProtected: false }))).toBe(false);
      expect(canRevokeRelease(d(s, { releasedAt: at }))).toBe(s !== "PURGED");
      expect(canRevokeRelease(d(s))).toBe(false);
    }
  });

  it("o dia de Luanda é UTC+1", () => {
    expect(luandaDay(new Date("2026-11-21T22:59:59Z"))).toBe("2026-11-21");
    expect(luandaDay(new Date("2026-11-21T23:00:00Z"))).toBe("2026-11-22");
  });

  it("a data de retenção: dia que existe, depois de hoje (Luanda), até 10 anos; meia-noite de Luanda", () => {
    const late = new Date("2026-11-21T23:30:00Z"); // já é dia 22 em Luanda
    expect(parseRetentionDate("", late)).toEqual({ ok: true, purgeAt: null });
    expect(parseRetentionDate("  ", late)).toEqual({ ok: true, purgeAt: null });
    expect(parseRetentionDate("2026-11-22", late)).toEqual({ ok: false, reason: "not_future" });
    expect(parseRetentionDate("2026-11-21", late)).toEqual({ ok: false, reason: "not_future" });
    expect(parseRetentionDate("2026-11-23", late)).toEqual({ ok: true, purgeAt: new Date("2026-11-22T23:00:00Z") });
    expect(parseRetentionDate("2027-02-30", late)).toEqual({ ok: false, reason: "invalid" });
    expect(parseRetentionDate("2027-13-01", late)).toEqual({ ok: false, reason: "invalid" });
    expect(parseRetentionDate("22/11/2027", late)).toEqual({ ok: false, reason: "invalid" });
    expect(parseRetentionDate("2027-1-01", late)).toEqual({ ok: false, reason: "invalid" });
    expect(parseRetentionDate("2036-11-21", at)).toEqual({ ok: true, purgeAt: new Date("2036-11-20T23:00:00Z") });
    expect(parseRetentionDate("2036-11-22", at)).toEqual({ ok: false, reason: "too_far" });
  });

  it("vencida quando a data passou; um eliminado ou sem data nunca está vencido", () => {
    expect(retentionState({ status: "ARCHIVED", purgeAt: null }, at)).toBe("none");
    expect(retentionState({ status: "ARCHIVED", purgeAt: new Date(at.getTime() + 1) }, at)).toBe("scheduled");
    expect(retentionState({ status: "ARCHIVED", purgeAt: at }, at)).toBe("due");
    expect(retentionState({ status: "PURGED", purgeAt: new Date(0) }, at)).toBe("none");
  });
});
