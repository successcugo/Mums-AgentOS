import type { Request, Response, NextFunction } from 'express';

interface Bucket {
  count: number;
  resetAt: number;
}

const MAX_BUCKETS = 5000;
const globalRate = globalThis as typeof globalThis & {
  __agentOsRateBuckets?: Map<string, Bucket>;
};
const buckets = (globalRate.__agentOsRateBuckets ??= new Map());

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
}) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const clientIp = (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
    const key = `${options.keyPrefix}:${clientIp}`;

    if (buckets.size >= MAX_BUCKETS) {
      for (const [bKey, bVal] of buckets.entries()) {
        if (bVal.resetAt <= now) buckets.delete(bKey);
      }
      if (buckets.size >= MAX_BUCKETS) {
        const oldest = buckets.keys().next().value;
        if (oldest) buckets.delete(oldest);
      }
    }

    const current = buckets.get(key);
    if (!current || current.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }

    if (current.count >= options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'rate_limit_exceeded',
        message: 'Too many requests. Please wait before retrying.',
        retryAfterSec,
      });
      return;
    }

    current.count += 1;
    next();
  };
}
