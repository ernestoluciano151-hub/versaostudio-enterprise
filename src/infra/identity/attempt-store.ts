import "server-only";
import type { Redis } from "ioredis";
import type { AttemptStore } from "@/application/identity/ports";

// Contadores de tentativas no Redis (ADR-014 §2.5). Janela fixa com INCR + EXPIRE atómicos
// (script Lua). Se o Redis falhar, o pedido falha: o login fica fechado, nunca aberto sem limites.
const PREFIX = "vs:auth:";

const HIT = `local c = redis.call('INCR', KEYS[1])
if c == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then redis.call('EXPIRE', KEYS[1], ARGV[1]); ttl = tonumber(ARGV[1]) end
return {c, ttl}`;

export class RedisAttemptStore implements AttemptStore {
  constructor(private readonly redis: Redis) {}

  async hit(key: string, max: number, windowSeconds: number) {
    const [count, ttl] = (await this.redis.eval(HIT, 1, PREFIX + key, String(windowSeconds))) as [number, number];
    return { allowed: count <= max, retryAfterSeconds: count <= max ? 0 : Math.max(1, ttl) };
  }

  async lockedFor(key: string): Promise<number> {
    const ttl = await this.redis.ttl(PREFIX + key);
    return ttl > 0 ? ttl : 0;
  }

  async addFailure(key: string, ttlSeconds: number): Promise<number> {
    const [count] = (await this.redis.eval(HIT, 1, PREFIX + key, String(ttlSeconds))) as [number, number];
    return count;
  }

  async lock(key: string, seconds: number): Promise<void> {
    await this.redis.set(PREFIX + key, "1", "EX", seconds);
  }

  async clear(key: string): Promise<void> {
    await this.redis.del(PREFIX + key);
  }
}
