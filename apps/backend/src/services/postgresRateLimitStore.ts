import { createHash } from 'node:crypto';
import type { ClientRateLimitInfo, IncrementResponse, Options, Store } from 'express-rate-limit';
import { pool } from '../db';

/** Shared fixed-window counters; only a one-way hash of the client key is persisted. */
export class PostgresRateLimitStore implements Store {
  prefix: string;
  private windowMs = 60_000;
  private increments = 0;

  constructor(namespace: string) {
    this.prefix = namespace;
  }

  init(options: Options) { this.windowMs = options.windowMs; }

  private hash(key: string) {
    return createHash('sha256').update(`${this.prefix}:${key}`).digest('hex');
  }

  async increment(key: string): Promise<IncrementResponse> {
    this.increments += 1;
    if (this.increments % 100 === 0) {
      await pool.query(`DELETE FROM api_rate_limits WHERE ctid IN (
        SELECT ctid FROM api_rate_limits WHERE reset_at <= now() LIMIT 1000
      )`);
    }
    const { rows } = await pool.query(
      `INSERT INTO api_rate_limits (namespace, client_hash, hits, reset_at)
       VALUES ($1, $2, 1, now() + ($3::text || ' milliseconds')::interval)
       ON CONFLICT (namespace, client_hash) DO UPDATE SET
         hits = CASE WHEN api_rate_limits.reset_at <= now() THEN 1 ELSE api_rate_limits.hits + 1 END,
         reset_at = CASE WHEN api_rate_limits.reset_at <= now()
           THEN now() + ($3::text || ' milliseconds')::interval ELSE api_rate_limits.reset_at END
       RETURNING hits, reset_at`,
      [this.prefix, this.hash(key), this.windowMs]
    );
    return { totalHits: Number(rows[0].hits), resetTime: new Date(rows[0].reset_at) };
  }

  async get(key: string): Promise<ClientRateLimitInfo | undefined> {
    const { rows } = await pool.query(
      'SELECT hits, reset_at FROM api_rate_limits WHERE namespace = $1 AND client_hash = $2 AND reset_at > now()',
      [this.prefix, this.hash(key)]
    );
    return rows[0] ? { totalHits: Number(rows[0].hits), resetTime: new Date(rows[0].reset_at) } : undefined;
  }

  async decrement(key: string) {
    await pool.query(
      'UPDATE api_rate_limits SET hits = GREATEST(hits - 1, 0) WHERE namespace = $1 AND client_hash = $2',
      [this.prefix, this.hash(key)]
    );
  }

  async resetKey(key: string) {
    await pool.query('DELETE FROM api_rate_limits WHERE namespace = $1 AND client_hash = $2', [this.prefix, this.hash(key)]);
  }
}
