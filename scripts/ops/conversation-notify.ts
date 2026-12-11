// Avisos por e-mail das conversas com o cliente (ADR-048 §3.6, D3 e D4). Corre pelo deploy/conversation-notify.sh
// (cron, de 5 em 5 minutos), num contentor descartável «conversation-tools» com só a ligação da app à base e a chave
// do e-mail. Ao cliente: uma resposta da equipa por ler há mais de 15 minutos. À equipa: uma mensagem do cliente por
// ler há mais de 30 minutos, ao gestor de conta (sem ele, ao Financeiro e comercial). No máximo um e-mail por
// conversa, por pessoa, por hora. O e-mail não leva o texto da mensagem. O resumo tem só contagens.
//
// Saída: 0 tudo enviado, nada a enviar, ou o e-mail não está configurado (o verify.sh já o mostra) · 1 há e-mails
// falhados, recusados ou erros · 2 a tarefa falhou.
import { notifyUnreadConversations } from "@/application/conversations/notify";
import { parseConversationToolsEnv } from "@/infra/config/env";
import { PrismaConversationEmailStore, ResendConversationMailer, disabledConversationMailer } from "@/infra/conversations/notify-store";
import { setDatabaseUrl } from "@/infra/db/prisma";
import { ResendEmailSender } from "@/infra/email/resend";

try {
  const env = parseConversationToolsEnv(process.env);
  const prisma = setDatabaseUrl(env.DATABASE_URL);
  const mailer = env.RESEND_API_KEY && env.EMAIL_FROM
    ? new ResendConversationMailer(new ResendEmailSender({ apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM }))
    : disabledConversationMailer;
  const s = await notifyUnreadConversations({ store: new PrismaConversationEmailStore(env.APP_URL), mailer, clock: { now: () => new Date() } });
  console.log(`conversas: vistas ${s.conversations}, e-mails enviados ${s.sent}, falhados ${s.failed}, recusados pela base ${s.refused}, erros ${s.errors}`
    + (s.waiting > 0 ? `, por enviar ${s.waiting} (envio de e-mail não configurado)` : ""));
  await prisma.$disconnect();
  process.exit(s.failed + s.refused + s.errors > 0 ? 1 : 0);
} catch (error) {
  process.stderr.write(`ERRO: ${error instanceof Error ? error.message.split("\n")[0] : "avisos das conversas falharam"}\n`);
  process.exit(2);
}
