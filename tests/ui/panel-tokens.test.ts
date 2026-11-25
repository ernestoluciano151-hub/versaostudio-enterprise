// Tokens dos painéis (ADR-034 D3): os pares de cor que os componentes usam passam o contraste AA
// (4,5:1 para texto). Lidos do globals.css, para o teste falhar se alguém mudar uma cor.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("src/app/globals.css", "utf8");

function token(name: string): string {
  const m = new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6});`).exec(css);
  if (!m) throw new Error(`token --color-${name} em falta`);
  return m[1]!;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

// [texto, fundo] como aparecem nos componentes.
const PAIRS: [string, string][] = [
  ["on-surface", "surface-low"],
  ["on-surface", "surface-lowest"],
  ["on-surface-variant", "surface-low"],
  ["on-surface-variant", "surface-lowest"],
  ["on-surface-variant", "surface-high"],
  ["outline", "surface-lowest"],
  ["outline", "surface-low"],
  ["primary", "surface-low"],
  ["primary", "surface-high"],
  ["secondary", "espresso"],
  ["on-primary", "primary"],
  ["on-primary-container", "primary-container"],
  ["success", "success-container"],
  ["success", "surface-low"],
  ["warning", "warning-container"],
  ["on-error-container", "error-container"],
  ["danger", "surface-low"],
];

describe("contraste AA dos tokens dos painéis", () => {
  it.each(PAIRS)("%s sobre %s ≥ 4,5:1", (fg, bg) => {
    expect(contrast(token(fg), token(bg))).toBeGreaterThanOrEqual(4.5);
  });
});
