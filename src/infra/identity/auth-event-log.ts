import "server-only";
import type { AuthEventInput, AuthEventLog, RequestContext } from "@/application/identity/ports";
import type { PrismaClient } from "@/generated/prisma/client";

// AuthEvent: só de acrescentar (trigger + privilégios, ADR-012). Nunca recebe senhas, códigos,
// tokens ou hashes: a porta só aceita tipo, utilizador, e-mail, método e um motivo curto.
export class PrismaAuthEventLog implements AuthEventLog {
  constructor(private readonly prisma: () => PrismaClient) {}

  async record(event: AuthEventInput, request: Pick<RequestContext, "ip" | "userAgent"> | null): Promise<void> {
    await this.prisma().authEvent.create({
      data: {
        type: event.type,
        success: event.success,
        userId: event.userId ?? null,
        email: event.email ?? null,
        method: event.method ?? null,
        reason: event.reason?.slice(0, 120) ?? null,
        ip: request?.ip?.slice(0, 64) ?? null,
        userAgent: request?.userAgent?.slice(0, 512) ?? null,
      },
    });
  }
}
