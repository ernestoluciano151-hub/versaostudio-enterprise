// Clientes no backoffice e convites para a Área do Cliente (docs/roadmap/convites-clientes-proposta.md, ADR-041).
// Regras puras: tipos de cliente, estado de um convite tal como a equipa o vê e o texto da mensagem que leva o
// código. Nada aqui fala com a base nem com a rede.
import { formatInviteCode, normalizeInviteCode } from "@/domain/identity/client-access";

export const CLIENT_TYPES = [
  { key: "COMPANY", label: "Empresa" },
  { key: "INDIVIDUAL", label: "Particular" },
  { key: "AGENCY", label: "Agência" },
  { key: "PUBLIC_SECTOR", label: "Sector público" },
] as const;

export type ClientTypeKey = (typeof CLIENT_TYPES)[number]["key"];

export const CLIENT_TYPE_KEYS = CLIENT_TYPES.map((t) => t.key) as unknown as readonly [ClientTypeKey, ...ClientTypeKey[]];

export function clientTypeLabel(key: string): string {
  return CLIENT_TYPES.find((t) => t.key === key)?.label ?? key;
}

/** Limites dos campos do formulário «Novo cliente» (as colunas da Client não têm limite; estes evitam abusos). */
export const CLIENT_LIMITS = { name: 120, legalName: 160, email: 254, phone: 20, search: 80 } as const;

/** Até quantos clientes a lista mostra de cada vez. */
export const CLIENT_LIST_LIMIT = 100;

export type InvitationView = "pending" | "accepted" | "revoked" | "expired";

export const INVITATION_LABELS: Record<InvitationView, string> = {
  pending: "À espera de activação",
  accepted: "Activado",
  revoked: "Revogado",
  expired: "Expirado",
};

/**
 * Caminho da activação, sem o código. Na mensagem do WhatsApp o código vai escrito à parte; no e-mail vai também no
 * fragmento do link (ADR-047), que o browser nunca envia ao servidor (não chega aos registos nem ao Referer).
 */
export const INVITE_ACTIVATION_PATH = "/cliente/entrar?separador=convite";

/** A chave do fragmento que leva o código no link do e-mail: «#codigo=XXXX-XXXX-XXXX». */
export const INVITE_CODE_FRAGMENT_KEY = "codigo";

const LUANDA_DATE = new Intl.DateTimeFormat("pt-PT", { timeZone: "Africa/Luanda", day: "2-digit", month: "2-digit", year: "numeric" });

/** «dd/mm/aaaa» na hora de Luanda. */
export function luandaDate(date: Date): string {
  return LUANDA_DATE.format(date);
}

export interface InviteMessageInput {
  readonly companyName: string;
  /** Endereço público do site, sem barra no fim (APP_URL). */
  readonly siteUrl: string;
  /** O código em bruto ou já formatado (XXXX-XXXX-XXXX). */
  readonly code: string;
  readonly expiresAt: Date;
}

/** O nome no fim de uma frase: «Lda.» já leva o ponto, por isso tira-se o do nome para não ficar «Lda..». */
export function nameEndingSentence(name: string): string {
  return name.trim().replace(/\.+$/, "");
}

/** O link da activação no site (sem o código). */
export function activationLink(siteUrl: string): string {
  return `${siteUrl.replace(/\/+$/, "")}${INVITE_ACTIVATION_PATH}`;
}

/**
 * O link do botão do e-mail (ADR-047): o mesmo da activação, com o código no fragmento. Tudo o que vem depois do
 * «#» fica no browser; o servidor e os registos vêem só `INVITE_ACTIVATION_PATH`.
 */
export function activationLinkWithCode(siteUrl: string, code: string): string {
  const canonical = normalizeInviteCode(code);
  if (!canonical) throw new Error("Código de convite inválido.");
  return `${activationLink(siteUrl)}#${INVITE_CODE_FRAGMENT_KEY}=${formatInviteCode(canonical)}`;
}

/** O código que vem no fragmento (`location.hash`), formatado como a página o mostra, ou null. */
export function inviteCodeFromFragment(hash: string): string | null {
  const prefix = `#${INVITE_CODE_FRAGMENT_KEY}=`;
  if (!hash.startsWith(prefix)) return null;
  let value: string;
  try {
    value = decodeURIComponent(hash.slice(prefix.length));
  } catch {
    return null;
  }
  const canonical = normalizeInviteCode(value);
  return canonical ? formatInviteCode(canonical) : null;
}

/**
 * O que a página de activação faz ao abrir (ADR-047): se o endereço traz `#codigo=`, tira-o primeiro da barra e da
 * entrada do histórico (`replace` recebe o endereço sem o fragmento) e devolve o código, ou null se for inválido.
 * Sem `#codigo=`, não toca em nada.
 */
export function takeInviteCodeFromFragment(
  location: { readonly hash: string; readonly pathname: string; readonly search: string },
  replace: (urlWithoutFragment: string) => void,
): string | null {
  if (!location.hash.startsWith(`#${INVITE_CODE_FRAGMENT_KEY}=`)) return null;
  const code = inviteCodeFromFragment(location.hash);
  replace(`${location.pathname}${location.search}`);
  return code;
}

/**
 * A mensagem para enviar pelo WhatsApp (e o corpo do e-mail): em português de Angola, sem termos técnicos. O
 * código aparece formatado em grupos de quatro, como a página de activação o aceita.
 */
export function inviteMessage(input: InviteMessageInput): string {
  const code = input.code.includes("-") ? input.code : formatInviteCode(input.code);
  const company = nameEndingSentence(input.companyName);
  return [
    `Olá! A Versão Digital convidou-o para a Área do Cliente, em nome de ${company}.`,
    `Abra ${activationLink(input.siteUrl)} e escreva o código ${code}.`,
    `O código é válido até ${luandaDate(input.expiresAt)} e só funciona uma vez.`,
  ].join("\n");
}
