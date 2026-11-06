import { db } from "@/infra/db/prisma";
import { redis } from "@/infra/cache/redis";

// Usado pelo health check do Docker e pelo deploy (deploy/deploy.sh) para decidir o rollback.
// Não devolve detalhes internos: só se cada dependência responde.
export const dynamic = "force-dynamic";

async function check(probe: () => Promise<unknown>): Promise<boolean> {
  try {
    await Promise.race([
      probe(),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 2000)),
    ]);
    return true;
  } catch {
    return false;
  }
}

export async function GET() {
  const [database, cache] = await Promise.all([
    check(() => db().$queryRaw`SELECT 1`),
    check(() => redis().ping()),
  ]);
  const ok = database && cache;
  return Response.json(
    { status: ok ? "ok" : "degraded", database, cache, version: process.env.APP_VERSION ?? "dev" },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
