// Textos para o público e para o cliente (ADR-036 D4 e D6): sem termos técnicos nem referências a leis, os
// 6 serviços e nada de exemplos em produção. Lê os ficheiros, para apanhar também os textos dos componentes.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CORE_SERVICES } from "@/domain/content/core-services";
import { PODCAST_EPISODE, PORTFOLIO, STATS, TESTIMONIALS, TRUST_LOGOS, visibleItems } from "@/domain/content/home-showcase";

/** Ficheiros e pastas cujo texto chega ao público ou ao cliente. Cresce com cada fase. */
const SCANNED = [
  "src/domain/content/core-services.ts", "src/domain/content/home-showcase.ts", "src/domain/portal", "src/app/cliente", "src/app/dev/portal",
  // Fase 2: Página Inicial, cabeçalho, rodapé e o formulário de orçamento.
  "src/domain/content/home.ts", "src/domain/content/quote.ts", "src/app/(public)/page.tsx", "src/app/(public)/opengraph-image.tsx",
  "src/app/(public)/_components/site-chrome.tsx", "src/app/(public)/_components/SiteMobileMenu.tsx", "src/app/(public)/_components/home",
  "src/app/(public)/_lib", "src/app/(public)/contacto/quote-form.tsx",
  // Fase 3: entrada do cliente, mensagens, e-mails e termos.
  "src/application/client-auth/messages.ts", "src/application/client-auth/sign-in.ts", "src/application/client-auth/invitation.ts",
  "src/application/client-auth/recover.ts", "src/infra/client-auth/email.ts", "src/domain/content/terms.ts", "src/app/(public)/termos",
  // Fase 4: rótulos e mensagens dos dados do portal (o domínio já está em src/domain/portal) e os exemplos.
  "src/application/portal/dto.ts", "src/application/portal/read-portal.ts", "src/infra/portal/review-examples.ts",
  // Fase 5: as mensagens das escritas e do segundo passo (as páginas e as acções já estão em src/app/cliente).
  "src/application/portal/write-portal.ts", "src/application/client-auth/second-step.ts",
];

const FORBIDDEN: readonly [string, RegExp][] = [
  ["ISO", /\bISO\b/],
  ["AES", /\bAES(-?256)?\b/i],
  ["TLS", /\bTLS\b/i],
  ["Hetzner", /hetzner/i],
  ["Cloudflare", /cloudflare/i],
  ["encriptado", /encript|cifrad/i],
  ["certificado", /certific/i],
  ["Tier", /\btier\b/i],
  ["TI", /\bTI\b/],
  ["servidor", /servidor/i],
  ["cloud", /\bcloud\b/i],
  ["sistema", /\bsistemas?\b/i],
  ["referência a leis", /\b(lei|leis|decreto|NDA|compliance|conformidade)\b/i],
];

function files(path: string): string[] {
  try {
    if (statSync(path).isFile()) return [path];
  } catch {
    return [];
  }
  return readdirSync(path).flatMap((name) => files(join(path, name)));
}

/** Só o que pode chegar ao ecrã: sem comentários. */
function visibleSource(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !/^\s*(\/\/|\*)/.test(line))
    .map((line) => line.replace(/\s\/\/\s.*$/, ""))
    .join("\n");
}

describe("termos proibidos nos textos do site e do portal", () => {
  const scanned = SCANNED.flatMap(files).filter((f) => /\.(ts|tsx)$/.test(f));

  it("há ficheiros para verificar", () => {
    expect(scanned.length).toBeGreaterThan(0);
  });

  it.each(FORBIDDEN)("sem «%s»", (_label, pattern) => {
    const hits = scanned.flatMap((file) =>
      visibleSource(readFileSync(file, "utf8"))
        .split("\n")
        .filter((line) => pattern.test(line))
        .map((line) => `${file}: ${line.trim()}`),
    );
    expect(hits).toEqual([]);
  });
});

describe("os 6 serviços (D3)", () => {
  it("são exactamente os aprovados, por esta ordem", () => {
    expect(CORE_SERVICES.map((s) => s.name)).toEqual([
      "Marketing Digital & Ads",
      "Produção Audiovisual",
      "Fotografia Profissional",
      "Imagens Aéreas com Drone",
      "Podcast & Estúdio",
      "Gestão de Redes Sociais",
    ]);
  });

  it("só apontam para páginas que existem", () => {
    for (const s of CORE_SERVICES.filter((x) => x.href)) {
      expect(["/servicos/fotografia", "/servicos/videoclipes"]).toContain(s.href);
    }
  });
});

describe("exemplos da Página Inicial (D4)", () => {
  const all = [...TRUST_LOGOS, ...STATS, ...PORTFOLIO, ...TESTIMONIALS, PODCAST_EPISODE];

  it("enquanto não houver dados reais, tudo está marcado como exemplo", () => {
    expect(all.every((item) => item.example)).toBe(true);
  });

  it("em produção não se mostra nenhum exemplo", () => {
    expect(visibleItems(all, false)).toEqual([]);
    expect(visibleItems(all, true)).toHaveLength(all.length);
  });

  it("um item real aparece em produção", () => {
    const real = { name: "Cliente real", example: false };
    expect(visibleItems([...TRUST_LOGOS, real], false)).toEqual([real]);
  });
});
