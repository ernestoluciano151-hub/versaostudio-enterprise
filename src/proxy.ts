import { type NextRequest, NextResponse } from "next/server";

// Camada 1 (ADR-014 §2.6, CLAUDE.md regra 11): o proxy NÃO autoriza. Só manda para «entrar» quem
// nem sequer tem o cookie de sessão; a validação real (sessão, papel, MFA) é no layout e nos casos
// de uso. Um cookie forjado passa aqui e é recusado lá.
const PUBLIC = ["/admin/entrar", "/admin/recuperar", "/admin/redefinir-palavra-passe", "/admin/convite"];
const SESSION_COOKIES = ["__Host-versaostudio.session_token", "versaostudio.session_token"];

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (PUBLIC.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return NextResponse.next();
  if (SESSION_COOKIES.some((name) => request.cookies.has(name))) return NextResponse.next();
  return NextResponse.redirect(new URL("/admin/entrar", request.url));
}

export const config = { matcher: ["/admin", "/admin/:path*"] };
