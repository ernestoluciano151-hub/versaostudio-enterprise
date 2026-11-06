import "server-only";
import { Redis } from "ioredis";
import { serverEnv } from "@/infra/config/env";

const globalForRedis = globalThis as unknown as { redis?: Redis };

export function redis(): Redis {
  globalForRedis.redis ??= new Redis(serverEnv().REDIS_URL, {
    // Falhar depressa: um pedido não fica pendurado à espera de um Redis em baixo.
    maxRetriesPerRequest: 2,
    enableOfflineQueue: false,
    lazyConnect: false,
  });
  return globalForRedis.redis;
}
