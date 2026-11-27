// Painéis de produção (ADR-035, Fase 6): o que cada peça mostra a quem, e sobretudo o que não mostra — o orçamento a
// quem não tem `production:budget`, formulários a quem não pode agir, a decisão do próprio pedido.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  CollaboratorBanner, EditQueue, EquipmentRequestQueue, EquipmentRequests, NewShootForm, ProductionProjects, ShootList, TimeLog,
} from "@/app/admin/_components/panel/production";
import type { EditJobRow, EquipmentRequestRow, ProductionProjectRow, ShootRow } from "@/application/panels/production";

const NOW = new Date("2026-11-26T09:00:00Z"); // 10:00 em Luanda
const H = 3_600_000;
const noop = async () => ({});
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

const project = { id: "p1", code: "EX-001", name: "Projecto de teste", client: "Cliente de teste" };
const file = (id: string, name: string, favorite = false, backedUp = true) => ({ fileId: id, name, kind: "PHOTO", sizeBytes: 4_200_000n, favorite, backedUp });

const shoot = (over: Partial<ShootRow>): ShootRow => ({
  id: "s1", kind: "PHOTO", title: "Sessão de produto", status: "CAPTURED", briefing: null, location: null,
  startsAt: new Date(NOW.getTime() + 2 * H), endsAt: new Date(NOW.getTime() + 5 * H), project, createdById: "x",
  crew: [{ userId: "u1", name: "Ana Fotógrafa", role: "PHOTOGRAPHER" }], equipment: [],
  shotList: [{ text: "Plano geral", done: true }], checklist: [], files: [file("f1", "foto-001.jpg", true)], notes: [], ...over,
});

const job = (over: Partial<EditJobRow>): EditJobRow => ({
  id: "j1", title: "Spot de 30 s", format: "16:9", status: "INTERNAL_REVIEW", priority: "NORMAL", dueAt: null,
  project, editor: { userId: "u2", name: "Rui Editor" }, shoot: null, received: [], approvedAt: null, sentToContentAt: null,
  versions: [{
    id: "v1", number: 1, fileId: "f9", fileName: "spot-v1.mp4", note: null, author: "Rui Editor", createdAt: new Date(NOW.getTime() - H),
    comments: [{ id: "c1", author: "Produtor", timecodeMs: 12_000, text: "Cortar o início", resolvedAt: null, createdAt: new Date(NOW.getTime() - H) }],
  }],
  ...over,
});

const shootActions = { advance: noop, toggleItem: noop, attachFile: noop, favorite: noop, note: noop, sendToEdit: noop };
const editActions = { advance: noop, version: noop, comment: noop, resolve: noop, sendApproved: noop };
const shootList = (shoots: ShootRow[], over: Partial<Parameters<typeof ShootList>[0]> = {}) => html(createElement(ShootList, {
  title: "Sessões", description: "As suas sessões", shoots, now: NOW, actions: shootActions, vista: "sessoes",
  files: new Map(), editors: [], canCancel: false, empty: "Sem sessões", ...over,
}));
const editQueue = (jobs: EditJobRow[], over: Partial<Parameters<typeof EditQueue>[0]> = {}) => html(createElement(EditQueue, {
  title: "Fila de edição", description: "", jobs, now: NOW, actions: editActions, vista: "edicao", canCancel: false,
  files: new Map(), brand: null, canEdit: () => true, empty: "Fila vazia", ...over,
}));

describe("projectos em produção e orçamento", () => {
  const row = (budget: ProductionProjectRow["budget"]): ProductionProjectRow => ({
    ...project, status: "PRODUCTION", targetDate: null, people: ["Ana Fotógrafa"], openShoots: 1, openEdits: 0, budget,
  });

  it("sem production:budget não há coluna nem valores", () => {
    const out = html(createElement(ProductionProjects, { projects: [row(null)], canSeeBudget: false, now: NOW, vista: "producao" }));
    expect(out).toContain("EX-001 · Projecto de teste");
    expect(out).toContain("Ana Fotógrafa");
    expect(out).not.toContain("Orçamento");
    expect(out).not.toContain("AOA");
    expect(out).not.toContain('name="amount"');
  });

  it("com production:budget: gasto face ao orçamento, aviso acima do orçamento e «sem orçamento»", () => {
    const over = html(createElement(ProductionProjects, { projects: [row({ currency: "AOA", budgetMinor: 10_000_000n, spentMinor: 12_000_000n })], canSeeBudget: true, now: NOW, vista: "producao" }));
    expect(over).toContain("Orçamento");
    expect(over).toContain("acima do orçamento");
    expect(over).toContain("Gasto de EX-001");
    const none = html(createElement(ProductionProjects, { projects: [row({ currency: "AOA", budgetMinor: null, spentMinor: 0n })], canSeeBudget: true, now: NOW, vista: "producao" }));
    expect(none).toContain("Sem orçamento");
    expect(none).not.toContain('name="amount"');
  });

  it("o formulário de orçamento só aparece a quem o pode definir", () => {
    const out = html(createElement(ProductionProjects, { projects: [row(null)], canSeeBudget: true, now: NOW, vista: "producao", setBudget: noop }));
    expect(out).toContain('name="amount"');
    expect(out).toContain("Fica no registo de auditoria");
  });
});

describe("nova folha de produção", () => {
  it("sem projectos em produção, estado vazio e nenhum formulário", () => {
    const out = html(createElement(NewShootForm, { action: noop, now: NOW, vista: "producao", form: { projects: [], people: [], equipment: [] } }));
    expect(out).toContain("Nenhum projecto em produção");
    expect(out).not.toContain("<form");
  });

  it("projecto, tipo, equipa e equipamento; a vista volta no campo escondido", () => {
    const out = html(createElement(NewShootForm, {
      action: noop, now: NOW, vista: "producao",
      form: { projects: [{ id: "p1", label: "EX-001" }], people: [{ userId: "u1", name: "Ana Fotógrafa", role: "PHOTOGRAPHER" }], equipment: [{ id: "e1", label: "Câmara A" }] },
    }));
    expect(out).toContain('name="kind"');
    expect(out).toContain('name="crew"');
    expect(out).toContain("Ana Fotógrafa · Fotógrafo");
    expect(out).toContain('name="equipment"');
    expect(out).toContain('name="vista" value="producao"');
  });
});

describe("sessões", () => {
  it("fotografia captada: passo seguinte, lista com botões, favorita; sem cancelar para quem não cria folhas", () => {
    const out = shootList([shoot({})]);
    expect(out).toContain("Marcar como seleccionada");
    expect(out).toContain('name="field" value="shotList"');
    expect(out).toContain("★ Favorita");
    expect(out).toContain("(1/1)");
    expect(out).not.toContain("Cancelar sessão");
    expect(out).not.toContain("Enviar para retoque");
  });

  it("quem cria folhas pode cancelar; uma fotografia seleccionada vai para retoque", () => {
    const out = shootList([shoot({ status: "SELECTED" })], { canCancel: true, editors: [{ userId: "u2", name: "Rui Editor", role: "EDITOR" }] });
    expect(out).toContain("Cancelar sessão");
    expect(out).toContain("Enviar para retoque");
    expect(out).toContain("Rui Editor");
  });

  it("vídeo com backup feito vai para edição; material por verificar aparece como tal", () => {
    const out = shootList([shoot({ kind: "VIDEO", status: "BACKED_UP", files: [file("f2", "clip.mp4", false, false)] })]);
    expect(out).toContain("Material e backup");
    expect(out).toContain("Por verificar");
    expect(out).toContain("Enviar para edição");
    expect(out).not.toContain("Favorita");
  });

  it("uma sessão cancelada fica só para leitura", () => {
    const out = shootList([shoot({ status: "CANCELLED" })], { canCancel: true, files: new Map([["p1", [{ id: "f8", label: "novo.jpg" }]]]) });
    expect(out).not.toContain("<form");
    expect(out).toContain("✓ Plano geral");
  });

  it("notas de problema em destaque, com texto; estado vazio quando não há sessões", () => {
    const out = shootList([shoot({ notes: [{ id: "n1", kind: "PROBLEM", text: "Falta um reflector", author: "Ana Fotógrafa", createdAt: new Date(NOW.getTime() - H) }] })]);
    expect(out).toContain("Problema");
    expect(out).toContain("Falta um reflector");
    expect(shootList([])).toContain("Sem sessões");
  });
});

describe("fila de edição", () => {
  it("quem edita: comentar por timecode, resolver, passos seguintes; sem ficheiros diz onde os carregar", () => {
    const out = editQueue([job({})]);
    expect(out).toContain("00:12");
    expect(out).toContain("Resolver");
    expect(out).toContain('name="timecode"');
    expect(out).toContain("Passar a «Revisão do cliente»");
    expect(out).toContain("Voltar à edição");
    expect(out).toContain("Para enviar uma versão, carregue o ficheiro em «Ficheiros», no projecto EX-001.");
    expect(out).not.toContain("Cancelar edição");
    expect(out).not.toContain("Assets da marca");
  });

  it("quem só vê: nenhum formulário, os comentários por resolver em texto", () => {
    const out = editQueue([job({})], { canEdit: () => false });
    expect(out).not.toContain("<form");
    expect(out).toContain("Por resolver");
  });

  it("aprovada e ainda não enviada: o botão para o conteúdo; enviada: a data e nada mais", () => {
    expect(editQueue([job({ status: "APPROVED", approvedAt: NOW })])).toContain("Enviar versão aprovada ao conteúdo");
    const sent = editQueue([job({ status: "APPROVED", approvedAt: NOW, sentToContentAt: NOW })]);
    expect(sent).not.toContain("Enviar versão aprovada ao conteúdo");
    expect(sent).toContain("Enviada ao conteúdo");
  });

  it("os assets da marca aparecem a quem os pode ver, com estado vazio honesto", () => {
    expect(editQueue([job({})], { brand: new Map([["p1", [{ id: "b1", label: "logotipo.svg" }]]]) })).toContain("logotipo.svg");
    expect(editQueue([job({})], { brand: new Map() })).toContain("Ainda sem ficheiros numa categoria «marca»");
  });
});

describe("equipamento", () => {
  const req = (over: Partial<EquipmentRequestRow>): EquipmentRequestRow => ({
    id: "r1", requesterId: "u1", requester: "Ana Fotógrafa", description: "Tripé grande", neededFrom: new Date(NOW.getTime() + 24 * H),
    neededUntil: new Date(NOW.getTime() + 30 * H), status: "PENDING", shoot: null, resource: null, decisionNote: null, createdAt: NOW, ...over,
  });

  it("ninguém vê o próprio pedido para decidir", () => {
    const own = html(createElement(EquipmentRequestQueue, { rows: [req({ requesterId: "admin" })], actorId: "admin", decide: noop, vista: "pedidos" }));
    expect(own).toContain("Não há pedidos por decidir.");
    expect(own).not.toContain('name="decision"');
    const other = html(createElement(EquipmentRequestQueue, { rows: [req({})], actorId: "admin", decide: noop, vista: "pedidos" }));
    expect(other).toContain("Tripé grande");
    expect(other).toContain('value="approve"');
    expect(other).toContain('value="reject"');
  });

  it("os meus pedidos: estado e a nota de quem recusou", () => {
    const out = html(createElement(EquipmentRequests, { mine: [req({ status: "REJECTED", decisionNote: "Em reparação" })], equipment: [], shoots: [], now: NOW, request: noop }));
    expect(out).toContain("Recusada");
    expect(out).toContain("Em reparação");
    expect(out).toContain('name="description"');
  });
});

describe("registo de horas e colaborador", () => {
  it("no próprio painel: formulário e total da semana; nada registado é dito", () => {
    const out = html(createElement(TimeLog, { time: { entries: [{ id: "t1", workedOn: new Date("2026-11-26T00:00:00Z"), minutes: 90, description: "Montagem" }], weekMinutes: 90 }, action: noop, today: "2026-11-26", supervised: false }));
    expect(out).toContain("Esta semana: 1 h 30 min.");
    expect(out).toContain('name="duration"');
    expect(out).toContain('max="2026-11-26"');
    expect(out).toContain("Montagem");
    const none = html(createElement(TimeLog, { time: { entries: [], weekMinutes: 0 }, action: noop, today: "2026-11-26", supervised: false }));
    expect(none).toContain("nada registado");
  });

  it("em supervisão: sem formulário", () => {
    const out = html(createElement(TimeLog, { time: { entries: [], weekMinutes: 0 }, today: "2026-11-26", supervised: true }));
    expect(out).toContain("As horas desta pessoa desde segunda-feira.");
    expect(out).not.toContain("<form");
  });

  it("o colaborador sabe que o acesso é restrito", () => {
    expect(html(createElement(CollaboratorBanner))).toContain("Acesso restrito · Colaborador.");
  });
});
