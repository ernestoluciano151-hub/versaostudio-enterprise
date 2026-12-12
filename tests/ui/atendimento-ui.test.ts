// Caixa de atendimento (ADR-048, Etapa 1): os textos e os endereços, o filtro dos pedidos, o link «Abrir e responder»
// dos avisos e o que cada página exige no servidor (quem protege é o use case; a página só decide 404 e só leitura).
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  INBOX_PATH, REQUEST_FILTERS, REQUEST_STATUS, REQUESTS_PATH, conversationHref, currentRequestFilter, inboxTabs, requestFilterHref, requestHref, unreadLabel,
} from "@/app/admin/(painel)/atendimento/labels";
import { NotificationsPanel } from "@/app/admin/_components/panel/member";
import { REQUEST_STATUS_LABELS } from "@/domain/portal/service-request";

const source = (path: string) => readFileSync(new URL(`../../src/app/admin/(painel)/atendimento/${path}`, import.meta.url), "utf8");

describe("textos e endereços", () => {
  it("os estados têm os mesmos nomes que o cliente vê", () => {
    for (const [status, { label }] of Object.entries(REQUEST_STATUS)) expect(label).toBe(REQUEST_STATUS_LABELS[status as keyof typeof REQUEST_STATUS_LABELS]);
    expect(REQUEST_STATUS.DECLINED.label).toBe("Não avançou");
  });

  it("os endereços escapam o identificador", () => {
    expect(conversationHref({ kind: "project", projectId: "p1" })).toBe("/admin/atendimento/projecto/p1");
    expect(conversationHref({ kind: "project", projectId: "a/b" })).toBe("/admin/atendimento/projecto/a%2Fb");
    expect(conversationHref({ kind: "service", clientId: "c 1" })).toBe("/admin/atendimento/empresa/c%201");
    expect(requestHref("r 1")).toBe("/admin/atendimento/pedidos/r%201");
  });

  it("o filtro dos pedidos só aceita os quatro estados; o resto mostra todos", () => {
    expect(REQUEST_FILTERS.map((f) => f.key)).toEqual(["", "RECEIVED", "IN_REVIEW", "ACCEPTED", "DECLINED"]);
    expect(currentRequestFilter("IN_REVIEW")).toBe("IN_REVIEW");
    for (const raw of [undefined, "", "in_review", "CANCELLED", ["IN_REVIEW"]]) expect(currentRequestFilter(raw)).toBe("");
    expect(requestFilterHref("")).toBe(REQUESTS_PATH);
    expect(requestFilterHref("ACCEPTED")).toBe(`${REQUESTS_PATH}?estado=ACCEPTED`);
  });

  it("o separador «Conversas» leva o número só quando há conversas por ler", () => {
    expect(inboxTabs(0)).toEqual([{ href: INBOX_PATH, label: "Conversas" }, { href: REQUESTS_PATH, label: "Pedidos de serviço" }]);
    expect(inboxTabs(3)[0]).toEqual({ href: INBOX_PATH, label: "Conversas", count: 3 });
    expect(unreadLabel(1)).toBe("1 conversa por ler");
    expect(unreadLabel(2)).toBe("2 conversas por ler");
  });
});

describe("aviso com link (P-26)", () => {
  it("«Abrir e responder» só nos avisos com destino", () => {
    const out = renderToStaticMarkup(createElement(NotificationsPanel, {
      now: new Date("2026-12-10T12:00:00Z"), markRead: async () => ({}), unread: 2,
      items: [
        { id: "n1", kind: "SYSTEM", title: "Nova mensagem de Empresa A", body: null, from: null, createdAt: new Date("2026-12-10T11:00:00Z"), readAt: null, href: "/admin/atendimento/mensagem/m1" },
        { id: "n2", kind: "SYSTEM", title: "Aviso", body: null, from: null, createdAt: new Date("2026-12-10T10:00:00Z"), readAt: null, href: null },
      ],
    }));
    expect(out.match(/Abrir e responder/g)).toHaveLength(1);
    expect(out).toContain('href="/admin/atendimento/mensagem/m1"');
  });
});

describe("as páginas decidem pelo use case, não pelo papel", () => {
  it("nenhuma página compara papéis; a conversa e o pedido dão 404 a quem não os lê", () => {
    for (const path of ["page.tsx", "conversation-screen.tsx", "projecto/[id]/page.tsx", "empresa/[id]/page.tsx", "pedidos/page.tsx", "pedidos/[id]/page.tsx", "mensagem/[id]/page.tsx", "actions.ts"]) {
      expect(source(path), path).not.toMatch(/role\s*===|\.role\s*!==/);
    }
    // As duas páginas da conversa usam o mesmo ecrã; é ele que dá 404.
    expect(source("conversation-screen.tsx")).toContain("notFound()");
    for (const page of ["projecto/[id]/page.tsx", "empresa/[id]/page.tsx"]) expect(source(page)).toContain("<ConversationScreen conversation={{ kind: ");
    expect(source("pedidos/[id]/page.tsx")).toContain("notFound()");
    expect(source("mensagem/[id]/page.tsx")).toContain("notFound()");
    // A caixa de resposta só aparece a quem pode responder (o servidor volta a decidir no use case).
    expect(source("conversation-screen.tsx")).toContain("v.access.reply ?");
  });
});
