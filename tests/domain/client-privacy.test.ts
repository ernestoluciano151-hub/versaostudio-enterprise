// P-21 (decidido a 07/12): a política de privacidade passa a descrever os dados da conta da Área do Cliente.
// Os Termos remetem para ela («Os dados da sua conta são tratados como descrito na Política de privacidade»).
import { describe, expect, it } from "vitest";
import { PRIVACY_PAGE } from "@/domain/content/pages";
import { PRIVACY_UPDATED, PRIVACY_VERSION } from "@/domain/content/quote";
import { TERMS_PAGE } from "@/domain/content/terms";

const text = JSON.stringify(PRIVACY_PAGE);

describe("política de privacidade com a Área do Cliente (P-21)", () => {
  it("é uma versão nova, posterior à de 01/12, e a página mostra-a", () => {
    expect(PRIVACY_VERSION).toBe("2026-12-10");
    expect(PRIVACY_UPDATED).toBe("2026-12-10");
    expect(PRIVACY_PAGE.version).toBe(PRIVACY_VERSION);
    expect(PRIVACY_PAGE.updated).toBe(PRIVACY_UPDATED);
  });

  it("diz que dados a conta guarda, para quê, onde, quem vê, durante quanto tempo e como pedir", () => {
    for (const must of [
      "Na Área do Cliente: o nome e o e-mail de cada pessoa da sua empresa com acesso",
      "a versão dos Termos e desta política que aceitou",
      "o endereço IP e o tipo de navegador",
      "8 horas sem uso e, no máximo, ao fim de 30 dias",
      "para cumprir o contrato de serviços com a sua empresa",
      "Os dados da Área do Cliente ficam no mesmo centro de dados da Hetzner, na Alemanha.",
      "através da Resend",
      "o gestor de conta da sua empresa",
      "A conta da Área do Cliente mantém-se enquanto a sua empresa trabalhar connosco.",
      "retirar o acesso a uma pessoa",
    ]) expect(text).toContain(must);
  });

  // ADR-048 (aprovado a 09/12): D3/D4 e-mails de aviso sem o texto; D5 mensagens enquanto cliente e mais 5 anos.
  it("descreve as mensagens, os e-mails de aviso sem o texto e o prazo das mensagens (ADR-048 D3 a D5)", () => {
    for (const must of [
      "as facturas e as mensagens da empresa",
      "não lê a resposta em 15 minutos",
      "no máximo um por conversa por hora",
      "o texto da mensagem fica na Área do Cliente",
      "As mensagens trocadas na Área do Cliente guardam-se enquanto a sua empresa for nossa cliente e mais 5 anos",
    ]) expect(text).toContain(must);
  });

  it("não promete o que a conta não faz: nem cookies de publicidade, nem a palavra-passe legível pela equipa", () => {
    expect(text).toContain("nenhum de publicidade");
    expect(text).toContain("ninguém a consegue ler, nem a nossa equipa");
    expect(text).not.toMatch(/\b(servidor|sistema|encripta|cifra)/i);
  });

  it("a descrição da página fala também da Área do Cliente", () => {
    expect(PRIVACY_PAGE.seo.description).toContain("da Área do Cliente");
  });

  it("os Termos continuam a remeter para a política", () => {
    expect(JSON.stringify(TERMS_PAGE)).toContain("Os dados da sua conta são tratados como descrito na Política de privacidade");
  });
});
