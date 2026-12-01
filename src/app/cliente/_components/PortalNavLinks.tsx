"use client";
// Entradas do menu do portal. Corre no browser só para marcar a página actual (aria-current); a lista vem
// calculada do servidor (buildPortalNav).
import Link from "next/link";
import { usePathname } from "next/navigation";
import { isActive, type PortalNavItem } from "../_lib/nav";
import { PortalIcon } from "./PortalIcon";

export function PortalNavLinks({ items }: { items: readonly PortalNavItem[] }) {
  const pathname = usePathname() ?? "";
  return (
    <nav aria-label="Menu da Área do Cliente">
      <ul className="flex flex-col gap-1">
        {items.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-label-ui transition-colors ${
                  active
                    ? "bg-primary-container font-bold text-on-primary-container shadow-[0_0_14px_rgb(186_136_44/0.35)]"
                    : "text-on-surface-variant hover:bg-surface-high hover:text-on-surface"
                }`}
              >
                <PortalIcon name={item.icon} className="size-[18px]" />
                <span className="flex-1">{item.label}</span>
                {item.badge ? (
                  <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-bold text-on-primary">
                    <span aria-hidden="true">{item.badge}</span>
                    <span className="sr-only">{item.badgeLabel ?? String(item.badge)}</span>
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
