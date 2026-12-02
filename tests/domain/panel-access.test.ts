// Acesso aos painéis da equipa (ADR-034, Fase 3): papel a papel, cada membro abre só o seu painel; o OWNER e o
// ADMIN abrem o de outro em supervisão, só de leitura; os valores dependem de quem vê (D2). O painel do titular
// fica fora da supervisão: é ele quem supervisiona todos (ADR-039).
import { describe, expect, it, vi } from "vitest";
import { openPanel, SUPERVISION_AUDIT_WINDOW_MS, type PanelMemberRow, type PanelStore } from "@/application/panels/open-panel";
import type { Actor } from "@/domain/identity/authorization";
import { STAFF_ROLES, type StaffRole } from "@/domain/identity/permissions";
import { PANEL_SLUG, RETIRED_PANEL_SLUG, decidePanelAccess, isSupervisable, legacyPanelPath, panelPath, roleOfPanel } from "@/domain/panels/access";

const viewer = (role: StaffRole | "CLIENT", grants: Actor["grants"] = []) => ({ userId: `viewer-${role}`, role, grants });
const SUPERVISORS: readonly StaffRole[] = ["OWNER", "ADMIN"];
const member = (role: StaffRole, over: Partial<PanelMemberRow> = {}) => ({ userId: `member-${role}`, role, isActive: true, ...over });

describe("rotas", () => {
  it("um painel por papel da equipa, com endereço próprio e reversível", () => {
    expect(Object.keys(PANEL_SLUG).sort()).toEqual([...STAFF_ROLES].sort());
    expect(new Set(Object.values(PANEL_SLUG)).size).toBe(STAFF_ROLES.length);
    for (const role of STAFF_ROLES) expect(roleOfPanel(PANEL_SLUG[role])).toBe(role);
    expect(panelPath("OWNER")).toBe("/admin/painel/titular");
    expect(panelPath("CONTENT_MANAGER", "abc_123-xyz")).toBe("/admin/painel/conteudo?membro=abc_123-xyz");
    expect(roleOfPanel("fluxo")).toBeNull();
    expect(roleOfPanel("__proto__")).toBeNull();
  });

  it("ADR-040: cinco painéis da equipa; os endereços antigos não são painéis", () => {
    expect(PANEL_SLUG).toEqual({ OWNER: "titular", ADMIN: "admin", FINANCE_MANAGER: "financeiro", PRODUCER: "produtor", CONTENT_MANAGER: "conteudo" });
    for (const old of ["fotografo", "colaborador", "videografo", "editor", "comercial"]) expect(roleOfPanel(old), old).toBeNull();
  });
});

describe("endereços antigos (ADR-040 D4)", () => {
  it("cada painel retirado leva ao painel do papel unificado", () => {
    expect(RETIRED_PANEL_SLUG).toEqual({ fotografo: "CONTENT_MANAGER", colaborador: "CONTENT_MANAGER", videografo: "PRODUCER", editor: "PRODUCER", comercial: "FINANCE_MANAGER" });
    expect(legacyPanelPath("fotografo", undefined)).toBe("/admin/painel/conteudo");
    expect(legacyPanelPath("colaborador", undefined)).toBe("/admin/painel/conteudo");
    expect(legacyPanelPath("videografo", undefined)).toBe("/admin/painel/produtor");
    expect(legacyPanelPath("editor", "abc_123-xyz")).toBe("/admin/painel/produtor?membro=abc_123-xyz");
    expect(legacyPanelPath("comercial", undefined)).toBe("/admin/painel/financeiro");
    for (const slug of ["produtor", "fluxo", "__proto__", "constructor", "toString", ""]) expect(legacyPanelPath(slug, undefined), slug).toBeNull();
  });

  it("o destino não depende de o membro existir (não revela quem existe), e quem decide é o painel novo", () => {
    for (const v of STAFF_ROLES) {
      const found = decidePanelAccess(viewer(v), "comercial", member("FINANCE_MANAGER"));
      const missing = decidePanelAccess(viewer(v), "comercial", null);
      expect(found).toEqual({ kind: "redirect", to: "/admin/painel/financeiro" });
      expect(missing).toEqual(found);
    }
    expect(decidePanelAccess(viewer("CLIENT"), "fotografo", undefined)).toEqual({ kind: "redirect", to: "/admin/painel/conteudo" });
  });
});

describe("sem membro no endereço: papel × painel", () => {
  for (const v of STAFF_ROLES) {
    it(`${v}: abre o seu; ${SUPERVISORS.includes(v) ? "escolhe quem ver nos outros, menos no do titular" : "403 nos outros"}`, () => {
      for (const p of STAFF_ROLES) {
        const access = decidePanelAccess(viewer(v), PANEL_SLUG[p], undefined);
        if (p === v) expect(access.kind).toBe("own");
        else expect(access).toEqual(SUPERVISORS.includes(v) && p !== "OWNER" ? { kind: "choose", role: p } : { kind: "forbidden" });
      }
    });
  }

  it("valores no próprio painel: OWNER e FINANCE_MANAGER; mais ninguém", () => {
    const withFinance = STAFF_ROLES.filter((r) => {
      const a = decidePanelAccess(viewer(r), PANEL_SLUG[r], undefined);
      return a.kind === "own" && a.showFinance;
    });
    expect(withFinance.sort()).toEqual(["FINANCE_MANAGER", "OWNER"]);
  });

  it("painel que não existe: 404; cliente: 403", () => {
    expect(decidePanelAccess(viewer("OWNER"), "fluxo", undefined)).toEqual({ kind: "not_found" });
    expect(decidePanelAccess(viewer("OWNER"), "TITULAR", undefined)).toEqual({ kind: "not_found" });
    expect(decidePanelAccess(viewer("CLIENT"), "titular", undefined)).toEqual({ kind: "forbidden" });
  });
});

describe("supervisão", () => {
  it("OWNER vê qualquer membro com os valores; ADMIN vê qualquer membro sem os valores", () => {
    for (const p of STAFF_ROLES.filter((r) => r !== "OWNER")) {
      expect(decidePanelAccess(viewer("OWNER"), PANEL_SLUG[p], member(p))).toEqual({ kind: "supervise", role: p, subjectUserId: `member-${p}`, showFinance: true });
      expect(decidePanelAccess(viewer("ADMIN"), PANEL_SLUG[p], member(p))).toEqual({ kind: "supervise", role: p, subjectUserId: `member-${p}`, showFinance: false });
    }
  });

  it("ninguém supervisiona o titular: nem o administrador, nem outro titular, nem com a supervisão concedida (ADR-039)", () => {
    const owner = member("OWNER");
    for (const v of STAFF_ROLES.filter((r) => r !== "OWNER")) {
      expect(decidePanelAccess(viewer(v), "titular", owner), v).toEqual({ kind: "forbidden" });
      expect(decidePanelAccess(viewer(v, ["panel:supervise"]), "titular", owner), `${v} com a supervisão`).toEqual({ kind: "forbidden" });
      expect(decidePanelAccess(viewer(v, ["panel:supervise"]), "titular", undefined), `${v} sem membro`).toEqual({ kind: "forbidden" });
    }
    expect(decidePanelAccess(viewer("OWNER"), "titular", owner)).toEqual({ kind: "forbidden" });
    // Pedido pelo painel errado, o titular não leva ao seu: continua a ser 403.
    expect(decidePanelAccess(viewer("ADMIN"), "produtor", owner)).toEqual({ kind: "forbidden" });
    expect(isSupervisable("OWNER")).toBe(false);
    for (const r of STAFF_ROLES.filter((x) => x !== "OWNER")) expect(isSupervisable(r)).toBe(true);
  });

  it("os outros papéis: 403, exista o membro ou não (não revela quem existe)", () => {
    for (const v of STAFF_ROLES.filter((r) => !SUPERVISORS.includes(r))) {
      const other = STAFF_ROLES.find((r) => r !== v && r !== "OWNER")!;
      expect(decidePanelAccess(viewer(v), PANEL_SLUG[other], member(other))).toEqual({ kind: "forbidden" });
      expect(decidePanelAccess(viewer(v), PANEL_SLUG[other], null)).toEqual({ kind: "forbidden" });
      // Mesmo um colega do mesmo papel: o painel é de cada um.
      expect(decidePanelAccess(viewer(v), PANEL_SLUG[v], member(v))).toEqual({ kind: "forbidden" });
    }
  });

  it("com a supervisão concedida, quem não tem valores continua sem os ver", () => {
    const a = decidePanelAccess(viewer("CONTENT_MANAGER", ["panel:supervise"]), "produtor", member("PRODUCER"));
    expect(a).toMatchObject({ kind: "supervise", showFinance: false });
  });

  it("a própria pessoa no endereço volta ao seu painel", () => {
    const self = { userId: "viewer-PRODUCER", role: "PRODUCER" as const, isActive: true };
    expect(decidePanelAccess(viewer("PRODUCER"), "produtor", self)).toEqual({ kind: "redirect", to: "/admin/painel/produtor" });
  });

  it("membro noutro painel: leva ao painel certo; inexistente ou desactivado: 404", () => {
    expect(decidePanelAccess(viewer("OWNER"), "produtor", member("CONTENT_MANAGER"))).toEqual({ kind: "redirect", to: "/admin/painel/conteudo?membro=member-CONTENT_MANAGER" });
    expect(decidePanelAccess(viewer("OWNER"), "produtor", null)).toEqual({ kind: "not_found" });
    expect(decidePanelAccess(viewer("ADMIN"), "produtor", member("PRODUCER", { isActive: false }))).toEqual({ kind: "not_found" });
  });
});

describe("caso de uso", () => {
  const actor: Actor = { userId: "owner-1", organizationId: "org-1", role: "OWNER", grants: [] };
  const now = new Date("2026-11-25T20:00:00Z");
  const subject: PanelMemberRow = { userId: "member-staff-1", name: "João Apoio", role: "CONTENT_MANAGER", isActive: true };
  const request = { ip: "10.0.0.1", userAgent: "teste" };
  const store = (found: PanelMemberRow | null = subject) => ({
    findMember: vi.fn<PanelStore["findMember"]>(async () => found),
    listActiveMembers: vi.fn<PanelStore["listActiveMembers"]>(async () => [subject]),
    recordSupervision: vi.fn<PanelStore["recordSupervision"]>(async () => true),
  });

  it("supervisão: regista quem vê e quem é visto, com a janela de meia hora", async () => {
    const panels = store();
    const view = await openPanel({ panels, clock: { now: () => now } }, actor, "conteudo", subject.userId, request);
    expect(view).toEqual({ kind: "supervise", role: "CONTENT_MANAGER", subject, showFinance: true });
    expect(panels.recordSupervision).toHaveBeenCalledWith(actor, subject, "conteudo", new Date(now.getTime() - SUPERVISION_AUDIT_WINDOW_MS), request);
  });

  it("o próprio painel e a escolha não ficam registados como supervisão", async () => {
    const panels = store();
    expect((await openPanel({ panels, clock: { now: () => now } }, actor, "titular", undefined, request)).kind).toBe("own");
    expect(await openPanel({ panels, clock: { now: () => now } }, actor, "conteudo", undefined, request)).toEqual({ kind: "choose", role: "CONTENT_MANAGER", members: [subject] });
    expect(panels.recordSupervision).not.toHaveBeenCalled();
  });

  it("um identificador com outro formato nem chega à base", async () => {
    const panels = store();
    for (const bad of ["", "x", "a'; DROP TABLE x;--", "../../etc", "a".repeat(65)]) {
      expect((await openPanel({ panels, clock: { now: () => now } }, actor, "conteudo", bad, request)).kind).toBe("not_found");
    }
    expect(panels.findMember).not.toHaveBeenCalled();
  });

  it("sem supervisão: 403 e nada registado", async () => {
    const panels = store();
    const staff: Actor = { ...actor, userId: "staff-2", role: "CONTENT_MANAGER" };
    expect((await openPanel({ panels, clock: { now: () => now } }, staff, "conteudo", subject.userId, request)).kind).toBe("forbidden");
    expect(panels.recordSupervision).not.toHaveBeenCalled();
  });

  it("endereço antigo: redirecciona com o membro tal como veio, sem o procurar nem registar nada (ADR-040)", async () => {
    const panels = store();
    const staff: Actor = { ...actor, userId: "staff-2", role: "CONTENT_MANAGER" };
    for (const who of [actor, staff]) {
      expect(await openPanel({ panels, clock: { now: () => now } }, who, "colaborador", subject.userId, request)).toEqual({ kind: "redirect", to: `/admin/painel/conteudo?membro=${subject.userId}` });
      expect(await openPanel({ panels, clock: { now: () => now } }, who, "comercial", undefined, request)).toEqual({ kind: "redirect", to: "/admin/painel/financeiro" });
    }
    expect(panels.findMember).not.toHaveBeenCalled();
    expect(panels.recordSupervision).not.toHaveBeenCalled();
  });
});
