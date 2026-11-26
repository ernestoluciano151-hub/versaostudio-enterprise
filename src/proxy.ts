import { type NextRequest, NextResponse } from "next/server";

// Camada 1 (ADR-014 §2.6, CLAUDE.md regra 11): o proxy NÃO autoriza. Só manda para «entrar» quem
// nem sequer tem o cookie de sessão; a validação real (sessão, papel, MFA) é no layout e nos casos
// de uso. Um cookie forjado passa aqui e é recusado lá.
const PUBLIC = ["/admin/entrar", "/admin/recuperar", "/admin/redefinir-palavra-passe", "/admin/convite"];
const SESSION_COOKIES = ["__Host-versaostudio.session_token", "versaostudio.session_token"];

// Área do Cliente (ADR-036 Fase 3): a mesma regra. Tudo o que está em /cliente/entrar é público (entrar,
// activar convite, segundo passo, código por e-mail, recuperar); o resto pede o cookie e o layout decide.
const CLIENT_AREA = "/cliente";
const CLIENT_PUBLIC = "/cliente/entrar";

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const client = pathname === CLIENT_AREA || pathname.startsWith(`${CLIENT_AREA}/`);
  const open = client ? [CLIENT_PUBLIC] : PUBLIC;
  if (open.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return NextResponse.next();
  if (SESSION_COOKIES.some((name) => request.cookies.has(name))) return NextResponse.next();
  return NextResponse.redirect(new URL(client ? CLIENT_PUBLIC : "/admin/entrar", request.url));
}

export const config = { matcher: ["/admin", "/admin/:path*", "/cliente", "/cliente/:path*"] };
