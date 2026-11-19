// Envio de e-mail pelo Resend (src/infra/email/resend.ts, ADR-020), com um fetch falso: o pedido
// certo, e nenhum erro com a chave, o destinatário ou o link.
import { describe, expect, it } from "vitest";
import { ResendEmailSender, disabledEmailSender, emailSender, passwordResetMessage } from "@/infra/email/resend";

const KEY = "re_TestKey_1234567890abcdef";
const FROM = "Versão Digital <nao-responder@mail.versaodigitallda.com>";
const LINK = "https://versaodigitallda.com/admin/redefinir-palavra-passe?token=abcDEF123_-xyz789abc";

function recording(status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fake = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify({ id: "x" }), { status });
  }) as typeof fetch;
  return { calls, fake };
}

describe("ResendEmailSender", () => {
  it("um POST para a API do Resend com a chave no cabeçalho, o remetente, o destinatário e o link", async () => {
    const { calls, fake } = recording();
    await new ResendEmailSender({ apiKey: KEY, from: FROM, fetch: fake }).sendPasswordReset("pessoa@exemplo.ao", LINK);
    expect(calls).toHaveLength(1);
    const { url, init } = calls[0]!;
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("error");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
    const body = JSON.parse(String(init.body));
    expect(body.from).toBe(FROM);
    expect(body.to).toEqual(["pessoa@exemplo.ao"]);
    expect(body.subject).toMatch(/palavra-passe/);
    expect(body.text).toContain(LINK);
    expect(body.html).toContain(LINK);
  });

  it("recusa do Resend: erro só com o estado HTTP", async () => {
    for (const status of [401, 403, 422, 429, 500]) {
      const { fake } = recording(status);
      const error = await new ResendEmailSender({ apiKey: KEY, from: FROM, fetch: fake }).sendPasswordReset("pessoa@exemplo.ao", LINK).catch((e: Error) => e);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe(`resend_${status}`);
    }
  });

  it("falha de rede ou tempo esgotado: erro sem a chave, o destinatário nem o link", async () => {
    const failing = (async () => { throw new TypeError(`fetch failed ${KEY} pessoa@exemplo.ao ${LINK}`); }) as typeof fetch;
    const error = (await new ResendEmailSender({ apiKey: KEY, from: FROM, fetch: failing }).sendPasswordReset("pessoa@exemplo.ao", LINK).catch((e: Error) => e)) as Error;
    expect(error.message).toBe("resend_network:TypeError");
    const slow = ((_: unknown, init?: RequestInit) => new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)))) as typeof fetch;
    const timeout = (await new ResendEmailSender({ apiKey: KEY, from: FROM, fetch: slow, timeoutMs: 20 }).sendPasswordReset("pessoa@exemplo.ao", LINK).catch((e: Error) => e)) as Error;
    expect(timeout.message).toBe("resend_network:TimeoutError");
  });

  it("o link vai escapado no HTML", () => {
    const html = passwordResetMessage('https://x.ao/?a=1&b="<script>').html;
    expect(html).not.toContain("<script>");
    expect(html).toContain("&amp;b=&quot;&lt;script&gt;");
  });
});

describe("emailSender", () => {
  it("sem chave ou sem remetente: não configurado", () => {
    expect(emailSender({})).toBe(disabledEmailSender);
    expect(emailSender({ RESEND_API_KEY: KEY })).toBe(disabledEmailSender);
    expect(emailSender({ EMAIL_FROM: FROM })).toBe(disabledEmailSender);
    expect(emailSender({ RESEND_API_KEY: KEY, EMAIL_FROM: FROM }).configured).toBe(true);
  });
});
