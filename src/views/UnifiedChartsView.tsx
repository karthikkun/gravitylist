import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Flame, Play, Plus, Search, Sliders, Zap } from 'lucide-react';
import { computeUnifiedChartRankings } from '../architecture/calculations';
import type {
  CachedFeedResponse,
  GlobalChartCachePayload,
  Track,
  UserPlaylist,
} from '../types/gravity';
import { PlatformBadge } from '../components/PlatformBadge';

interface UnifiedChartsViewProps {
  chartCacheResponse: CachedFeedResponse<GlobalChartCachePayload>;
  tracksById: Record<string, Track>;
  playlists: UserPlaylist[];
  currentTrackId: string;
  onPlayTrack: (track: Track, queueIds?: string[]) => void;
  onAddTrackToPlaylist: (track: Track, playlistId: string) => void;
}

export const UnifiedChartsView: React.FC<UnifiedChartsViewProps> = ({
  chartCacheResponse,
  tracksById,
  playlists,
  currentTrackId,
  onPlayTrack,
  onAddTrackToPlaylist,
}) => {
  const [appleWeightPct, setAppleWeightPct] = useState<number>(50);
  const [dualBoostMultiplier, setDualBoostMultiplier] = useState<number>(1.35);
  const [genreFilter, setGenreFilter] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [pickerTrackId, setPickerTrackId] = useState<string | null>(null);
  const [recentlyAdded, setRecentlyAdded] = useState<Record<string, boolean>>({});
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      for (const timerId of timersRef.current) {
        window.clearTimeout(timerId);
      }
      timersRef.current = [];
    };
  }, []);

  const ytmWeightPct = 100 - appleWeightPct;

  const genres = useMemo(() => {
    const set = new Set<string>();
    chartCacheResponse.payload.entries.forEach((e) => {
      const t = tracksById[e.trackId];
      if (t) set.add(t.genre);
    });
    return ['All', ...Array.from(set)];
  }, [chartCacheResponse, tracksById]);

  useEffect(() => {
    if (!pickerTrackId) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPickerTrackId(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [pickerTrackId]);

  const rankedRows = useMemo(() => {
    const computed = computeUnifiedChartRankings(
      chartCacheResponse.payload.entries,
      tracksById,
      appleWeightPct,
      dualBoostMultiplier
    );

    return computed.filter((row) => {
      if (genreFilter !== 'All' && row.track.genre !== genreFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          row.track.title.toLowerCase().includes(q) ||
          row.track.artist.toLowerCase().includes(q) ||
          row.track.isrc.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [chartCacheResponse, tracksById, appleWeightPct, dualBoostMultiplier, genreFilter, searchQuery]);

  const queueIds = rankedRows.map((r) => r.track.id);

  const handleQuickAdd = (track: Track, playlistId: string) => {
    onAddTrackToPlaylist(track, playlistId);
    setPickerTrackId(null);
    setRecentlyAdded((prev) => ({ ...prev, [track.id]: true }));
    const timerId = window.setTimeout(() => {
      setRecentlyAdded((prev) => ({ ...prev, [track.id]: false }));
      timersRef.current = timersRef.current.filter((id) => id !== timerId);
    }, 2200);
    timersRef.current.push(timerId);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* Header & Cache Status */}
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
            Custom Unified Top Charts
          </h2>
          <p style={{ margin: '2px 0 0', fontSize: 12.5, color: 'var(--text-secondary)' }}>
            Merges Apple Music Top 100 & YouTube Music Charts from the shared global cache — re-rank
            instantly with custom platform weights.
          </p>
        </div>

        <span className="gl-badge gl-badge-indigo mono tabular">
          <Zap size={11} />
          <span>
            {chartCacheResponse.cacheKey} • {chartCacheResponse.readLatencyMs.toFixed(1)}ms read
          </span>
        </span>
      </div>

      {/* Custom Weighting Sliders Card */}
      <section className="gl-card gl-charts-controls" aria-label="Chart ranking weight controls">
        {/* Slider 1: Platform Split */}
        <div className="gl-slider-block">
          <div className="gl-slider-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Sliders size={15} color="#94a3b8" />
              <span style={{ fontWeight: 600, fontSize: 13.5 }}>Platform Weight Split</span>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="gl-btn gl-btn-sm"
                onClick={() => setAppleWeightPct(50)}
              >
                50 / 50
              </button>
              <button
                type="button"
                className="gl-btn gl-btn-sm"
                onClick={() => setAppleWeightPct(75)}
              >
                75 AM
              </button>
              <button
                type="button"
                className="gl-btn gl-btn-sm"
                onClick={() => setAppleWeightPct(25)}
              >
                75 YTM
              </button>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: 12.5,
              fontWeight: 600,
            }}
            className="tabular"
          >
            <span style={{ color: '#ff6b81' }}>{appleWeightPct}% Apple Music Top 100</span>
            <span style={{ color: '#ff8469' }}>{ytmWeightPct}% YouTube Music Charts</span>
          </div>

          <input
            id="slider-platform-weight"
            type="range"
            min={0}
            max={100}
            step={5}
            value={appleWeightPct}
            onChange={(e) => setAppleWeightPct(Number(e.target.value))}
            className="gl-slider"
            aria-label="Apple Music vs YouTube Music chart weight"
          />

          <div className="gl-weight-bar">
            <div style={{ width: `${appleWeightPct}%`, background: 'var(--accent-apple)' }} />
            <div style={{ width: `${ytmWeightPct}%`, background: 'var(--accent-ytm)' }} />
          </div>
        </div>

        {/* Slider 2: Dual-Chart Boost Multiplier */}
        <div className="gl-slider-block">
          <div className="gl-slider-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Flame size={15} color="#818cf8" />
              <span style={{ fontWeight: 600, fontSize: 13.5 }}>Dual-Chart Boost Multiplier</span>
            </div>
            <span className="gl-badge gl-badge-indigo mono tabular">
              {dualBoostMultiplier.toFixed(2)}x boost
            </span>
          </div>

          <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)' }}>
            Amplifies tracks simultaneously charting on both Apple Music and YouTube Music (matched
            by ISRC).
          </p>

          <input
            id="slider-dual-boost"
            type="range"
            min={1.0}
            max={2.0}
            step={0.05}
            value={dualBoostMultiplier}
            onChange={(e) => setDualBoostMultiplier(Number(e.target.value))}
            className="gl-slider is-indigo"
            aria-label="Dual-chart boost multiplier"
          />

          <div
            style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-muted)' }}
            className="mono"
          >
            <span>1.00x (Neutral)</span>
            <span>1.50x (Crossover Bias)</span>
            <span>2.00x (Dual-Only Peak)</span>
          </div>
        </div>
      </section>

      {/* Filter & Search Bar */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <div className="gl-segmented" style={{ overflowX: 'auto', maxWidth: '100%' }}>
          {genres.map((g) => (
            <button
              key={g}
              type="button"
              className={`gl-seg-btn ${genreFilter === g ? 'is-active' : ''}`}
              onClick={() => setGenreFilter(g)}
            >
              {g}
            </button>
          ))}
        </div>

        <div style={{ position: 'relative', minWidth: 230, flex: '0 1 280px' }}>
          <Search
            size={14}
            color="#64748b"
            style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)' }}
          />
          <input
            id="input-chart-search"
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter track, artist, or ISRC…"
            className="gl-input"
            style={{ paddingLeft: 32 }}
          />
        </div>
      </div>

      {/* Master Unified Chart Table */}
      <section className="gl-card" aria-label="Unified Top Chart standings">
        <div className="gl-table-wrap">
          <table className="gl-table">
            <thead>
              <tr>
                <th style={{ width: 92 }}>Rank</th>
                <th>Track</th>
                <th>Source Charts</th>
                <th>Weighted Score</th>
                <th style={{ textAlign: 'right' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {rankedRows.map((row, idx) => {
                const { track, entry, currentRank, movement, compositeScore, scoreBarPct } = row;
                const isNowPlaying = currentTrackId === track.id;
                const isAdded = !!recentlyAdded[track.id];
                const flipPopoverUp = rankedRows.length > 3 && idx >= rankedRows.length - 3;

                return (
                  <tr key={track.id} style={isNowPlaying ? { background: 'rgba(250,45,72,0.06)' } : undefined}>
                    <td>
                      <div className="gl-rank-cell tabular">
                        <span className="gl-rank-num">{currentRank}</span>
                        {movement === 'NEW' ? (
                          <span className="gl-rank-delta is-new">NEW</span>
                        ) : movement > 0 ? (
                          <span className="gl-rank-delta is-up">▲ {movement}</span>
                        ) : movement < 0 ? (
                          <span className="gl-rank-delta is-down">▼ {Math.abs(movement)}</span>
                        ) : (
                          <span className="gl-rank-delta is-flat">—</span>
                        )}
                      </div>
                    </td>

                    <td>
                      <div className="gl-track-cell">
                        <button
                          type="button"
                          onClick={() => onPlayTrack(track, queueIds)}
                          style={{
                            border: 'none',
                            padding: 0,
                            background: 'transparent',
                            position: 'relative',
                            display: 'block',
                          }}
                          title={`Play ${track.title}`}
                        >
                          <img src={track.artwork} alt="" className="gl-track-thumb" />
                        </button>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span style={{ fontWeight: 600, fontSize: 13.5 }}>{track.title}</span>
                            {entry.dualCharting && (
                              <span className="gl-badge gl-badge-indigo" style={{ fontSize: 10, padding: '1px 6px' }}>
                                Dual Chart
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 1 }}>
                            {track.artist} · <span style={{ color: 'var(--text-muted)' }}>{track.genre}</span>
                          </div>
                        </div>
                      </div>
                    </td>

                    <td>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {entry.appleMusicRank !== null && (
                          <PlatformBadge
                            platform="apple_music"
                            labelOverride={`AM #${entry.appleMusicRank}`}
                          />
                        )}
                        {entry.youtubeMusicRank !== null && (
                          <PlatformBadge
                            platform="youtube_music"
                            labelOverride={`YTM #${entry.youtubeMusicRank}`}
                          />
                        )}
                      </div>
                    </td>

                    <td>
                      <div className="gl-score-meter tabular">
                        <div className="gl-score-track">
                          <div className="gl-score-fill" style={{ width: `${scoreBarPct}%` }} />
                        </div>
                        <span className="mono" style={{ fontSize: 12, fontWeight: 600 }}>
                          {compositeScore.toFixed(1)}
                        </span>
                      </div>
                    </td>

                    <td style={{ textAlign: 'right', position: 'relative' }}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <button
                          type="button"
                          className="gl-btn gl-btn-ghost gl-icon-btn"
                          onClick={() => onPlayTrack(track, queueIds)}
                          aria-label={`Play ${track.title}`}
                        >
                          <Play size={14} />
                        </button>
                        <button
                          type="button"
                          className="gl-btn gl-btn-sm"
                          style={
                            isAdded
                              ? {
                                  borderColor: 'rgba(16, 185, 129, 0.4)',
                                  background: 'var(--accent-emerald-soft)',
                                }
                              : undefined
                          }
                          onClick={() =>
                            setPickerTrackId((prev) => (prev === track.id ? null : track.id))
                          }
                        >
                          {isAdded ? (
                            <>
                              <Check size={13} color="#34d399" />
                              <span>Added</span>
                            </>
                          ) : (
                            <>
                              <Plus size={13} />
                              <span>Add to Playlist</span>
                            </>
                          )}
                        </button>
                      </div>

                      {pickerTrackId === track.id && (
                        <div
                          className={`gl-picker-menu ${flipPopoverUp ? 'is-flipped' : ''}`}
                          style={flipPopoverUp ? { bottom: 'calc(100% - 4px)', top: 'auto' } : undefined}
                        >
                          <div
                            style={{
                              fontSize: 10.5,
                              fontWeight: 600,
                              textTransform: 'uppercase',
                              letterSpacing: '0.06em',
                              color: 'var(--text-muted)',
                              padding: '4px 8px 6px',
                            }}
                          >
                            Select target playlist
                          </div>
                          {playlists.map((pl) => (
                            <button
                              key={pl.id}
                              type="button"
                              className="gl-picker-item"
                              onClick={() => handleQuickAdd(track, pl.id)}
                            >
                              <span
                                style={{
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {pl.name}
                              </span>
                              <PlatformBadge platform={pl.platform} compact />
                            </button>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
