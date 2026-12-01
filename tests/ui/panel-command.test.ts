// Centro de Comando e painel do Administrador (ADR-034, Fase 5): o que cada peça mostra, os nomes dos campos que
// as acções lêem, e que o painel do Administrador não toca em dinheiro.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AuditTrail, EquipmentInventory, MemberDirectory, NewTaskForm, TaskBoard } from "@/app/admin/_components/panel/admin";
import {
  AlertList, ApprovalQueue, CommandKpis, CommentToMember, LiveTeam, RevenueVsCosts,
} from "@/app/admin/_components/panel/command";
import { BOARD_COLUMNS, type BoardTask } from "@/application/panels/admin-panel";
import { lastMonths } from "@/domain/panels/command";

const NOW = new Date("2026-11-25T19:00:00Z");
const noop = async () => ({});
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const read = (p: string) => readFileSync(p, "utf8");
/** Os montantes saem com espaços inseparáveis («123 456,78 AOA» não se parte no fim da linha). */
const nb = (s: string) => s.replace(/ /g, "\u00a0");

describe("Centro de Comando", () => {
  it("indicadores: sem valores (null) o cartão não aparece; com valores, AOA e a definição da margem", () => {
    const base = { openLeads: 3, pendingProposals: 1, lateProjects: 0, teamDeadlines: { withDue: 4, onTime: 3 }, onTimePct: 75 };
    const noMoney = html(createElement(CommandKpis, { kpis: { ...base, invoiced: null, approvedExpenses: null, marginPct: null } }));
    expect(noMoney).not.toContain("Facturação do mês");
    expect(noMoney).not.toContain("Margem estimada");
    expect(noMoney).toContain("75 %");
    const money = html(createElement(CommandKpis, { kpis: { ...base, invoiced: [{ currency: "AOA", amountMinor: 123_456_78n }, { currency: "USD", amountMinor: 5_000n }], approvedExpenses: [], marginPct: 90 } }));
    expect(money).toContain(nb("123 456,78 AOA"));
    expect(money).toContain(`Noutras moedas: ${nb("50,00 USD")}`);
    expect(money).toContain("Não inclui salários nem fornecedores");
  });

  it("fila de aprovações: escolha explícita e comentário; o próprio pedido não tem formulário; despesa sem valor quando não vem", () => {
    const out = html(createElement(ApprovalQueue, {
      actorId: "me", now: NOW, decideApproval: noop, decideExpense: noop,
      approvals: [
        { id: "a1", kind: "QUOTE", summary: "Orçamento do evento", requestedBy: "Ana", requestedById: "ana", createdAt: NOW, target: "PR-1 · Evento" },
        { id: "a2", kind: "PROPOSAL", summary: "A minha proposta", requestedBy: "Eu", requestedById: "me", createdAt: NOW, target: null },
      ],
      expenses: [{ id: "e1", category: "MEALS", description: "Almoço da equipa", amount: null, spentOn: new Date("2026-11-24T00:00:00Z"), submittedBy: "Rui", submittedById: "rui", project: null }],
    }));
    expect(out).toContain("3 por decidir");
    expect(out).toContain('name="decision" value="approve"');
    expect(out).toContain('name="decision" value="reject"');
    expect(out).toContain('name="note"');
    expect(out).toContain("Pedido seu: outro titular decide.");
    expect((out.match(/<form/g) ?? []).length).toBe(2); // a1 e e1; a2 é do próprio
    expect(out).toContain("gasto a 24/11/2026");
    expect(out).not.toContain("AOA");
    const empty = html(createElement(ApprovalQueue, { actorId: "me", now: NOW, decideApproval: noop, decideExpense: noop, approvals: [], expenses: null }));
    expect(empty).toContain("Nada à espera da sua decisão");
    expect(html(createElement(ApprovalQueue, { actorId: "me", now: NOW, decideApproval: noop, decideExpense: noop, approvals: null, expenses: null }))).toBe("");
  });

  it("alertas com texto e estado (não só cor); equipa ao vivo liga à supervisão", () => {
    const alerts = html(createElement(AlertList, { alerts: [{ key: "x", tone: "danger", text: "2 tarefas atrasadas na equipa" }, { key: "y", tone: "warning", text: "Armazenamento", href: "/admin/armazenamento" }] }));
    expect(alerts).toContain("Urgente");
    expect(alerts).toContain("Atenção");
    expect(alerts).toContain('href="/admin/armazenamento"');
    const team = html(createElement(LiveTeam, { now: NOW, members: [{ userId: "u_12345678", name: "Edite Silva", role: "PRODUCER", lastActivityAt: new Date(NOW.getTime() - 600_000), currentTask: "Montagem", open: 2, overdue: 1, urgentReports: 0, load: 50 }] }));
    expect(team).toContain('href="/admin/painel/produtor?membro=u_12345678"');
    expect(team).toContain("Activo agora");
    expect(team).toContain("1 atrasada");
    expect(team).toContain('aria-valuenow="50"');
  });

  it("receita vs custos: legenda, valores em texto e tabela; vazio honesto", () => {
    const months = lastMonths(NOW, 6).map((m, i) => ({ ...m, revenueMinor: BigInt(i) * 100_000_00n, costsMinor: 0n }));
    const out = html(createElement(RevenueVsCosts, { months }));
    expect(out).toContain("Receita facturada");
    expect(out).toContain("Despesas aprovadas");
    expect(out).toContain("Ver os valores em tabela");
    expect(out).toContain(nb("500 000,00 AOA"));
    const none = html(createElement(RevenueVsCosts, { months: months.map((m) => ({ ...m, revenueMinor: 0n })) }));
    expect(none).toContain("Ainda não há facturas emitidas nem despesas aprovadas");
  });

  it("comentário ao membro: o campo que a acção lê", () => {
    const out = html(createElement(CommentToMember, { action: noop, memberId: "u_12345678", name: "Edite Silva" }));
    expect(out).toContain("Comentar a Edite");
    expect(out).toContain('name="memberId" value="u_12345678"');
    expect(out).toContain('name="text"');
  });
});

describe("painel do Administrador", () => {
  const t = (over: Partial<BoardTask>): BoardTask => ({ id: "t1", title: "Preparar o estúdio", status: "TODO", priority: "URGENT", dueAt: new Date("2026-11-25T08:00:00Z"), assigneeId: null, assignee: null, project: "EX-1", ...over });
  const board = (tasks: BoardTask[], members: { userId: string; name: string; role: "PRODUCER" }[] | null) => ({
    alerts: [], members, projects: null, columns: BOARD_COLUMNS.map((s) => ({ status: s, tasks: tasks.filter((x) => x.status === s) })),
  });

  it("quadro: quatro colunas, atraso em texto, atribuir só nas abertas e só para quem atribui", () => {
    const members = [{ userId: "ed_12345678", name: "Edite", role: "PRODUCER" as const }];
    const out = html(createElement(TaskBoard, { now: NOW, reassign: noop, board: board([t({}), t({ id: "t2", status: "DONE", title: "Feita" })], members) }));
    for (const label of ["Por fazer", "Em curso", "Em revisão", "Concluída"]) expect(out).toContain(label);
    expect(out).toContain("Atrasada · hoje às 09:00");
    expect(out).toContain("Urgente");
    expect((out.match(/name="assigneeId"/g) ?? []).length).toBe(1);
    expect(out).toContain('name="taskId" value="t1"');
    const readOnly = html(createElement(TaskBoard, { now: NOW, reassign: noop, board: board([t({})], null) }));
    expect(readOnly).not.toContain("<form");
    expect(readOnly).toContain("Sem responsável");
  });

  it("nova tarefa: os campos que a acção lê, e o prazo não aceita o passado", () => {
    const out = html(createElement(NewTaskForm, { action: noop, members: [], projects: null, today: "2026-11-25" }));
    for (const name of ["title", "description", "assigneeId", "priority", "due", "projectId"]) expect(out).toContain(`name="${name}"`);
    expect(out).toContain('min="2026-11-25"');
  });

  it("equipamento, membros e auditoria com estado em texto", () => {
    const eq = html(createElement(EquipmentInventory, { now: NOW, items: [{ id: "e1", name: "Câmara", description: null, state: "inactive", next: null, upcoming: [] }] }));
    expect(eq).toContain("Fora de serviço: 1");
    const members = html(createElement(MemberDirectory, { now: NOW, rows: [{ userId: "u1", name: "Rui", email: "rui@exemplo.invalid", role: "FINANCE_MANAGER", isActive: false, twoFactor: false, lastLoginAt: null }] }));
    expect(members).toContain("Por activar");
    expect(members).toContain("Suspenso");
    expect(members).toContain("Nunca entrou");
    expect(members).toContain('href="/admin/equipa"');
    // Um e-mail não tem onde partir: sem quebra forçada, alarga a página a 375 px (falha do CI no PR #4).
    expect(members).toMatch(/<span class="[^"]*break-all[^"]*">rui@exemplo\.invalid<\/span>/);
    expect(members).toMatch(/<span class="[^"]*break-words[^"]*">Rui<\/span>/);
    const audit = html(createElement(AuditTrail, { rows: [{ id: "a1", at: NOW, actor: null, action: "panel.supervise", entityType: "User", severity: "NOTICE" }] }));
    expect(audit).toContain("panel.supervise");
    expect(audit).toContain("Nota");
  });

  it("o painel do Administrador e a sua loja não lêem nem formatam dinheiro", () => {
    const code = (p: string) => read(p).split("\n").filter((line) => !line.trim().startsWith("//")).join("\n");
    const sources = ["src/app/admin/_components/panel/admin.tsx", "src/application/panels/admin-panel.ts", "src/infra/panels/admin-store.ts"].map(code).join("\n");
    expect(sources).not.toMatch(/amountMinor|totalMinor|formatMinor|finance:amounts|invoice|expense/i);
  });
});

describe("as acções lêem os campos que os formulários enviam", () => {
  const actions = read("src/app/admin/(painel)/painel/[papel]/actions.ts");
  it.each([
    ["decision", "decision"], ["note", "decision"], ["id", "decideApproval"], ["reportId", "markReportRead"], ["memberId", "commentOnMember"],
    ["text", "commentOnMember"], ["title", "createTask"], ["due", "createTask"], ["assigneeId", "reassignTask"], ["taskId", "reassignTask"],
  ])("«%s»", (field) => {
    expect(actions).toContain(`text(form, "${field}"`);
  });
});

// Falha da Fase 5 (apanhada pelo Playwright): decidir tira o pedido da fila, o formulário desmonta-se e a
// mensagem de sucesso ia com ele. As decisões redireccionam com ?feito=… e o Centro de Comando mostra um
// texto fixo (padrão da falha 20, _lib/done-notice.ts); nada do URL é escrito na página.
describe("mensagem depois de decidir", () => {
  it("cada chave tem o seu texto e uma chave desconhecida não mostra nada", async () => {
    const { doneNotice } = await import("@/app/admin/(painel)/painel/[papel]/done-notice");
    expect(doneNotice("aprovado")).toBe("Aprovado. Quem pediu foi avisado.");
    expect(doneNotice("rejeitado")).toBe("Rejeitado. Quem pediu recebeu o seu comentário.");
    expect(doneNotice("despesa-aprovada")).toBe("Despesa aprovada. Quem a submeteu foi avisado.");
    expect(doneNotice("despesa-rejeitada")).toBe("Despesa rejeitada. Quem a submeteu recebeu o seu comentário.");
    for (const raw of [undefined, "", "<script>", ["aprovado"], "constructor", "toString"]) expect(doneNotice(raw)).toBeNull();
  });

  it("as decisões redireccionam para o Centro de Comando com a chave, e a vista geral mostra o aviso", () => {
    const actions = read("src/app/admin/(painel)/painel/[papel]/actions.ts");
    expect(actions).toContain('redirect(`${panelPath("OWNER")}?feito=${r.decision === "approve" ? "aprovado" : "rejeitado"}`);');
    expect(actions).toContain('redirect(`${panelPath("OWNER")}?feito=${r.decision === "approve" ? "despesa-aprovada" : "despesa-rejeitada"}`);');
    const page = read("src/app/admin/(painel)/painel/[papel]/page.tsx");
    expect(page).toContain("const notice = doneNotice(query.feito);");
    expect(page).toContain('{notice ? <Alert kind="success">{notice}</Alert> : null}');
  });
});
