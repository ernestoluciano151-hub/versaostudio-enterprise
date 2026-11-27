// Painel do membro (ADR-034, Fase 4): o que cada peça mostra e, sobretudo, que em supervisão não há formulários.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  ActivityTimeline, MemberHeader, MonthPerformanceCard, NotificationsPanel, ReportToOwner, TaskList, dueLabel,
} from "@/app/admin/_components/panel/member";
import type { PanelTask } from "@/application/panels/work";
import { bucketTasks, monthPerformance } from "@/domain/panels/work";

const NOW = new Date("2026-11-25T19:00:00Z"); // 20:00 em Luanda
const noop = async () => ({});
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

const task = (over: Partial<PanelTask>): PanelTask => ({
  id: "t1", title: "Tratar as fotos", status: "IN_PROGRESS", priority: "HIGH", dueAt: new Date("2026-11-25T21:00:00Z"), completedAt: null,
  project: { code: "BAI-2026", name: "Campanha", clientName: "Banco" }, assignedBy: "Ana Produtora", ...over,
});
const tasks = (list: PanelTask[]) => ({ ...bucketTasks(list, NOW), performance: monthPerformance(list, NOW) });

describe("prazos em Luanda", () => {
  it("hoje, amanhã, ontem ou a data", () => {
    expect(dueLabel(new Date("2026-11-25T21:00:00Z"), NOW)).toBe("hoje às 22:00");
    expect(dueLabel(new Date("2026-11-26T08:00:00Z"), NOW)).toBe("amanhã às 09:00");
    expect(dueLabel(new Date("2026-11-24T08:00:00Z"), NOW)).toBe("ontem às 09:00");
    expect(dueLabel(new Date("2026-11-28T08:00:00Z"), NOW)).toBe("28/11 às 09:00");
  });
});

describe("tarefas", () => {
  const props = { tab: "hoje" as const, hrefFor: (t: string) => `/admin/painel/fotografo?tarefas=${t}`, now: NOW };

  it("no próprio painel: cliente, projecto, quem atribuiu, prioridade, prazo e o formulário do estado", () => {
    const out = html(createElement(TaskList, { ...props, tasks: tasks([task({})]), supervised: false, update: { action: noop, canCancel: false } }));
    expect(out).toContain("Tratar as fotos");
    expect(out).toContain("Banco · Campanha (BAI-2026)");
    expect(out).toContain("Atribuída por Ana Produtora");
    expect(out).toContain("Prioridade alta");
    expect(out).toContain("Prazo: hoje às 22:00");
    expect(out).toContain('name="status"');
    expect(out).not.toContain('value="CANCELLED"');
  });

  it("em supervisão: o estado em texto, sem formulário", () => {
    const out = html(createElement(TaskList, { ...props, tasks: tasks([task({})]), supervised: true, update: undefined }));
    expect(out).toContain("Tarefas desta pessoa");
    expect(out).toContain("Em curso");
    expect(out).not.toContain("<form");
    expect(out).not.toContain("<select");
  });

  it("atrasadas em destaque com texto; sistema quando ninguém atribuiu; estado vazio honesto", () => {
    const late = html(createElement(TaskList, { ...props, tab: "atrasadas", tasks: tasks([task({ dueAt: new Date("2026-11-25T08:00:00Z"), assignedBy: null, project: null })]), supervised: true }));
    expect(late).toContain("Atrasada: hoje às 09:00");
    expect(late).toContain("Sem projecto · Atribuída pelo sistema");
    const empty = html(createElement(TaskList, { ...props, tasks: tasks([]), supervised: false }));
    expect(empty).toContain("Nenhuma tarefa com prazo hoje.");
  });
});

describe("cabeçalho, registo, reporte, notificações e desempenho", () => {
  it("o cabeçalho diz o estado: «Em linha» no próprio, a última actividade em supervisão", () => {
    const own = html(createElement(MemberHeader, { name: "Ana Silva", roleLabel: "Fotógrafo", panelTitle: "Painel do Fotógrafo", supervised: false, linkedToOwner: true, lastActivityAt: null, now: NOW }));
    expect(own).toContain("Olá, Ana");
    expect(own).toContain("Em linha");
    expect(own).toContain("Ligado ao Titular");
    const seen = html(createElement(MemberHeader, { name: "Ana Silva", roleLabel: "Fotógrafo", panelTitle: "Painel do Fotógrafo", supervised: true, linkedToOwner: true, lastActivityAt: new Date("2026-11-25T08:00:00Z"), now: NOW }));
    expect(seen).toContain("Última actividade: hoje às 09:00");
    expect(seen).not.toContain("Em linha");
    const owner = html(createElement(MemberHeader, { name: "Titular", roleLabel: "Titular", panelTitle: "Centro de Comando", supervised: false, linkedToOwner: false, lastActivityAt: null, now: NOW }));
    expect(owner).not.toContain("Ligado ao Titular");
  });

  it("«O que fiz hoje»: formulário só com a acção; a hora em Luanda", () => {
    const items = [{ id: "a1", kind: "WORK_LOG", summary: "Sessão concluída", occurredAt: new Date("2026-11-25T15:30:00Z") }];
    const own = html(createElement(ActivityTimeline, { items, logAction: noop, supervised: false }));
    expect(own).toContain('name="summary"');
    expect(own).toContain("16:30");
    const seen = html(createElement(ActivityTimeline, { items, supervised: true }));
    expect(seen).not.toContain("<form");
    expect(seen).toContain("O que fez hoje");
  });

  it("«Reportar ao Titular»: três tipos, mensagem, urgente e anexo só se houver ficheiros", () => {
    const out = html(createElement(ReportToOwner, { action: noop, files: [{ id: "f1", fileName: "recibo.pdf", sizeBytes: 2_500_000 }] }));
    for (const v of ["UPDATE", "BLOCKER", "APPROVAL_REQUEST"]) expect(out).toContain(`value="${v}"`);
    expect(out).toContain('name="message"');
    expect(out).toContain('name="urgent"');
    expect(out).toContain("recibo.pdf (2,4 MB)");
    expect(html(createElement(ReportToOwner, { action: noop, files: [] }))).not.toContain('name="attachment"');
  });

  it("notificações: as novas marcadas com texto, o autor ou «Sistema»", () => {
    const out = html(createElement(NotificationsPanel, {
      now: NOW, markRead: noop, unread: 1,
      items: [
        { id: "n1", kind: "REPORT_RECEIVED", title: "Bloqueio urgente de Ana", body: "Falta a bateria", from: "Ana", createdAt: new Date("2026-11-25T18:00:00Z"), readAt: null },
        { id: "n2", kind: "SYSTEM", title: "Aviso", body: null, from: null, createdAt: new Date("2026-11-25T10:00:00Z"), readAt: new Date() },
      ],
    }));
    expect(out).toContain("Nova");
    expect(out).toContain("1 por ler.");
    expect(out).toContain("Ana · hoje às 19:00");
    expect(out).toContain("Sistema · hoje às 11:00");
    expect(out.match(/Marcar como lida/g)).toHaveLength(1);
  });

  it("desempenho: sem prazos, «—» e a explicação, nunca um número inventado", () => {
    const out = html(createElement(MonthPerformanceCard, { performance: monthPerformance([], NOW), supervised: false }));
    expect(out).toContain("—");
    expect(out).toContain("Ainda não há tarefas com prazo concluídas este mês.");
    expect(out).not.toContain("progressbar");
  });
});

describe("página do painel", () => {
  const page = readFileSync("src/app/admin/(painel)/painel/[papel]/page.tsx", "utf8");
  const actions = readFileSync("src/app/admin/(painel)/painel/[papel]/actions.ts", "utf8");

  it("os formulários dependem do que o caso de uso devolve (em supervisão é tudo falso)", () => {
    expect(page).toContain("data.can.report ? <ReportToOwner");
    expect(page).toContain("data.can.updateTasks ? {");
    expect(page).toContain("data.can.logWork ? logWorkAction : undefined");
    expect(page).toContain("const shortcuts = supervised ? [] : shortcutsFor(actor);");
  });

  it("cada acção resolve quem está na sessão e chama o caso de uso; nenhuma age em nome do membro do formulário", () => {
    // Uma por acção exportada (Fase 4: 4; Fase 5: mais 6; Fase 6: mais 17; Fase 8: mais a fase do projecto).
    const exported = actions.match(/^export async function /gm)?.length ?? 0;
    expect(exported).toBe(28);
    expect(actions.match(/await requireStaff\(\)/g)).toHaveLength(exported);
    // `memberId` só existe no comentário (Fase 5) e é o destinatário, nunca quem age: quem age é sempre a sessão.
    // Fase 6: `editorId` e `crew` são quem é escalado; nenhum campo diz quem faz a acção.
    expect([...new Set([...actions.matchAll(/text\(form, "([a-zA-Z]+)"/g)].map((m) => m[1]))].sort()).toEqual([
      "amount", "assigneeId", "attachment", "briefing", "checklist", "commentId", "day", "decision", "description", "direction", "done", "due", "duration",
      "editorId", "endsAt", "favorite", "field", "fileId", "format", "from", "id", "index", "jobId", "kind", "location", "memberId", "message",
      "note", "notificationId", "priority", "projectId", "reportId", "requestId", "resourceId", "shootId", "shotList", "startsAt", "status",
      "summary", "taskId", "text", "timecode", "title", "to", "until", "urgent", "versionId", "vista",
    ]);
    expect([...actions.matchAll(/many\(form, "([a-zA-Z]+)"/g)].map((m) => m[1]).sort()).toEqual(["crew", "equipment"]);
    expect(actions).toContain("commentOnMember(commandDeps(), actor, text(form, \"memberId\", 64), body)");
  });
});
