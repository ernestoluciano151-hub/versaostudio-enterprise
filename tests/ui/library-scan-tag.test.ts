// Etiqueta do estado da verificação na lista /admin/ficheiros. Ajuste de 20/11 (validação da
// interface): a lista só mostrava a etiqueta dos ficheiros não verificados; um «Verificado» não se
// distinguia de um ficheiro sem estado. Agora todos os ficheiros têm etiqueta, com o mesmo texto do
// detalhe (scanStatusLabel).
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ScanStatusTag } from "@/app/admin/(painel)/ficheiros/scan-tag";
import { NOT_SCANNED_FILE_RESULT, SCAN_STATUSES } from "@/domain/storage/scan";

const team = { uploadedByClient: false, scanReleasedAt: null, clientShareConfirmedAt: null };
const tag = (scanStatus: (typeof SCAN_STATUSES)[number], scanResult: string | null = null, origin = team) =>
  renderToStaticMarkup(createElement(ScanStatusTag, { file: { scanStatus, scanResult, ...origin } }));

describe("etiqueta do estado na lista de ficheiros", () => {
  it("todos os estados têm etiqueta, o verificado incluído", () => {
    for (const s of SCAN_STATUSES) expect(tag(s)).toMatch(/^<span [^>]*>[^<]+<\/span>$/);
    expect(tag("CLEAN")).toContain(">Verificado<");
    expect(tag("PENDING")).toContain(">Em verificação<");
    expect(tag("BLOCKED")).toContain(">Bloqueado: ameaça detectada<");
    expect(tag("NOT_SCANNED", NOT_SCANNED_FILE_RESULT)).toContain(">Não analisado: maior que 2 GB<");
  });

  it("três tons: verificado, a pedir atenção, bloqueado", () => {
    const tone = (s: (typeof SCAN_STATUSES)[number]) => tag(s).match(/data-tone="([a-z]+)"/)?.[1];
    expect(tone("CLEAN")).toBe("ok");
    expect(tone("PENDING")).toBe("attention");
    expect(tone("NOT_SCANNED")).toBe("attention");
    for (const s of ["BLOCKED", "CHECKSUM_MISMATCH", "ERROR"] as const) expect(tone(s)).toBe("danger");
  });

  it("a lista desenha a etiqueta em todas as linhas, sem condição sobre o estado", () => {
    const page = readFileSync(new URL("../../src/app/admin/(painel)/ficheiros/page.tsx", import.meta.url), "utf8");
    expect(page).toContain("<ScanStatusTag file={f} />");
    expect(page).not.toMatch(/scanStatus !== "CLEAN"/);
  });
});
