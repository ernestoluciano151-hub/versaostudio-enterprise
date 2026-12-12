// Escritas da Área do Cliente (ADR-042 Fase 5) com camadas falsas: permissões, validação, âmbito do actor,
// comentário obrigatório para pedir alterações, exemplos que não guardam nada, PDFs com registo e o segundo passo.
import { describe, expect, it } from "vitest";
import type { ClientActor } from "@/application/client-auth/resolve-client";
import { setClientSecondStep } from "@/application/client-auth/second-step";
import type { ClientAuthDeps } from "@/application/client-auth/ports";
import type { ClientScope, PortalDeps, PortalStore, ProjectRecord, RespondOutcome, StoredDocument } from "@/application/portal/ports";
import {
  addReviewNote, documentDownloadLink, listCompanyUsers, markProjectMessagesRead, notifyDeliverableDownloaded, respondToProposal, respondToReview, sendProjectMessage,
  submitServiceRequest,
} from "@/application/portal/write-portal";
import type { Actor } from "@/domain/identity/authorization";
import { formatTimecode, validateResponse, validateTimecodeNote } from "@/domain/portal/responses";
import { ExampleClientReviewSource } from "@/infra/portal/review-examples";

const NOW = new Date("2026-11-26T10:00:00Z");
const actor: ClientActor = { userId: "uA", organizationId: "org1", role: "CLIENT", grants: [], clientId: "cA" };
const ctx = { headers: new Headers(), ip: "10.0.0.1", userAgent: "teste" };

const project = (id: string, over: Partial<ProjectRecord> = {}): ProjectRecord => ({
  id, code: id.toUpperCase(), name: `Projecto ${id}`, type: "AUDIOVISUAL_PRODUCTION", status: "CLIENT_REVIEW", startDate: null, targetDate: null,
  milestonesTotal: 0, milestonesDone: 0, nextMilestone: null, ...over,
});

/** Só os métodos que as escritas usam; o resto lança, para que uma chamada inesperada se veja. */
function fakeStore() {
  const calls: { method: string; scope: ClientScope; args: unknown[] }[] = [];
  const log = (method: string, scope: ClientScope, ...args: unknown[]) => calls.push({ method, scope, args });
  let proposalOutcome: RespondOutcome = "ok";
  let doc: StoredDocument | null = { key: "org1/docs/p1.pdf", fileName: "Proposta.pdf" };
  const unexpected = async (): Promise<never> => { throw new Error("chamada inesperada"); };
  const store: PortalStore = {
    projects: async (scope) => { log("projects", scope); return [project("p1"), project("p2", { status: "DELIVERED" })]; },
    project: unexpected, proposals: unexpected, invoices: unexpected, paymentRequests: unexpected, deliverables: unexpected, serviceRequests: unexpected, threads: unexpected,
    projectMessages: unexpected, unreadMessages: unexpected, accountManager: unexpected, socialPosts: unexpected, hasSocialManagement: unexpected,
    createServiceRequest: async (scope, input) => { log("createServiceRequest", scope, input); return input.projectId === "alheio" ? null : { id: "r1" }; },
    postProjectMessage: async (scope, projectId, body) => { log("postProjectMessage", scope, projectId, body); return projectId === "p1" || projectId === null ? { id: "m1" } : null; },
    markProjectMessagesRead: async (scope, projectId) => { log("markProjectMessagesRead", scope, projectId); return projectId === "p1" ? 2 : projectId === null ? 1 : null; },
    respondToProposal: async (scope, id, response) => { log("respondToProposal", scope, id, response); return proposalOutcome; },
    document: async (scope, kind, id) => { log("document", scope, kind, id); return doc; },
    logDocumentDownload: async (scope, kind, id) => { log("logDocumentDownload", scope, kind, id); },
    recordDeliverableDownload: async (scope, fileId) => { log("recordDeliverableDownload", scope, fileId); return fileId === "f1"; },
    companyUsers: async (scope) => {
      log("companyUsers", scope);
      return [
        { userId: "uA", name: "Manuel dos Santos", email: "manuel@empresa.ao", isPrimary: true, twoFactorEnabled: false, lastLoginAt: NOW, passwordHash: "x" } as never,
        { userId: "uB", name: "Rosa Neto", email: "rosa@empresa.ao", isPrimary: false, twoFactorEnabled: true, lastLoginAt: null },
      ];
    },
  };
  return {
    store, calls,
    set: { proposal: (o: RespondOutcome) => { proposalOutcome = o; }, doc: (d: StoredDocument | null) => { doc = d; } },
  };
}

function deps(documents: PortalDeps["documents"] = { presign: async (d) => `https://r2.exemplo/${d.key}?assinado` }) {
  const s = fakeStore();
  const value: PortalDeps = { store: s.store, reviews: new ExampleClientReviewSource(true, () => NOW), documents };
  return { deps: value, ...s };
}

const forged = (role: Actor["role"]): ClientActor => ({ ...actor, role } as unknown as ClientActor);

describe("regras das respostas", () => {
  it("pedir alterações exige comentário; aprovar não", () => {
    expect(validateResponse("changes", "   ")).toEqual({ ok: false, error: "Diga que alterações pretende. O comentário é obrigatório." });
    expect(validateResponse("changes", "ok").ok).toBe(false);
    expect(validateResponse("changes", "  Trocar a música do final.  ")).toEqual({ ok: true, value: { decision: "changes", comment: "Trocar a música do final." } });
    expect(validateResponse("approve", "")).toEqual({ ok: true, value: { decision: "approve", comment: null } });
    expect(validateResponse("approve", "x".repeat(2001)).ok).toBe(false);
    expect(validateResponse("rejeitar", "texto qualquer").ok).toBe(false);
  });

  it("notas por timecode: dentro da duração, texto até 500", () => {
    expect(validateTimecodeNote(12_000, "Logótipo pequeno", 92).ok).toBe(true);
    expect(validateTimecodeNote(93_000, "Depois do fim", 92).ok).toBe(false);
    expect(validateTimecodeNote(-1, "x", null).ok).toBe(false);
    expect(validateTimecodeNote(1.5, "x", null).ok).toBe(false);
    expect(validateTimecodeNote(0, " ", null).ok).toBe(false);
    expect(validateTimecodeNote(0, "x".repeat(501), null).ok).toBe(false);
    expect(formatTimecode(47_500)).toBe("00:47");
    expect(formatTimecode(3_723_000)).toBe("1:02:03");
  });
});

describe("pedido de serviço", () => {
  it("valida, usa o âmbito do actor e nunca leva anexos", async () => {
    const d = deps();
    const r = await submitServiceRequest(d.deps, actor, { serviceKey: "drone", description: "Imagens aéreas da nova sede em Talatona.", desiredBy: null, projectId: "p1" }, NOW, ctx);
    expect(r).toEqual({ ok: true, id: "r1" });
    expect(d.calls[0]!.scope).toEqual({ organizationId: "org1", clientId: "cA", userId: "uA" });
  });

  it("erros por campo; projecto de outra empresa recusado", async () => {
    const d = deps();
    const bad = await submitServiceRequest(d.deps, actor, { serviceKey: "x", description: "curto", desiredBy: "2020-01-01", projectId: null }, NOW, ctx);
    expect(bad.ok === false && bad.code === "invalid_input" && bad.fields).toMatchObject({ serviceKey: expect.any(String), description: expect.any(String), desiredBy: expect.any(String) });
    const other = await submitServiceRequest(d.deps, actor, { serviceKey: "drone", description: "Imagens aéreas da nova sede em Talatona.", desiredBy: null, projectId: "alheio" }, NOW, ctx);
    expect(other.ok).toBe(false);
    const injected = await submitServiceRequest(d.deps, actor, { serviceKey: "drone", description: "Imagens aéreas da nova sede em Talatona.", desiredBy: null, projectId: "' OR 1=1 --" }, NOW, ctx);
    expect(injected.ok).toBe(false);
    expect(d.calls.filter((c) => c.method === "createServiceRequest")).toHaveLength(1);
  });
});

describe("mensagens", () => {
  it("envia e marca como lidas só nos projectos da empresa", async () => {
    const d = deps();
    expect(await sendProjectMessage(d.deps, actor, "p1", "  Olá, Mauro!  ", ctx)).toEqual({ ok: true, id: "m1" });
    expect(d.calls[0]!.args).toEqual(["p1", "Olá, Mauro!"]);
    expect((await sendProjectMessage(d.deps, actor, "pb", "Olá", ctx)).ok).toBe(false);
    expect((await sendProjectMessage(d.deps, actor, "p1", "   ", ctx)).ok).toBe(false);
    expect(await markProjectMessagesRead(d.deps, actor, "p1")).toEqual({ ok: true, marked: 2 });
    expect(await markProjectMessagesRead(d.deps, actor, "pb")).toMatchObject({ ok: false, code: "not_found" });
  });

  it("«atendimento» é a conversa da empresa sem projecto (ADR-048 D2); um valor estranho não chega à base", async () => {
    const d = deps();
    expect(await sendProjectMessage(d.deps, actor, "atendimento", "Olá", ctx)).toEqual({ ok: true, id: "m1" });
    expect(d.calls.at(-1)!.args).toEqual([null, "Olá"]);
    expect(await markProjectMessagesRead(d.deps, actor, "atendimento")).toEqual({ ok: true, marked: 1 });
    expect(d.calls.at(-1)!.args).toEqual([null]);
    const before = d.calls.length;
    for (const raw of ["", "../p1", "a b", null, 42, "p:p1"]) {
      expect((await sendProjectMessage(d.deps, actor, raw, "Olá", ctx)).ok, String(raw)).toBe(false);
      expect((await markProjectMessagesRead(d.deps, actor, raw)).ok, String(raw)).toBe(false);
    }
    expect(d.calls.length).toBe(before);
  });
});

describe("resposta a propostas", () => {
  it("pedir alterações sem comentário não chega à base", async () => {
    const d = deps();
    const r = await respondToProposal(d.deps, actor, "prop1", "changes", "", ctx);
    expect(r).toMatchObject({ ok: false, code: "invalid_input" });
    expect(d.calls).toHaveLength(0);
  });

  it("aprovar e pedir alterações; respondida ou substituída dá «closed»", async () => {
    const d = deps();
    expect(await respondToProposal(d.deps, actor, "prop1", "approve", "", ctx)).toEqual({ ok: true });
    expect(d.calls[0]!.args).toEqual(["prop1", { decision: "approve", comment: null }]);
    expect(await respondToProposal(d.deps, actor, "prop1", "changes", "Reduzir para dois dias de filmagem.", ctx)).toEqual({ ok: true });
    d.set.proposal("closed");
    expect(await respondToProposal(d.deps, actor, "prop1", "approve", "", ctx)).toMatchObject({ ok: false, code: "closed" });
    d.set.proposal("not_found");
    expect(await respondToProposal(d.deps, actor, "prop1", "approve", "", ctx)).toMatchObject({ ok: false, code: "not_found" });
  });
});

describe("resposta a versões", () => {
  it("um exemplo valida mas não guarda; um item que não é da empresa dá 404", async () => {
    const d = deps();
    expect(await respondToReview(d.deps, actor, "exemplo-p1-v2", "changes", "", ctx)).toMatchObject({ ok: false, code: "invalid_input" });
    expect(await respondToReview(d.deps, actor, "exemplo-p1-v2", "approve", "", ctx)).toEqual({ ok: true, saved: false });
    expect(await respondToReview(d.deps, actor, "exemplo-pb-v2", "approve", "", ctx)).toMatchObject({ ok: false, code: "not_found" });
    // Projecto entregue: já não tem versão em revisão.
    expect(await respondToReview(d.deps, actor, "exemplo-p2-v2", "approve", "", ctx)).toMatchObject({ ok: false, code: "not_found" });
    expect(await addReviewNote(d.deps, actor, "exemplo-p1-v2", 30_000, "Cortar o plano da sala.", 92, ctx)).toEqual({ ok: true, saved: false });
    expect(await addReviewNote(d.deps, actor, "exemplo-p1-v2", 99_000, "Depois do fim.", 92, ctx)).toMatchObject({ ok: false, code: "invalid_input" });
  });

  it("em produção não há exemplos: tudo 404", async () => {
    const d = deps();
    const prod: PortalDeps = { ...d.deps, reviews: new ExampleClientReviewSource(false) };
    expect(await respondToReview(prod, actor, "exemplo-p1-v2", "approve", "", ctx)).toMatchObject({ ok: false, code: "not_found" });
  });
});

describe("PDFs", () => {
  it("link temporário com registo; sem PDF ou de outra empresa dá 404; sem armazenamento, indisponível", async () => {
    const d = deps();
    expect(await documentDownloadLink(d.deps, actor, "proposal", "prop1", ctx)).toEqual({ ok: true, url: "https://r2.exemplo/org1/docs/p1.pdf?assinado" });
    expect(d.calls.map((c) => c.method)).toEqual(["document", "logDocumentDownload"]);
    d.set.doc(null);
    expect(await documentDownloadLink(d.deps, actor, "invoice", "inv9", ctx)).toMatchObject({ ok: false, code: "not_found" });
    const none = deps(null);
    expect(await documentDownloadLink(none.deps, actor, "invoice", "inv1", ctx)).toMatchObject({ ok: false, code: "unavailable" });
    expect(none.calls.map((c) => c.method)).toEqual(["document"]);
  });
});

describe("aviso de download à equipa (Fase 6)", () => {
  it("vai para a camada com o âmbito do actor; id inválido não chega lá", async () => {
    const d = deps();
    expect(await notifyDeliverableDownloaded(d.deps, actor, "f1")).toBe(true);
    expect(await notifyDeliverableDownloaded(d.deps, actor, "f2")).toBe(false);
    expect(await notifyDeliverableDownloaded(d.deps, actor, "../f1")).toBe(false);
    expect(await notifyDeliverableDownloaded(d.deps, actor, 42)).toBe(false);
    expect(d.calls).toEqual([
      { method: "recordDeliverableDownload", scope: { organizationId: "org1", clientId: "cA", userId: "uA" }, args: ["f1"] },
      { method: "recordDeliverableDownload", scope: { organizationId: "org1", clientId: "cA", userId: "uA" }, args: ["f2"] },
    ]);
  });
});

describe("permissões", () => {
  it("um papel da equipa forjado como actor do portal não escreve nada", async () => {
    const d = deps();
    const staff = forged("CONTENT_MANAGER");
    expect(await sendProjectMessage(d.deps, staff, "p1", "Olá", ctx)).toMatchObject({ ok: false, code: "forbidden" });
    expect(await respondToProposal(d.deps, staff, "prop1", "approve", "", ctx)).toMatchObject({ ok: false, code: "forbidden" });
    expect(await respondToReview(d.deps, staff, "exemplo-p1-v2", "approve", "", ctx)).toMatchObject({ ok: false, code: "forbidden" });
    expect(await submitServiceRequest(d.deps, staff, { serviceKey: "drone", description: "Imagens aéreas da nova sede em Talatona.", desiredBy: null, projectId: null }, NOW, ctx)).toMatchObject({ ok: false, code: "forbidden" });
    expect(d.calls).toHaveLength(0);
  });

  it("utilizadores da empresa: sem campos internos, com «sou eu»", async () => {
    const users = await listCompanyUsers(deps().deps, actor);
    expect(users).toEqual([
      { name: "Manuel dos Santos", email: "manuel@empresa.ao", isPrimary: true, twoFactorEnabled: false, lastLoginAt: NOW, isMe: true },
      { name: "Rosa Neto", email: "rosa@empresa.ao", isPrimary: false, twoFactorEnabled: true, lastLoginAt: null, isMe: false },
    ]);
  });
});

describe("segundo passo nas Definições", () => {
  function authDeps(emailConfigured = true) {
    const events: unknown[] = [];
    const counters = new Map<string, number>();
    const calls: boolean[] = [];
    const d = {
      client: { setEmailSecondStep: async (enabled: boolean, password: string) => { calls.push(enabled); return password === "senha certa"; } },
      attempts: { hit: async (key: string, max: number, windowSeconds: number) => { const n = (counters.get(key) ?? 0) + 1; counters.set(key, n); return { allowed: n <= max, retryAfterSeconds: windowSeconds }; } },
      events: { record: async (e: unknown) => { events.push(e); } },
      email: { configured: emailConfigured },
    } as unknown as ClientAuthDeps;
    return { d, events, calls };
  }

  it("liga com a senha certa e regista; senha errada regista a falha", async () => {
    const a = authDeps();
    expect(await setClientSecondStep(a.d, actor, true, "senha certa", ctx)).toEqual({ ok: true, enabled: true });
    expect(await setClientSecondStep(a.d, actor, false, "errada", ctx)).toMatchObject({ ok: false, code: "invalid_password" });
    expect(a.events).toEqual([
      { type: "MFA_ENABLED", success: true, userId: "uA", method: "PASSWORD", reason: "portal_email_code" },
      { type: "MFA_DISABLED", success: false, userId: "uA", method: "PASSWORD", reason: "portal_invalid_password" },
    ]);
  });

  it("sem e-mail configurado não liga; limite de 5 tentativas em 10 min", async () => {
    const off = authDeps(false);
    expect(await setClientSecondStep(off.d, actor, true, "senha certa", ctx)).toMatchObject({ ok: false, code: "email_unavailable" });
    expect(off.calls).toEqual([]);
    const a = authDeps();
    for (let i = 0; i < 5; i++) await setClientSecondStep(a.d, actor, false, "errada", ctx);
    expect(await setClientSecondStep(a.d, actor, false, "senha certa", ctx)).toMatchObject({ ok: false, code: "rate_limited" });
    expect(a.calls).toHaveLength(5);
  });
});
