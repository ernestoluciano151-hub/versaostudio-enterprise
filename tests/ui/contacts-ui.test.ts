// Contactos na interface (ADR-044): o HTML que sai do servidor nas páginas públicas não leva endereços nem
// «mailto:» (só o geral@), a ligação montada no browser leva o assunto, e as áreas com sessão usam a ligação
// directa. A caixa da direcção só aparece ao próprio Titular.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CtaBlock, TeamMailLink } from "@/app/(public)/_components/sections";
import { SiteFooter } from "@/app/(public)/_components/site-chrome";
import { AreaMailboxes, MemberHeader } from "@/app/admin/_components/panel/member";
import { ContactHint } from "@/app/cliente/(area)/_components/ContactHint";
import { PortalShell } from "@/app/cliente/_components/PortalShell";
import { EmailView, ObfuscatedEmail } from "@/components/contact/ObfuscatedEmail";
import { DEPARTMENTS, EMAIL_DOMAIN, SERVICE_CONTACTS, STUDIO_BOOKING } from "@/domain/content/contacts";
import { panelMailboxes } from "@/domain/panels/mailboxes";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const at = (user: string) => `${user}@${EMAIL_DOMAIN}`;
const NOW = new Date("2026-12-01T12:00:00Z");

describe("e-mail das páginas públicas", () => {
  it("antes do JavaScript: texto que se lê, sem endereço e sem ligação", () => {
    const out = html(createElement(EmailView, { ready: false, mailbox: "suporte", subject: "Pedido de suporte - Site" }));
    expect(out).toContain("suporte (arroba) versaodigitallda.com");
    expect(out).not.toContain("@");
    expect(out).not.toContain("mailto:");
    expect(out).not.toContain("<a");
  });

  it("depois: a ligação com o assunto escrito e o endereço à vista", () => {
    const out = html(createElement(EmailView, { ready: true, mailbox: "suporte", subject: "Pedido de suporte - Site" }));
    expect(out).toContain(`href="mailto:${at("suporte")}?subject=Pedido%20de%20suporte%20-%20Site"`);
    expect(out).toContain(`>${at("suporte")}<`);
  });

  it("com rótulo, o texto do botão vem antes do endereço nos dois estados", () => {
    const pending = html(createElement(EmailView, { ready: false, mailbox: "studio", label: "Reservar estúdio" }));
    const ready = html(createElement(EmailView, { ready: true, mailbox: "studio", label: "Reservar estúdio" }));
    expect(pending).toMatch(/Reservar estúdio: <\/span><span[^>]*>studio \(arroba\)/);
    expect(ready).toMatch(new RegExp(`Reservar estúdio: </span><span[^>]*>${at("studio")}`));
    expect(ready).toContain(`href="mailto:${at("studio")}"`);
  });

  it("o que o servidor envia é sempre o estado de antes", () => {
    for (const d of DEPARTMENTS) {
      const out = html(createElement(ObfuscatedEmail, { mailbox: d.mailbox, subject: d.subject }));
      expect(out, d.title).toContain("(arroba)");
      expect(out, d.title).not.toMatch(/@|mailto:/);
    }
  });
});

describe("rodapé", () => {
  const out = html(createElement(SiteFooter));

  it("geral@ em texto simples, o telefone, o WhatsApp e a morada completa", () => {
    expect(out).toContain(`href="mailto:${at("geral")}"`);
    expect(out).toContain('href="tel:+244939183513"');
    expect(out).toContain("https://wa.me/244939183513");
    expect(out).toContain("Luanda-Maianga, Bairro Cassenda, Rua N2, Casa N55, Luanda, Angola");
  });

  it("a linha discreta tem as 4 caixas, sem endereços no HTML do servidor", () => {
    for (const user of ["suporte", "comercial", "financas", "rh"]) expect(out).toContain(`${user} (arroba) versaodigitallda.com`);
    expect(out.match(/[a-z]+@versaodigitallda\.com/g)?.every((m) => m === at("geral"))).toBe(true);
    expect(out.match(/mailto:/g)).toHaveLength(1);
  });
});

describe("páginas de serviço e Página Inicial", () => {
  const cta = { eyebrow: "Vamos a isso", heading: "Já tem uma data?", text: "Conte-nos.", whatsappText: "Olá" };

  it("o bloco final de uma página de serviço tem a equipa do serviço", () => {
    const out = html(createElement(CtaBlock, { cta, service: "fotografia", contact: SERVICE_CONTACTS.fotografia }));
    expect(out).toContain("Falar com a equipa de fotografia");
    expect(out).toContain("fotografia (arroba) versaodigitallda.com");
    expect(out).not.toMatch(/@versaodigitallda|mailto:/);
  });

  it("sem equipa, o bloco fica como estava", () => {
    expect(html(createElement(CtaBlock, { cta, service: "fotografia" }))).not.toContain("(arroba)");
  });

  it("«Reservar estúdio» escreve para o estúdio", () => {
    expect(html(createElement(TeamMailLink, { link: STUDIO_BOOKING }))).toContain("studio (arroba) versaodigitallda.com");
  });

  it("as páginas usam a fonte única: contactos, serviços, Página Inicial e entrada da Área do Cliente", () => {
    const read = (f: string) => readFileSync(f, "utf8");
    expect(read("src/app/(public)/contacto/page.tsx")).toMatch(/DEPARTMENTS\.map/);
    expect(read("src/app/(public)/contacto/page.tsx")).toContain("id={DEPARTMENTS_ANCHOR}");
    expect(read("src/app/(public)/servicos/[slug]/page.tsx")).toContain("contact={SERVICE_CONTACTS[service.slug]}");
    const home = read("src/app/(public)/page.tsx");
    expect(home).toMatch(/TEAM\.map/);
    expect(home).toContain("CORE_SERVICE_CONTACTS[s.key]");
    expect(home).toContain("link={STUDIO_BOOKING}");
    expect(read("src/app/cliente/entrar/layout.tsx")).toContain("mailbox={PORTAL_CONTACTS.access.mailbox}");
  });
});

describe("Área do Cliente", () => {
  it("«Ajuda / Suporte» está no menu e no fim de cada página, com o assunto e a empresa de quem pede", () => {
    const out = html(createElement(
      PortalShell,
      { nav: [], user: { name: "Ana Mbala", companyName: "Banco Exemplo" }, unreadNotifications: 0, signOut: null } as unknown as Parameters<typeof PortalShell>[0],
      createElement("p", null, "conteúdo"),
    ));
    const href = `mailto:${at("suporte")}?subject=Pedido%20de%20suporte%20-%20%C3%81rea%20do%20Cliente&amp;body=Empresa%3A%20Banco%20Exemplo`;
    // Menu lateral, gaveta do telemóvel e o fim da página.
    expect(out.split(href).length - 1).toBe(3);
    expect(out).toContain("Ajuda / Suporte");
    expect(out).toContain("Precisa de ajuda?");
  });

  it("facturas para as finanças, projectos para as operações (com o projecto no assunto), pedidos para os pedidos", () => {
    expect(html(createElement(ContactHint, { topic: "billing" }))).toContain(`href="mailto:${at("financas")}?subject=Factura%C3%A7%C3%A3o%20-%20%C3%81rea%20do%20Cliente"`);
    const project = html(createElement(ContactHint, { topic: "projects", context: "BAI-2026 Campanha" }));
    expect(project).toContain(`mailto:${at("operacoes")}?subject=Projecto%20em%20curso%20-%20%C3%81rea%20do%20Cliente%3A%20BAI-2026%20Campanha`);
    expect(html(createElement(ContactHint, { topic: "requests" }))).toContain(`mailto:${at("request")}?subject=`);
  });

  it("as páginas de facturas, projectos e pedidos têm a nota", () => {
    const read = (f: string) => readFileSync(f, "utf8");
    expect(read("src/app/cliente/(area)/facturas/page.tsx")).toContain('<ContactHint topic="billing" />');
    expect(read("src/app/cliente/(area)/projectos/page.tsx")).toContain('<ContactHint topic="projects" />');
    expect(read("src/app/cliente/(area)/projectos/[id]/page.tsx")).toContain('<ContactHint topic="projects" context=');
    expect(read("src/app/cliente/(area)/pedidos/page.tsx")).toContain('<ContactHint topic="requests" />');
  });
});

describe("painéis da equipa", () => {
  const header = (mailboxes?: ReturnType<typeof panelMailboxes>) => html(createElement(MemberHeader, {
    name: "Ana Produtora", roleLabel: "Produção e vídeo", panelTitle: "Painel de Produção", supervised: false, linkedToOwner: true, lastActivityAt: null, now: NOW,
    ...(mailboxes ? { mailboxes } : {}),
  }));

  it("o cabeçalho mostra o remetente sugerido e o contacto para o cliente", () => {
    const out = header(panelMailboxes("PRODUCER", { own: true }));
    expect(out).toContain("Remetente sugerido:");
    expect(out).toContain("Contacto para o cliente:");
    for (const user of ["video", "studio", "operacoes"]) expect(out).toContain(`href="mailto:${at(user)}"`);
  });

  it("sem caixas, o cabeçalho fica como estava", () => {
    expect(header()).not.toContain("Remetente sugerido");
  });

  it("a caixa da direcção só aparece ao próprio Titular", () => {
    const own = html(createElement(AreaMailboxes, { mailboxes: panelMailboxes("OWNER", { own: true }) }));
    const supervised = html(createElement(AreaMailboxes, { mailboxes: panelMailboxes("OWNER", { own: false }) }));
    expect(own).toContain(at("ernestoluciano"));
    expect(own).toContain(at("geral"));
    expect(supervised).not.toContain("ernestoluciano");
    expect(supervised).toContain(at("geral"));
  });

  it("cada painel passa as caixas do seu papel ao cabeçalho", () => {
    const page = readFileSync("src/app/admin/(painel)/painel/[papel]/page.tsx", "utf8");
    expect(page).toContain('mailboxes={panelMailboxes("OWNER", { own: true })}');
    expect(page).toContain('mailboxes={panelMailboxes("ADMIN", { own: true })}');
    expect(page).toContain("mailboxes={panelMailboxes(view.role, { own: !supervised })}");
    // Nenhum cabeçalho de painel fica sem as caixas.
    expect(page.match(/<MemberHeader\b/g)).toHaveLength(page.match(/mailboxes=\{panelMailboxes\(/g)?.length ?? 0);
  });
});
