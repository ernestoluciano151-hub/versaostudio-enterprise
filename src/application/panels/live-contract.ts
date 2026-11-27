// Contrato de GET /api/painel/sinal (ADR-038), partilhado pela rota e pelo browser. zod/mini: o browser só valida
// isto, e cada kB conta em 3G.
import * as z from "zod/mini";

export const PANEL_SIGNAL_PATH = "/api/painel/sinal";

export const panelSignalResponse = z.strictObject({
  /** Opaco: só se compara com o anterior. */
  v: z.string().check(z.minLength(1), z.maxLength(64)),
  /** false: verificação mais lenta (a escuta da base está em baixo). */
  live: z.boolean(),
});

export type PanelSignalResponse = z.infer<typeof panelSignalResponse>;
