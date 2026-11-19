import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { serverEnv } from "@/infra/config/env";

// A sessão da base fica em UTC: o adaptador pg envia as datas em UTC sem indicar o fuso e, com o
// fuso do contentor, as colunas timestamptz ficariam desviadas. O fuso de Luanda aplica-se na UI.
function createClient(): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: serverEnv().DATABASE_URL, options: "-c TimeZone=UTC" }),
  });
}

// Um só cliente por processo, também durante o hot reload do `next dev`.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export function db(): PrismaClient {
  globalForPrisma.prisma ??= createClient();
  return globalForPrisma.prisma;
}

/**
 * Para as tarefas fora da aplicação que só têm a ligação à base (scripts/ops/storage-reconcile.ts):
 * fixa o cliente antes do primeiro db(), sem validar o resto da configuração da aplicação.
 */
export function setDatabaseUrl(connectionString: string): PrismaClient {
  globalForPrisma.prisma ??= new PrismaClient({ adapter: new PrismaPg({ connectionString, options: "-c TimeZone=UTC" }) });
  return globalForPrisma.prisma;
}
