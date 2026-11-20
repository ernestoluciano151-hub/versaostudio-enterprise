// Regras HTTP do download (ST-6.2): de onde pode vir o pedido e o que cada recusa devolve.
import { describe, expect, it } from "vitest";
import { downloadFailurePage, downloadNavigationAllowed } from "@/app/api/files/_lib/request-rules";

const headers = (site?: string) => new Headers(site === undefined ? {} : { "sec-fetch-site": site });

describe("origem do pedido de download", () => {
  it("link da aplicação, URL aberto à mão ou browser sem Sec-Fetch-Site: aceite", () => {
    expect(downloadNavigationAllowed(headers("same-origin"))).toBe(true);
    expect(downloadNavigationAllowed(headers("none"))).toBe(true);
    expect(downloadNavigationAllowed(headers())).toBe(true);
  });

  it("link de outro site (ou subdomínio): recusado", () => {
    expect(downloadNavigationAllowed(headers("cross-site"))).toBe(false);
    expect(downloadNavigationAllowed(headers("same-site"))).toBe(false);
  });
});

describe("páginas de recusa", () => {
  it.each([
    ["unauthenticated", 401], ["forbidden", 403], ["not_found", 404], ["payment_required", 402],
    ["expired", 410], ["limit_reached", 403], ["rate_limited", 429], ["unavailable", 503], ["not_verified", 409], ["blocked", 409],
  ] as const)("%s → %i, HTML em pt-AO, sem cache", async (code, status) => {
    const res = downloadFailurePage(code, 30);
    expect(res.status).toBe(status);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    const html = await res.text();
    expect(html).toContain('lang="pt-AO"');
    expect(html).not.toMatch(/X-Amz|r2\.cloudflarestorage/);
    expect(res.headers.get("retry-after")).toBe(code === "rate_limited" ? "30" : null);
  });
});

describe("ficheiro por verificar ou bloqueado (fase 8, D3)", () => {
  it("409 com texto em pt-AO, sem o nome da ameaça", async () => {
    const pending = await downloadFailurePage("not_verified").text();
    expect(pending).toContain("ainda está em verificação");
    const blocked = await downloadFailurePage("blocked").text();
    expect(blocked).toContain("está bloqueado");
    expect(blocked + pending).not.toMatch(/eicar|heuristics|found|vírus/i);
  });
});
