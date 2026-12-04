import { GATEWAY_NOTICE_HEADER, NOTICE_MAX_BYTES, noticeHttpStatus, receiveGatewayNotice } from "@/application/billing/receive-gateway-notice";
import { paymentNoticeDeps } from "@/infra/payments/container";

// Aviso da AppyPay (ADR-046 §3). É um gatilho: o corpo não muda nenhum estado, só diz que pagamento verificar, e a
// verificação consulta o gateway (src/application/billing/receive-gateway-notice.ts). Fora do middleware (não há
// sessão) e sem verificação de origem: quem chama é o servidor do gateway, autenticado pelo cabeçalho secreto.
// As respostas não dizem nada do que se passou cá dentro, e os registos não levam o corpo nem o cabeçalho.
export const dynamic = "force-dynamic";

function reply(status: number, headers: Record<string, string> = {}): Response {
  return Response.json({ received: status === 200 }, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

export async function POST(request: Request): Promise<Response> {
  // O endereço vem só do Nginx (deploy/nginx): nunca de um cabeçalho que o cliente possa escrever.
  const ip = request.headers.get("x-real-ip");
  try {
    const deps = paymentNoticeDeps();
    // Pagamentos desligados: não há valor com que comparar o cabeçalho, por isso ninguém está autorizado.
    if (deps === null) return reply(401);
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (!Number.isFinite(declared) || declared > NOTICE_MAX_BYTES) return reply(413);

    const result = await receiveGatewayNotice(deps, { secret: request.headers.get(GATEWAY_NOTICE_HEADER), ip, body: () => request.text() });
    const quiet = result.outcome === "received" || result.outcome === "repeated" || (result.outcome === "ignored" && result.reason === "other_system");
    if (!quiet) {
      console.warn(JSON.stringify({ level: "warn", event: "payment.notice", outcome: result.outcome, ...(result.outcome === "ignored" ? { reason: result.reason } : {}), ip }));
    }
    return reply(noticeHttpStatus(result), result.outcome === "limited" ? { "Retry-After": String(result.retryAfterSeconds) } : {});
  } catch (error) {
    // Só o nome do erro: a mensagem pode trazer dados do pedido.
    console.error(JSON.stringify({ level: "error", event: "payment.notice_failed", error: error instanceof Error ? error.name : "erro", ip }));
    return reply(503);
  }
}
