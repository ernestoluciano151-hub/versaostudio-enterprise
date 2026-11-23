import "server-only";
import type { IndexNowSender } from "@/application/seo/notify-search-engines";
import { INDEXNOW_ENDPOINT, type IndexNowPayload } from "@/domain/content/indexnow";

// POST para api.indexnow.org (ADR-030 §2.3), que reparte pelo Bing, Yandex e restantes. Sem dependências:
// o fetch do Node. Não segue redireccionamentos para outro lado nem guarda nada.
export class HttpIndexNowSender implements IndexNowSender {
  constructor(
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 10_000,
  ) {}

  async send(payload: IndexNowPayload): Promise<{ status: number }> {
    const response = await this.fetchImpl(INDEXNOW_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(payload),
      redirect: "error",
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    await response.body?.cancel();
    return { status: response.status };
  }
}
