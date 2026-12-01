// Formatos do portal (ADR-036 D6): Kz, DD/MM/AA, fuso de Luanda, tamanhos e iniciais.
import { describe, expect, it } from "vitest";
import { daysUntil, formatDateTime, formatFileSize, formatKz, formatShortDate, greeting, initials } from "@/domain/portal/format";

describe("formatKz", () => {
  it.each([
    [0n, "Kz 0"],
    [100n, "Kz 1"],
    [650_000_000n, "Kz 6.500.000"],
    [185_000_000n, "Kz 1.850.000"],
    [125_050n, "Kz 1.250,50"],
    [5n, "Kz 0,05"],
    [-925_000_000n, "−Kz 9.250.000"],
  ])("%s → %s", (minor, text) => {
    expect(formatKz(minor)).toBe(text);
  });

  it("não perde precisão acima de 2^53", () => {
    expect(formatKz(900_719_925_474_099_312n)).toBe("Kz 9.007.199.254.740.993,12");
  });
});

describe("datas em Luanda", () => {
  it("DD/MM/AA no dia de Luanda, não no do servidor", () => {
    // 23:30 UTC de 27/11 já é 28/11 em Luanda (UTC+1).
    expect(formatShortDate(new Date("2026-11-27T23:30:00Z"))).toBe("28/11/26");
    expect(formatDateTime(new Date("2026-11-27T13:32:00Z"))).toBe("27/11/26 14:32");
  });

  it("saudação pela hora de Luanda", () => {
    expect(greeting(new Date("2026-11-26T07:00:00Z"))).toBe("Bom dia");
    expect(greeting(new Date("2026-11-26T11:00:00Z"))).toBe("Boa tarde");
    expect(greeting(new Date("2026-11-26T18:30:00Z"))).toBe("Boa noite");
    expect(greeting(new Date("2026-11-26T02:00:00Z"))).toBe("Boa noite");
  });

  it("dias que faltam, por dia de calendário de Luanda", () => {
    const now = new Date("2026-11-24T10:00:00Z");
    expect(daysUntil(new Date("2026-11-28T09:00:00Z"), now)).toBe(4);
    expect(daysUntil(new Date("2026-11-24T22:59:00Z"), now)).toBe(0);
    expect(daysUntil(new Date("2026-11-24T23:00:00Z"), now)).toBe(1);
    expect(daysUntil(new Date("2026-11-20T10:00:00Z"), now)).toBe(-4);
  });
});

describe("formatFileSize", () => {
  it.each([
    [512, "512 B"],
    [4.8 * 1024 * 1024, "4,8 MB"],
    [950 * 1024 * 1024, "950 MB"],
    [BigInt(Math.round(8.4 * 1024 ** 3)), "8,4 GB"],
    [-1, "—"],
  ])("%s → %s", (bytes, text) => {
    expect(formatFileSize(bytes)).toBe(text);
  });
});

describe("initials", () => {
  it.each([
    ["Manuel dos Santos", "MS"],
    ["Mauro Silveira", "MS"],
    ["Nilton", "N"],
    ["  ", "?"],
  ])("%s → %s", (name, text) => {
    expect(initials(name)).toBe(text);
  });
});
