// Reconciliação dos pagamentos por referência (ADR-046 §3, proposta §7). Corre pelo deploy/payments-reconcile.sh
// (cron, de 5 em 5 minutos), num contentor descartável «payments-tools» com só a ligação da app à base, os três
// valores com que se consulta a AppyPay e a chave do e-mail. É a rede de segurança do aviso do gateway: percorre os
// pagamentos por confirmar e entrega cada um ao verificador único, que consulta o gateway e só então muda o
// estado. Depois envia os comprovativos de pagamento que estão na fila (ADR-046 D6). O resumo tem só contagens;
// cada alerta novo sai numa linha de registo com os identificadores do pagamento, uma só vez.
//
// Saída: 0 tudo verificado · 1 há alertas, erros, consultas sem resposta ou comprovativos por enviar ·
//        2 a tarefa falhou · 3 pagamentos desligados · 4 o gateway não respondeu a nenhuma consulta (ou a três seguidas).
import { sendPaymentReceipts } from "@/application/billing/payment-receipts";
import { reconcileAwaitingPayments } from "@/application/billing/verify-payment";
import { parsePaymentsToolsEnv } from "@/infra/config/env";
import { setDatabaseUrl } from "@/infra/db/prisma";
import { ResendEmailSender } from "@/infra/email/resend";
import { taskGatewayFor } from "@/infra/payments/container";
import { PrismaReceiptQueue, ResendReceiptMailer, disabledReceiptMailer } from "@/infra/payments/receipts";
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
  // Os comprovativos não dependem do gateway: saem mesmo com ele em baixo. Um erro aqui não esconde o resumo acima.
  let receiptTrouble = 0;
  try {
    const mailer = env.RESEND_API_KEY && env.EMAIL_FROM
      ? new ResendReceiptMailer(new ResendEmailSender({ apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM }))
      : disabledReceiptMailer;
    const receipts = await sendPaymentReceipts({ queue: new PrismaReceiptQueue(), mailer });
    console.log(`comprovativos: enviados ${receipts.sent}, a repetir ${receipts.retrying}, desistidos ${receipts.failed}`
      + (receipts.waitingForEmail > 0 ? `, por enviar ${receipts.waitingForEmail} (envio de e-mail não configurado)` : ""));
    receiptTrouble = receipts.retrying + receipts.failed + receipts.waitingForEmail;
  } catch (error) {
    process.stderr.write(`ERRO comprovativos: ${error instanceof Error ? error.message.split("\n")[0] : "falhou"}\n`);
    receiptTrouble = 1;
  }
  await prisma.$disconnect();
  const gatewayDown = summary.stoppedEarly || (summary.unavailable > 0 && summary.checked === 0);
  process.exit(gatewayDown ? 4 : summary.alerts + summary.errors + summary.unavailable + receiptTrouble > 0 ? 1 : 0);
} catch (error) {
  process.stderr.write(`ERRO: ${error instanceof Error ? error.message.split("\n")[0] : "reconciliação falhou"}\n`);
  process.exit(2);
}
