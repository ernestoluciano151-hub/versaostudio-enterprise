// A tarefa dos e-mails de aviso das conversas (ADR-048 §3.6) com a base e o envio a fingir: quem recebe, quando, o
// que se grava e o que conta no resumo. As regras de tempo estão em tests/domain/conversation-service.test.ts; a base
// repete o limite em tests/db/conversation-service.test.ts.
import { describe, expect, it } from "vitest";
import {
  type ConversationEmailStore, type ConversationMailer, type PendingConversation, type SentEmail, notifyUnreadConversations,
} from "@/application/conversations/notify";
import type { ConversationEmailContent } from "@/domain/conversations/emails";

const NOW = new Date("2026-12-11T10:00:00Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
const SECRET = "Texto confidencial da mensagem";

const conversation = (over: Partial<PendingConversation> = {}): PendingConversation => ({
  organizationId: "org1", clientId: "cA", clientName: "Empresa A", projectId: null, projectLabel: null, audience: "CLIENT",
  unread: [{ id: "m1", createdAt: ago(20), authorName: "Carla Mendes" }],
  recipients: [{ userId: "u1", name: "Manuel dos Santos", email: "manuel@example.test", previous: null }],
  link: "https://app.test/cliente/mensagens/atendimento",
  ...over,
});

function fakes(pending: Record<string, PendingConversation[]>, opts: { configured?: boolean; failFor?: string; refuse?: boolean; brokenOrg?: string } = {}) {
  const sent: { to: string; content: ConversationEmailContent }[] = [];
  const recorded: SentEmail[] = [];
  const store: ConversationEmailStore = {
    organizations: async () => Object.keys(pending),
    pending: async (org) => {
      if (org === opts.brokenOrg) throw new Error("base em baixo");
      return pending[org] ?? [];
    },
    record: async (e) => {
      if (opts.refuse) return "refused";
      recorded.push(e);
      return "ok";
    },
  };
  const mailer: ConversationMailer = {
    configured: opts.configured ?? true,
    send: async (to, content) => {
      if (to === opts.failFor) throw new Error("Resend 500");
      sent.push({ to, content });
    },
  };
  return { deps: { store, mailer, clock: { now: () => NOW } }, sent, recorded };
}

describe("e-mails de aviso das conversas", () => {
  it("envia ao cliente a resposta por ler há 15 minutos e grava o e-mail com a mensagem avisada", async () => {
    const { deps, sent, recorded } = fakes({ org1: [conversation()] });
    const s = await notifyUnreadConversations(deps);
    expect(s).toEqual({ conversations: 1, sent: 1, waiting: 0, failed: 0, refused: 0, errors: 0 });
    expect(sent.map((e) => [e.to, e.content.subject])).toEqual([["manuel@example.test", "Tem uma resposta da equipa Versão Digital"]]);
    expect(recorded).toEqual([{ organizationId: "org1", clientId: "cA", projectId: null, recipientId: "u1", audience: "CLIENT", lastMessageId: "m1" }]);
  });

  it("o e-mail nunca leva o texto da mensagem", async () => {
    const { deps, sent } = fakes({ org1: [conversation({ unread: [{ id: "m1", createdAt: ago(20), authorName: "Carla Mendes" }] })] });
    await notifyUnreadConversations(deps);
    expect(JSON.stringify(sent)).not.toContain(SECRET);
    expect(sent[0]!.content.link).toBe("https://app.test/cliente/mensagens/atendimento");
  });

  it("à equipa só depois de 30 minutos, a cada destinatário", async () => {
    const team = conversation({
      audience: "TEAM", projectId: "p1", projectLabel: "PRJ-0001 · Vídeo",
      recipients: [{ userId: "c1", name: "Carla Mendes", email: "carla@example.test", previous: null }, { userId: "c2", name: "Rui", email: "rui@example.test", previous: null }],
    });
    const early = fakes({ org1: [team] });
    expect((await notifyUnreadConversations(early.deps)).sent).toBe(0);
    const late = fakes({ org1: [{ ...team, unread: [{ id: "m1", createdAt: ago(31), authorName: "Manuel" }] }] });
    expect((await notifyUnreadConversations(late.deps)).sent).toBe(2);
    expect(late.sent.map((e) => e.content.subject)).toEqual(["Mensagem por responder: Empresa A", "Mensagem por responder: Empresa A"]);
  });

  it("dentro da hora do último e-mail, nada sai", async () => {
    const c = conversation({ recipients: [{ userId: "u1", name: "Manuel", email: "manuel@example.test", previous: { sentAt: ago(30), lastMessageCreatedAt: ago(60) } }] });
    const { deps, sent } = fakes({ org1: [c] });
    expect(await notifyUnreadConversations(deps)).toMatchObject({ conversations: 1, sent: 0 });
    expect(sent).toEqual([]);
  });

  it("sem e-mail configurado não envia nem grava; conta como «por enviar»", async () => {
    const { deps, sent, recorded } = fakes({ org1: [conversation()] }, { configured: false });
    expect(await notifyUnreadConversations(deps)).toMatchObject({ sent: 0, waiting: 1 });
    expect(sent).toEqual([]);
    expect(recorded).toEqual([]);
  });

  it("um envio falhado não se grava (tenta-se na execução seguinte) e não pára os outros", async () => {
    const c = conversation({ recipients: [
      { userId: "u1", name: "Manuel", email: "falha@example.test", previous: null },
      { userId: "u2", name: "Ana", email: "ana@example.test", previous: null },
    ] });
    const { deps, recorded } = fakes({ org1: [c] }, { failFor: "falha@example.test" });
    expect(await notifyUnreadConversations(deps)).toMatchObject({ sent: 1, failed: 1 });
    expect(recorded.map((r) => r.recipientId)).toEqual(["u2"]);
  });

  it("a recusa da base conta à parte; uma organização partida não pára as outras", async () => {
    const refused = fakes({ org1: [conversation()] }, { refuse: true });
    expect(await notifyUnreadConversations(refused.deps)).toMatchObject({ sent: 0, refused: 1 });
    const broken = fakes({ org1: [conversation()], org2: [conversation({ organizationId: "org2" })] }, { brokenOrg: "org1" });
    expect(await notifyUnreadConversations(broken.deps)).toMatchObject({ sent: 1, errors: 1 });
  });
});
