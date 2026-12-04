-- ============================================================================
-- GravityList — Production PostgreSQL 15+ Schema (Zero-PII by Design)
-- ============================================================================
-- Architectural Guarantees:
--   1. ZERO PII COLUMNS: No email, full name, display name, avatar URL, phone,
--      IP address, or raw OAuth subject ID exists anywhere in this schema.
--   2. Salted Pseudonymous Identity: Every user-scoped record is keyed strictly
--      by `anon_user_id` matching CHECK (anon_user_id ~ '^anon_[0-9a-f]{16}$').
--   3. Twitter/X-Style Pre-Computed Feed Cache: Durable JSONB fallback behind
--      Redis (<10ms hot path), populated asynchronously by background workers.
--   4. Explicit `expires_at TIMESTAMPTZ NOT NULL`: Computed in application/worker
--      write-through logic rather than a generated column because
--      `TIMESTAMPTZ + INTERVAL` is STABLE (not IMMUTABLE) in PostgreSQL.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Pre-Computed User Feed Buckets (Morning / Afternoon / Night)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS precomputed_feeds (
  anon_user_id     TEXT          NOT NULL CHECK (anon_user_id ~ '^anon_[0-9a-f]{16}$'),
  bucket_key       TEXT          NOT NULL CHECK (
                     bucket_key IN ('feed_morning', 'feed_afternoon', 'feed_night')
                   ),
  payload          JSONB         NOT NULL,
  computed_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  ttl_seconds      INTEGER       NOT NULL CHECK (ttl_seconds > 0),
  expires_at       TIMESTAMPTZ   NOT NULL,
  worker_node      TEXT          NOT NULL,
  payload_size_kb  NUMERIC(8, 2) NOT NULL DEFAULT 0 CHECK (payload_size_kb >= 0),

  CONSTRAINT precomputed_feeds_pk PRIMARY KEY (anon_user_id, bucket_key),
  CONSTRAINT precomputed_feeds_expiry_chk CHECK (expires_at >= computed_at)
);

-- Supports scheduled TTL sweeping and stale-bucket background refresh workers
CREATE INDEX IF NOT EXISTS idx_precomputed_feeds_expires_at
  ON precomputed_feeds (expires_at);

CREATE INDEX IF NOT EXISTS idx_precomputed_feeds_worker_computed
  ON precomputed_feeds (worker_node, computed_at DESC);

-- ----------------------------------------------------------------------------
-- 2. Shared Global Unified Chart Cache (Cross-User Read-Optimized Snapshot)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS shared_global_chart_cache (
  cache_key        TEXT          PRIMARY KEY,
  payload          JSONB         NOT NULL,
  computed_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  ttl_seconds      INTEGER       NOT NULL CHECK (ttl_seconds > 0),
  expires_at       TIMESTAMPTZ   NOT NULL,
  worker_node      TEXT          NOT NULL,
  payload_size_kb  NUMERIC(8, 2) NOT NULL DEFAULT 0 CHECK (payload_size_kb >= 0),

  CONSTRAINT shared_global_chart_cache_expiry_chk CHECK (expires_at >= computed_at)
);

CREATE INDEX IF NOT EXISTS idx_shared_global_chart_cache_expires_at
  ON shared_global_chart_cache (expires_at);

-- ----------------------------------------------------------------------------
-- 3. Granular Consent Scope & Privacy Action Audit Log (Zero-PII)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS consent_scope_audit (
  audit_id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  anon_user_id           TEXT        NOT NULL CHECK (anon_user_id ~ '^anon_[0-9a-f]{16}$'),
  platform               TEXT        NOT NULL CHECK (
                           platform IN ('apple_music', 'youtube_music', 'all')
                         ),
  library_access         BOOLEAN     NOT NULL,
  listening_activity     BOOLEAN     NOT NULL,
  telemetry_analytics    BOOLEAN     NOT NULL,
  habit_learning_paused  BOOLEAN     NOT NULL DEFAULT FALSE,
  event_action           TEXT        NOT NULL CHECK (
                           event_action IN (
                             'grant',
                             'update',
                             'revoke',
                             'pause_habits',
                             'purge_cache'
                           )
                         ),
  recorded_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Optimized for per-user compliance timeline queries
CREATE INDEX IF NOT EXISTS idx_consent_scope_audit_user_time
  ON consent_scope_audit (anon_user_id, recorded_at DESC);
