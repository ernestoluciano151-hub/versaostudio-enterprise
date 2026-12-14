// Medição de carga dos sinais (ADR-048 §9, antes do deploy da Etapa 3): 50 browsers da Área do Cliente com uma
// conversa aberta (de 5 em 5 s) e 50 da equipa (de 5 em 5 s), ao mesmo tempo, durante um minuto, contra a pilha local
// do e2e. Se o p95 passar de 50 ms, o ADR volta ao responsável antes de publicar. Só corre com E2E_LOAD=1 (não entra
// nas execuções normais): `E2E_LOAD=1 E2E_PORT=3291 npx playwright test e2e/carga-sinal.spec.ts --project=desktop`.
//
// O servidor do e2e é o `next dev`, mais lento que a imagem de produção: um resultado bom aqui é um resultado bom lá.
import { expect, test } from "@playwright/test";
import { clientSession, seedCompany } from "./support/company";

const BROWSERS = 50;
const INTERVAL_MS = 5_000;
const DURATION_MS = 60_000;
const LIMIT_P95_MS = 50;

function percentile(sorted: readonly number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!;
}

test("50 + 50 browsers a perguntar de 5 em 5 s: p95 abaixo de 50 ms", async ({ page, browser, baseURL }, info) => {
  test.skip(!process.env.E2E_LOAD, "só com E2E_LOAD=1");
  test.setTimeout(DURATION_MS + 120_000);
  const company = await seedCompany("Carga");
  const { context: portal, page: client } = await clientSession(browser, info, company, 180);
  await client.goto("/cliente/mensagens/atendimento");
  const cookieOf = async (ctx: typeof portal) => (await ctx.cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const clientCookie = await cookieOf(portal);
  const teamCookie = await cookieOf(page.context());
  await page.goto("/admin/atendimento");

  const timings: Record<"cliente" | "equipa", number[]> = { cliente: [], equipa: [] };
  let failures = 0;
  const poll = async (who: "cliente" | "equipa", path: string, cookie: string, ip: string) => {
    const t0 = performance.now();
    const res = await fetch(new URL(path, baseURL), { headers: { cookie, "x-real-ip": ip, accept: "application/json" } });
    await res.arrayBuffer();
    if (res.ok) timings[who].push(performance.now() - t0);
    else failures++;
  };
  // Aquecer (o next dev compila a rota no primeiro pedido).
  for (let i = 0; i < 3; i++) await Promise.all([poll("cliente", "/api/cliente/sinal", clientCookie, "10.20.0.1"), poll("equipa", "/api/painel/sinal", teamCookie, "10.21.0.1")]);
  timings.cliente.length = 0;
  timings.equipa.length = 0;

  const end = Date.now() + DURATION_MS;
  const browserLoop = async (who: "cliente" | "equipa", path: string, cookie: string, n: number) => {
    // Cada browser começa num momento diferente do intervalo, como na vida real.
    await new Promise((r) => setTimeout(r, (n / BROWSERS) * INTERVAL_MS));
    while (Date.now() < end) {
      const started = Date.now();
      await poll(who, path, cookie, `10.${who === "cliente" ? 20 : 21}.${Math.floor(n / 250)}.${(n % 250) + 1}`);
      await new Promise((r) => setTimeout(r, Math.max(0, INTERVAL_MS - (Date.now() - started))));
    }
  };
  await Promise.all([
    ...Array.from({ length: BROWSERS }, (_, n) => browserLoop("cliente", "/api/cliente/sinal", clientCookie, n)),
    ...Array.from({ length: BROWSERS }, (_, n) => browserLoop("equipa", "/api/painel/sinal", teamCookie, n)),
  ]);

  const report: string[] = [];
  for (const who of ["cliente", "equipa"] as const) {
    const sorted = [...timings[who]].sort((a, b) => a - b);
    const line = `[ADR-048 §9] ${who}: ${sorted.length} perguntas em ${DURATION_MS / 1000} s (${(sorted.length / (DURATION_MS / 1000)).toFixed(1)}/s); ` +
      `p50 ${percentile(sorted, 50).toFixed(1)} ms, p95 ${percentile(sorted, 95).toFixed(1)} ms, máx. ${sorted.at(-1)!.toFixed(1)} ms`;
    report.push(line);
    console.info(line);
  }
  await info.attach("carga-sinal.txt", { body: `${report.join("\n")}\nfalhas: ${failures}\n`, contentType: "text/plain" });
  expect(failures).toBe(0);
  for (const who of ["cliente", "equipa"] as const) {
    expect(percentile([...timings[who]].sort((a, b) => a - b), 95), who).toBeLessThan(LIMIT_P95_MS);
  }
  await portal.close();
});
