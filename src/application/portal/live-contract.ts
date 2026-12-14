// Contrato de GET /api/cliente/sinal (ADR-048 §3.5), partilhado pela rota e pelo browser. A resposta tem a forma da do
// sinal dos painéis (ADR-038): um texto opaco e se a escuta da base está viva.
export { panelSignalResponse as clientSignalResponse, type PanelSignalResponse as ClientSignalResponse } from "@/application/panels/live-contract";

export const CLIENT_SIGNAL_PATH = "/api/cliente/sinal";
