// Ícones do backoffice (ADR-034 D3): SVG desenhados aqui, em linha, sem fonte de ícones nem pedidos a
// servidores externos. Traço de 1,75 em 24×24, cor do texto à volta (currentColor).
// Decorativos por omissão (aria-hidden); com `label`, passam a imagem com nome acessível.
import type { ReactNode } from "react";

const PATHS = {
  home: <><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9.5V21h5v-6h4v6h5V9.5" /></>,
  inbox: <><path d="M3 13h5l1.5 3h5L16 13h5" /><path d="M5.5 5h13L21 13v6H3v-6z" /></>,
  building: <><path d="M4 21V5.5A1.5 1.5 0 0 1 5.5 4h8A1.5 1.5 0 0 1 15 5.5V21" /><path d="M15 10h3.5a1.5 1.5 0 0 1 1.5 1.5V21" /><path d="M3 21h18" /><path d="M8 8h3M8 12h3M8 16h3" /></>,
  users: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.6-3.6 3.2-6 6.5-6s5.9 2.4 6.5 6" /><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8" /><path d="M18.5 14.4c1.7.9 2.8 2.9 3 5.6" /></>,
  folder: <path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z" />,
  package: <><path d="M12 3 20.5 7.5v9L12 21l-8.5-4.5v-9z" /><path d="M3.5 7.5 12 12l8.5-4.5" /><path d="M12 12v9" /></>,
  database: <><ellipse cx="12" cy="5.5" rx="8" ry="2.5" /><path d="M4 5.5v13c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5v-13" /><path d="M4 12c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5" /></>,
  shield: <><path d="M12 3 19.5 6v5.5c0 4.6-3.1 8.2-7.5 9.5-4.4-1.3-7.5-4.9-7.5-9.5V6z" /><path d="m8.8 12 2.2 2.2 4.2-4.4" /></>,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21c.7-4 4-6.5 8-6.5s7.3 2.5 8 6.5" /></>,
  logout: <><path d="M10 4H5v16h5" /><path d="M14.5 8 19 12l-4.5 4" /><path d="M19 12H9" /></>,
  menu: <><path d="M4 6.5h16" /><path d="M4 12h16" /><path d="M4 17.5h16" /></>,
  close: <><path d="m6 6 12 12" /><path d="M18 6 6 18" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  alert: <><path d="M12 3.5 21.5 20h-19z" /><path d="M12 10v4.5" /><path d="M12 17.5v.01" /></>,
  calendar: <><rect x="3.5" y="5" width="17" height="15.5" rx="1.5" /><path d="M3.5 10h17" /><path d="M8 3v4" /><path d="M16 3v4" /></>,
  tasks: <><path d="m4 6.5 1.5 1.5L8.5 5" /><path d="M11 6.5h9" /><path d="m4 12.5 1.5 1.5 3-3" /><path d="M11 12.5h9" /><path d="M4.5 18.5h3" /><path d="M11 18.5h9" /></>,
  trendUp: <><path d="m3.5 16.5 6-6 4 4 7-7.5" /><path d="M15 7h5.5v5.5" /></>,
  trendDown: <><path d="m3.5 7.5 6 6 4-4 7 7.5" /><path d="M15 17h5.5v-5.5" /></>,
  chart: <><path d="M4 4v16h16" /><path d="M8 16v-5" /><path d="M12 16V8" /><path d="M16 16v-3" /></>,
  bell: <><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z" /><path d="M10 20.5a2 2 0 0 0 4 0" /></>,
  camera: <><path d="M4 8h3l1.5-2.5h7L17 8h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></>,
  video: <><rect x="3" y="6.5" width="12.5" height="11" rx="1.5" /><path d="m15.5 10.5 5.5-3v9l-5.5-3" /></>,
  wallet: <><path d="M4 7.5h15.5V19H4z" /><path d="M4 7.5 15.5 4v3.5" /><path d="M15.5 13.25h.01" /></>,
  flow: <><circle cx="5.5" cy="6" r="2.5" /><circle cx="18.5" cy="18" r="2.5" /><path d="M8 6h6.5a3 3 0 0 1 0 6h-5a3 3 0 0 0 0 6H16" /></>,
  eye: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12" /><circle cx="12" cy="12" r="3" /></>,
  refresh: <><path d="M19.5 10.5A7.5 7.5 0 0 0 6 7L4.5 8.5" /><path d="M4.5 4v4.5H9" /><path d="M4.5 13.5A7.5 7.5 0 0 0 18 17l1.5-1.5" /><path d="M19.5 20v-4.5H15" /></>,
  chat: <><path d="M4 5.5h16v10H9.5L5 19.5v-4H4z" /><path d="M8 9.5h8" /><path d="M8 12.5h5" /></>,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof PATHS;
export const ICON_NAMES = Object.keys(PATHS) as IconName[];

export function Icon({ name, className = "size-5", label }: { name: IconName; className?: string; label?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
      focusable="false"
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      {PATHS[name]}
    </svg>
  );
}
