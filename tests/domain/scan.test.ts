// Verificação no servidor (fase 8, ADR-022): tradução das respostas do clamd, decisão final e o
// caso de uso com portas falsas (SHA-256 em fluxo, ficheiros grandes, falhas e repetições).
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { scanNextFile, type ScanDeps } from "@/application/storage/scan";
import type { ScanJob, ScanResultStatus, ScanStore } from "@/application/storage/ports";
import { PRODUCTION_INSPECTION_LIMITS } from "@/application/storage/archive-inspect";
import {
  CLIENT_MAX_FILE_BYTES, NOT_SCANNED_FILE_RESULT, SCAN_MAX_BYTES, SCAN_STATUSES, SCAN_STATUS_LABELS, decideScan, isDeliverable, isReleasable, isRestorable, isShareConfirmable, scanGate, SHARE_CONFIRMATION_TEXT, clientNotScannedNotice,
  notScannedNotice, notScannedReason, parseClamdReply, maxUploadBytes, scanDenialMessage, scanStatusLabel,
} from "@/domain/storage/scan";

const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

describe("respostas do clamd (registadas do ClamAV 1.4.7 a 20/11)", () => {
  it.each([
    ["stream: OK\0", { kind: "clean" }],
    ["stream: OK", { kind: "clean" }],
    ["stream: Eicar-Test-Signature.UNOFFICIAL FOUND\0", { kind: "infected", signature: "Eicar-Test-Signature.UNOFFICIAL" }],
    ["stream: Win.Test.EICAR_HDB-1 FOUND", { kind: "infected", signature: "Win.Test.EICAR_HDB-1" }],
    ["stream: Heuristics.Limits.Exceeded.MaxFiles FOUND", { kind: "limits", signature: "Heuristics.Limits.Exceeded.MaxFiles" }],
    ["stream: Heuristics.Limits.Exceeded.MaxRecursion FOUND", { kind: "limits", signature: "Heuristics.Limits.Exceeded.MaxRecursion" }],
    // Tamanho (ajuste de 20/11): conteúdo de um arquivo acima do limite → não analisado.
    ["stream: Heuristics.Limits.Exceeded.MaxScanSize FOUND", { kind: "too_large", signature: "Heuristics.Limits.Exceeded.MaxScanSize" }],
    ["stream: Heuristics.Limits.Exceeded.MaxFileSize FOUND", { kind: "too_large", signature: "Heuristics.Limits.Exceeded.MaxFileSize" }],
    ["INSTREAM size limit exceeded. ERROR", { kind: "error", reason: "limite do stream do clamd excedido" }],
    ["Can't allocate memory ERROR", { kind: "error", reason: "o clamd devolveu um erro" }],
    ["", { kind: "error", reason: "resposta do clamd não reconhecida" }],
    ["PONG", { kind: "error", reason: "resposta do clamd não reconhecida" }],
  ] as const)("%j", (reply, expected) => {
    expect(parseClamdReply(reply)).toEqual(expected);
  });

  it("uma assinatura com caracteres estranhos não passa para a base tal como vem", () => {
    expect(parseClamdReply("stream: <script>alert(1)</script> FOUND")).toEqual({ kind: "infected", signature: "assinatura ilegível" });
    expect(parseClamdReply(`stream: ${"A".repeat(300)} FOUND`)).toEqual({ kind: "infected", signature: "assinatura ilegível" });
  });
});

describe("decisão", () => {
  const base = { sizeBytes: 3n, declaredSha256: sha("abc"), computedSha256: sha("abc"), bytesRead: 3n } as const;

  it("limpo e SHA-256 igual → CLEAN, verificado", () => {
    expect(decideScan({ ...base, verdict: { kind: "clean" } })).toEqual({ status: "CLEAN", result: null, sha256Verified: true });
  });
  it("o SHA-256 declarado em maiúsculas conta como igual", () => {
    expect(decideScan({ ...base, declaredSha256: base.declaredSha256.toUpperCase(), verdict: { kind: "clean" } }).status).toBe("CLEAN");
  });
  it("vírus → BLOCKED, mesmo com o SHA-256 diferente (o vírus ganha)", () => {
    expect(decideScan({ ...base, computedSha256: sha("x"), verdict: { kind: "infected", signature: "Eicar" } }))
      .toEqual({ status: "BLOCKED", result: "Eicar", sha256Verified: false });
  });
  it("SHA-256 diferente → CHECKSUM_MISMATCH", () => {
    expect(decideScan({ ...base, computedSha256: sha("x"), verdict: { kind: "clean" } }))
      .toEqual({ status: "CHECKSUM_MISMATCH", result: "SHA-256 diferente do declarado", sha256Verified: false });
  });
  it("bytes a menos ou a mais → CHECKSUM_MISMATCH, mesmo que o hash coincidisse", () => {
    expect(decideScan({ ...base, bytesRead: 2n, verdict: { kind: "clean" } }).status).toBe("CHECKSUM_MISMATCH");
    expect(decideScan({ ...base, bytesRead: 4n, verdict: { kind: "clean" } }).status).toBe("CHECKSUM_MISMATCH");
  });
  it("limites do antivírus excedidos → BLOCKED com a heurística", () => {
    expect(decideScan({ ...base, verdict: { kind: "limits", signature: "Heuristics.Limits.Exceeded.MaxFiles" } }))
      .toEqual({ status: "BLOCKED", result: "Heuristics.Limits.Exceeded.MaxFiles", sha256Verified: true });
  });
  it("arquivo com conteúdo acima do limite → NOT_SCANNED com o motivo, nunca CLEAN", () => {
    for (const signature of ["Heuristics.Limits.Exceeded.MaxScanSize", "Heuristics.Limits.Exceeded.MaxFileSize"]) {
      const out = decideScan({ ...base, verdict: { kind: "too_large", signature } });
      expect(out).toEqual({ status: "NOT_SCANNED", result: `arquivo com conteúdo acima do limite do antivírus (2000 MiB): não analisado (${signature})`, sha256Verified: true });
      expect(out.status).not.toBe("CLEAN");
      if (out.status !== "RETRY") expect(out.result!.length).toBeLessThanOrEqual(200);
    }
  });
  it("arquivo acima do limite com o SHA-256 diferente → CHECKSUM_MISMATCH (o SHA-256 decide antes)", () => {
    expect(decideScan({ ...base, computedSha256: sha("x"), verdict: { kind: "too_large", signature: "Heuristics.Limits.Exceeded.MaxScanSize" } }).status)
      .toBe("CHECKSUM_MISMATCH");
  });
  it("erro do clamd → repetir, nunca SHA-256 diferente (a leitura parou a meio)", () => {
    expect(decideScan({ ...base, bytesRead: 1n, computedSha256: sha("a"), verdict: { kind: "error", reason: "x" } }))
      .toEqual({ status: "RETRY", reason: "x" });
  });
  it("acima de 2 GB sem antivírus e SHA-256 igual → NOT_SCANNED (D2)", () => {
    const big = SCAN_MAX_BYTES + 1n;
    expect(decideScan({ ...base, sizeBytes: big, bytesRead: big, verdict: null }))
      .toEqual({ status: "NOT_SCANNED", result: "maior que o limite do antivírus (2 GB)", sha256Verified: true });
  });
  it("acima de 2 GB com o SHA-256 diferente → CHECKSUM_MISMATCH", () => {
    const big = SCAN_MAX_BYTES + 1n;
    expect(decideScan({ ...base, sizeBytes: big, bytesRead: big, computedSha256: sha("x"), verdict: null }).status).toBe("CHECKSUM_MISMATCH");
  });
  it("até 2 GB sem resposta do antivírus → repetir (nunca NOT_SCANNED)", () => {
    expect(decideScan({ ...base, verdict: null }).status).toBe("RETRY");
    expect(decideScan({ ...base, sizeBytes: SCAN_MAX_BYTES, bytesRead: SCAN_MAX_BYTES, verdict: null }).status).toBe("RETRY");
  });
});

describe("o que cada estado deixa fazer", () => {
  it("só CLEAN e NOT_SCANNED se descarregam ou entregam (D2, D3)", () => {
    expect(SCAN_STATUSES.filter(isDeliverable)).toEqual(["CLEAN", "NOT_SCANNED"]);
  });
  it("BLOCKED e CHECKSUM_MISMATCH nunca se restauram (D4)", () => {
    expect(SCAN_STATUSES.filter((s) => !isRestorable(s))).toEqual(["BLOCKED", "CHECKSUM_MISMATCH"]);
  });
  it("cada estado tem rótulo; a mensagem de recusa nunca leva a assinatura", () => {
    for (const s of SCAN_STATUSES) expect(SCAN_STATUS_LABELS[s].length).toBeGreaterThan(0);
    for (const g of ["pending", "blocked", "not_released"] as const) expect(scanDenialMessage(g)).not.toMatch(/eicar|heuristics|FOUND/i);
    expect(scanDenialMessage("pending")).toContain("em verificação");
    expect(scanDenialMessage("blocked")).toContain("bloqueado");
    expect(scanDenialMessage("not_released")).toContain("até um OWNER o libertar");
  });

  // ADR-024: os três casos da decisão de 20/11.
  describe("não analisado conforme quem enviou (ADR-024)", () => {
    const at = new Date("2026-11-20T12:00:00Z");
    const team = { uploadedByClient: false, scanReleasedAt: null, clientShareConfirmedAt: null };
    const client = { uploadedByClient: true, scanReleasedAt: null, clientShareConfirmedAt: null };
    const released = { uploadedByClient: true, scanReleasedAt: at, clientShareConfirmedAt: null };
    it("1. de um cliente: bloqueado por omissão", () => {
      for (const audience of ["team", "client"] as const) expect(scanGate({ scanStatus: "NOT_SCANNED", ...client }, audience)).toBe("not_released");
      expect(isReleasable({ scanStatus: "NOT_SCANNED", ...client })).toBe(true);
      expect(scanStatusLabel("NOT_SCANNED", "arquivo com conteúdo acima do limite do antivírus (2000 MiB): não analisado (x)", client))
        .toBe("Não analisado: bloqueado até um OWNER o libertar");
      expect(notScannedNotice(null, client)).toMatch(/^Não analisado pelo antivírus.*download está bloqueado até um OWNER o libertar\.$/);
    });
    it("2. da equipa: descarrega-se, com o aviso «Não analisado»", () => {
      expect(scanGate({ scanStatus: "NOT_SCANNED", ...team }, "team")).toBe("allowed");
      expect(isReleasable({ scanStatus: "NOT_SCANNED", ...team })).toBe(false);
      expect(scanStatusLabel("NOT_SCANNED", NOT_SCANNED_FILE_RESULT, team)).toBe("Não analisado: maior que 2 GB");
      expect(notScannedNotice(NOT_SCANNED_FILE_RESULT, team)).toMatch(/^Não analisado pelo antivírus.*enviado pela equipa\. O cliente só o descarrega depois de alguém da equipa confirmar a partilha\.$/);
    });
    it("3. libertado por um OWNER: descarrega-se, e continua «Não analisado»", () => {
      for (const audience of ["team", "client"] as const) expect(scanGate({ scanStatus: "NOT_SCANNED", ...released }, audience)).toBe("allowed");
      expect(isReleasable({ scanStatus: "NOT_SCANNED", ...released })).toBe(false);
      expect(scanStatusLabel("NOT_SCANNED", null, released)).toBe("Não analisado: libertado por um OWNER");
      expect(notScannedNotice(null, released)).toContain("um OWNER libertou o download");
    });
    it("os outros estados não dependem de quem enviou; só um NOT_SCANNED de cliente se liberta", () => {
      for (const origin of [team, client, released]) {
        for (const audience of ["team", "client"] as const) {
          expect(scanGate({ scanStatus: "CLEAN", ...origin }, audience)).toBe("allowed");
          expect(scanGate({ scanStatus: "PENDING", ...origin }, audience)).toBe("pending");
          expect(scanGate({ scanStatus: "ERROR", ...origin }, audience)).toBe("pending");
          expect(scanGate({ scanStatus: "BLOCKED", ...origin }, audience)).toBe("blocked");
          expect(scanGate({ scanStatus: "CHECKSUM_MISMATCH", ...origin }, audience)).toBe("blocked");
        }
        for (const s of SCAN_STATUSES) {
          if (s === "NOT_SCANNED") continue;
          expect(isReleasable({ scanStatus: s, ...origin })).toBe(false);
          expect(isShareConfirmable({ scanStatus: s, ...origin })).toBe(false);
        }
        expect(scanStatusLabel("CLEAN", null, origin)).toBe("Verificado");
        expect(scanStatusLabel("NOT_SCANNED", null, origin)).not.toMatch(/verificado|limpo|sem ameaças/i);
      }
    });
  });
  it("não analisado diz sempre «Não analisado», com o motivo, e nunca «Verificado» (ficheiro > 2 GB, arquivo, desconhecido)", () => {
    const archive = decideScan({ sizeBytes: 3n, declaredSha256: sha("abc"), computedSha256: sha("abc"), bytesRead: 3n,
      verdict: { kind: "too_large", signature: "Heuristics.Limits.Exceeded.MaxScanSize" } });
    const archiveResult = archive.status === "RETRY" ? null : archive.result;
    expect(notScannedReason(NOT_SCANNED_FILE_RESULT)).toBe("file_too_large");
    expect(notScannedReason(archiveResult)).toBe("archive_too_large");
    expect(notScannedReason(null)).toBe("unknown");
    expect(scanStatusLabel("NOT_SCANNED", NOT_SCANNED_FILE_RESULT)).toBe("Não analisado: maior que 2 GB");
    expect(scanStatusLabel("NOT_SCANNED", archiveResult)).toBe("Não analisado: arquivo acima do limite do antivírus");
    expect(scanStatusLabel("NOT_SCANNED", "outro motivo")).toBe("Não analisado");
    for (const result of [NOT_SCANNED_FILE_RESULT, archiveResult, null, "outro motivo"]) {
      expect(scanStatusLabel("NOT_SCANNED", result)).toMatch(/^Não analisado/);
      expect(scanStatusLabel("NOT_SCANNED", result)).not.toMatch(/verificado|limpo|sem ameaças/i);
      expect(notScannedNotice(result)).toMatch(/^Não analisado pelo antivírus/);
    }
    expect(notScannedNotice(archiveResult)).toContain("arquivo");
    expect(notScannedNotice(NOT_SCANNED_FILE_RESULT)).toContain("maior que 2 GB");
    expect(scanStatusLabel("CLEAN", null)).toBe("Verificado");
  });
  // ADR-025 (20/11): um NOT_SCANNED da equipa só chega ao cliente com a partilha confirmada.
  describe("partilha com o cliente de um não analisado da equipa (ADR-025)", () => {
    const at = new Date("2026-11-20T12:00:00Z");
    const team = { scanStatus: "NOT_SCANNED" as const, uploadedByClient: false, scanReleasedAt: null, clientShareConfirmedAt: null };
    it("por confirmar: a equipa descarrega, o cliente não (not_confirmed); confirma-se", () => {
      expect(scanGate(team, "team")).toBe("allowed");
      expect(scanGate(team, "client")).toBe("not_confirmed");
      expect(isShareConfirmable(team)).toBe(true);
      expect(scanDenialMessage("not_confirmed")).toBe("Este ficheiro ainda não está disponível: a equipa tem de confirmar a partilha.");
    });
    it("confirmado: o cliente descarrega; não se confirma outra vez; o aviso di-lo", () => {
      const confirmed = { ...team, clientShareConfirmedAt: at };
      expect(scanGate(confirmed, "client")).toBe("allowed");
      expect(isShareConfirmable(confirmed)).toBe(false);
      expect(notScannedNotice(null, confirmed)).toContain("A partilha com o cliente foi confirmada.");
      expect(scanStatusLabel("NOT_SCANNED", null, confirmed)).toBe("Não analisado");
    });
    it("um não analisado de um cliente não se confirma (liberta-o um OWNER, ADR-024)", () => {
      const fromClient = { ...team, uploadedByClient: true };
      expect(isShareConfirmable(fromClient)).toBe(false);
      expect(scanGate({ ...fromClient, clientShareConfirmedAt: at }, "client")).toBe("not_released");
    });
    it("o texto da confirmação e o aviso do portal do cliente: «não analisado», sem assinaturas", () => {
      expect(SHARE_CONFIRMATION_TEXT).toBe("Confirmo que este ficheiro não foi analisado pelo antivírus e que o quero disponibilizar ao cliente.");
      expect(clientNotScannedNotice()).toMatch(/^Não analisado pelo antivírus/);
      expect(clientNotScannedNotice()).not.toMatch(/eicar|heuristics|FOUND|clamav|verificado|limpo/i);
    });
  });

  it("o máximo dos clientes é o limite do antivírus: 2 GB (D2)", () => {
    expect(CLIENT_MAX_FILE_BYTES).toBe(2_000_000_000n);
  });
});

// ── Caso de uso com portas falsas ────────────────────────────────────────────────────────────

function job(over: Partial<ScanJob> = {}): ScanJob {
  return { fileId: "f1", organizationId: "o1", storageKey: "org/o1/files/f1", sizeBytes: 0n, checksumSha256: sha(""), attempts: 1, ...over };
}

class FakeStore implements ScanStore {
  queue: ScanJob[] = [];
  recorded: { status: ScanResultStatus; result: string | null; verified: boolean }[] = [];
  failed: string[] = [];
  failAnswer: "retry" | "error" | "gone" = "retry";
  recordAnswer = true;
  async claim() { return this.queue.shift() ?? null; }
  async record(_j: ScanJob, status: ScanResultStatus, result: string | null, verified: boolean) {
    this.recorded.push({ status, result, verified });
    return this.recordAnswer;
  }
  async fail(_j: ScanJob, reason: string) {
    this.failed.push(reason);
    return this.failAnswer;
  }
}

function deps(store: FakeStore, chunks: Uint8Array[] | (() => AsyncIterable<Uint8Array>), reply: string | ((c: AsyncIterable<Uint8Array>) => Promise<string>)) {
  const seen: number[] = [];
  const d: ScanDeps = {
    archive: PRODUCTION_INSPECTION_LIMITS,
    store,
    reader: {
      openStream: async () => (typeof chunks === "function" ? chunks() : (async function* () { for (const c of chunks) yield c; })()),
    },
    scanner: {
      scan: typeof reply === "function" ? reply : async (c) => {
        for await (const part of c) seen.push(part.byteLength);
        return reply;
      },
    },
    clock: { now: () => 0 },
  };
  return { d, seen };
}

describe("scanNextFile", () => {
  it("fila vazia → idle, sem ler nada", async () => {
    const store = new FakeStore();
    const { d } = deps(store, () => { throw new Error("não devia ler"); }, "stream: OK");
    expect(await scanNextFile(d)).toEqual({ kind: "idle" });
  });

  it("vários blocos: o SHA-256 em fluxo é igual ao do node:crypto sobre o ficheiro inteiro", async () => {
    const parts = [Buffer.alloc(70_000, 1), Buffer.alloc(1, 2), Buffer.alloc(300_000, 3)];
    const whole = Buffer.concat(parts);
    const store = new FakeStore();
    store.queue.push(job({ sizeBytes: BigInt(whole.length), checksumSha256: sha(whole) }));
    const { d, seen } = deps(store, parts, "stream: OK");
    const step = await scanNextFile(d);
    expect(step).toMatchObject({ kind: "done", status: "CLEAN" });
    expect(seen.reduce((a, b) => a + b, 0)).toBe(whole.length);
    expect(store.recorded).toEqual([{ status: "CLEAN", result: null, verified: true }]);
  });

  it("ficheiro vazio: SHA-256 da string vazia, CLEAN", async () => {
    const store = new FakeStore();
    store.queue.push(job());
    const { d } = deps(store, [], "stream: OK");
    expect(await scanNextFile(d)).toMatchObject({ kind: "done", status: "CLEAN" });
  });

  it("SHA-256 declarado errado → CHECKSUM_MISMATCH", async () => {
    const store = new FakeStore();
    store.queue.push(job({ sizeBytes: 3n, checksumSha256: sha("abd") }));
    const { d } = deps(store, [Buffer.from("abc")], "stream: OK");
    expect(await scanNextFile(d)).toMatchObject({ kind: "done", status: "CHECKSUM_MISMATCH" });
    expect(store.recorded[0]).toEqual({ status: "CHECKSUM_MISMATCH", result: "SHA-256 diferente do declarado", verified: false });
  });

  it("vírus → BLOCKED com o nome da assinatura", async () => {
    const store = new FakeStore();
    store.queue.push(job({ sizeBytes: 3n, checksumSha256: sha("abc") }));
    const { d } = deps(store, [Buffer.from("abc")], "stream: Eicar-Test-Signature FOUND");
    expect(await scanNextFile(d)).toMatchObject({ kind: "done", status: "BLOCKED" });
    expect(store.recorded[0]).toEqual({ status: "BLOCKED", result: "Eicar-Test-Signature", verified: false });
  });

  it("acima de 2 GB: o clamd não é chamado; só o SHA-256 (NOT_SCANNED)", async () => {
    const store = new FakeStore();
    const size = SCAN_MAX_BYTES + 1n;
    // Um ficheiro «grande» falso: o tamanho declarado e os bytes lidos são iguais (contados por blocos).
    const block = Buffer.alloc(1 << 20, 7);
    const blocks = Number(size / BigInt(block.length));
    const tail = Number(size % BigInt(block.length));
    const h = createHash("sha256");
    for (let i = 0; i < blocks; i++) h.update(block);
    h.update(block.subarray(0, tail));
    store.queue.push(job({ sizeBytes: size, checksumSha256: h.digest("hex") }));
    const { d } = deps(store, () => (async function* () { for (let i = 0; i < blocks; i++) yield block; yield block.subarray(0, tail); })(),
      async () => { throw new Error("o clamd não devia ser chamado"); });
    expect(await scanNextFile(d)).toMatchObject({ kind: "done", status: "NOT_SCANNED" });
    expect(store.recorded[0]?.verified).toBe(true);
  }, 60_000);

  it("R2 indisponível → volta à fila com o motivo, sem decidir", async () => {
    const store = new FakeStore();
    store.queue.push(job({ sizeBytes: 3n }));
    const { d } = deps(store, () => { throw Object.assign(new Error("https://x.r2.cloudflarestorage.com/?X-Amz-Signature=abc"), { code: "unavailable" }); }, "stream: OK");
    const step = await scanNextFile(d);
    expect(step).toMatchObject({ kind: "retry", reason: "R2 ou antivírus indisponível (unavailable)" });
    expect(store.recorded).toEqual([]);
    // A mensagem do erro (que podia ter um URL) nunca vai para a base.
    expect(store.failed.join(" ")).not.toMatch(/http|amz/i);
  });

  it("clamd a meio (limite do stream) → repetir; à 3.ª tentativa a base devolve error", async () => {
    const store = new FakeStore();
    store.failAnswer = "error";
    store.queue.push(job({ sizeBytes: 3n, checksumSha256: sha("abc"), attempts: 3 }));
    const { d } = deps(store, [Buffer.from("abc")], "INSTREAM size limit exceeded. ERROR");
    expect(await scanNextFile(d)).toMatchObject({ kind: "error", reason: "limite do stream do clamd excedido" });
  });

  it("a base já não tinha o ficheiro por verificar → gone", async () => {
    const store = new FakeStore();
    store.recordAnswer = false;
    store.queue.push(job({ sizeBytes: 3n, checksumSha256: sha("abc") }));
    const { d } = deps(store, [Buffer.from("abc")], "stream: OK");
    expect(await scanNextFile(d)).toMatchObject({ kind: "gone" });
  });
});

describe("máximo por ficheiro (D2)", () => {
  it("cliente: nunca acima do limite do antivírus; equipa: o da política", () => {
    expect(maxUploadBytes(5_000_000_000n, "client")).toBe(CLIENT_MAX_FILE_BYTES);
    expect(maxUploadBytes(5_000_000_000n, "team")).toBe(5_000_000_000n);
    expect(maxUploadBytes(1_000_000_000n, "client")).toBe(1_000_000_000n);
    expect(CLIENT_MAX_FILE_BYTES).toBe(2_000_000_000n);
  });
});
