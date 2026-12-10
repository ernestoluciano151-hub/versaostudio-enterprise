// Moldura do backoffice (ADR-034, Fase 1): menu lateral por permissões, página activa, iniciais, barra de topo.
// O menu tem de mostrar exactamente o que o menu do topo mostrava antes, papel a papel.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SupervisionBanner } from "@/app/admin/_components/panel/SupervisionBanner";
import { AdminShell } from "@/app/admin/_components/shell/AdminShell";
import { luandaTime } from "@/app/admin/_components/shell/LuandaClock";
import { initials } from "@/app/admin/_lib/initials";
import { buildNav, hoursPath, type NavSection } from "@/app/admin/_lib/nav";
import { isActive } from "@/app/admin/_lib/nav-active";
import { canSeeDeletions } from "@/application/governance/deletions";
import { scopeOf } from "@/domain/identity/authorization";
import { STAFF_ROLES } from "@/domain/identity/permissions";
import { FLOW_PATH, panelPath } from "@/domain/panels/access";

const hrefs = (sections: readonly NavSection[]) => sections.flatMap((s) => s.items.map((i) => i.href));

describe("menu lateral por permissões", () => {
  // «Início» passou a ser o painel do papel (ADR-034, Fase 3); o resto é o menu anterior, entrada a entrada, mais o
  // «Registo de horas» de quem tem time:log (ADR-035 P7) e o Mapa de Fluxo de quem supervisiona (ADR-037).
  it.each(STAFF_ROLES)("%s vê as mesmas entradas que o menu anterior, com «Início» no seu painel e o registo de horas", (role) => {
    const actor = { role, grants: [] };
    const see = canSeeDeletions(actor);
    const expected = [
      panelPath(role),
      // ADR-048: a caixa de atendimento, a quem tem conversation:read (todos os papéis da equipa, com 🔒 fora do titular e do administrador).
      ...(scopeOf(actor, "conversation:read") ? ["/admin/atendimento"] : []),
      ...(scopeOf(actor, "lead:read") ? ["/admin/leads"] : []),
      // ADR-041: os clientes, a quem tem client:read de âmbito total.
      ...(scopeOf(actor, "client:read") === "all" ? ["/admin/clientes"] : []),
      // ADR-046: os pedidos de pagamento, a quem tem payment:read de âmbito total (titular e Financeiro e comercial).
      ...(scopeOf(actor, "payment:read") === "all" ? ["/admin/pagamentos"] : []),
      // Fase 8 (ADR-037 F6): o Mapa de Fluxo, a quem supervisiona.
      ...(scopeOf(actor, "panel:supervise") ? [FLOW_PATH] : []),
      ...(scopeOf(actor, "file:read") || scopeOf(actor, "file:upload") ? ["/admin/ficheiros"] : []),
      ...(scopeOf(actor, "deliverable:read") ? ["/admin/entregaveis"] : []),
      ...(scopeOf(actor, "time:log") ? [hoursPath(role)] : []),
      ...(scopeOf(actor, "user:read") ? ["/admin/equipa"] : []),
      ...(scopeOf(actor, "org:read") ? ["/admin/armazenamento"] : []),
      ...(see ? ["/admin/autorizacoes"] : []),
      "/admin/conta",
    ];
    expect(hrefs(buildNav(actor, { canSeeDeletions: see, pendingDeletions: 0 }))).toEqual(expected);
  });

  it("uma concessão pontual acrescenta a entrada", () => {
    const without = hrefs(buildNav({ role: "CONTENT_MANAGER", grants: [] }, { canSeeDeletions: false, pendingDeletions: 0 }));
    const withGrant = hrefs(buildNav({ role: "CONTENT_MANAGER", grants: ["org:read"] }, { canSeeDeletions: false, pendingDeletions: 0 }));
    expect(without).not.toContain("/admin/armazenamento");
    expect(withGrant).toContain("/admin/armazenamento");
  });

  it("«Pagamentos» só para o titular e o Financeiro e comercial (ADR-046)", () => {
    const shown = STAFF_ROLES.filter((role) => hrefs(buildNav({ role, grants: [] }, { canSeeDeletions: false, pendingDeletions: 0 })).includes("/admin/pagamentos"));
    expect(shown).toEqual(["OWNER", "FINANCE_MANAGER"]);
  });

  it("secções sem entradas não aparecem", () => {
    const sections = buildNav({ role: "CONTENT_MANAGER", grants: [] }, { canSeeDeletions: false, pendingDeletions: 0 });
    expect(sections.every((s) => s.items.length > 0)).toBe(true);
  });

  it("ADR-048: «Atendimento» para toda a equipa, com o número das conversas por ler só quando há", () => {
    const find = (n?: number) => buildNav({ role: "PRODUCER", grants: [] }, { canSeeDeletions: false, pendingDeletions: 0, unreadConversations: n })
      .flatMap((s) => s.items).find((i) => i.href === "/admin/atendimento");
    expect(find()).toMatchObject({ label: "Atendimento", icon: "chat" });
    expect(find()?.badge).toBeUndefined();
    expect(find(0)?.badge).toBeUndefined();
    expect(find(1)).toMatchObject({ badge: 1, badgeLabel: "1 conversa por ler" });
    expect(find(4)).toMatchObject({ badge: 4, badgeLabel: "4 conversas por ler" });
    expect(STAFF_ROLES.every((role) => hrefs(buildNav({ role, grants: [] }, { canSeeDeletions: false, pendingDeletions: 0 })).includes("/admin/atendimento"))).toBe(true);
  });

  it("o número de autorizações pendentes só aparece quando há", () => {
    const find = (n: number) => buildNav({ role: "OWNER", grants: [] }, { canSeeDeletions: true, pendingDeletions: n })
      .flatMap((s) => s.items).find((i) => i.href === "/admin/autorizacoes");
    expect(find(0)?.badge).toBeUndefined();
    expect(find(3)).toMatchObject({ badge: 3, badgeLabel: "3 à espera" });
  });
});

describe("registo de horas no menu", () => {
  it("cada papel vai ao «O meu trabalho» do seu painel (ADR-040: todos os painéis têm separadores)", () => {
    expect(hoursPath("CONTENT_MANAGER")).toBe("/admin/painel/conteudo?vista=trabalho#horas");
    expect(hoursPath("PRODUCER")).toBe("/admin/painel/produtor?vista=trabalho#horas");
    expect(hoursPath("FINANCE_MANAGER")).toBe("/admin/painel/financeiro?vista=trabalho#horas");
    expect(hrefs(buildNav({ role: "CONTENT_MANAGER", grants: [] }, { canSeeDeletions: false, pendingDeletions: 0 }))).toContain("/admin/painel/conteudo?vista=trabalho#horas");
  });
});

describe("página activa", () => {
  it("«Início» só na própria página", () => {
    expect(isActive("/admin", { href: "/admin", exact: true })).toBe(true);
    expect(isActive("/admin/", { href: "/admin", exact: true })).toBe(true);
    expect(isActive("/admin/leads", { href: "/admin", exact: true })).toBe(false);
  });
  it("as outras também nas subpáginas, mas não em prefixos parecidos", () => {
    expect(isActive("/admin/ficheiros/abc", { href: "/admin/ficheiros" })).toBe(true);
    expect(isActive("/admin/ficheiros-x", { href: "/admin/ficheiros" })).toBe(false);
  });
});

describe("iniciais do avatar", () => {
  it.each([
    ["Ana Costa", "AC"],
    ["ângela maria da silva", "ÂS"],
    ["Mauro", "M"],
    ["  ", "?"],
  ])("%s → %s", (name, expected) => expect(initials(name)).toBe(expected));
});

describe("hora de Luanda", () => {
  it("WAT (UTC+1), 24 h", () => {
    expect(luandaTime(new Date("2026-11-25T23:30:00Z"))).toBe("00:30");
    expect(luandaTime(new Date("2026-11-25T13:05:00Z"))).toBe("14:05");
  });
});

describe("moldura", () => {
  const html = renderToStaticMarkup(
    AdminShell({
      sections: buildNav({ role: "OWNER", grants: [] }, { canSeeDeletions: true, pendingDeletions: 2 }),
      organizationName: "Organização",
      user: { name: "Ana Costa", roleLabel: "Titular" },
      signOut: createElement("button", { type: "submit" }, "Sair"),
      children: createElement("p", null, "conteúdo"),
    }),
  );

  it("tem o salto para o conteúdo, o menu com nome e a gaveta sem JavaScript (details)", () => {
    expect(html).toContain('href="#conteudo"');
    expect(html).toContain('id="conteudo"');
    expect(html).toContain('aria-label="Menu principal"');
    expect(html).toMatch(/<details[^>]*>\s*<summary aria-label="Menu"/);
  });

  it("mostra o nome, o papel e as iniciais; o número pendente tem texto para leitores de ecrã", () => {
    expect(html).toContain("Ana Costa");
    expect(html).toContain("Titular");
    expect(html).toContain(">AC<");
    expect(html).toContain("2 à espera");
  });

  it("a barra de topo não usa backdrop-filter (prendia a gaveta à altura da barra)", () => {
    const header = /<header[^>]*class="([^"]*)"/.exec(html)?.[1] ?? "";
    expect(header).not.toMatch(/backdrop-blur/);
  });

  it("o layout do painel usa a moldura, o menu por permissões e mantém o «Sair»", () => {
    const src = readFileSync("src/app/admin/(painel)/layout.tsx", "utf8");
    expect(src).toContain("requireStaff()");
    expect(src).toContain("buildNav(actor");
    expect(src).toContain("<AdminShell");
    expect(src).toContain("signOutAction");
    expect(src).toContain("countPendingDeletions");
  });
});

describe("supervisão (ADR-034, Fase 3)", () => {
  it("a faixa diz quem se vê, que é só leitura, se os valores estão escondidos, e o caminho de volta", () => {
    const html = renderToStaticMarkup(SupervisionBanner({ name: "Ana Costa", roleLabel: "Editor", ownPanelHref: "/admin/painel/admin", financeHidden: true }));
    expect(html).toContain('role="status"');
    expect(html).toContain("A ver como: Ana Costa");
    expect(html).toContain("Só leitura");
    expect(html).toContain("Os valores financeiros não aparecem.");
    expect(html).toContain('href="/admin/painel/admin"');
    const owner = renderToStaticMarkup(SupervisionBanner({ name: "Ana Costa", roleLabel: "Editor", ownPanelHref: "/admin/painel/titular", financeHidden: false }));
    expect(owner).not.toContain("valores financeiros");
  });

  it("a página do painel decide pelo domínio e usa forbidden() e notFound()", () => {
    const src = readFileSync("src/app/admin/(painel)/painel/[papel]/page.tsx", "utf8");
    expect(src).toContain("openPanel(panelDeps(), actor, papel, membro");
    expect(src).toMatch(/case "forbidden": forbidden\(\);/);
    expect(src).toMatch(/case "not_found": notFound\(\);/);
    expect(readFileSync("next.config.ts", "utf8")).toContain("authInterrupts: true");
    expect(readFileSync("src/app/admin/(painel)/page.tsx", "utf8")).toContain("redirect(panelPath(actor.role");
  });
});
