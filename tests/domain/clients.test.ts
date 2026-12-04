// Clientes e convites (ADR-041): o texto da mensagem que leva o código e as regras puras do domínio.
import { describe, expect, it } from "vitest";
import {
  CLIENT_TYPE_KEYS, INVITATION_LABELS, INVITE_ACTIVATION_PATH, activationLink, activationLinkWithCode, clientTypeLabel,
  inviteCodeFromFragment, takeInviteCodeFromFragment, inviteMessage, luandaDate,
} from "@/domain/clients/clients";

const FORBIDDEN_TERMS = /\b(ISO|AES-256|TLS|Hetzner|Cloudflare|encriptad|certificad|Tier|laws|servers|cloud|sistemas|TI|backoffice|token|hash)\b/i;

describe("mensagem do convite (WhatsApp e e-mail)", () => {
  const base = { companyName: "Grupo Capital Luanda", siteUrl: "https://versaodigitallda.com/", code: "K7PQM2XD9RTA", expiresAt: new Date("2026-12-08T23:30:00Z") };

  it("leva a empresa, o link sem o código, o código em grupos de quatro e a validade em Luanda", () => {
    const text = inviteMessage(base);
    expect(text).toContain("Área do Cliente, em nome de Grupo Capital Luanda.");
    expect(text).toContain("https://versaodigitallda.com/cliente/entrar?separador=convite");
    expect(text).toContain("K7PQ-M2XD-9RTA");
    // 23:30 UTC de 8/12 já é 00:30 de 9/12 em Luanda (UTC+1).
    expect(text).toContain("válido até 09/12/2026");
  });

  it("o código nunca vai no endereço (não fica nos registos de quem abre o link)", () => {
    const link = activationLink(base.siteUrl);
    expect(link).toBe(`https://versaodigitallda.com${INVITE_ACTIVATION_PATH}`);
    expect(link).not.toMatch(/K7PQ|M2XD|9RTA/);
  });

  it("um nome que acaba em ponto («Lda.») não fica com dois pontos", () => {
    const text = inviteMessage({ ...base, companyName: "Mukumbi Eventos, Lda." });
    expect(text).toContain("em nome de Mukumbi Eventos, Lda.\n");
    expect(text).not.toContain("..");
  });

  it("aceita o código já formatado sem o formatar duas vezes", () => {
    expect(inviteMessage({ ...base, code: "K7PQ-M2XD-9RTA" })).toContain("código K7PQ-M2XD-9RTA.");
  });

  it("português simples, sem termos técnicos", () => {
    expect(inviteMessage(base)).not.toMatch(FORBIDDEN_TERMS);
    for (const label of Object.values(INVITATION_LABELS)) expect(label).not.toMatch(FORBIDDEN_TERMS);
  });
});

describe("link do e-mail com o código no fragmento (ADR-047)", () => {
  const site = "https://versaodigitallda.com/";

  it("o código vai só depois do «#», nunca na parte que chega ao servidor", () => {
    const link = activationLinkWithCode(site, "k7pqm2xd9rta");
    expect(link).toBe("https://versaodigitallda.com/cliente/entrar?separador=convite#codigo=K7PQ-M2XD-9RTA");
    const url = new URL(link);
    expect(url.pathname + url.search).toBe(INVITE_ACTIVATION_PATH);
    expect(url.pathname + url.search).not.toMatch(/K7PQ|M2XD|9RTA/);
    expect(url.hash).toBe("#codigo=K7PQ-M2XD-9RTA");
  });

  it("um código inválido não gera link com fragmento", () => {
    expect(() => activationLinkWithCode(site, "curto")).toThrow();
  });

  it("a mensagem do WhatsApp continua sem o código no link (D3)", () => {
    const text = inviteMessage({ companyName: "Grupo Capital Luanda", siteUrl: site, code: "K7PQM2XD9RTA", expiresAt: new Date("2026-12-08T10:00:00Z") });
    expect(text).not.toContain("#codigo=");
    expect(text).toContain(activationLink(site));
  });

  it("lê o código do fragmento, com ou sem hífenes, e recusa o resto", () => {
    expect(inviteCodeFromFragment("#codigo=K7PQ-M2XD-9RTA")).toBe("K7PQ-M2XD-9RTA");
    expect(inviteCodeFromFragment("#codigo=k7pqm2xd9rta")).toBe("K7PQ-M2XD-9RTA");
    expect(inviteCodeFromFragment("#codigo=K7PQ%2DM2XD%2D9RTA")).toBe("K7PQ-M2XD-9RTA");
    for (const bad of ["", "#", "#codigo=", "#codigo=XXXX", "#outro=K7PQ-M2XD-9RTA", "#codigo=K7PQ-M2XD-9RTA&x=1", "#codigo=%E0%A4%A"]) {
      expect(inviteCodeFromFragment(bad), bad).toBeNull();
    }
  });
});

describe("a página de activação ao abrir o link do e-mail (ADR-047)", () => {
  const at = (hash: string) => ({ hash, pathname: "/cliente/entrar", search: "?separador=convite" });

  it("tira o fragmento da barra antes de devolver o código", () => {
    const replaced: string[] = [];
    expect(takeInviteCodeFromFragment(at("#codigo=k7pqm2xd9rta"), (url) => replaced.push(url))).toBe("K7PQ-M2XD-9RTA");
    expect(replaced).toEqual(["/cliente/entrar?separador=convite"]);
  });

  it("um código inválido também sai da barra; não há código para validar", () => {
    const replaced: string[] = [];
    expect(takeInviteCodeFromFragment(at("#codigo=XXXX"), (url) => replaced.push(url))).toBeNull();
    expect(replaced).toEqual(["/cliente/entrar?separador=convite"]);
  });

  it("sem #codigo= não mexe no endereço", () => {
    const replaced: string[] = [];
    for (const hash of ["", "#conteudo", "#outro=K7PQ-M2XD-9RTA"]) expect(takeInviteCodeFromFragment(at(hash), (url) => replaced.push(url))).toBeNull();
    expect(replaced).toEqual([]);
  });
});

describe("tipos de cliente e datas", () => {
  it("os tipos são os do enum ClientType, com nome em português", () => {
    expect([...CLIENT_TYPE_KEYS].sort()).toEqual(["AGENCY", "COMPANY", "INDIVIDUAL", "PUBLIC_SECTOR"]);
    expect(clientTypeLabel("COMPANY")).toBe("Empresa");
    expect(clientTypeLabel("DESCONHECIDO")).toBe("DESCONHECIDO");
  });

  it("datas no fuso de Luanda", () => {
    expect(luandaDate(new Date("2026-12-31T23:30:00Z"))).toBe("01/01/2027");
  });
});
