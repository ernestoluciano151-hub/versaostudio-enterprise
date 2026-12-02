import "server-only";
import { headers } from "next/headers";
import type { RequestContext } from "@/application/identity/ports";

/** Contexto do pedido. O IP vem só de X-Real-IP, escrito pelo Nginx (ADR-014 §2.5), como na equipa. */
export async function clientRequestContext(): Promise<RequestContext> {
  const h = await headers();
  return { headers: new Headers(h), ip: h.get("x-real-ip"), userAgent: h.get("user-agent") };
}
