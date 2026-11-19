// Campo do código de recuperação (src/app/admin/_components/ui.tsx). Regressão de 19/11: o OWNER de
// reserva escreveu o código de recuperação no iPhone e foi recusado. Os códigos têm maiúsculas e
// minúsculas; sem autocapitalize="none" o Safari põe a primeira letra em maiúscula.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BackupCodeField } from "@/app/admin/_components/ui";

describe("código de recuperação no telemóvel", () => {
  it("sem maiúscula automática, correcção nem verificação ortográfica", () => {
    const html = renderToStaticMarkup(createElement(BackupCodeField));
    expect(html).toContain('autoCapitalize="none"');
    expect(html).toContain('autoCorrect="off"');
    expect(html).toContain('spellCheck="false"');
    expect(html).toContain('name="code"');
    expect(html).toContain('type="text"');
  });

  it("a página de verificação usa este campo", () => {
    const page = readFileSync(new URL("../../src/app/admin/entrar/verificar/page.tsx", import.meta.url), "utf8");
    expect(page).toContain("<BackupCodeField />");
    expect(page).not.toMatch(/label="Código de recuperação"/);
  });
});
