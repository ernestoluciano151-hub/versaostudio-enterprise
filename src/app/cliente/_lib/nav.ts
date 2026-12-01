// Menu da Área do Cliente (ADR-036): as entradas do ecrã do Stitch, por esta ordem. Calculado no servidor;
// «Relatórios» só aparece a clientes com gestão de redes sociais.
import type { PortalIconName } from "../_components/PortalIcon";

export interface PortalNavItem {
  readonly href: string;
  readonly label: string;
  readonly icon: PortalIconName;
  /** Número a mostrar ao lado (ex.: aprovações pendentes). */
  readonly badge?: number;
  /** Texto do número para leitores de ecrã («2 aprovações pendentes»). */
  readonly badgeLabel?: string;
}

export interface PortalNavInput {
  readonly hasReports: boolean;
  readonly pendingApprovals: number;
  readonly unreadMessages: number;
}

export const PORTAL_HOME = "/cliente";

export function buildPortalNav(input: PortalNavInput): readonly PortalNavItem[] {
  const items: PortalNavItem[] = [
    { href: PORTAL_HOME, label: "Início", icon: "home" },
    { href: "/cliente/projectos", label: "Os meus projectos", icon: "layers" },
    {
      href: "/cliente/aprovacoes",
      label: "Aprovações",
      icon: "badgeCheck",
      ...(input.pendingApprovals > 0
        ? { badge: input.pendingApprovals, badgeLabel: `${input.pendingApprovals} ${input.pendingApprovals === 1 ? "aprovação pendente" : "aprovações pendentes"}` }
        : {}),
    },
    { href: "/cliente/entregaveis", label: "Entregáveis", icon: "package" },
    { href: "/cliente/pedidos", label: "Pedidos", icon: "plusSquare" },
    { href: "/cliente/facturas", label: "Facturas", icon: "receipt" },
    {
      href: "/cliente/mensagens",
      label: "Mensagens",
      icon: "chat",
      ...(input.unreadMessages > 0
        ? { badge: input.unreadMessages, badgeLabel: `${input.unreadMessages} ${input.unreadMessages === 1 ? "mensagem nova" : "mensagens novas"}` }
        : {}),
    },
  ];
  if (input.hasReports) items.push({ href: "/cliente/relatorios", label: "Relatórios", icon: "chart" });
  items.push({ href: "/cliente/definicoes", label: "Definições", icon: "shield" });
  return items;
}

/** «Início» só quando é exactamente /cliente; as outras entradas também nas subpáginas. */
export function isActive(pathname: string, href: string): boolean {
  if (href === PORTAL_HOME) return pathname === PORTAL_HOME;
  return pathname === href || pathname.startsWith(`${href}/`);
}
