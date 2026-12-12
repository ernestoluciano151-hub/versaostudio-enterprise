// Leituras da Área do Cliente (ADR-042 Fase 4) com uma camada de acesso falsa: o âmbito vem do actor, os DTOs
// não levam campos internos (mesmo que a camada os devolva por engano), projectos cancelados não aparecem, os
// exemplos ficam presos aos projectos da empresa, e cada caso de uso passa por requirePermission.
import { describe, expect, it } from "vitest";
import type { ClientActor } from "@/application/client-auth/resolve-client";
import { portalDeliverableSchema, portalInvoiceSchema, portalPaymentSchema, portalProjectSchema } from "@/application/portal/dto";
import type {
  ClientReviewSource, ClientScope, InvoiceRecord, PaymentRequestRecord, PortalDeps, PortalStore, ProjectRecord, ProposalRecord, ReviewItem,
} from "@/application/portal/ports";
import {
  getPortalMessages, getPortalMonthlyReport, getPortalOverview, getPortalProject, listPendingReviews, listPortalDeliverables,
  listPortalInvoices, listPortalPayments, listPortalProjects, listPortalProposals, listPortalRequests, PORTAL_PAYMENTS_LIMIT, scopeOf,
} from "@/application/portal/read-portal";
import { ForbiddenError } from "@/domain/identity/authorization";
import type { PostMetrics } from "@/domain/portal/social-report";
import { ExampleClientReviewSource } from "@/infra/portal/review-examples";

const NOW = new Date("2026-11-26T10:00:00Z");
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
const actorA: ClientActor = { userId: "uA", organizationId: "org1", role: "CLIENT", grants: [], clientId: "cA" };

const project = (id: string, over: Partial<ProjectRecord> = {}): ProjectRecord => ({
  id, code: id.toUpperCase(), name: `Projecto ${id}`, type: "AUDIOVISUAL_PRODUCTION", status: "PRODUCTION", startDate: day(-30), targetDate: day(20),
  milestonesTotal: 0, milestonesDone: 0, nextMilestone: null, ...over,
});

const invoice = (id: string, over: Partial<InvoiceRecord> = {}): InvoiceRecord => ({
  id, number: `FT VD2026/${id}`, type: "INVOICE", status: "ISSUED", currency: "AOA", totalMinor: 1_140_000_00n, dueMinor: 1_140_000_00n,
  issuedAt: day(-5), dueAt: day(10), paidAt: null, projectName: "Projecto p1", hasPdf: true,
  paymentReference: { entity: "00999", reference: "912345678", expiresAt: day(3) }, ...over,
});

const proposal = (id: string, over: Partial<ProposalRecord> = {}): ProposalRecord => ({
  id, number: `PROP-${id}`, version: 1, title: "Cobertura do evento", status: "SENT", currency: "AOA", subtotalMinor: 100n, taxMinor: 14n,
  totalMinor: 114n, validUntil: day(10), sentAt: day(-1), respondedAt: null, hasPdf: false, response: null, ...over,
});

/** Camada falsa com dados por empresa; devolve campos internos a mais para provar que não passam. */
class FakeStore implements PortalStore {
  calls: ClientScope[] = [];
  data: Record<string, { projects: ProjectRecord[]; invoices: InvoiceRecord[]; proposals: ProposalRecord[]; posts: PostMetrics[]; manager: string | null; unread: number }> = {
    cA: {
      projects: [
        { ...project("p1", { status: "CLIENT_REVIEW", milestonesTotal: 6, milestonesDone: 4, nextMilestone: { title: "Montagem V2", dueAt: day(2) } }), balanceMinor: 9n, contractValueMinor: 9n, description: "margem" } as ProjectRecord,
        project("p2", { type: "PHOTOGRAPHY", status: "DELIVERED" }),
        project("p3", { status: "CANCELLED" }),
        project("p4", { type: "PODCAST", status: "BRIEFING", targetDate: day(30) }),
      ],
      invoices: [
        { ...invoice("1"), notes: "interna", pdfKey: "org/x/files/y", hashSig: "abc" } as InvoiceRecord,
        invoice("2", { status: "OVERDUE", dueAt: day(-3), totalMinor: 456_000_00n, dueMinor: 456_000_00n }),
        invoice("3", { status: "PAID", dueMinor: 0n, paidAt: day(-1) }),
      ],
      proposals: [proposal("a"), proposal("b", { status: "ACCEPTED" }), proposal("c", { validUntil: day(-1) })],
      posts: [{ platform: "INSTAGRAM", impressions: 10, reach: 100, engagements: 7, clicks: 0, shares: 0, saves: 0 }],
      manager: "Mauro Silveira",
      unread: 2,
    },
    cB: { projects: [project("pb", { status: "CLIENT_REVIEW" })], invoices: [invoice("b1")], proposals: [proposal("pb")], posts: [], manager: null, unread: 0 },
  };
  private of(scope: ClientScope) {
    this.calls.push(scope);
    return this.data[scope.clientId] ?? { projects: [], invoices: [], proposals: [], posts: [], manager: null, unread: 0 };
  }
  async projects(scope: ClientScope) { return this.of(scope).projects.filter((p) => p.status !== "CANCELLED"); }
  async project(scope: ClientScope, id: string) { return this.of(scope).projects.find((p) => p.id === id && p.status !== "CANCELLED") ?? null; }
  async proposals(scope: ClientScope) { return this.of(scope).proposals; }
  async invoices(scope: ClientScope) { return this.of(scope).invoices; }
  paymentLimit: number | null = null;
  payments: PaymentRequestRecord[] = [];
  async paymentRequests(scope: ClientScope, limit: number) { this.of(scope); this.paymentLimit = limit; return this.payments; }
  deliverableAwaitingPayment = false;
  async deliverables(scope: ClientScope) {
    this.of(scope);
    return [{
      id: "d1", title: "Fotografias finais", description: null, projectId: "p2", projectName: "Projecto p2", status: "PUBLISHED" as const, publishedAt: day(-3),
      awaitingPayment: this.deliverableAwaitingPayment,
      files: [{ id: "f1", name: "../../Retratos.zip", kind: "ARCHIVE" as const, sizeBytes: 1_000n, completedAt: day(-3), storageKey: "org/a/files/f1", bucket: "b" }],
    }];
  }
  async serviceRequests(scope: ClientScope) {
    this.of(scope);
    return [{ id: "r1", serviceKey: "drone", description: "Imagens aéreas da sede nova.", desiredBy: null, status: "RECEIVED" as const, projectId: null, projectName: null, attachmentCount: 0, createdAt: day(-1) }];
  }
  async threads() { return []; }
  async projectMessages(scope: ClientScope, projectId: string | null) {
    if (projectId !== null && !this.of(scope).projects.some((p) => p.id === projectId)) return null;
    if (projectId === null) return [];
    return [
      { id: "m1", body: "Olá", fromClient: false, authorId: "team1", authorName: "Mauro Silveira", readAt: null, createdAt: day(-1), requestId: null },
      { id: "m2", body: "Obrigado", fromClient: true, authorId: "uA", authorName: "Manuel dos Santos", readAt: day(0), createdAt: day(0), requestId: null },
    ];
  }
  async unreadMessages(scope: ClientScope) { return this.of(scope).unread; }
  async accountManager(scope: ClientScope) { const m = this.of(scope).manager; return m ? { name: m } : null; }
  async socialPosts(scope: ClientScope) { return this.of(scope).posts; }
  async hasSocialManagement(scope: ClientScope) { return this.of(scope).posts.length > 0; }
  async createServiceRequest() { return null; }
  async postProjectMessage() { return null; }
  async markProjectMessagesRead() { return null; }
  async respondToProposal() { return "not_found" as const; }
  async document() { return null; }
  async logDocumentDownload() {}
  async companyUsers() { return []; }
  async recordDeliverableDownload() { return false; }
}

const deps = (store = new FakeStore(), reviews: ClientReviewSource = new ExampleClientReviewSource(true, () => NOW)): PortalDeps & { store: FakeStore } => ({ store, reviews, documents: null });

describe("âmbito", () => {
  it("vem do actor (organização, empresa, utilizador), nunca do pedido", async () => {
    const d = deps();
    await listPortalProjects(d, actorA);
    expect(scopeOf(actorA)).toEqual({ organizationId: "org1", clientId: "cA", userId: "uA" });
    expect(d.store.calls).toEqual([{ organizationId: "org1", clientId: "cA", userId: "uA" }]);
  });

  it("cada caso de uso pede a permissão (um papel sem ela é recusado)", async () => {
    const forged = { ...actorA, role: "CONTENT_MANAGER" } as unknown as ClientActor;
    await expect(listPortalInvoices(deps(), forged, NOW)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listPortalProposals(deps(), forged, NOW)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getPortalOverview(deps(), forged, NOW)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("DTOs sem campos internos", () => {
  it("projectos: fase, percentagem e próxima etapa; sem saldo, valor do contrato nem descrição interna", async () => {
    const projects = await listPortalProjects(deps(), actorA);
    expect(projects.map((p) => p.id)).toEqual(["p1", "p2", "p4"]);
    const p1 = projects[0]!;
    expect(Object.keys(p1).sort()).toEqual(["active", "code", "id", "name", "nextMilestone", "phase", "phaseLabel", "progress", "startDate", "targetDate", "typeLabel"]);
    expect(p1).toMatchObject({ phase: "revisao", phaseLabel: "Revisão", progress: 67, active: true, typeLabel: "Produção audiovisual" });
    expect(JSON.stringify(p1, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v))).not.toMatch(/balance|contract|margem/);
  });

  it("facturas: estado do cliente e referência; sem notas, chave do PDF nem assinatura", async () => {
    const invoices = await listPortalInvoices(deps(), actorA, NOW);
    expect(invoices.map((i) => [i.number, i.state, i.stateLabel])).toEqual([
      ["FT VD2026/1", "por_pagar", "Por pagar"], ["FT VD2026/2", "vencida", "Vencida"], ["FT VD2026/3", "paga", "Paga"],
    ]);
    expect(Object.keys(invoices[0]!)).not.toEqual(expect.arrayContaining(["notes"]));
    for (const key of ["notes", "pdfKey", "hashSig"]) expect(invoices[0]).not.toHaveProperty(key);
    expect(invoices[0]!.paymentReference).toEqual({ entity: "00999", reference: "912345678", expiresAt: day(3) });
    expect(invoices[2]!.paymentReference).toBeNull(); // paga: sem referência
    expect(invoices[2]!.dueMinor).toBe(0n);
  });

  it("entregáveis: nome limpo, sem chave nem bucket", async () => {
    const [d] = await listPortalDeliverables(deps(), actorA, NOW);
    expect(d!.files[0]).toEqual({ id: "f1", name: "Retratos.zip", kindLabel: "Arquivo ZIP", sizeBytes: 1_000n, date: day(-3) });
  });

  it("entregável protegido por pagar (ADR-046 D10): «A aguardar pagamento», e não «Disponível»", async () => {
    const [open] = await listPortalDeliverables(deps(), actorA, NOW);
    expect(open).toMatchObject({ statusLabel: "Disponível", awaitingPayment: false });
    const unpaid = deps();
    unpaid.store.deliverableAwaitingPayment = true;
    const [locked] = await listPortalDeliverables(unpaid, actorA, NOW);
    expect(locked).toMatchObject({ statusLabel: "A aguardar pagamento", awaitingPayment: true });
  });

  it("os esquemas recusam um campo a mais", () => {
    const valid = {
      id: "p", code: "P", name: "P", typeLabel: "Fotografia", phase: "producao", phaseLabel: "Produção", progress: 40, active: true,
      startDate: null, targetDate: null, nextMilestone: null,
    };
    expect(() => portalProjectSchema.parse(valid)).not.toThrow();
    expect(() => portalProjectSchema.parse({ ...valid, balanceMinor: 1n })).toThrow();
    expect(() => portalInvoiceSchema.parse({ notes: "x" })).toThrow();
    expect(() => portalDeliverableSchema.parse({ id: "d", storageKey: "org/x" })).toThrow();
  });
});

describe("leituras", () => {
  it("projecto de outra empresa ou cancelado → null (404)", async () => {
    expect(await getPortalProject(deps(), actorA, "pb")).toBeNull();
    expect(await getPortalProject(deps(), actorA, "p3")).toBeNull();
    expect((await getPortalProject(deps(), actorA, "p1"))?.name).toBe("Projecto p1");
  });

  it("mensagens: de outra empresa → null; as minhas marcadas", async () => {
    expect(await getPortalMessages(deps(), actorA, "pb")).toBeNull();
    const msgs = await getPortalMessages(deps(), actorA, "p1");
    expect(msgs?.map((m) => [m.authorName, m.fromClient, m.mine, m.read])).toEqual([["Mauro Silveira", false, false, false], ["Manuel dos Santos", true, true, true]]);
  });

  it("propostas: pendente, aceite, expirada pela data", async () => {
    const proposals = await listPortalProposals(deps(), actorA, NOW);
    expect(proposals.map((p) => p.state)).toEqual(["pendente", "aceite", "expirada"]);
  });

  it("pedidos: nome do serviço e estado", async () => {
    const [r] = await listPortalRequests(deps(), actorA);
    expect(r).toMatchObject({ serviceName: "Imagens Aéreas com Drone", statusLabel: "Recebido" });
  });

  it("relatório do mês fechado; sem gestão de redes → null", async () => {
    const report = await getPortalMonthlyReport(deps(), actorA, NOW);
    expect(report?.label).toBe("Outubro de 2026");
    expect(report?.summary.reach).toBe(100);
    const actorB: ClientActor = { ...actorA, clientId: "cB" };
    expect(await getPortalMonthlyReport(deps(), actorB, NOW)).toBeNull();
  });
});

describe("aprovações de exemplo (D2, D4)", () => {
  it("só dos projectos activos da empresa, marcadas como exemplo", async () => {
    const reviews = await listPendingReviews(deps(), actorA);
    expect(reviews.map((r) => [r.projectId, r.versionLabel, r.kind, r.example])).toEqual([["p1", "V2", "video", true]]);
    expect(reviews[0]!.comments.map((c) => c.timecodeMs)).toEqual([12_000, 47_500]);
  });

  it("em produção não há exemplos", async () => {
    expect(await listPendingReviews(deps(new FakeStore(), new ExampleClientReviewSource(false)), actorA)).toEqual([]);
  });

  it("uma fonte que devolva um item de outra empresa não o mostra", async () => {
    const leaky: ClientReviewSource = {
      pending: async () => [{
        id: "x", projectId: "pb", projectName: "Obra", title: "Alheio", versionLabel: "V1", kind: "video", durationSec: 1, status: "pending",
        submittedAt: NOW, comments: [], example: false,
      } satisfies ReviewItem],
      respond: async () => "not_found",
      addNote: async () => "not_found",
    };
    expect(await listPendingReviews(deps(new FakeStore(), leaky), actorA)).toEqual([]);
  });
});

describe("resumo do Início", () => {
  it("activos, aprovações pendentes, próxima entrega, em aberto, mensagens e gestor", async () => {
    const o = await getPortalOverview(deps(), actorA, NOW);
    expect(o.activeProjects).toBe(2); // p1 (revisão) e p4 (briefing); p2 entregue, p3 cancelado
    expect(o.pendingApprovals).toBe(2); // proposta «a» + V2 de exemplo de p1
    expect(o.nextDelivery).toEqual({ projectId: "p1", projectName: "Projecto p1", title: "Montagem V2", dueAt: day(2) });
    expect(o.openInvoices).toEqual({ count: 2, totals: [{ currency: "AOA", amountMinor: 1_596_000_00n }] });
    expect(o.unreadMessages).toBe(2);
    expect(o.accountManager).toEqual({ name: "Mauro Silveira", firstName: "Mauro" });
  });

  it("empresa B sem gestor: null (o ecrã mostra o WhatsApp geral)", async () => {
    const o = await getPortalOverview(deps(), { ...actorA, clientId: "cB" }, NOW);
    expect(o.accountManager).toBeNull();
    expect(o.activeProjects).toBe(1);
  });
});

describe("pedidos de pagamento no portal (ADR-046, requisito 8)", () => {
  const ref = { entity: "00999", reference: "912345678", expiresAt: day(2) };
  const record = (id: string, over: Partial<PaymentRequestRecord> = {}): PaymentRequestRecord => ({
    id, description: "Sessão no estúdio", amountMinor: 650_000n, currency: "AOA", status: "OPEN", projectId: "p1", projectName: "Projecto p1",
    createdAt: day(-1), paidAt: null, lastPayment: { status: "PENDING", expiresAt: day(2), reference: ref }, ...over,
  });

  it("payment:read com o âmbito do actor; a referência só num pedido por pagar com a referência válida", async () => {
    const d = deps();
    d.store.payments = [
      { ...record("open"), codeHash: "abc", createdById: "u-equipa", merchantRef: "VD123" } as PaymentRequestRecord,
      record("expired", { lastPayment: { status: "PENDING", expiresAt: day(-1), reference: { ...ref, expiresAt: day(-1) } } }),
      record("failed", { lastPayment: { status: "FAILED", expiresAt: day(2), reference: ref } }),
      record("none", { lastPayment: null }),
      record("paid", { status: "PAID", paidAt: day(-1), lastPayment: { status: "CAPTURED", expiresAt: day(2), reference: ref } }),
    ];
    const list = await listPortalPayments(d, actorA, NOW);
    expect(d.store.calls).toEqual([{ organizationId: "org1", clientId: "cA", userId: "uA" }]);
    expect(d.store.paymentLimit).toBe(PORTAL_PAYMENTS_LIMIT);
    expect(list.map((p) => [p.id, p.state, p.referenceState, p.reference?.reference ?? null])).toEqual([
      ["open", "por_pagar", "active", "912345678"],
      ["expired", "por_pagar", "expired", null],
      ["failed", "por_pagar", "expired", null],
      ["none", "por_pagar", "none", null],
      ["paid", "pago", "none", null],
    ]);
    // Os campos internos que a camada devolva por engano (código do link, autor, identificador) não passam.
    for (const p of list) expect(() => portalPaymentSchema.parse(p)).not.toThrow();
    expect(Object.keys(list[0]!)).not.toContain("codeHash");
    expect(Object.keys(list[0]!)).not.toContain("merchantRef");
  });

  it("sem payment:read (concessão retirada) é recusado", async () => {
    const noRead = { ...actorA, role: "PRODUCER" as const } as unknown as ClientActor;
    await expect(listPortalPayments(deps(), noRead, NOW)).rejects.toBeInstanceOf(ForbiddenError);
  });
});
