import "server-only";
import type { ScanJob, ScanResultStatus, ScanStore } from "@/application/storage/ports";
import type { PrismaClient } from "@/generated/prisma/client";

// A fila da verificação (fase 8, ADR-022) com o papel versaostudio_scanner. Esse papel não tem
// privilégios em nenhuma tabela: só executa scanner_claim, scanner_record e scanner_fail
// (migração 20261121090000), que fazem as transições e o registo (FileAccessLog e AuditLog).

interface ClaimRow {
  file_id: string;
  organization_id: string;
  storage_key: string;
  size_bytes: bigint;
  checksum_sha256: string | null;
  attempts: number;
}

export class PrismaScanStore implements ScanStore {
  constructor(private readonly prisma: () => PrismaClient) {}

  async claim(): Promise<ScanJob | null> {
    const rows = await this.prisma().$queryRaw<ClaimRow[]>`SELECT * FROM scanner_claim()`;
    const r = rows[0];
    if (!r) return null;
    return {
      fileId: r.file_id, organizationId: r.organization_id, storageKey: r.storage_key, sizeBytes: BigInt(r.size_bytes),
      checksumSha256: r.checksum_sha256, attempts: r.attempts,
    };
  }

  async record(job: ScanJob, status: ScanResultStatus, result: string | null, sha256Verified: boolean): Promise<boolean> {
    const rows = await this.prisma().$queryRaw<{ ok: boolean }[]>`
      SELECT scanner_record(${job.organizationId}, ${job.fileId}, ${status}::"FileScanStatus", ${result}, ${sha256Verified}) AS "ok"`;
    return rows[0]?.ok === true;
  }

  async fail(job: ScanJob, reason: string): Promise<"retry" | "error" | "gone"> {
    const rows = await this.prisma().$queryRaw<{ r: string }[]>`SELECT scanner_fail(${job.organizationId}, ${job.fileId}, ${reason}) AS "r"`;
    const r = rows[0]?.r;
    return r === "retry" || r === "error" ? r : "gone";
  }
}
