import {
  DEFAULT_ANON_USER_ID,
  INITIAL_GLOBAL_CHART_CACHE,
  PRECOMPUTED_FEEDS,
} from '../data/mockCatalog';
import { sanitizeZeroPii } from '../architecture/zeroPii';
import type {
  CachedFeedResponse,
  FeedBucketKey,
  GlobalChartCachePayload,
  PreComputedFeedPayload,
} from '../types/gravity';
import type { FeedCacheStoreAdapter } from './interfaces';

const FEED_BUCKETS: readonly FeedBucketKey[] = ['feed_morning', 'feed_afternoon', 'feed_night'];

/**
 * Structural Redis client contract compatible with `ioredis` or `node-redis` adapters
 * without introducing hard runtime dependencies into the frontend SPA bundle.
 */
export interface RedisClientLike {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'EX', ttlSeconds: number): Promise<unknown>;
  del(...keys: string[]): Promise<number>;
}

/**
 * Structural PostgreSQL query result contract compatible with `pg.Pool`.
 */
export interface PostgresQueryResultLike<Row = Record<string, unknown>> {
  rows: Row[];
  rowCount?: number | null;
}

/**
 * Structural PostgreSQL pool contract compatible with `pg.Pool` or serverless drivers.
 */
export interface PostgresPoolLike {
  query<Row = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[]
  ): Promise<PostgresQueryResultLike<Row>>;
}

export interface RedisPostgresFeedAdapterOptions {
  redis: RedisClientLike;
  postgres: PostgresPoolLike;
  keyPrefix?: string;
  defaultTtlSeconds?: number;
  onRemoteError?: (error: unknown) => void;
  workerRefreshHook?: (
    anonUserId: string,
    bucket: FeedBucketKey,
    existing: PreComputedFeedPayload
  ) => Promise<PreComputedFeedPayload>;
}

interface PreComputedFeedRow {
  payload: PreComputedFeedPayload;
  remaining_ttl?: number | string | null;
}

interface GlobalChartRow {
  payload: GlobalChartCachePayload;
  remaining_ttl?: number | string | null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isValidCachedFeed(value: unknown, bucket: FeedBucketKey): value is PreComputedFeedPayload {
  return (
    isPlainRecord(value) &&
    value.bucketKey === bucket &&
    isPlainRecord(value.heroPlaylist) &&
    typeof value.heroPlaylist.title === 'string' &&
    Array.isArray(value.heroPlaylist.trackIds) &&
    Array.isArray(value.smartMixes)
  );
}

function isValidCachedGlobalChart(value: unknown): value is GlobalChartCachePayload {
  return (
    isPlainRecord(value) &&
    value.cacheKey === 'shared_global_chart_cache' &&
    Array.isArray(value.entries)
  );
}

/**
 * Production Write-Through Pre-Computed Feed Cache Adapter (Redis + PostgreSQL JSONB)
 *
 * Architecture:
 * - L1 Warm In-Memory Map: Serves synchronous `FeedCacheStoreAdapter` reads in <50ms.
 * - L2 Hot Edge Cache (Redis): `GET` / `SET EX` (<10ms network path).
 * - L3 Durable Store (PostgreSQL `precomputed_feeds` / `shared_global_chart_cache`):
 *   JSONB fallback & background worker upsert target with explicit `expires_at`.
 * - Every write runs through `sanitizeZeroPii()` before touching Redis or PostgreSQL.
 */
export class RedisPostgresFeedAdapter implements FeedCacheStoreAdapter {
  readonly adapterName = 'Redis / Postgres Pre-Computed Feed Cache' as const;

  private readonly redis: RedisClientLike;
  private readonly postgres: PostgresPoolLike;
  private readonly keyPrefix: string;
  private readonly defaultTtlSeconds: number;
  private readonly onRemoteError?: (error: unknown) => void;
  private readonly workerRefreshHook?: (
    anonUserId: string,
    bucket: FeedBucketKey,
    existing: PreComputedFeedPayload
  ) => Promise<PreComputedFeedPayload>;

  private readonly l1FeedStore: Map<string, PreComputedFeedPayload> = new Map();
  private l1GlobalChartCache: GlobalChartCachePayload;

  constructor(options: RedisPostgresFeedAdapterOptions) {
    this.redis = options.redis;
    this.postgres = options.postgres;
    this.keyPrefix = options.keyPrefix ?? 'gl';
    this.defaultTtlSeconds = options.defaultTtlSeconds ?? 3600;
    this.onRemoteError = options.onRemoteError;
    this.workerRefreshHook = options.workerRefreshHook;

    this.seedL1Defaults(DEFAULT_ANON_USER_ID);
    this.l1GlobalChartCache = sanitizeZeroPii(structuredClone(INITIAL_GLOBAL_CHART_CACHE)).clean;
  }

  feedRedisKey(anonUserId: string, bucket: FeedBucketKey): string {
    return `${this.keyPrefix}:feed:${anonUserId}:${bucket}`;
  }

  globalChartRedisKey(): string {
    return `${this.keyPrefix}:charts:shared_global_chart_cache`;
  }

  private seedL1Defaults(anonUserId: string): void {
    for (const bucket of FEED_BUCKETS) {
      const cloned = structuredClone(PRECOMPUTED_FEEDS[bucket]);
      cloned.anonUserId = anonUserId;
      const { clean } = sanitizeZeroPii(cloned);
      this.l1FeedStore.set(`${anonUserId}:${bucket}`, clean);
    }
  }

  private computePayloadSizeKb(json: string): number {
    return Number((json.length / 1024).toFixed(2));
  }

  private computeExpiresAt(computedAt: string, ttlSeconds: number): string {
    const baseMs = Date.parse(computedAt);
    const startMs = Number.isNaN(baseMs) ? Date.now() : baseMs;
    return new Date(startMs + ttlSeconds * 1000).toISOString();
  }

  /**
   * Synchronous L1 read satisfying `FeedCacheStoreAdapter` for <50ms UI rendering.
   * Pair with `readUserFeedBucketAsync()` during hydration or background refresh.
   */
  readUserFeedBucket(
    anonUserId: string,
    bucket: FeedBucketKey
  ): CachedFeedResponse<PreComputedFeedPayload> {
    const start = typeof performance !== 'undefined' ? performance.now() : 0;
    const memoryKey = `${anonUserId}:${bucket}`;
    let payload = this.l1FeedStore.get(memoryKey);
    if (!payload) {
      this.seedL1Defaults(anonUserId);
      payload = this.l1FeedStore.get(memoryKey)!;
    }
    const elapsed = typeof performance !== 'undefined' ? performance.now() - start : 0.6;

    return {
      payload,
      cacheHit: true,
      readLatencyMs: Number(Math.max(0.2, elapsed).toFixed(1)),
      cacheKey: this.feedRedisKey(anonUserId, bucket),
      source: 'precomputed_feed_cache',
    };
  }

  readSharedGlobalChartCache(): CachedFeedResponse<GlobalChartCachePayload> {
    const start = typeof performance !== 'undefined' ? performance.now() : 0;
    const elapsed = typeof performance !== 'undefined' ? performance.now() - start : 0.4;

    return {
      payload: this.l1GlobalChartCache,
      cacheHit: true,
      readLatencyMs: Number(Math.max(0.2, elapsed).toFixed(1)),
      cacheKey: this.globalChartRedisKey(),
      source: 'shared_global_chart_cache',
    };
  }

  private resolveRemainingTtl(remainingTtl: number | string | null | undefined, fallbackTtl: number): number {
    const parsed = remainingTtl !== undefined && remainingTtl !== null ? Number(remainingTtl) : NaN;
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.max(1, Math.floor(parsed));
    }
    return fallbackTtl > 0 ? fallbackTtl : this.defaultTtlSeconds;
  }

  /**
   * Async read-through: Redis hot path -> PostgreSQL JSONB fallback (with Redis backfill) -> L1.
   */
  async readUserFeedBucketAsync(
    anonUserId: string,
    bucket: FeedBucketKey
  ): Promise<CachedFeedResponse<PreComputedFeedPayload>> {
    const start = typeof performance !== 'undefined' ? performance.now() : 0;
    const redisKey = this.feedRedisKey(anonUserId, bucket);
    const memoryKey = `${anonUserId}:${bucket}`;

    // 1. Hot path: Redis GET (fault-tolerant — falls back to PostgreSQL L3 on outage or corrupt JSON)
    try {
      const cachedJson = await this.redis.get(redisKey);
      if (cachedJson) {
        const parsed = JSON.parse(cachedJson) as unknown;
        if (isValidCachedFeed(parsed, bucket)) {
          const { clean } = sanitizeZeroPii(parsed);
          this.l1FeedStore.set(memoryKey, clean);
          const elapsed = typeof performance !== 'undefined' ? performance.now() - start : 2.1;
          return {
            payload: clean,
            cacheHit: true,
            readLatencyMs: Number(Math.max(0.2, elapsed).toFixed(1)),
            cacheKey: redisKey,
            source: 'precomputed_feed_cache',
          };
        }
      }
    } catch (err) {
      this.onRemoteError?.(err);
    }

    // 2. Durable fallback: PostgreSQL precomputed_feeds JSONB
    const pgResult = await this.postgres.query<PreComputedFeedRow>(
      `SELECT payload,
              GREATEST(1, EXTRACT(EPOCH FROM (expires_at - NOW()))::int) AS remaining_ttl
         FROM precomputed_feeds
        WHERE anon_user_id = $1
          AND bucket_key = $2
          AND expires_at > NOW()
        LIMIT 1`,
      [anonUserId, bucket]
    );

    const row = pgResult.rows[0];
    if (row?.payload) {
      const { clean } = sanitizeZeroPii(row.payload);
      const ttl = this.resolveRemainingTtl(row.remaining_ttl, clean.ttlSeconds);
      try {
        await this.redis.set(redisKey, JSON.stringify(clean), 'EX', ttl);
      } catch (err) {
        this.onRemoteError?.(err);
      }
      this.l1FeedStore.set(memoryKey, clean);

      const elapsed = typeof performance !== 'undefined' ? performance.now() - start : 6.4;
      return {
        payload: clean,
        cacheHit: true,
        readLatencyMs: Number(Math.max(0.2, elapsed).toFixed(1)),
        cacheKey: redisKey,
        source: 'precomputed_feed_cache',
      };
    }

    // 3. Fallback to seeded L1 baseline on cold miss
    const fallback = this.readUserFeedBucket(anonUserId, bucket);
    return {
      ...fallback,
      cacheHit: false,
    };
  }

  async readSharedGlobalChartCacheAsync(): Promise<CachedFeedResponse<GlobalChartCachePayload>> {
    const start = typeof performance !== 'undefined' ? performance.now() : 0;
    const redisKey = this.globalChartRedisKey();

    try {
      const cachedJson = await this.redis.get(redisKey);
      if (cachedJson) {
        const parsed = JSON.parse(cachedJson) as unknown;
        if (isValidCachedGlobalChart(parsed)) {
          const { clean } = sanitizeZeroPii(parsed);
          this.l1GlobalChartCache = clean;
          const elapsed = typeof performance !== 'undefined' ? performance.now() - start : 1.8;
          return {
            payload: clean,
            cacheHit: true,
            readLatencyMs: Number(Math.max(0.2, elapsed).toFixed(1)),
            cacheKey: redisKey,
            source: 'shared_global_chart_cache',
          };
        }
      }
    } catch (err) {
      this.onRemoteError?.(err);
    }

    const pgResult = await this.postgres.query<GlobalChartRow>(
      `SELECT payload,
              GREATEST(1, EXTRACT(EPOCH FROM (expires_at - NOW()))::int) AS remaining_ttl
         FROM shared_global_chart_cache
        WHERE cache_key = $1
          AND expires_at > NOW()
        LIMIT 1`,
      ['shared_global_chart_cache']
    );

    const row = pgResult.rows[0];
    if (row?.payload) {
      const { clean } = sanitizeZeroPii(row.payload);
      const ttl = this.resolveRemainingTtl(row.remaining_ttl, clean.ttlSeconds);
      try {
        await this.redis.set(redisKey, JSON.stringify(clean), 'EX', ttl);
      } catch (err) {
        this.onRemoteError?.(err);
      }
      this.l1GlobalChartCache = clean;

      const elapsed = typeof performance !== 'undefined' ? performance.now() - start : 5.2;
      return {
        payload: clean,
        cacheHit: true,
        readLatencyMs: Number(Math.max(0.2, elapsed).toFixed(1)),
        cacheKey: redisKey,
        source: 'shared_global_chart_cache',
      };
    }

    return {
      ...this.readSharedGlobalChartCache(),
      cacheHit: false,
    };
  }

  /**
   * Write-through persistence: strips any PII via `sanitizeZeroPii()`, upserts into
   * PostgreSQL `precomputed_feeds`, populates Redis `SET EX`, and updates L1 memory.
   */
  async writeUserFeedBucket(payload: PreComputedFeedPayload): Promise<PreComputedFeedPayload> {
    const { clean } = sanitizeZeroPii(payload);
    const ttlSeconds = clean.ttlSeconds > 0 ? clean.ttlSeconds : this.defaultTtlSeconds;
    const expiresAt = this.computeExpiresAt(clean.computedAt, ttlSeconds);
    const serialized = JSON.stringify(clean);
    const payloadSizeKb = clean.payloadSizeKb || this.computePayloadSizeKb(serialized);

    await this.postgres.query(
      `INSERT INTO precomputed_feeds (
         anon_user_id,
         bucket_key,
         payload,
         computed_at,
         ttl_seconds,
         expires_at,
         worker_node,
         payload_size_kb
       )
       VALUES ($1, $2, $3::jsonb, $4::timestamptz, $5, $6::timestamptz, $7, $8)
       ON CONFLICT (anon_user_id, bucket_key)
       DO UPDATE SET
         payload = EXCLUDED.payload,
         computed_at = EXCLUDED.computed_at,
         ttl_seconds = EXCLUDED.ttl_seconds,
         expires_at = EXCLUDED.expires_at,
         worker_node = EXCLUDED.worker_node,
         payload_size_kb = EXCLUDED.payload_size_kb`,
      [
        clean.anonUserId,
        clean.bucketKey,
        serialized,
        clean.computedAt,
        ttlSeconds,
        expiresAt,
        clean.workerNode,
        payloadSizeKb,
      ]
    );

    await this.redis.set(this.feedRedisKey(clean.anonUserId, clean.bucketKey), serialized, 'EX', ttlSeconds);
    this.l1FeedStore.set(`${clean.anonUserId}:${clean.bucketKey}`, clean);
    return clean;
  }

  async writeSharedGlobalChartCache(
    payload: GlobalChartCachePayload
  ): Promise<GlobalChartCachePayload> {
    const { clean } = sanitizeZeroPii(payload);
    const ttlSeconds = clean.ttlSeconds > 0 ? clean.ttlSeconds : this.defaultTtlSeconds;
    const expiresAt = this.computeExpiresAt(clean.computedAt, ttlSeconds);
    const serialized = JSON.stringify(clean);
    const payloadSizeKb = clean.payloadSizeKb || this.computePayloadSizeKb(serialized);

    await this.postgres.query(
      `INSERT INTO shared_global_chart_cache (
         cache_key,
         payload,
         computed_at,
         ttl_seconds,
         expires_at,
         worker_node,
         payload_size_kb
       )
       VALUES ($1, $2::jsonb, $3::timestamptz, $4, $5::timestamptz, $6, $7)
       ON CONFLICT (cache_key)
       DO UPDATE SET
         payload = EXCLUDED.payload,
         computed_at = EXCLUDED.computed_at,
         ttl_seconds = EXCLUDED.ttl_seconds,
         expires_at = EXCLUDED.expires_at,
         worker_node = EXCLUDED.worker_node,
         payload_size_kb = EXCLUDED.payload_size_kb`,
      [
        clean.cacheKey,
        serialized,
        clean.computedAt,
        ttlSeconds,
        expiresAt,
        clean.workerNode,
        payloadSizeKb,
      ]
    );

    await this.redis.set(this.globalChartRedisKey(), serialized, 'EX', ttlSeconds);
    this.l1GlobalChartCache = clean;
    return clean;
  }

  async triggerAsyncWorkerRefresh(
    anonUserId: string,
    bucket: FeedBucketKey
  ): Promise<{ bucket: FeedBucketKey; refreshedAt: string; workerDurationMs: number }> {
    const workerStart = Date.now();
    const memoryKey = `${anonUserId}:${bucket}`;
    const existing = this.l1FeedStore.get(memoryKey) ?? {
      ...structuredClone(PRECOMPUTED_FEEDS[bucket]),
      anonUserId,
    };

    const refreshedPayload = this.workerRefreshHook
      ? await this.workerRefreshHook(anonUserId, bucket, existing)
      : {
          ...existing,
          anonUserId,
          computedAt: new Date().toISOString(),
          ttlSeconds: this.defaultTtlSeconds,
        };

    const written = await this.writeUserFeedBucket(refreshedPayload);
    return {
      bucket,
      refreshedAt: written.computedAt,
      workerDurationMs: Date.now() - workerStart,
    };
  }

  /**
   * Synchronous L1 purge + asynchronous Redis/PostgreSQL purge for right-to-be-forgotten compliance.
   */
  purgeLocalCache(anonUserId: string): void {
    for (const bucket of FEED_BUCKETS) {
      this.l1FeedStore.delete(`${anonUserId}:${bucket}`);
    }
    this.seedL1Defaults(anonUserId);
    void this.purgeRemoteCache(anonUserId).catch((err: unknown) => {
      this.onRemoteError?.(err);
    });
  }

  async purgeRemoteCache(anonUserId: string): Promise<{ redisDeletedKeys: number }> {
    const keys = FEED_BUCKETS.map((bucket) => this.feedRedisKey(anonUserId, bucket));
    const redisDeletedKeys = await this.redis.del(...keys);

    await this.postgres.query(
      `DELETE FROM precomputed_feeds
        WHERE anon_user_id = $1`,
      [anonUserId]
    );

    return { redisDeletedKeys };
  }
}
