"use client";
// Entradas do menu, por secções. Cliente só para saber a página actual (aria-current); a lista vem
// calculada do servidor (buildNav), já filtrada pelas permissões.
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { NavSection } from "../../_lib/nav";
import { isActive } from "../../_lib/nav-active";
import { Icon } from "../panel/Icon";

export function NavLinks({ sections }: { sections: readonly NavSection[] }) {
  const pathname = usePathname() ?? "";
  return (
    <nav aria-label="Menu principal" className="flex flex-col gap-5">
      {sections.map((section) => (
        <div key={section.label} className="flex flex-col gap-1">
          <p className="label-caps flex items-center gap-1.5 px-3 text-outline">
            <span aria-hidden="true" className="text-[8px] text-primary">◆</span>
            {section.label}
          </p>
          <ul className="flex flex-col gap-0.5">
            {section.items.map((item) => {
              const active = isActive(pathname, item);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={`flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-label-ui transition-colors ${
                      active
                        ? "bg-primary-container font-bold text-on-primary-container shadow-[0_4px_16px_rgb(186_136_44/0.25)]"
                        : "text-on-surface-variant hover:bg-surface-container hover:text-on-surface"
                    }`}
                  >
                    <Icon name={item.icon} className="size-[18px]" />
                    <span className="flex-1">{item.label}</span>
                    {item.badge ? (
                      <span className="rounded-full bg-error-container px-2 py-0.5 text-xs font-semibold text-on-error-container">
                        <span aria-hidden="true">{item.badge}</span>
                        <span className="sr-only">{item.badgeLabel ?? String(item.badge)}</span>
                      </span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
