export type Platform = 'apple_music' | 'youtube_music';
export type PlatformFilter = 'all' | Platform;
export type FeedBucketKey = 'feed_morning' | 'feed_afternoon' | 'feed_night';
export type NavTab = 'dashboard' | 'charts' | 'transfer' | 'stats' | 'connections';

export interface ConsentScopes {
  /** Required scope: enables cross-platform playlist viewing and transfers */
  libraryAccess: boolean;
  /** Optional scope: unlocks time-of-day mood mixes and personalized relevance scoring */
  listeningActivity: boolean;
  /** Optional scope: powers Stats for Nerds PostHog funnel & skip-velocity insights */
  telemetryAnalytics: boolean;
}

export interface PlatformConnectionState {
  platform: Platform;
  connected: boolean;
  connectedAt: string | null;
  adapterLabel: string;
  scopeSummary: string[];
  tokenHealth: 'active' | 'disconnected';
  libraryTrackCount: number;
  playlistCount: number;
}

export interface Track {
  id: string;
  isrc: string;
  title: string;
  artist: string;
  album: string;
  genre: string;
  durationSec: number;
  explicit: boolean;
  artwork: string;
  accentColor: string;
  platforms: Platform[];
  primaryPlatform: Platform;
  appleMusicId?: string;
  youtubeMusicId?: string;
  isrcMatchConfidence: number; // 0.0 - 1.0
  playCount7d: number;
  completionRate: number; // 0 - 100
  avgSkipSec: number | null; // null if rarely skipped
  savedAppleMusic: boolean;
  savedYouTubeMusic: boolean;
}

export interface RelevanceBreakdownFactor {
  label: string;
  weightPct: number;
  signalNote: string;
}

export interface SmartMix {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  artwork: string;
  trackIds: string[];
  platformMix: {
    appleMusicPct: number;
    youtubeMusicPct: number;
  };
  matchReason: string;
  avgCompletionPct: number;
}

export interface HeroPlaylist {
  id: string;
  bucketKey: FeedBucketKey;
  timeOfDayLabel: 'Morning' | 'Afternoon' | 'Night';
  title: string;
  subtitle: string;
  artwork: string;
  relevanceScore: number; // e.g., 94
  contextSummary: string; // e.g., "Based on your Afternoon Listening Habits"
  factors: RelevanceBreakdownFactor[];
  trackIds: string[];
  totalDurationMin: number;
}

export interface PreComputedFeedPayload {
  bucketKey: FeedBucketKey;
  anonUserId: string;
  computedAt: string;
  ttlSeconds: number;
  workerNode: string;
  payloadSizeKb: number;
  heroPlaylist: HeroPlaylist;
  smartMixes: SmartMix[];
}

export interface CachedFeedResponse<T> {
  payload: T;
  cacheHit: boolean;
  readLatencyMs: number;
  cacheKey: string;
  source: 'precomputed_feed_cache' | 'shared_global_chart_cache';
}

export interface UnifiedChartEntry {
  trackId: string;
  appleMusicRank: number | null; // 1..100 or null if not charting
  youtubeMusicRank: number | null; // 1..100 or null if not charting
  prevUnifiedRank: number | null; // null = NEW
  dualCharting: boolean;
  weeklyStreamsDeltaPct: number;
}

export interface GlobalChartCachePayload {
  cacheKey: 'shared_global_chart_cache';
  computedAt: string;
  ttlSeconds: number;
  workerNode: string;
  payloadSizeKb: number;
  entries: UnifiedChartEntry[];
}

export interface UserPlaylist {
  id: string;
  name: string;
  platform: Platform;
  description: string;
  artwork: string;
  totalTrackCount: number;
  totalDurationMin: number;
  updatedLabel: string;
  /** Sample detailed tracks used for real deterministic ISRC / fuzzy dedupe preview */
  sampleTracks: TransferTrackItem[];
  /** Aggregate counts so realistic large playlists (e.g. 154 tracks -> 142 ready / 12 duplicates) work cleanly */
  catalogStats: {
    baseTracks: number;
    duplicateIsrcCount: number;
    duplicateFuzzyCount: number;
    explicitMismatchCount: number;
  };
}

export interface TransferTrackItem {
  id: string;
  isrc: string;
  title: string;
  artist: string;
  durationSec: number;
  explicit: boolean;
  matchMethod: 'isrc_exact' | 'fuzzy_title_artist_duration' | 'unmatched';
  matchConfidence: number;
  isDuplicate: boolean;
  duplicateReason?: 'ISRC match in destination' | 'Normalized title + artist + duration match';
  isExplicitMismatch: boolean;
  artwork: string;
}

export interface TransferOptions {
  removeDuplicates: boolean;
  skipExplicitMismatches: boolean;
  preserveOriginalOrder: boolean;
}

export type FunnelSourceFilter = 'all' | 'recommendations' | 'custom_charts';

export interface FunnelStepMetric {
  id: string;
  stepNumber: number;
  label: string;
  criteria: string;
  count: number;
  pctOfInitial: number;
  stepConversionPct: number;
  dropOffPct: number;
}

export interface CohortRow {
  cohortLabel: string;
  cohortDateRange: string;
  discoveredCount: number;
  /** Percentages for Week 0, Week 1, Week 2, Week 3, Week 4 (null if week hasn't elapsed yet) */
  weeks: (number | null)[];
}

export interface GenreSkipVelocity {
  genre: string;
  avgSecBeforeSkip: number;
  skipRatePct: number;
  sampleSize: number;
}

export interface TelemetryEvent {
  event_id: string;
  anon_user_id: string;
  event_type:
    | 'track_surfaced'
    | 'track_sampled_30s'
    | 'track_completed_80p'
    | 'track_replayed_7d'
    | 'track_retained_library'
    | 'track_skipped'
    | 'playlist_transfer_committed';
  timestamp: string;
  platform: Platform | 'both';
  source_surface: 'recommendations' | 'custom_charts' | 'transfer_workspace' | 'mini_player';
  feed_bucket: FeedBucketKey | 'global_chart_cache';
  track_metadata: {
    track_id: string;
    title: string;
    artist: string;
    genre: string;
    isrc: string;
    isrc_match_confidence: number;
    duration_sec: number;
    listened_sec?: number;
  };
  privacy: {
    pii_stripped: true;
    consent_scope_verified: 'telemetryAnalytics' | 'libraryAccess';
    ephemeral_session_only: true;
  };
}
