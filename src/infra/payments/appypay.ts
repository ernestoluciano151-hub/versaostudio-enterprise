// Adaptador da AppyPay, o gateway do EasyPay (ADR-046 §3). É o único sítio que conhece a AppyPay: endereços,
// nomes dos campos, estados e códigos. A aplicação fala com ele pelo porto `PaymentGateway`.
//
// Regras deste ficheiro:
//  1. Criar uma cobrança nunca confirma um pagamento. A resposta de criação diz «Success» quando a referência
//     ficou criada, não quando foi paga. Daqui sai sempre «por confirmar» e sem montante: só a consulta confirma.
//  2. A consulta vai primeiro pelo identificador da cobrança no gateway (`GET /charges/{id}`), quando já se sabe,
//     que é o caminho que o VN INVOICE provou em produção a 03/12/2026. Sem ele, ou se essa leitura não servir,
//     procura pelo identificador nosso. Nos dois casos só aceita a cobrança que traz exactamente esse identificador.
//  3. Nenhum método lança por falha do gateway: devolve o desfecho. Na dúvida, «não se sabe», nunca «não existe».
//  4. Só as leituras se repetem. Uma criação sem resposta fica por confirmar e a aplicação consulta.
//  5. Segredos fora dos registos: o registo leva a operação, o desfecho, o estado HTTP e o código do gateway.
//     Nunca o token, as chaves, os endereços com dados, nem o corpo das respostas.
//  6. Cada pedido ao gateway deixa no registo quanto tempo levou (`appypay_timing`), também quando corre bem:
//     é assim que se sabe onde vai o tempo de uma referência (token, criação ou consulta).
import "server-only";
import { z } from "zod";
import type {
  CreateChargeInput, CreateChargeResult, GatewayChargeSnapshot, GatewayReference, GetChargeResult, PaymentGateway,
} from "@/application/billing/ports";
import { GATEWAY_CURRENCY, gatewayDecimalToMinor, minorToGatewayDecimal } from "@/domain/billing/gateway-amount";
import { parseGatewayDate, toGatewayDate } from "@/domain/billing/gateway-date";
import { translateGatewayStatus } from "@/domain/billing/payment-verification";

/**
 * Os dois ambientes da AppyPay (documentação lida em 04/12/2026). O `resource` é público, não é segredo. O
 * ambiente de testes tem outro endereço de token, não só outro `resource`.
 */
export const APPYPAY_ENVIRONMENTS = {
  test: {
    apiBaseUrl: "https://gwy-api-tst.appypay.co.ao/v2.0",
    tokenUrl: "https://login.microsoftonline.com/appypaydev.onmicrosoft.com/oauth2/token",
    resource: "2aed7612-de64-46b5-9e59-1f48f8902d14",
  },
  production: {
    apiBaseUrl: "https://gwy-api.appypay.co.ao/v2.0",
    tokenUrl: "https://login.microsoftonline.com/auth.appypay.co.ao/oauth2/token",
    resource: "bee57785-7a19-4f1c-9c8d-aa03f2f0e333",
  },
} as const;

export interface AppyPayTimeouts {
  readonly tokenMs: number;
  readonly createMs: number;
  readonly readMs: number;
}

/** Criar uma referência passa pelo banco e pode demorar. As leituras são curtas e repetem-se uma vez. */
export const APPYPAY_TIMEOUTS: AppyPayTimeouts = { tokenMs: 10_000, createMs: 30_000, readMs: 15_000 };

/** O que vai para o registo. Sem segredos por construção: só estes campos. */
export interface AppyPayLogEntry {
  readonly op: "token" | "create" | "get";
  readonly outcome: string;
  readonly httpStatus?: number;
  readonly code?: string;
}

/** Quanto tempo levou um pedido ao gateway. Sem segredos por construção: só estes campos. */
export interface AppyPayTimingEntry {
  readonly op: "token" | "create" | "get";
  /** Milissegundos, do envio ao fim da resposta. */
  readonly ms: number;
  readonly httpStatus?: number;
  /** Sem resposta: tempo limite ou rede. */
  readonly reason?: "timeout" | "network";
  /** Token pedido antes de fazer falta (`keepTokenWarm`): ninguém esperou por ele. */
  readonly ahead?: true;
}

/** Corre `run` daqui a `ms` milissegundos e devolve como desmarcar. */
export type AppyPaySchedule = (run: () => void, ms: number) => () => void;

export interface AppyPayConfig {
  readonly apiBaseUrl: string;
  readonly tokenUrl: string;
  readonly resource: string;
  readonly clientId: string;
  readonly clientSecret: string;
  /** Chave da aplicação de referências. O método de pagamento é `REF_<chave>`. */
  readonly referenceKey: string;
  /**
   * Pedir a validade em `paymentInfo.dueDate`. Por omissão, não pede: a AppyPay respondeu a 03/12/2026 que a
   * validade se define no portal do EasyPay, e o VN INVOICE cobra sem este campo. O site guarda a data que o
   * gateway devolve (ADR-046 D4). Ligado só para ensaiar o campo no ambiente de testes.
   */
  readonly requestDueDate?: boolean;
  readonly fetch?: typeof fetch;
  readonly now?: () => Date;
  readonly timeouts?: Partial<AppyPayTimeouts>;
  /** Espera antes de repetir uma leitura. */
  readonly retryDelayMs?: number;
  readonly log?: (entry: AppyPayLogEntry) => void;
  readonly timing?: (entry: AppyPayTimingEntry) => void;
  /** O relógio da renovação antecipada do token. Por omissão, `setTimeout` que não segura o processo. */
  readonly schedule?: AppyPaySchedule;
}

export class AppyPayConfigError extends Error {
  constructor(field: string) {
    // Só o nome do campo: o valor pode ser um segredo.
    super(`Configuração da AppyPay inválida: ${field}.`);
    this.name = "AppyPayConfigError";
  }
}

const MERCHANT_REF = /^[a-zA-Z0-9]{1,15}$/;
/** O identificador da cobrança no gateway (um UUID na resposta de criação). Outra coisa não vai no caminho do pedido. */
const CHARGE_ID = /^[A-Za-z0-9-]{1,64}$/;
const ENTITY = /^\d{3,10}$/;
const REFERENCE_NUMBER = /^\d{9,15}$/;
/** O token dura uma hora. Deixa de se usar um minuto antes de acabar. */
const TOKEN_MARGIN_MS = 60_000;
const TOKEN_MAX_MS = 3_600_000;
/** Sem `expires_in` legível, o token vale pouco tempo em vez de valer para sempre. */
const TOKEN_FALLBACK_MS = 300_000;
const MAX_BODY_CHARS = 1_000_000;
const RETRY_DELAY_MS = 250;
/** Com `keepTokenWarm`, o token novo pede-se cinco minutos antes de o guardado deixar de se usar. */
export const TOKEN_AHEAD_MS = 300_000;
/** Sem token, a renovação antecipada tenta outra vez daqui a um minuto (e o pedido que precisar dele pede-o). */
export const TOKEN_WARM_RETRY_MS = 60_000;
/** Nunca se renova mais de uma vez por minuto, mesmo com tokens que duram pouco. */
const TOKEN_WARM_MIN_MS = 60_000;

const defaultSchedule: AppyPaySchedule = (run, ms) => {
  const timer = setTimeout(run, ms);
  // A renovação não segura o processo: quando a aplicação pára, pára também.
  timer.unref();
  return () => clearTimeout(timer);
};

// ── O que se lê do gateway (CLAUDE.md, regra 14). Tudo opcional: o que faltar decide-se abaixo, não lança. ──

const referenceSchema = z.object({
  referenceNumber: z.union([z.string(), z.number()]).nullish(),
  entity: z.union([z.string(), z.number()]).nullish(),
  dueDate: z.string().nullish(),
});

const responseStatusSchema = z.object({
  successful: z.boolean().nullish(),
  status: z.string().nullish(),
  code: z.union([z.string(), z.number()]).nullish(),
  reference: referenceSchema.nullish(),
});

const createResponseSchema = z.object({
  id: z.string().nullish(),
  responseStatus: responseStatusSchema.nullish(),
  reference: referenceSchema.nullish(),
});

const paymentSchema = z.object({
  id: z.string().nullish(),
  merchantTransactionId: z.string().nullish(),
  amount: z.union([z.string(), z.number()]).nullish(),
  currency: z.string().nullish(),
  status: z.string().nullish(),
  reference: referenceSchema.nullish(),
  // Comissão da cobrança, em kwanzas e no mesmo formato do montante. O VN INVOICE leu-a assim em produção a
  // 03/12/2026: 25,00 Kz numa referência de 6.500,00 Kz. Falta vê-la no primeiro pagamento real do site.
  applicationFeeAmount: z.union([z.string(), z.number()]).nullish(),
});

const listResponseSchema = z.object({ payments: z.array(z.unknown()) });
const oneResponseSchema = z.object({ payment: paymentSchema });

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.union([z.string(), z.number()]).nullish(),
});

type Reply =
  | { readonly kind: "http"; readonly status: number; readonly json: unknown }
  /** Não houve resposta: rede, tempo limite, ou sem token. */
  | { readonly kind: "none"; readonly reason: string };

const isHttps = (url: URL): boolean => url.protocol === "https:";
const isLoopback = (url: URL): boolean => url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost");

function checkedUrl(value: string, field: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new AppyPayConfigError(field);
  }
  // Fora de uma máquina local (os testes), só HTTPS: o token e as chaves nunca viajam em claro.
  if (!isHttps(url) && !isLoopback(url)) throw new AppyPayConfigError(field);
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") throw new AppyPayConfigError(field);
  return value.replace(/\/+$/, "");
}

/** Código do gateway para o registo e para o motivo da falha: curto e sem texto livre. */
function safeCode(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value).replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 40);
  return text === "" ? null : text;
}

function readReference(raw: z.infer<typeof referenceSchema> | null | undefined): GatewayReference | null {
  if (raw === null || raw === undefined) return null;
  const entity = raw.entity === null || raw.entity === undefined ? "" : String(raw.entity).trim();
  const reference = raw.referenceNumber === null || raw.referenceNumber === undefined ? "" : String(raw.referenceNumber).trim();
  const expiresAt = parseGatewayDate(raw.dueDate);
  // Uma referência a que falte a entidade, o número ou a validade não se mostra a ninguém.
  if (!ENTITY.test(entity) || !REFERENCE_NUMBER.test(reference) || expiresAt === null) return null;
  return { entity, reference, expiresAt };
}

function readAmount(value: string | number | null | undefined): bigint | null {
  if (value === null || value === undefined) return null;
  try {
    return gatewayDecimalToMinor(value);
  } catch {
    return null;
  }
}

export class AppyPayGateway implements PaymentGateway {
  // Campos privados a sério (#): não aparecem em JSON.stringify nem num registo do objecto.
  readonly #apiBaseUrl: string;
  readonly #tokenUrl: string;
  readonly #resource: string;
  readonly #clientId: string;
  readonly #clientSecret: string;
  readonly #paymentMethod: string;
  readonly #requestDueDate: boolean;
  readonly #fetch: typeof fetch;
  readonly #now: () => Date;
  readonly #timeouts: AppyPayTimeouts;
  readonly #retryDelayMs: number;
  readonly #log: (entry: AppyPayLogEntry) => void;
  readonly #timing: (entry: AppyPayTimingEntry) => void;
  readonly #schedule: AppyPaySchedule;
  #token: { readonly value: string; readonly until: number } | null = null;
  #tokenInFlight: Promise<string | null> | null = null;
  #warm = false;
  #cancelWarm: (() => void) | null = null;

  constructor(config: AppyPayConfig) {
    this.#apiBaseUrl = checkedUrl(config.apiBaseUrl, "apiBaseUrl");
    this.#tokenUrl = checkedUrl(config.tokenUrl, "tokenUrl");
    if (config.resource.trim() === "") throw new AppyPayConfigError("resource");
    if (config.clientId.trim() === "") throw new AppyPayConfigError("clientId");
    if (config.clientSecret.trim() === "") throw new AppyPayConfigError("clientSecret");
    if (!/^[A-Za-z0-9-]+$/.test(config.referenceKey)) throw new AppyPayConfigError("referenceKey");
    this.#resource = config.resource;
    this.#clientId = config.clientId;
    this.#clientSecret = config.clientSecret;
    this.#paymentMethod = `REF_${config.referenceKey}`;
    this.#requestDueDate = config.requestDueDate ?? false;
    this.#fetch = config.fetch ?? fetch;
    this.#now = config.now ?? (() => new Date());
    this.#timeouts = { ...APPYPAY_TIMEOUTS, ...config.timeouts };
    this.#retryDelayMs = config.retryDelayMs ?? RETRY_DELAY_MS;
    this.#log = config.log ?? ((entry) => console.warn(JSON.stringify({ level: "warn", event: "appypay", ...entry })));
    this.#timing = config.timing ?? ((entry) => console.info(JSON.stringify({ level: "info", event: "appypay_timing", ...entry })));
    this.#schedule = config.schedule ?? defaultSchedule;
  }

  /**
   * Mantém um token pronto: pede-o já e, daí em diante, cinco minutos antes de o guardado deixar de se usar. Assim
   * uma referência nunca espera pelo token. Chamar outra vez não abre outra renovação. Só para o servidor da
   * aplicação: a tarefa periódica corre poucos segundos e não precisa.
   */
  keepTokenWarm(): void {
    if (this.#warm) return;
    this.#warm = true;
    void this.#renewAhead();
  }

  /** Pára a renovação antecipada. O token guardado continua a servir até acabar. */
  stopTokenWarm(): void {
    this.#warm = false;
    this.#cancelWarm?.();
    this.#cancelWarm = null;
  }

  async createCharge(input: CreateChargeInput): Promise<CreateChargeResult> {
    // O que o gateway recusaria de certeza nem sai daqui: não há cobrança, e não se gasta um identificador.
    if (!MERCHANT_REF.test(input.merchantRef)) return this.#rejected("invalid_merchant_ref");
    if (input.currency !== GATEWAY_CURRENCY) return this.#rejected("unsupported_currency");
    if (input.amountMinor <= 0n) return this.#rejected("invalid_amount");
    if (!Number.isFinite(input.validityHours) || input.validityHours <= 0) return this.#rejected("invalid_validity");

    const rest = {
      currency: GATEWAY_CURRENCY,
      description: input.description,
      merchantTransactionId: input.merchantRef,
      paymentMethod: this.#paymentMethod,
      ...(this.#requestDueDate
        ? { paymentInfo: { dueDate: toGatewayDate(new Date(this.#now().getTime() + input.validityHours * 3_600_000)) } }
        : {}),
    };
    // O montante vai como número, escrito a partir do texto «6500.00»: nenhuma conta em vírgula flutuante.
    const body = `{"amount":${minorToGatewayDecimal(input.amountMinor)},${JSON.stringify(rest).slice(1)}`;

    const reply = await this.#call("create", `${this.#apiBaseUrl}/charges`, { method: "POST", body, timeoutMs: this.#timeouts.createMs });
    if (reply.kind === "none") return this.#unconfirmed(reply.reason);

    const parsed = createResponseSchema.safeParse(reply.json);
    const status = parsed.success ? parsed.data.responseStatus : null;

    if (reply.status === 200 || reply.status === 201) {
      if (status?.successful === false) return this.#rejected(`appypay_${safeCode(status.code) ?? safeCode(status.status) ?? "refused"}`, reply.status);
      if (!parsed.success || status?.successful !== true) return this.#unconfirmed("bad_body", reply.status);
      const reference = readReference(status.reference) ?? readReference(parsed.data.reference);
      // Aceite mas sem referência legível: a cobrança pode existir. A consulta dirá.
      if (reference === null) return this.#unconfirmed("no_reference", reply.status);
      return {
        outcome: "created",
        charge: {
          merchantRef: input.merchantRef,
          // Regra 1 deste ficheiro: «Success» aqui é «referência criada». Nunca pago, nunca com montante.
          status: "PENDING",
          amountMinor: null,
          currency: null,
          providerRef: parsed.data.id ?? null,
          rawStatus: status.status?.slice(0, 40) ?? null,
          reference,
        },
      };
    }

    // 202 é o modo assíncrono; 408 e 429 não dizem se a cobrança ficou criada; 5xx é o gateway em baixo.
    if (reply.status < 400 || reply.status === 408 || reply.status === 429 || reply.status >= 500) return this.#unconfirmed("http", reply.status);
    return this.#rejected(status?.successful === false && safeCode(status.code) !== null ? `appypay_${safeCode(status.code)}` : `http_${reply.status}`, reply.status);
  }

  async getCharge(merchantRef: string, providerRef: string | null = null): Promise<GetChargeResult> {
    if (!MERCHANT_REF.test(merchantRef)) return { outcome: "not_found" };
    if (providerRef !== null && CHARGE_ID.test(providerRef)) {
      const byId = await this.#getById(merchantRef, providerRef);
      if (byId !== null) return byId;
    }
    return this.#search(merchantRef);
  }

  /**
   * `GET /charges/{id}`. Devolve `null` quando a resposta não serve e vale a pena procurar pelo identificador nosso
   * (404, corpo que não se lê, outra cobrança). Com o gateway em baixo devolve logo «indisponível»: procurar a
   * seguir só repetia a falha.
   */
  async #getById(merchantRef: string, providerRef: string): Promise<GetChargeResult | null> {
    const reply = await this.#read(`${this.#apiBaseUrl}/charges/${encodeURIComponent(providerRef)}`);
    if (reply.kind === "none") return this.#unavailable(reply.reason);
    if (reply.status >= 500) return this.#unavailable("http", reply.status);
    if (reply.status !== 200) return this.#fallback("by_id_http", reply.status);
    const parsed = oneResponseSchema.safeParse(reply.json);
    if (!parsed.success) return this.#fallback("by_id_bad_body", 200);
    const payment = parsed.data.payment;
    // Regra 2: a cobrança tem de ser a nossa, pelos dois identificadores.
    if (payment.merchantTransactionId !== merchantRef || (payment.id !== null && payment.id !== undefined && payment.id !== providerRef)) {
      return this.#fallback("by_id_mismatch", 200);
    }
    return { outcome: "found", charge: this.#snapshot(merchantRef, payment) };
  }

  /** `GET /charges?merchantTransactionId=`: a procura pelo identificador nosso. */
  async #search(merchantRef: string): Promise<GetChargeResult> {
    const reply = await this.#read(`${this.#apiBaseUrl}/charges?merchantTransactionId=${encodeURIComponent(merchantRef)}`);
    if (reply.kind === "none") return this.#unavailable(reply.reason);

    if (reply.status === 404) {
      // Um 404 só quer dizer «não existe» se for o gateway a dizê-lo, com a estrutura dele. Um 404 de um
      // proxy ou de um endereço errado não fecha pagamentos.
      const told = createResponseSchema.safeParse(reply.json);
      return told.success && told.data.responseStatus?.successful === false ? { outcome: "not_found" } : this.#unavailable("bad_body", 404);
    }
    if (reply.status !== 200) return this.#unavailable("http", reply.status);

    const list = listResponseSchema.safeParse(reply.json);
    if (!list.success) return this.#unavailable("bad_body", 200);
    if (list.data.payments.length === 0) return { outcome: "not_found" };

    const payments = list.data.payments.map((item) => paymentSchema.safeParse(item));
    const matches = payments.flatMap((item) => (item.success && item.data.merchantTransactionId === merchantRef ? [item.data] : []));
    // Regra 2. Vieram cobranças e nenhuma é a nossa: o filtro não foi aplicado, e não se sabe se a nossa existe.
    if (matches.length === 0) return this.#unavailable("filter_ignored", 200);
    const ids = new Set(matches.map((item) => item.id ?? ""));
    if (ids.size !== 1) return this.#unavailable("ambiguous", 200);

    return { outcome: "found", charge: this.#snapshot(merchantRef, matches[0]!) };
  }

  /** Uma leitura, repetida uma vez sem resposta ou com 5xx (regra 4). */
  async #read(url: string): Promise<Reply> {
    const reply = await this.#call("get", url, { method: "GET", timeoutMs: this.#timeouts.readMs });
    if (reply.kind === "http" && reply.status < 500) return reply;
    await new Promise((resolve) => setTimeout(resolve, this.#retryDelayMs));
    return this.#call("get", url, { method: "GET", timeoutMs: this.#timeouts.readMs });
  }

  #snapshot(merchantRef: string, payment: z.infer<typeof paymentSchema>): GatewayChargeSnapshot {
    return {
      merchantRef,
      status: translateGatewayStatus(payment.status),
      amountMinor: readAmount(payment.amount),
      currency: typeof payment.currency === "string" ? payment.currency.trim().toUpperCase() : null,
      feeMinor: readAmount(payment.applicationFeeAmount),
      providerRef: payment.id ?? null,
      rawStatus: payment.status?.slice(0, 40) ?? null,
      reference: readReference(payment.reference),
    };
  }

  // ── Desfechos, com registo ──

  #rejected(code: string, httpStatus?: number): CreateChargeResult {
    this.#log({ op: "create", outcome: "rejected", code, ...(httpStatus === undefined ? {} : { httpStatus }) });
    return { outcome: "rejected", code };
  }

  #unconfirmed(code: string, httpStatus?: number): CreateChargeResult {
    this.#log({ op: "create", outcome: "unconfirmed", code, ...(httpStatus === undefined ? {} : { httpStatus }) });
    return { outcome: "unconfirmed" };
  }

  /** A leitura pelo identificador da cobrança não serviu: regista-se e procura-se pelo identificador nosso. */
  #fallback(code: string, httpStatus: number): null {
    this.#log({ op: "get", outcome: "fallback", code, httpStatus });
    return null;
  }

  #unavailable(code: string, httpStatus?: number): GetChargeResult {
    this.#log({ op: "get", outcome: "unavailable", code, ...(httpStatus === undefined ? {} : { httpStatus }) });
    return { outcome: "unavailable" };
  }

  // ── Rede ──

  /** Um pedido autenticado. Com 401, o token guardado deita-se fora e tenta-se uma vez com um novo. */
  async #call(op: "create" | "get", url: string, request: { method: "GET" | "POST"; body?: string; timeoutMs: number }): Promise<Reply> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const token = await this.#accessToken();
      if (token === null) return { kind: "none", reason: "no_token" };
      const reply = await this.#send(op, url, {
        method: request.method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          "Accept-Language": "pt-BR",
          ...(request.body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(request.body === undefined ? {} : { body: request.body }),
      }, request.timeoutMs);
      // Um 401 quer dizer que o pedido não foi tratado: repetir é seguro, mesmo numa criação.
      if (reply.kind === "http" && reply.status === 401 && attempt === 0) {
        if (this.#token?.value === token) this.#token = null;
        this.#log({ op, outcome: "token_refused", httpStatus: 401 });
        continue;
      }
      return reply;
    }
    return { kind: "none", reason: "no_token" };
  }

  async #send(op: AppyPayTimingEntry["op"], url: string, init: RequestInit, timeoutMs: number, ahead = false): Promise<Reply> {
    const started = performance.now();
    const took = (): number => Math.max(0, Math.round(performance.now() - started));
    const extra = ahead ? { ahead: true as const } : {};
    try {
      // `redirect: "error"`: o token não segue para outro endereço.
      const response = await this.#fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
      const text = await response.text();
      this.#timing({ op, ms: took(), httpStatus: response.status, ...extra });
      let json: unknown = null;
      if (text.length <= MAX_BODY_CHARS) {
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
      }
      return { kind: "http", status: response.status, json };
    } catch (error) {
      // Só o nome do erro: a mensagem pode trazer o endereço.
      const reason = error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network";
      this.#timing({ op, ms: took(), reason, ...extra });
      return { kind: "none", reason };
    }
  }

  /** Token em cache, com um só pedido de token em curso de cada vez. `null` quando não se consegue. */
  async #accessToken(): Promise<string | null> {
    if (this.#token !== null && this.#now().getTime() < this.#token.until) return this.#token.value;
    return this.#newToken(false);
  }

  /** Um só pedido de token em curso de cada vez, venha de um pedido à API ou da renovação antecipada. */
  #newToken(ahead: boolean): Promise<string | null> {
    this.#tokenInFlight ??= this.#requestToken(ahead).finally(() => {
      this.#tokenInFlight = null;
    });
    return this.#tokenInFlight;
  }

  /** Pede um token novo, mesmo com o guardado ainda válido, e marca a próxima renovação. */
  async #renewAhead(): Promise<void> {
    if (!this.#warm) return;
    const token = await this.#newToken(true);
    if (!this.#warm) return;
    const delay = token !== null && this.#token !== null
      ? Math.max(this.#token.until - this.#now().getTime() - TOKEN_AHEAD_MS, TOKEN_WARM_MIN_MS)
      : TOKEN_WARM_RETRY_MS;
    this.#cancelWarm = this.#schedule(() => void this.#renewAhead(), delay);
  }

  async #requestToken(ahead: boolean): Promise<string | null> {
    const form = new URLSearchParams({
      grant_type: "client_credentials", client_id: this.#clientId, client_secret: this.#clientSecret, resource: this.#resource,
    });
    const reply = await this.#send("token", this.#tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: form.toString(),
    }, this.#timeouts.tokenMs, ahead);
    if (reply.kind === "none") {
      this.#log({ op: "token", outcome: "failed", code: reply.reason });
      return null;
    }
    const parsed = reply.status === 200 ? tokenResponseSchema.safeParse(reply.json) : null;
    if (parsed === null || !parsed.success) {
      // Credenciais ou `resource` errados dão 400 ou 401. O código do erro (AADSTS…) fica no corpo, que não se regista.
      this.#log({ op: "token", outcome: "failed", httpStatus: reply.status });
      return null;
    }
    const seconds = Number(parsed.data.expires_in);
    const lifetime = Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, TOKEN_MAX_MS) : TOKEN_FALLBACK_MS;
    this.#token = { value: parsed.data.access_token, until: this.#now().getTime() + Math.max(lifetime - TOKEN_MARGIN_MS, 0) };
    return parsed.data.access_token;
  }
}
