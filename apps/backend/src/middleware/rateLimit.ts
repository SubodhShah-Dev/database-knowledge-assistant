import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { PostgresRateLimitStore } from '../services/postgresRateLimitStore';

export function limiter(namespace: string, limit: number, windowMs: number, authenticated = false) {
  return rateLimit({
    windowMs,
    limit,
    store: new PostgresRateLimitStore(namespace),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: req => authenticated && req.user ? `user:${req.user.id}` : `ip:${ipKeyGenerator(req.ip ?? 'unknown')}`,
    message: { error: 'Too many requests. Please try again later.' }
  });
}
