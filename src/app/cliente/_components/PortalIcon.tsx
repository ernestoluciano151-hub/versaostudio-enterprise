// Ícones do portal do cliente (ADR-036 D6): SVG desenhados aqui, sem fonte de ícones nem pedidos a servidores
// externos. Mesmo traço e mesmos desenhos dos ícones da equipa (ADR-034 D3) nos nomes em comum, para os
// unificar depois da fusão com feature/paineis-equipa. Decorativos por omissão; com `label` têm nome acessível.
import type { ReactNode } from "react";

const PATHS = {
  home: <><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9.5V21h5v-6h4v6h5V9.5" /></>,
  layers: <><path d="M12 3 21 7.5 12 12 3 7.5z" /><path d="m3 12 9 4.5 9-4.5" /><path d="m3 16.5 9 4.5 9-4.5" /></>,
  badgeCheck: <><path d="M12 2.8 14.4 4.6 17.4 4.4 18.3 7.3 20.8 9 19.8 11.9 20.8 14.8 18.3 16.5 17.4 19.4 14.4 19.2 12 21 9.6 19.2 6.6 19.4 5.7 16.5 3.2 14.8 4.2 11.9 3.2 9 5.7 7.3 6.6 4.4 9.6 4.6z" /><path d="m8.8 12 2.2 2.2 4.2-4.4" /></>,
  package: <><path d="M12 3 20.5 7.5v9L12 21l-8.5-4.5v-9z" /><path d="M3.5 7.5 12 12l8.5-4.5" /><path d="M12 12v9" /></>,
  plusSquare: <><rect x="3.5" y="3.5" width="17" height="17" rx="2" /><path d="M12 8v8" /><path d="M8 12h8" /></>,
  receipt: <><path d="M5.5 3h13v18l-2.2-1.5-2.1 1.5-2.2-1.5-2.2 1.5-2.1-1.5-2.2 1.5z" /><path d="M9 8h6" /><path d="M9 12h6" /><path d="M9 16h3" /></>,
  chat: <><path d="M4 5h16v11H9l-5 4z" /><path d="M8 9.5h8" /><path d="M8 12.5h5" /></>,
  chart: <><path d="M4 4v16h16" /><path d="M8 16v-5" /><path d="M12 16V8" /><path d="M16 16v-3" /></>,
  shield: <><path d="M12 3 19.5 6v5.5c0 4.6-3.1 8.2-7.5 9.5-4.4-1.3-7.5-4.9-7.5-9.5V6z" /><path d="m8.8 12 2.2 2.2 4.2-4.4" /></>,
  folder: <path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z" />,
  download: <><path d="M12 4v11" /><path d="m7.5 10.5 4.5 4.5 4.5-4.5" /><path d="M4.5 19.5h15" /></>,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21c.7-4 4-6.5 8-6.5s7.3 2.5 8 6.5" /></>,
  logout: <><path d="M10 4H5v16h5" /><path d="M14.5 8 19 12l-4.5 4" /><path d="M19 12H9" /></>,
  menu: <><path d="M4 6.5h16" /><path d="M4 12h16" /><path d="M4 17.5h16" /></>,
  close: <><path d="m6 6 12 12" /><path d="M18 6 6 18" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  alert: <><path d="M12 3.5 21.5 20h-19z" /><path d="M12 10v4.5" /><path d="M12 17.5v.01" /></>,
  calendar: <><rect x="3.5" y="5" width="17" height="15.5" rx="1.5" /><path d="M3.5 10h17" /><path d="M8 3v4" /><path d="M16 3v4" /></>,
  bell: <><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z" /><path d="M10 20.5a2 2 0 0 0 4 0" /></>,
  video: <><rect x="3" y="6.5" width="12.5" height="11" rx="1.5" /><path d="m15.5 10.5 5.5-3v9l-5.5-3" /></>,
  wallet: <><path d="M4 7.5h15.5V19H4z" /><path d="M4 7.5 15.5 4v3.5" /><path d="M15.5 13.25h.01" /></>,
  eye: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12" /><circle cx="12" cy="12" r="3" /></>,
  phone: <path d="M5 4h3.5l1.5 4-2 1.5a11 11 0 0 0 6.5 6.5l1.5-2 4 1.5V19a1.5 1.5 0 0 1-1.5 1.5A15.5 15.5 0 0 1 3.5 5.5 1.5 1.5 0 0 1 5 4" />,
  arrowRight: <><path d="M4.5 12h15" /><path d="m13.5 6 6 6-6 6" /></>,
  // Entrada do cliente (Fase 3).
  arrowLeft: <><path d="M19.5 12h-15" /><path d="m10.5 6-6 6 6 6" /></>,
  mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3.5 6.5 8.5 6.5 8.5-6.5" /></>,
  lock: <><rect x="4.5" y="10.5" width="15" height="10" rx="2" /><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" /><path d="M12 14.5v2.5" /></>,
  eyeOff: <><path d="M10.6 5.6A10 10 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.6 3.4" /><path d="M6.3 7.3C3.9 8.9 2.5 12 2.5 12S6 18.5 12 18.5a9.6 9.6 0 0 0 4.6-1.2" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /><path d="m3 3 18 18" /></>,
  key: <><circle cx="7.5" cy="14.5" r="4" /><path d="m10.5 11.5 9-9" /><path d="m16.5 5.5 2.5 2.5" /><path d="m14 8 2 2" /></>,
  // Página Inicial (ADR-036, Fase 2): os 6 serviços e o podcast.
  camera: <><path d="M3.5 8.5A1.5 1.5 0 0 1 5 7h2.5L9 4.5h6L16.5 7H19a1.5 1.5 0 0 1 1.5 1.5v10A1.5 1.5 0 0 1 19 20H5a1.5 1.5 0 0 1-1.5-1.5z" /><circle cx="12" cy="13" r="3.5" /></>,
  drone: <><rect x="9.5" y="10.5" width="5" height="3.5" rx="1" /><path d="M9.5 11 7 8.5" /><path d="M14.5 11 17 8.5" /><path d="M9.5 13.5 7 16" /><path d="M14.5 13.5 17 16" /><ellipse cx="5.5" cy="7.5" rx="2.5" ry="1" /><ellipse cx="18.5" cy="7.5" rx="2.5" ry="1" /><ellipse cx="5.5" cy="17" rx="2.5" ry="1" /><ellipse cx="18.5" cy="17" rx="2.5" ry="1" /></>,
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0" /><path d="M12 17.5V21" /><path d="M8.5 21h7" /></>,
  share: <><circle cx="6" cy="12" r="2.5" /><circle cx="18" cy="6" r="2.5" /><circle cx="18" cy="18" r="2.5" /><path d="m8.2 10.8 7.6-3.6" /><path d="m8.2 13.2 7.6 3.6" /></>,
  play: <path d="M7 4.5v15l12-7.5z" />,
  quote: <><path d="M5 17.5c2.5-1 3.5-3 3.5-5.5H5V6.5h5.5V12c0 3.5-2 6-5.5 7" /><path d="M13.5 17.5c2.5-1 3.5-3 3.5-5.5h-3.5V6.5H19V12c0 3.5-2 6-5.5 7" /></>,
} satisfies Record<string, ReactNode>;

export type PortalIconName = keyof typeof PATHS;
export const PORTAL_ICON_NAMES = Object.keys(PATHS) as PortalIconName[];

export function PortalIcon({ name, className = "size-5", label }: { name: PortalIconName; className?: string; label?: string }) {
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
