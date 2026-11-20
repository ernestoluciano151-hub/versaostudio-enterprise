// Regras puras da biblioteca (fase 7): sem base, sem rede.
import { describe, expect, it } from "vitest";
import { parseLibraryQuery } from "@/application/storage/library";
import {
  RESTORE_DAYS, categoryName, categorySlug, decodeCursor, encodeCursor, likePattern, purgeConfirmed, purgeDateFor, renamedFileName,
} from "@/domain/storage/library";

describe("prazo de restauro (D1)", () => {
  it("30 dias depois da eliminação", () => {
    expect(RESTORE_DAYS).toBe(30);
    expect(purgeDateFor(new Date("2026-11-20T10:00:00Z")).toISOString()).toBe("2026-12-20T10:00:00.000Z");
  });
});

describe("renomear", () => {
  it("limpa o nome e mantém a extensão", () => {
    expect(renamedFileName("bruto.mov", "  Spot BAI final.mov ")).toEqual({ ok: true, name: "Spot BAI final.mov" });
    expect(renamedFileName("bruto.mov", "Spot.MOV")).toMatchObject({ ok: true });
  });

  it("recusa vazio, longo e mudança de extensão; nunca deixa caminhos", () => {
    expect(renamedFileName("a.mov", "   ")).toEqual({ ok: false, problem: "empty" });
    expect(renamedFileName("a.mov", `${"x".repeat(177)}.mov`)).toEqual({ ok: false, problem: "too_long" });
    expect(renamedFileName("a.mov", "a.mp4")).toEqual({ ok: false, problem: "extension_changed" });
    expect(renamedFileName("a.mov", "a")).toEqual({ ok: false, problem: "extension_changed" });
    const r = renamedFileName("a.mov", "../../x/y.mov");
    if (r.ok) expect(r.name).not.toMatch(/[/\\]/);
  });
});

describe("confirmação da eliminação definitiva", () => {
  it("o nome exacto (espaços nas pontas não contam); vazio nunca confirma", () => {
    expect(purgeConfirmed("Spot.mov", " Spot.mov ")).toBe(true);
    expect(purgeConfirmed("Spot.mov", "spot.mov")).toBe(false);
    expect(purgeConfirmed("Spot.mov", "Spot")).toBe(false);
    expect(purgeConfirmed(" ", " ")).toBe(false);
  });
});

describe("categorias", () => {
  it("nome de 1 a 80 caracteres, espaços normalizados", () => {
    expect(categoryName("  Making   of ")).toEqual({ ok: true, name: "Making of" });
    expect(categoryName("")).toEqual({ ok: false, problem: "empty" });
    expect(categoryName("x".repeat(81))).toEqual({ ok: false, problem: "too_long" });
  });

  it("slug em minúsculas, sem acentos, com hífenes, até 64", () => {
    expect(categorySlug("Vídeos Verticais (9:16)")).toBe("videos-verticais-9-16");
    expect(categorySlug("4K")).toBe("4k");
    expect(categorySlug("!!!")).toBe("categoria");
    const long = categorySlug(`${"a".repeat(63)} b`);
    expect(long.length).toBeLessThanOrEqual(64);
    expect(long).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });
});

describe("cursor e pesquisa", () => {
  it("o cursor vai e volta; lixo dá null", () => {
    const c = { uploadedAt: new Date("2026-11-20T08:00:00.123Z"), id: "0f8c6a5e-1d2b-4c3a-9e8f-7a6b5c4d3e2f" };
    expect(decodeCursor(encodeCursor(c))).toEqual(c);
    for (const bad of ["", "lixo", "x".repeat(201), Buffer.from("2026-11-20|'; DROP").toString("base64url"), null, undefined]) {
      expect(decodeCursor(bad)).toBeNull();
    }
  });

  it("% _ e \\ ficam literais no ILIKE", () => {
    expect(likePattern("100%_a\\b")).toBe("%100\\%\\_a\\\\b%");
  });
});

describe("filtros do URL", () => {
  it("aceita os válidos e ignora os outros", () => {
    const f = parseLibraryQuery({
      cliente: "c1234567", projecto: "p'; --", tipo: "AUDIO", desde: "2026-11-01", ate: "2026-11-30", minMb: "5", maxMb: "abc",
      q: "  entrevista   final ", eliminados: "1",
    });
    expect(f).toMatchObject({ clientId: "c1234567", projectId: null, kind: "AUDIO", minBytes: 5n * 1024n * 1024n, maxBytes: null, text: "entrevista final", deleted: true });
    // Datas no fuso de Luanda; «até» inclui o dia inteiro.
    expect(f.from?.toISOString()).toBe("2026-10-31T23:00:00.000Z");
    expect(f.to?.toISOString()).toBe("2026-11-30T23:00:00.000Z");
    expect(parseLibraryQuery({ q: "x".repeat(500) }).text).toHaveLength(100);
    expect(parseLibraryQuery({ tipo: "EXE", q: "   " })).toMatchObject({ kind: null, text: null, deleted: false });
  });
});
