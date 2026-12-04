import type {
  FunnelStepMetric,
  Track,
  TransferOptions,
  UnifiedChartEntry,
  UserPlaylist,
} from '../types/gravity';

export interface RankedChartRow {
  entry: UnifiedChartEntry;
  track: Track;
  compositeScore: number;
  currentRank: number;
  movement: 'NEW' | number;
  scoreBarPct: number;
}

export type TransferDestinationMode = 'apple_music' | 'youtube_music' | 'merged_new';

export interface TransferSummary {
  totalScanned: number;
  readyCount: number;
  dupesSkipped: number;
  isrcDupes: number;
  fuzzyDupes: number;
  explicitSkipped: number;
  isrcExactPct: number;
}

interface FunnelStepDefinition {
  readonly id: string;
  readonly stepNumber: number;
  readonly label: string;
  readonly criteria: string;
}

const FUNNEL_STEP_DEFINITIONS: readonly [
  FunnelStepDefinition,
  FunnelStepDefinition,
  FunnelStepDefinition,
  FunnelStepDefinition,
  FunnelStepDefinition,
] = [
  {
    id: 'step_surfaced',
    stepNumber: 1,
    label: 'Surfaced / Discovered',
    criteria: 'Impression in Home Feed or Unified Charts',
  },
  {
    id: 'step_sampled',
    stepNumber: 2,
    label: 'Sampled (>30s Played)',
    criteria: 'Active playback past 30-second skip threshold',
  },
  {
    id: 'step_completed',
    stepNumber: 3,
    label: 'Completed (>80% Played)',
    criteria: 'Listened through ≥80% of track duration',
  },
  {
    id: 'step_replayed',
    stepNumber: 4,
    label: 'Replayed (2+ Listens in 7 Days)',
    criteria: 'Organic repeat listen within 7-day window',
  },
  {
    id: 'step_retained',
    stepNumber: 5,
    label: 'Retained (Saved to Library)',
    criteria: 'Saved to Apple Music, YouTube Music, or Both',
  },
];

/**
 * Deterministic unified chart scoring and re-ranking from the shared global chart cache.
 * Platform weights sum to 100% and dual-charting tracks receive `dualBoostMultiplier`.
 */
export function computeUnifiedChartRankings(
  entries: UnifiedChartEntry[],
  tracksById: Record<string, Track>,
  appleWeightPct: number,
  dualBoostMultiplier: number
): RankedChartRow[] {
  const clampedAppleWeight = Math.min(100, Math.max(0, appleWeightPct));
  const amWeight = clampedAppleWeight / 100;
  const ytmWeight = (100 - clampedAppleWeight) / 100;

  const scored: Array<{ entry: UnifiedChartEntry; track: Track; compositeScore: number }> = [];

  for (const entry of entries) {
    const track = tracksById[entry.trackId];
    if (!track) continue;

    // Convert platform chart rank (1..25) into normalized 0..100 points; non-charting = 0
    const amPoints = entry.appleMusicRank ? Math.max(10, 104 - entry.appleMusicRank * 4.1) : 0;
    const ytmPoints = entry.youtubeMusicRank
      ? Math.max(10, 104 - entry.youtubeMusicRank * 4.1)
      : 0;

    const baseWeighted = amPoints * amWeight + ytmPoints * ytmWeight;
    const boostedScore = entry.dualCharting ? baseWeighted * dualBoostMultiplier : baseWeighted;

    scored.push({
      entry,
      track,
      compositeScore: Number(boostedScore.toFixed(1)),
    });
  }

  scored.sort((a, b) => {
    if (b.compositeScore !== a.compositeScore) {
      return b.compositeScore - a.compositeScore;
    }
    return a.entry.trackId.localeCompare(b.entry.trackId);
  });

  const maxScore = scored[0]?.compositeScore || 100;

  return scored.map((item, idx) => {
    const currentRank = idx + 1;
    const movement: 'NEW' | number =
      item.entry.prevUnifiedRank === null ? 'NEW' : item.entry.prevUnifiedRank - currentRank;

    return {
      entry: item.entry,
      track: item.track,
      compositeScore: item.compositeScore,
      currentRank,
      movement,
      scoreBarPct: maxScore > 0 ? Math.round((item.compositeScore / maxScore) * 100) : 0,
    };
  });
}

/**
 * Deterministic playlist transfer summary across ISRC deduplication, fuzzy matching,
 * explicit/clean guardrails, and optional cross-platform playlist merge mode.
 */
export function computeTransferSummary(
  sourcePlaylist: UserPlaylist,
  options: TransferOptions,
  destinationMode: TransferDestinationMode,
  partnerPlaylist?: UserPlaylist
): TransferSummary {
  const base = sourcePlaylist.catalogStats.baseTracks;
  const isrcDupes = options.removeDuplicates ? sourcePlaylist.catalogStats.duplicateIsrcCount : 0;
  const fuzzyDupes = options.removeDuplicates ? sourcePlaylist.catalogStats.duplicateFuzzyCount : 0;
  const dupesSkipped = isrcDupes + fuzzyDupes;
  const explicitSkipped = options.skipExplicitMismatches
    ? sourcePlaylist.catalogStats.explicitMismatchCount
    : 0;

  const partnerExtra =
    destinationMode === 'merged_new' && partnerPlaylist
      ? Math.max(0, partnerPlaylist.catalogStats.baseTracks - 18)
      : 0;

  const totalScanned = base + partnerExtra;
  const readyCount = Math.max(1, base + partnerExtra - dupesSkipped - explicitSkipped);

  return {
    totalScanned,
    readyCount,
    dupesSkipped,
    isrcDupes,
    fuzzyDupes,
    explicitSkipped,
    isrcExactPct: 93.4,
  };
}

/**
 * Computes PostHog-style 5-step retention funnel metrics from raw step counts.
 * Step 1 is always the 100% baseline with 0% drop-off; Steps 2–5 guarantee
 * `stepConversionPct + dropOffPct === 100` (within 0.1 rounding precision).
 */
export function computeFunnelSteps(
  rawCounts: readonly [number, number, number, number, number]
): FunnelStepMetric[] {
  const initialCount = rawCounts[0];

  return FUNNEL_STEP_DEFINITIONS.map((def, idx) => {
    const count = Math.max(0, rawCounts[idx]);

    if (idx === 0) {
      return {
        id: def.id,
        stepNumber: def.stepNumber,
        label: def.label,
        criteria: def.criteria,
        count,
        pctOfInitial: 100,
        stepConversionPct: 100,
        dropOffPct: 0,
      };
    }

    const prevCount = Math.max(0, rawCounts[idx - 1]);
    const pctOfInitial =
      initialCount > 0 ? Number(Math.min(100, (count / initialCount) * 100).toFixed(1)) : 0;
    const stepConversionPct =
      prevCount > 0 ? Number(Math.min(100, (count / prevCount) * 100).toFixed(1)) : 0;
    const dropOffPct = Number(Math.max(0, 100 - stepConversionPct).toFixed(1));

    return {
      id: def.id,
      stepNumber: def.stepNumber,
      label: def.label,
      criteria: def.criteria,
      count,
      pctOfInitial,
      stepConversionPct,
      dropOffPct,
    };
  });
}
