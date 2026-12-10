// Conversa entre o cliente e a equipa (ADR-048 §3.2, §3.3 e §4): quem lê, quem responde e quem muda o estado de um
// pedido, o «Visto», a ordem da caixa, os estados e o link dos avisos. Regras puras.
import { describe, expect, it } from "vitest";
import { type ConversationFacts, assignedUsers, canOpenInbox, conversationAccess, salesUsers } from "@/domain/conversations/access";
import { noticeHref } from "@/domain/conversations/links";
import { isRequestStatus, lastSeenMessage, nextStatuses, seenLabel, sortInbox } from "@/domain/conversations/messages";
import type { Actor } from "@/domain/identity/authorization";
import { ROLES, type Permission, type Role } from "@/domain/identity/permissions";

const who = (userId: string, role: Role, grants: readonly Permission[] = []): Pick<Actor, "userId" | "role" | "grants"> => ({ userId, role, grants });

/** Empresa com gestor de conta (o «comercial» c1) e um projecto com a produtora p1. */
const managed: ConversationFacts = { accountManagerUserId: "c1", commercialUserIds: ["c1", "c2"], projectTeamUserIds: ["p1"] };
/** Empresa sem gestor de conta: todo o Financeiro e comercial conta como gestor. */
const unmanaged: ConversationFacts = { accountManagerUserId: null, commercialUserIds: ["c1", "c2"], projectTeamUserIds: ["p1"] };

describe("quem lê e quem responde (ADR-048 §3.2)", () => {
  it("o titular lê, responde e muda o estado em qualquer conversa, mesmo sem estar atribuído", () => {
    expect(conversationAccess(who("o1", "OWNER"), managed)).toEqual({ read: true, reply: true, review: true });
    expect(conversationAccess(who("o1", "OWNER"), { accountManagerUserId: null, commercialUserIds: [], projectTeamUserIds: [] })).toEqual({ read: true, reply: true, review: true });
  });

  it("o administrador lê todas e muda estados, mas só responde onde é gestor de conta ou da equipa do projecto", () => {
    expect(conversationAccess(who("a1", "ADMIN"), managed)).toEqual({ read: true, reply: false, review: true });
    expect(conversationAccess(who("a1", "ADMIN"), { ...managed, accountManagerUserId: "a1" })).toEqual({ read: true, reply: true, review: true });
    expect(conversationAccess(who("a1", "ADMIN"), { ...managed, projectTeamUserIds: ["a1"] })).toEqual({ read: true, reply: true, review: true });
    // Sem gestor, o administrador não passa a ser «comercial»: isso é só do Financeiro e comercial.
    expect(conversationAccess(who("a1", "ADMIN"), unmanaged).reply).toBe(false);
  });

  it("o gestor de conta lê, responde e muda estados; o outro comercial não vê a conversa", () => {
    expect(conversationAccess(who("c1", "FINANCE_MANAGER"), managed)).toEqual({ read: true, reply: true, review: true });
    expect(conversationAccess(who("c2", "FINANCE_MANAGER"), managed)).toEqual({ read: false, reply: false, review: false });
  });

  it("sem gestor de conta, todo o Financeiro e comercial lê, responde e muda estados", () => {
    expect(conversationAccess(who("c2", "FINANCE_MANAGER"), unmanaged)).toEqual({ read: true, reply: true, review: true });
    expect(salesUsers(unmanaged)).toEqual(["c1", "c2"]);
    expect(salesUsers(managed)).toEqual(["c1"]);
  });

  it("a equipa do projecto lê e responde, mas não muda estados (PRD e CNT não têm service_request:review)", () => {
    expect(conversationAccess(who("p1", "PRODUCER"), managed)).toEqual({ read: true, reply: true, review: false });
    expect(conversationAccess(who("p1", "CONTENT_MANAGER"), managed)).toEqual({ read: true, reply: true, review: false });
    expect(conversationAccess(who("p9", "PRODUCER"), managed)).toEqual({ read: false, reply: false, review: false });
  });

  it("um gestor de conta que é produtor responde, mas não muda estados", () => {
    expect(conversationAccess(who("p5", "PRODUCER"), { ...managed, accountManagerUserId: "p5" })).toEqual({ read: true, reply: true, review: false });
  });

  it("na conversa de atendimento (sem projecto) a equipa de um projecto não entra", () => {
    const service: ConversationFacts = { ...managed, projectTeamUserIds: [] };
    expect(conversationAccess(who("p1", "PRODUCER"), service).read).toBe(false);
    expect([...assignedUsers(service)]).toEqual(["c1"]);
  });

  it("quem saiu da equipa (já não vem nos factos, que só têm membros activos) deixa de ver", () => {
    expect(conversationAccess(who("p1", "PRODUCER"), { ...managed, projectTeamUserIds: [] }).read).toBe(false);
  });

  it("o cliente não tem nenhuma das três permissões da equipa", () => {
    expect(conversationAccess(who("u1", "CLIENT"), { ...managed, accountManagerUserId: "u1", projectTeamUserIds: ["u1"] })).toEqual({ read: false, reply: false, review: false });
    expect(canOpenInbox({ role: "CLIENT", grants: [] })).toBe(false);
  });

  it("toda a equipa abre a caixa (as conversas que vê decidem-se uma a uma)", () => {
    expect(ROLES.filter((role) => canOpenInbox({ role, grants: [] }))).toEqual(["OWNER", "ADMIN", "FINANCE_MANAGER", "PRODUCER", "CONTENT_MANAGER"]);
  });

  it("uma concessão pontual dá âmbito total; conversation:reply sozinha não abre conversas", () => {
    expect(conversationAccess(who("a1", "ADMIN", ["conversation:reply"]), managed)).toEqual({ read: true, reply: true, review: true });
    expect(conversationAccess(who("p9", "PRODUCER", ["conversation:read"]), managed)).toEqual({ read: true, reply: false, review: false });
    expect(conversationAccess(who("p9", "PRODUCER", ["service_request:review"]), managed).review).toBe(true);
  });
});

describe("«Visto» (ADR-048 §3.3)", () => {
  const at = (iso: string) => new Date(iso);
  it("só a última mensagem deste lado já lida pelo outro", () => {
    const seen = lastSeenMessage([
      { id: "m1", ownSide: true, readAt: at("2026-12-10T08:00:00Z") },
      { id: "m2", ownSide: false, readAt: null },
      { id: "m3", ownSide: true, readAt: at("2026-12-10T09:30:00Z") },
      { id: "m4", ownSide: true, readAt: null },
      { id: "m5", ownSide: false, readAt: at("2026-12-10T10:00:00Z") },
    ]);
    expect(seen).toEqual({ id: "m3", readAt: at("2026-12-10T09:30:00Z") });
    expect(lastSeenMessage([{ id: "m1", ownSide: true, readAt: null }, { id: "m2", ownSide: false, readAt: at("2026-12-10T10:00:00Z") }])).toBeNull();
    expect(lastSeenMessage([])).toBeNull();
  });

  it("a hora de Luanda; o dia só quando não é hoje", () => {
    const now = at("2026-12-10T20:00:00Z");
    expect(seenLabel(at("2026-12-10T13:32:00Z"), now)).toBe("Visto às 14:32");
    expect(seenLabel(at("2026-12-09T13:32:00Z"), now)).toBe("Visto a 09/12/26 às 14:32");
    // 23h30 UTC do dia 9 já é dia 10 em Luanda (UTC+1).
    expect(seenLabel(at("2026-12-09T23:30:00Z"), now)).toBe("Visto às 00:30");
  });
});

describe("caixa e pedidos", () => {
  it("as conversas por ler primeiro, depois a mais recente", () => {
    const rows = [
      { id: "a", unread: 0, lastMessageAt: new Date("2026-12-10T12:00:00Z") },
      { id: "b", unread: 2, lastMessageAt: new Date("2026-12-09T12:00:00Z") },
      { id: "c", unread: 0, lastMessageAt: new Date("2026-12-10T15:00:00Z") },
      { id: "d", unread: 1, lastMessageAt: new Date("2026-12-10T08:00:00Z") },
    ];
    expect(sortInbox(rows).map((r) => r.id)).toEqual(["d", "b", "c", "a"]);
    expect(rows.map((r) => r.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("os quatro estados, e só eles; passa-se para qualquer outro", () => {
    expect(["RECEIVED", "IN_REVIEW", "ACCEPTED", "DECLINED"].every(isRequestStatus)).toBe(true);
    for (const bad of ["CANCELLED", "received", "", null, 3]) expect(isRequestStatus(bad)).toBe(false);
    expect(nextStatuses("RECEIVED")).toEqual(["IN_REVIEW", "ACCEPTED", "DECLINED"]);
    expect(nextStatuses("DECLINED")).toEqual(["RECEIVED", "IN_REVIEW", "ACCEPTED"]);
  });

  it("o aviso de um pedido abre o pedido; o de uma mensagem, a conversa; o resto não tem link", () => {
    expect(noticeHref("ClientServiceRequest", "r1")).toBe("/admin/atendimento/pedidos/r1");
    expect(noticeHref("ClientProjectMessage", "m1")).toBe("/admin/atendimento/mensagem/m1");
    expect(noticeHref("ClientProjectMessage", "a/b?c")).toBe("/admin/atendimento/mensagem/a%2Fb%3Fc");
    expect(noticeHref("Proposal", "p1")).toBeNull();
    expect(noticeHref("Task", "t1")).toBeNull();
    expect(noticeHref(null, "x")).toBeNull();
    expect(noticeHref("ClientServiceRequest", null)).toBeNull();
    expect(noticeHref("ClientServiceRequest", "")).toBeNull();
  });
});
