// A conversa de atendimento e os e-mails de aviso (ADR-048 Etapa 2): as chaves e os links da conversa, o horário de
// atendimento (§3.4), a primeira mensagem de um pedido (§3.1) e quando sai um e-mail e o que diz (§3.6, D3 e D4).
// Regras puras.
import { describe, expect, it } from "vitest";
import { CONVERSATION_EMAIL_RULES, conversationEmailContent, emailDue } from "@/domain/conversations/emails";
import { SERVICE_HOURS_NOTICE, withinServiceHours } from "@/domain/conversations/hours";
import {
  CLIENT_SERVICE_CONVERSATION, clientConversationHref, conversationKeyToString, conversationOf, parseConversationKey, teamConversationHref,
} from "@/domain/conversations/links";
import { requestMessageBody } from "@/domain/conversations/request-message";
import { MESSAGE_MAX } from "@/domain/portal/messages";

const NOW = new Date("2026-12-11T10:00:00Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
const msg = (id: string, minutes: number) => ({ id, createdAt: ago(minutes) });

describe("a chave da conversa", () => {
  it("projecto ou atendimento da empresa, ida e volta pelo texto do formulário", () => {
    expect(conversationOf("c1", "p1")).toEqual({ kind: "project", projectId: "p1" });
    expect(conversationOf("c1", null)).toEqual({ kind: "service", clientId: "c1" });
    for (const key of [conversationOf("c1", "p1"), conversationOf("c1", null)]) expect(parseConversationKey(conversationKeyToString(key))).toEqual(key);
    expect(conversationKeyToString(conversationOf("c1", null))).toBe("c:c1");
  });

  it("recusa o que não é uma chave", () => {
    for (const raw of ["p1", "x:p1", "p:", "c:", "p:../p1", "c:a b", `p:${"a".repeat(65)}`, 42, null, undefined, { kind: "project" }]) {
      expect(parseConversationKey(raw), String(raw)).toBeNull();
    }
  });

  it("os links da equipa e do cliente escapam o identificador", () => {
    expect(teamConversationHref(conversationOf("c 1", null))).toBe("/admin/atendimento/empresa/c%201");
    expect(teamConversationHref(conversationOf("c1", "p/1"))).toBe("/admin/atendimento/projecto/p%2F1");
    expect(clientConversationHref(null)).toBe(`/cliente/mensagens/${CLIENT_SERVICE_CONVERSATION}`);
    expect(clientConversationHref("p1")).toBe("/cliente/mensagens/p1");
  });
});

describe("horário de atendimento (§3.4)", () => {
  it("segunda a sexta, das 8h às 18h, hora de Luanda (UTC+1)", () => {
    // 11/12/2026 é sexta-feira.
    expect(withinServiceHours(new Date("2026-12-11T07:00:00Z"))).toBe(true); // 8h00 em Luanda
    expect(withinServiceHours(new Date("2026-12-11T06:59:00Z"))).toBe(false); // 7h59
    expect(withinServiceHours(new Date("2026-12-11T16:59:00Z"))).toBe(true); // 17h59
    expect(withinServiceHours(new Date("2026-12-11T17:00:00Z"))).toBe(false); // 18h00
    expect(withinServiceHours(new Date("2026-12-12T10:00:00Z"))).toBe(false); // sábado
    expect(withinServiceHours(new Date("2026-12-13T10:00:00Z"))).toBe(false); // domingo
    // Domingo às 23h30 UTC já é segunda às 0h30 em Luanda: fora de horas, mas segunda.
    expect(withinServiceHours(new Date("2026-12-13T23:30:00Z"))).toBe(false);
    expect(withinServiceHours(new Date("2026-12-14T07:30:00Z"))).toBe(true);
  });

  it("o aviso diz o horário e que a mensagem fica registada", () => {
    expect(SERVICE_HOURS_NOTICE).toContain("segunda a sexta, das 8h às 18h");
    expect(SERVICE_HOURS_NOTICE).toContain("fica registada");
  });
});

describe("a primeira mensagem de um pedido (§3.1)", () => {
  it("o serviço, a data pretendida e a descrição", () => {
    expect(requestMessageBody({ serviceName: "Produção de vídeo", desiredBy: new Date("2027-01-15T00:00:00Z"), description: "Um vídeo institucional." }))
      .toBe("Pedido de serviço: Produção de vídeo\nPara: 15/01/2027\n\nUm vídeo institucional.");
    expect(requestMessageBody({ serviceName: "Fotografia", desiredBy: null, description: "Fotos da equipa." })).toBe("Pedido de serviço: Fotografia\n\nFotos da equipa.");
  });

  it("uma descrição longa é cortada para caber no limite das mensagens", () => {
    const body = requestMessageBody({ serviceName: "Fotografia", desiredBy: new Date("2027-01-15T00:00:00Z"), description: "x".repeat(5000) });
    expect(body.length).toBeLessThanOrEqual(MESSAGE_MAX);
    expect(body.endsWith("…")).toBe(true);
  });
});

describe("quando sai o e-mail (D3 e D4)", () => {
  it("ao cliente depois de 15 minutos, à equipa depois de 30", () => {
    expect(CONVERSATION_EMAIL_RULES.delayMinutes).toEqual({ CLIENT: 15, TEAM: 30 });
    expect(emailDue("CLIENT", [msg("m1", 14)], null, NOW)).toBeNull();
    expect(emailDue("CLIENT", [msg("m1", 15)], null, NOW)?.id).toBe("m1");
    expect(emailDue("TEAM", [msg("m1", 29)], null, NOW)).toBeNull();
    expect(emailDue("TEAM", [msg("m1", 30)], null, NOW)?.id).toBe("m1");
  });

  it("avisa a mais recente das que passaram o prazo; as que ainda não passaram esperam", () => {
    expect(emailDue("CLIENT", [msg("m1", 50), msg("m2", 20), msg("m3", 5)], null, NOW)?.id).toBe("m2");
  });

  it("no máximo um por hora à mesma pessoa, na mesma conversa", () => {
    const previous = { sentAt: ago(59), lastMessageCreatedAt: ago(90) };
    expect(emailDue("CLIENT", [msg("m2", 20)], previous, NOW)).toBeNull();
    expect(emailDue("CLIENT", [msg("m2", 20)], { ...previous, sentAt: ago(60) }, NOW)?.id).toBe("m2");
  });

  it("uma mensagem já avisada não volta a dar e-mail, mesmo passada a hora", () => {
    expect(emailDue("CLIENT", [msg("m1", 200)], { sentAt: ago(180), lastMessageCreatedAt: ago(200) }, NOW)).toBeNull();
  });

  it("mensagens com mais de 7 dias não contam", () => {
    expect(emailDue("TEAM", [msg("m1", 7 * 24 * 60 + 1)], null, NOW)).toBeNull();
    expect(emailDue("TEAM", [msg("m1", 7 * 24 * 60 - 1)], null, NOW)?.id).toBe("m1");
  });
});

describe("o que diz o e-mail", () => {
  const SECRET = "O código da porta é 4471";
  const ctx = {
    recipientName: "Manuel dos Santos", clientName: "Empresa A", projectLabel: null, authorName: "Carla Mendes", unreadCount: 2,
    link: "https://versaodigitallda.com/cliente/mensagens/atendimento",
  };
  const all = (c: ReturnType<typeof conversationEmailContent>) => [c.subject, c.greeting, ...c.paragraphs, c.link, c.linkLabel, c.signature].join("\n");

  it("ao cliente: quem respondeu, em que conversa e o link; nunca o texto", () => {
    const c = conversationEmailContent("CLIENT", ctx);
    expect(c.subject).toBe("Tem uma resposta da equipa Versão Digital");
    expect(c.greeting).toBe("Olá Manuel,");
    expect(all(c)).toContain("Carla Mendes");
    expect(all(c)).toContain("na conversa de atendimento");
    expect(all(c)).toContain("2 mensagens por ler");
    expect(c.link).toBe(ctx.link);
    expect(all(c)).not.toContain(SECRET);
  });

  it("à equipa: a empresa, o projecto e o link do backoffice", () => {
    const c = conversationEmailContent("TEAM", { ...ctx, recipientName: "Carla Mendes", authorName: "Manuel dos Santos", projectLabel: "PRJ-0001 · Vídeo", unreadCount: 1, link: "https://x/admin/atendimento/projecto/p1" });
    expect(c.subject).toBe("Mensagem por responder: Empresa A");
    expect(all(c)).toContain("na conversa do projecto PRJ-0001 · Vídeo");
    expect(all(c)).toContain("há mais de 30 minutos");
    expect(all(c)).not.toContain("mensagens por ler");
  });

  it("as funções do e-mail não recebem o texto da mensagem", () => {
    // O contexto não tem campo para o texto: se alguém o acrescentar, este teste obriga a rever a regra (D3/D4).
    expect(Object.keys(ctx).sort()).toEqual(["authorName", "clientName", "link", "projectLabel", "recipientName", "unreadCount"]);
  });
});
