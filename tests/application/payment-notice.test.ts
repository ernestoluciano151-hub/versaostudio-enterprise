// O aviso do gateway (webhook; ADR-046 §3 e proposta §7) com o gateway falso e a base em memória. O que se prova:
// sem o cabeçalho secreto nada é lido nem guardado; o corpo nunca decide um estado (decide a consulta ao gateway);
// repetidos, desconhecidos e identificadores de outro sistema não fazem nada; e o limite de pedidos vem primeiro.
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { createPaymentRequest } from "@/application/billing/payment-requests";
import type { NoticeDeps, PaymentAlertKind, PaymentsDeps } from "@/application/billing/ports";
import {
  GATEWAY_NOTICE_HEADER, NOTICE_MAX_BYTES, NOTICE_RATE_LIMIT, noticeHttpStatus, receiveGatewayNotice, type NoticeResult,
} from "@/application/billing/receive-gateway-notice";
import type { Actor } from "@/domain/identity/authorization";
import { FakePaymentGateway } from "@/infra/payments/fake-gateway";
import { HeaderNoticeSecret } from "@/infra/payments/notices";
import { MemoryGatewayNotices, MemoryPaymentsStore, type MemoryPayment } from "../support/payments-memory";

const START = new Date("2026-12-04T10:00:00Z").getTime();
// Valor de teste, inventado para este ficheiro: não é o de nenhum ambiente.
const SECRET = "teste_valor-do-cabecalho_0123456789abcdef";
const IP = "203.0.113.7";
const finance: Actor = { userId: "user-finance", organizationId: "org-1", role: "FINANCE_MANAGER", grants: [] };

interface World {
  now: number;
  store: MemoryPaymentsStore;
  gateway: FakePaymentGateway;
  notices: MemoryGatewayNotices;
  alerts: PaymentAlertKind[];
  hits: Map<string, { count: number; resetAt: number }>;
  bodyReads: number;
  deps: NoticeDeps;
  payments: PaymentsDeps;
}
let w: World;

beforeEach(() => {
  const world = { now: START, alerts: [], hits: new Map(), bodyReads: 0 } as unknown as World;
  const now = (): Date => new Date(world.now);
  world.store = new MemoryPaymentsStore(now, [{ id: "client-ana-0001", organizationId: "org-1", name: "Ana Maria Ferreira" }], []);
  world.gateway = new FakePaymentGateway({ environment: "test", now });
  world.notices = new MemoryGatewayNotices();
  let sequence = 0;
  const verifier = {
    store: world.store, gateway: world.gateway, clock: { now },
    // Janela fixa, como a do Redis.
    limiter: {
      hit: async (name: string, max: number, windowSeconds: number) => {
        const entry = world.hits.get(name);
        if (entry === undefined || entry.resetAt <= world.now) {
          world.hits.set(name, { count: 1, resetAt: world.now + windowSeconds * 1000 });
          return { allowed: true, retryAfterSeconds: 0 };
        }
        entry.count += 1;
        return entry.count <= max ? { allowed: true, retryAfterSeconds: 0 } : { allowed: false, retryAfterSeconds: Math.ceil((entry.resetAt - world.now) / 1000) };
      },
    },
    alerts: { raise: async (alert: { kind: PaymentAlertKind }) => void world.alerts.push(alert.kind) },
  };
  world.deps = { ...verifier, notices: world.notices, secret: new HeaderNoticeSecret(SECRET) };
  world.payments = {
    ...verifier,
    codes: {
      create: () => {
        sequence += 1;
        const code = `PayCode_${String(sequence).padStart(14, "0")}`;
        return { code, hash: createHash("sha256").update(code).digest("hex") };
      },
      hash: (code) => createHash("sha256").update(code).digest("hex"),
    },
    entropy: { bytes: (length) => Uint8Array.from({ length }, (_, i) => (++sequence * 37 + i * 11) % 256) },
    siteUrl: "https://versaodigitallda.com/",
  };
  w = world;
});

/** Um pedido de 25.000,00 Kz com a referência já criada (pagamento pendente). */
async function newPayment(name = "a"): Promise<MemoryPayment> {
  const r = await createPaymentRequest(w.payments, finance, { clientId: "client-ana-0001", description: "Sessão de fotos no estúdio", amount: "25 000", idempotencyKey: `idem-key-${name}`.padEnd(20, "0") }, { ip: "10.0.0.1", userAgent: "vitest" });
  if (!r.ok) throw new Error(`pedido não criado: ${r.code}`);
  return [...w.store.payments.values()].at(-1)!;
}

/** O corpo como a AppyPay o descreve: { id, merchantTransactionId, amount, responseStatus }. */
const noticeBody = (merchantRef: string, status = "Success", extra: Record<string, unknown> = {}): string =>
  JSON.stringify({ id: "5f0c7c2e-1111-4222-8333-444455556666", merchantTransactionId: merchantRef, amount: 25000, responseStatus: { successful: status === "Success", status, code: 100 }, ...extra });

function send(body: string, options: { secret?: string | null; ip?: string | null } = {}): Promise<NoticeResult> {
  return receiveGatewayNotice(w.deps, {
    secret: options.secret === undefined ? SECRET : options.secret,
    ip: options.ip === undefined ? IP : options.ip,
    body: async () => {
      w.bodyReads += 1;
      return body;
    },
  });
}

const untouched = (): unknown => ({ notices: w.notices.rows.length, ledger: w.store.ledger.length, lookups: w.gateway.calls.getCharge, outbox: w.store.outbox.length });

describe("cabeçalho secreto", () => {
  it("o nome do cabeçalho é fixo: é o que se escreve no portal do gateway", () => {
    expect(GATEWAY_NOTICE_HEADER).toBe("x-webhook-secret");
  });

  it("sem cabeçalho, ou com outro valor: recusado, sem ler o corpo, sem guardar e sem consultar o gateway", async () => {
    const payment = await newPayment();
    w.gateway.pay(payment.merchantRef);
    const before = untouched();
    for (const secret of [null, "", "outro-valor-qualquer-com-mais-de-32-caracteres", SECRET.slice(0, -1), `${SECRET}x`, SECRET.toUpperCase(), ` ${SECRET}`]) {
      expect(await send(noticeBody(payment.merchantRef), { secret })).toEqual({ outcome: "refused" });
    }
    expect(w.bodyReads).toBe(0);
    expect(untouched()).toEqual(before);
    expect(payment.status).toBe("PENDING");
  });

  it("a comparação aceita só o valor inteiro", () => {
    const secret = new HeaderNoticeSecret(SECRET);
    expect(secret.matches(SECRET)).toBe(true);
    for (const other of ["", SECRET.slice(1), SECRET.slice(0, 32), `${SECRET}${SECRET}`, "é".repeat(40)]) expect(secret.matches(other)).toBe(false);
  });
});

describe("o aviso é só um gatilho (CLAUDE.md regra 3)", () => {
  it("pago no gateway: o aviso leva à consulta, que confirma; o aviso fica guardado como tratado", async () => {
    const payment = await newPayment();
    w.gateway.pay(payment.merchantRef);
    const body = noticeBody(payment.merchantRef);
    expect(await send(body)).toEqual({ outcome: "received", verification: "checked" });
    expect(payment.status).toBe("CAPTURED");
    expect(w.store.ledger.map((e) => e.entryType)).toEqual(["PAYMENT_REQUESTED", "PAYMENT_RECEIVED"]);
    expect(w.notices.rows).toEqual([{
      eventId: createHash("sha256").update(body, "utf8").digest("hex"), organizationId: "org-1", paymentId: payment.id,
      payload: JSON.parse(body), sourceIp: IP, attempts: 1, processed: true, error: null,
    }]);
  });

  it("um aviso que diz «pago» sem o gateway confirmar não muda nada", async () => {
    const payment = await newPayment();
    expect(await send(noticeBody(payment.merchantRef, "Success", { status: "Success", paid: true, amount: 1 }))).toEqual({ outcome: "received", verification: "checked" });
    expect(payment.status).toBe("PENDING");
    expect(w.store.ledger).toHaveLength(1);
    expect(w.store.outbox).toHaveLength(0);
    expect(w.notices.rows[0]).toMatchObject({ processed: true });
  });

  it("um aviso que diz «falhou» com o gateway a confirmar o pagamento: vale o gateway", async () => {
    const payment = await newPayment();
    w.gateway.pay(payment.merchantRef);
    expect(await send(noticeBody(payment.merchantRef, "Failed"))).toEqual({ outcome: "received", verification: "checked" });
    expect(payment.status).toBe("CAPTURED");
  });

  it("o aviso «Pending» que chega logo na criação não muda nada, e o de pagamento a seguir confirma", async () => {
    const payment = await newPayment();
    expect(await send(noticeBody(payment.merchantRef, "Pending"))).toEqual({ outcome: "received", verification: "checked" });
    expect(payment.status).toBe("PENDING");
    w.gateway.pay(payment.merchantRef);
    expect(await send(noticeBody(payment.merchantRef, "Success"))).toEqual({ outcome: "received", verification: "checked" });
    expect(payment.status).toBe("CAPTURED");
    expect(w.notices.rows.map((row) => [row.attempts, row.processed])).toEqual([[1, true], [1, true]]);
  });
});

describe("repetidos, desconhecidos e outros sistemas", () => {
  it("um aviso igual a um já tratado não volta a consultar o gateway nem duplica nada", async () => {
    const payment = await newPayment();
    w.gateway.pay(payment.merchantRef);
    const body = noticeBody(payment.merchantRef);
    await send(body);
    const lookups = w.gateway.calls.getCharge;
    expect(await send(body)).toEqual({ outcome: "repeated" });
    expect(await send(body)).toEqual({ outcome: "repeated" });
    expect(w.gateway.calls.getCharge).toBe(lookups);
    expect(w.notices.rows).toHaveLength(1);
    expect(w.notices.rows[0]?.attempts).toBe(3);
    expect(w.store.ledger).toHaveLength(2);
    expect(w.store.outbox).toHaveLength(1);
  });

  it("com o gateway em baixo responde na mesma, fica por tratar, e o mesmo aviso repetido volta a verificar", async () => {
    const payment = await newPayment();
    w.gateway.pay(payment.merchantRef);
    w.gateway.setDown(true);
    const body = noticeBody(payment.merchantRef);
    const first = await send(body);
    expect(first).toEqual({ outcome: "received", verification: "gateway_unavailable" });
    expect(noticeHttpStatus(first)).toBe(200);
    expect(payment.status).toBe("PENDING");
    expect(w.notices.rows[0]).toMatchObject({ processed: false, error: "gateway_unavailable", attempts: 1 });
    w.gateway.setDown(false);
    expect(await send(body)).toEqual({ outcome: "received", verification: "checked" });
    expect(payment.status).toBe("CAPTURED");
    expect(w.notices.rows).toHaveLength(1);
    expect(w.notices.rows[0]).toMatchObject({ processed: true, error: null, attempts: 2 });
  });

  it("identificador de outro sistema: ignorado, sem guardar e sem consultar o gateway", async () => {
    await newPayment();
    const before = untouched();
    for (const ref of ["VN0123456789ABC", "INV-2026-000123", "qualquer coisa"]) {
      expect(await send(noticeBody(ref))).toEqual({ outcome: "ignored", reason: "other_system" });
    }
    expect(untouched()).toEqual(before);
  });

  it("identificador com a forma dos nossos mas sem pagamento: ignorado, sem guardar e sem consultar o gateway", async () => {
    await newPayment();
    const before = untouched();
    expect(await send(noticeBody("VD0000000000000"))).toEqual({ outcome: "ignored", reason: "unknown_payment" });
    expect(untouched()).toEqual(before);
  });

  it("se a verificação rebentar, o aviso fica marcado e o erro sobe, para o gateway repetir", async () => {
    const payment = await newPayment();
    const broken: NoticeDeps = { ...w.deps, gateway: { createCharge: w.gateway.createCharge.bind(w.gateway), getCharge: async () => { throw new Error("resposta que não se lê"); } } };
    await expect(receiveGatewayNotice(broken, { secret: SECRET, ip: IP, body: async () => noticeBody(payment.merchantRef) })).rejects.toThrow("resposta que não se lê");
    expect(w.notices.rows[0]).toMatchObject({ processed: false, error: "verification_error" });
    expect(payment.status).toBe("PENDING");
  });
});

describe("corpo", () => {
  it("o que não é um aviso é recusado sem guardar nada", async () => {
    const payment = await newPayment();
    const before = untouched();
    const bodies = [
      "", "não é json", "null", "[]", "42", `"${payment.merchantRef}"`, "{}",
      JSON.stringify({ merchantTransactionId: 123 }), JSON.stringify({ merchantTransactionId: "" }), JSON.stringify({ merchantTransactionId: "V".repeat(65) }),
      JSON.stringify([{ merchantTransactionId: payment.merchantRef }]), JSON.stringify({ merchanttransactionid: payment.merchantRef }),
    ];
    for (const body of bodies) expect(await send(body)).toEqual({ outcome: "invalid" });
    expect(untouched()).toEqual(before);
  });

  it("um corpo maior do que o limite é recusado sem guardar nada", async () => {
    const payment = await newPayment();
    const before = untouched();
    expect(await send(noticeBody(payment.merchantRef, "Success", { filler: "x".repeat(NOTICE_MAX_BYTES) }))).toEqual({ outcome: "too_large" });
    // O limite conta bytes, não caracteres.
    expect(await send(noticeBody(payment.merchantRef, "Success", { filler: "é".repeat(NOTICE_MAX_BYTES / 2) }))).toEqual({ outcome: "too_large" });
    expect(untouched()).toEqual(before);
    const fits = noticeBody(payment.merchantRef, "Success", { filler: "x".repeat(NOTICE_MAX_BYTES - 400) });
    expect(new TextEncoder().encode(fits).length).toBeLessThanOrEqual(NOTICE_MAX_BYTES);
    expect(await send(fits)).toMatchObject({ outcome: "received" });
  });
});

describe("limite de pedidos", () => {
  it("vem antes de tudo: conta também os pedidos recusados, por endereço", async () => {
    const payment = await newPayment();
    w.gateway.pay(payment.merchantRef);
    for (let i = 0; i < NOTICE_RATE_LIMIT.max; i += 1) expect(await send("{}", { secret: "valor-errado" })).toEqual({ outcome: "refused" });
    // Com o valor certo e tudo: o endereço já gastou a janela.
    expect(await send(noticeBody(payment.merchantRef))).toEqual({ outcome: "limited", retryAfterSeconds: NOTICE_RATE_LIMIT.windowSeconds });
    expect(w.bodyReads).toBe(0);
    expect(payment.status).toBe("PENDING");
    // Outro endereço não paga por este.
    expect(await send(noticeBody(payment.merchantRef), { ip: "198.51.100.9" })).toEqual({ outcome: "received", verification: "checked" });
    w.now += NOTICE_RATE_LIMIT.windowSeconds * 1000;
    expect(await send(noticeBody(payment.merchantRef))).toEqual({ outcome: "repeated" });
  });

  it("sem endereço conhecido, todos partilham o mesmo limite", async () => {
    await send("{}", { ip: null });
    expect([...w.hits.keys()]).toEqual(["payments:notice:unknown"]);
  });
});

describe("resposta HTTP", () => {
  it("depois de aceite é sempre 200; antes disso, o código diz porquê sem pormenores", () => {
    const cases: [NoticeResult, number][] = [
      [{ outcome: "limited", retryAfterSeconds: 10 }, 429], [{ outcome: "refused" }, 401], [{ outcome: "too_large" }, 413], [{ outcome: "invalid" }, 400],
      [{ outcome: "ignored", reason: "other_system" }, 200], [{ outcome: "ignored", reason: "unknown_payment" }, 200], [{ outcome: "repeated" }, 200],
      [{ outcome: "received", verification: "checked" }, 200], [{ outcome: "received", verification: "gateway_unavailable" }, 200],
    ];
    for (const [result, status] of cases) expect(noticeHttpStatus(result)).toBe(status);
  });
});
