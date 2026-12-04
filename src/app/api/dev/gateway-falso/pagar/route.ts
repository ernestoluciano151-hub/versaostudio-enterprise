// Controlo do gateway falso, só para desenvolvimento e testes no browser (e2e): faz de banco e marca uma referência
// como paga. A página /pagar e a tarefa continuam a confirmar pelo verificador único, que consulta o gateway (aqui,
// o falso): nada nesta rota muda a base.
//
// Em produção não existe: responde 404 antes de ler o pedido. O gateway falso também não pode existir em produção
// (o construtor lança), e com a AppyPay, de testes ou verdadeira, a rota responde 404 da mesma forma.
import { z } from "zod";
import { paymentsDeps } from "@/infra/payments/container";
import { isFakeGateway } from "@/infra/payments/fake-gateway";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  reference: z.string().regex(/^9[0-9]{8}$/),
  /** Comissão a devolver na consulta, em cêntimos de kwanza. */
  feeMinor: z.string().regex(/^[0-9]{1,12}$/).optional(),
});

const notFound = () => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request): Promise<Response> {
  if (process.env.NODE_ENV === "production") return notFound();
  const gateway = paymentsDeps()?.gateway;
  if (!isFakeGateway(gateway)) return notFound();
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return new Response(null, { status: 400, headers: { "Cache-Control": "no-store" } });
  const merchantRef = gateway.merchantRefFor(parsed.data.reference);
  if (merchantRef === null) return notFound();
  gateway.pay(merchantRef, undefined, parsed.data.feeMinor === undefined ? undefined : BigInt(parsed.data.feeMinor));
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
