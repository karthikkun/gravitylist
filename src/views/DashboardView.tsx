import React from 'react';
import {
  Clock,
  Cpu,
  Layers,
  Moon,
  Pause,
  Play,
  ShieldAlert,
  Sparkles,
  Sun,
  Sunset,
  Zap,
} from 'lucide-react';
import type {
  CachedFeedResponse,
  ConsentScopes,
  FeedBucketKey,
  PreComputedFeedPayload,
  SmartMix,
  Track,
} from '../types/gravity';
import { PlatformBadge } from '../components/PlatformBadge';

interface DashboardViewProps {
  feedResponse: CachedFeedResponse<PreComputedFeedPayload>;
  activeBucket: FeedBucketKey;
  onSelectBucket: (bucket: FeedBucketKey) => void;
  consent: ConsentScopes;
  habitLearningPaused: boolean;
  onEnableHabitTracking: () => void;
  onOpenConnections: () => void;
  tracksById: Record<string, Track>;
  currentTrackId: string;
  isPlaying: boolean;
  onPlayTrack: (track: Track, queueIds?: string[]) => void;
  onSaveMixToBoth: (trackIds: string[], mixTitle: string) => void;
}

const BUCKET_META: { key: FeedBucketKey; label: string; icon: React.FC<{ size?: number }> }[] = [
  { key: 'feed_morning', label: 'Morning', icon: Sun },
  { key: 'feed_afternoon', label: 'Afternoon', icon: Sunset },
  { key: 'feed_night', label: 'Night', icon: Moon },
];

export const DashboardView: React.FC<DashboardViewProps> = ({
  feedResponse,
  activeBucket,
  onSelectBucket,
  consent,
  habitLearningPaused,
  onEnableHabitTracking,
  onOpenConnections,
  tracksById,
  currentTrackId,
  isPlaying,
  onPlayTrack,
  onSaveMixToBoth,
}) => {
  const { payload, readLatencyMs } = feedResponse;
  const { heroPlaylist, smartMixes } = payload;
  const habitsActive = consent.listeningActivity && !habitLearningPaused;

  const heroTracks = heroPlaylist.trackIds.map((id) => tracksById[id]).filter(Boolean);

  const handlePlayMix = (mix: SmartMix) => {
    const isMixActive = mix.trackIds.includes(currentTrackId) && isPlaying;
    const first = tracksById[mix.trackIds[0]];
    const target = isMixActive ? (tracksById[currentTrackId] ?? first) : first;
    if (target) {
      onPlayTrack(target, mix.trackIds);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      {/* Pre-computed Time-of-Day Bucket Bar */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: 'var(--text-secondary)' }}>
            Most Relevant For You
          </h2>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div className="gl-segmented" role="tablist" aria-label="Pre-computed feed time bucket">
            {BUCKET_META.map((b) => {
              const Icon = b.icon;
              const active = activeBucket === b.key;
              return (
                <button
                  key={b.key}
                  id={`btn-bucket-${b.key}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`gl-seg-btn ${active ? 'is-active' : ''}`}
                  onClick={() => onSelectBucket(b.key)}
                >
                  <Icon size={13} />
                  <span>{b.label}</span>
                </button>
              );
            })}
          </div>

          <span
            className="gl-badge gl-badge-indigo mono tabular"
            title={`Materialized by ${payload.workerNode} • TTL ${payload.ttlSeconds}s`}
          >
            <Zap size={11} />
            <span>
              Served from Pre-Computed Feed Cache • {readLatencyMs.toFixed(1)}ms ({activeBucket})
            </span>
          </span>
        </div>
      </div>

      {/* Graceful Degradation Card if Habit Tracking is Unchecked or Paused */}
      {!habitsActive ? (
        <section className="gl-consent-nudge" aria-label="Listening history consent notice">
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: 10,
                background: 'var(--accent-indigo-soft)',
                border: '1px solid var(--accent-indigo-border)',
                color: '#a5b4fc',
                display: 'grid',
                placeItems: 'center',
                flexShrink: 0,
              }}
            >
              <ShieldAlert size={19} />
            </div>
            <div>
              <h3 style={{ margin: '0 0 4px', fontSize: 15.5, fontWeight: 650 }}>
                {habitLearningPaused
                  ? 'Habit learning is currently paused'
                  : 'Time-of-day mood mixes are turned off'}
              </h3>
              <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)', maxWidth: '64ch' }}>
                Enabling <strong>Listening Activity & Time-of-Day Habits</strong> unlocks personalized
                Morning, Afternoon, and Night relevance scoring powered by your pre-computed zero-PII
                feed cache. Your library playlists and transfers remain fully active either way.
              </p>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
            <button
              id="btn-nudge-enable-habits"
              type="button"
              className="gl-btn gl-btn-indigo gl-btn-sm"
              onClick={onEnableHabitTracking}
            >
              <Sparkles size={14} />
              <span>{habitLearningPaused ? 'Resume Habit Learning' : 'Enable Listening History'}</span>
            </button>
            <button
              type="button"
              className="gl-btn gl-btn-sm"
              onClick={onOpenConnections}
            >
              Privacy Controls
            </button>
          </div>
        </section>
      ) : (
        /* Hero Relevance Engine Card */
        <section className="gl-card gl-hero-card" aria-label="Hero Most Relevant Playlist">
          <div className="gl-hero-grid">
            <div className="gl-hero-cover-wrap">
              <img
                src={heroPlaylist.artwork}
                alt={`${heroPlaylist.title} cover art`}
                className="gl-hero-cover"
              />
              <div className="gl-hero-match-overlay">
                <span style={{ fontSize: 11, color: 'var(--text-secondary)', fontWeight: 550 }}>
                  Relevance Score
                </span>
                <span className="mono tabular" style={{ fontSize: 15, fontWeight: 700, color: '#ff6b81' }}>
                  {heroPlaylist.relevanceScore}%
                </span>
              </div>
            </div>

            <div style={{ minWidth: 0 }}>
              <div className="gl-hero-meta-row">
                <span className="gl-badge gl-badge-apple">
                  <Sparkles size={11} />
                  <span>#1 Most Relevant Right Now</span>
                </span>
                <span className="gl-badge gl-badge-neutral mono">
                  <Cpu size={11} />
                  <span>Served from Pre-Computed Feed Cache</span>
                </span>
                <span className="gl-badge gl-badge-neutral tabular">
                  <Clock size={11} />
                  <span>
                    {heroTracks.length} tracks • {heroPlaylist.totalDurationMin} min
                  </span>
                </span>
              </div>

              <h2 className="gl-hero-title">{heroPlaylist.title}</h2>
              <p className="gl-hero-subtitle">{heroPlaylist.subtitle}</p>

              {/* Transparent Weighted Relevance Score Banner */}
              <div className="gl-hero-score-banner">
                <span className="gl-score-value tabular">{heroPlaylist.relevanceScore}% Match</span>
                <span style={{ color: 'var(--text-muted)' }}>•</span>
                <span style={{ fontSize: 13, fontWeight: 550, color: 'var(--text-primary)' }}>
                  {heroPlaylist.contextSummary}
                </span>
                <span
                  className="mono"
                  style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--text-muted)' }}
                >
                  key: {payload.bucketKey}
                </span>
              </div>

              {/* 4 Weighted Scoring Factors */}
              <div className="gl-factors-grid">
                {heroPlaylist.factors.map((f) => (
                  <div key={f.label} className="gl-factor-chip">
                    <div className="gl-factor-head">
                      <span className="gl-factor-label">{f.label}</span>
                      <span className="gl-factor-pct tabular">{f.weightPct}%</span>
                    </div>
                    <div className="gl-factor-bar">
                      <div
                        className="gl-factor-bar-fill"
                        style={{ width: `${Math.min(100, f.weightPct * 2.2)}%` }}
                      />
                    </div>
                    <div className="gl-factor-note">{f.signalNote}</div>
                  </div>
                ))}
              </div>

              <div className="gl-hero-actions">
                <button
                  id="btn-hero-play"
                  type="button"
                  className="gl-btn gl-btn-primary"
                  onClick={() => heroTracks[0] && onPlayTrack(heroTracks[0], heroPlaylist.trackIds)}
                >
                  <Play size={15} fill="currentColor" />
                  <span>Play {heroPlaylist.timeOfDayLabel} Mix</span>
                </button>
                <button
                  id="btn-hero-save-both"
                  type="button"
                  className="gl-btn"
                  onClick={() => onSaveMixToBoth(heroPlaylist.trackIds, heroPlaylist.title)}
                >
                  <Layers size={15} />
                  <span>Save Mix to Both Platforms</span>
                </button>
              </div>
            </div>
          </div>

          {/* Clickable Quick Track Preview Strip */}
          <div className="gl-hero-tracks">
            {heroTracks.map((track) => {
              const active = currentTrackId === track.id;
              return (
                <button
                  key={track.id}
                  type="button"
                  className={`gl-mini-track-btn ${active ? 'is-playing' : ''}`}
                  onClick={() => onPlayTrack(track, heroPlaylist.trackIds)}
                >
                  <img src={track.artwork} alt="" className="gl-mini-track-art" />
                  <div className="gl-mini-track-info">
                    <div className="gl-mini-track-title">{track.title}</div>
                    <div className="gl-mini-track-artist">{track.artist}</div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <PlatformBadge platform={track.primaryPlatform} compact />
                    {active && isPlaying ? (
                      <Pause size={13} color="#ff6b81" />
                    ) : (
                      <Play size={13} color="#94a3b8" />
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Smart Activity Mixes Horizontal Grid */}
      <section aria-label="Smart Activity Mixes">
        <div className="gl-section-head">
          <div>
            <h2 className="gl-section-title">Smart Activity Mixes</h2>
            <p className="gl-section-sub">
              {habitsActive
                ? 'Auto-generated from consented 7-day listening velocity, completion rates, and cross-platform ISRCs'
                : 'Cross-platform library mixes (personalized time-of-day weighting paused)'}
            </p>
          </div>
          <span className="gl-badge gl-badge-neutral mono tabular">
            {smartMixes.length} pre-computed mixes
          </span>
        </div>

        <div className="gl-mixes-grid">
          {smartMixes.map((mix) => {
            const isMixActive = mix.trackIds.includes(currentTrackId) && isPlaying;
            return (
              <article key={mix.id} className="gl-mix-card">
                <div className="gl-mix-art-wrap">
                  <img src={mix.artwork} alt={`${mix.title} artwork`} className="gl-mix-art" />
                  <button
                    type="button"
                    className="gl-mix-play-fab"
                    onClick={() => handlePlayMix(mix)}
                    aria-label={`Play ${mix.title}`}
                  >
                    {isMixActive ? (
                      <Pause size={16} fill="currentColor" />
                    ) : (
                      <Play size={16} fill="currentColor" style={{ marginLeft: 2 }} />
                    )}
                  </button>
                </div>

                <div>
                  <span className="gl-badge gl-badge-indigo">{mix.badge}</span>
                </div>
                <h3 className="gl-mix-title">{mix.title}</h3>
                <p className="gl-mix-desc">{mix.subtitle}</p>

                <div className="gl-mix-ratio-bar" title={`Apple Music ${mix.platformMix.appleMusicPct}% / YouTube Music ${mix.platformMix.youtubeMusicPct}%`}>
                  <div
                    className="gl-mix-ratio-am"
                    style={{ width: `${mix.platformMix.appleMusicPct}%` }}
                  />
                  <div
                    className="gl-mix-ratio-ytm"
                    style={{ width: `${mix.platformMix.youtubeMusicPct}%` }}
                  />
                </div>
                <div className="gl-mix-foot tabular">
                  <span>
                    AM {mix.platformMix.appleMusicPct}% · YTM {mix.platformMix.youtubeMusicPct}%
                  </span>
                  <span>{mix.avgCompletionPct}% finish</span>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
};
