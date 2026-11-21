// ADR-027: regras puras dos entregáveis no backoffice (D1, D2, D3 ajustado) e os casos de uso com
// uma porta em memória (autorização e confirmações antes de tocar na base).
import { describe, expect, it } from "vitest";
import type { DeliverableDetail, DeliverableStore } from "@/application/delivery/ports";
import {
  type ClientViewFacts, type DeliverableStatus, DELIVERABLE_STATUSES, balanceLabel, canDetachFile, canWithdraw, clientView, clientViewLabel,
  deleteConfirmed, deleteMode, formatMinor, isClientFacing,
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
    released: false, balances: [], hasIssuedInvoice: true, now: at, ...o,
  });

  it("a mesma decisão do download do cliente", () => {
    expect(clientView(facts())).toEqual({ kind: "available", released: false });
    expect(clientView(facts({ balances: [{ currency: "AOA", balanceMinor: 1n }] }))).toEqual({ kind: "payment_pending" });
    expect(clientView(facts({ hasIssuedInvoice: false }))).toEqual({ kind: "payment_pending" });
    expect(clientView(facts({ hasIssuedInvoice: false, released: true }))).toEqual({ kind: "available", released: true });
    expect(clientView(facts({ isProtected: false, hasIssuedInvoice: false }))).toEqual({ kind: "available", released: false });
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
    expiresAt: null, approvedAt: null, purgedAt: null, downloadLimit: null, downloadCount: 0, releasedAt: null, releaseReason: null, hasAccessLogs: true, files: [],
  };
  const calls: string[] = [];
  const store: DeliverableStore = {
    list: async () => ({ rows: [], hasMore: false }),
    options: async () => ({ clients: [], projects: [] }),
    find: async () => detail,
    finance: async () => ({ balances: [{ currency: "AOA", balanceMinor: 10n }], hasIssuedInvoice: true }),
    withdraw: async () => { calls.push("withdraw"); return "ok"; },
    detachFile: async () => { calls.push("detach"); return "ok"; },
    remove: async () => { calls.push("remove"); return { outcome: "ok", mode: "purge", files: 1 }; },
  };
  let limited = false;
  const deps = { store, clock: { now: () => at }, limiter: { hit: async () => ({ allowed: !limited, retryAfterSeconds: 30 }) } };
  const req = { ip: null, userAgent: null };
  const codeOf = (r: { ok: boolean; code?: string }) => (r.ok ? "ok" : r.code);

  it("cada acção exige a sua permissão e nada chega à porta sem ela", async () => {
    calls.length = 0;
    expect(codeOf(await uc.withdrawDeliverable(deps, actor("PHOTOGRAPHER"), detail.id, true, req))).toBe("forbidden");
    expect(codeOf(await uc.detachDeliverableFile(deps, actor("EDITOR"), detail.id, "file_1234567", req))).toBe("forbidden");
    expect(codeOf(await uc.deleteDeliverable(deps, actor("PRODUCER"), detail.id, "Masters", req))).toBe("forbidden");
    expect(codeOf(await uc.getDeliverablePage(deps, actor("FINANCE_MANAGER"), detail.id))).toBe("forbidden");
    expect(calls).toEqual([]);
  });

  it("confirmações: sem a caixa marcada ou com outro título, nada chega à porta", async () => {
    calls.length = 0;
    expect(codeOf(await uc.withdrawDeliverable(deps, actor("OWNER"), detail.id, false, req))).toBe("confirmation_required");
    expect(codeOf(await uc.deleteDeliverable(deps, actor("OWNER"), detail.id, "Master", req))).toBe("confirmation_mismatch");
    expect(codeOf(await uc.detachDeliverableFile(deps, actor("OWNER"), detail.id, "file_1234567", req))).toBe("published");
    expect(calls).toEqual([]);
    expect(codeOf(await uc.withdrawDeliverable(deps, actor("PRODUCER"), detail.id, true, req))).toBe("ok");
    expect(codeOf(await uc.deleteDeliverable(deps, actor("ADMIN"), detail.id, "Masters", req))).toBe("ok");
    expect(calls).toEqual(["withdraw", "remove"]);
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
    expect(owner.ok && owner.page.finance).toEqual({ balances: [{ currency: "AOA", balanceMinor: 10n }], hasIssuedInvoice: true });
    expect(producer.ok && producer.page.clientView).toEqual({ kind: "payment_pending" });
    expect(owner.ok && owner.page.clientView).toEqual({ kind: "payment_pending" });
  });

  it("filtros do URL: um valor inválido é ignorado", () => {
    expect(uc.parseDeliverableQuery({ estado: "ARCHIVED", cliente: "client_1234567", projecto: "x" })).toEqual({ status: "ARCHIVED", clientId: "client_1234567", projectId: null });
    expect(uc.parseDeliverableQuery({ estado: "QUALQUER" }).status).toBeNull();
  });
});
