// Menu lateral do backoffice (ADR-034, Fase 1). Calculado no servidor a partir das permissões do actor:
// a UI esconde o que não se pode usar, mas quem protege é o requirePermission em cada página e caso de uso.
// Só entradas que existem; módulos ainda por fazer não aparecem (ADR-034 D4).
import { scopeOf, type Actor } from "@/domain/identity/authorization";
import { STAFF_ROLES, type StaffRole } from "@/domain/identity/permissions";
import { FLOW_PATH, panelPath } from "@/domain/panels/access";
import type { IconName } from "../_components/panel/Icon";

export interface NavItem {
  readonly href: string;
  readonly label: string;
  readonly icon: IconName;
  /** Número a mostrar ao lado (ex.: eliminações à espera do titular). */
  readonly badge?: number;
  readonly badgeLabel?: string;
  /** «Início» (o painel do papel) só fica activo na própria página; os outros também nas subpáginas. */
  readonly exact?: boolean;
}

export interface NavSection {
  readonly label: string;
  readonly items: readonly NavItem[];
}

export interface NavContext {
  /** `canSeeDeletions` da governança (ADR-033): vem da camada de aplicação, já calculado. */
  readonly canSeeDeletions: boolean;
  readonly pendingDeletions: number;
  /** ADR-048: conversas com mensagens do cliente por ler em que a pessoa pode responder. */
  readonly unreadConversations?: number;
}

type ActorLike = Pick<Actor, "role" | "grants">;

/** «Registo de horas» (ADR-035 P7): o cartão do painel do próprio. Desde o ADR-040 todos os painéis têm separadores,
 *  com o painel comum (e o registo de horas) em «O meu trabalho». */
export function hoursPath(role: StaffRole): string {
  return `${panelPath(role)}?vista=trabalho#horas`;
}

function conversationBadge(n: number): Pick<NavItem, "badge" | "badgeLabel"> {
  if (n <= 0) return {};
  return { badge: n, badgeLabel: n === 1 ? "1 conversa por ler" : `${n} conversas por ler` };
}

export function buildNav(actor: ActorLike, ctx: NavContext): NavSection[] {
  const can = (...permissions: Parameters<typeof scopeOf>[1][]) => permissions.some((p) => scopeOf(actor, p) !== null);
  const staff = (STAFF_ROLES as readonly string[]).includes(actor.role);
  const sections: NavSection[] = [
    {
      label: "Trabalho",
      items: [
        // «Início» é o painel do papel (ADR-034, D1); /admin também lá leva.
        { href: staff ? panelPath(actor.role as StaffRole) : "/admin", label: "Início", icon: "home", exact: true },
        // Caixa de atendimento (ADR-048): conversation:read; com 🔒 só aparecem lá as conversas da própria pessoa.
        ...(can("conversation:read") ? [{ href: "/admin/atendimento", label: "Atendimento", icon: "chat" as const, ...conversationBadge(ctx.unreadConversations ?? 0) }] : []),
        ...(can("lead:read") ? [{ href: "/admin/leads", label: "Pedidos", icon: "inbox" as const }] : []),
        // Clientes e convites para a Área do Cliente (ADR-041): só com client:read de âmbito total.
        ...(scopeOf(actor, "client:read") === "all" ? [{ href: "/admin/clientes", label: "Clientes", icon: "building" as const }] : []),
        // Pedidos de pagamento (ADR-046): payment:read de âmbito total. O cliente (âmbito «own») vê os seus no portal.
        ...(scopeOf(actor, "payment:read") === "all" ? [{ href: "/admin/pagamentos", label: "Pagamentos", icon: "wallet" as const }] : []),
        // Mapa de Fluxo (ADR-037 F6): quem supervisiona os painéis (OWNER, ADMIN).
        ...(staff && can("panel:supervise") ? [{ href: FLOW_PATH, label: "Mapa de Fluxo", icon: "flow" as const }] : []),
      ],
    },
    {
      label: "Produção",
      items: [
        ...(can("file:read", "file:upload") ? [{ href: "/admin/ficheiros", label: "Ficheiros", icon: "folder" as const }] : []),
        ...(can("deliverable:read") ? [{ href: "/admin/entregaveis", label: "Entregáveis", icon: "package" as const }] : []),
        ...(staff && can("time:log") ? [{ href: hoursPath(actor.role as StaffRole), label: "Registo de horas", icon: "clock" as const, exact: true }] : []),
      ],
    },
    {
      label: "Organização",
      items: [
        ...(can("user:read") ? [{ href: "/admin/equipa", label: "Equipa", icon: "users" as const }] : []),
        ...(can("org:read") ? [{ href: "/admin/armazenamento", label: "Armazenamento", icon: "database" as const }] : []),
        ...(ctx.canSeeDeletions
          ? [{
              href: "/admin/autorizacoes",
              label: "Autorizações",
              icon: "shield" as const,
              ...(ctx.pendingDeletions > 0 ? { badge: ctx.pendingDeletions, badgeLabel: `${ctx.pendingDeletions} à espera` } : {}),
            }]
          : []),
      ],
    },
    { label: "Conta", items: [{ href: "/admin/conta", label: "A minha conta", icon: "user" }] },
  ];
  return sections.filter((s) => s.items.length > 0);
}
