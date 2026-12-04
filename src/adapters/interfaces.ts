import type {
  CachedFeedResponse,
  ConsentScopes,
  FeedBucketKey,
  GlobalChartCachePayload,
  Platform,
  PreComputedFeedPayload,
  TelemetryEvent,
  TransferOptions,
  UserPlaylist,
} from '../types/gravity';

/**
 * Adapter interface for Apple MusicKit JS v3
 * Drop-in production target: window.MusicKit.getInstance()
 */
export interface AppleMusicKitAdapter {
  readonly adapterName: 'Apple MusicKit JS v3';
  authorize(scopes: ConsentScopes): Promise<{ authorized: boolean; anonUserId: string }>;
  revoke(): Promise<void>;
  fetchPlaylists(): Promise<UserPlaylist[]>;
  saveTrackToLibrary(isrc: string, appleMusicId?: string): Promise<{ ok: boolean }>;
  createOrAppendPlaylist(
    name: string,
    isrcs: string[],
    options: TransferOptions
  ): Promise<{ playlistId: string; writtenCount: number }>;
}

/**
 * Adapter interface for Google OAuth 2.0 + ytmusicapi backend service
 * Drop-in production target: server-side ytmusicapi proxy using encrypted short-lived tokens
 */
export interface YouTubeMusicAdapter {
  readonly adapterName: 'Google OAuth / ytmusicapi';
  authorize(scopes: ConsentScopes): Promise<{ authorized: boolean; anonUserId: string }>;
  revoke(): Promise<void>;
  fetchPlaylists(): Promise<UserPlaylist[]>;
  saveTrackToLibrary(isrc: string, youtubeMusicId?: string): Promise<{ ok: boolean }>;
  createOrAppendPlaylist(
    name: string,
    isrcs: string[],
    options: TransferOptions
  ): Promise<{ playlistId: string; writtenCount: number }>;
}

/**
 * Pre-Computed Feed Cache Adapter (Twitter/X-style materialized feeds)
 * Drop-in production target: Redis Cluster + Postgres JSONB worker materialization
 */
export interface FeedCacheStoreAdapter {
  readonly adapterName: 'Redis / Postgres Pre-Computed Feed Cache';
  readUserFeedBucket(
    anonUserId: string,
    bucket: FeedBucketKey
  ): CachedFeedResponse<PreComputedFeedPayload>;
  readSharedGlobalChartCache(): CachedFeedResponse<GlobalChartCachePayload>;
  triggerAsyncWorkerRefresh(
    anonUserId: string,
    bucket: FeedBucketKey
  ): Promise<{ bucket: FeedBucketKey; refreshedAt: string; workerDurationMs: number }>;
  purgeLocalCache(anonUserId: string): void;
}

/**
 * Zero-PII Analytics & Retention Telemetry Adapter
 * Drop-in production target: PostHog JS / Node SDK with distinct_id = anon_user_id and person_profiles = 'never'
 */
export interface AnalyticsTelemetryAdapter {
  readonly adapterName: 'PostHog Zero-PII Telemetry';
  capture(event: TelemetryEvent, consentEnabled: boolean): { accepted: boolean; strippedPiiFields: string[] };
  getRecentEvents(): TelemetryEvent[];
  clearTelemetry(): void;
}

export interface PlatformAdapterRegistry {
  apple_music: AppleMusicKitAdapter;
  youtube_music: YouTubeMusicAdapter;
  feedCache: FeedCacheStoreAdapter;
  telemetry: AnalyticsTelemetryAdapter;
}

export type ConnectedAdapterMap = Record<Platform, boolean>;
