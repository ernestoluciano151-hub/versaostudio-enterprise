// Fase 6 (ADR-035): as regras da produção (passos de cada tipo, listas, horas de Luanda, timecodes, orçamento) e os
// casos de uso com uma base falsa: quem pode o quê, o âmbito «own» (ser da equipa da sessão, ou o editor da edição),
// a validação antes de tocar na base e o registo de horas.
import { describe, expect, it, vi } from "vitest";
import {
  type EditJobFacts, type ProductionDeps, type ProductionStore, type ShootFacts,
  addEditVersion, advanceEdit, advanceShoot, attachShootFile, commentVersion, createEditJob, createShoot, decideEquipmentRequest,
  loadEditQueue, loadProductionProjects, loadShootForm, loadShoots, requestEquipment, sendApprovedToContent, sendShootToEdit,
  setProductionBudget, toggleShootItem,
} from "@/application/panels/production";
import { type WorkDeps, type WorkStore, logTime } from "@/application/panels/work";
import type { Actor } from "@/domain/identity/authorization";
import type { StaffRole } from "@/domain/identity/permissions";
import {
  budgetUse, editTransitions, formatTimecode, fromLuandaLocal, nextShootStatus, parseAmountMinor, parseListLines, parseTimecode,
  periodProblem, readList, setListItem, shootAdvanceBlocker, shootStatusLabel, toLuandaLocal,
} from "@/domain/panels/production";
import { formatDuration, luandaWeekStartDate, parseDuration, workedOnFrom } from "@/domain/panels/work";

const NOW = new Date("2026-11-26T10:00:00Z"); // quinta-feira, 11:00 em Luanda
const REQ = { ip: "127.0.0.1", userAgent: "vitest" };

describe("passos das sessões", () => {
  it("fotografia: Agendada → Captada → Seleccionada → Retocada → Entregue; vídeo: Agendado → Captado → Backup → Enviado para edição", () => {
    const walk = (kind: "PHOTO" | "VIDEO") => {
      const out = ["SCHEDULED"];
      let s = nextShootStatus(kind, "SCHEDULED");
      while (s) {
        out.push(s);
        s = nextShootStatus(kind, s);
      }
      return out.map((x) => shootStatusLabel(kind, x as never));
    };
    expect(walk("PHOTO")).toEqual(["Agendada", "Captada", "Seleccionada", "Retocada", "Entregue"]);
    expect(walk("VIDEO")).toEqual(["Agendado", "Captado", "Backup", "Enviado para edição"]);
    expect(nextShootStatus("PHOTO", "CANCELLED")).toBeNull();
    expect(nextShootStatus("VIDEO", "SELECTED")).toBeNull();
  });

  it("Seleccionada pede uma favorita; Backup, um ficheiro no armazenamento", () => {
    expect(shootAdvanceBlocker("PHOTO", "CAPTURED", { favorites: 0, backedUp: 3 })).toMatch(/favorita/);
    expect(shootAdvanceBlocker("PHOTO", "CAPTURED", { favorites: 1, backedUp: 0 })).toBeNull();
    expect(shootAdvanceBlocker("VIDEO", "CAPTURED", { favorites: 5, backedUp: 0 })).toMatch(/armazenamento/);
    expect(shootAdvanceBlocker("VIDEO", "CAPTURED", { favorites: 0, backedUp: 1 })).toBeNull();
  });

  it("edição: das revisões volta-se a «Em edição»; aprovada e cancelada não mudam", () => {
    expect(editTransitions("NOT_STARTED")).toEqual(["EDITING"]);
    expect(editTransitions("INTERNAL_REVIEW")).toEqual(["CLIENT_REVIEW", "EDITING"]);
    expect(editTransitions("CLIENT_REVIEW")).toEqual(["APPROVED", "EDITING"]);
    expect(editTransitions("APPROVED")).toEqual([]);
    expect(editTransitions("CANCELLED")).toEqual([]);
  });
});

describe("listas, horas, timecodes e valores", () => {
  it("uma linha por item, sem marcadores nem linhas vazias; limites e sinais < >", () => {
    expect(parseListLines("- Plano geral\n\n• Retrato\r\n  * Detalhe  ")).toEqual({ ok: true, items: [{ text: "Plano geral", done: false }, { text: "Retrato", done: false }, { text: "Detalhe", done: false }] });
    expect(parseListLines(Array.from({ length: 51 }, (_, i) => `l${i}`).join("\n"))).toMatchObject({ ok: false });
    expect(parseListLines("x".repeat(201))).toMatchObject({ ok: false });
    expect(parseListLines("<b>")).toMatchObject({ ok: false });
    expect(readList([{ text: "a", done: true }, { text: 1 }, "x", null])).toEqual([{ text: "a", done: true }]);
    expect(readList("nada")).toEqual([]);
    expect(setListItem([{ text: "a", done: false }], 0, true)).toEqual([{ text: "a", done: true }]);
    expect(setListItem([{ text: "a", done: false }], 1, true)).toBeNull();
  });

  it("o campo de data e hora lê-se em Luanda (UTC+1); dias que não existem recusam-se", () => {
    expect(fromLuandaLocal("2026-11-27T09:30")?.toISOString()).toBe("2026-11-27T08:30:00.000Z");
    expect(fromLuandaLocal("2026-02-30T09:00")).toBeNull();
    expect(fromLuandaLocal("amanhã")).toBeNull();
    expect(toLuandaLocal(new Date("2026-11-27T08:30:00Z"))).toBe("2026-11-27T09:30");
    const a = new Date("2026-11-27T08:00:00Z");
    expect(periodProblem(a, a, 14)).toMatch(/depois/);
    expect(periodProblem(a, new Date(a.getTime() + 15 * 86_400_000), 14)).toMatch(/14 dias/);
    expect(periodProblem(a, new Date(a.getTime() + 3_600_000), 14)).toBeNull();
  });

  it("timecodes: «01:23», «1:02:03.5»; vazio é sem timecode; mal escrito é inválido", () => {
    expect(parseTimecode("01:23")).toBe(83_000);
    expect(parseTimecode("1:02:03.5")).toBe(3_723_500);
    expect(parseTimecode("")).toBeNull();
    expect(parseTimecode("1:75")).toBeUndefined();
    expect(parseTimecode("abc")).toBeUndefined();
    expect(formatTimecode(83_000)).toBe("01:23");
    expect(formatTimecode(3_723_500)).toBe("1:02:03.5");
  });

  it("orçamento: valores em Kz para cêntimos; percentagem gasta e se passou", () => {
    expect(parseAmountMinor("250 000")).toBe(25_000_000n);
    expect(parseAmountMinor("250.000,50")).toBe(25_000_050n);
    expect(parseAmountMinor("")).toBe("empty");
    expect(parseAmountMinor("-5")).toBeNull();
    expect(parseAmountMinor("1e5")).toBeNull();
    expect(budgetUse(null, 10n)).toEqual({ pct: null, over: false });
    expect(budgetUse(1000n, 250n)).toEqual({ pct: 25, over: false });
    expect(budgetUse(1000n, 1500n)).toEqual({ pct: 150, over: true });
    expect(budgetUse(0n, 1n)).toEqual({ pct: null, over: true });
  });

  it("duração das horas: 90, 1h30, 1:30, 45m, 1,5 h; fora de 1 min a 24 h não", () => {
    for (const [raw, min] of [["90", 90], ["1h30", 90], ["1h 30m", 90], ["1:30", 90], ["45m", 45], ["1,5 h", 90], ["8h", 480], ["24h", 1440]] as const) {
      expect(parseDuration(raw), raw).toBe(min);
    }
    for (const raw of ["0", "25h", "1:75", "muito", ""]) expect(parseDuration(raw), raw).toBeNull();
    expect(formatDuration(90)).toBe("1 h 30 min");
    expect(formatDuration(45)).toBe("45 min");
    expect(formatDuration(480)).toBe("8 h");
  });

  it("o dia das horas: hoje e até 31 dias para trás (Luanda); a semana começa à segunda", () => {
    expect(workedOnFrom("2026-11-26", NOW)).toEqual({ ok: true, date: new Date("2026-11-26T00:00:00Z") });
    expect(workedOnFrom("2026-11-27", NOW)).toMatchObject({ ok: false });
    expect(workedOnFrom("2026-10-26", NOW)).toMatchObject({ ok: true });
    expect(workedOnFrom("2026-10-25", NOW)).toMatchObject({ ok: false });
    expect(workedOnFrom("2026-02-30", NOW)).toMatchObject({ ok: false });
    // 23:30 UTC de domingo já é segunda em Luanda.
    expect(workedOnFrom("2026-11-30", new Date("2026-11-29T23:30:00Z"))).toMatchObject({ ok: true });
    expect(luandaWeekStartDate(NOW).toISOString()).toBe("2026-11-23T00:00:00.000Z");
    expect(luandaWeekStartDate(new Date("2026-11-29T22:00:00Z")).toISOString()).toBe("2026-11-23T00:00:00.000Z");
  });
});

// ── Casos de uso ────────────────────────────────────────────────────────────────────────────────

const actorOf = (role: StaffRole, userId = `user-${role}`): Actor => ({ userId, organizationId: "org-1", role, grants: [] });
// A equipa depois do ADR-040: cada pessoa mantém o seu id, com o papel unificado.
const TEAM = [
  { userId: "user-PRODUCER", name: "Produtor", role: "PRODUCER" as const },
  { userId: "user-VIDEOGRAPHER", name: "Videógrafo", role: "PRODUCER" as const },
  { userId: "user-EDITOR", name: "Editor", role: "PRODUCER" as const },
  { userId: "user-PHOTOGRAPHER", name: "Fotógrafo", role: "CONTENT_MANAGER" as const },
  { userId: "user-STAFF", name: "Colaborador", role: "CONTENT_MANAGER" as const },
];
const SHOOT = "shoot_123456";
const JOB = "job_12345678";

const shoot = (over: Partial<ShootFacts> = {}): ShootFacts => ({
  id: SHOOT, kind: "PHOTO", status: "SCHEDULED", title: "Campanha", projectId: "proj_1234567", startsAt: NOW, endsAt: NOW,
  crewIds: ["user-PHOTOGRAPHER"], shotList: [{ text: "Geral", done: false }], checklist: [], favorites: 0, backedUp: 0, ...over,
});
const job = (over: Partial<EditJobFacts> = {}): EditJobFacts => ({
  id: JOB, title: "Spot", status: "NOT_STARTED", projectId: "proj_1234567", editorId: "user-EDITOR", versions: 0, ...over,
});

function fakeStore(over: Partial<ProductionStore> = {}) {
  const f = <K extends keyof ProductionStore>(impl: ProductionStore[K]) => vi.fn(impl);
  const base = {
    projects: f<"projects">(async () => []),
    shoots: f<"shoots">(async () => []),
    editJobs: f<"editJobs">(async () => []),
    equipmentRequests: f<"equipmentRequests">(async () => []),
    people: f<"people">(async (_a, roles) => TEAM.filter((p) => roles.length === 0 || roles.includes(p.role))),
    equipmentOptions: f<"equipmentOptions">(async () => [{ id: "res_camera1", label: "Câmara" }]),
    projectOptions: f<"projectOptions">(async () => [{ id: "proj_1234567", label: "P-1 · Campanha" }]),
    projectFiles: f<"projectFiles">(async () => []),
    brandAssets: f<"brandAssets">(async () => []),
    shootFacts: f<"shootFacts">(async () => shoot()),
    editJobFacts: f<"editJobFacts">(async () => job()),
    versionJob: f<"versionJob">(async () => job({ status: "EDITING" })),
    commentJob: f<"commentJob">(async () => ({ ...job({ status: "EDITING" }), resolved: false })),
    projectExists: f<"projectExists">(async () => true),
    fileInProject: f<"fileInProject">(async () => true),
    equipmentExists: f<"equipmentExists">(async () => true),
    requestFacts: f<"requestFacts">(async () => ({ id: "req_1234567", requesterId: "user-PHOTOGRAPHER", status: "PENDING", shootId: null, resourceId: null, description: "Tripé" })),
    createShoot: f<"createShoot">(async () => ({ id: "shoot_new123" })),
    advanceShoot: f<"advanceShoot">(async () => "ok"),
    setShootList: f<"setShootList">(async () => "ok"),
    attachFile: f<"attachFile">(async () => "ok"),
    setFavorite: f<"setFavorite">(async () => "ok"),
    addNote: f<"addNote">(async () => ({ notified: 0 })),
    sendToEdit: f<"sendToEdit">(async () => ({ id: "job_new1234" })),
    createEditJob: f<"createEditJob">(async () => ({ id: "job_new1234" })),
    advanceEdit: f<"advanceEdit">(async () => "ok"),
    addVersion: f<"addVersion">(async () => ({ number: 1 })),
    addComment: f<"addComment">(async () => undefined),
    resolveComment: f<"resolveComment">(async () => "ok"),
    sendApproved: f<"sendApproved">(async () => ({ notified: 1 })),
    requestEquipment: f<"requestEquipment">(async () => ({ notified: 1 })),
    decideEquipment: f<"decideEquipment">(async () => "ok"),
    setBudget: f<"setBudget">(async () => "ok"),
  };
  return Object.assign(base, over) as typeof base;
}
type Fake = ReturnType<typeof fakeStore>;
const depsWith = (store: Fake, allowed = true): ProductionDeps & { store: Fake } => ({
  store, limiter: { hit: vi.fn(async () => ({ allowed, retryAfterSeconds: allowed ? 0 : 60 })) }, clock: { now: () => NOW },
});

const newShoot = {
  projectId: "proj_1234567", kind: "PHOTO" as const, title: "Campanha Natal", briefing: "", location: "Ilha",
  startsAt: "2026-11-28T09:00", endsAt: "2026-11-28T13:00", shotList: "Geral\nRetrato", checklist: "", crew: ["user-PHOTOGRAPHER"], equipment: ["res_camera1"],
};

describe("folha de produção", () => {
  it("o produtor cria; equipa e equipamento verificados; horas de Luanda", async () => {
    const deps = depsWith(fakeStore());
    expect(await createShoot(deps, actorOf("PRODUCER"), newShoot, REQ)).toEqual({ ok: true, id: "shoot_new123" });
    const sent = deps.store.createShoot.mock.calls[0]![1];
    expect(sent.startsAt.toISOString()).toBe("2026-11-28T08:00:00.000Z");
    expect(sent.crew.map((p) => p.userId)).toEqual(["user-PHOTOGRAPHER"]);
    expect(sent.shotList).toHaveLength(2);
  });

  it("só quem tem production:assign cria (titular, administrador, produtor); os outros nem chegam à base", async () => {
    expect((await createShoot(depsWith(fakeStore()), actorOf("ADMIN"), newShoot, REQ)).ok).toBe(true);
    for (const role of ["CONTENT_MANAGER", "FINANCE_MANAGER"] as const) {
      const deps = depsWith(fakeStore());
      expect(await createShoot(deps, actorOf(role), newShoot, REQ), role).toEqual({ ok: false, code: "forbidden" });
      expect(deps.store.createShoot).not.toHaveBeenCalled();
    }
  });

  it("recusa: fim antes do início, mais de 14 dias, no passado, membro que não está activo, equipamento ocupado", async () => {
    const deps = depsWith(fakeStore());
    const p = actorOf("PRODUCER");
    expect(await createShoot(deps, p, { ...newShoot, endsAt: "2026-11-28T08:00" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    expect(await createShoot(deps, p, { ...newShoot, endsAt: "2026-12-20T08:00" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    expect(await createShoot(deps, p, { ...newShoot, startsAt: "2026-11-20T09:00", endsAt: "2026-11-20T10:00" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    expect(await createShoot(deps, p, { ...newShoot, crew: ["user-desconhec"] }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    expect(await createShoot(deps, p, { ...newShoot, title: "<script>" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    expect(deps.store.createShoot).not.toHaveBeenCalled();
    const busy = depsWith(fakeStore({ createShoot: vi.fn(async () => "busy" as const) }));
    expect(await createShoot(busy, p, newShoot, REQ)).toEqual({ ok: false, code: "busy" });
  });

  it("o limite por utilizador trava antes da base", async () => {
    const deps = depsWith(fakeStore(), false);
    expect(await createShoot(deps, actorOf("PRODUCER"), newShoot, REQ)).toEqual({ ok: false, code: "rate_limited", retryAfterSeconds: 60 });
    expect(deps.store.projectExists).not.toHaveBeenCalled();
  });
});

describe("avançar uma sessão (âmbito «own» = estar na equipa)", () => {
  it("o fotógrafo da equipa avança um passo; outro passo é conflito", async () => {
    const deps = depsWith(fakeStore());
    expect(await advanceShoot(deps, actorOf("CONTENT_MANAGER", "user-PHOTOGRAPHER"), SHOOT, "CAPTURED", REQ)).toEqual({ ok: true, status: "CAPTURED" });
    expect(await advanceShoot(deps, actorOf("CONTENT_MANAGER", "user-PHOTOGRAPHER"), SHOOT, "SELECTED", REQ)).toEqual({ ok: false, code: "conflict" });
  });

  it("quem não está na equipa: «não encontrada»; só o produtor cancela", async () => {
    const deps = depsWith(fakeStore());
    expect(await advanceShoot(deps, actorOf("CONTENT_MANAGER", "user-outro"), SHOOT, "CAPTURED", REQ)).toEqual({ ok: false, code: "not_found" });
    expect(await advanceShoot(deps, actorOf("CONTENT_MANAGER", "user-PHOTOGRAPHER"), SHOOT, "CANCELLED", REQ)).toEqual({ ok: false, code: "forbidden" });
    expect(await advanceShoot(deps, actorOf("PRODUCER"), SHOOT, "CANCELLED", REQ)).toEqual({ ok: true, status: "CANCELLED" });
    expect(deps.store.advanceShoot).toHaveBeenCalledTimes(1);
  });

  it("Seleccionada sem favorita: explica o que falta", async () => {
    const deps = depsWith(fakeStore({ shootFacts: vi.fn(async () => shoot({ status: "CAPTURED" })) }));
    expect(await advanceShoot(deps, actorOf("CONTENT_MANAGER", "user-PHOTOGRAPHER"), SHOOT, "SELECTED", REQ)).toMatchObject({ ok: false, code: "invalid", message: expect.stringMatching(/favorita/) });
  });

  it("marcar a shot list: linha que não existe é conflito; sessão cancelada não muda", async () => {
    const deps = depsWith(fakeStore());
    expect(await toggleShootItem(deps, actorOf("CONTENT_MANAGER", "user-PHOTOGRAPHER"), SHOOT, "shotList", "0", true)).toEqual({ ok: true });
    expect(deps.store.setShootList.mock.calls[0]![3]).toEqual([{ text: "Geral", done: true }]);
    expect(await toggleShootItem(deps, actorOf("CONTENT_MANAGER", "user-PHOTOGRAPHER"), SHOOT, "shotList", "5", true)).toEqual({ ok: false, code: "conflict" });
    expect(await toggleShootItem(deps, actorOf("CONTENT_MANAGER", "user-PHOTOGRAPHER"), SHOOT, "outra", "0", true)).toMatchObject({ ok: false, code: "invalid" });
    const cancelled = depsWith(fakeStore({ shootFacts: vi.fn(async () => shoot({ status: "CANCELLED" })) }));
    expect(await toggleShootItem(cancelled, actorOf("CONTENT_MANAGER", "user-PHOTOGRAPHER"), SHOOT, "shotList", "0", true)).toEqual({ ok: false, code: "conflict" });
  });

  it("ligar um ficheiro: o fotógrafo só os que enviou; o produtor, os do projecto", async () => {
    const deps = depsWith(fakeStore());
    await attachShootFile(deps, actorOf("CONTENT_MANAGER", "user-PHOTOGRAPHER"), SHOOT, "file_1234567");
    expect(deps.store.fileInProject.mock.calls[0]!.slice(1)).toEqual(["file_1234567", "proj_1234567", "user-PHOTOGRAPHER"]);
    await attachShootFile(deps, actorOf("PRODUCER"), SHOOT, "file_1234567");
    expect(deps.store.fileInProject.mock.calls[1]!.slice(1)).toEqual(["file_1234567", "proj_1234567", null]);
  });

  it("enviar para retoque só depois de seleccionada; para edição só com backup", async () => {
    const photo = depsWith(fakeStore({ shootFacts: vi.fn(async () => shoot({ status: "CAPTURED" })) }));
    expect(await sendShootToEdit(photo, actorOf("CONTENT_MANAGER", "user-PHOTOGRAPHER"), SHOOT, { editorId: "", format: "Galeria", due: "" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    const ready = depsWith(fakeStore({ shootFacts: vi.fn(async () => shoot({ status: "SELECTED", favorites: 1 })) }));
    expect(await sendShootToEdit(ready, actorOf("CONTENT_MANAGER", "user-PHOTOGRAPHER"), SHOOT, { editorId: "user-EDITOR", format: "Galeria", due: "2026-12-01" }, REQ)).toEqual({ ok: true, id: "job_new1234" });
    expect(ready.store.sendToEdit.mock.calls[0]![2]).toMatchObject({ title: "Retoque: Campanha", editor: { userId: "user-EDITOR" }, shootId: SHOOT });
    const video = depsWith(fakeStore({ shootFacts: vi.fn(async () => shoot({ kind: "VIDEO", status: "BACKED_UP", crewIds: ["user-VIDEOGRAPHER"] })) }));
    expect((await sendShootToEdit(video, actorOf("PRODUCER", "user-VIDEOGRAPHER"), SHOOT, { editorId: "", format: "Reels", due: "" }, REQ)).ok).toBe(true);
    expect(await sendShootToEdit(video, actorOf("PRODUCER", "user-VIDEOGRAPHER"), SHOOT, { editorId: "", format: "Reels", due: "2026-11-01" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
  });
});

describe("fila de edição (Produção e vídeo: toda a fila; âmbito «own» = ser o editor)", () => {
  it("o editor avança pelos passos; aprovar sem versão explica; com âmbito «own», outro não vê nem cancela", async () => {
    const deps = depsWith(fakeStore());
    expect(await advanceEdit(deps, actorOf("PRODUCER", "user-EDITOR"), JOB, "EDITING")).toEqual({ ok: true, status: "EDITING" });
    expect(await advanceEdit(deps, actorOf("PRODUCER", "user-EDITOR"), JOB, "APPROVED")).toEqual({ ok: false, code: "conflict" });
    // ADR-040: produtor, videógrafo e editor são o mesmo papel, com âmbito total na edição.
    expect(await advanceEdit(deps, actorOf("PRODUCER", "user-outro"), JOB, "EDITING")).toEqual({ ok: true, status: "EDITING" });
    expect(await advanceEdit(deps, actorOf("CONTENT_MANAGER", "user-outro"), JOB, "EDITING")).toEqual({ ok: false, code: "not_found" });
    const review = depsWith(fakeStore({ editJobFacts: vi.fn(async () => job({ status: "CLIENT_REVIEW" })) }));
    expect(await advanceEdit(review, actorOf("PRODUCER", "user-EDITOR"), JOB, "APPROVED")).toMatchObject({ ok: false, code: "invalid" });
    expect(await advanceEdit(review, actorOf("CONTENT_MANAGER", "user-EDITOR"), JOB, "CANCELLED")).toEqual({ ok: false, code: "forbidden" });
    expect(await advanceEdit(review, actorOf("PRODUCER", "user-EDITOR"), JOB, "CANCELLED")).toEqual({ ok: true, status: "CANCELLED" });
  });

  it("versões: ficheiro do editor; edição fechada não recebe; comentário com timecode", async () => {
    const deps = depsWith(fakeStore({ editJobFacts: vi.fn(async () => job({ status: "EDITING" })) }));
    expect(await addEditVersion(deps, actorOf("PRODUCER", "user-EDITOR"), JOB, { fileId: "file_1234567", note: "V1" })).toEqual({ ok: true, number: 1 });
    // Produção e vídeo lê todos os ficheiros do projecto; com âmbito «own», só os que a pessoa enviou.
    expect(deps.store.fileInProject.mock.calls[0]![3]).toBeNull();
    expect(await addEditVersion(deps, actorOf("CONTENT_MANAGER", "user-EDITOR"), JOB, { fileId: "file_1234567", note: "V1" })).toEqual({ ok: true, number: 1 });
    expect(deps.store.fileInProject.mock.calls[1]![3]).toBe("user-EDITOR");
    const closed = depsWith(fakeStore({ editJobFacts: vi.fn(async () => job({ status: "APPROVED", versions: 1 })) }));
    expect(await addEditVersion(closed, actorOf("PRODUCER", "user-EDITOR"), JOB, { fileId: "file_1234567", note: "" })).toEqual({ ok: false, code: "conflict" });
    expect(await commentVersion(deps, actorOf("PRODUCER"), "ver_1234567", { timecode: "01:23", text: "Cortar" })).toEqual({ ok: true });
    expect(deps.store.addComment.mock.calls[0]!.slice(1)).toEqual(["ver_1234567", 83_000, "Cortar"]);
    expect(await commentVersion(deps, actorOf("PRODUCER"), "ver_1234567", { timecode: "99", text: "Cortar" })).toMatchObject({ ok: false, code: "invalid" });
  });

  it("enviar ao conteúdo só aprovada; a produção põe trabalho na fila, a fotografia e conteúdo não", async () => {
    const deps = depsWith(fakeStore({ editJobFacts: vi.fn(async () => job({ status: "APPROVED", versions: 2 })) }));
    expect(await sendApprovedToContent(deps, actorOf("PRODUCER", "user-EDITOR"), JOB)).toEqual({ ok: true, notified: 1 });
    const open = depsWith(fakeStore());
    expect(await sendApprovedToContent(open, actorOf("PRODUCER", "user-EDITOR"), JOB)).toMatchObject({ ok: false, code: "invalid" });
    const raw = { projectId: "proj_1234567", title: "Spot 30 s", format: "16:9", priority: "HIGH" as const, due: "", editorId: "user-EDITOR" };
    expect(await createEditJob(open, actorOf("CONTENT_MANAGER", "user-PHOTOGRAPHER"), raw, REQ)).toEqual({ ok: false, code: "forbidden" });
    expect(await createEditJob(open, actorOf("PRODUCER"), raw, REQ)).toEqual({ ok: true, id: "job_new1234" });
    expect(await createEditJob(open, actorOf("PRODUCER"), { ...raw, editorId: "user-PHOTOGRAPHER" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
  });
});

describe("equipamento", () => {
  it("o fotógrafo pede (período até 30 dias); o administrador decide, nunca o próprio; recusar leva motivo", async () => {
    const deps = depsWith(fakeStore());
    const raw = { description: "Tripé", resourceId: "res_camera1", shootId: "", from: "2026-11-28T09:00", until: "2026-11-28T18:00" };
    expect(await requestEquipment(deps, actorOf("CONTENT_MANAGER", "user-PHOTOGRAPHER"), raw)).toEqual({ ok: true, notified: 1 });
    expect(await requestEquipment(deps, actorOf("CONTENT_MANAGER", "user-PHOTOGRAPHER"), { ...raw, until: "2027-01-28T18:00" })).toMatchObject({ ok: false, code: "invalid" });
    expect(await requestEquipment(deps, actorOf("FINANCE_MANAGER", "user-SALES"), raw)).toEqual({ ok: false, code: "forbidden" });

    expect(await decideEquipmentRequest(deps, actorOf("CONTENT_MANAGER", "user-PHOTOGRAPHER"), "req_1234567", { decision: "approve", note: "" }, REQ)).toEqual({ ok: false, code: "forbidden" });
    expect(await decideEquipmentRequest(deps, actorOf("ADMIN"), "req_1234567", { decision: "reject", note: "" }, REQ)).toMatchObject({ ok: false, code: "invalid" });
    expect(await decideEquipmentRequest(deps, actorOf("ADMIN"), "req_1234567", { decision: "approve", note: "" }, REQ)).toEqual({ ok: true, decision: "approve" });
    expect(await decideEquipmentRequest(deps, actorOf("CONTENT_MANAGER", "user-PHOTOGRAPHER"), "req_1234567", { decision: "approve", note: "" }, REQ)).toEqual({ ok: false, code: "forbidden" });
    const own = depsWith(fakeStore({ requestFacts: vi.fn(async () => ({ id: "req_1234567", requesterId: "user-ADMIN", status: "PENDING" as const, shootId: null, resourceId: null, description: "x" })) }));
    expect(await decideEquipmentRequest(own, actorOf("ADMIN"), "req_1234567", { decision: "approve", note: "" }, REQ)).toEqual({ ok: false, code: "own" });
  });
});

describe("orçamento de produção (ADR-035 P5)", () => {
  it("define-o quem tem production:budget e finance:amounts (titular, financeiro); o produtor só o vê", async () => {
    for (const role of ["OWNER", "FINANCE_MANAGER"] as const) {
      const deps = depsWith(fakeStore());
      expect(await setProductionBudget(deps, actorOf(role), "proj_1234567", "250 000", REQ), role).toEqual({ ok: true });
      expect(deps.store.setBudget.mock.calls[0]![2]).toBe(25_000_000n);
    }
    for (const role of ["PRODUCER", "ADMIN", "CONTENT_MANAGER"] as const) {
      expect(await setProductionBudget(depsWith(fakeStore()), actorOf(role), "proj_1234567", "1", REQ), role).toEqual({ ok: false, code: "forbidden" });
    }
    expect(await setProductionBudget(depsWith(fakeStore()), actorOf("OWNER"), "proj_1234567", "abc", REQ)).toMatchObject({ ok: false, code: "invalid" });
  });

  it("a vista dos projectos: com orçamento para o produtor; sem valores para o administrador; nada para o fotógrafo", async () => {
    const deps = depsWith(fakeStore());
    expect(await loadProductionProjects(deps, actorOf("PRODUCER"))).toMatchObject({ canSeeBudget: true });
    expect(deps.store.projects.mock.calls[0]![1]).toBe(true);
    expect(await loadProductionProjects(deps, actorOf("ADMIN"))).toMatchObject({ canSeeBudget: false });
    expect(deps.store.projects.mock.calls[1]![1]).toBe(false);
    expect(await loadProductionProjects(deps, actorOf("CONTENT_MANAGER", "user-PHOTOGRAPHER"))).toEqual({ projects: null, canSeeBudget: false });
  });
});

describe("leituras por papel", () => {
  it("o fotógrafo vê as sessões da sua equipa; o produtor todas; o comercial nenhuma", async () => {
    const deps = depsWith(fakeStore());
    await loadShoots(deps, actorOf("CONTENT_MANAGER", "user-PHOTOGRAPHER"));
    expect(deps.store.shoots.mock.calls[0]![1]).toMatchObject({ crewOf: "user-PHOTOGRAPHER", from: new Date("2026-11-24T23:00:00Z") });
    await loadShoots(deps, actorOf("PRODUCER"));
    expect(deps.store.shoots.mock.calls[1]![1]).toMatchObject({ crewOf: null });
    expect(await loadShoots(deps, actorOf("FINANCE_MANAGER", "user-SALES"))).toBeNull();
    await loadEditQueue(deps, actorOf("PRODUCER", "user-EDITOR"));
    expect(deps.store.editJobs.mock.calls[0]![1]).toMatchObject({ editorOf: null });
    await loadEditQueue(deps, actorOf("CONTENT_MANAGER", "user-PHOTOGRAPHER"));
    expect(deps.store.editJobs.mock.calls[1]![1]).toMatchObject({ editorOf: "user-PHOTOGRAPHER" });
    expect(await loadShootForm(deps, actorOf("CONTENT_MANAGER", "user-PHOTOGRAPHER"))).toBeNull();
    expect(await loadShootForm(deps, actorOf("PRODUCER"))).toMatchObject({ projects: [{ id: "proj_1234567" }] });
  });
});

describe("registo de horas (time:log)", () => {
  const workStore = (over: Partial<WorkStore> = {}) => ({ logTime: vi.fn<WorkStore["logTime"]>(async () => "ok"), ...over }) as unknown as WorkStore & { logTime: ReturnType<typeof vi.fn> };
  const wdeps = (store: WorkStore, allowed = true): WorkDeps => ({ store, limiter: { hit: vi.fn(async () => ({ allowed, retryAfterSeconds: 30 })) }, clock: { now: () => NOW } });

  it("o colaborador regista as suas: dia e duração validados antes da base", async () => {
    const store = workStore();
    expect(await logTime(wdeps(store), actorOf("CONTENT_MANAGER", "user-STAFF"), { day: "2026-11-26", duration: "1h30", description: "Cenário" })).toEqual({ ok: true, minutes: 90 });
    expect(store.logTime).toHaveBeenCalledWith(actorOf("CONTENT_MANAGER", "user-STAFF"), { workedOn: new Date("2026-11-26T00:00:00Z"), minutes: 90, description: "Cenário" });
    expect(await logTime(wdeps(store), actorOf("CONTENT_MANAGER", "user-STAFF"), { day: "2026-11-27", duration: "1h", description: "" })).toMatchObject({ ok: false, code: "invalid" });
    expect(await logTime(wdeps(store), actorOf("CONTENT_MANAGER", "user-STAFF"), { day: "2026-11-26", duration: "30h", description: "" })).toMatchObject({ ok: false, code: "invalid" });
    expect(await logTime(wdeps(store), actorOf("CONTENT_MANAGER", "user-STAFF"), { day: "2026-11-26", duration: "1h", description: "<b>" })).toMatchObject({ ok: false, code: "invalid" });
    expect(store.logTime).toHaveBeenCalledTimes(1);
  });

  it("passar das 24 h num dia: a base recusa e a pessoa percebe porquê; sem time:log, proibido", async () => {
    const store = workStore({ logTime: vi.fn(async () => "over_day" as const) });
    expect(await logTime(wdeps(store), actorOf("CONTENT_MANAGER", "user-STAFF"), { day: "2026-11-26", duration: "2h", description: "" })).toMatchObject({ ok: false, code: "invalid", message: expect.stringMatching(/24 horas/) });
    expect(await logTime(wdeps(workStore(), false), actorOf("CONTENT_MANAGER", "user-STAFF"), { day: "2026-11-26", duration: "2h", description: "" })).toMatchObject({ ok: false, code: "rate_limited" });
    const noTime: Actor = { ...actorOf("CONTENT_MANAGER", "user-STAFF"), role: "CLIENT" as never };
    expect(await logTime(wdeps(workStore()), noTime, { day: "2026-11-26", duration: "2h", description: "" })).toEqual({ ok: false, code: "forbidden" });
  });
});
