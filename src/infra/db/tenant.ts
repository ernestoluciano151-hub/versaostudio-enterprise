import "server-only";
import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import { db } from "@/infra/db/prisma";

// Contexto da organização (ADR-013). Toda a leitura ou escrita de dados de negócio passa por
// aqui: abre uma transacção, pede à base que valide a organização (e o utilizador, se houver) e
// fixa o contexto só para essa transacção. A Row-Level Security usa esse contexto; sem ele, as
// tabelas de negócio aparecem vazias e recusam escritas — falha fechada.
//
// O filtro por organizationId continua obrigatório em cada consulta (CLAUDE.md, regra 8): a RLS
// é a segunda barreira, para o dia em que um filtro for esquecido.

export type TenantClient = Omit<PrismaClient, "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends">;

export interface TenantContext {
  readonly organizationId: string;
  /** Utilizador autenticado. `null` só para tarefas de sistema (webhooks, jobs), por decisão explícita. */
  readonly userId: string | null;
}

const contextSchema = z.object({
  organizationId: z.string().min(1).max(64),
  userId: z.string().min(1).max(64).nullable(),
});

export async function withTenant<T>(context: TenantContext, work: (tx: TenantClient) => Promise<T>): Promise<T> {
  const { organizationId, userId } = contextSchema.parse(context);
  return db().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT app_set_tenant(${organizationId}, ${userId})::text`;
    return work(tx);
  });
}
