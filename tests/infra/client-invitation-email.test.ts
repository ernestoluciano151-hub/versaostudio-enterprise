// O e-mail do convite para a Área do Cliente (ADR-041, D3): o código em destaque, o link sem ele e a frase com o
// nome da empresa sem dois pontos quando o nome legal acaba em «Lda.».
import { describe, expect, it } from "vitest";
import { clientInvitationMessage } from "@/infra/client-auth/email";

const input = { companyName: "Mukumbi Eventos, Lda.", code: "K7PQ-M2XD-9RTA", link: "https://versaodigitallda.com/cliente/entrar?separador=convite", validUntil: "08/12/2026" };

describe("e-mail do convite", () => {
  it("leva o código em destaque e o link sem o código", () => {
    const mail = clientInvitationMessage(input);
    expect(mail.text).toContain("K7PQ-M2XD-9RTA");
    expect(mail.text).toContain(input.link);
    expect(mail.html).toContain("K7PQ-M2XD-9RTA");
  });

  it("um nome que acaba em ponto não fica com dois pontos", () => {
    const mail = clientInvitationMessage(input);
    expect(mail.text).toContain("em nome de Mukumbi Eventos, Lda. Este é o seu código:");
    expect(mail.text).not.toContain("..");
    expect(mail.html).not.toContain("..");
  });
});
