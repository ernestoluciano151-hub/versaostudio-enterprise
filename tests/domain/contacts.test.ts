// Contactos da empresa (ADR-044): a tabela das caixas é a que o responsável deu a 01/12, cada endereço entra
// só onde foi dito, a caixa da direcção não sai do bloco da equipa nem do painel do Titular, e nenhum ficheiro
// do código escreve um endereço à mão.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CONTACT_POINTS, CONTACTS_SECTION, CORE_SERVICE_CONTACTS, DEPARTMENTS, EMAIL_DOMAIN, FOOTER_MAILBOXES, MAILBOXES, MAILBOX_KEYS, PORTAL_CONTACTS,
  QUOTE_COPY_TO, SERVICE_CONTACTS, STUDIO_BOOKING, TEAM, TEAM_SECTION, mailboxAddress, mailboxSpelledOut, mailtoHref, portalSupportBody,
} from "@/domain/content/contacts";
import { CORE_SERVICE_KEYS } from "@/domain/content/core-services";
import { PRIVACY_PAGE } from "@/domain/content/pages";
import { organizationJsonLd } from "@/domain/content/seo";
import { SERVICES } from "@/domain/content/services";
import { SITE, fullAddress } from "@/domain/content/site";
import { STAFF_ROLES } from "@/domain/identity/permissions";
import { ROLE_MAILBOXES, panelMailboxes } from "@/domain/panels/mailboxes";

const at = (user: string) => `${user}@${EMAIL_DOMAIN}`;

describe("as caixas do domínio", () => {
  it("são as 14 da tabela do responsável, com o nome a mostrar de cada uma", () => {
    expect(EMAIL_DOMAIN).toBe("versaodigitallda.com");
    expect(MAILBOX_KEYS.map((k) => [k, mailboxAddress(k), MAILBOXES[k].label])).toEqual([
      ["geral", at("geral"), "Geral"],
      ["info", at("info"), "Informações"],
      ["request", at("request"), "Pedidos & Orçamentos"],
      ["suporte", at("suporte"), "Suporte"],
      ["comercial", at("comercial"), "Comercial"],
      ["financas", at("financas"), "Finanças"],
      ["rh", at("rh"), "Recursos Humanos"],
      ["operacoes", at("operacoes"), "Operações"],
      ["marketing", at("marketing"), "Marketing"],
      ["fotografia", at("fotografia"), "Fotografia"],
      ["video", at("video"), "Vídeo"],
      ["design", at("design"), "Design"],
      ["studio", at("studio"), "Estúdio"],
      ["direccao", at("ernestoluciano"), "Ernesto Luciano"],
    ]);
    for (const key of MAILBOX_KEYS) expect(MAILBOXES[key].key).toBe(key);
  });

  it("o endereço não leva acentos nem cedilha; o rótulo leva", () => {
    for (const key of MAILBOX_KEYS) expect(MAILBOXES[key].user, key).toMatch(/^[a-z]+$/);
    expect(mailboxAddress("financas")).toBe(at("financas"));
    expect(mailboxAddress("video")).toBe(at("video"));
    expect(MAILBOXES.financas.label).toBe("Finanças");
    expect(MAILBOXES.video.label).toBe("Vídeo");
  });

  it("os aliases em inglês são os 7 do pedido e as outras caixas não têm nenhum", () => {
    const aliases = Object.fromEntries(MAILBOX_KEYS.filter((k) => MAILBOXES[k].aliasEn).map((k) => [k, MAILBOXES[k].aliasEn]));
    expect(aliases).toEqual({
      suporte: "support", geral: "general", comercial: "sales", financas: "finance", rh: "hr", operacoes: "operations", fotografia: "photography",
    });
  });

  it("o geral@ do site vem daqui", () => {
    expect(SITE.email).toBe(at("geral"));
  });
});

describe("ligações mailto", () => {
  it("o assunto vai escrito, com %20 nos espaços (o exemplo do pedido)", () => {
    expect(mailtoHref("suporte", { subject: "Pedido de suporte - Site" })).toBe(`mailto:${at("suporte")}?subject=Pedido%20de%20suporte%20-%20Site`);
  });

  it("sem assunto é só o endereço; com corpo, os dois; acentos e «&» codificados", () => {
    expect(mailtoHref("geral")).toBe(`mailto:${at("geral")}`);
    expect(mailtoHref("financas", { subject: "Facturação & recibos", body: "Empresa: Banco\nOlá" }))
      .toBe(`mailto:${at("financas")}?subject=Factura%C3%A7%C3%A3o%20%26%20recibos&body=Empresa%3A%20Banco%0AOl%C3%A1`);
  });

  it("o texto de antes do JavaScript não é um endereço que se colha", () => {
    expect(mailboxSpelledOut("suporte")).toBe("suporte (arroba) versaodigitallda.com");
    for (const key of MAILBOX_KEYS) expect(mailboxSpelledOut(key)).not.toContain("@");
  });
});

describe("onde entra cada caixa", () => {
  it("página de contactos: os 8 cartões do pedido, por ordem, cada um com o assunto escrito", () => {
    expect(DEPARTMENTS.map((d) => [d.title, d.mailbox])).toEqual([
      ["Suporte", "suporte"], ["Comercial", "comercial"], ["Pedidos & Orçamentos", "request"], ["Finanças", "financas"], ["Operações", "operacoes"],
      ["Marketing & Imprensa", "marketing"], ["Recursos Humanos", "rh"], ["Estúdio", "studio"],
    ]);
    expect(DEPARTMENTS[0]?.subject).toBe("Pedido de suporte - Site");
    for (const d of DEPARTMENTS) {
      expect(d.subject, d.title).toMatch(/ - Site$/);
      expect(d.text.length, d.title).toBeGreaterThan(20);
      expect(d.text, d.title).not.toMatch(/\n/);
    }
    expect(new Set(DEPARTMENTS.map((d) => d.subject)).size).toBe(DEPARTMENTS.length);
  });

  it("rodapé: a linha discreta tem suporte, comercial, finanças e RH", () => {
    expect(FOOTER_MAILBOXES).toEqual(["suporte", "comercial", "financas", "rh"]);
  });

  it("páginas de serviço: fotografia, vídeo (duas páginas) e design, cada uma com a sua equipa", () => {
    expect(Object.keys(SERVICE_CONTACTS).sort()).toEqual(SERVICES.map((s) => s.slug).sort());
    expect(SERVICE_CONTACTS.fotografia).toMatchObject({ mailbox: "fotografia", label: "Falar com a equipa de fotografia" });
    expect(SERVICE_CONTACTS.videoclipes?.mailbox).toBe("video");
    expect(SERVICE_CONTACTS["edicao-video"]?.mailbox).toBe("video");
    expect(SERVICE_CONTACTS["design-branding"]?.mailbox).toBe("design");
  });

  it("sem página própria: marketing (comercial para orçamentos, marketing para imprensa) e «Reservar estúdio»", () => {
    expect(CORE_SERVICE_CONTACTS.marketing?.map((l) => l.mailbox)).toEqual(["comercial", "marketing"]);
    for (const key of Object.keys(CORE_SERVICE_CONTACTS)) expect(CORE_SERVICE_KEYS).toContain(key);
    expect(STUDIO_BOOKING).toMatchObject({ mailbox: "studio", label: "Reservar estúdio" });
  });

  it("Área do Cliente: suporte e acesso para o suporte, projectos para as operações, facturas para as finanças, pedidos novos para os pedidos", () => {
    expect(Object.fromEntries(Object.entries(PORTAL_CONTACTS).map(([k, v]) => [k, v.mailbox]))).toEqual({
      support: "suporte", access: "suporte", projects: "operacoes", billing: "financas", requests: "request",
    });
    expect(PORTAL_CONTACTS.support.label).toBe("Ajuda / Suporte");
    expect(PORTAL_CONTACTS.access.label).toBe("Não consegue entrar?");
    expect(portalSupportBody("Banco Exemplo")).toMatch(/^Empresa: Banco Exemplo\n/);
  });

  it("pedido de orçamento: cópia para o comercial", () => {
    expect(QUOTE_COPY_TO).toEqual(["comercial"]);
  });

  it("JSON-LD: geral@ e um contactPoint por assunto, em Angola e em português", () => {
    const org = organizationJsonLd();
    expect(org.email).toBe(at("geral"));
    expect(org.contactPoint).toEqual([
      { "@type": "ContactPoint", contactType: "customer support", email: at("suporte"), areaServed: "AO", availableLanguage: "pt" },
      { "@type": "ContactPoint", contactType: "sales", email: at("comercial"), areaServed: "AO", availableLanguage: "pt" },
      { "@type": "ContactPoint", contactType: "billing support", email: at("financas"), areaServed: "AO", availableLanguage: "pt" },
    ]);
    expect(CONTACT_POINTS).toHaveLength(3);
  });
});

describe("a caixa da direcção", () => {
  it("só aparece no bloco da equipa, com os dois nomes e cargos dados pelo responsável", () => {
    expect(TEAM).toEqual([
      { name: "Ernesto Luciano", title: "Director de Projecto", mailbox: "direccao" },
      { name: "Conceição António", title: "Responsável Comercial", mailbox: "comercial" },
    ]);
    const everywhereElse = [
      ...DEPARTMENTS.map((d) => d.mailbox), ...FOOTER_MAILBOXES, ...Object.values(SERVICE_CONTACTS).map((l) => l.mailbox),
      ...Object.values(CORE_SERVICE_CONTACTS).flatMap((l) => (l ?? []).map((x) => x.mailbox)), STUDIO_BOOKING.mailbox,
      ...Object.values(PORTAL_CONTACTS).map((l) => l.mailbox), ...QUOTE_COPY_TO, ...CONTACT_POINTS.map((c) => c.mailbox),
    ] as string[];
    expect(everywhereElse).not.toContain("direccao");
    expect(JSON.stringify(organizationJsonLd())).not.toContain("ernestoluciano");
  });

  it("nunca é o contacto que se dá ao cliente, em nenhum papel", () => {
    for (const role of STAFF_ROLES) expect(ROLE_MAILBOXES[role].clientFacing as string, role).not.toBe("direccao");
  });
});

describe("caixas por papel (os 5 papéis do ADR-040)", () => {
  it("cada papel tem a sua área: remetente sugerido e contacto para o cliente", () => {
    expect(Object.keys(ROLE_MAILBOXES).sort()).toEqual([...STAFF_ROLES].sort());
    expect(ROLE_MAILBOXES).toEqual({
      OWNER: { senders: ["direccao"], clientFacing: "geral" },
      ADMIN: { senders: ["operacoes", "suporte"], clientFacing: "operacoes" },
      FINANCE_MANAGER: { senders: ["financas", "comercial"], clientFacing: "financas" },
      PRODUCER: { senders: ["video", "studio", "operacoes"], clientFacing: "video" },
      CONTENT_MANAGER: { senders: ["fotografia", "marketing", "geral"], clientFacing: "fotografia" },
    });
  });

  it("no próprio painel o Titular vê a sua caixa; quem o supervisiona, não", () => {
    expect(panelMailboxes("OWNER", { own: true }).senders).toEqual(["direccao"]);
    expect(panelMailboxes("OWNER", { own: false })).toEqual({ senders: ["geral"], clientFacing: "geral" });
  });

  it("nos outros papéis a supervisão mostra o mesmo que o próprio painel", () => {
    for (const role of STAFF_ROLES.filter((r) => r !== "OWNER")) {
      expect(panelMailboxes(role, { own: false }), role).toEqual(panelMailboxes(role, { own: true }));
      expect(panelMailboxes(role, { own: true }).senders as string[], role).not.toContain("direccao");
    }
  });
});

describe("morada", () => {
  it("a morada completa é a do pedido, com o município", () => {
    expect(fullAddress()).toBe("Luanda-Maianga, Bairro Cassenda, Rua N2, Casa N55, Luanda, Angola");
  });

  it("o texto da política de privacidade não mudou: a rua e o e-mail são os de antes (mudar exige versão nova)", () => {
    expect(SITE.address.street).toBe("Rua N2, Casa N55, Bairro Cassenda");
    expect(PRIVACY_PAGE.sections[0]?.paragraphs[0]).toBe(
      `A Versão Digital, Lda., com sede na Rua N2, Casa N55, Bairro Cassenda, Luanda, Angola, é responsável pelos dados pessoais que nos envia por este site. Para qualquer assunto sobre os seus dados, escreva para ${at("geral")} ou ligue +244 939 183 513.`,
    );
    expect(JSON.stringify(PRIVACY_PAGE)).not.toContain("Maianga");
  });
});

describe("texto", () => {
  it("sem travessões (pedido do responsável, 24/11)", () => {
    const all = JSON.stringify({ MAILBOXES, DEPARTMENTS, CONTACTS_SECTION, SERVICE_CONTACTS, CORE_SERVICE_CONTACTS, STUDIO_BOOKING, PORTAL_CONTACTS, TEAM, TEAM_SECTION });
    expect(all.match(/.{0,30}[—–].{0,30}/g) ?? []).toEqual([]);
  });
});

const SOURCE_ROOTS = ["src", "deploy", "prisma", "scripts"];

/**
 * Os ficheiros do código. Com Git, os registados e os novos ainda por registar (para o teste valer antes do
 * commit). Sem Git, como dentro da imagem Docker, onde o `npm test` também corre: percorre as pastas. Aí o
 * `.dockerignore` já deixou de fora o que o Git ignora; o cliente Prisma gerado na imagem fica de fora aqui.
 */
function sourceFiles(): string[] {
  try {
    return execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", ...SOURCE_ROOTS], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
      .split("\n").filter(Boolean);
  } catch {
    return SOURCE_ROOTS.filter((root) => existsSync(root))
      .flatMap((root) => readdirSync(root, { recursive: true, encoding: "utf8" }).map((f) => `${root}/${f.replaceAll("\\", "/")}`))
      .filter((f) => !f.startsWith("src/generated/") && statSync(f).isFile());
  }
}

describe("fonte única", () => {
  const sources = sourceFiles().filter((f) => /\.(ts|tsx|mjs|js|json|sh|sql|prisma|css|template|conf|yaml|yml)$/.test(f));

  it("nenhum ficheiro do código escreve um endereço do domínio à mão", () => {
    expect(sources.length).toBeGreaterThan(200);
    const hits: string[] = [];
    for (const file of sources) {
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(/[A-Za-z0-9._-]+@(?:mail\.)?versaodigitallda\.com/g)) hits.push(`${file}: ${m[0]}`);
    }
    // O remetente por omissão do Resend (ADR-020) não é uma caixa: é o endereço técnico de envio, no script.
    expect(hits.filter((h) => !/nao-responder@mail\.versaodigitallda\.com/.test(h))).toEqual([]);
  });

  it("nenhuma página monta um «mailto:» da empresa sem passar pela fonte única", () => {
    // Permitidos: o geral@ por SITE.email e, no backoffice, o e-mail de quem fez um pedido e o de um cliente
    // (não são caixas nossas).
    const allowed = ["mailto:${SITE.email}", "mailto:${l.email}", "mailto:${client.email}"];
    const hits: string[] = [];
    for (const file of sources.filter((f) => f.startsWith("src/app/") || f.startsWith("src/components/"))) {
      const code = readFileSync(file, "utf8").split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l)).join("\n");
      for (const m of code.matchAll(/mailto:[^"'`\s]*/g)) hits.push(`${file}: ${m[0]}`);
    }
    expect(hits.filter((h) => !allowed.some((a) => h.endsWith(a)))).toEqual([]);
  });
});
