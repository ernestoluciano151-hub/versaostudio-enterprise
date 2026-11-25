// Pedido registado no backoffice (ADR-033 D1): quem chega ao estúdio, liga ou escreve fica registado como os
// pedidos do site. A origem vai em utmSource («backoffice:<canal>»), um campo que já existia; o Lead não muda.

export const MANUAL_LEAD_CHANNELS = [
  { key: "presencial", label: "Presencial" },
  { key: "telefone", label: "Telefone" },
  { key: "whatsapp", label: "WhatsApp" },
  { key: "email", label: "E-mail" },
  { key: "indicacao", label: "Indicação" },
  { key: "redes", label: "Redes sociais" },
  { key: "outro", label: "Outro" },
] as const;

export type ManualLeadChannel = (typeof MANUAL_LEAD_CHANNELS)[number]["key"];

export const MANUAL_LEAD_CHANNEL_KEYS = MANUAL_LEAD_CHANNELS.map((c) => c.key) as unknown as readonly [ManualLeadChannel, ...ManualLeadChannel[]];

export const MANUAL_SOURCE_PREFIX = "backoffice:";

export const manualSource = (channel: ManualLeadChannel): string => `${MANUAL_SOURCE_PREFIX}${channel}`;

/** O canal de um lead registado no backoffice, ou `null` se veio do site. */
export function manualChannelLabel(utmSource: string | null): string | null {
  if (!utmSource?.startsWith(MANUAL_SOURCE_PREFIX)) return null;
  const key = utmSource.slice(MANUAL_SOURCE_PREFIX.length);
  return MANUAL_LEAD_CHANNELS.find((c) => c.key === key)?.label ?? null;
}
