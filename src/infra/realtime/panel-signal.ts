import "server-only";
import { randomBytes } from "node:crypto";
import pg from "pg";
import type { PanelSignal, PanelSignalSource } from "@/application/panels/live";
import { serverEnv } from "@/infra/config/env";

// Escuta dos avisos de mudança (ADR-038, migração 016): uma ligação à base, só para `LISTEN panel_change`. Cada
// aviso traz o id de uma organização e soma 1 ao contador dela, em memória. O sinal de uma organização é «época.n»:
// a época muda a cada (re)ligação, e com ela todos os sinais, para os painéis recarregarem o que se perdeu enquanto a
// escuta esteve em baixo. Responder a um browser não consulta a base.
//
// Em baixo, o sinal passa a mudar a cada minuto (`live: false`): os painéis recarregam mais devagar em vez de
// ficarem parados. Um só processo da aplicação (docker-compose.yml); com vários, cada um teria a sua escuta.

const CHANNEL = "panel_change";
/** Esperas entre tentativas de ligar, em ms; depois da última, repete a última. */
const RETRY_MS = [1_000, 5_000, 15_000, 30_000] as const;
/** Em baixo, o sinal muda uma vez por este período. */
export const DEGRADED_PERIOD_MS = 60_000;
/** Quanto uma pergunta espera pela primeira ligação antes de responder «em baixo». */
const FIRST_CONNECT_WAIT_MS = 1_500;
/** Organizações em memória antes de recomeçar a época (protecção; o estúdio tem uma). */
const MAX_ORGANIZATIONS = 10_000;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

interface Options {
  readonly connectionString: string;
  readonly now?: () => number;
  /** Para os testes: chamado depois de cada aviso contado. */
  readonly onChange?: (organizationId: string) => void;
}

export class PanelSignalHub implements PanelSignalSource {
  private client: pg.Client | null = null;
  private connecting: Promise<void> | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private attempt = 0;
  private epoch = "";
  private closed = false;
  private readonly counts = new Map<string, number>();
  private readonly now: () => number;

  constructor(private readonly options: Options) {
    this.now = options.now ?? Date.now;
  }

  get live(): boolean {
    return this.client !== null;
  }

  async signal(organizationId: string): Promise<PanelSignal> {
    this.start();
    if (!this.client && this.connecting) {
      await Promise.race([this.connecting, new Promise((resolve) => setTimeout(resolve, FIRST_CONNECT_WAIT_MS).unref())]);
    }
    if (!this.client) return { token: `off.${Math.floor(this.now() / DEGRADED_PERIOD_MS)}`, live: false };
    return { token: `${this.epoch}.${this.counts.get(organizationId) ?? 0}`, live: true };
  }

  /** Liga, se ainda não está ligado nem a ligar nem à espera de nova tentativa. */
  start(): void {
    if (this.closed || this.client || this.connecting || this.retryTimer) return;
    this.connecting = this.connect().finally(() => { this.connecting = null; });
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    await this.connecting;
    const c = this.client;
    this.client = null;
    if (c) await c.end().catch(() => undefined);
  }

  private async connect(): Promise<void> {
    const c = new pg.Client({ connectionString: this.options.connectionString, application_name: "versaostudio-panel-signal" });
    c.on("notification", (m) => {
      if (m.channel === CHANNEL && m.payload && ID.test(m.payload) && this.client === c) this.bump(m.payload);
    });
    c.on("error", (error) => this.lost(c, error));
    c.on("end", () => this.lost(c, null));
    try {
      await c.connect();
      await c.query(`LISTEN ${CHANNEL}`);
    } catch (error) {
      c.removeAllListeners();
      c.on("error", () => undefined);
      await c.end().catch(() => undefined);
      this.retry(error);
      return;
    }
    if (this.closed) {
      await c.end().catch(() => undefined);
      return;
    }
    this.counts.clear();
    this.epoch = randomBytes(6).toString("base64url");
    this.attempt = 0;
    this.client = c;
  }

  private bump(organizationId: string): void {
    if (!this.counts.has(organizationId) && this.counts.size >= MAX_ORGANIZATIONS) {
      this.counts.clear();
      this.epoch = randomBytes(6).toString("base64url");
    }
    this.counts.set(organizationId, (this.counts.get(organizationId) ?? 0) + 1);
    this.options.onChange?.(organizationId);
  }

  private lost(c: pg.Client, error: unknown): void {
    if (this.client !== c) return;
    this.client = null;
    c.removeAllListeners();
    c.on("error", () => undefined);
    c.end().catch(() => undefined);
    if (!this.closed) this.retry(error);
  }

  private retry(error: unknown): void {
    if (this.closed) return;
    // Só o nome do erro: a mensagem pode trazer o endereço da base.
    console.error(`[panel-signal] escuta em baixo (${error instanceof Error ? error.name : "ligação terminada"}); nova tentativa`);
    const wait = RETRY_MS[Math.min(this.attempt, RETRY_MS.length - 1)]!;
    this.attempt++;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.start();
    }, wait);
    this.retryTimer.unref();
  }
}

// Um só por processo, também durante o hot reload do `next dev` (como o cliente Prisma).
const globalForSignal = globalThis as unknown as { panelSignalHub?: PanelSignalHub };

export function liveDeps() {
  globalForSignal.panelSignalHub ??= new PanelSignalHub({ connectionString: serverEnv().DATABASE_URL });
  return { signals: globalForSignal.panelSignalHub };
}
