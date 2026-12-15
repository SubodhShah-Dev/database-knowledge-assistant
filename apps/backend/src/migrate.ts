import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import dotenv from 'dotenv';
import { Pool } from 'pg';

dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config();

async function migrate() {
  const connectionString = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
  if (!connectionString) throw new Error('MIGRATION_DATABASE_URL or DATABASE_URL is required.');
  const pool = new Pool({ connectionString, max: 1 });
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [72410081]);
    const bootstrap = await client.query("SELECT to_regclass('public.users') AS users");
    if (!bootstrap.rows[0].users) throw new Error('Base schema is missing. Run the documented bootstrap once before migrations.');
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version text PRIMARY KEY, checksum char(64) NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const baseline = await client.query("SELECT 1 FROM schema_migrations WHERE version = '0000_baseline'");
    if (!baseline.rowCount) {
      const checksum = createHash('sha256').update('existing-install-baseline').digest('hex');
      await client.query("INSERT INTO schema_migrations(version, checksum) VALUES ('0000_baseline', $1) ON CONFLICT DO NOTHING", [checksum]);
    }
    const directory = path.resolve(__dirname, '../migrations');
    const files = (await readdir(directory)).filter(file => /^\d{4}_[a-z0-9_]+\.sql$/.test(file)).sort();
    for (const file of files) {
      const sql = await readFile(path.join(directory, file), 'utf8');
      const version = file.slice(0, 4);
      const checksum = createHash('sha256').update(sql).digest('hex');
      const applied = await client.query('SELECT checksum FROM schema_migrations WHERE version = $1', [version]);
      if (applied.rowCount) {
        if (applied.rows[0].checksum.trim() !== checksum) throw new Error(`Applied migration ${file} has changed; create a new forward migration instead.`);
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations(version, checksum) VALUES ($1, $2)', [version, checksum]);
        await client.query('COMMIT');
        console.log(`Applied ${file}`);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [72410081]).catch(() => undefined);
    client.release();
    await pool.end();
  }
}

migrate().catch(error => { console.error(error); process.exitCode = 1; });
