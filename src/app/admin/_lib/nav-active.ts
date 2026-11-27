// À parte do nav.ts para o componente de cliente não levar o domínio das permissões para o browser.
import type { NavItem } from "./nav";

/** A entrada está activa nesta página? `/admin/ficheiros/abc` activa «Ficheiros»; `/admin/ficheiros-x` não. */
export function isActive(pathname: string, item: Pick<NavItem, "href" | "exact">): boolean {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (item.exact) return path === item.href;
  return path === item.href || path.startsWith(`${item.href}/`);
}
