import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Lock, Shield, X } from 'lucide-react';
import type { ConsentScopes, Platform } from '../types/gravity';
import { AppleMusicIcon, YouTubeMusicIcon } from './PlatformBadge';

interface ConsentModalProps {
  targetPlatform: Platform;
  initialScopes: ConsentScopes;
  anonUserId: string;
  onConfirm: (platform: Platform, scopes: ConsentScopes) => void;
  onClose: () => void;
}

export const ConsentModal: React.FC<ConsentModalProps> = ({
  targetPlatform,
  initialScopes,
  anonUserId,
  onConfirm,
  onClose,
}) => {
  const [scopes, setScopes] = useState<ConsentScopes>({
    ...initialScopes,
    libraryAccess: true,
  });
  const [submitting, setSubmitting] = useState(false);
  const authorizeTimerRef = useRef<number | null>(null);

  const handleCancel = useCallback(() => {
    if (authorizeTimerRef.current !== null) {
      window.clearTimeout(authorizeTimerRef.current);
      authorizeTimerRef.current = null;
    }
    setSubmitting(false);
    onClose();
  }, [onClose]);

  useEffect(() => {
    return () => {
      if (authorizeTimerRef.current !== null) {
        window.clearTimeout(authorizeTimerRef.current);
        authorizeTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleCancel]);

  const isApple = targetPlatform === 'apple_music';
  const providerTitle = isApple ? 'Apple Music' : 'Google (YouTube Music)';
  const adapterMeta = isApple
    ? 'Apple MusicKit JS v3 • Scoped User Token'
    : 'Google OAuth 2.0 / ytmusicapi • Read/Write Playlists';

  const handleAuthorize = () => {
    if (authorizeTimerRef.current !== null) {
      window.clearTimeout(authorizeTimerRef.current);
    }
    setSubmitting(true);
    authorizeTimerRef.current = window.setTimeout(() => {
      authorizeTimerRef.current = null;
      onConfirm(targetPlatform, scopes);
      setSubmitting(false);
    }, 260);
  };

  return (
    <div
      className="gl-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="consent-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          handleCancel();
        }
      }}
    >
      <div className="gl-modal">
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              style={{
                width: 42,
                height: 42,
                borderRadius: 11,
                display: 'grid',
                placeItems: 'center',
                background: isApple ? 'var(--accent-apple-soft)' : 'var(--accent-ytm-soft)',
                color: isApple ? '#ff6b81' : '#ff8469',
                border: `1px solid ${isApple ? 'var(--accent-apple-border)' : 'var(--accent-ytm-border)'}`,
              }}
            >
              {isApple ? <AppleMusicIcon size={20} /> : <YouTubeMusicIcon size={20} />}
            </div>
            <div>
              <h2 id="consent-modal-title" style={{ margin: 0, fontSize: 17, fontWeight: 650, letterSpacing: '-0.02em' }}>
                Data & Feature Consent • {providerTitle}
              </h2>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                {adapterMeta}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="gl-btn gl-btn-ghost gl-icon-btn"
            onClick={handleCancel}
            aria-label="Close consent dialog"
          >
            <X size={16} />
          </button>
        </div>

        <p style={{ margin: '14px 0 16px', fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
          GravityList asks only for the exact permissions needed for the features you turn on. You can
          revoke any optional scope or purge cached telemetry anytime from the Connections tab.
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {/* Scope 1: Required */}
          <div className="gl-consent-row">
            <div style={{ flex: 1 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontWeight: 600, fontSize: 13.5 }}>Library & Playlist Access</span>
                <span className="gl-badge gl-badge-neutral">Required</span>
              </div>
              <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
                Enables cross-platform playlist viewing, ISRC deduplication, and transfers.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={true}
              aria-label="Library and Playlist Access (Required)"
              disabled
              className="gl-switch is-on is-crimson"
              title="Required to connect library"
            >
              <span className="gl-switch-thumb" />
            </button>
          </div>

          {/* Scope 2: Listening Activity */}
          <div className="gl-consent-row">
            <div style={{ flex: 1 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontWeight: 600, fontSize: 13.5 }}>
                  Listening Activity & Time-of-Day Habits
                </span>
                <span className="gl-badge gl-badge-emerald">Optional</span>
              </div>
              <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
                Unlocks time-of-day mood mixes (Morning, Afternoon, Night) and personalized relevance scoring.
              </p>
            </div>
            <button
              id="toggle-consent-listening"
              type="button"
              role="switch"
              aria-checked={scopes.listeningActivity}
              aria-label="Listening Activity and Time-of-Day Habits"
              className={`gl-switch ${scopes.listeningActivity ? 'is-on' : ''}`}
              onClick={() =>
                setScopes((prev) => ({ ...prev, listeningActivity: !prev.listeningActivity }))
              }
            >
              <span className="gl-switch-thumb" />
            </button>
          </div>

          {/* Scope 3: Telemetry */}
          <div className="gl-consent-row">
            <div style={{ flex: 1 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontWeight: 600, fontSize: 13.5 }}>
                  Telemetry & Retention Analytics
                </span>
                <span className="gl-badge gl-badge-indigo">Optional</span>
              </div>
              <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
                Powers the Stats for Nerds PostHog funnel, weekly song cohorts, and skip-velocity insights.
              </p>
            </div>
            <button
              id="toggle-consent-telemetry"
              type="button"
              role="switch"
              aria-checked={scopes.telemetryAnalytics}
              aria-label="Telemetry and Retention Analytics"
              className={`gl-switch ${scopes.telemetryAnalytics ? 'is-on' : ''}`}
              onClick={() =>
                setScopes((prev) => ({ ...prev, telemetryAnalytics: !prev.telemetryAnalytics }))
              }
            >
              <span className="gl-switch-thumb" />
            </button>
          </div>
        </div>

        {/* Zero-PII Guarantee Box */}
        <div
          style={{
            marginTop: 16,
            padding: '12px 14px',
            borderRadius: 10,
            background: 'rgba(16, 185, 129, 0.08)',
            border: '1px solid rgba(16, 185, 129, 0.24)',
            display: 'flex',
            gap: 10,
            alignItems: 'flex-start',
          }}
        >
          <Shield size={16} color="#34d399" style={{ flexShrink: 0, marginTop: 2 }} />
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
            <strong style={{ color: '#34d399' }}>Zero-PII Storage Guarantee:</strong> Your email,
            real name, profile avatar, and raw OAuth ID are never written to our database or
            analytics logs. All events are keyed exclusively to your salted pseudonymous hash{' '}
            <code className="mono" style={{ color: 'var(--text-primary)' }}>
              {anonUserId}
            </code>
            .
          </div>
        </div>

        <div
          style={{
            marginTop: 20,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--text-muted)' }}>
            <Lock size={12} />
            <span>Revocable anytime in Connections</span>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="gl-btn gl-btn-ghost" onClick={handleCancel}>
              Cancel
            </button>
            <button
              id="btn-confirm-consent"
              type="button"
              className="gl-btn gl-btn-primary"
              onClick={handleAuthorize}
              disabled={submitting}
            >
              <Check size={15} />
              <span>{submitting ? 'Authorizing…' : `Authorize ${isApple ? 'Apple Music' : 'YouTube Music'}`}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
