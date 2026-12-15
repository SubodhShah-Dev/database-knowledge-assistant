CREATE TABLE IF NOT EXISTS api_rate_limits (
  namespace text NOT NULL,
  client_hash char(64) NOT NULL,
  hits integer NOT NULL CHECK (hits >= 0),
  reset_at timestamptz NOT NULL,
  PRIMARY KEY (namespace, client_hash)
);

CREATE INDEX IF NOT EXISTS api_rate_limits_reset_at_idx ON api_rate_limits (reset_at);

CREATE TABLE IF NOT EXISTS auth_sessions (
  session_id_hash char(64) PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS auth_sessions_user_expires_idx ON auth_sessions (user_id, expires_at);

CREATE TABLE IF NOT EXISTS security_audit_events (
  id bigserial PRIMARY KEY,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  event_type text NOT NULL CHECK (length(event_type) <= 80),
  resource_type text CHECK (resource_type IS NULL OR length(resource_type) <= 80),
  resource_id text CHECK (resource_id IS NULL OR length(resource_id) <= 128),
  outcome text NOT NULL CHECK (outcome IN ('success', 'denied', 'failure')),
  request_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS security_audit_events_actor_created_idx
  ON security_audit_events (actor_user_id, created_at DESC);
