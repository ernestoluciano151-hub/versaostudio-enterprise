// O que os três painéis de negócio (ADR-036, Fase 7) partilham: o resultado das escritas, o limite de ritmo e as
// verificações de âmbito. Cada painel tem o seu ficheiro (finance.ts, sales.ts, content.ts).
import type { z } from "zod";
import { type Actor, scopeOf } from "@/domain/identity/authorization";
import type { Permission } from "@/domain/identity/permissions";
import type { RateLimiter } from "@/application/storage/ports";

export type BusinessFailure =
  | { readonly ok: false; readonly code: "forbidden" }
  | { readonly ok: false; readonly code: "invalid"; readonly message: string }
  | { readonly ok: false; readonly code: "not_found" }
  | { readonly ok: false; readonly code: "conflict" }
  | { readonly ok: false; readonly code: "rate_limited"; readonly retryAfterSeconds: number };

export type BusinessResult<T = object> = ({ readonly ok: true } & T) | BusinessFailure;

export type WriteOutcome = "ok" | "conflict";

/** O que chega de um formulário: cada campo do esquema como texto (o Zod valida e restringe). */
export type FormInput<S extends z.ZodType> = { readonly [K in keyof z.input<S>]-?: string };

export interface Option {
  readonly id: string;
  readonly label: string;
}

export interface Amount {
  readonly currency: string;
  readonly amountMinor: bigint;
}

export const ID = /^[A-Za-z0-9_-]{8,64}$/;
export const FORBIDDEN: BusinessFailure = { ok: false, code: "forbidden" };
export const NOT_FOUND: BusinessFailure = { ok: false, code: "not_found" };
export const CONFLICT: BusinessFailure = { ok: false, code: "conflict" };
export const invalid = (message: string): BusinessFailure => ({ ok: false, code: "invalid", message });
export const all = (actor: Actor, p: Permission) => scopeOf(actor, p) === "all";
export const can = (actor: Actor, p: Permission) => scopeOf(actor, p) !== null;
export const noTags = (v: string) => !/[<>]/.test(v);

export const BUSINESS_RATE_LIMITS = { write: { max: 60, windowSeconds: 600 }, report: { max: 10, windowSeconds: 3600 } } as const;

export async function limited(limiter: RateLimiter, actor: Actor, area: string, bucket: keyof typeof BUSINESS_RATE_LIMITS): Promise<BusinessFailure | null> {
  const l = BUSINESS_RATE_LIMITS[bucket];
  const r = await limiter.hit(`${area}:${bucket}:${actor.userId}`, l.max, l.windowSeconds);
  return r.allowed ? null : { ok: false, code: "rate_limited", retryAfterSeconds: r.retryAfterSeconds };
}

/** Soma por moeda, AOA primeiro. */
export function byCurrency(rows: readonly Amount[]): Amount[] {
  const m = new Map<string, bigint>();
  for (const r of rows) m.set(r.currency, (m.get(r.currency) ?? 0n) + r.amountMinor);
  return [...m].map(([currency, amountMinor]) => ({ currency, amountMinor })).sort((a, b) => (a.currency === "AOA" ? -1 : b.currency === "AOA" ? 1 : a.currency.localeCompare(b.currency)));
}

export const aoaOf = (rows: readonly Amount[] | null) => rows?.find((r) => r.currency === "AOA")?.amountMinor ?? 0n;

/** «AAAA-MM-DD» → a data (DATE, 00:00 UTC); mal escrita → null. */
export function parseDateOnly(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCDate() === Number(m[3]) && d.getUTCMonth() === Number(m[2]) - 1 ? d : null;
}
