import type { FeedCacheStoreAdapter } from '../adapters/interfaces';
import {
  DEFAULT_ANON_USER_ID,
  INITIAL_GLOBAL_CHART_CACHE,
  INITIAL_TRACKS,
  PRECOMPUTED_FEEDS,
} from '../data/mockCatalog';
import type {
  CachedFeedResponse,
  FeedBucketKey,
  GlobalChartCachePayload,
  PreComputedFeedPayload,
  TelemetryEvent,
  Track,
} from '../types/gravity';
import {
  clearIndexedDbMirror,
  computeFeedInBrowserWorker,
  mirrorToIndexedDb,
  type BrowserWorkerMode,
} from './browserOnlyEngine';
import { sanitizeZeroPii } from './zeroPii';

const FEED_BUCKETS: readonly FeedBucketKey[] = ['feed_morning', 'feed_afternoon', 'feed_night'];

export const GLOBAL_CHART_STORAGE_KEY = 'gl:charts:shared_global_chart_cache';

export function feedStorageKey(anonUserId: string, bucket: FeedBucketKey): string {
  return `gl:feed:${anonUserId}:${bucket}`;
}

function getSafeStorage(): Storage | null {
  try {
    if (
      typeof globalThis !== 'undefined' &&
      'localStorage' in globalThis &&
      globalThis.localStorage
    ) {
      return globalThis.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function writeSanitizedToStorage<T>(key: string, payload: T): T {
  const { clean } = sanitizeZeroPii(payload);
  const storage = getSafeStorage();
  if (storage) {
    try {
      storage.setItem(key, JSON.stringify(clean));
    } catch {
      // Ignore quota or storage restrictions cleanly in sandboxed browsers
    }
  }
  return clean;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function hydrateBucketFromStorage(
  storage: Storage,
  anonUserId: string,
  bucket: FeedBucketKey
): PreComputedFeedPayload | null {
  const key = feedStorageKey(anonUserId, bucket);
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PreComputedFeedPayload> | null;
    if (
      !isPlainObject(parsed) ||
      parsed.bucketKey !== bucket ||
      typeof parsed.payloadSizeKb !== 'number' ||
      !Number.isFinite(parsed.payloadSizeKb) ||
      !isPlainObject(parsed.heroPlaylist) ||
      typeof parsed.heroPlaylist.title !== 'string' ||
      !Array.isArray(parsed.heroPlaylist.trackIds) ||
      !Array.isArray(parsed.heroPlaylist.factors) ||
      !Array.isArray(parsed.smartMixes)
    ) {
      return null;
    }

    const validMixes = parsed.smartMixes.every(
      (m) =>
        isPlainObject(m) &&
        typeof m.title === 'string' &&
        Array.isArray(m.trackIds) &&
        isPlainObject(m.platformMix) &&
        typeof m.platformMix.appleMusicPct === 'number' &&
        typeof m.platformMix.youtubeMusicPct === 'number'
    );
    if (!validMixes) {
      return null;
    }

    // Re-bind bundled artwork references from PRECOMPUTED_FEEDS so hashed asset URLs never go stale
    const template = PRECOMPUTED_FEEDS[bucket];
    const rebound: PreComputedFeedPayload = {
      ...(parsed as PreComputedFeedPayload),
      anonUserId,
      heroPlaylist: {
        ...parsed.heroPlaylist,
        artwork: template.heroPlaylist.artwork,
      },
      smartMixes: parsed.smartMixes.map((mix, idx) => ({
        ...mix,
        artwork: template.smartMixes[idx]?.artwork ?? mix.artwork,
      })),
    };

    const { clean, strippedFields } = sanitizeZeroPii(rebound);
    if (strippedFields.length > 0) {
      try {
        storage.setItem(key, JSON.stringify(clean));
      } catch {
        // Ignore storage write errors
      }
    }
    return clean;
  } catch {
    return null;
  }
}

function hydrateGlobalChartFromStorage(storage: Storage): GlobalChartCachePayload | null {
  try {
    const raw = storage.getItem(GLOBAL_CHART_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GlobalChartCachePayload> | null;
    if (
      !isPlainObject(parsed) ||
      parsed.cacheKey !== 'shared_global_chart_cache' ||
      typeof parsed.payloadSizeKb !== 'number' ||
      !Number.isFinite(parsed.payloadSizeKb) ||
      !Array.isArray(parsed.entries) ||
      parsed.entries.length === 0 ||
      !parsed.entries.every((entry) => isPlainObject(entry) && typeof entry.trackId === 'string')
    ) {
      return null;
    }

    const { clean, strippedFields } = sanitizeZeroPii(parsed as GlobalChartCachePayload);
    if (strippedFields.length > 0) {
      try {
        storage.setItem(GLOBAL_CHART_STORAGE_KEY, JSON.stringify(clean));
      } catch {
        // Ignore storage write errors
      }
    }
    return clean;
  } catch {
    return null;
  }
}

/**
 * Twitter/X-style Pre-Computed Feed Cache Engine
 *
 * Recommendations and chart merges are never recomputed during page load.
 * Reads resolve synchronously from materialized JSON cache buckets
 * (`feed_morning`, `feed_afternoon`, `feed_night`, `shared_global_chart_cache`)
 * backed by sanitized Zero-PII browser `localStorage` keys (`gl:*`) so the UI
 * renders in <50ms while background workers asynchronously refresh buckets.
 */
export class PreComputedFeedCacheEngine implements FeedCacheStoreAdapter {
  readonly adapterName = 'Redis / Postgres Pre-Computed Feed Cache' as const;
  private userFeedStore: Map<string, PreComputedFeedPayload> = new Map();
  private globalChartCache: GlobalChartCachePayload;
  private purgeEpoch = 0;

  constructor() {
    this.seedDefaults(DEFAULT_ANON_USER_ID, true);
    this.globalChartCache = this.initGlobalChartCache(true);
  }

  private initGlobalChartCache(persist = true): GlobalChartCachePayload {
    const storage = persist ? getSafeStorage() : null;
    if (storage) {
      const hydrated = hydrateGlobalChartFromStorage(storage);
      if (hydrated) {
        return hydrated;
      }
    }

    const cloned = structuredClone(INITIAL_GLOBAL_CHART_CACHE);
    const { clean } = sanitizeZeroPii(cloned);
    if (persist) {
      writeSanitizedToStorage(GLOBAL_CHART_STORAGE_KEY, clean);
      void mirrorToIndexedDb(GLOBAL_CHART_STORAGE_KEY, clean);
    }
    return clean;
  }

  seedDefaults(anonUserId: string, persist = true): void {
    const storage = persist ? getSafeStorage() : null;

    for (const bucket of FEED_BUCKETS) {
      const memoryKey = `${anonUserId}:${bucket}`;
      if (storage) {
        const hydrated = hydrateBucketFromStorage(storage, anonUserId, bucket);
        if (hydrated) {
          this.userFeedStore.set(memoryKey, hydrated);
          continue;
        }
      }

      const payload = structuredClone(PRECOMPUTED_FEEDS[bucket]);
      payload.anonUserId = anonUserId;
      const { clean } = sanitizeZeroPii(payload);
      this.userFeedStore.set(memoryKey, clean);

      if (persist) {
        const key = feedStorageKey(anonUserId, bucket);
        writeSanitizedToStorage(key, clean);
        void mirrorToIndexedDb(key, clean);
      }
    }
  }

  readUserFeedBucket(
    anonUserId: string,
    bucket: FeedBucketKey
  ): CachedFeedResponse<PreComputedFeedPayload> {
    const start = typeof performance !== 'undefined' ? performance.now() : 0;
    const cacheKey = `${anonUserId}:${bucket}`;
    let payload = this.userFeedStore.get(cacheKey);
    if (!payload) {
      this.seedDefaults(anonUserId, true);
      payload = this.userFeedStore.get(cacheKey)!;
    }
    const elapsed = typeof performance !== 'undefined' ? performance.now() - start : 1.4;
    // Simulate realistic edge Redis cache lookup latency (2.1ms - 6.8ms, always << 50ms)
    const simulatedRedisMs = Number((Math.max(elapsed, 0.4) + 2.8).toFixed(1));

    return {
      payload,
      cacheHit: true,
      readLatencyMs: simulatedRedisMs,
      cacheKey,
      source: 'precomputed_feed_cache',
    };
  }

  readSharedGlobalChartCache(): CachedFeedResponse<GlobalChartCachePayload> {
    const start = typeof performance !== 'undefined' ? performance.now() : 0;
    const elapsed = typeof performance !== 'undefined' ? performance.now() - start : 0.9;
    const simulatedRedisMs = Number((Math.max(elapsed, 0.3) + 1.9).toFixed(1));

    return {
      payload: this.globalChartCache,
      cacheHit: true,
      readLatencyMs: simulatedRedisMs,
      cacheKey: 'shared_global_chart_cache',
      source: 'shared_global_chart_cache',
    };
  }

  async triggerAsyncWorkerRefresh(
    anonUserId: string,
    bucket: FeedBucketKey,
    telemetryEvents: TelemetryEvent[] = [],
    tracks: Track[] = INITIAL_TRACKS
  ): Promise<{
    bucket: FeedBucketKey;
    refreshedAt: string;
    workerDurationMs: number;
    executionMode: BrowserWorkerMode;
  }> {
    const workerStart = Date.now();
    const startEpoch = this.purgeEpoch;
    const cacheKey = `${anonUserId}:${bucket}`;
    const existing = this.userFeedStore.get(cacheKey) ?? structuredClone(PRECOMPUTED_FEEDS[bucket]);
    const seededExisting: PreComputedFeedPayload = {
      ...existing,
      anonUserId,
    };

    const computed = await computeFeedInBrowserWorker(
      seededExisting,
      telemetryEvents,
      tracks
    );
    const updated = computed.payload;
    const key = feedStorageKey(anonUserId, bucket);
    const clean =
      this.purgeEpoch === startEpoch
        ? writeSanitizedToStorage(key, updated)
        : sanitizeZeroPii(updated).clean;

    if (this.purgeEpoch === startEpoch) {
      void mirrorToIndexedDb(key, clean);
    }

    this.userFeedStore.set(cacheKey, clean);
    return {
      bucket,
      refreshedAt: clean.computedAt,
      workerDurationMs: Math.max(computed.computeDurationMs, Date.now() - workerStart),
      executionMode: computed.executionMode,
    };
  }

  purgeLocalCache(anonUserId: string): void {
    this.purgeEpoch += 1;
    for (const bucket of FEED_BUCKETS) {
      this.userFeedStore.delete(`${anonUserId}:${bucket}`);
    }

    const storage = getSafeStorage();
    if (storage) {
      try {
        const keysToRemove: string[] = [];
        for (let i = 0; i < storage.length; i += 1) {
          const key = storage.key(i);
          if (key && key.startsWith('gl:')) {
            keysToRemove.push(key);
          }
        }
        for (const key of keysToRemove) {
          storage.removeItem(key);
        }
      } catch {
        // Ignore storage removal errors
      }
    }

    void clearIndexedDbMirror();

    // Re-seed clean in-memory baseline ONLY (persist = false) so localStorage stays completely wiped
    this.seedDefaults(anonUserId, false);
    this.globalChartCache = this.initGlobalChartCache(false);
  }

  restorePersistedCache(anonUserId: string): void {
    for (const bucket of FEED_BUCKETS) {
      const memoryKey = `${anonUserId}:${bucket}`;
      const existing = this.userFeedStore.get(memoryKey) ?? structuredClone(PRECOMPUTED_FEEDS[bucket]);
      const payload: PreComputedFeedPayload = {
        ...existing,
        anonUserId,
      };
      const key = feedStorageKey(anonUserId, bucket);
      const clean = writeSanitizedToStorage(key, payload);
      this.userFeedStore.set(memoryKey, clean);
      void mirrorToIndexedDb(key, clean);
    }

    const globalPayload = this.globalChartCache ?? structuredClone(INITIAL_GLOBAL_CHART_CACHE);
    this.globalChartCache = writeSanitizedToStorage(GLOBAL_CHART_STORAGE_KEY, globalPayload);
    void mirrorToIndexedDb(GLOBAL_CHART_STORAGE_KEY, this.globalChartCache);
  }

  listPersistedKeys(): string[] {
    const storage = getSafeStorage();
    if (!storage) return [];

    const keys: string[] = [];
    try {
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (key && key.startsWith('gl:')) {
          keys.push(key);
        }
      }
    } catch {
      return [];
    }
    return keys.sort();
  }

  getAllBucketSnapshots(anonUserId: string): PreComputedFeedPayload[] {
    return FEED_BUCKETS.map((bucket) => this.readUserFeedBucket(anonUserId, bucket).payload);
  }

  ingestLivePlatformCatalog(
    anonUserId: string,
    liveTracks: Track[],
    telemetryEvents: TelemetryEvent[]
  ): void {
    if (liveTracks.length === 0) return;

    const liveTrackIds = Array.from(new Set(liveTracks.map((t) => t.id)));
    const nowIso = new Date().toISOString();
    const startEpoch = this.purgeEpoch;

    for (const bucket of FEED_BUCKETS) {
      const memoryKey = `${anonUserId}:${bucket}`;
      const existing =
        this.userFeedStore.get(memoryKey) ?? structuredClone(PRECOMPUTED_FEEDS[bucket]);

      const mergedHeroIds = Array.from(
        new Set([...liveTrackIds, ...existing.heroPlaylist.trackIds])
      ).slice(0, Math.max(5, Math.min(8, liveTrackIds.length + 2)));

      const updatedSmartMixes = existing.smartMixes.map((mix, idx) => {
        if (idx > 1) return mix;
        const mixIds = Array.from(new Set([...liveTrackIds, ...mix.trackIds])).slice(0, 5);
        return {
          ...mix,
          trackIds: mixIds,
        };
      });

      const scoreBump = telemetryEvents.length > 0 ? 1 : 0;
      const updated: PreComputedFeedPayload = {
        ...existing,
        anonUserId,
        computedAt: nowIso,
        workerNode: 'live-oauth-browser-sync',
        heroPlaylist: {
          ...existing.heroPlaylist,
          relevanceScore: Math.min(99, existing.heroPlaylist.relevanceScore + scoreBump),
          trackIds: mergedHeroIds,
          artwork: liveTracks[0]?.artwork || existing.heroPlaylist.artwork,
        },
        smartMixes: updatedSmartMixes,
      };
      updated.payloadSizeKb = Number((JSON.stringify(updated).length / 1024).toFixed(1));

      const key = feedStorageKey(anonUserId, bucket);
      const clean =
        this.purgeEpoch === startEpoch
          ? writeSanitizedToStorage(key, updated)
          : sanitizeZeroPii(updated).clean;
      this.userFeedStore.set(memoryKey, clean);
      if (this.purgeEpoch === startEpoch) {
        void mirrorToIndexedDb(key, clean);
      }
    }
  }
}

export const feedCacheEngine = new PreComputedFeedCacheEngine();

