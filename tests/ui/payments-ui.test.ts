// Pedidos de pagamento no backoffice e na Área do Cliente (ADR-046): os textos e filtros da lista, o aviso do que
// falta pagar no projecto (requisito 8) e o formulário do pedido (só para quem cria pedidos).
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  DONE_NOTICES, PAYMENT_STATUS, REQUEST_STATUS, STATUS_FILTERS, currentFilter, filterHref,
} from "@/app/admin/(painel)/pagamentos/labels";
import { pickNotice } from "@/app/admin/_lib/done-notice";
import { PaymentRequestList, ProjectDueNotice } from "@/app/cliente/(area)/_components/blocks";
import { newRequestTargets } from "@/application/billing/payment-requests";
import type { PortalPayment } from "@/application/portal/dto";
import { PAYMENT_STATUSES } from "@/domain/billing/payment-state";
import type { Actor } from "@/domain/identity/authorization";
import { MemoryPaymentsStore } from "../support/payments-memory";

const source = (path: string) => readFileSync(new URL(`../../src/app/${path}`, import.meta.url), "utf8");

describe("lista do backoffice", () => {
  it("cada estado do pedido e do pagamento tem texto; a cor nunca vai sozinha", () => {
    expect(REQUEST_STATUS).toMatchObject({ OPEN: { label: "Por pagar", tone: "warning" }, PAID: { label: "Pago", tone: "success" }, CANCELLED: { label: "Cancelado", tone: "danger" } });
    for (const s of PAYMENT_STATUSES) expect(PAYMENT_STATUS[s].label.length).toBeGreaterThan(0);
  });

  it("filtros por endereço: só os estados conhecidos; o resto é «Todos»", () => {
    expect(STATUS_FILTERS.map((f) => filterHref(f.key))).toEqual(["/admin/pagamentos", "/admin/pagamentos?estado=OPEN", "/admin/pagamentos?estado=PAID", "/admin/pagamentos?estado=CANCELLED"]);
    expect(currentFilter("PAID")).toBe("PAID");
    expect(currentFilter("paid")).toBe("");
    expect(currentFilter(["OPEN"])).toBe("");
    expect(currentFilter(undefined)).toBe("");
  });

  it("os avisos depois de uma acção são textos fixos; nada do endereço chega à página", () => {
    expect(pickNotice(DONE_NOTICES, "cancelado")).toContain("Pedido cancelado");
    expect(pickNotice(DONE_NOTICES, "<script>")).toBeNull();
  });

  it("as páginas pedem a sessão da equipa e a permissão antes de ler; a ficha não mostra o link outra vez", () => {
    const list = source("admin/(painel)/pagamentos/page.tsx");
    expect(list).toContain("requireStaff()");
    expect(list).toContain("if (!canBrowsePayments(actor)) forbidden();");
    const detail = source("admin/(painel)/pagamentos/[id]/page.tsx");
    expect(detail).toContain("link: null");
    expect(source("admin/(painel)/pagamentos/actions.ts")).toContain('"use server"');
  });
});

describe("formulário do pedido: clientes e projectos", () => {
  const store = new MemoryPaymentsStore(() => new Date("2026-12-04T10:00:00Z"), [
    { id: "client-b-0002", organizationId: "org-1", name: "Bento" },
    { id: "client-a-0001", organizationId: "org-1", name: "Ana" },
    { id: "client-x-0003", organizationId: "org-2", name: "Outra" },
  ], [
    { id: "project-a-0001", organizationId: "org-1", clientId: "client-a-0001", code: "VD-1" },
    { id: "project-x-0003", organizationId: "org-2", clientId: "client-x-0003", code: "VD-X" },
  ]);
  const actor = (role: Actor["role"]): Actor => ({ userId: `u-${role}`, organizationId: "org-1", role, grants: [] });

  it("os clientes da organização por nome e os projectos do cliente escolhido", async () => {
    expect(await newRequestTargets({ store }, actor("FINANCE_MANAGER"), "client-a-0001")).toEqual({
      ok: true, clientId: "client-a-0001", canTakeManualPayment: true,
      targets: { clients: [{ id: "client-a-0001", name: "Ana" }, { id: "client-b-0002", name: "Bento" }], projects: [{ id: "project-a-0001", code: "VD-1", name: "VD-1" }] },
    });
  });

  it("cash e TPA só a quem tem payment:override (ADR-049)", async () => {
    const admin: Actor = { userId: "u-admin", organizationId: "org-1", role: "ADMIN", grants: ["payment:request"] };
    expect(await newRequestTargets({ store }, admin, "")).toMatchObject({ ok: true, canTakeManualPayment: false });
    expect(await newRequestTargets({ store }, actor("OWNER"), "")).toMatchObject({ ok: true, canTakeManualPayment: true });
  });

  it("um cliente de outra organização ou um id mal formado não abre projectos", async () => {
    expect(await newRequestTargets({ store }, actor("OWNER"), "client-x-0003")).toMatchObject({ ok: true, clientId: null, targets: { projects: [] } });
    expect(await newRequestTargets({ store }, actor("OWNER"), "../x")).toMatchObject({ ok: true, clientId: null });
    expect(await newRequestTargets({ store }, actor("OWNER"), 42)).toMatchObject({ ok: true, clientId: null });
  });

  it("só o titular e o Financeiro e comercial", async () => {
    for (const role of ["ADMIN", "PRODUCER", "CONTENT_MANAGER", "CLIENT"] as const) {
      expect(await newRequestTargets({ store }, actor(role), "")).toEqual({ ok: false, code: "forbidden" });
    }
  });
});

describe("Área do Cliente: o que falta pagar", () => {
  const payment = (o: Partial<PortalPayment> = {}): PortalPayment => ({
    id: "req-1", description: "Sinal do videoclipe", currency: "AOA", amountMinor: 1_500_000n, state: "por_pagar", stateLabel: "Por pagar",
    projectId: "p1", projectName: "Videoclipe", createdAt: new Date("2026-12-03T10:00:00Z"), paidAt: null, referenceState: "active",
    reference: { entity: "00999", reference: "912345678", expiresAt: new Date("2026-12-06T14:30:00Z") }, ...o,
  });
  const notice = (payments: PortalPayment[]) => renderToStaticMarkup(createElement(ProjectDueNotice, { payments }));

  it("sem pedidos por pagar não mostra nada", () => {
    expect(notice([])).toBe("");
    expect(notice([payment({ state: "pago", stateLabel: "Pago", referenceState: "none", reference: null })])).toBe("");
  });

  it("o total por pagar, os dados para pagar e que o download abre sozinho depois de confirmado", () => {
    const html = notice([payment(), payment({ id: "req-2", amountMinor: 250_050n, referenceState: "expired", reference: null })]);
    expect(html).toContain("Kz 17.500,50");
    expect(html).toContain("00999");
    expect(html).toContain("912 345 678");
    expect(html).toContain("06/12/26 15:30");
    expect(html).toContain("A referência expirou. Peça uma nova ao seu gestor");
    expect(html).toContain("sem precisar de pedir à equipa");
  });

  it("um pedido pago diz quando foi pago, em texto", () => {
    const html = renderToStaticMarkup(createElement(PaymentRequestList, {
      payments: [payment({ state: "pago", stateLabel: "Pago", paidAt: new Date("2026-12-04T09:00:00Z"), referenceState: "none", reference: null })],
    }));
    expect(html).toContain(">Pago<");
    expect(html).toContain("Pago a 04/12/26");
    expect(html).not.toContain("912 345 678");
  });
});
