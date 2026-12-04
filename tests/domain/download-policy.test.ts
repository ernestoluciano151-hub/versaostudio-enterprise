// Regra de fecho de caixa (ST-6.2). Reescrita com a ST-0.3: o saldo vem do livro-razão, por moeda, e
// basta estar ≤ 0 (um crédito a favor do cliente já não bloqueia, ao contrário da regra antiga que
// exigia exactamente 0 e financialStatus PAGO). A permissão, a organização e a posse saíram da função
// pura: são verificadas na query (tests/db/downloads.test.ts) e nunca chegam aqui por engano.
import { describe, expect, it } from "vitest";
import { type ClientDeliverableFacts, type DownloadFacts, awaitingPayment, decideDownload, isSettled } from "@/domain/delivery/download-policy";
import { audienceOf } from "@/domain/identity/authorization";
import { ROLES } from "@/domain/identity/permissions";

const NOW = new Date("2026-11-19T12:00:00Z");
const deliverable = (o: Partial<ClientDeliverableFacts> = {}): ClientDeliverableFacts => ({
  isProtected: true, published: true, accessType: "CLIENT_ONLY", expiresAt: null, purged: false,
  downloadLimit: null, downloadCount: 0, released: false, ...o,
});
const facts = (o: Partial<DownloadFacts> = {}): DownloadFacts => ({
  audience: "client", deliverable: deliverable(), balances: [{ currency: "AOA", balanceMinor: 0n }], hasRegisteredCharge: true, now: NOW, ...o,
});
const allowed = { allowed: true, countsTowardLimit: true };
const denied = (reason: string) => ({ allowed: false, reason });

describe("regra de fecho de caixa (cliente)", () => {
  it("saldo 0 com cobrança registada: libertado, e conta para o limite", () => {
    expect(decideDownload(facts())).toEqual(allowed);
  });

  it("saldo em dívida: 402", () => {
    expect(decideDownload(facts({ balances: [{ currency: "AOA", balanceMinor: 1n }] }))).toEqual(denied("PAYMENT_REQUIRED"));
  });

  it("crédito a favor do cliente (saldo negativo): libertado", () => {
    expect(decideDownload(facts({ balances: [{ currency: "AOA", balanceMinor: -100n }] }))).toEqual(allowed);
  });

  it("várias moedas: basta uma em dívida para bloquear", () => {
    expect(decideDownload(facts({ balances: [{ currency: "AOA", balanceMinor: 0n }, { currency: "USD", balanceMinor: 5n }] }))).toEqual(denied("PAYMENT_REQUIRED"));
    expect(decideDownload(facts({ balances: [{ currency: "AOA", balanceMinor: -5n }, { currency: "USD", balanceMinor: 0n }] }))).toEqual(allowed);
  });

  it("projecto sem cobrança registada: bloqueado mesmo com saldo 0 (a brecha do ADR-016 §2.8, mantida pelo ADR-046 D10)", () => {
    expect(decideDownload(facts({ balances: [], hasRegisteredCharge: false }))).toEqual(denied("PAYMENT_REQUIRED"));
  });

  it("entregável não protegido (pré-visualização): libertado sem olhar ao saldo", () => {
    expect(decideDownload(facts({ deliverable: deliverable({ isProtected: false }), balances: [{ currency: "AOA", balanceMinor: 500n }], hasRegisteredCharge: false }))).toEqual(allowed);
  });

  it("libertação administrativa: libertado com dívida", () => {
    expect(decideDownload(facts({ deliverable: deliverable({ released: true }), balances: [{ currency: "AOA", balanceMinor: 500n }], hasRegisteredCharge: false }))).toEqual(allowed);
  });

  it("a libertação não passa por cima do prazo, do limite nem da publicação", () => {
    expect(decideDownload(facts({ deliverable: deliverable({ released: true, expiresAt: NOW }) }))).toEqual(denied("EXPIRED"));
    expect(decideDownload(facts({ deliverable: deliverable({ released: true, downloadLimit: 1, downloadCount: 1 }) }))).toEqual(denied("LIMIT_REACHED"));
    expect(decideDownload(facts({ deliverable: deliverable({ released: true, published: false }) }))).toEqual(denied("NOT_FOUND"));
  });

  it("ficheiro fora de um entregável, não publicado, purgado ou com outro tipo de acesso: 404", () => {
    expect(decideDownload(facts({ deliverable: null }))).toEqual(denied("NOT_FOUND"));
    expect(decideDownload(facts({ deliverable: deliverable({ published: false }) }))).toEqual(denied("NOT_FOUND"));
    expect(decideDownload(facts({ deliverable: deliverable({ purged: true }) }))).toEqual(denied("NOT_FOUND"));
    expect(decideDownload(facts({ deliverable: deliverable({ accessType: "PASSWORD" }) }))).toEqual(denied("NOT_FOUND"));
    expect(decideDownload(facts({ deliverable: deliverable({ accessType: "PUBLIC_LINK" }) }))).toEqual(denied("NOT_FOUND"));
  });

  it("prazo: expira no instante indicado", () => {
    expect(decideDownload(facts({ deliverable: deliverable({ expiresAt: new Date(NOW.getTime() + 1) }) }))).toEqual(allowed);
    expect(decideDownload(facts({ deliverable: deliverable({ expiresAt: NOW }) }))).toEqual(denied("EXPIRED"));
  });

  it("limite de downloads: o último permitido passa, o seguinte não", () => {
    expect(decideDownload(facts({ deliverable: deliverable({ downloadLimit: 3, downloadCount: 2 }) }))).toEqual(allowed);
    expect(decideDownload(facts({ deliverable: deliverable({ downloadLimit: 3, downloadCount: 3 }) }))).toEqual(denied("LIMIT_REACHED"));
  });

  it("a verificação do prazo vem antes do saldo: não diz a quem tem o prazo expirado se deve", () => {
    expect(decideDownload(facts({ deliverable: deliverable({ expiresAt: NOW }), balances: [{ currency: "AOA", balanceMinor: 9n }] }))).toEqual(denied("EXPIRED"));
  });
});

describe("equipa", () => {
  it("não é bloqueada pelo saldo, nem precisa de entregável; não conta para o limite", () => {
    expect(decideDownload(facts({ audience: "team", deliverable: null, balances: [{ currency: "AOA", balanceMinor: 9n }], hasRegisteredCharge: false }))).toEqual({ allowed: true, countsTowardLimit: false });
  });
});

describe("isSettled e audienceOf", () => {
  it("sem movimentos = saldo 0 = liquidado", () => {
    expect(isSettled([])).toBe(true);
    expect(isSettled([{ currency: "AOA", balanceMinor: 1n }])).toBe(false);
  });

  it("só CLIENT é cliente; todos os papéis da equipa são equipa", () => {
    for (const role of ROLES) expect(audienceOf({ role })).toBe(role === "CLIENT" ? "client" : "team");
  });
});

describe("awaitingPayment: a regra que o cartão da Área do Cliente partilha com o download (ADR-046 D10)", () => {
  const owing = [{ currency: "AOA", balanceMinor: 650_000n }];
  const paid = [{ currency: "AOA", balanceMinor: 0n }];
  const facts = { isProtected: true, released: false, balances: paid, hasRegisteredCharge: true };

  it("protegido: fechado com dívida ou sem cobrança; aberto pago com cobrança, ou libertado", () => {
    expect(awaitingPayment(facts)).toBe(false);
    expect(awaitingPayment({ ...facts, balances: owing })).toBe(true);
    expect(awaitingPayment({ ...facts, hasRegisteredCharge: false })).toBe(true);
    expect(awaitingPayment({ ...facts, balances: owing, released: true })).toBe(false);
    expect(awaitingPayment({ ...facts, balances: owing, isProtected: false })).toBe(false);
  });

  it("diz o mesmo que o download em todos os casos", () => {
    for (const isProtected of [true, false]) for (const released of [true, false]) for (const balances of [owing, paid]) for (const hasRegisteredCharge of [true, false]) {
      const decision = decideDownload({ audience: "client", deliverable: deliverable({ isProtected, released }), balances, hasRegisteredCharge, now: NOW });
      const locked = !decision.allowed && decision.reason === "PAYMENT_REQUIRED";
      expect(awaitingPayment({ isProtected, released, balances, hasRegisteredCharge })).toBe(locked);
    }
  });
});
