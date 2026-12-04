import { publicRequestStatus } from "@/application/billing/payment-requests";
import { paymentsDeps } from "@/infra/payments/container";

// O estado de um pedido de pagamento, para a página /pagar/<código> se actualizar sozinha (ADR-046 §3). Sem sessão:
// quem tem o código do link vê só o estado do pedido e o da referência, nada mais. Por pagar com um pagamento em
// curso, o caso de uso chama o verificador, que consulta o gateway no máximo uma vez de 10 em 10 segundos por
// pagamento. Limite por endereço (120 por minuto); o endereço vem só do X-Real-IP escrito pelo Nginx.
export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" } as const;

function reply(status: number, body: object, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { ...HEADERS, ...headers } });
}

export async function GET(request: Request, { params }: { params: Promise<{ codigo: string }> }): Promise<Response> {
  const ip = request.headers.get("x-real-ip");
  try {
    const deps = paymentsDeps();
    // Pagamentos desligados: nenhum código existe.
    if (deps === null) return reply(404, { error: "not_found" });
    const { codigo } = await params;
    const result = await publicRequestStatus(deps, codigo, ip);
    if (!result.ok) {
      if (result.code === "rate_limited") return reply(429, { error: "rate_limited" }, { "Retry-After": String(result.retryAfterSeconds) });
      return reply(404, { error: "not_found" });
    }
    return reply(200, { state: result.state, referenceState: result.referenceState });
  } catch (error) {
    // Só o nome do erro e nunca o código do link: quem o tem pode ver o pedido.
    console.error(JSON.stringify({ level: "error", event: "payment.public_status_failed", error: error instanceof Error ? error.name : "erro", ip }));
    return reply(503, { error: "unavailable" }, { "Retry-After": "10" });
  }
}
