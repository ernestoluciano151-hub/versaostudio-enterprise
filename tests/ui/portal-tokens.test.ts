// Tokens do portal do cliente e da Página Inicial (ADR-042 D6): os pares de cor usados passam o contraste AA
// (4,5:1 para texto). Lidos do globals.css: o teste falha se alguém mudar uma cor. Os tokens são os mesmos do
// ADR-034 D3 (painéis da equipa); este teste cobre os pares do portal.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("src/app/globals.css", "utf8");

function token(name: string): string {
  const m = new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6});`).exec(css);
  if (!m) throw new Error(`token --color-${name} em falta`);
  return m[1]!;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

// [texto, fundo] como aparecem na moldura e nos cartões do portal.
const PAIRS: [string, string][] = [
  ["on-surface", "espresso"],
  ["on-surface", "surface-lowest"],
  ["on-surface", "surface-low"],
  ["on-surface-variant", "surface-low"],
  ["on-surface-variant", "surface-lowest"],
  ["outline", "surface-lowest"],
  ["primary", "surface-low"],
  ["secondary", "espresso"],
  ["gold-light", "espresso"],
  ["espresso", "gold"],
  ["on-primary-container", "primary-container"],
  ["success", "success-container"],
  ["warning", "warning-container"],
  ["on-error-container", "error-container"],
  ["danger", "surface-low"],
];

describe("contraste AA dos tokens do portal", () => {
  it.each(PAIRS)("%s sobre %s ≥ 4,5:1", (fg, bg) => {
    expect(contrast(token(fg), token(bg))).toBeGreaterThanOrEqual(4.5);
  });
});
