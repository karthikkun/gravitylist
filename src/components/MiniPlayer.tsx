import React from 'react';
import { Check, Layers, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import type { Track } from '../types/gravity';
import { PlatformBadge } from './PlatformBadge';

interface MiniPlayerProps {
  track: Track;
  isPlaying: boolean;
  progressSec: number;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrev: () => void;
  onSeek: (sec: number) => void;
  onSaveToBoth: (track: Track) => void;
}

function formatTime(sec: number): string {
  const clamped = Math.max(0, Math.floor(sec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export const MiniPlayer: React.FC<MiniPlayerProps> = ({
  track,
  isPlaying,
  progressSec,
  onTogglePlay,
  onNext,
  onPrev,
  onSeek,
  onSaveToBoth,
}) => {
  const savedBoth = track.savedAppleMusic && track.savedYouTubeMusic;

  return (
    <footer className="gl-player" aria-label="Now playing mini-player">
      {/* Left: Track info & platform badges */}
      <div className="gl-player-track">
        <img src={track.artwork} alt={`${track.title} artwork`} className="gl-player-art" />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
            <span
              style={{
                fontWeight: 650,
                fontSize: 13.5,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {track.title}
            </span>
            {track.explicit && (
              <span
                style={{
                  fontSize: 9.5,
                  fontWeight: 700,
                  padding: '1px 4px',
                  borderRadius: 4,
                  background: 'rgba(255,255,255,0.1)',
                  color: 'var(--text-secondary)',
                }}
              >
                E
              </span>
            )}
          </div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              marginTop: 3,
              flexWrap: 'wrap',
            }}
          >
            <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{track.artist}</span>
            <div style={{ display: 'inline-flex', gap: 4 }}>
              {track.platforms.map((p) => (
                <PlatformBadge key={p} platform={p} compact />
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Center: Playback controls & scrubber */}
      <div className="gl-player-controls">
        <div className="gl-player-btns">
          <button
            id="btn-player-prev"
            type="button"
            className="gl-btn gl-btn-ghost gl-icon-btn"
            onClick={onPrev}
            aria-label="Previous track"
          >
            <SkipBack size={16} />
          </button>
          <button
            id="btn-player-toggle"
            type="button"
            className="gl-play-main"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" style={{ marginLeft: 2 }} />}
          </button>
          <button
            id="btn-player-next"
            type="button"
            className="gl-btn gl-btn-ghost gl-icon-btn"
            onClick={onNext}
            aria-label="Skip to next track"
            title="Skip (logs skip-velocity telemetry)"
          >
            <SkipForward size={16} />
          </button>
        </div>

        <div className="gl-scrubber-row tabular">
          <span>{formatTime(progressSec)}</span>
          <input
            aria-label="Track playback position"
            type="range"
            min={0}
            max={track.durationSec}
            value={Math.min(progressSec, track.durationSec)}
            onChange={(e) => onSeek(Number(e.target.value))}
            className="gl-slider"
          />
          <span>{formatTime(track.durationSec)}</span>
        </div>
      </div>

      {/* Right: Save to Both CTA */}
      <div className="gl-player-actions">
        <span
          className="mono"
          style={{
            fontSize: 11,
            color: 'var(--text-muted)',
            display: 'none',
          }}
        >
          {track.isrc}
        </span>
        <button
          id="btn-player-save-both"
          type="button"
          className={`gl-btn gl-btn-sm ${savedBoth ? '' : 'gl-btn-primary'}`}
          onClick={() => onSaveToBoth(track)}
          aria-label={savedBoth ? 'Saved to Both Platforms' : 'Save to Both Platforms'}
          title="Save this ISRC to both your Apple Music and YouTube Music libraries"
        >
          {savedBoth ? (
            <>
              <Check size={14} color="#34d399" />
              <span>Saved to Both</span>
            </>
          ) : (
            <>
              <Layers size={14} />
              <span>Save to Both</span>
            </>
          )}
        </button>
      </div>
    </footer>
  );
};
