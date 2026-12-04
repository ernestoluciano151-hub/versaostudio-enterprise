// Reconciliação dos pagamentos por referência (ADR-046 §3, proposta §7). Corre pelo deploy/payments-reconcile.sh
// (cron, de 5 em 5 minutos), num contentor descartável «payments-tools» com só a ligação da app à base e os três
// valores com que se consulta a AppyPay. É a rede de segurança do aviso do gateway: percorre os pagamentos por
// confirmar e entrega cada um ao verificador único, que consulta o gateway e só então muda o estado. O resumo
// tem só contagens; cada alerta novo sai numa linha de registo com os identificadores do pagamento, uma só vez.
//
// Saída: 0 tudo verificado · 1 há alertas, erros ou consultas sem resposta · 2 a tarefa falhou ·
//        3 pagamentos desligados · 4 o gateway não respondeu a nenhuma consulta (ou a três seguidas).
import { reconcileAwaitingPayments } from "@/application/billing/verify-payment";
import { parsePaymentsToolsEnv } from "@/infra/config/env";
import { setDatabaseUrl } from "@/infra/db/prisma";
import { taskGatewayFor } from "@/infra/payments/container";
import { AuditPaymentAlerts, PrismaPaymentsStore } from "@/infra/payments/store";

try {
  const env = parsePaymentsToolsEnv(process.env);
  const gateway = taskGatewayFor(env);
  if (gateway === null) {
    process.stderr.write("AVISO: pagamentos desligados (PAYMENTS_GATEWAY por definir); nada a verificar.\n");
    process.exit(3);
  }
  const prisma = setDatabaseUrl(env.DATABASE_URL);
  const summary = await reconcileAwaitingPayments({
    store: new PrismaPaymentsStore(), gateway, alerts: new AuditPaymentAlerts(), clock: { now: () => new Date() },
    // A tarefa consulta sempre (throttle: false): o limite da página aberta não é para ela, e não recebe o Redis.
    limiter: { hit: async () => ({ allowed: true, retryAfterSeconds: 0 }) },
  });
  console.log(`pagamentos: verificados ${summary.checked}, confirmados ${summary.captured}, falhados ${summary.failed}, expirados ${summary.expired}, `
    + `alertas ${summary.alerts}, sem resposta do gateway ${summary.unavailable}, erros ${summary.errors}${summary.stoppedEarly ? " (parou: gateway em baixo)" : ""}`);
  await prisma.$disconnect();
  const gatewayDown = summary.stoppedEarly || (summary.unavailable > 0 && summary.checked === 0);
  process.exit(gatewayDown ? 4 : summary.alerts + summary.errors + summary.unavailable > 0 ? 1 : 0);
} catch (error) {
  process.stderr.write(`ERRO: ${error instanceof Error ? error.message.split("\n")[0] : "reconciliação falhou"}\n`);
  process.exit(2);
}
