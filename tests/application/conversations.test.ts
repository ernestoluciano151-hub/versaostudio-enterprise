// Casos de uso da caixa de atendimento (ADR-048, Etapa 1) com uma camada de dados falsa: permissão, âmbito 🔒 decidido
// com os factos de cada conversa, 404 para o que a pessoa não pode ler, leitura que só quem responde marca, resposta
// validada, e a mudança de estado de um pedido. A composição real com a base e a RLS está em tests/db/conversations.test.ts.
import { describe, expect, it } from "vitest";
import {
  changeServiceRequestStatus, countUnreadConversations, listInbox, listServiceRequests, locateMessage, openConversation, openServiceRequest,
  replyToConversation,
} from "@/application/conversations/inbox";
import type {
  ConversationDeps, ConversationHeader, ConversationMessageRecord, ConversationStore, InboxRecord, ServiceRequestRecord, TeamActor,
} from "@/application/conversations/ports";
import type { ConversationFacts } from "@/domain/conversations/access";
import type { ConversationKey } from "@/domain/conversations/links";
import type { Role } from "@/domain/identity/permissions";

const ctx = { headers: new Headers(), ip: "10.0.0.1", userAgent: "teste" };
const at = (h: number) => new Date(Date.UTC(2026, 11, 10, h));
const actor = (userId: string, role: Role): TeamActor => ({ userId, organizationId: "org1", role, grants: [] });

const owner = actor("o1", "OWNER");
const admin = actor("a1", "ADMIN");
const manager = actor("c1", "FINANCE_MANAGER");
const otherSales = actor("c2", "FINANCE_MANAGER");
const producer = actor("p1", "PRODUCER");
const outsider = actor("p9", "PRODUCER");
const client = { userId: "u1", organizationId: "org1", role: "CLIENT", grants: [] } as const satisfies TeamActor;

/** Empresa A com gestor de conta c1 e a produtora p1 no projecto pA; empresa B sem gestor, projecto pB sem equipa. */
const factsA: ConversationFacts = { accountManagerUserId: "c1", commercialUserIds: ["c1", "c2"], projectTeamUserIds: ["p1"] };
const factsB: ConversationFacts = { accountManagerUserId: null, commercialUserIds: ["c1", "c2"], projectTeamUserIds: [] };

const header = (projectId: "pA" | "pB"): ConversationHeader => ({
  clientId: projectId === "pA" ? "cA" : "cB", clientName: projectId === "pA" ? "Empresa A" : "Empresa B", projectId, projectCode: projectId.toUpperCase(),
  projectName: `Projecto ${projectId}`, accountManagerName: projectId === "pA" ? "Carla" : null, facts: projectId === "pA" ? factsA : factsB,
});

/** A conversa de atendimento da empresa A: sem projecto, logo sem equipa de projecto. */
const serviceHeader: ConversationHeader = {
  clientId: "cA", clientName: "Empresa A", projectId: null, projectCode: null, projectName: null, accountManagerName: "Carla",
  facts: { ...factsA, projectTeamUserIds: [] },
};

const inboxRow = (projectId: "pA" | "pB", unread: number, h: number): InboxRecord => ({ ...header(projectId), lastMessageAt: at(h), lastFromClient: unread > 0, unread });

const request = (id: string, projectId: "pA" | "pB" | null, status: ServiceRequestRecord["status"] = "RECEIVED"): ServiceRequestRecord => ({
  id, clientId: projectId === "pB" ? "cB" : "cA", clientName: projectId === "pB" ? "Empresa B" : "Empresa A", serviceKey: "producao", description: "Um vídeo institucional",
  desiredBy: null, status, projectId, projectCode: projectId?.toUpperCase() ?? null, projectName: projectId ? `Projecto ${projectId}` : null,
  attachmentCount: 0, authorName: "Cliente A", createdAt: at(8), updatedAt: at(8), accountManagerName: projectId === "pB" ? null : "Carla",
  facts: projectId === "pB" ? factsB : { ...factsA, projectTeamUserIds: projectId === "pA" ? ["p1"] : [] },
});

const messages: ConversationMessageRecord[] = [
  { id: "m1", body: "Olá", fromClient: true, authorId: "u1", authorName: "Cliente A", readAt: null, createdAt: at(9), requestId: null },
  { id: "m2", body: "Bom dia", fromClient: false, authorId: "c1", authorName: "Carla", readAt: at(11), createdAt: at(10), requestId: null },
  { id: "m3", body: "Mais uma", fromClient: false, authorId: "p1", authorName: "Paula", readAt: null, createdAt: at(12), requestId: null },
];

const pid = (k: ConversationKey) => (k.kind === "project" ? k.projectId : `c:${k.clientId}`);

function fakeDeps() {
  const calls: { method: string; args: unknown[] }[] = [];
  const log = (method: string, ...args: unknown[]) => calls.push({ method, args });
  const requests = [request("r1", "pA"), request("r2", "pB", "IN_REVIEW"), request("r3", null)];
  const store: ConversationStore = {
    inbox: async (a, limit) => { log("inbox", a.userId, limit); return [inboxRow("pB", 0, 15), inboxRow("pA", 2, 9)]; },
    unreadInbox: async (a) => { log("unreadInbox", a.userId); return [inboxRow("pA", 2, 9)]; },
    conversation: async (a, key) => {
      const projectId = key.kind === "project" ? key.projectId : `c:${key.clientId}`;
      log("conversation", a.userId, projectId);
      if (key.kind === "service") return key.clientId === "cA" ? serviceHeader : null;
      return projectId === "pA" || projectId === "pB" ? header(projectId) : null;
    },
    messages: async (_a, h) => { log("messages", h.projectId); return messages; },
    postReply: async (a, h, body) => { log("postReply", a.userId, h.projectId, body); return { id: "m9" }; },
    markClientMessagesRead: async (a, h) => { log("markClientMessagesRead", a.userId, h.projectId); return 1; },
    messageConversation: async (_a, id) => (id === "m1" ? { clientId: "cA", projectId: "pA" } : id === "mB" ? { clientId: "cB", projectId: "pB" } : null),
    serviceRequests: async (_a, filter) => {
      log("serviceRequests", filter);
      return requests.filter((r) => (filter.status ? r.status === filter.status : true) && (filter.conversation === undefined ? true : filter.conversation.kind === "project"
        ? r.projectId === filter.conversation.projectId : r.projectId === null && r.clientId === filter.conversation.clientId));
    },
    serviceRequest: async (_a, id) => requests.find((r) => r.id === id) ?? null,
    changeRequestStatus: async (a, id, status) => {
      log("changeRequestStatus", a.userId, id, status);
      return requests.find((r) => r.id === id)?.status === status ? "unchanged" : "ok";
    },
  };
  const deps: ConversationDeps = { store };
  return { deps, calls, methods: () => calls.map((c) => c.method) };
}

describe("caixa de atendimento", () => {
  it("o titular vê todas, as por ler primeiro; o administrador também, mas só leitura", async () => {
    const { deps } = fakeDeps();
    const o = await listInbox(deps, owner);
    expect(o.ok && o.items.map((i) => [pid(i.key), i.canReply])).toEqual([["pA", true], ["pB", true]]);
    const a = await listInbox(deps, admin);
    expect(a.ok && a.items.map((i) => [pid(i.key), i.canReply])).toEqual([["pA", false], ["pB", false]]);
  });

  it("cada um vê só as suas: o gestor de A vê A e as de B (sem gestor); o outro comercial só B; a produtora só o seu projecto", async () => {
    const { deps } = fakeDeps();
    const ids = async (a: TeamActor) => { const r = await listInbox(deps, a); return r.ok ? r.items.map((i) => pid(i.key)) : r.code; };
    expect(await ids(manager)).toEqual(["pA", "pB"]);
    expect(await ids(otherSales)).toEqual(["pB"]);
    expect(await ids(producer)).toEqual(["pA"]);
    expect(await ids(outsider)).toEqual([]);
  });

  it("o cliente não abre a caixa da equipa e não toca na base", async () => {
    const { deps, calls } = fakeDeps();
    expect(await listInbox(deps, client)).toMatchObject({ ok: false, code: "forbidden" });
    expect(await countUnreadConversations(deps, client)).toBe(0);
    expect(calls).toEqual([]);
  });

  it("o número do menu conta só as conversas por ler em que a pessoa responde", async () => {
    const { deps } = fakeDeps();
    expect(await countUnreadConversations(deps, owner)).toBe(1);
    expect(await countUnreadConversations(deps, manager)).toBe(1);
    expect(await countUnreadConversations(deps, producer)).toBe(1);
    expect(await countUnreadConversations(deps, admin)).toBe(0);
    expect(await countUnreadConversations(deps, otherSales)).toBe(0);
  });
});

describe("abrir uma conversa", () => {
  it("quem responde marca como lidas as mensagens do cliente; o «Visto» só na última mensagem da equipa já lida", async () => {
    const { deps, methods } = fakeDeps();
    const r = await openConversation(deps, manager, "p:pA", ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.view.access).toEqual({ read: true, reply: true, review: true });
    expect(r.view.markedRead).toBe(1);
    expect(r.view.messages.map((m) => [m.id, m.mine, m.seenAt])).toEqual([["m1", false, null], ["m2", true, at(11)], ["m3", false, null]]);
    expect(r.view.requests.map((q) => [q.id, q.canReview, q.serviceName])).toEqual([["r1", true, "Produção Audiovisual"]]);
    expect(methods()).toContain("markClientMessagesRead");
  });

  it("a conversa de atendimento: o gestor de conta responde e vê os pedidos sem projecto; a equipa de um projecto não a lê", async () => {
    const { deps } = fakeDeps();
    const r = await openConversation(deps, manager, "c:cA", ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.view.key).toEqual({ kind: "service", clientId: "cA" });
    expect([r.view.projectCode, r.view.projectName]).toEqual([null, null]);
    expect(r.view.access.reply).toBe(true);
    expect(r.view.requests.map((q) => q.id)).toEqual(["r3"]);
    expect(await openConversation(deps, producer, "c:cA", ctx)).toMatchObject({ ok: false, code: "not_found" });
    expect(await openConversation(deps, otherSales, "c:cA", ctx)).toMatchObject({ ok: false, code: "not_found" });
    expect(await openConversation(deps, owner, "c:cZ", ctx)).toMatchObject({ ok: false, code: "not_found" });
    expect(await replyToConversation(deps, manager, { kind: "service", clientId: "cA" }, "Olá", ctx)).toEqual({ ok: true, id: "m9" });
  });

  it("o administrador lê sem marcar nada como lido", async () => {
    const { deps, methods } = fakeDeps();
    const r = await openConversation(deps, admin, "p:pA", ctx);
    expect(r.ok && r.view.access).toEqual({ read: true, reply: false, review: true });
    expect(r.ok && r.view.markedRead).toBe(0);
    expect(methods()).not.toContain("markClientMessagesRead");
  });

  it("404 (e nenhum texto lido) para uma conversa que não pode ler, que não existe ou com um id inválido", async () => {
    for (const [who, id] of [[outsider, "p:pA"], [otherSales, "p:pA"], [owner, "p:pX"], [owner, "pA"], [owner, "p:../pA"], [owner, 42]] as const) {
      const { deps, methods } = fakeDeps();
      expect(await openConversation(deps, who, id, ctx)).toMatchObject({ ok: false, code: "not_found" });
      expect(methods()).not.toContain("messages");
    }
  });
});

describe("responder", () => {
  it("o gestor de conta e a equipa do projecto respondem; o texto é normalizado", async () => {
    const { deps, calls } = fakeDeps();
    expect(await replyToConversation(deps, manager, "p:pA", "  Já vimos.\r\n\r\n\r\nObrigado  ", ctx)).toEqual({ ok: true, id: "m9" });
    expect(await replyToConversation(deps, producer, "p:pA", "Fica pronto amanhã.", ctx)).toEqual({ ok: true, id: "m9" });
    expect(calls.filter((c) => c.method === "postReply").map((c) => c.args)).toEqual([["c1", "pA", "Já vimos.\n\nObrigado"], ["p1", "pA", "Fica pronto amanhã."]]);
  });

  it("o administrador fora das suas conversas não responde; quem não lê recebe 404", async () => {
    const { deps, methods } = fakeDeps();
    expect(await replyToConversation(deps, admin, "p:pA", "Olá", ctx)).toMatchObject({ ok: false, code: "forbidden" });
    expect(await replyToConversation(deps, outsider, "p:pA", "Olá", ctx)).toMatchObject({ ok: false, code: "not_found" });
    expect(await replyToConversation(deps, client, "p:pA", "Olá", ctx)).toMatchObject({ ok: false, code: "forbidden" });
    expect(methods()).not.toContain("postReply");
  });

  it("mensagem vazia ou com mais de 2000 caracteres: recusada antes da base", async () => {
    const { deps, methods } = fakeDeps();
    expect(await replyToConversation(deps, owner, "p:pA", "   ", ctx)).toMatchObject({ ok: false, code: "invalid_input", message: "Escreva a mensagem." });
    expect(await replyToConversation(deps, owner, "p:pA", "x".repeat(2001), ctx)).toMatchObject({ ok: false, code: "invalid_input" });
    expect(await replyToConversation(deps, owner, "p:pA", null, ctx)).toMatchObject({ ok: false, code: "invalid_input" });
    expect(methods()).not.toContain("postReply");
  });
});

describe("pedidos de serviço", () => {
  it("cada um vê os pedidos das conversas que lê; os sem projecto, o gestor de conta e o titular", async () => {
    const { deps } = fakeDeps();
    const ids = async (a: TeamActor) => { const r = await listServiceRequests(deps, a, null); return r.ok ? r.items.map((i) => i.id) : r.code; };
    expect(await ids(owner)).toEqual(["r1", "r2", "r3"]);
    expect(await ids(manager)).toEqual(["r1", "r2", "r3"]);
    expect(await ids(otherSales)).toEqual(["r2"]);
    expect(await ids(producer)).toEqual(["r1"]);
    expect(await ids(outsider)).toEqual([]);
    expect(await ids(client)).toBe("forbidden");
  });

  it("o filtro por estado chega à camada de dados", async () => {
    const { deps, calls } = fakeDeps();
    const r = await listServiceRequests(deps, owner, "IN_REVIEW");
    expect(r.ok && r.items.map((i) => i.id)).toEqual(["r2"]);
    expect(calls.find((c) => c.method === "serviceRequests")?.args).toEqual([{ status: "IN_REVIEW" }]);
  });

  it("um pedido: a conversa do projecto só para quem a lê; 404 para quem não vê o pedido", async () => {
    const { deps } = fakeDeps();
    expect(await openServiceRequest(deps, owner, "r1")).toMatchObject({ ok: true, item: { conversation: { kind: "project", projectId: "pA" }, canReview: true, nextStatuses: ["IN_REVIEW", "ACCEPTED", "DECLINED"] } });
    expect(await openServiceRequest(deps, owner, "r3")).toMatchObject({ ok: true, item: { conversation: { kind: "service", clientId: "cA" }, projectId: null } });
    expect(await openServiceRequest(deps, producer, "r1")).toMatchObject({ ok: true, item: { canReview: false, nextStatuses: [] } });
    expect(await openServiceRequest(deps, outsider, "r1")).toMatchObject({ ok: false, code: "not_found" });
    expect(await openServiceRequest(deps, owner, "nao-existe")).toMatchObject({ ok: false, code: "not_found" });
  });

  it("mudar o estado: titular, administrador e gestor de conta; o outro comercial e a produção não", async () => {
    const { deps, calls } = fakeDeps();
    expect(await changeServiceRequestStatus(deps, owner, "r1", "IN_REVIEW", ctx)).toEqual({ ok: true, changed: true });
    expect(await changeServiceRequestStatus(deps, admin, "r1", "ACCEPTED", ctx)).toEqual({ ok: true, changed: true });
    expect(await changeServiceRequestStatus(deps, manager, "r1", "DECLINED", ctx)).toEqual({ ok: true, changed: true });
    expect(await changeServiceRequestStatus(deps, otherSales, "r2", "ACCEPTED", ctx)).toEqual({ ok: true, changed: true });
    expect(await changeServiceRequestStatus(deps, otherSales, "r1", "ACCEPTED", ctx)).toMatchObject({ ok: false, code: "not_found" });
    expect(await changeServiceRequestStatus(deps, producer, "r1", "ACCEPTED", ctx)).toMatchObject({ ok: false, code: "forbidden" });
    expect(calls.filter((c) => c.method === "changeRequestStatus").map((c) => c.args)).toEqual([
      ["o1", "r1", "IN_REVIEW"], ["a1", "r1", "ACCEPTED"], ["c1", "r1", "DECLINED"], ["c2", "r2", "ACCEPTED"],
    ]);
  });

  it("um estado desconhecido é recusado; o mesmo estado não muda nada", async () => {
    const { deps } = fakeDeps();
    expect(await changeServiceRequestStatus(deps, owner, "r1", "CANCELLED", ctx)).toMatchObject({ ok: false, code: "invalid_input" });
    expect(await changeServiceRequestStatus(deps, owner, "r1", "RECEIVED", ctx)).toEqual({ ok: true, changed: false });
  });
});

describe("o link do aviso de uma mensagem", () => {
  it("leva à conversa, só para quem a pode ler", async () => {
    const { deps } = fakeDeps();
    expect(await locateMessage(deps, manager, "m1")).toEqual({ kind: "project", projectId: "pA" });
    expect(await locateMessage(deps, outsider, "m1")).toBeNull();
    expect(await locateMessage(deps, otherSales, "mB")).toEqual({ kind: "project", projectId: "pB" });
    expect(await locateMessage(deps, owner, "nao-existe")).toBeNull();
    expect(await locateMessage(deps, client, "m1")).toBeNull();
  });
});
