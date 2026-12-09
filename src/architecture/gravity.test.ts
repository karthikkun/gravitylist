import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  authorizeAndSyncAppleMusicLive,
  authorizeAndSyncYouTubeLive,
} from '../adapters/liveBrowserOAuth';
import {
  MockPostHogZeroPiiAdapter,
  telemetryStorageKey,
} from '../adapters/mockAdapters';
import {
  RedisPostgresFeedAdapter,
  type PostgresPoolLike,
  type PostgresQueryResultLike,
  type RedisClientLike,
} from '../adapters/redisPostgresFeedAdapter';
import {
  DEFAULT_ANON_USER_ID,
  FUNNEL_DATASET,
  INITIAL_GLOBAL_CHART_CACHE,
  INITIAL_PLAYLISTS,
  INITIAL_TELEMETRY_EVENTS,
  INITIAL_TRACKS,
  PRECOMPUTED_FEEDS,
  TRACK_BY_ID,
} from '../data/mockCatalog';
import type { FeedBucketKey, PreComputedFeedPayload, TelemetryEvent } from '../types/gravity';
import {
  SAMPLE_BROWSER_IMPORT_JSON,
  computeFeedInBrowserWorker,
  parseBrowserPlaylistImport,
  parseZeroPiiBrowserSnapshot,
  serializeZeroPiiBrowserSnapshot,
} from './browserOnlyEngine';
import {
  computeFunnelSteps,
  computeTransferSummary,
  computeUnifiedChartRankings,
} from './calculations';
import {
  GLOBAL_CHART_STORAGE_KEY,
  PreComputedFeedCacheEngine,
  feedStorageKey,
} from './feedCache';
import { formatRouteHash, parseRouteFromHash } from './routing';
import {
  deriveAnonUserIdSync,
  ephemeralSessionMemory,
  sanitizeZeroPii,
} from './zeroPii';

class MemoryStorage implements Storage {
  private readonly store: Map<string, string> = new Map();

  get length(): number {
    return this.store.size;
  }

  clear(): void {
    this.store.clear();
  }

  getItem(key: string): string | null {
    return this.store.has(key) ? this.store.get(key)! : null;
  }

  key(index: number): string | null {
    const keys = Array.from(this.store.keys());
    return index >= 0 && index < keys.length ? keys[index] : null;
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  setItem(key: string, value: string): void {
    this.store.set(key, String(value));
  }
}

describe('GravityList Core Architecture & Deterministic Invariants', () => {
  let originalLocalStorageDescriptor: PropertyDescriptor | undefined;
  let storageMock: MemoryStorage;

  beforeEach(() => {
    originalLocalStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    storageMock = new MemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: storageMock,
    });
  });

  afterEach(() => {
    if (originalLocalStorageDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorageDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });

  describe('1. Zero-PII Guardrail', () => {
    it('recursively strips forbidden PII keys while preserving anon_user_id and ISRC metadata', () => {
      const taintedPayload = {
        anon_user_id: DEFAULT_ANON_USER_ID,
        email: 'listener@example.com',
        fullName: 'Ada Lovelace',
        avatarUrl: 'https://cdn.example.com/avatar.jpg',
        raw_sub: 'google-oauth2|1098234812',
        oauthId: 'am_token_user_991',
        ip: '203.0.113.42',
        track_metadata: {
          track_id: 'trk_01',
          isrc: 'USUG12408112',
          title: 'Glass Horizon',
          artist: 'Kaelen Vance',
          nestedProfile: {
            display_name: 'Ada',
            phone: '+1-555-0199',
            ip_address: '198.51.100.7',
          },
        },
        items: [
          { isrc: 'GBUM72403901', user_email: 'nested@example.com', google_id: 'gid_123' },
        ],
      };

      const { clean, strippedFields } = sanitizeZeroPii(taintedPayload);
      const serialized = JSON.stringify(clean);

      expect(strippedFields).toEqual(
        expect.arrayContaining([
          'email',
          'fullName',
          'avatarUrl',
          'raw_sub',
          'oauthId',
          'ip',
          'track_metadata.nestedProfile.display_name',
          'track_metadata.nestedProfile.phone',
          'track_metadata.nestedProfile.ip_address',
          'items[0].user_email',
          'items[0].google_id',
        ])
      );
      expect(clean.anon_user_id).toBe(DEFAULT_ANON_USER_ID);
      expect(clean.track_metadata.isrc).toBe('USUG12408112');
      expect(clean.items[0].isrc).toBe('GBUM72403901');
      expect(serialized).not.toContain('listener@example.com');
      expect(serialized).not.toContain('Ada Lovelace');
      expect(serialized).not.toContain('google-oauth2');
      expect(serialized).not.toContain('203.0.113.42');
    });

    it('derives deterministic salted anon_user_id hashes without leaking the raw subject', () => {
      const rawSub = 'google_oauth_sub_7729103';
      const first = deriveAnonUserIdSync(rawSub);
      const second = deriveAnonUserIdSync(rawSub);
      const differentUser = deriveAnonUserIdSync('apple_oauth_sub_9910021');
      const differentSalt = deriveAnonUserIdSync(rawSub, 'custom_rotation_salt_v3');

      expect(first).toMatch(/^anon_[0-9a-f]{16}$/);
      expect(first).toBe(second);
      expect(first).not.toBe(differentUser);
      expect(first).not.toBe(differentSalt);
      expect(first).not.toContain(rawSub);
    });

    it('keeps ephemeralSessionMemory strictly in RAM and never writes to localStorage', () => {
      ephemeralSessionMemory.setEphemeralLabel('Studio Session');
      const profile = ephemeralSessionMemory.getDisplayProfile();

      expect(profile.sessionLabel).toBe('Studio Session');
      expect(profile.sessionInitials).toBe('SS');
      expect(profile.storageMode).toBe('ephemeral_ram_only');
      expect(profile.persistedToDisk).toBe(false);
      expect(storageMock.length).toBe(0);

      // Reset to default label after test
      ephemeralSessionMemory.setEphemeralLabel('Listener Session');
    });
  });

  describe('2. Pre-Computed Feed Cache, LocalStorage Purge & Zero-PII Telemetry', () => {
    it('serves all 3 feed buckets and shared global chart cache in <50ms with sanitized gl:* persistence', () => {
      const engine = new PreComputedFeedCacheEngine();
      const buckets: FeedBucketKey[] = ['feed_morning', 'feed_afternoon', 'feed_night'];

      for (const bucket of buckets) {
        const res = engine.readUserFeedBucket(DEFAULT_ANON_USER_ID, bucket);
        expect(res.cacheHit).toBe(true);
        expect(res.readLatencyMs).toBeLessThan(50);
        expect(res.source).toBe('precomputed_feed_cache');
        expect(res.payload.bucketKey).toBe(bucket);
        expect(res.payload.anonUserId).toBe(DEFAULT_ANON_USER_ID);

        const rawStored = storageMock.getItem(feedStorageKey(DEFAULT_ANON_USER_ID, bucket));
        expect(rawStored).not.toBeNull();
        expect(rawStored).not.toContain('"email"');
        expect(rawStored).not.toContain('"raw_sub"');
        expect(rawStored).not.toContain('"avatarUrl"');
      }

      const globalChartRes = engine.readSharedGlobalChartCache();
      expect(globalChartRes.cacheHit).toBe(true);
      expect(globalChartRes.readLatencyMs).toBeLessThan(50);
      expect(globalChartRes.source).toBe('shared_global_chart_cache');
      expect(globalChartRes.payload.entries.length).toBe(INITIAL_GLOBAL_CHART_CACHE.entries.length);
      expect(storageMock.getItem(GLOBAL_CHART_STORAGE_KEY)).not.toBeNull();

      expect(engine.listPersistedKeys()).toEqual([
        GLOBAL_CHART_STORAGE_KEY,
        feedStorageKey(DEFAULT_ANON_USER_ID, 'feed_afternoon'),
        feedStorageKey(DEFAULT_ANON_USER_ID, 'feed_morning'),
        feedStorageKey(DEFAULT_ANON_USER_ID, 'feed_night'),
      ]);
    });

    it('re-binds stale artwork URLs and strips injected PII when hydrating persisted buckets', () => {
      const staleKey = feedStorageKey(DEFAULT_ANON_USER_ID, 'feed_afternoon');
      const taintedStored = {
        ...structuredClone(PRECOMPUTED_FEEDS.feed_afternoon),
        email: 'leaked@example.com',
        heroPlaylist: {
          ...structuredClone(PRECOMPUTED_FEEDS.feed_afternoon.heroPlaylist),
          artwork: '/assets/stale-hash-0000.jpg',
        },
      };
      storageMock.setItem(staleKey, JSON.stringify(taintedStored));

      const engine = new PreComputedFeedCacheEngine();
      const afternoon = engine.readUserFeedBucket(DEFAULT_ANON_USER_ID, 'feed_afternoon');

      expect(afternoon.payload.heroPlaylist.artwork).toBe(
        PRECOMPUTED_FEEDS.feed_afternoon.heroPlaylist.artwork
      );
      expect(storageMock.getItem(staleKey)).not.toContain('leaked@example.com');
    });

    it('purgeLocalCache wipes all gl:* keys without re-writing localStorage while keeping UI reads live', () => {
      const engine = new PreComputedFeedCacheEngine();
      storageMock.setItem('unrelated_app_pref', 'keep_me');
      storageMock.setItem(telemetryStorageKey(DEFAULT_ANON_USER_ID), '[]');

      expect(engine.listPersistedKeys().length).toBeGreaterThanOrEqual(5);

      engine.purgeLocalCache(DEFAULT_ANON_USER_ID);

      expect(engine.listPersistedKeys()).toEqual([]);
      expect(storageMock.getItem('unrelated_app_pref')).toBe('keep_me');

      // Synchronous UI reads remain live and fast without re-populating localStorage
      const afterPurge = engine.readUserFeedBucket(DEFAULT_ANON_USER_ID, 'feed_afternoon');
      expect(afterPurge.cacheHit).toBe(true);
      expect(afterPurge.readLatencyMs).toBeLessThan(50);
      expect(engine.listPersistedKeys()).toEqual([]);

      // Explicit restorePersistedCache re-writes all 4 sanitized cache keys
      engine.restorePersistedCache(DEFAULT_ANON_USER_ID);
      expect(engine.listPersistedKeys()).toHaveLength(4);
    });

    it('triggerAsyncWorkerRefresh updates computedAt and persists the sanitized bucket', async () => {
      const engine = new PreComputedFeedCacheEngine();
      const result = await engine.triggerAsyncWorkerRefresh(DEFAULT_ANON_USER_ID, 'feed_morning');

      expect(result.bucket).toBe('feed_morning');
      expect(result.refreshedAt).toBeTruthy();

      const stored = JSON.parse(
        storageMock.getItem(feedStorageKey(DEFAULT_ANON_USER_ID, 'feed_morning'))!
      ) as PreComputedFeedPayload;
      expect(stored.computedAt).toBe(result.refreshedAt);
      expect(stored.ttlSeconds).toBe(3600);
    });

    it('persists Zero-PII PostHog telemetry, respects consent gating, and clears/restores cleanly', () => {
      const telemetry = new MockPostHogZeroPiiAdapter(DEFAULT_ANON_USER_ID);
      const storageKey = telemetryStorageKey(DEFAULT_ANON_USER_ID);

      expect(telemetry.getRecentEvents()).toHaveLength(INITIAL_TELEMETRY_EVENTS.length);
      expect(storageMock.getItem(storageKey)).not.toBeNull();

      const baseEvent: TelemetryEvent = {
        ...structuredClone(INITIAL_TELEMETRY_EVENTS[0]),
        event_id: 'evt_test_consent_off',
      };
      const rejected = telemetry.capture(baseEvent, false);
      expect(rejected.accepted).toBe(false);
      expect(telemetry.getRecentEvents()[0].event_id).not.toBe('evt_test_consent_off');

      const taintedEvent = {
        ...structuredClone(INITIAL_TELEMETRY_EVENTS[0]),
        event_id: 'evt_test_pii_strip',
        email: 'secret@example.com',
        raw_sub: 'oauth_raw_999',
      } as TelemetryEvent;
      const accepted = telemetry.capture(taintedEvent, true);
      expect(accepted.accepted).toBe(true);
      expect(accepted.strippedPiiFields).toEqual(expect.arrayContaining(['email', 'raw_sub']));

      const rawPersisted = storageMock.getItem(storageKey)!;
      expect(rawPersisted).toContain('evt_test_pii_strip');
      expect(rawPersisted).not.toContain('secret@example.com');
      expect(rawPersisted).not.toContain('oauth_raw_999');

      telemetry.clearTelemetry(DEFAULT_ANON_USER_ID);
      expect(telemetry.getRecentEvents()).toEqual([]);
      expect(storageMock.getItem(storageKey)).toBeNull();

      const restored = telemetry.restoreDemoTelemetry(DEFAULT_ANON_USER_ID);
      expect(restored).toHaveLength(INITIAL_TELEMETRY_EVENTS.length);
      expect(storageMock.getItem(storageKey)).not.toBeNull();
    });

    it('RedisPostgresFeedAdapter performs Zero-PII write-through, read-through fallback, and remote purge', async () => {
      const redisMap = new Map<string, string>();
      const pgFeeds = new Map<string, PreComputedFeedPayload>();

      const redisFake: RedisClientLike = {
        async get(key) {
          return redisMap.get(key) ?? null;
        },
        async set(key, value) {
          redisMap.set(key, value);
          return 'OK';
        },
        async del(...keys) {
          let count = 0;
          for (const key of keys) {
            if (redisMap.delete(key)) count += 1;
          }
          return count;
        },
      };

      const postgresFake: PostgresPoolLike = {
        async query<Row = Record<string, unknown>>(
          sql: string,
          params: readonly unknown[] = []
        ): Promise<PostgresQueryResultLike<Row>> {
          const normalized = sql.trim().toUpperCase();
          if (normalized.startsWith('INSERT INTO PRECOMPUTED_FEEDS')) {
            const anonId = String(params[0]);
            const bucket = String(params[1]);
            const payload = JSON.parse(String(params[2])) as PreComputedFeedPayload;
            pgFeeds.set(`${anonId}:${bucket}`, payload);
            return { rows: [], rowCount: 1 };
          }
          if (normalized.startsWith('SELECT PAYLOAD') && normalized.includes('PRECOMPUTED_FEEDS')) {
            const anonId = String(params[0]);
            const bucket = String(params[1]);
            const found = pgFeeds.get(`${anonId}:${bucket}`);
            return {
              rows: found ? ([{ payload: found }] as unknown as Row[]) : [],
              rowCount: found ? 1 : 0,
            };
          }
          if (normalized.startsWith('DELETE FROM PRECOMPUTED_FEEDS')) {
            const anonId = String(params[0]);
            let deleted = 0;
            for (const key of Array.from(pgFeeds.keys())) {
              if (key.startsWith(`${anonId}:`)) {
                pgFeeds.delete(key);
                deleted += 1;
              }
            }
            return { rows: [], rowCount: deleted };
          }
          return { rows: [], rowCount: 0 };
        },
      };

      const adapter = new RedisPostgresFeedAdapter({
        redis: redisFake,
        postgres: postgresFake,
      });

      const taintedFeed = {
        ...structuredClone(PRECOMPUTED_FEEDS.feed_night),
        anonUserId: DEFAULT_ANON_USER_ID,
        email: 'should-be-stripped@example.com',
      } as PreComputedFeedPayload;

      await adapter.writeUserFeedBucket(taintedFeed);
      const redisKey = adapter.feedRedisKey(DEFAULT_ANON_USER_ID, 'feed_night');

      expect(redisMap.get(redisKey)).toBeDefined();
      expect(redisMap.get(redisKey)).not.toContain('should-be-stripped@example.com');
      expect(pgFeeds.has(`${DEFAULT_ANON_USER_ID}:feed_night`)).toBe(true);

      // Simulate Redis eviction and verify Postgres fallback + Redis backfill
      redisMap.delete(redisKey);
      const fallbackRead = await adapter.readUserFeedBucketAsync(
        DEFAULT_ANON_USER_ID,
        'feed_night'
      );
      expect(fallbackRead.cacheHit).toBe(true);
      expect(fallbackRead.payload.bucketKey).toBe('feed_night');
      expect(redisMap.has(redisKey)).toBe(true);

      // Verify remote purge deletes from both Redis and Postgres
      const purgeSummary = await adapter.purgeRemoteCache(DEFAULT_ANON_USER_ID);
      expect(purgeSummary.redisDeletedKeys).toBe(1);
      expect(redisMap.size).toBe(0);
      expect(pgFeeds.size).toBe(0);
    });
  });

  describe('3. Unified Chart Weighting & Dual-Chart Boost', () => {
    it('ranks Apple Music #1 (trk_05) at top with 100/0 weighting and YouTube Music #1 (trk_07) at top with 0/100 weighting', () => {
      const appleOnly = computeUnifiedChartRankings(
        INITIAL_GLOBAL_CHART_CACHE.entries,
        TRACK_BY_ID,
        100,
        1.0
      );
      const youtubeOnly = computeUnifiedChartRankings(
        INITIAL_GLOBAL_CHART_CACHE.entries,
        TRACK_BY_ID,
        0,
        1.0
      );

      expect(appleOnly[0].entry.trackId).toBe('trk_05');
      expect(appleOnly[0].currentRank).toBe(1);
      expect(appleOnly[0].scoreBarPct).toBe(100);

      expect(youtubeOnly[0].entry.trackId).toBe('trk_07');
      expect(youtubeOnly[0].currentRank).toBe(1);
      expect(youtubeOnly[0].scoreBarPct).toBe(100);
    });

    it('elevates dual-charting tracks above single-platform tracks when dualBoostMultiplier increases from 1.0x to 2.0x', () => {
      const noBoost = computeUnifiedChartRankings(
        INITIAL_GLOBAL_CHART_CACHE.entries,
        TRACK_BY_ID,
        100,
        1.0
      );
      const maxBoost = computeUnifiedChartRankings(
        INITIAL_GLOBAL_CHART_CACHE.entries,
        TRACK_BY_ID,
        100,
        2.0
      );

      const trk08NoBoost = noBoost.find((r) => r.entry.trackId === 'trk_08')!;
      const trk10NoBoost = noBoost.find((r) => r.entry.trackId === 'trk_10')!;
      const trk08MaxBoost = maxBoost.find((r) => r.entry.trackId === 'trk_08')!;
      const trk10MaxBoost = maxBoost.find((r) => r.entry.trackId === 'trk_10')!;

      // At 1.0x boost (100% AM): single-platform AM #9 (trk_08) outranks dual-charting AM #11 (trk_10)
      expect(trk08NoBoost.currentRank).toBeLessThan(trk10NoBoost.currentRank);
      // At 2.0x boost (100% AM): dual-charting trk_10 overtakes single-platform trk_08
      expect(trk10MaxBoost.currentRank).toBeLessThan(trk08MaxBoost.currentRank);
      expect(trk10MaxBoost.compositeScore).toBeGreaterThan(trk08MaxBoost.compositeScore);
    });

    it('computes typed movement ("NEW" or signed integer delta) across all chart entries', () => {
      const balanced = computeUnifiedChartRankings(
        INITIAL_GLOBAL_CHART_CACHE.entries,
        TRACK_BY_ID,
        50,
        1.35
      );

      const newEntry = balanced.find((r) => r.entry.trackId === 'trk_04')!;
      expect(newEntry.movement).toBe('NEW');

      const rankedEntry = balanced.find((r) => r.entry.trackId === 'trk_01')!;
      expect(typeof rankedEntry.movement).toBe('number');
      expect(rankedEntry.movement).toBe(
        rankedEntry.entry.prevUnifiedRank! - rankedEntry.currentRank
      );
    });
  });

  describe('4. Playlist Transfer Deduplication & Merge Math', () => {
    const deepWork = INITIAL_PLAYLISTS.find((p) => p.id === 'pl_am_deepwork')!;
    const synthPartner = INITIAL_PLAYLISTS.find((p) => p.id === 'pl_ytm_synth')!;

    it('computes 142 ready tracks and 12 duplicates skipped for Deep Work Architecture default options', () => {
      const summary = computeTransferSummary(
        deepWork,
        {
          removeDuplicates: true,
          skipExplicitMismatches: false,
          preserveOriginalOrder: false,
        },
        'youtube_music'
      );

      expect(summary.totalScanned).toBe(154);
      expect(summary.readyCount).toBe(142);
      expect(summary.dupesSkipped).toBe(12);
      expect(summary.isrcDupes).toBe(9);
      expect(summary.fuzzyDupes).toBe(3);
      expect(summary.explicitSkipped).toBe(0);
    });

    it('recalculates readyCount to 138 when skipExplicitMismatches is enabled and 154 when removeDuplicates is disabled', () => {
      const withExplicitSkip = computeTransferSummary(
        deepWork,
        {
          removeDuplicates: true,
          skipExplicitMismatches: true,
          preserveOriginalOrder: false,
        },
        'youtube_music'
      );
      expect(withExplicitSkip.readyCount).toBe(138);
      expect(withExplicitSkip.explicitSkipped).toBe(4);
      expect(withExplicitSkip.dupesSkipped).toBe(12);

      const withoutDedupe = computeTransferSummary(
        deepWork,
        {
          removeDuplicates: false,
          skipExplicitMismatches: false,
          preserveOriginalOrder: true,
        },
        'youtube_music'
      );
      expect(withoutDedupe.readyCount).toBe(154);
      expect(withoutDedupe.dupesSkipped).toBe(0);
      expect(withoutDedupe.isrcDupes).toBe(0);
      expect(withoutDedupe.fuzzyDupes).toBe(0);
    });

    it('combines source and partner catalogs cleanly in merged_new destination mode', () => {
      const merged = computeTransferSummary(
        deepWork,
        {
          removeDuplicates: true,
          skipExplicitMismatches: false,
          preserveOriginalOrder: false,
        },
        'merged_new',
        synthPartner
      );

      // partnerExtra = 118 - 18 = 100 -> totalScanned = 254 -> readyCount = 254 - 12 = 242
      expect(merged.totalScanned).toBe(254);
      expect(merged.readyCount).toBe(242);
      expect(merged.dupesSkipped).toBe(12);

      const mergedWithExplicit = computeTransferSummary(
        deepWork,
        {
          removeDuplicates: true,
          skipExplicitMismatches: true,
          preserveOriginalOrder: false,
        },
        'merged_new',
        synthPartner
      );
      expect(mergedWithExplicit.readyCount).toBe(238);
      expect(mergedWithExplicit.explicitSkipped).toBe(4);
    });
  });

  describe('5. PostHog 5-Step Retention Funnel Math', () => {
    it('maintains 100% baseline on Step 1 and stepConversionPct + dropOffPct === 100 across all 9 FUNNEL_DATASET slices', () => {
      const entries = Object.entries(FUNNEL_DATASET);
      expect(entries).toHaveLength(9);

      for (const [, rawCounts] of entries) {
        const steps = computeFunnelSteps(rawCounts);
        expect(steps).toHaveLength(5);

        // Step 1 baseline invariant
        expect(steps[0].stepNumber).toBe(1);
        expect(steps[0].pctOfInitial).toBe(100);
        expect(steps[0].stepConversionPct).toBe(100);
        expect(steps[0].dropOffPct).toBe(0);

        for (let i = 0; i < steps.length; i += 1) {
          const step = steps[i];
          expect(step.stepNumber).toBe(i + 1);
          expect(step.count).toBe(rawCounts[i]);
          expect(Math.abs(step.stepConversionPct + step.dropOffPct - 100)).toBeLessThanOrEqual(0.1);
          if (i > 0) {
            expect(step.pctOfInitial).toBeLessThanOrEqual(steps[i - 1].pctOfInitial);
          }
        }
      }
    });

    it('handles zero-count funnel inputs safely without producing NaN', () => {
      const zeroSteps = computeFunnelSteps([0, 0, 0, 0, 0]);
      expect(zeroSteps[0].pctOfInitial).toBe(100);
      expect(zeroSteps[0].dropOffPct).toBe(0);
      for (let i = 1; i < zeroSteps.length; i += 1) {
        expect(Number.isNaN(zeroSteps[i].pctOfInitial)).toBe(false);
        expect(Number.isNaN(zeroSteps[i].stepConversionPct)).toBe(false);
        expect(zeroSteps[i].stepConversionPct + zeroSteps[i].dropOffPct).toBe(100);
      }
    });
  });

  describe('6. M3 Adversarial Remediation Regression Tests', () => {
    class ReorderingStorage implements Storage {
      private keys: string[] = [];
      private readonly values: Map<string, string> = new Map();

      get length(): number {
        return this.keys.length;
      }

      clear(): void {
        this.keys = [];
        this.values.clear();
      }

      getItem(key: string): string | null {
        return this.values.has(key) ? this.values.get(key)! : null;
      }

      key(index: number): string | null {
        return index >= 0 && index < this.keys.length ? this.keys[index] : null;
      }

      removeItem(key: string): void {
        if (!this.values.delete(key)) return;
        this.keys = this.keys.filter((k) => k !== key);
        // Simulate Chromium/hash-table key rotation on mutation
        if (this.keys.length > 1) {
          const last = this.keys.pop()!;
          this.keys.unshift(last);
        }
      }

      setItem(key: string, value: string): void {
        if (!this.values.has(key)) {
          this.keys.push(key);
        }
        this.values.set(key, String(value));
      }
    }

    it('wipes 100% of gl:* keys in purgeLocalCache and clearTelemetry even under key-reordering Storage while preserving unrelated keys', () => {
      const reordering = new ReorderingStorage();
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        writable: true,
        value: reordering,
      });

      reordering.setItem('user_theme', 'dark');
      reordering.setItem('gl_unrelated_pref', 'keep');
      reordering.setItem('gl:extra:1', '{}');
      reordering.setItem('gl:extra:2', '{}');
      reordering.setItem('gl:telemetry:stale_1', '[]');
      reordering.setItem('gl:telemetry:stale_2', '[]');

      const engine = new PreComputedFeedCacheEngine();
      const telemetry = new MockPostHogZeroPiiAdapter(DEFAULT_ANON_USER_ID);

      expect(engine.listPersistedKeys().length).toBeGreaterThanOrEqual(8);

      telemetry.clearTelemetry(DEFAULT_ANON_USER_ID);
      const remainingTelemetryKeys: string[] = [];
      for (let i = 0; i < reordering.length; i += 1) {
        const k = reordering.key(i);
        if (k && k.startsWith('gl:telemetry:')) remainingTelemetryKeys.push(k);
      }
      expect(remainingTelemetryKeys).toEqual([]);

      engine.purgeLocalCache(DEFAULT_ANON_USER_ID);
      expect(engine.listPersistedKeys()).toEqual([]);
      expect(reordering.getItem('user_theme')).toBe('dark');
      expect(reordering.getItem('gl_unrelated_pref')).toBe('keep');
    });

    it('prevents mid-refresh worker completion from re-writing localStorage after purgeLocalCache', async () => {
      const engine = new PreComputedFeedCacheEngine();
      const refreshPromise = engine.triggerAsyncWorkerRefresh(DEFAULT_ANON_USER_ID, 'feed_morning');

      // Trigger purge before the 420ms async worker finishes
      engine.purgeLocalCache(DEFAULT_ANON_USER_ID);
      expect(engine.listPersistedKeys()).toEqual([]);

      await refreshPromise;
      expect(engine.listPersistedKeys()).toEqual([]);
    });

    it('falls back cleanly when gl:feed:* or gl:telemetry:* contains schema-corrupt valid JSON', () => {
      const feedKey = feedStorageKey(DEFAULT_ANON_USER_ID, 'feed_afternoon');
      storageMock.setItem(
        feedKey,
        JSON.stringify({
          bucketKey: 'feed_afternoon',
          payloadSizeKb: 14.2,
          heroPlaylist: [],
          smartMixes: [null, { broken: true }],
        })
      );

      const telemetryKey = telemetryStorageKey(DEFAULT_ANON_USER_ID);
      storageMock.setItem(
        telemetryKey,
        JSON.stringify([{ event_id: 'evt_partial', event_type: 'track_surfaced' }])
      );

      const engine = new PreComputedFeedCacheEngine();
      const feed = engine.readUserFeedBucket(DEFAULT_ANON_USER_ID, 'feed_afternoon').payload;
      expect(typeof feed.heroPlaylist.title).toBe('string');
      expect(Array.isArray(feed.heroPlaylist.trackIds)).toBe(true);
      expect(Array.isArray(feed.heroPlaylist.factors)).toBe(true);
      expect(feed.smartMixes.every((m) => typeof m.title === 'string' && Array.isArray(m.trackIds))).toBe(true);

      const telemetry = new MockPostHogZeroPiiAdapter(DEFAULT_ANON_USER_ID);
      const events = telemetry.getRecentEvents();
      expect(events.length).toBeGreaterThan(0);
      expect(events.every((e) => typeof e.track_metadata?.title === 'string' && typeof e.track_metadata?.isrc === 'string')).toBe(true);
    });

    it('strips case-insensitive PII keys (Email, FullName, rawSub) and handles cyclic objects safely', () => {
      const cyclic: Record<string, unknown> = {
        anon_user_id: DEFAULT_ANON_USER_ID,
        Email: 'upper@example.com',
        FullName: 'Grace Hopper',
        rawSub: 'oauth_sub_mixed',
        USER_EMAIL: 'shout@example.com',
        IpAddress: '198.51.100.9',
        safeTitle: 'Glass Horizon',
      };
      cyclic.self = cyclic;

      const { clean, strippedFields } = sanitizeZeroPii(cyclic);
      expect(strippedFields).toEqual(
        expect.arrayContaining(['Email', 'FullName', 'rawSub', 'USER_EMAIL', 'IpAddress'])
      );
      expect(clean.safeTitle).toBe('Glass Horizon');
      expect(clean.anon_user_id).toBe(DEFAULT_ANON_USER_ID);
      expect(clean.self).toBe('[Circular]');
      const serialized = JSON.stringify(clean);
      expect(serialized).not.toContain('upper@example.com');
      expect(serialized).not.toContain('Grace Hopper');
      expect(serialized).not.toContain('oauth_sub_mixed');
    });

    it('RedisPostgresFeedAdapter falls back to Postgres L3 on corrupt Redis JSON and handles rejecting redis.del in purgeLocalCache without unhandledRejection', async () => {
      const remoteErrors: unknown[] = [];
      const setCalls: Array<{ key: string; ttl: number }> = [];
      const pgFeed: PreComputedFeedPayload = {
        ...structuredClone(PRECOMPUTED_FEEDS.feed_morning),
        anonUserId: DEFAULT_ANON_USER_ID,
        workerNode: 'pg-rescue-node',
      };

      const redisFlaky: RedisClientLike = {
        async get() {
          return '{corrupt-redis-json';
        },
        async set(key, _value, _mode, ttlSeconds) {
          setCalls.push({ key, ttl: ttlSeconds });
          return 'OK';
        },
        async del() {
          throw new Error('ECONNREFUSED Redis down');
        },
      };

      const postgresRescue: PostgresPoolLike = {
        async query<Row = Record<string, unknown>>(
          sql: string
        ): Promise<PostgresQueryResultLike<Row>> {
          if (sql.toUpperCase().includes('PRECOMPUTED_FEEDS') && sql.toUpperCase().includes('SELECT')) {
            return {
              rows: [{ payload: pgFeed, remaining_ttl: 420 }] as unknown as Row[],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 0 };
        },
      };

      const adapter = new RedisPostgresFeedAdapter({
        redis: redisFlaky,
        postgres: postgresRescue,
        onRemoteError: (err) => remoteErrors.push(err),
      });

      const res = await adapter.readUserFeedBucketAsync(DEFAULT_ANON_USER_ID, 'feed_morning');
      expect(res.cacheHit).toBe(true);
      expect(res.payload.workerNode).toBe('pg-rescue-node');
      expect(setCalls).toHaveLength(1);
      expect(setCalls[0].ttl).toBe(420);
      expect(remoteErrors.length).toBeGreaterThanOrEqual(1);

      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown) => unhandled.push(reason);
      const nodeProcess = (
        globalThis as unknown as {
          process?: {
            on: (event: string, listener: (reason: unknown) => void) => void;
            off: (event: string, listener: (reason: unknown) => void) => void;
          };
        }
      ).process;
      nodeProcess?.on('unhandledRejection', onUnhandled);
      try {
        adapter.purgeLocalCache(DEFAULT_ANON_USER_ID);
        await new Promise((resolve) => setTimeout(resolve, 40));
      } finally {
        nodeProcess?.off('unhandledRejection', onUnhandled);
      }

      expect(unhandled).toEqual([]);
      expect(remoteErrors.some((e) => e instanceof Error && e.message.includes('ECONNREFUSED'))).toBe(true);
    });
  });

  describe('7. Phase 2 Hash Routing & GitHub Pages Subpath Safety', () => {
    it('defaults empty and #landing hashes to the Product Showcase Landing Page', () => {
      expect(parseRouteFromHash('')).toEqual({ mode: 'landing', tab: 'dashboard' });
      expect(parseRouteFromHash('#')).toEqual({ mode: 'landing', tab: 'dashboard' });
      expect(parseRouteFromHash('#landing')).toEqual({ mode: 'landing', tab: 'dashboard' });
      expect(parseRouteFromHash('#/landing')).toEqual({ mode: 'landing', tab: 'dashboard' });
      expect(parseRouteFromHash('#unknown-section')).toEqual({ mode: 'landing', tab: 'dashboard' });
    });

    it('parses #app, #app/<tab>, and direct #<tab> aliases for zero-404 GitHub Pages reloads', () => {
      expect(parseRouteFromHash('#app')).toEqual({ mode: 'app', tab: 'dashboard' });
      expect(parseRouteFromHash('#app/dashboard')).toEqual({ mode: 'app', tab: 'dashboard' });
      expect(parseRouteFromHash('#app/charts')).toEqual({ mode: 'app', tab: 'charts' });
      expect(parseRouteFromHash('#app/transfer')).toEqual({ mode: 'app', tab: 'transfer' });
      expect(parseRouteFromHash('#app/stats')).toEqual({ mode: 'app', tab: 'stats' });
      expect(parseRouteFromHash('#app/connections')).toEqual({ mode: 'app', tab: 'connections' });

      expect(parseRouteFromHash('#dashboard')).toEqual({ mode: 'app', tab: 'dashboard' });
      expect(parseRouteFromHash('#charts')).toEqual({ mode: 'app', tab: 'charts' });
      expect(parseRouteFromHash('#transfer')).toEqual({ mode: 'app', tab: 'transfer' });
      expect(parseRouteFromHash('#stats')).toEqual({ mode: 'app', tab: 'stats' });
      expect(parseRouteFromHash('#connections')).toEqual({ mode: 'app', tab: 'connections' });
    });

    it('formats canonical route hashes consistently for Landing and App tabs', () => {
      expect(formatRouteHash('landing')).toBe('#landing');
      expect(formatRouteHash('app')).toBe('#app/dashboard');
      expect(formatRouteHash('app', 'stats')).toBe('#app/stats');
      expect(formatRouteHash('app', 'connections')).toBe('#app/connections');
    });
  });

  describe('7. Browser-Only Local-First Engine (Web Worker, File Importer & Snapshot Portability)', () => {
    it('computeFeedInBrowserWorker updates computedAt, sets browser workerNode, prioritizes retained tracks, and strips PII', async () => {
      const baseWithPii = {
        ...structuredClone(PRECOMPUTED_FEEDS.feed_afternoon),
        email: 'leaked@example.com',
        fullName: 'Leaked User',
      } as unknown as PreComputedFeedPayload;

      const retainedTrack = INITIAL_TRACKS[14]; // trk_15
      const retainedEvents: TelemetryEvent[] = [
        {
          event_id: 'evt_worker_retain_1',
          anon_user_id: DEFAULT_ANON_USER_ID,
          event_type: 'track_retained_library',
          timestamp: new Date().toISOString(),
          platform: 'both',
          source_surface: 'mini_player',
          feed_bucket: 'feed_afternoon',
          track_metadata: {
            track_id: retainedTrack.id,
            title: retainedTrack.title,
            artist: retainedTrack.artist,
            genre: retainedTrack.genre,
            isrc: retainedTrack.isrc,
            isrc_match_confidence: retainedTrack.isrcMatchConfidence,
            duration_sec: retainedTrack.durationSec,
          },
          privacy: {
            pii_stripped: true,
            consent_scope_verified: 'telemetryAnalytics',
            ephemeral_session_only: true,
          },
        },
        ...INITIAL_TELEMETRY_EVENTS,
      ];

      const result = await computeFeedInBrowserWorker(baseWithPii, retainedEvents, INITIAL_TRACKS);
      expect(result.payload.workerNode).toBe('browser-web-worker-local');
      expect(result.payload.computedAt).not.toBe(PRECOMPUTED_FEEDS.feed_afternoon.computedAt);
      expect(result.payload.heroPlaylist.relevanceScore).toBeGreaterThanOrEqual(88);
      expect(result.payload.heroPlaylist.relevanceScore).toBeLessThanOrEqual(99);
      expect(result.payload.heroPlaylist.trackIds[0]).toBe(retainedTrack.id);

      const serialized = JSON.stringify(result.payload);
      expect(serialized).not.toContain('leaked@example.com');
      expect(serialized).not.toContain('Leaked User');
    });

    it('parseBrowserPlaylistImport parses JSON, CSV, and M3U playlists with valid bundled artwork and ISRC match stats', () => {
      const jsonPl = parseBrowserPlaylistImport(
        SAMPLE_BROWSER_IMPORT_JSON,
        'takeout_demo_playlist.json',
        'youtube_music',
        INITIAL_TRACKS
      );
      expect(jsonPl.name).toBe('Browser Takeout Mix • Local Import');
      expect(jsonPl.platform).toBe('youtube_music');
      expect(jsonPl.totalTrackCount).toBe(24);
      expect(jsonPl.catalogStats.baseTracks).toBe(24);
      expect(jsonPl.catalogStats.duplicateIsrcCount).toBe(3);
      expect(jsonPl.artwork).toBeTruthy();
      expect(jsonPl.sampleTracks.every((t) => Boolean(t.artwork))).toBe(true);

      const csvInput = [
        'Title,Artist,ISRC,Duration',
        'Glass Horizon,Kaelen Vance,USUG12408112,3:54',
        'Velvet Telemetry,Sora & The Quiet,GBUM72403901,218',
        'Glass Horizon,Kaelen Vance,USUG12408112,3:54',
      ].join('\n');
      const csvPl = parseBrowserPlaylistImport(csvInput, 'apple_export.csv', 'apple_music', INITIAL_TRACKS);
      expect(csvPl.totalTrackCount).toBe(3);
      expect(csvPl.catalogStats.duplicateIsrcCount).toBe(1);
      expect(csvPl.sampleTracks[0].matchMethod).toBe('isrc_exact');

      const m3uInput = [
        '#EXTM3U',
        '#EXTINF:261,Lukas Lindner - Sodium Vapor',
        '#EXTINF:294,Vespera - Cathode Pulse',
      ].join('\n');
      const m3uPl = parseBrowserPlaylistImport(m3uInput, 'late_night.m3u8', 'apple_music', INITIAL_TRACKS);
      expect(m3uPl.totalTrackCount).toBe(2);
      expect(m3uPl.sampleTracks[0].title).toBe('Sodium Vapor');
      expect(m3uPl.sampleTracks[0].matchMethod).toBe('fuzzy_title_artist_duration');
      expect(m3uPl.artwork).toBeTruthy();
    });

    it('serializeZeroPiiBrowserSnapshot and parseZeroPiiBrowserSnapshot round-trip state while stripping forbidden PII', () => {
      const snapshotJson = serializeZeroPiiBrowserSnapshot({
        anonUserId: DEFAULT_ANON_USER_ID,
        consent: {
          libraryAccess: true,
          listeningActivity: true,
          telemetryAnalytics: false,
        },
        feeds: {
          feed_afternoon: PRECOMPUTED_FEEDS.feed_afternoon,
        },
        telemetryEvents: INITIAL_TELEMETRY_EVENTS,
      });

      const taintedObj = JSON.parse(snapshotJson) as Record<string, unknown>;
      taintedObj.email = 'snapshot-leak@example.com';
      taintedObj.fullName = 'Snapshot User';
      taintedObj.raw_sub = 'oauth2|secret-sub';

      const restored = parseZeroPiiBrowserSnapshot(JSON.stringify(taintedObj));
      expect(restored.schemaVersion).toBe('0.1.0-browser-only');
      expect(restored.anonUserId).toBe(DEFAULT_ANON_USER_ID);
      expect(restored.consent.telemetryAnalytics).toBe(false);
      expect(restored.feeds.feed_afternoon?.heroPlaylist.title).toBe(
        PRECOMPUTED_FEEDS.feed_afternoon.heroPlaylist.title
      );

      const serializedRestored = JSON.stringify(restored);
      expect(serializedRestored).not.toContain('snapshot-leak@example.com');
      expect(serializedRestored).not.toContain('Snapshot User');
      expect(serializedRestored).not.toContain('oauth2|secret-sub');
    });

    it('ephemeralSessionMemory holds browser client API keys in RAM only and never writes to localStorage', () => {
      ephemeralSessionMemory.setBrowserClientKey('apple_music', 'eyJhbGciOiJFUzI1NiJ9.mock.jwt');
      ephemeralSessionMemory.setBrowserClientKey('youtube_music', 'AIzaSyMockBrowserApiKey123');

      const status = ephemeralSessionMemory.getBrowserClientStatus();
      expect(status.appleMusicTokenConfigured).toBe(true);
      expect(status.youtubeDataApiKeyConfigured).toBe(true);
      expect(status.storageMode).toBe('ephemeral_ram_only');
      expect(ephemeralSessionMemory.getBrowserClientKey('apple_music')).toBe(
        'eyJhbGciOiJFUzI1NiJ9.mock.jwt'
      );
      expect(ephemeralSessionMemory.getBrowserClientKey('youtube_music')).toBe(
        'AIzaSyMockBrowserApiKey123'
      );
      expect(storageMock.length).toBe(0);

      // Clear test keys so global RAM singleton starts clean for other tests
      ephemeralSessionMemory.setBrowserClientKey('apple_music', '');
      ephemeralSessionMemory.setBrowserClientKey('youtube_music', '');
    });
  });

  describe('8. Live Browser OAuth & Real Library Data Integration (Apple MusicKit + Google OAuth)', () => {
    it('authorizeAndSyncAppleMusicLive maps real Apple Music library playlists, tracks, recent plays, and updates feedCacheEngine', async () => {
      const mockFetch: typeof fetch = async (input) => {
        const url = String(input);
        if (url.includes('/v1/me/library/playlists?')) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: 'p.live123',
                  attributes: {
                    name: 'Apple Live Rotation',
                    description: { standard: 'Real Apple Music library playlist' },
                    artwork: { url: 'https://is1-ssl.mzstatic.com/image/thumb/{w}x{h}bb.jpg' },
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/v1/me/library/playlists/p.live123/tracks')) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: 'i.trk1',
                  attributes: {
                    name: 'Electric Pulse',
                    artistName: 'Kaelen Vance',
                    albumName: 'Night Optics',
                    genreNames: ['Electronic'],
                    durationInMillis: 242000,
                    contentRating: 'explicit',
                    isrc: 'USAM12500011',
                    artwork: { url: 'https://is1-ssl.mzstatic.com/image/thumb/art1/{w}x{h}bb.jpg' },
                    playParams: { catalogId: '170001' },
                  },
                },
                {
                  id: 'i.trk2',
                  attributes: {
                    name: 'Electric Pulse',
                    artistName: 'Kaelen Vance',
                    albumName: 'Night Optics',
                    genreNames: ['Electronic'],
                    durationInMillis: 242000,
                    isrc: 'USAM12500011',
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/v1/me/recent/played/tracks')) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: 'i.recent1',
                  attributes: {
                    name: 'Horizon Drift',
                    artistName: 'Sora Quiet',
                    albumName: 'Dawn Tapes',
                    genreNames: ['Ambient'],
                    durationInMillis: 198000,
                    isrc: 'USAM12500022',
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response('{}', { status: 404 });
      };

      const result = await authorizeAndSyncAppleMusicLive(
        { libraryAccess: true, listeningActivity: true, telemetryAnalytics: true },
        { developerToken: 'eyJmock.dev.jwt', musicUserToken: 'AqMockMusicUserToken991' },
        INITIAL_TRACKS[0].artwork,
        mockFetch
      );

      expect(result.platform).toBe('apple_music');
      expect(result.anonUserId.startsWith('anon_')).toBe(true);
      expect(result.playlists).toHaveLength(1);
      expect(result.playlists[0].name).toBe('Apple Live Rotation');
      expect(result.playlists[0].catalogStats.duplicateIsrcCount).toBe(1);
      expect(result.playlists[0].sampleTracks[0].artwork).toContain('420x420bb.jpg');
      expect(result.tracks.some((t) => t.isrc === 'USAM12500011' && t.explicit)).toBe(true);
      expect(result.tracks.some((t) => t.isrc === 'USAM12500022')).toBe(true);
      expect(result.telemetryEvents.length).toBeGreaterThanOrEqual(1);
      expect(result.telemetryEvents.every((e) => e.privacy.pii_stripped === true)).toBe(true);

      const engine = new PreComputedFeedCacheEngine();
      engine.ingestLivePlatformCatalog(DEFAULT_ANON_USER_ID, result.tracks, result.telemetryEvents);
      const updatedAfternoon = engine.readUserFeedBucket(DEFAULT_ANON_USER_ID, 'feed_afternoon').payload;
      expect(updatedAfternoon.workerNode).toBe('live-oauth-browser-sync');
      expect(updatedAfternoon.heroPlaylist.trackIds[0]).toBe(result.tracks[0].id);

      ephemeralSessionMemory.setAppleLiveTokens('', '');
    });

    it('authorizeAndSyncYouTubeLive maps real YouTube playlists, parsed Artist - Title tracks, liked videos, and Zero-PII telemetry', async () => {
      const mockFetch: typeof fetch = async (input) => {
        const url = String(input);
        if (url.includes('/youtube/v3/playlists?')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'PLliveYt01',
                  snippet: {
                    title: 'Late Night Synth Cuts',
                    description: 'Synced from Google account',
                    thumbnails: { high: { url: 'https://i.ytimg.com/vi/abc123/hqdefault.jpg' } },
                  },
                  contentDetails: { itemCount: 2 },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/youtube/v3/playlistItems?')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'item1',
                  snippet: {
                    title: 'Nadia Thorne - Midnight Concrete (Live Session)',
                    videoOwnerChannelTitle: 'Nadia Thorne - Topic',
                    thumbnails: { medium: { url: 'https://i.ytimg.com/vi/vid111/mqdefault.jpg' } },
                  },
                  contentDetails: { videoId: 'vid111' },
                },
                {
                  id: 'item2',
                  snippet: {
                    title: 'Analog Rain',
                    videoOwnerChannelTitle: 'Milo Kestrel - Topic',
                  },
                  contentDetails: { videoId: 'vid222' },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/youtube/v3/videos?') && url.includes('myRating=like')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'liked999',
                  snippet: {
                    title: 'Vespera - Cathode Pulse',
                    channelTitle: 'Vespera Official',
                    thumbnails: { high: { url: 'https://i.ytimg.com/vi/liked999/hqdefault.jpg' } },
                  },
                  contentDetails: { duration: 'PT4M54S' },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response('{}', { status: 404 });
      };

      const result = await authorizeAndSyncYouTubeLive(
        { libraryAccess: true, listeningActivity: true, telemetryAnalytics: true },
        { clientId: '12345.apps.googleusercontent.com', accessToken: 'ya29.mockAccessToken777' },
        INITIAL_TRACKS[0].artwork,
        mockFetch
      );

      expect(result.platform).toBe('youtube_music');
      expect(result.anonUserId.startsWith('anon_')).toBe(true);
      expect(result.playlists).toHaveLength(1);
      expect(result.playlists[0].name).toBe('Late Night Synth Cuts');
      expect(result.playlists[0].totalTrackCount).toBe(2);

      const firstTrack = result.tracks.find((t) => t.youtubeMusicId === 'vid111');
      expect(firstTrack?.artist).toBe('Nadia Thorne');
      expect(firstTrack?.title).toBe('Midnight Concrete (Live Session)');

      const secondTrack = result.tracks.find((t) => t.youtubeMusicId === 'vid222');
      expect(secondTrack?.artist).toBe('Milo Kestrel');
      expect(secondTrack?.title).toBe('Analog Rain');

      const likedTrack = result.tracks.find((t) => t.youtubeMusicId === 'liked999');
      expect(likedTrack?.durationSec).toBe(294);
      expect(result.telemetryEvents.length).toBeGreaterThanOrEqual(1);
      expect(result.telemetryEvents.every((e) => e.privacy.pii_stripped === true)).toBe(true);

      ephemeralSessionMemory.setGoogleLiveTokens({ clientId: '', accessToken: '', apiKey: '' });
    });
  });
});
