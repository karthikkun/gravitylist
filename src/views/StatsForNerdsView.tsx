import React, { useMemo, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Clock,
  Filter,
  RotateCcw,
  ShieldCheck,
  ShieldOff,
  Sparkles,
} from 'lucide-react';
import { computeFunnelSteps } from '../architecture/calculations';
import { PlatformBadge } from '../components/PlatformBadge';
import {
  FUNNEL_DATASET,
  GENRE_SKIP_VELOCITY,
  PLATFORM_SPLIT_METRICS,
  WEEKLY_COHORT_GRID,
} from '../data/mockCatalog';
import type {
  ConsentScopes,
  FunnelSourceFilter,
  PlatformFilter,
  TelemetryEvent,
} from '../types/gravity';

export interface StatsForNerdsViewProps {
  consent: ConsentScopes;
  anonUserId: string;
  telemetryEvents: TelemetryEvent[];
  /** Number of live session `Save to Both` events to add onto Funnel Step 5 in real time */
  liveRetainedDelta: number;
  /** Live session skips captured from MiniPlayer to reflect in telemetry badge */
  liveSkipCount: number;
  onEnableTelemetry: () => void;
  onOpenConnections: () => void;
  onRestoreDemoTelemetry: () => void;
}

type EventTypeFilter =
  | 'all'
  | 'track_retained_library'
  | 'track_completed_80p'
  | 'track_skipped'
  | 'track_sampled_30s';

const EVENT_TYPE_FILTERS: readonly { id: EventTypeFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'track_retained_library', label: 'Saved' },
  { id: 'track_completed_80p', label: 'Completed' },
  { id: 'track_skipped', label: 'Skipped' },
  { id: 'track_sampled_30s', label: 'Sampled' },
];

const SOURCE_FILTERS: readonly { id: FunnelSourceFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'recommendations', label: 'Recommendations' },
  { id: 'custom_charts', label: 'Custom Charts' },
];

const PLATFORM_FILTERS: readonly { id: PlatformFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'apple_music', label: 'Apple Music' },
  { id: 'youtube_music', label: 'YouTube Music' },
];

function getEventBadgeMeta(eventType: TelemetryEvent['event_type']): {
  label: string;
  className: string;
} {
  switch (eventType) {
    case 'track_retained_library':
      return { label: 'Saved to Library', className: 'gl-badge gl-badge-emerald' };
    case 'track_completed_80p':
      return { label: 'Completed >80%', className: 'gl-badge gl-badge-indigo' };
    case 'track_replayed_7d':
      return { label: 'Replayed 7d', className: 'gl-badge gl-badge-indigo' };
    case 'track_skipped':
      return { label: 'Early Skip', className: 'gl-badge gl-badge-amber' };
    case 'track_sampled_30s':
      return { label: 'Sampled >30s', className: 'gl-badge gl-badge-neutral' };
    case 'playlist_transfer_committed':
      return { label: 'Transfer Committed', className: 'gl-badge gl-badge-emerald' };
    default:
      return { label: 'Surfaced', className: 'gl-badge gl-badge-neutral' };
  }
}

function formatEventTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toISOString().replace('T', ' ').slice(5, 19) + 'Z';
  } catch {
    return iso;
  }
}

export const StatsForNerdsView: React.FC<StatsForNerdsViewProps> = ({
  consent,
  anonUserId,
  telemetryEvents,
  liveRetainedDelta,
  liveSkipCount,
  onEnableTelemetry,
  onOpenConnections,
  onRestoreDemoTelemetry,
}) => {
  const [sourceFilter, setSourceFilter] = useState<FunnelSourceFilter>('all');
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>('all');
  const [eventFilter, setEventFilter] = useState<EventTypeFilter>('all');
  const [expandedEventIds, setExpandedEventIds] = useState<Record<string, boolean>>(() => {
    const first = telemetryEvents[0];
    return first ? { [first.event_id]: true } : {};
  });

  const appliesLiveDelta = sourceFilter === 'all' || sourceFilter === 'recommendations';

  const funnelSteps = useMemo(() => {
    const base = FUNNEL_DATASET[`${sourceFilter}:${platformFilter}`];
    const retainedWithLive = appliesLiveDelta
      ? Math.min(base[3], base[4] + liveRetainedDelta)
      : base[4];
    const counts: readonly [number, number, number, number, number] = [
      base[0],
      base[1],
      base[2],
      base[3],
      retainedWithLive,
    ];
    return computeFunnelSteps(counts);
  }, [sourceFilter, platformFilter, liveRetainedDelta, appliesLiveDelta]);

  const overallRetentionPct = useMemo(() => {
    const base = FUNNEL_DATASET['all:all'];
    const retained = Math.min(base[3], base[4] + liveRetainedDelta);
    return ((retained / base[0]) * 100).toFixed(1);
  }, [liveRetainedDelta]);

  const weightedAvgSkipSec = useMemo(() => {
    const totals = GENRE_SKIP_VELOCITY.reduce(
      (acc, item) => ({
        weightedSec: acc.weightedSec + item.avgSecBeforeSkip * item.sampleSize,
        samples: acc.samples + item.sampleSize,
      }),
      { weightedSec: 0, samples: 0 }
    );
    return totals.samples > 0 ? (totals.weightedSec / totals.samples).toFixed(1) : '0.0';
  }, []);

  const totalHours30d =
    PLATFORM_SPLIT_METRICS.appleMusicHours30d + PLATFORM_SPLIT_METRICS.youtubeMusicHours30d;
  const amSplitPct = Number(
    ((PLATFORM_SPLIT_METRICS.appleMusicHours30d / totalHours30d) * 100).toFixed(1)
  );
  const ytmSplitPct = Number((100 - amSplitPct).toFixed(1));
  const maxDailyTotal = Math.max(
    ...PLATFORM_SPLIT_METRICS.dailyTrendHours.map((d) => d.am + d.ytm),
    1
  );
  const maxGenreSkipSec = Math.max(...GENRE_SKIP_VELOCITY.map((g) => g.avgSecBeforeSkip), 64);

  const filteredEvents = useMemo(() => {
    if (eventFilter === 'all') return telemetryEvents;
    return telemetryEvents.filter((evt) => evt.event_type === eventFilter);
  }, [telemetryEvents, eventFilter]);

  const toggleEventExpanded = (eventId: string) => {
    setExpandedEventIds((prev) => ({
      ...prev,
      [eventId]: !prev[eventId],
    }));
  };

  if (!consent.telemetryAnalytics) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 650 }}>
            Stats for Nerds • Music Telemetry
          </h2>
          <p style={{ margin: '2px 0 0', fontSize: 12.5, color: 'var(--text-secondary)' }}>
            PostHog-style retention funnels, weekly song cohorts, skip velocity, and Zero-PII JSON
            event streams.
          </p>
        </div>

        <section
          className="gl-consent-nudge"
          aria-label="Telemetry analytics consent gate"
          style={{
            borderColor: 'var(--accent-indigo-border)',
            background:
              'linear-gradient(135deg, rgba(99, 102, 241, 0.14), rgba(19, 26, 38, 0.96))',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
            <div
              style={{
                width: 42,
                height: 42,
                borderRadius: 11,
                background: 'var(--accent-indigo-soft)',
                border: '1px solid var(--accent-indigo-border)',
                color: '#a5b4fc',
                display: 'grid',
                placeItems: 'center',
                flexShrink: 0,
              }}
            >
              <ShieldOff size={20} />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h3 style={{ margin: 0, fontSize: 16, fontWeight: 650 }}>
                  Telemetry &amp; Retention Analytics is turned off
                </h3>
                <span className="gl-badge gl-badge-indigo">Consent-Gated</span>
              </div>
              <p
                style={{
                  margin: '6px 0 0',
                  fontSize: 13,
                  color: 'var(--text-secondary)',
                  maxWidth: '64ch',
                  lineHeight: 1.55,
                }}
              >
                GravityList respects your privacy preference and is not capturing playback funnels,
                skip velocity, or PostHog Zero-PII telemetry events. Enable optional telemetry to
                inspect live conversion metrics under your salted pseudonymous ID{' '}
                <code className="mono" style={{ color: 'var(--text-primary)' }}>
                  {anonUserId}
                </code>
                .
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexShrink: 0, flexWrap: 'wrap' }}>
            <button
              id="btn-enable-telemetry"
              type="button"
              className="gl-btn gl-btn-indigo"
              onClick={onEnableTelemetry}
            >
              <Activity size={15} />
              <span>Enable Telemetry &amp; Analytics</span>
            </button>
            <button type="button" className="gl-btn" onClick={onOpenConnections}>
              Manage in Connections
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* Header Row */}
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
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 650 }}>
            Stats for Nerds • PostHog-Style Music Analytics
          </h2>
          <p style={{ margin: '2px 0 0', fontSize: 12.5, color: 'var(--text-secondary)' }}>
            Deep discovery-to-library retention funnels, weekly song cohorts, skip velocity, and
            Zero-PII telemetry inspection.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className="gl-badge gl-badge-indigo mono">
            <Activity size={11} />
            <span>PostHog Zero-PII Sink</span>
          </span>
          <span className="gl-badge gl-badge-emerald mono">
            <ShieldCheck size={11} />
            <span>{anonUserId}</span>
          </span>
        </div>
      </div>

      {/* 4-Card KPI Strip */}
      <section className="gl-kpi-strip" aria-label="Key listening analytics metrics">
        <div className="gl-kpi-card">
          <div className="gl-kpi-label">Discovery → Library Retention</div>
          <div className="gl-kpi-value tabular" style={{ color: '#a5b4fc' }}>
            {overallRetentionPct}%
          </div>
          <div className="gl-kpi-sub">
            {liveRetainedDelta > 0 ? (
              <span style={{ color: '#34d399', fontWeight: 600 }}>
                +{liveRetainedDelta} live session save{liveRetainedDelta === 1 ? '' : 's'}
              </span>
            ) : (
              '219 of 1,240 surfaced tracks saved'
            )}
          </div>
        </div>

        <div className="gl-kpi-card">
          <div className="gl-kpi-label">30-Day Unified Listening</div>
          <div className="gl-kpi-value tabular">{totalHours30d.toFixed(1)} hrs</div>
          <div className="gl-kpi-sub tabular">
            AM {PLATFORM_SPLIT_METRICS.appleMusicHours30d}h · YTM{' '}
            {PLATFORM_SPLIT_METRICS.youtubeMusicHours30d}h
          </div>
        </div>

        <div className="gl-kpi-card">
          <div className="gl-kpi-label">Avg Skip Velocity</div>
          <div className="gl-kpi-value tabular">{weightedAvgSkipSec}s</div>
          <div className="gl-kpi-sub tabular">
            Weighted across 5 genres
            {liveSkipCount > 0 ? ` • ${liveSkipCount} live skip${liveSkipCount === 1 ? '' : 's'}` : ''}
          </div>
        </div>

        <div className="gl-kpi-card">
          <div className="gl-kpi-label">Zero-PII Events Captured</div>
          <div className="gl-kpi-value tabular">{telemetryEvents.length}</div>
          <div className="gl-kpi-sub mono" style={{ color: '#34d399', fontSize: 11.5 }}>
            pii_stripped: true
          </div>
        </div>
      </section>

      {/* Interactive 5-Step Music Retention Funnel */}
      <section className="gl-card gl-card-pad" aria-label="Music retention funnel">
        <div className="gl-card-header">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h3 className="gl-card-title">5-Step Music Retention Funnel</h3>
              <span className="gl-badge gl-badge-indigo">Discovery → Library</span>
              {liveRetainedDelta > 0 && appliesLiveDelta && (
                <span className="gl-badge gl-badge-emerald mono tabular">
                  +{liveRetainedDelta} live saved
                </span>
              )}
            </div>
            <p className="gl-card-desc">
              Filter conversion and step-to-step drop-off rates by discovery surface and streaming
              platform.
            </p>
          </div>

          <div className="gl-funnel-filters">
            <div className="gl-segmented" role="group" aria-label="Filter funnel by source">
              {SOURCE_FILTERS.map((src) => (
                <button
                  key={src.id}
                  id={`btn-funnel-src-${src.id}`}
                  type="button"
                  className={`gl-seg-btn ${sourceFilter === src.id ? 'is-active' : ''}`}
                  onClick={() => setSourceFilter(src.id)}
                >
                  {src.label}
                </button>
              ))}
            </div>

            <div className="gl-segmented" role="group" aria-label="Filter funnel by platform">
              {PLATFORM_FILTERS.map((plat) => (
                <button
                  key={plat.id}
                  id={`btn-funnel-plat-${plat.id}`}
                  type="button"
                  className={`gl-seg-btn ${platformFilter === plat.id ? 'is-active' : ''}`}
                  onClick={() => setPlatformFilter(plat.id)}
                >
                  {plat.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="gl-funnel-grid">
          {funnelSteps.map((step) => {
            const isStep5Live = step.stepNumber === 5 && liveRetainedDelta > 0 && appliesLiveDelta;
            return (
              <div key={step.id} className="gl-funnel-col">
                <div className="gl-funnel-bar-stage">
                  <div className="gl-funnel-pct-tag tabular">{step.pctOfInitial.toFixed(1)}%</div>
                  <div className="gl-funnel-count-tag tabular">
                    {step.count.toLocaleString()} tracks
                  </div>
                  {isStep5Live && (
                    <span
                      className="gl-badge gl-badge-indigo mono tabular"
                      style={{
                        position: 'absolute',
                        top: 10,
                        right: 10,
                        fontSize: 10,
                        padding: '2px 6px',
                      }}
                    >
                      +{liveRetainedDelta} live
                    </span>
                  )}
                  <div
                    className="gl-funnel-bar-fill"
                    style={{ height: `${Math.max(8, step.pctOfInitial)}%` }}
                  />
                </div>

                <div>
                  <div style={{ fontSize: 12.5, fontWeight: 650, color: 'var(--text-primary)' }}>
                    {step.stepNumber}. {step.label}
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                    {step.criteria}
                  </div>
                </div>

                <div className="gl-funnel-dropoff tabular">
                  {step.stepNumber === 1 ? (
                    <>
                      <span style={{ color: 'var(--text-secondary)' }}>Baseline</span>
                      <span className="mono" style={{ color: '#a5b4fc', fontWeight: 600 }}>
                        100%
                      </span>
                    </>
                  ) : (
                    <>
                      <span style={{ color: '#34d399', fontWeight: 600 }}>
                        {step.stepConversionPct.toFixed(1)}% conv
                      </span>
                      <span style={{ color: '#fbbf24' }}>-{step.dropOffPct.toFixed(1)}% drop</span>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Weekly Song Retention Cohort Grid */}
      <section className="gl-card gl-card-pad" aria-label="Weekly song retention cohort grid">
        <div className="gl-card-header">
          <div>
            <h3 className="gl-card-title">Weekly Song Retention Cohort Grid (Week 0 – Week 4)</h3>
            <p className="gl-card-desc">
              Percentage of newly discovered tracks still replayed in subsequent weeks. Hover any
              cell for exact track counts.
            </p>
          </div>
          <span className="gl-badge gl-badge-indigo mono">6 Weekly Cohorts</span>
        </div>

        <div className="gl-table-wrap">
          <table className="gl-cohort-table">
            <thead>
              <tr>
                <th>Cohort</th>
                <th>Discovered</th>
                <th>Week 0</th>
                <th>Week 1</th>
                <th>Week 2</th>
                <th>Week 3</th>
                <th>Week 4</th>
              </tr>
            </thead>
            <tbody>
              {WEEKLY_COHORT_GRID.map((row) => (
                <tr key={row.cohortLabel}>
                  <td>
                    <div style={{ fontWeight: 600, fontSize: 12.5 }}>{row.cohortLabel}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      {row.cohortDateRange}
                    </div>
                  </td>
                  <td
                    className="mono tabular"
                    style={{
                      textAlign: 'center',
                      fontSize: 12.5,
                      color: 'var(--text-secondary)',
                      fontWeight: 600,
                    }}
                  >
                    {row.discoveredCount}
                  </td>
                  {row.weeks.map((val, weekIdx) => {
                    if (val === null) {
                      return (
                        <td key={weekIdx}>
                          <div className="gl-cohort-cell is-empty" title="Week has not elapsed yet">
                            —
                          </div>
                        </td>
                      );
                    }
                    const retainedSongs = Math.round((val / 100) * row.discoveredCount);
                    const alpha = (0.14 + (val / 100) * 0.74).toFixed(2);
                    return (
                      <td key={weekIdx}>
                        <div
                          className="gl-cohort-cell tabular"
                          style={{
                            background: `rgba(99, 102, 241, ${alpha})`,
                            color: val >= 45 ? '#f8fafc' : '#cbd5e1',
                          }}
                          title={`${retainedSongs} of ${row.discoveredCount} tracks retained in Week ${weekIdx} (${row.cohortDateRange})`}
                        >
                          {val}%
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Two-Column Geek Panels: Platform Split + Skip Velocity by Genre */}
      <div className="gl-two-col">
        {/* Left: Platform Split Metrics */}
        <section className="gl-card gl-card-pad" aria-label="Platform split metrics">
          <div className="gl-card-header">
            <div>
              <h3 className="gl-card-title">Platform Split Metrics</h3>
              <p className="gl-card-desc">
                Apple Music vs. YouTube Music listening balance &amp; 7-day stacked trend
              </p>
            </div>
            <Sparkles size={15} color="#818cf8" />
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: 12.5,
              fontWeight: 600,
              marginBottom: 8,
            }}
            className="tabular"
          >
            <span style={{ color: '#ff6b81' }}>
              Apple Music · {amSplitPct}% ({PLATFORM_SPLIT_METRICS.appleMusicHours30d}h)
            </span>
            <span style={{ color: '#ff8469' }}>
              YouTube Music · {ytmSplitPct}% ({PLATFORM_SPLIT_METRICS.youtubeMusicHours30d}h)
            </span>
          </div>

          <div className="gl-split-bar" role="img" aria-label={`Apple Music ${amSplitPct}% vs YouTube Music ${ytmSplitPct}%`}>
            <div style={{ width: `${amSplitPct}%`, background: 'var(--accent-apple)' }} />
            <div style={{ width: `${ytmSplitPct}%`, background: 'var(--accent-ytm)' }} />
          </div>

          <div className="gl-split-stats">
            <div className="gl-split-stat-chip">
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Avg Session Length</div>
              <div className="tabular" style={{ fontSize: 14, fontWeight: 650, marginTop: 3 }}>
                <span style={{ color: '#ff6b81' }}>
                  {PLATFORM_SPLIT_METRICS.appleMusicAvgSessionMin}m
                </span>{' '}
                <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>AM</span> ·{' '}
                <span style={{ color: '#ff8469' }}>
                  {PLATFORM_SPLIT_METRICS.youtubeMusicAvgSessionMin}m
                </span>{' '}
                <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>YTM</span>
              </div>
            </div>
            <div className="gl-split-stat-chip">
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Stream Format Split</div>
              <div className="tabular" style={{ fontSize: 14, fontWeight: 650, marginTop: 3 }}>
                <span style={{ color: '#ff6b81' }}>
                  {PLATFORM_SPLIT_METRICS.appleMusicLosslessPct}%
                </span>{' '}
                <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>Lossless</span> ·{' '}
                <span style={{ color: '#ff8469' }}>
                  {PLATFORM_SPLIT_METRICS.youtubeMusicVideoMixPct}%
                </span>{' '}
                <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>Video Mix</span>
              </div>
            </div>
          </div>

          <div style={{ marginTop: 18 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 10,
                fontSize: 11.5,
                color: 'var(--text-muted)',
              }}
            >
              <span>7-Day Stacked Listening Hours</span>
              <span className="mono">AM (Crimson) / YTM (Coral)</span>
            </div>
            <div className="gl-day-bars">
              {PLATFORM_SPLIT_METRICS.dailyTrendHours.map((d) => {
                const total = d.am + d.ytm;
                const amHeightPct = Math.round((d.am / maxDailyTotal) * 100);
                const ytmHeightPct = Math.round((d.ytm / maxDailyTotal) * 100);
                return (
                  <div
                    key={d.day}
                    className="gl-day-col"
                    title={`${d.day}: ${total.toFixed(1)}h total (AM ${d.am}h + YTM ${d.ytm}h)`}
                  >
                    <div className="gl-day-stack">
                      <div
                        className="gl-day-seg-ytm"
                        style={{ height: `${ytmHeightPct}%` }}
                      />
                      <div
                        className="gl-day-seg-am"
                        style={{ height: `${amHeightPct}%` }}
                      />
                    </div>
                    <span className="gl-day-val mono tabular">{total.toFixed(1)}h</span>
                    <span className="gl-day-label">{d.day}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Right: Average Skip Velocity by Genre */}
        <section className="gl-card gl-card-pad" aria-label="Average skip velocity by genre">
          <div className="gl-card-header">
            <div>
              <h3 className="gl-card-title">Average Skip Velocity by Genre</h3>
              <p className="gl-card-desc">
                Mean seconds elapsed before a skip decision — higher bars indicate deeper listener
                patience
              </p>
            </div>
            <Clock size={15} color="#818cf8" />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {GENRE_SKIP_VELOCITY.map((row) => {
              const barPct = Math.round((row.avgSecBeforeSkip / maxGenreSkipSec) * 100);
              const isFastSkip = row.avgSecBeforeSkip < 30;
              return (
                <div key={row.genre} className="gl-skip-row">
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      marginBottom: 6,
                    }}
                  >
                    <span style={{ fontSize: 13, fontWeight: 600 }}>{row.genre}</span>
                    <div
                      className="mono tabular"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        fontSize: 11.5,
                      }}
                    >
                      <span
                        style={{
                          color: isFastSkip ? '#fbbf24' : '#a5b4fc',
                          fontWeight: 650,
                        }}
                      >
                        {row.avgSecBeforeSkip}s avg
                      </span>
                      <span style={{ color: 'var(--text-secondary)' }}>
                        {row.skipRatePct}% skip
                      </span>
                      <span style={{ color: 'var(--text-muted)' }}>n={row.sampleSize}</span>
                    </div>
                  </div>
                  <div className="gl-skip-bar-track">
                    <div
                      className={`gl-skip-bar-fill ${isFastSkip ? 'is-fast' : ''}`}
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Expandable Raw Track Telemetry Inspector */}
      <section className="gl-card gl-card-pad" aria-label="Raw track telemetry inspector">
        <div className="gl-card-header">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h3 className="gl-card-title">Raw Track Telemetry Inspector</h3>
              <span className="gl-badge gl-badge-indigo mono">{anonUserId}</span>
              <span className="gl-badge gl-badge-neutral mono tabular">
                {filteredEvents.length} / {telemetryEvents.length} events
              </span>
            </div>
            <p className="gl-card-desc">
              Click any captured event to inspect its verbatim Zero-PII JSON payload, ISRC match
              confidence, feed bucket, and ISO timestamp.
            </p>
          </div>

          <div
            className="gl-segmented"
            role="group"
            aria-label="Filter telemetry events by type"
            style={{ overflowX: 'auto', maxWidth: '100%' }}
          >
            {EVENT_TYPE_FILTERS.map((f) => (
              <button
                key={f.id}
                id={`btn-evt-filter-${f.id}`}
                type="button"
                className={`gl-seg-btn ${eventFilter === f.id ? 'is-active' : ''}`}
                onClick={() => setEventFilter(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {telemetryEvents.length === 0 ? (
          <div
            style={{
              padding: '28px 20px',
              borderRadius: 'var(--radius-md)',
              border: '1px dashed var(--border-default)',
              background: 'rgba(9, 13, 20, 0.45)',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <Filter size={20} color="#64748b" />
            <div style={{ fontSize: 14, fontWeight: 600 }}>No telemetry events in local store</div>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-secondary)', maxWidth: 460 }}>
              Local telemetry was cleared. Play/skip tracks or click Save to Both in the mini-player
              to emit fresh Zero-PII events, or restore the demo dataset below.
            </p>
            <button
              id="btn-stats-restore-telemetry"
              type="button"
              className="gl-btn gl-btn-indigo"
              onClick={onRestoreDemoTelemetry}
            >
              <RotateCcw size={14} />
              <span>Restore Demo Telemetry</span>
            </button>
          </div>
        ) : filteredEvents.length === 0 ? (
          <div
            style={{
              padding: '22px 16px',
              borderRadius: 'var(--radius-md)',
              border: '1px dashed var(--border-subtle)',
              textAlign: 'center',
              fontSize: 12.5,
              color: 'var(--text-secondary)',
            }}
          >
            No events match this filter yet. Select <strong>All</strong> or trigger a live action in
            the mini-player.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {filteredEvents.map((evt) => {
              const expanded = !!expandedEventIds[evt.event_id];
              const badge = getEventBadgeMeta(evt.event_type);
              return (
                <div key={evt.event_id} className="gl-event-row">
                  <button
                    type="button"
                    className="gl-event-summary"
                    onClick={() => toggleEventExpanded(evt.event_id)}
                    aria-expanded={expanded}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        flexWrap: 'wrap',
                        minWidth: 0,
                      }}
                    >
                      <span className={badge.className}>{badge.label}</span>
                      <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--text-primary)' }}>
                        {evt.track_metadata.title}
                      </span>
                      <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        {evt.track_metadata.artist}
                      </span>
                      {evt.platform === 'both' ? (
                        <span style={{ display: 'inline-flex', gap: 4 }}>
                          <PlatformBadge platform="apple_music" compact />
                          <PlatformBadge platform="youtube_music" compact />
                        </span>
                      ) : (
                        <PlatformBadge platform={evt.platform} compact />
                      )}
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        flexShrink: 0,
                        flexWrap: 'wrap',
                      }}
                    >
                      <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        {evt.track_metadata.isrc} (
                        {(evt.track_metadata.isrc_match_confidence * 100).toFixed(1)}%)
                      </span>
                      <span
                        className="mono tabular"
                        style={{ fontSize: 11, color: 'var(--text-secondary)' }}
                      >
                        {formatEventTime(evt.timestamp)}
                      </span>
                      <span style={{ color: 'var(--text-muted)', display: 'inline-flex' }}>
                        {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                      </span>
                    </div>
                  </button>

                  {expanded && (
                    <pre className="gl-json-pre">{JSON.stringify(evt, null, 2)}</pre>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
