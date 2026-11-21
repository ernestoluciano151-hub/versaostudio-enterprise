// Verificação de um ficheiro enviado (fase 8, ST-8.5 e ST-8.6; ADR-022). Corre no contentor
// file-scanner (scripts/ops/file-scanner.ts), um ficheiro de cada vez:
//   1. reserva o ficheiro mais antigo por verificar (FOR UPDATE SKIP LOCKED, na base);
//   2. lê o objecto do R2 em fluxo; cada bloco vai ao SHA-256 e ao clamd (INSTREAM), sem passar
//      pelo disco deste processo. Acima de 2 GB (limite do ClamAV) só ao SHA-256 (D2);
//   3. com «OK» do clamd e um ZIP: verifica o que o clamd não consegue abrir (ZIP64, cifrados, ZIPs
//      dentro de ZIPs; ADR-026, archive-inspect.ts), com uma segunda leitura do R2;
//   4. decide (domain/storage/scan.ts) e grava pela função da base, que também regista o histórico.
// Uma falha do R2 ou do clamd não decide nada: o ficheiro volta à fila (até 3 tentativas, depois ERROR).
import { createHash } from "node:crypto";
import { type ClamdVerdict, SCAN_MAX_BYTES, decideScan, parseClamdReply } from "@/domain/storage/scan";
import { type ArchiveFinding, type InspectionLimits, inspectArchive } from "./archive-inspect";
import type { ObjectReader, ScanJob, ScanResultStatus, ScanStore, VirusScanner } from "./ports";

export interface ScanDeps {
  readonly store: ScanStore;
  readonly reader: ObjectReader;
  readonly scanner: VirusScanner;
  readonly clock: { now(): number };
  /** Limites do clamd.conf em uso (ADR-026): os de produção em CLAMD_ARCHIVE_LIMITS. */
  readonly archive: InspectionLimits;
}

export type ScanStep =
  | { readonly kind: "idle" }
  | { readonly kind: "done"; readonly job: ScanJob; readonly status: ScanResultStatus; readonly durationMs: number }
  | { readonly kind: "retry" | "error" | "gone"; readonly job: ScanJob; readonly reason: string; readonly durationMs: number };

/** Mensagem curta e segura para a base e os registos: nunca um URL, uma chave nem uma credencial. */
function safeReason(error: unknown, fallback: string): string {
  const code: unknown = error instanceof Error ? (error as Error & { code?: unknown }).code : undefined;
  const name = typeof code === "string" ? code : null;
  return name && /^[a-z_]{1,40}$/i.test(name) ? `${fallback} (${name})` : fallback;
}

export async function scanNextFile(deps: ScanDeps): Promise<ScanStep> {
  const job = await deps.store.claim();
  if (!job) return { kind: "idle" };
  const started = deps.clock.now();
  const elapsed = () => deps.clock.now() - started;

  if (!job.checksumSha256) {
    // Não acontece (CHECK: COMPLETED tem SHA-256), mas sem ele nada se pode verificar.
    const ok = await deps.store.record(job, "CHECKSUM_MISMATCH", "sem SHA-256 declarado", false);
    return ok ? { kind: "done", job, status: "CHECKSUM_MISMATCH", durationMs: elapsed() } : { kind: "gone", job, reason: "mudou entretanto", durationMs: elapsed() };
  }

  const hash = createHash("sha256");
  let bytesRead = 0n;
  let verdict: ClamdVerdict | null = null;
  let archive: ArchiveFinding | null = null;
  const ends = new Ends(deps.archive.tailBytes);
  try {
    const source = await deps.reader.openStream(job.storageKey);
    const hashed = (async function* () {
      for await (const chunk of source) {
        hash.update(chunk);
        bytesRead += BigInt(chunk.byteLength);
        ends.push(chunk);
        yield chunk;
      }
    })();
    if (job.sizeBytes > SCAN_MAX_BYTES) {
      for await (const chunk of hashed) void chunk;
    } else {
      verdict = parseClamdReply(await deps.scanner.scan(hashed));
      // O clamd respondeu antes do fim (limite do stream): o resto não conta para o SHA-256.
      if (verdict.kind !== "error") for await (const chunk of hashed) void chunk;
      if (verdict.kind === "clean" && bytesRead === job.sizeBytes) {
        const { head, tail } = ends.result();
        archive = await inspectArchive(
          { head, tail, tailStart: Number(bytesRead) - tail.byteLength, open: () => deps.reader.openStream(job.storageKey) },
          deps.archive,
        );
      }
    }
  } catch (error) {
    const reason = safeReason(error, "R2 ou antivírus indisponível");
    const r = await deps.store.fail(job, reason);
    return { kind: r, job, reason, durationMs: elapsed() };
  }

  const outcome = decideScan({ sizeBytes: job.sizeBytes, declaredSha256: job.checksumSha256, computedSha256: hash.digest("hex"), bytesRead, verdict, archive });
  if (outcome.status === "RETRY") {
    const r = await deps.store.fail(job, outcome.reason);
    return { kind: r, job, reason: outcome.reason, durationMs: elapsed() };
  }
  const ok = await deps.store.record(job, outcome.status, outcome.result, outcome.sha256Verified);
  if (!ok) return { kind: "gone", job, reason: "mudou entretanto", durationMs: elapsed() };
  return { kind: "done", job, status: outcome.status, durationMs: elapsed() };
}

/** Os primeiros 4 bytes e os últimos `tailBytes` do objecto, guardados durante a leitura. */
class Ends {
  private head = new Uint8Array(0) as Uint8Array;
  private chunks: Uint8Array[] = [];
  private kept = 0;

  constructor(private readonly tailBytes: number) {}

  push(chunk: Uint8Array): void {
    if (this.head.byteLength < 4) this.head = concat([this.head, chunk.subarray(0, 4 - this.head.byteLength)]);
    this.chunks.push(chunk);
    this.kept += chunk.byteLength;
    while (this.chunks.length > 1 && this.kept - this.chunks[0]!.byteLength >= this.tailBytes) this.kept -= this.chunks.shift()!.byteLength;
  }

  result(): { head: Uint8Array; tail: Uint8Array } {
    const all = concat(this.chunks);
    return { head: this.head, tail: all.byteLength > this.tailBytes ? all.subarray(all.byteLength - this.tailBytes) : all };
  }
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}
