// Verificação de cada ficheiro enviado (fase 8, ST-8.5 e ST-8.6; ADR-022): SHA-256 calculado no
// servidor e antivírus (ClamAV). Regras puras: a tradução das respostas do clamd, o resultado final
// a partir do que foi lido, e o que cada estado deixa fazer. Sem rede nem base de dados.
import { ZIP_PROBLEM_TEXT, type ZipProblem } from "./zip-index";

export const SCAN_STATUSES = ["PENDING", "CLEAN", "BLOCKED", "CHECKSUM_MISMATCH", "NOT_SCANNED", "ERROR"] as const;
export type ScanStatus = (typeof SCAN_STATUSES)[number];

/**
 * O ClamAV não analisa ficheiros acima de 2 GB (manual do clamd.conf: «files larger than 2 GB
 * cannot be scanned»). Os ficheiros maiores ficam NOT_SCANNED, com o SHA-256 verificado (D2). O
 * clamd.conf de produção aceita até 2000 MiB por stream, um pouco acima deste valor.
 */
export const SCAN_MAX_BYTES = 2_000_000_000n;

/** D2: quando o CLIENT tiver file:upload, o máximo por ficheiro dele é o limite do antivírus. */
export const CLIENT_MAX_FILE_BYTES = SCAN_MAX_BYTES;

/** Máximo por ficheiro para quem envia: o da política; para um cliente, nunca acima do antivírus (D2). */
export function maxUploadBytes(policyMaxBytes: bigint, audience: "team" | "client"): bigint {
  return audience === "client" && policyMaxBytes > CLIENT_MAX_FILE_BYTES ? CLIENT_MAX_FILE_BYTES : policyMaxBytes;
}

/** Tentativas antes de ERROR (R2 ou clamd indisponíveis). */
export const SCAN_MAX_ATTEMPTS = 3;

/** Prazo da reserva de um ficheiro pelo verificador: depois disto, outro pode pegar nele. */
export const SCAN_LEASE_SECONDS = 2 * 60 * 60;

/** Espera antes de repetir uma verificação que falhou por indisponibilidade. */
export const SCAN_RETRY_SECONDS = 5 * 60;

/** O resultado guardado (nome da assinatura ou motivo) cabe aqui e nunca é um URL. */
export const SCAN_RESULT_MAX = 200;

export type ClamdVerdict =
  | { readonly kind: "clean" }
  | { readonly kind: "infected"; readonly signature: string }
  /** Limites do clamd.conf excedidos (arquivo com ficheiros ou níveis a mais): tratado como bloqueado. */
  | { readonly kind: "limits"; readonly signature: string }
  /**
   * Conteúdo de um arquivo acima do limite de tamanho do antivírus (MaxFileSize ou MaxScanSize): o
   * clamd parou de analisar. Não analisado, nunca limpo (ajuste à fase 8, 20/11).
   */
  | { readonly kind: "too_large"; readonly signature: string }
  /** O clamd não analisou (limite do stream, erro interno, resposta estranha): repetir. */
  | { readonly kind: "error"; readonly reason: string };

const SIGNATURE = /^[\w.:/+-]{1,150}$/;

/**
 * Os alertas de tamanho do ClamAV. Com MaxFileSize ≥ MaxScanSize (deploy/clamav/clamd.conf), um
 * ficheiro dentro de um arquivo acima do limite dá sempre um destes, nunca «OK»: provado nos testes
 * com o clamd real (tests/db/scanner.test.ts). Sem isso, um membro de um ZIP acima do MaxFileSize era
 * cortado sem alerta e o ficheiro ficava CLEAN.
 */
const SIZE_LIMIT_SIGNATURES = new Set(["Heuristics.Limits.Exceeded.MaxFileSize", "Heuristics.Limits.Exceeded.MaxScanSize"]);

/**
 * Resposta do clamd a um INSTREAM («z» + NUL): «stream: OK», «stream: <assinatura> FOUND»,
 * «INSTREAM size limit exceeded. ERROR» ou «<mensagem> ERROR». Respostas reais registadas em
 * tests/domain/scan.test.ts.
 */
export function parseClamdReply(raw: string): ClamdVerdict {
  const reply = raw.replace(/\0+$/, "").trim();
  if (reply === "stream: OK") return { kind: "clean" };
  const found = /^stream: (.+) FOUND$/.exec(reply);
  if (found) {
    const signature = found[1]!.trim();
    if (!SIGNATURE.test(signature)) return { kind: "infected", signature: "assinatura ilegível" };
    if (SIZE_LIMIT_SIGNATURES.has(signature)) return { kind: "too_large", signature };
    if (signature.startsWith("Heuristics.Limits.Exceeded")) return { kind: "limits", signature };
    return { kind: "infected", signature };
  }
  if (/size limit exceeded/i.test(reply)) return { kind: "error", reason: "limite do stream do clamd excedido" };
  if (/ERROR$/.test(reply)) return { kind: "error", reason: "o clamd devolveu um erro" };
  return { kind: "error", reason: "resposta do clamd não reconhecida" };
}

export interface ScanFacts {
  readonly sizeBytes: bigint;
  /** SHA-256 declarado pelo browser (hex). */
  readonly declaredSha256: string;
  /** SHA-256 dos bytes lidos do R2 (hex). */
  readonly computedSha256: string;
  readonly bytesRead: bigint;
  /** null quando o ficheiro passa o limite do antivírus e não foi enviado ao clamd. */
  readonly verdict: ClamdVerdict | null;
  /** ADR-026: o que o clamd não consegue abrir num ZIP («OK» do clamd). null = não se verificou. */
  readonly archive?: { readonly ok: true } | { readonly ok: false; readonly problem: ZipProblem } | null;
}

/** Motivo gravado num ficheiro maior que o limite do antivírus (só o SHA-256 é verificado, D2). */
export const NOT_SCANNED_FILE_RESULT = "maior que o limite do antivírus (2 GB)";

/** Começo do motivo gravado num arquivo com conteúdo acima do limite do antivírus. */
export const NOT_SCANNED_ARCHIVE_PREFIX = "arquivo com conteúdo acima do limite do antivírus";

/** ADR-026: começo do motivo gravado num arquivo que o antivírus não consegue abrir por inteiro. */
export const NOT_SCANNED_UNOPENED_PREFIX = "arquivo que o antivírus não abre por inteiro";

/**
 * Limites do deploy/clamav/clamd.conf de produção (MaxFileSize e MaxScanSize 2000M, MaxFiles 10000,
 * MaxRecursion 16), para o verificador os aplicar ao que o clamd não abre (ADR-026). Um teste compara-os
 * com o clamd.conf.
 */
export const CLAMD_ARCHIVE_LIMITS = {
  maxFileBytes: 2000 * 1024 * 1024,
  maxScanBytes: 2000 * 1024 * 1024,
  maxFiles: 10_000,
  maxDepth: 16,
} as const;

export type ScanOutcome =
  | { readonly status: Exclude<ScanStatus, "PENDING" | "ERROR">; readonly result: string | null; readonly sha256Verified: boolean }
  | { readonly status: "RETRY"; readonly reason: string };

/**
 * Resultado final. Um vírus ganha a tudo (o ficheiro sai logo da biblioteca, D4); depois o SHA-256
 * diferente (ou bytes a mais ou a menos); depois os limites do antivírus; depois o tamanho.
 */
export function decideScan(f: ScanFacts): ScanOutcome {
  if (f.verdict?.kind === "infected") return { status: "BLOCKED", result: f.verdict.signature, sha256Verified: false };
  // O clamd parou a meio: a leitura também parou, por isso o SHA-256 não diz nada. Repetir.
  if (f.verdict?.kind === "error") return { status: "RETRY", reason: f.verdict.reason };
  const shaOk = f.bytesRead === f.sizeBytes && f.computedSha256.toLowerCase() === f.declaredSha256.toLowerCase();
  if (!shaOk) {
    const why = f.bytesRead !== f.sizeBytes ? `tamanho lido ${f.bytesRead} ≠ declarado ${f.sizeBytes}` : "SHA-256 diferente do declarado";
    return { status: "CHECKSUM_MISMATCH", result: why, sha256Verified: false };
  }
  if (f.verdict === null) {
    if (f.sizeBytes > SCAN_MAX_BYTES) return { status: "NOT_SCANNED", result: NOT_SCANNED_FILE_RESULT, sha256Verified: true };
    return { status: "RETRY", reason: "o antivírus não analisou o ficheiro" };
  }
  if (f.verdict.kind === "too_large") {
    return { status: "NOT_SCANNED", result: `${NOT_SCANNED_ARCHIVE_PREFIX} (2000 MiB): não analisado (${f.verdict.signature})`, sha256Verified: true };
  }
  if (f.verdict.kind === "limits") return { status: "BLOCKED", result: f.verdict.signature, sha256Verified: true };
  // ADR-026: «OK» do clamd num arquivo que ele não conseguiu abrir por inteiro não é limpo.
  if (f.archive && !f.archive.ok) {
    return { status: "NOT_SCANNED", result: `${NOT_SCANNED_UNOPENED_PREFIX}: ${ZIP_PROBLEM_TEXT[f.archive.problem]}`, sha256Verified: true };
  }
  return { status: "CLEAN", result: null, sha256Verified: true };
}

/** Só estes estados deixam descarregar, entregar ou publicar (D2, D3). */
export function isDeliverable(status: ScanStatus): boolean {
  return status === "CLEAN" || status === "NOT_SCANNED";
}

/** ADR-024: o que conta para o download, além do estado. */
export interface ScanAccess {
  readonly scanStatus: ScanStatus;
  /** Decidido pela base no envio: quem enviou não era membro activo da equipa. */
  readonly uploadedByClient: boolean;
  /** Libertação de um NOT_SCANNED de um cliente por um OWNER (null = não libertado). */
  readonly scanReleasedAt: Date | null;
  /** ADR-025: confirmação da partilha de um NOT_SCANNED da equipa com o cliente (null = por confirmar). */
  readonly clientShareConfirmedAt: Date | null;
}

/**
 * Pode descarregar-se? (ADR-024 §2.2, ADR-025 §2.2). CLEAN: sim. NOT_SCANNED de um cliente: só
 * depois de um OWNER o libertar. NOT_SCANNED da equipa: a equipa sim; o cliente só depois de quem
 * partilha confirmar. PENDING/ERROR: em verificação. BLOCKED/MISMATCH: não.
 */
export type ScanGate = "allowed" | "pending" | "blocked" | "not_released" | "not_confirmed";

export function scanGate(f: ScanAccess, audience: "team" | "client"): ScanGate {
  switch (f.scanStatus) {
    case "CLEAN":
      return "allowed";
    case "NOT_SCANNED":
      if (f.uploadedByClient) return f.scanReleasedAt !== null ? "allowed" : "not_released";
      return audience === "team" || f.clientShareConfirmedAt !== null ? "allowed" : "not_confirmed";
    case "PENDING":
    case "ERROR":
      return "pending";
    default:
      return "blocked";
  }
}

/** Pode um OWNER libertar este ficheiro? Só um NOT_SCANNED de um cliente, ainda não libertado. */
export function isReleasable(f: ScanAccess): boolean {
  return scanGate(f, "team") === "not_released";
}

/** ADR-025: falta confirmar a partilha com o cliente? Só um NOT_SCANNED da equipa, por confirmar. */
export function isShareConfirmable(f: ScanAccess): boolean {
  return scanGate(f, "client") === "not_confirmed";
}

/** ADR-025 §2.1: o texto da caixa que quem partilha tem de marcar. */
export const SHARE_CONFIRMATION_TEXT = "Confirmo que este ficheiro não foi analisado pelo antivírus e que o quero disponibilizar ao cliente.";

/** ADR-024 §2.3: justificação da libertação, como a do ADR-019. */
export const SCAN_RELEASE_REASON = { min: 10, max: 500 } as const;

/** Um ficheiro bloqueado nunca volta (D4). */
export function isRestorable(status: ScanStatus): boolean {
  return status !== "BLOCKED" && status !== "CHECKSUM_MISMATCH";
}

/** Rótulo para a equipa (biblioteca). A assinatura vai à parte, só para a equipa. */
export const SCAN_STATUS_LABELS: Record<ScanStatus, string> = {
  PENDING: "Em verificação",
  CLEAN: "Verificado",
  BLOCKED: "Bloqueado: ameaça detectada",
  CHECKSUM_MISMATCH: "Bloqueado: SHA-256 diferente",
  NOT_SCANNED: "Não analisado",
  ERROR: "Erro na verificação",
};

export type NotScannedReason = "file_too_large" | "archive_too_large" | "archive_unopened" | "unknown";

/** Porque é que um ficheiro NOT_SCANNED não foi analisado, a partir do motivo gravado. */
export function notScannedReason(result: string | null): NotScannedReason {
  if (result === NOT_SCANNED_FILE_RESULT) return "file_too_large";
  if (result?.startsWith(NOT_SCANNED_ARCHIVE_PREFIX)) return "archive_too_large";
  if (result?.startsWith(NOT_SCANNED_UNOPENED_PREFIX)) return "archive_unopened";
  return "unknown";
}

const NOT_SCANNED_LABELS: Record<NotScannedReason, string> = {
  file_too_large: "Não analisado: maior que 2 GB",
  archive_too_large: "Não analisado: arquivo acima do limite do antivírus",
  archive_unopened: "Não analisado: arquivo que o antivírus não abre por inteiro",
  unknown: "Não analisado",
};

/** Origem, libertação e confirmação, para os rótulos (ADR-024, ADR-025). Sem ela: como enviado pela equipa. */
export type ScanOrigin = Pick<ScanAccess, "uploadedByClient" | "scanReleasedAt"> & { readonly clientShareConfirmedAt?: Date | null };

export const NOT_SCANNED_CLIENT_LABELS = {
  blocked: "Não analisado: bloqueado até um OWNER o libertar",
  released: "Não analisado: libertado por um OWNER",
} as const;

/** Rótulo do estado na biblioteca. Um ficheiro não analisado diz sempre «Não analisado», nunca «Verificado». */
export function scanStatusLabel(status: ScanStatus, result: string | null, origin?: ScanOrigin): string {
  if (status !== "NOT_SCANNED") return SCAN_STATUS_LABELS[status];
  if (origin?.uploadedByClient) return origin.scanReleasedAt ? NOT_SCANNED_CLIENT_LABELS.released : NOT_SCANNED_CLIENT_LABELS.blocked;
  return NOT_SCANNED_LABELS[notScannedReason(result)];
}

/** Tom da etiqueta: verificado, a pedir atenção (em verificação, não analisado) ou bloqueado/erro. */
export type ScanTone = "ok" | "attention" | "danger";

export function scanStatusTone(status: ScanStatus): ScanTone {
  if (status === "CLEAN") return "ok";
  if (status === "PENDING" || status === "NOT_SCANNED") return "attention";
  return "danger";
}

/** O aviso do detalhe de um ficheiro não analisado. */
export function notScannedNotice(result: string | null, origin?: ScanOrigin): string {
  const base = notScannedBase(result);
  if (!origin?.uploadedByClient) {
    const share = origin?.clientShareConfirmedAt
      ? " A partilha com o cliente foi confirmada."
      : " O cliente só o descarrega depois de alguém da equipa confirmar a partilha.";
    return `${base} Pode descarregar-se: foi enviado pela equipa.${origin ? share : ""}`;
  }
  return origin.scanReleasedAt
    ? `${base} Foi enviado por um cliente e um OWNER libertou o download.`
    : `${base} Foi enviado por um cliente: o download está bloqueado até um OWNER o libertar.`;
}

function notScannedBase(result: string | null): string {
  switch (notScannedReason(result)) {
    case "file_too_large":
      return "Não analisado pelo antivírus: é maior que 2 GB, o limite do ClamAV. O SHA-256 foi verificado.";
    case "archive_too_large":
      return "Não analisado pelo antivírus: é um arquivo com conteúdo acima do limite do ClamAV (2000 MiB), e a análise parou aí. O SHA-256 foi verificado.";
    case "archive_unopened": {
      const why = result?.slice(NOT_SCANNED_UNOPENED_PREFIX.length).replace(/^:\s*/, "") ?? "";
      return `Não analisado pelo antivírus: é um arquivo que o ClamAV não consegue abrir por inteiro${why ? ` (${why})` : ""}. O SHA-256 foi verificado.`;
    }
    default:
      return "Não analisado pelo antivírus. O SHA-256 foi verificado.";
  }
}

/** O que um download recusado diz (equipa e cliente). Nunca o nome da assinatura. */
export function scanDenialMessage(gate: Exclude<ScanGate, "allowed">): string {
  if (gate === "pending") return "Este ficheiro ainda está em verificação. Tente daqui a alguns minutos.";
  if (gate === "not_released") return "Este ficheiro não foi analisado pelo antivírus e está bloqueado até um OWNER o libertar.";
  if (gate === "not_confirmed") return "Este ficheiro ainda não está disponível: a equipa tem de confirmar a partilha.";
  return "Este ficheiro está bloqueado e não pode ser descarregado.";
}

/**
 * ADR-025 §2.3: o aviso que o portal do cliente mostra junto de um ficheiro NOT_SCANNED (quando o
 * portal existir). Sem o nome de nenhuma assinatura nem detalhes internos.
 */
export function clientNotScannedNotice(result: string | null = null): string {
  if (notScannedReason(result) === "archive_unopened") {
    return "Não analisado pelo antivírus: é um arquivo que o antivírus não consegue abrir por inteiro. A Versão Digital confirmou a partilha; abra-o com o seu antivírus actualizado.";
  }
  return "Não analisado pelo antivírus: o ficheiro é maior que o limite da análise. A Versão Digital confirmou a partilha; abra-o com o seu antivírus actualizado.";
}
