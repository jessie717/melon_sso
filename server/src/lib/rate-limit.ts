import { config } from "@/config";

type Bucket = {
  count: number;
  resetAt: number;
};

const store = new Map<string, Bucket>();

export type RateLimitResult = {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
};

export function checkRateLimit(key: string, limit: number, windowSeconds: number): RateLimitResult {
  const now = Date.now();
  const existing = store.get(key);

  if (!existing || existing.resetAt <= now) {
    store.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
    return { allowed: true, remaining: limit - 1, retryAfterSeconds: 0 };
  }

  if (existing.count >= limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    remaining: limit - existing.count,
    retryAfterSeconds: 0,
  };
}

export function checkLoginRateLimits(account: string, ip: string): RateLimitResult {
  const windowSeconds = config.rateLimit.windowSeconds;
  const accountKey = `login:account:${account.toLowerCase()}`;
  const ipKey = `login:ip:${ip}`;

  const accountResult = checkRateLimit(accountKey, config.rateLimit.perAccount, windowSeconds);
  if (!accountResult.allowed) return accountResult;

  return checkRateLimit(ipKey, config.rateLimit.perIp, windowSeconds);
}

export function clearLoginRateLimits(account: string, ip: string): void {
  store.delete(`login:account:${account.toLowerCase()}`);
  store.delete(`login:ip:${ip}`);
}
