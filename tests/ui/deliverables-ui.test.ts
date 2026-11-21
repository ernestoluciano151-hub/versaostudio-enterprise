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
    const layout = source("layout.tsx");
    expect(layout).toContain('scopeOf(actor, "deliverable:read") ? <Link href="/admin/entregaveis"');
    expect(layout.indexOf('href="/admin/ficheiros"')).toBeLessThan(layout.indexOf('href="/admin/entregaveis"'));
    expect(layout.indexOf('href="/admin/entregaveis"')).toBeLessThan(layout.indexOf('href="/admin/armazenamento"'));
  });

  it("D3: o detalhe só desenha o saldo quando o caso de uso o devolve (ledger:read)", () => {
    const page = source("entregaveis/[id]/page.tsx");
    expect(page).toContain("{finance && d.isProtected && !purged ? (");
    expect(page).not.toMatch(/scopeOf\(actor, "ledger:read"\)/); // quem decide é o caso de uso
  });
});
