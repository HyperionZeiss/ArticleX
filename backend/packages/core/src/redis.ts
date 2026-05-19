import Redis from "ioredis";
import type { Logger } from "winston";

export function createRedisClient(redisUrl: string, logger?: Logger) {
  const redis = new Redis(redisUrl, {
    maxRetriesPerRequest: 2,
    lazyConnect: true,
  });

  redis.on("error", (error) => {
    logger?.warn(`Redis error: ${String(error)}`);
  });

  redis.on("connect", () => {
    logger?.info("Redis connected");
  });

  return redis;
}

export async function getOrSetCache<T>(
  redis: Redis,
  key: string,
  ttlSeconds: number,
  loadValue: () => Promise<T>,
): Promise<T> {
  const cached = await redis.get(key);

  if (cached) {
    return JSON.parse(cached) as T;
  }

  const value = await loadValue();
  await redis.set(key, JSON.stringify(value), "EX", ttlSeconds);
  return value;
}
