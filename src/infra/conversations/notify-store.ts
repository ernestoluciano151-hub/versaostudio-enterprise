import "server-only";
import type { ConversationEmailStore, ConversationMailer, PendingConversation, SentEmail } from "@/application/conversations/notify";
import { CONVERSATION_EMAIL_RULES, type ConversationEmailContent } from "@/domain/conversations/emails";
import { clientConversationHref, conversationOf, teamConversationHref } from "@/domain/conversations/links";
import { db } from "@/infra/db/prisma";
import { withTenant } from "@/infra/db/tenant";
import type { EmailMessage, ResendEmailSender } from "@/infra/email/resend";

// Os e-mails de aviso das conversas no Postgres e no Resend (ADR-048 §3.6). A lista das organizações vem de
// app_conversation_email_orgs (migração 030); tudo o resto lê-se e grava-se dentro de cada organização, sem
// utilizador (a tarefa não é ninguém). Nada aqui escreve nos registos o endereço, o nome ou o texto de ninguém.

const system = (organizationId: string) => ({ organizationId, userId: null });
const MINUTE = 60_000;
const conversationKey = (clientId: string, projectId: string | null) => `${clientId}/${projectId ?? ""}`;

/** O SQLSTATE de uma recusa da base vinda do adaptador do Prisma (como em src/infra/portal/store.ts). */
function pgCode(error: unknown): string | null {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { code?: unknown; originalCode?: unknown } } } })?.meta?.driverAdapterError?.cause;
  const code = cause?.originalCode ?? cause?.code;
  return typeof code === "string" ? code : null;
}

interface Recipient { readonly userId: string; readonly name: string; readonly email: string }

export class PrismaConversationEmailStore implements ConversationEmailStore {
  constructor(private readonly appUrl: string) {}

  async organizations(): Promise<readonly string[]> {
    const rows = await db().$queryRaw<{ organizationId: string }[]>`SELECT "organizationId" FROM app_conversation_email_orgs()`;
    return rows.map((r) => r.organizationId);
  }

  pending(organizationId: string, now: Date): Promise<readonly PendingConversation[]> {
    return withTenant(system(organizationId), async (tx) => {
      const horizon = new Date(now.getTime() - CONVERSATION_EMAIL_RULES.horizonDays * 24 * 60 * MINUTE);
      const messages = await tx.clientProjectMessage.findMany({
        where: { organizationId, readAt: null, createdAt: { gt: horizon } },
        select: { id: true, clientId: true, projectId: true, fromClient: true, createdAt: true, authorId: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      // Uma conversa por empresa, projecto e lado; só as que já têm uma mensagem fora do prazo.
      const groups = new Map<string, typeof messages>();
      for (const m of messages) {
        const key = `${conversationKey(m.clientId, m.projectId)}/${m.fromClient ? "TEAM" : "CLIENT"}`;
        groups.set(key, [...(groups.get(key) ?? []), m]);
      }
      const ripe = [...groups.values()].filter((g) => {
        const delay = CONVERSATION_EMAIL_RULES.delayMinutes[g[0]!.fromClient ? "TEAM" : "CLIENT"];
        return g.some((m) => m.createdAt.getTime() <= now.getTime() - delay * MINUTE);
      });
      if (ripe.length === 0) return [];

      const clientIds = [...new Set(ripe.map((g) => g[0]!.clientId))];
      const projectIds = [...new Set(ripe.flatMap((g) => (g[0]!.projectId === null ? [] : [g[0]!.projectId])))];
      const [clients, projects, clientUsers, managers, members, previous] = await Promise.all([
        tx.client.findMany({ where: { organizationId, id: { in: clientIds } }, select: { id: true, name: true } }),
        projectIds.length === 0 ? [] : tx.project.findMany({ where: { organizationId, id: { in: projectIds } }, select: { id: true, code: true, name: true, status: true } }),
        tx.clientUser.findMany({
          where: { organizationId, clientId: { in: clientIds }, user: { deletedAt: null } },
          select: { clientId: true, userId: true, user: { select: { name: true, email: true } } },
        }),
        tx.clientAccountManager.findMany({ where: { organizationId, clientId: { in: clientIds } }, select: { clientId: true, userId: true } }),
        tx.membership.findMany({
          where: { organizationId, isActive: true, user: { deletedAt: null } },
          select: { userId: true, role: true, user: { select: { name: true, email: true } } },
        }),
        tx.clientConversationEmail.findMany({
          where: { organizationId, clientId: { in: clientIds }, sentAt: { gt: new Date(horizon.getTime() - 24 * 60 * MINUTE) } },
          select: { clientId: true, projectId: true, recipientId: true, sentAt: true, lastMessage: { select: { createdAt: true } } },
          orderBy: { sentAt: "desc" },
        }),
      ]);
      const authors = await tx.user.findMany({ where: { id: { in: [...new Set(ripe.flatMap((g) => g.map((m) => m.authorId)))] } }, select: { id: true, name: true } });

      const clientName = new Map(clients.map((c) => [c.id, c.name]));
      const project = new Map(projects.map((p) => [p.id, p]));
      const authorName = new Map(authors.map((a) => [a.id, a.name]));
      const active = new Map(members.map((m) => [m.userId, m]));
      // Quem é da equipa não recebe o e-mail do cliente, mesmo que tenha também uma conta de cliente.
      const companyUsers = (clientId: string): Recipient[] => clientUsers
        .filter((u) => u.clientId === clientId && !active.has(u.userId))
        .map((u) => ({ userId: u.userId, name: u.user.name, email: u.user.email }));
      // D4: o gestor de conta, se ainda for membro activo; sem ele, o Financeiro e comercial.
      const salesTeam = (clientId: string): Recipient[] => {
        const manager = managers.find((m) => m.clientId === clientId && active.has(m.userId));
        const people = manager ? [active.get(manager.userId)!] : members.filter((m) => m.role === "FINANCE_MANAGER");
        return people.map((m) => ({ userId: m.userId, name: m.user.name, email: m.user.email }));
      };
      const lastEmail = new Map<string, { sentAt: Date; lastMessageCreatedAt: Date }>();
      for (const e of previous) {
        const key = `${conversationKey(e.clientId, e.projectId)}/${e.recipientId}`;
        if (!lastEmail.has(key)) lastEmail.set(key, { sentAt: e.sentAt, lastMessageCreatedAt: e.lastMessage.createdAt });
      }

      return ripe.flatMap((g): PendingConversation[] => {
        const first = g[0]!;
        const audience = first.fromClient ? "TEAM" : "CLIENT";
        const name = clientName.get(first.clientId);
        const p = first.projectId === null ? null : project.get(first.projectId);
        if (name === undefined || (first.projectId !== null && !p)) return [];
        // O cliente não vê os projectos cancelados: não se avisa de uma conversa que ele não pode abrir.
        if (audience === "CLIENT" && p?.status === "CANCELLED") return [];
        const people = audience === "CLIENT" ? companyUsers(first.clientId) : salesTeam(first.clientId);
        const path = audience === "CLIENT" ? clientConversationHref(first.projectId) : teamConversationHref(conversationOf(first.clientId, first.projectId));
        return [{
          organizationId, clientId: first.clientId, clientName: name, projectId: first.projectId,
          projectLabel: p ? `${p.code} · ${p.name}` : null, audience,
          unread: g.map((m) => ({ id: m.id, createdAt: m.createdAt, authorName: authorName.get(m.authorId) ?? (m.fromClient ? "Cliente" : "Equipa Versão Digital") })),
          recipients: people.map((r) => ({ ...r, previous: lastEmail.get(`${conversationKey(first.clientId, first.projectId)}/${r.userId}`) ?? null })),
          link: `${this.appUrl.replace(/\/+$/, "")}${path}`,
        }];
      });
    });
  }

  async record(email: SentEmail): Promise<"ok" | "refused"> {
    try {
      await withTenant(system(email.organizationId), (tx) =>
        tx.clientConversationEmail.create({
          data: {
            organizationId: email.organizationId, clientId: email.clientId, projectId: email.projectId, recipientId: email.recipientId,
            audience: email.audience, lastMessageId: email.lastMessageId,
          },
          select: { id: true },
        }));
      return "ok";
    } catch (error) {
      // 23514: a guarda da 030 (limite de uma hora, mensagem ou destinatário errados); 23505: mensagem já avisada.
      const code = pgCode(error);
      if (code === "23514" || code === "23505") return "refused";
      throw error;
    }
  }
}

const escapeHtml = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export function conversationEmailMessage(c: ConversationEmailContent): EmailMessage {
  const text = [c.greeting, "", ...c.paragraphs.flatMap((p) => [p, ""]), `${c.linkLabel}: ${c.link}`, "", c.signature].join("\n");
  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#2b1d12;max-width:560px">',
    `<p>${escapeHtml(c.greeting)}</p>`,
    ...c.paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`),
    `<p><a href="${escapeHtml(c.link)}" style="display:inline-block;background:#B8862A;color:#ffffff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold">${escapeHtml(c.linkLabel)}</a></p>`,
    `<p style="color:#7a6a5a;font-size:13px">${escapeHtml(c.signature)}</p>`,
    "</div>",
  ].join("");
  return { subject: c.subject, text, html };
}

export class ResendConversationMailer implements ConversationMailer {
  readonly configured = true;
  constructor(private readonly sender: Pick<ResendEmailSender, "send">) {}

  send(to: string, content: ConversationEmailContent): Promise<void> {
    return this.sender.send(to, conversationEmailMessage(content));
  }
}

/** Sem chave nem remetente do e-mail: nada se envia e nada se grava (a tarefa conta-os como «por enviar»). */
export const disabledConversationMailer: ConversationMailer = {
  configured: false,
  async send() {
    throw new Error("Envio de e-mail não configurado.");
  },
};
