import "server-only";
import { z } from "zod";
import type { ChallengeVerifier } from "@/application/leads/submit-public-lead";
import { TURNSTILE_ACTION, TURNSTILE_HOSTNAMES, TURNSTILE_SITEVERIFY_URL } from "@/domain/content/turnstile";

// Confirmação do Turnstile no servidor (SP-3.10, ADR-032 §2.3). Cada resposta do widget vale uma vez e só
// para a nossa chave: a Cloudflare diz se é válida, para que página e para que acção foi emitida.
// Falha fechada: sem resposta da Cloudflare, o pedido não entra e o formulário manda para o WhatsApp.
// Os registos têm só os códigos de erro da Cloudflare, nunca o segredo nem a resposta.

const TIMEOUT_MS = 8_000;

const siteverify = z.object({
  success: z.boolean(),
  hostname: z.string().optional(),
  action: z.string().optional(),
  "error-codes": z.array(z.string()).optional(),
});

export interface TurnstileConfig {
  readonly secret: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
  readonly log?: (event: string, detail?: Record<string, string>) => void;
}

export class CloudflareTurnstileVerifier implements ChallengeVerifier {
  readonly enabled = true;

  constructor(private readonly config: TurnstileConfig) {}

  async verify(token: string, ip: string | null): Promise<boolean> {
    const log = this.config.log ?? (() => {});
    const body = new URLSearchParams({ secret: this.config.secret, response: token });
    if (ip) body.set("remoteip", ip);
    let data: z.infer<typeof siteverify>;
    try {
      const response = await (this.config.fetch ?? fetch)(TURNSTILE_SITEVERIFY_URL, {
        method: "POST",
        body,
        signal: AbortSignal.timeout(this.config.timeoutMs ?? TIMEOUT_MS),
      });
      if (!response.ok) {
        log("lead.challenge_unreachable", { status: String(response.status) });
        return false;
      }
      const parsed = siteverify.safeParse(await response.json());
      if (!parsed.success) {
        log("lead.challenge_unreachable", { status: "resposta-invalida" });
        return false;
      }
      data = parsed.data;
    } catch (error) {
      log("lead.challenge_unreachable", { status: error instanceof Error ? error.name : "erro" });
      return false;
    }
    if (!data.success) {
      log("lead.challenge_rejected", { codes: (data["error-codes"] ?? []).join(",").slice(0, 120) });
      return false;
    }
    if (!data.hostname || !TURNSTILE_HOSTNAMES.includes(data.hostname)) {
      log("lead.challenge_rejected", { codes: "hostname" });
      return false;
    }
    if (data.action !== TURNSTILE_ACTION) {
      log("lead.challenge_rejected", { codes: "action" });
      return false;
    }
    return true;
  }
}
