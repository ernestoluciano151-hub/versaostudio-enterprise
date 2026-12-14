// Actualização automática da Área do Cliente (ADR-048 §3.5, Etapa 3): o sinal de mudança da empresa de quem pergunta.
// Não traz dados: é um texto opaco que muda quando há uma escrita confirmada nas mensagens ou nos pedidos dessa
// empresa (migração 031). Não serve o sinal da organização: todas as empresas clientes estão na mesma organização, e
// uma saberia que outra escreveu. A empresa vem do actor resolvido no servidor, nunca do pedido.
import type { PanelSignal } from "@/application/panels/live";
import type { ClientActor } from "@/application/client-auth/resolve-client";

export interface ClientSignalSource {
  clientSignal(organizationId: string, clientId: string): Promise<PanelSignal>;
}

export interface ClientLiveDeps {
  readonly signals: ClientSignalSource;
}

export function clientSignal(deps: ClientLiveDeps, actor: ClientActor): Promise<PanelSignal> {
  return deps.signals.clientSignal(actor.organizationId, actor.clientId);
}
