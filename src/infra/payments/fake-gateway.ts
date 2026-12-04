// Gateway falso, para desenvolvimento e testes (ADR-046 §3). Guarda as cobranças em memória e deixa o teste
// dizer o que o «banco» faz a seguir: pagar, falhar, ficar em baixo. Não fala com a rede e não tem segredos.
//
// É recusado em produção: construir um com o ambiente «production» lança, para o arranque falhar em vez de a
// aplicação aceitar pagamentos que ninguém cobra.
import "server-only";
import { createHash } from "node:crypto";
import type {
  CreateChargeInput, CreateChargeResult, GatewayChargeSnapshot, GetChargeResult, PaymentGateway,
} from "@/application/billing/ports";
import type { GatewayChargeStatus } from "@/domain/billing/payment-verification";

/** Entidade que não existe no Multicaixa: uma referência falsa nunca se confunde com uma verdadeira. */
export const FAKE_ENTITY = "00000";
/** O banco tem dado 24 horas, mesmo quando se pedem 72 (ADR-046 D4). O falso faz o mesmo. */
export const FAKE_VALIDITY_HOURS = 24;

/**
 * A referência falsa sai do identificador da cobrança, e não de um contador: a base não aceita duas referências
 * iguais, e um contador recomeçava do 1 cada vez que a aplicação arranca.
 */
export function fakeReferenceFor(merchantRef: string): string {
  const digest = createHash("sha256").update(merchantRef, "utf8").digest();
  return String(900_000_000 + (digest.readUInt32BE(0) % 100_000_000));
}

/**
 * Marca do gateway falso, igual em todo o processo. O Next pode carregar este módulo mais do que uma vez (um por
 * conjunto de rotas): o `instanceof` falha entre eles, a marca não.
 */
const FAKE_BRAND = Symbol.for("versaostudio.payments.fakeGateway");

export function isFakeGateway(gateway: unknown): gateway is FakePaymentGateway {
  return typeof gateway === "object" && gateway !== null && (gateway as { [FAKE_BRAND]?: unknown })[FAKE_BRAND] === true;
}

export class FakeGatewayInProductionError extends Error {
  constructor() {
    super("O gateway de pagamentos falso não corre em produção.");
    this.name = "FakeGatewayInProductionError";
  }
}

interface FakeCharge {
  merchantRef: string;
  status: GatewayChargeStatus;
  rawStatus: string;
  amountMinor: bigint;
  currency: string;
  feeMinor: bigint | null;
  description: string;
  entity: string;
  reference: string;
  expiresAt: Date;
}

const RAW: Readonly<Record<GatewayChargeStatus, string>> = { PENDING: "Pending", CAPTURED: "Success", FAILED: "Failed", EXPIRED: "Expired", UNKNOWN: "Reversed" };

export interface FakeGatewayOptions {
  /** NODE_ENV. Com «production», o construtor lança. */
  readonly environment: string;
  readonly now?: () => Date;
}

export class FakePaymentGateway implements PaymentGateway {
  readonly [FAKE_BRAND] = true;
  private readonly charges = new Map<string, FakeCharge>();
  private readonly now: () => Date;
  private down = false;
  private rejectNext: string | null = null;
  private loseNextAnswer = false;
  /** Quantas vezes cada método foi chamado, para os testes contarem consultas. */
  readonly calls = { createCharge: 0, getCharge: 0 };

  constructor(options: FakeGatewayOptions) {
    if (options.environment === "production") throw new FakeGatewayInProductionError();
    this.now = options.now ?? (() => new Date());
  }

  async createCharge(input: CreateChargeInput): Promise<CreateChargeResult> {
    this.calls.createCharge += 1;
    if (this.down) return { outcome: "unconfirmed" };
    if (this.rejectNext !== null) {
      const code = this.rejectNext;
      this.rejectNext = null;
      return { outcome: "rejected", code };
    }
    // O gateway verdadeiro recusa um identificador repetido: é o que impede duas cobranças do mesmo pagamento.
    if (this.charges.has(input.merchantRef)) return { outcome: "rejected", code: "duplicate_merchant_ref" };
    const charge: FakeCharge = {
      merchantRef: input.merchantRef, status: "PENDING", rawStatus: RAW.PENDING, amountMinor: input.amountMinor, currency: input.currency, feeMinor: null,
      description: input.description, entity: FAKE_ENTITY, reference: fakeReferenceFor(input.merchantRef),
      expiresAt: new Date(this.now().getTime() + Math.min(input.validityHours, FAKE_VALIDITY_HOURS) * 3_600_000),
    };
    this.charges.set(input.merchantRef, charge);
    if (this.loseNextAnswer) {
      this.loseNextAnswer = false;
      return { outcome: "unconfirmed" };
    }
    return { outcome: "created", charge: this.snapshot(charge) };
  }

  async getCharge(merchantRef: string): Promise<GetChargeResult> {
    this.calls.getCharge += 1;
    if (this.down) return { outcome: "unavailable" };
    const charge = this.charges.get(merchantRef);
    return charge === undefined ? { outcome: "not_found" } : { outcome: "found", charge: this.snapshot(charge) };
  }

  // ── O que o teste manda o «banco» fazer ──

  /** O cliente pagou a referência. Com `amountMinor`, o banco confirma outro montante; com `feeMinor`, cobra essa comissão. */
  pay(merchantRef: string, amountMinor?: bigint, feeMinor?: bigint): void {
    const charge = this.require(merchantRef);
    charge.status = "CAPTURED";
    charge.rawStatus = RAW.CAPTURED;
    if (amountMinor !== undefined) charge.amountMinor = amountMinor;
    if (feeMinor !== undefined) charge.feeMinor = feeMinor;
  }

  /** O identificador da cobrança mais recente com esta referência, para o controlo de testes (e2e) a encontrar. */
  merchantRefFor(reference: string): string | null {
    let found: string | null = null;
    for (const charge of this.charges.values()) if (charge.reference === reference) found = charge.merchantRef;
    return found;
  }

  fail(merchantRef: string): void {
    const charge = this.require(merchantRef);
    charge.status = "FAILED";
    charge.rawStatus = RAW.FAILED;
  }

  /** O gateway responde com um estado que o site não conhece. */
  setUnknownStatus(merchantRef: string, rawStatus: string): void {
    const charge = this.require(merchantRef);
    charge.status = "UNKNOWN";
    charge.rawStatus = rawStatus;
  }

  /** A cobrança desaparece do gateway. */
  forget(merchantRef: string): void {
    this.charges.delete(merchantRef);
  }

  /** O gateway em baixo: criar fica por confirmar e consultar fica indisponível. */
  setDown(down: boolean): void {
    this.down = down;
  }

  /** A próxima cobrança é recusada com este código. */
  rejectNextCharge(code: string): void {
    this.rejectNext = code;
  }

  /** A próxima cobrança fica criada no gateway, mas a resposta perde-se (tempo limite). */
  loseNextCreateAnswer(): void {
    this.loseNextAnswer = true;
  }

  /** O que o gateway recebeu, para os testes conferirem o que foi enviado. */
  sent(merchantRef: string): { readonly amountMinor: bigint; readonly currency: string; readonly description: string } | null {
    const charge = this.charges.get(merchantRef);
    return charge === undefined ? null : { amountMinor: charge.amountMinor, currency: charge.currency, description: charge.description };
  }

  get size(): number {
    return this.charges.size;
  }

  private require(merchantRef: string): FakeCharge {
    const charge = this.charges.get(merchantRef);
    if (charge === undefined) throw new Error(`Gateway falso: não há cobrança ${merchantRef}.`);
    return charge;
  }

  private snapshot(charge: FakeCharge): GatewayChargeSnapshot {
    return {
      merchantRef: charge.merchantRef, status: charge.status, amountMinor: charge.amountMinor, currency: charge.currency, feeMinor: charge.feeMinor,
      providerRef: `fake-${charge.reference}`, rawStatus: charge.rawStatus,
      reference: { entity: charge.entity, reference: charge.reference, expiresAt: charge.expiresAt },
    };
  }
}
