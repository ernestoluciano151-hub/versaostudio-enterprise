// Servidor HTTP falso da AppyPay, para os testes do adaptador (ADR-046 §7). Corre em 127.0.0.1, numa porta
// livre, e imita o que a documentação descreve: o token do Azure AD, criar uma cobrança por referência e
// ler uma cobrança pelo identificador dela e procurar cobranças pelo identificador nosso. Os valores são todos de teste: nenhum é uma credencial verdadeira.
import { randomUUID } from "node:crypto";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export type FakeRoute = "token" | "create" | "list" | "get";

export interface FakeRequest {
  readonly route: FakeRoute | "other";
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export interface FakeReply {
  readonly status: number;
  readonly json?: unknown;
  readonly text?: string;
  /** Espera antes de responder, para os tempos limite. */
  readonly delayMs?: number;
  readonly headers?: Readonly<Record<string, string>>;
  /** Com `true`, o servidor trata o pedido como se nada fosse forçado e só depois responde isto. */
  readonly afterDefault?: boolean;
  /** Com `true`, a resposta é a normal, só que atrasada por `delayMs`. */
  readonly passthrough?: boolean;
}

export interface FakeCharge {
  readonly id: string;
  readonly merchantTransactionId: string;
  /** O número tal como veio escrito no corpo: «6500.00». */
  readonly amountText: string;
  amount: number | string;
  currency: string;
  status: string;
  reference: { referenceNumber: string; dueDate: string; entity: string } | null;
}

export interface FakeCredentials {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly resource: string;
}

export const FAKE_ENTITY = "00123";
/** Código inventado para o identificador repetido: a documentação não diz qual é o verdadeiro. */
export const FAKE_DUPLICATE_CODE = 799;

export class FakeAppyPayServer {
  readonly requests: FakeRequest[] = [];
  readonly charges = new Map<string, FakeCharge>();
  readonly validTokens = new Set<string>();
  /** Validade que o «banco» dá quando o pedido não traz `dueDate`. */
  defaultDueDate = "2026-12-05T10:00:00";
  /** O que o servidor diz em `expires_in`. `null`: não diz. */
  expiresIn: string | number | null = "3599";
  private readonly forced: Record<FakeRoute, FakeReply[]> = { token: [], create: [], list: [], get: [] };
  private readonly timers = new Set<NodeJS.Timeout>();
  private server: Server | null = null;
  private port = 0;
  private sequence = 0;

  constructor(private readonly credentials: FakeCredentials) {}

  async start(): Promise<void> {
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        const method = req.method ?? "GET";
        const route: FakeRequest["route"] =
          method === "POST" && url.pathname === "/tenant/oauth2/token" ? "token"
            : method === "POST" && url.pathname === "/v2.0/charges" ? "create"
              : method === "GET" && url.pathname === "/v2.0/charges" ? "list"
                : method === "GET" && url.pathname.startsWith("/v2.0/charges/") ? "get" : "other";
        const headers: Record<string, string> = {};
        for (const [name, value] of Object.entries(req.headers)) headers[name] = Array.isArray(value) ? value.join(", ") : (value ?? "");
        const request: FakeRequest = { route, method, path: url.pathname, query: url.searchParams, headers, body: Buffer.concat(chunks).toString("utf8") };
        this.requests.push(request);
        this.answer(res, this.handle(request));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    this.server = server;
    this.port = (server.address() as AddressInfo).port;
  }

  async stop(): Promise<void> {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    const server = this.server;
    this.server = null;
    if (server === null) return;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  get origin(): string {
    return `http://127.0.0.1:${this.port}`;
  }
  get apiBaseUrl(): string {
    return `${this.origin}/v2.0`;
  }
  get tokenUrl(): string {
    return `${this.origin}/tenant/oauth2/token`;
  }

  /** A próxima resposta desta rota é esta, em vez da normal. Várias chamadas fazem fila. */
  next(route: FakeRoute, reply: FakeReply): void {
    this.forced[route].push(reply);
  }

  /** A próxima resposta desta rota é a normal, mas só chega passado este tempo. */
  delay(route: FakeRoute, delayMs: number): void {
    this.forced[route].push({ status: 0, delayMs, passthrough: true });
  }

  count(route: FakeRequest["route"]): number {
    return this.requests.filter((r) => r.route === route).length;
  }

  last(route: FakeRoute): FakeRequest {
    const found = this.requests.filter((r) => r.route === route).at(-1);
    if (found === undefined) throw new Error(`Servidor falso: nenhum pedido em ${route}.`);
    return found;
  }

  /** O cliente pagou no Multicaixa. A documentação mostra «SUCCESS» em maiúsculas na consulta. */
  pay(merchantRef: string, status = "SUCCESS"): void {
    this.charge(merchantRef).status = status;
  }

  charge(merchantRef: string): FakeCharge {
    const found = this.charges.get(merchantRef);
    if (found === undefined) throw new Error(`Servidor falso: não há cobrança ${merchantRef}.`);
    return found;
  }

  /** Os tokens emitidos deixam de valer, como quando passam da hora. */
  revokeTokens(): void {
    this.validTokens.clear();
  }

  /** A cobrança como a consulta a devolve (forma do exemplo da documentação, com datas de 7 casas). */
  listed(charge: FakeCharge): Record<string, unknown> {
    return {
      id: charge.id, merchantTransactionId: charge.merchantTransactionId, type: "Charge", operation: "Payment", amount: charge.amount,
      currency: charge.currency, status: charge.status, description: "Pagamento", disputes: false, applicationFeeAmount: 25,
      paymentMethod: "REF_xxxx", createdDate: "2026-12-04T10:00:00.1234567", updatedDate: "2026-12-04T10:00:01.7654321",
      options: null, reference: charge.reference,
    };
  }

  private handle(request: FakeRequest): FakeReply {
    if (request.route === "other") return { status: 404, text: "<html>Not Found</html>" };
    const forced = this.forced[request.route].shift();
    if (forced !== undefined && forced.afterDefault !== true && forced.passthrough !== true) return forced;
    const normal = request.route === "token" ? this.token(request)
      : !this.authorized(request) ? { status: 401, text: "" }
        : request.route === "create" ? this.create(request) : request.route === "get" ? this.one(request) : this.list(request);
    if (forced?.passthrough === true) return { ...normal, ...(forced.delayMs === undefined ? {} : { delayMs: forced.delayMs }) };
    return forced ?? normal;
  }

  private token(request: FakeRequest): FakeReply {
    const form = new URLSearchParams(request.body);
    const ok = form.get("grant_type") === "client_credentials" && form.get("client_id") === this.credentials.clientId
      && form.get("client_secret") === this.credentials.clientSecret && form.get("resource") === this.credentials.resource
      && (request.headers["content-type"] ?? "").startsWith("application/x-www-form-urlencoded");
    if (!ok) return { status: 401, json: { error: "invalid_client", error_description: "AADSTS7000215: Invalid client secret provided." } };
    this.sequence += 1;
    const token = `test-token-${this.sequence}-${randomUUID()}`;
    this.validTokens.add(token);
    return { status: 200, json: { token_type: "Bearer", ...(this.expiresIn === null ? {} : { expires_in: this.expiresIn }), resource: this.credentials.resource, access_token: token } };
  }

  private authorized(request: FakeRequest): boolean {
    const header = request.headers.authorization ?? "";
    return header.startsWith("Bearer ") && this.validTokens.has(header.slice("Bearer ".length));
  }

  private create(request: FakeRequest): FakeReply {
    let body: { amount?: number; currency?: string; merchantTransactionId?: string; paymentInfo?: { dueDate?: string } };
    try {
      body = JSON.parse(request.body) as typeof body;
    } catch {
      return { status: 400, json: { responseStatus: { successful: false, status: "Failed", code: 400, message: "Invalid body" } } };
    }
    const merchantTransactionId = body.merchantTransactionId ?? "";
    const id = randomUUID();
    if (this.charges.has(merchantTransactionId)) {
      return { status: 400, json: { id, responseStatus: { successful: false, status: "Failed", code: FAKE_DUPLICATE_CODE, message: "Duplicated merchantTransactionId", source: "REF", sourceDetails: null } } };
    }
    this.sequence += 1;
    const reference = { referenceNumber: String(123_456_000 + this.sequence), dueDate: body.paymentInfo?.dueDate ?? this.defaultDueDate, entity: FAKE_ENTITY };
    const amountText = /"amount":([^,}]+)/.exec(request.body)?.[1] ?? "";
    this.charges.set(merchantTransactionId, { id, merchantTransactionId, amountText, amount: body.amount ?? 0, currency: body.currency ?? "", status: "Pending", reference });
    // Como no exemplo da documentação: «Success» e 101 querem dizer que a referência ficou criada.
    return { status: 200, json: { id, responseStatus: { successful: true, status: "Success", code: 101, message: "The request has been accepted for processing.", source: "REF", sourceDetails: null, reference } } };
  }

  private list(request: FakeRequest): FakeReply {
    const wanted = request.query.get("merchantTransactionId");
    const found = [...this.charges.values()].filter((c) => c.merchantTransactionId === wanted);
    return { status: 200, json: { payments: found.map((c) => this.listed(c)) } };
  }

  /** `GET /charges/{id}`: `{ payment }`, como o VN INVOICE a lê em produção. Sem a cobrança, o 404 do gateway. */
  private one(request: FakeRequest): FakeReply {
    const id = decodeURIComponent(request.path.slice("/v2.0/charges/".length));
    const found = [...this.charges.values()].find((c) => c.id === id);
    if (found === undefined) return { status: 404, json: { id, responseStatus: { successful: false, status: "Failed", code: 404, message: "Not found" } } };
    return { status: 200, json: { payment: this.listed(found) } };
  }

  private answer(res: ServerResponse, reply: FakeReply): void {
    const send = (): void => {
      const body = reply.json !== undefined ? JSON.stringify(reply.json) : (reply.text ?? "");
      res.writeHead(reply.status, { "Content-Type": reply.json !== undefined ? "application/json" : "text/html", ...reply.headers });
      res.end(body);
    };
    if (reply.delayMs === undefined) return send();
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (!res.destroyed) send();
    }, reply.delayMs);
    this.timers.add(timer);
  }
}
