// Página de erro do backoffice (src/app/admin/error.tsx). Regressão de 19/11: um separador aberto
// antes de um deploy enviava um identificador de server action antigo; o Next lançava
// UnrecognizedActionError no browser e a página dizia «Algo correu mal», referência «—».
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { describe, expect, it } from "vitest";
import AdminError from "@/app/admin/error";
import { adminErrorKind } from "@/app/admin/_lib/error-kind";

const render = (error: Error & { digest?: string }) => renderToStaticMarkup(createElement(AdminError, { error, reset: () => {} }));

describe("adminErrorKind", () => {
  it("a server action de outro build é uma página desactualizada", () => {
    expect(adminErrorKind(new UnrecognizedActionError("Server Action \"abc\" was not found on the server."))).toBe("stale_page");
  });
  it("também pelo nome, se a classe vier de outra cópia do módulo", () => {
    expect(adminErrorKind(Object.assign(new Error("x"), { name: "UnrecognizedActionError" }))).toBe("stale_page");
  });
  it("qualquer outro erro é inesperado", () => {
    expect(adminErrorKind(new Error("x"))).toBe("unexpected");
    expect(adminErrorKind(Object.assign(new Error("x"), { digest: "1918543999" }))).toBe("unexpected");
    expect(adminErrorKind("UnrecognizedActionError")).toBe("unexpected");
    expect(adminErrorKind(null)).toBe("unexpected");
  });
});

describe("a página de erro", () => {
  it("página desactualizada: pede para recarregar e não mostra referência", () => {
    const html = render(new UnrecognizedActionError("x"));
    expect(html).toContain("Recarregar a página");
    expect(html).not.toContain("Algo correu mal");
    expect(html).not.toContain("referência");
  });
  it("erro do servidor: mostra a referência (digest) para os logs", () => {
    const html = render(Object.assign(new Error("x"), { digest: "1918543999" }));
    expect(html).toContain("Algo correu mal");
    expect(html).toContain("1918543999");
  });
});
