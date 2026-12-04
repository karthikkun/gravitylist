import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  GitMerge,
  Loader2,
  Music2,
  Sparkles,
} from 'lucide-react';
import { computeTransferSummary } from '../architecture/calculations';
import type { Platform, TransferOptions, UserPlaylist } from '../types/gravity';
import { PlatformBadge } from '../components/PlatformBadge';

interface PlaylistTransferViewProps {
  playlists: UserPlaylist[];
  onCommitTransfer: (params: {
    sourcePlaylist: UserPlaylist;
    destinationMode: 'apple_music' | 'youtube_music' | 'merged_new';
    newPlaylistName: string;
    readyCount: number;
    duplicatesSkipped: number;
    explicitSkipped: number;
    options: TransferOptions;
  }) => void;
}

export const PlaylistTransferView: React.FC<PlaylistTransferViewProps> = ({
  playlists,
  onCommitTransfer,
}) => {
  const [sourcePlatform, setSourcePlatform] = useState<Platform>('apple_music');
  const sourcePlaylists = useMemo(
    () => playlists.filter((p) => p.platform === sourcePlatform),
    [playlists, sourcePlatform]
  );

  const [selectedSourceId, setSelectedSourceId] = useState<string>(
    playlists[0]?.id ?? 'pl_am_deepwork'
  );

  const selectedSource =
    playlists.find((p) => p.id === selectedSourceId) ?? sourcePlaylists[0] ?? playlists[0];

  const defaultDest: 'apple_music' | 'youtube_music' | 'merged_new' =
    selectedSource.platform === 'apple_music' ? 'youtube_music' : 'apple_music';

  const [destinationMode, setDestinationMode] = useState<
    'apple_music' | 'youtube_music' | 'merged_new'
  >(defaultDest);
  const [mergedPlaylistName, setMergedPlaylistName] = useState<string>(
    `${selectedSource.name} (Unified)`
  );
  const [mergePartnerId, setMergePartnerId] = useState<string>(
    playlists.find((p) => p.platform !== selectedSource.platform)?.id ?? ''
  );

  const [options, setOptions] = useState<TransferOptions>({
    removeDuplicates: true,
    skipExplicitMismatches: false,
    preserveOriginalOrder: false,
  });

  const [showDiffPreview, setShowDiffPreview] = useState<boolean>(false);
  const [transferring, setTransferring] = useState<boolean>(false);
  const [progressPct, setProgressPct] = useState<number>(0);
  const [lastCompleted, setLastCompleted] = useState<{
    name: string;
    transferred: number;
    skippedDupes: number;
    skippedExplicit: number;
    destinationLabel: string;
  } | null>(null);
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      for (const timerId of timersRef.current) {
        window.clearTimeout(timerId);
      }
      timersRef.current = [];
    };
  }, []);

  const ensureDistinctPartner = (nextSource: UserPlaylist) => {
    setMergePartnerId((prev) => {
      if (prev && prev !== nextSource.id) return prev;
      const fallback =
        playlists.find((p) => p.id !== nextSource.id && p.platform !== nextSource.platform) ??
        playlists.find((p) => p.id !== nextSource.id);
      return fallback?.id ?? '';
    });
  };

  const handleSelectPlatform = (plat: Platform) => {
    setSourcePlatform(plat);
    const first = playlists.find((p) => p.platform === plat);
    if (first) {
      setSelectedSourceId(first.id);
      setMergedPlaylistName(`${first.name} (Unified)`);
      ensureDistinctPartner(first);
      if (destinationMode === plat) {
        setDestinationMode(plat === 'apple_music' ? 'youtube_music' : 'apple_music');
      }
    }
    setLastCompleted(null);
  };

  const handleSelectSource = (pl: UserPlaylist) => {
    setSelectedSourceId(pl.id);
    setMergedPlaylistName(`${pl.name} (Unified)`);
    ensureDistinctPartner(pl);
    setLastCompleted(null);
  };

  const partnerPlaylist = playlists.find(
    (p) => p.id === mergePartnerId && p.id !== selectedSource.id
  );

  const summary = useMemo(
    () => computeTransferSummary(selectedSource, options, destinationMode, partnerPlaylist),
    [selectedSource, options, destinationMode, partnerPlaylist]
  );

  const destinationLabel =
    destinationMode === 'apple_music'
      ? 'Apple Music'
      : destinationMode === 'youtube_music'
        ? 'YouTube Music'
        : 'New Merged Playlist (Both)';

  const handleRunTransfer = () => {
    for (const timerId of timersRef.current) {
      window.clearTimeout(timerId);
    }
    timersRef.current = [];

    setTransferring(true);
    setProgressPct(18);
    setLastCompleted(null);

    const t1 = window.setTimeout(() => setProgressPct(54), 220);
    const t2 = window.setTimeout(() => setProgressPct(86), 460);
    const t3 = window.setTimeout(() => {
      timersRef.current = [];
      setProgressPct(100);
      setTransferring(false);
      const targetName =
        destinationMode === 'merged_new'
          ? mergedPlaylistName.trim() || `${selectedSource.name} (Merged)`
          : selectedSource.name;

      onCommitTransfer({
        sourcePlaylist: selectedSource,
        destinationMode,
        newPlaylistName: targetName,
        readyCount: summary.readyCount,
        duplicatesSkipped: summary.dupesSkipped,
        explicitSkipped: summary.explicitSkipped,
        options,
      });

      setLastCompleted({
        name: targetName,
        transferred: summary.readyCount,
        skippedDupes: summary.dupesSkipped,
        skippedExplicit: summary.explicitSkipped,
        destinationLabel,
      });
    }, 760);

    timersRef.current = [t1, t2, t3];
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div>
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 650 }}>Playlist Transfer Workspace</h2>
        <p style={{ margin: '2px 0 0', fontSize: 12.5, color: 'var(--text-secondary)' }}>
          Move or merge playlists across Apple Music and YouTube Music using deterministic ISRC and
          normalized metadata matching.
        </p>
      </div>

      {/* Two-Column Transfer Flow */}
      <div className="gl-transfer-grid">
        {/* LEFT COLUMN: Source Playlist Selection */}
        <section className="gl-card gl-card-pad" aria-label="Source playlist selector">
          <div className="gl-card-header">
            <div>
              <h3 className="gl-card-title">1. Select Source Playlist</h3>
              <p className="gl-card-desc">Choose a library and playlist to transfer from</p>
            </div>
            <div className="gl-segmented">
              <button
                id="btn-source-am"
                type="button"
                className={`gl-seg-btn ${sourcePlatform === 'apple_music' ? 'is-active' : ''}`}
                onClick={() => handleSelectPlatform('apple_music')}
              >
                Apple Music
              </button>
              <button
                id="btn-source-ytm"
                type="button"
                className={`gl-seg-btn ${sourcePlatform === 'youtube_music' ? 'is-active' : ''}`}
                onClick={() => handleSelectPlatform('youtube_music')}
              >
                YouTube Music
              </button>
            </div>
          </div>

          <div className="gl-playlist-list">
            {sourcePlaylists.map((pl) => {
              const selected = pl.id === selectedSource.id;
              return (
                <button
                  key={pl.id}
                  type="button"
                  className={`gl-playlist-item ${selected ? 'is-selected' : ''} ${pl.platform === 'youtube_music' ? 'is-ytm' : ''}`}
                  onClick={() => handleSelectSource(pl)}
                >
                  <img src={pl.artwork} alt="" className="gl-track-thumb" />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontWeight: 600, fontSize: 13.5 }}>{pl.name}</span>
                      <PlatformBadge platform={pl.platform} compact />
                    </div>
                    <div
                      style={{
                        fontSize: 12,
                        color: 'var(--text-secondary)',
                        marginTop: 2,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {pl.description}
                    </div>
                    <div
                      className="tabular"
                      style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 3 }}
                    >
                      {pl.totalTrackCount} tracks • {Math.floor(pl.totalDurationMin / 60)}h{' '}
                      {pl.totalDurationMin % 60}m • {pl.updatedLabel}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* RIGHT COLUMN: Destination + Options + Inline Summary */}
        <section className="gl-card gl-card-pad" aria-label="Destination and transfer options">
          <div className="gl-card-header">
            <div>
              <h3 className="gl-card-title">2. Destination & Transfer Rules</h3>
              <p className="gl-card-desc">Choose where to write matched tracks and configure dedupe</p>
            </div>
          </div>

          {/* Destination Platform Options */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
            <button
              id="btn-dest-ytm"
              type="button"
              className={`gl-dest-option ${destinationMode === 'youtube_music' ? 'is-selected' : ''}`}
              onClick={() => setDestinationMode('youtube_music')}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <PlatformBadge platform="youtube_music" />
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>Transfer to YouTube Music</div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    Writes via Google OAuth / ytmusicapi adapter
                  </div>
                </div>
              </div>
              {destinationMode === 'youtube_music' && <CheckCircle2 size={16} color="#818cf8" />}
            </button>

            <button
              id="btn-dest-am"
              type="button"
              className={`gl-dest-option ${destinationMode === 'apple_music' ? 'is-selected' : ''}`}
              onClick={() => setDestinationMode('apple_music')}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <PlatformBadge platform="apple_music" />
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>Transfer to Apple Music</div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    Writes via Apple MusicKit JS library endpoint
                  </div>
                </div>
              </div>
              {destinationMode === 'apple_music' && <CheckCircle2 size={16} color="#818cf8" />}
            </button>

            <button
              id="btn-dest-merged"
              type="button"
              className={`gl-dest-option ${destinationMode === 'merged_new' ? 'is-selected' : ''}`}
              onClick={() => setDestinationMode('merged_new')}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className="gl-badge gl-badge-indigo">
                  <GitMerge size={11} />
                  <span>Merged</span>
                </span>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>Create New Merged Playlist</div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    Combine two playlists into one deduplicated master list
                  </div>
                </div>
              </div>
              {destinationMode === 'merged_new' && <CheckCircle2 size={16} color="#818cf8" />}
            </button>
          </div>

          {destinationMode === 'merged_new' && (
            <div className="gl-merge-fields">
              <div>
                <label
                  htmlFor="input-merged-name"
                  style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 5 }}
                >
                  New Merged Playlist Name
                </label>
                <input
                  id="input-merged-name"
                  type="text"
                  value={mergedPlaylistName}
                  onChange={(e) => setMergedPlaylistName(e.target.value)}
                  className="gl-input"
                />
              </div>
              <div>
                <label
                  htmlFor="select-merge-partner"
                  style={{ display: 'block', fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 5 }}
                >
                  Merge With Second Playlist
                </label>
                <select
                  id="select-merge-partner"
                  value={mergePartnerId}
                  onChange={(e) => setMergePartnerId(e.target.value)}
                  className="gl-input"
                >
                  <option value="">None (copy source only)</option>
                  {playlists
                    .filter((p) => p.id !== selectedSource.id)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.platform === 'apple_music' ? 'AM' : 'YTM'})
                      </option>
                    ))}
                </select>
              </div>
            </div>
          )}

          {/* Transfer Options Checkboxes */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
            <label className="gl-checkbox-row" htmlFor="chk-remove-dupes">
              <input
                id="chk-remove-dupes"
                type="checkbox"
                checked={options.removeDuplicates}
                onChange={(e) =>
                  setOptions((prev) => ({ ...prev, removeDuplicates: e.target.checked }))
                }
              />
              <div>
                <div style={{ fontWeight: 600, fontSize: 13 }}>Remove duplicate tracks</div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  Matches by ISRC or normalized title + artist + duration
                </div>
              </div>
            </label>

            <label className="gl-checkbox-row" htmlFor="chk-skip-explicit">
              <input
                id="chk-skip-explicit"
                type="checkbox"
                checked={options.skipExplicitMismatches}
                onChange={(e) =>
                  setOptions((prev) => ({ ...prev, skipExplicitMismatches: e.target.checked }))
                }
              />
              <div>
                <div style={{ fontWeight: 600, fontSize: 13 }}>
                  Skip explicit / clean mismatches
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  Prevents swapping an explicit album version for a censored radio edit
                </div>
              </div>
            </label>

            <label className="gl-checkbox-row" htmlFor="chk-preserve-order">
              <input
                id="chk-preserve-order"
                type="checkbox"
                checked={options.preserveOriginalOrder}
                onChange={(e) =>
                  setOptions((prev) => ({ ...prev, preserveOriginalOrder: e.target.checked }))
                }
              />
              <div>
                <div style={{ fontWeight: 600, fontSize: 13 }}>Preserve original playlist order</div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  Maintains exact track index sequencing instead of optimizing batch writes
                </div>
              </div>
            </label>
          </div>

          {/* Lightweight Inline Summary before confirming */}
          <div className="gl-inline-summary">
            <div>
              <div className="tabular" style={{ fontWeight: 650, fontSize: 13.5, color: 'var(--text-primary)' }}>
                {summary.readyCount} tracks ready to transfer • {summary.dupesSkipped} duplicates
                skipped
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                {summary.isrcDupes} ISRC exact + {summary.fuzzyDupes} fuzzy deduped
                {options.skipExplicitMismatches
                  ? ` • ${summary.explicitSkipped} explicit/clean mismatches flagged`
                  : ''}
                {options.preserveOriginalOrder ? ' • Strict order locked' : ''}
              </div>
            </div>

            <button
              id="btn-execute-transfer"
              type="button"
              className="gl-btn gl-btn-primary"
              onClick={handleRunTransfer}
              disabled={transferring}
            >
              {transferring ? (
                <>
                  <Loader2 size={15} className="spin" />
                  <span>Transferring {progressPct}%</span>
                </>
              ) : (
                <>
                  <span>Confirm Transfer</span>
                  <ArrowRight size={15} />
                </>
              )}
            </button>
          </div>

          {transferring && (
            <div
              style={{
                marginTop: 10,
                height: 5,
                borderRadius: 99,
                background: 'var(--bg-inset)',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  width: `${progressPct}%`,
                  height: '100%',
                  background: 'linear-gradient(90deg, var(--accent-apple), var(--accent-indigo))',
                  transition: 'width 200ms ease-out',
                }}
              />
            </div>
          )}

          {lastCompleted && (
            <div
              style={{
                marginTop: 12,
                padding: '11px 14px',
                borderRadius: 10,
                background: 'var(--accent-emerald-soft)',
                border: '1px solid rgba(16, 185, 129, 0.3)',
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                fontSize: 12.5,
              }}
            >
              <CheckCircle2 size={16} color="#34d399" />
              <span>
                Transferred <strong>{lastCompleted.transferred} tracks</strong> into{' '}
                <strong>{lastCompleted.name}</strong> ({lastCompleted.destinationLabel}) •{' '}
                {lastCompleted.skippedDupes} duplicates skipped.
              </span>
            </div>
          )}
        </section>
      </div>

      {/* Expandable ISRC & Fuzzy Match Sample Diff Inspector */}
      <section className="gl-card">
        <button
          id="btn-toggle-transfer-diff"
          type="button"
          onClick={() => setShowDiffPreview((v) => !v)}
          style={{
            width: '100%',
            border: 'none',
            background: 'transparent',
            padding: '15px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            color: 'var(--text-primary)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Sparkles size={15} color="#818cf8" />
            <span style={{ fontWeight: 600, fontSize: 13.5 }}>
              Inspect ISRC & Fuzzy Track Match Preview ({selectedSource.name})
            </span>
            <span className="gl-badge gl-badge-neutral mono">
              {summary.isrcExactPct}% exact ISRC match rate
            </span>
          </div>
          {showDiffPreview ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {showDiffPreview && (
          <div className="gl-table-wrap" style={{ borderTop: '1px solid var(--border-subtle)' }}>
            <table className="gl-table">
              <thead>
                <tr>
                  <th>Track</th>
                  <th>ISRC</th>
                  <th>Match Strategy</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {selectedSource.sampleTracks.map((item) => {
                  const willSkipDupe = options.removeDuplicates && item.isDuplicate;
                  const willSkipExplicit =
                    options.skipExplicitMismatches && item.isExplicitMismatch;
                  return (
                    <tr key={item.id} style={willSkipDupe || willSkipExplicit ? { opacity: 0.56 } : undefined}>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <Music2 size={14} color="#64748b" />
                          <div>
                            <div style={{ fontWeight: 600, fontSize: 13 }}>
                              {item.title}{' '}
                              {item.explicit && (
                                <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>[E]</span>
                              )}
                            </div>
                            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                              {item.artist}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        {item.isrc}
                      </td>
                      <td>
                        <span className="gl-badge gl-badge-neutral mono">
                          {item.matchMethod === 'isrc_exact' ? 'ISRC Exact' : 'Title+Artist+Dur'} (
                          {(item.matchConfidence * 100).toFixed(1)}%)
                        </span>
                      </td>
                      <td>
                        {willSkipDupe ? (
                          <span className="gl-badge gl-badge-amber">
                            Skipped • {item.duplicateReason}
                          </span>
                        ) : willSkipExplicit ? (
                          <span className="gl-badge gl-badge-apple">
                            Skipped • Explicit/Clean mismatch
                          </span>
                        ) : (
                          <span className="gl-badge gl-badge-emerald">Ready to Transfer</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
