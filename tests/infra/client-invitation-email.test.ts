// O e-mail do convite para a Área do Cliente (ADR-041 D3, ADR-047 D2): o botão leva o código no fragmento do link;
// por baixo, o código em destaque e o link sem ele, para quem abre noutro aparelho. A frase com o nome da empresa
// não fica com dois pontos quando o nome legal acaba em «Lda.».
import { describe, expect, it } from "vitest";
import { clientInvitationMessage } from "@/infra/client-auth/email";

const manualLink = "https://versaodigitallda.com/cliente/entrar?separador=convite";
const input = {
  companyName: "Mukumbi Eventos, Lda.", code: "K7PQ-M2XD-9RTA", validUntil: "08/12/2026",
  link: `${manualLink}#codigo=K7PQ-M2XD-9RTA`, manualLink,
};

describe("e-mail do convite", () => {
  it("o botão «Activar o meu acesso» abre a activação com o código no fragmento", () => {
    const mail = clientInvitationMessage(input);
    const buttons = [...mail.html.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => ({ href: m[1], label: m[2] }));
    expect(buttons).toContainEqual({ href: `${manualLink}#codigo=K7PQ-M2XD-9RTA`, label: "Activar o meu acesso" });
    // Nenhum link leva o código na parte que chega ao servidor (antes do «#»).
    for (const b of buttons) expect(b.href?.split("#")[0]).not.toContain("K7PQ");
    expect(mail.text).toContain(`Activar o meu acesso: ${manualLink}#codigo=K7PQ-M2XD-9RTA`);
  });

  it("leva também o código em destaque e o link sem o código, para escrever à mão", () => {
    const mail = clientInvitationMessage(input);
    expect(mail.html).toContain(">K7PQ-M2XD-9RTA</p>");
    expect(mail.text).toContain(`abra ${manualLink}, escolha «Activar convite» e escreva este código:`);
    expect(mail.text).toContain("válido até 08/12/2026");
  });

  it("um nome que acaba em ponto não fica com dois pontos", () => {
    const mail = clientInvitationMessage(input);
    expect(mail.text).toContain("em nome de Mukumbi Eventos, Lda. Para activar");
    expect(mail.text).not.toContain("..");
    expect(mail.html).not.toContain("..");
  });

  it("sem termos técnicos no texto para o cliente", () => {
    const mail = clientInvitationMessage(input);
    for (const word of ["ISO", "AES", "TLS", "Hetzner", "Cloudflare", "encriptado", "certificado", "servidor", "cloud", "fragmento", "backoffice"]) {
      expect(`${mail.subject}\n${mail.text}`).not.toContain(word);
    }
  });
});
