import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { serverEnv } from "@/infra/config/env";

/**
 * Tempo máximo para abrir uma transacção: ir buscar uma ligação ao pool (10, o valor por omissão do `pg`) e
 * fazer BEGIN. O Prisma dá 2 s por omissão e, passado esse tempo, o pedido falha com P2028 («Unable to start a
 * transaction in the given time») mesmo com a base de pé: basta a máquina estar ocupada, ou uma ligação nova
 * demorar a abrir (o pool fecha as que ficam 10 s sem uso). Com 10 s, o pedido espera pela vez em vez de dar erro.
 * Não muda o tamanho do pool nem o tempo que uma transacção pode durar (5 s). Teste: tests/db/tenant-wait.test.ts.
 */
export const TRANSACTION_MAX_WAIT_MS = 10_000;

// A sessão da base fica em UTC: o adaptador pg envia as datas em UTC sem indicar o fuso e, com o
// fuso do contentor, as colunas timestamptz ficariam desviadas. O fuso de Luanda aplica-se na UI.
function createClient(connectionString: string): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString, options: "-c TimeZone=UTC" }),
    transactionOptions: { maxWait: TRANSACTION_MAX_WAIT_MS },
  });
}

// Um só cliente por processo, também durante o hot reload do `next dev`.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export function db(): PrismaClient {
  globalForPrisma.prisma ??= createClient(serverEnv().DATABASE_URL);
  return globalForPrisma.prisma;
}

/**
 * Para as tarefas fora da aplicação que só têm a ligação à base (scripts/ops/storage-reconcile.ts):
 * fixa o cliente antes do primeiro db(), sem validar o resto da configuração da aplicação.
 */
export function setDatabaseUrl(connectionString: string): PrismaClient {
  globalForPrisma.prisma ??= createClient(connectionString);
  return globalForPrisma.prisma;
}
