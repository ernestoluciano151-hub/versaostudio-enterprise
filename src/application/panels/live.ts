// Actualização automática dos painéis (ADR-038): o sinal de mudança da organização de quem pergunta. O sinal não
// traz dados: é um texto opaco que muda quando há uma escrita confirmada numa tabela que os painéis mostram (ou
// quando a escuta recomeça). Quem pergunta já passou a camada 2 (sessão, equipa, 2FA); só vê o da sua organização.
import type { Actor } from "@/domain/identity/authorization";

export interface PanelSignal {
  /** Opaco; só se compara com o anterior. */
  readonly token: string;
  /** false: a escuta da base está em baixo e o sinal muda a cada minuto (os painéis recarregam mais devagar). */
  readonly live: boolean;
}

export interface PanelSignalSource {
  signal(organizationId: string): Promise<PanelSignal>;
}

export interface LiveDeps {
  readonly signals: PanelSignalSource;
}

export function panelSignal(deps: LiveDeps, actor: Actor): Promise<PanelSignal> {
  return deps.signals.signal(actor.organizationId);
}
