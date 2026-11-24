"use server";
import { headers } from "next/headers";
import { type SubmitLeadResult, submitPublicLead } from "@/application/leads/submit-public-lead";
import { leadDeps } from "@/infra/leads/container";

// Envio do formulário de orçamento (SP-3, ADR-032). O IP vem só de X-Real-IP, escrito pelo Nginx (ADR-014 §2.5).

export type QuoteState = { readonly status: "idle" } | SubmitLeadResult;

export async function submitQuote(_previous: QuoteState, form: FormData): Promise<QuoteState> {
  const raw: Record<string, string | undefined> = {};
  let count = 0;
  for (const [key, value] of form.entries()) {
    if (typeof value !== "string" || key.startsWith("$") || ++count > 40) continue;
    raw[key] = value.slice(0, 4_000);
  }
  const h = await headers();
  try {
    return await submitPublicLead(leadDeps(), raw, { ip: h.get("x-real-ip"), userAgent: h.get("user-agent") });
  } catch (error) {
    console.error(`[leads] envio: ${error instanceof Error ? error.name : "erro"}`);
    return { status: "unavailable" };
  }
}
