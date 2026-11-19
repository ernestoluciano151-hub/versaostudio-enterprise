import "server-only";
import type { Redis } from "ioredis";
import type { RateLimiter } from "@/application/storage/ports";

// Limites de frequência dos endpoints de ficheiros (ADR-016 §2.2, ARQ §9). Janela fixa com INCR +
// EXPIRE atómicos (o mesmo script do attempt-store). Se o Redis falhar, a chamada lança e o pedido
// falha fechado (503), nunca aberto sem limites.
const PREFIX = "vs:rl:";

const HIT = `local c = redis.call('INCR', KEYS[1])
if c == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then redis.call('EXPIRE', KEYS[1], ARGV[1]); ttl = tonumber(ARGV[1]) end
return {c, ttl}`;

export class RedisRateLimiter implements RateLimiter {
  constructor(private readonly redis: Redis) {}

  async hit(key: string, max: number, windowSeconds: number) {
    const [count, ttl] = (await this.redis.eval(HIT, 1, PREFIX + key, String(windowSeconds))) as [number, number];
    return { allowed: count <= max, retryAfterSeconds: count <= max ? 0 : Math.max(1, ttl) };
  }
}
