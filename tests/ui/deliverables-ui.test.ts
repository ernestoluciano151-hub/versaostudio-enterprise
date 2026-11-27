// ADR-027: o aviso «No entregável …» na página do ficheiro liga ao entregável e diz se é protegido;
// a etiqueta do estado; o menu; e o D3 (o saldo só aparece com ledger:read).
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DeliverableNotice } from "@/app/admin/(painel)/ficheiros/[id]/deliverable-notice";
import { DeliverableStatusTag } from "@/app/admin/(painel)/entregaveis/status-tag";
import { DELIVERABLE_STATUSES } from "@/domain/delivery/deliverable-admin";

const source = (path: string) => readFileSync(new URL(`../../src/app/admin/(painel)/${path}`, import.meta.url), "utf8");
const notice = (o: { linked: boolean; published?: boolean; isProtected?: boolean; status?: (typeof DELIVERABLE_STATUSES)[number] }) =>
  renderToStaticMarkup(createElement(DeliverableNotice, {
    linked: o.linked,
    deliverable: { id: "deliv_1234567", title: "Masters <final>", published: o.published ?? true, status: o.status ?? "PUBLISHED", isProtected: o.isProtected ?? true },
  }));

describe("aviso «No entregável …» na página do ficheiro", () => {
  it("liga ao entregável e diz o estado e se é protegido", () => {
    const html = notice({ linked: true });
    expect(html).toContain('href="/admin/entregaveis/deliv_1234567"');
    expect(html).toContain("«Masters &lt;final&gt;»");
    expect(html).toContain("(publicado ao cliente, protegido)");
    expect(notice({ linked: true, published: false, status: "ARCHIVED", isProtected: false })).toContain("(retirado do cliente)");
  });

  it("sem deliverable:read, o título fica sem link", () => {
    expect(notice({ linked: false })).not.toContain("<a ");
  });

  it("a página do ficheiro usa o aviso com o link condicionado à permissão", () => {
    const page = source("ficheiros/[id]/page.tsx");
    expect(page).toContain('<DeliverableNotice deliverable={file.deliverable} linked={scopeOf(actor, "deliverable:read") !== null} />');
  });
});

describe("ecrã de entregáveis", () => {
  it("todos os estados têm etiqueta; com o cliente em destaque, eliminado a vermelho", () => {
    const tone = (s: (typeof DELIVERABLE_STATUSES)[number]) => renderToStaticMarkup(createElement(DeliverableStatusTag, { status: s })).match(/data-tone="([a-z]+)"/)?.[1];
    expect(DELIVERABLE_STATUSES.map(tone)).toEqual(["internal", "client", "client", "client", "client", "internal", "danger"]);
  });

  it("o menu mostra «Entregáveis» só com deliverable:read, entre Ficheiros e Armazenamento", () => {
    // Desde a ADR-034 (Fase 1) o menu é o lateral, calculado em src/app/admin/_lib/nav.ts.
    const nav = readFileSync("src/app/admin/_lib/nav.ts", "utf8");
    expect(nav).toContain('...(can("deliverable:read") ? [{ href: "/admin/entregaveis"');
    expect(nav.indexOf('href: "/admin/ficheiros"')).toBeLessThan(nav.indexOf('href: "/admin/entregaveis"'));
    expect(nav.indexOf('href: "/admin/entregaveis"')).toBeLessThan(nav.indexOf('href: "/admin/armazenamento"'));
    expect(source("layout.tsx")).toContain("buildNav(actor");
  });

  it("D3: o detalhe só desenha o saldo quando o caso de uso o devolve (ledger:read)", () => {
    const page = source("entregaveis/[id]/page.tsx");
    expect(page).toContain("{finance && d.isProtected && !purged ? (");
    expect(page).not.toMatch(/scopeOf\(actor, "ledger:read"\)/); // quem decide é o caso de uso
  });

  it("ADR-028: libertar e revogar só com deliverable:release; retenção só com deliverable:delete e fora dos eliminados", () => {
    const page = source("entregaveis/[id]/page.tsx");
    expect(page).toContain('release: scopeOf(actor, "deliverable:release") !== null,');
    expect(page).toContain("{can.release && canRelease(d) ? (");
    expect(page).toContain("{can.release && canRevokeRelease(d) ? (");
    expect(page).toContain("{can.delete && !purged ? (");
    // Revogar pede a caixa marcada; libertar pede a justificação com os limites do caso de uso.
    expect(page).toMatch(/name="reason" required minLength=\{10\} maxLength=\{500\}/);
    expect(page.slice(page.indexOf("revokeReleaseAction}>"))).toMatch(/name="confirm" value="sim" required/);
  });

  it("ADR-028: a lista filtra «Retenção vencida» e marca-a a vermelho", () => {
    const list = source("entregaveis/page.tsx");
    expect(list).toContain('const KEYS = ["estado", "cliente", "projecto", "retencao", "cursor"] as const;');
    expect(list).toContain('<option value="vencida">Retenção vencida</option>');
    expect(list).toContain('retentionState(d, now) === "due"');
  });
});

// Falha 20 (fase 9, apanhada pelo Playwright): retirar, libertar e revogar fazem desaparecer a própria
// secção, e a mensagem de sucesso desaparecia com ela. Agora redireccionam com ?feito=… e a página
// mostra um texto fixo; nada do URL é escrito na página.
describe("mensagem depois de retirar, libertar e revogar", () => {
  it("cada chave tem o seu texto e uma chave desconhecida não mostra nada", async () => {
    const { doneNotice } = await import("@/app/admin/(painel)/entregaveis/done-notice");
    expect(doneNotice("retirado")).toMatch(/^Retirado do cliente\. .*expira em 5 minutos\.$/);
    expect(doneNotice("libertado")).toMatch(/^Libertado ao cliente\. /);
    expect(doneNotice("revogado")).toMatch(/^Libertação revogada\. /);
    for (const raw of [undefined, "", "<script>", ["retirado"], "constructor", "toString"]) expect(doneNotice(raw)).toBeNull();
  });

  it("as três acções redireccionam para o detalhe com a chave, e o detalhe mostra o aviso", () => {
    const actions = source("entregaveis/actions.ts");
    for (const key of ["retirado", "libertado", "revogado"]) expect(actions).toContain(`redirect(doneUrl("/admin/entregaveis", id, "${key}"));`);
    const files = source("ficheiros/actions.ts");
    for (const key of ["verificacao", "libertado", "partilha"]) expect(files).toContain(`redirect(doneUrl("/admin/ficheiros", fileId, "${key}"));`);
    for (const path of ["entregaveis/[id]/page.tsx", "ficheiros/[id]/page.tsx"]) {
      const page = source(path);
      expect(page).toContain("const notice = doneNotice(sp.feito);");
      expect(page).toContain('{notice ? <Alert kind="success">{notice}</Alert> : null}');
    }
  });

  it("os avisos do ficheiro e o URL do detalhe", async () => {
    const { doneNotice } = await import("@/app/admin/(painel)/ficheiros/done-notice");
    const { doneUrl } = await import("@/app/admin/_lib/done-notice");
    expect(doneNotice("partilha")).toBe("Partilha com o cliente confirmada. Fica registada no livro de auditoria.");
    expect(doneNotice("libertado")).toMatch(/^Download libertado\./);
    expect(doneNotice("verificacao")).toMatch(/^A verificação vai ser repetida\./);
    expect(doneNotice("retirado")).toBeNull(); // cada página só conhece as suas
    expect(doneUrl("/admin/ficheiros", "a/b?c", "partilha")).toBe("/admin/ficheiros/a%2Fb%3Fc?feito=partilha");
  });
});
