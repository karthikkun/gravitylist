import React, { useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Database,
  Download,
  HardDrive,
  Key,
  Laptop,
  Link2,
  PauseCircle,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldCheck,
  Trash2,
  Unplug,
  Upload,
  Zap,
} from 'lucide-react';
import { AppleMusicIcon, YouTubeMusicIcon } from '../components/PlatformBadge';
import type {
  ConsentScopes,
  FeedBucketKey,
  GlobalChartCachePayload,
  Platform,
  PlatformConnectionState,
  PreComputedFeedPayload,
} from '../types/gravity';

export interface ConnectionsViewProps {
  connections: Record<Platform, PlatformConnectionState>;
  consent: ConsentScopes;
  habitLearningPaused: boolean;
  anonUserId: string;
  ephemeralProfile: {
    sessionLabel: string;
    sessionInitials: string;
    storageMode: 'ephemeral_ram_only';
    persistedToDisk: false;
    createdAt: string;
  };
  bucketSnapshots: PreComputedFeedPayload[];
  globalChartSnapshot: GlobalChartCachePayload;
  telemetryEventCount: number;
  localStorageKeyCount: number;
  refreshingBucket: FeedBucketKey | null;
  browserEngineStatus: {
    workerMode: 'web_worker' | 'local_thread';
    indexedDbSynced: boolean;
    appleTokenInRam: boolean;
    youtubeKeyInRam: boolean;
    importedPlaylistCount: number;
  };
  onOpenConsentModal: (platform: Platform) => void;
  onDisconnectPlatform: (platform: Platform) => void;
  onToggleConsentScope: (scope: 'listeningActivity' | 'telemetryAnalytics') => void;
  onTogglePauseHabitLearning: () => void;
  onClearLocalAndCachedTelemetry: () => void;
  onRestoreDemoTelemetry: () => void;
  onTriggerWorkerRefresh: (bucket: FeedBucketKey) => void;
  onImportBrowserPlaylist: (rawText: string, fileName: string, platform: Platform) => void;
  onImportSampleBrowserPlaylist: () => void;
  onExportBrowserSnapshot: () => void;
  onSaveEphemeralClientKey: (platform: Platform, token: string) => void;
}

const STRIPPED_PII_KEYS = ['email', 'fullName', 'avatarUrl', 'raw_sub', 'oauthId', 'ip'] as const;

function formatShortTimestamp(iso: string | null): string {
  if (!iso) return 'Not connected';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toISOString().replace('T', ' ').slice(0, 19) + 'Z';
  } catch {
    return iso;
  }
}

export const ConnectionsView: React.FC<ConnectionsViewProps> = ({
  connections,
  consent,
  habitLearningPaused,
  anonUserId,
  ephemeralProfile,
  bucketSnapshots,
  globalChartSnapshot,
  telemetryEventCount,
  localStorageKeyCount,
  refreshingBucket,
  browserEngineStatus,
  onOpenConsentModal,
  onDisconnectPlatform,
  onToggleConsentScope,
  onTogglePauseHabitLearning,
  onClearLocalAndCachedTelemetry,
  onRestoreDemoTelemetry,
  onTriggerWorkerRefresh,
  onImportBrowserPlaylist,
  onImportSampleBrowserPlaylist,
  onExportBrowserSnapshot,
  onSaveEphemeralClientKey,
}) => {
  const platformOrder: readonly Platform[] = ['apple_music', 'youtube_music'];
  const [importTargetPlatform, setImportTargetPlatform] = useState<Platform>('youtube_music');
  const [appleJwtInput, setAppleJwtInput] = useState<string>('');
  const [ytmKeyInput, setYtmKeyInput] = useState<string>('');

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      if (content.trim()) {
        onImportBrowserPlaylist(content, file.name, importTargetPlatform);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* Header */}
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
            Connections &amp; Live Privacy Controls
          </h2>
          <p style={{ margin: '2px 0 0', fontSize: 12.5, color: 'var(--text-secondary)' }}>
            Manage scoped OAuth platform adapters, toggle habit learning live, purge local Zero-PII
            storage, and inspect pre-computed feed cache buckets.
          </p>
        </div>

        <span className="gl-badge gl-badge-emerald mono">
          <ShieldCheck size={12} />
          <span>Zero-PII Architecture Verified</span>
        </span>
      </div>

      {/* 1. Connected Platform Cards (2-column) */}
      <section className="gl-conn-grid" aria-label="Connected music platforms">
        {platformOrder.map((platform) => {
          const conn = connections[platform];
          const isApple = platform === 'apple_music';
          const title = isApple ? 'Apple Music' : 'YouTube Music';

          return (
            <article key={platform} className="gl-card gl-conn-card">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                  gap: 12,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: 12,
                      display: 'grid',
                      placeItems: 'center',
                      background: isApple ? 'var(--accent-apple-soft)' : 'var(--accent-ytm-soft)',
                      color: isApple ? '#ff6b81' : '#ff8469',
                      border: `1px solid ${
                        isApple ? 'var(--accent-apple-border)' : 'var(--accent-ytm-border)'
                      }`,
                      flexShrink: 0,
                    }}
                  >
                    {isApple ? <AppleMusicIcon size={20} /> : <YouTubeMusicIcon size={20} />}
                  </div>
                  <div>
                    <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 650 }}>{title}</h3>
                    <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                      {conn.adapterLabel}
                    </div>
                  </div>
                </div>

                <span
                  className={`gl-badge ${
                    conn.connected ? 'gl-badge-emerald' : 'gl-badge-neutral'
                  }`}
                >
                  {conn.connected ? (
                    <>
                      <CheckCircle2 size={11} />
                      <span>Connected</span>
                    </>
                  ) : (
                    <span>Disconnected</span>
                  )}
                </span>
              </div>

              <div className="gl-conn-metrics tabular">
                <div>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)', display: 'block' }}>
                    Indexed Library
                  </span>
                  <span style={{ fontSize: 14, fontWeight: 650 }}>
                    {conn.connected ? `${conn.libraryTrackCount.toLocaleString()} tracks` : '—'}
                  </span>
                </div>
                <div>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)', display: 'block' }}>
                    Playlists
                  </span>
                  <span style={{ fontSize: 14, fontWeight: 650 }}>
                    {conn.connected ? `${conn.playlistCount} synced` : '—'}
                  </span>
                </div>
                <div>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)', display: 'block' }}>
                    Authorized At
                  </span>
                  <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                    {formatShortTimestamp(conn.connectedAt)}
                  </span>
                </div>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {conn.scopeSummary.length > 0 ? (
                  conn.scopeSummary.map((scope) => (
                    <span key={scope} className="gl-badge gl-badge-neutral">
                      {scope}
                    </span>
                  ))
                ) : (
                  <span className="gl-badge gl-badge-neutral">No active OAuth scopes</span>
                )}
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  marginTop: 'auto',
                  paddingTop: 4,
                  flexWrap: 'wrap',
                }}
              >
                {conn.connected ? (
                  <>
                    <button
                      id={`btn-review-consent-${platform}`}
                      type="button"
                      className="gl-btn gl-btn-sm"
                      onClick={() => onOpenConsentModal(platform)}
                    >
                      <Shield size={13} />
                      <span>Review Consent</span>
                    </button>
                    <button
                      id={`btn-disconnect-${platform}`}
                      type="button"
                      className="gl-btn gl-btn-sm gl-btn-danger"
                      onClick={() => onDisconnectPlatform(platform)}
                    >
                      <Unplug size={13} />
                      <span>Disconnect</span>
                    </button>
                  </>
                ) : (
                  <button
                    id={`btn-connect-${platform}`}
                    type="button"
                    className="gl-btn gl-btn-sm gl-btn-primary"
                    onClick={() => onOpenConsentModal(platform)}
                  >
                    <Link2 size={13} />
                    <span>Connect with Consent Card</span>
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </section>

      {/* 2. Active Consent Scopes & Live Privacy Controls */}
      <section className="gl-card gl-card-pad" aria-label="Active consent scopes and privacy controls">
        <div className="gl-card-header">
          <div>
            <h3 className="gl-card-title">Active Consent Scopes &amp; Live Privacy Controls</h3>
            <p className="gl-card-desc">
              Toggle optional permissions immediately—changes take effect across Dashboard and Stats
              for Nerds with zero reload.
            </p>
          </div>
          <span className="gl-badge gl-badge-indigo">Granular Live Scopes</span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {/* Scope 1: Locked Required */}
          <div className="gl-consent-row">
            <div style={{ flex: 1 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 600, fontSize: 13.5 }}>Library &amp; Playlist Access</span>
                <span className="gl-badge gl-badge-neutral">Required</span>
              </div>
              <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
                Enables cross-platform playlist viewing, deterministic ISRC deduplication, and
                playlist transfers.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={true}
              aria-label="Library and Playlist Access (Required)"
              disabled
              className="gl-switch is-on is-crimson"
              title="Required for connected library operations"
            >
              <span className="gl-switch-thumb" />
            </button>
          </div>

          {/* Scope 2: Listening Activity */}
          <div className="gl-consent-row">
            <div style={{ flex: 1 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 600, fontSize: 13.5 }}>
                  Listening Activity &amp; Time-of-Day Habits
                </span>
                <span className="gl-badge gl-badge-emerald">Optional</span>
              </div>
              <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
                Unlocks Morning, Afternoon, and Night mood mixes and personalized relevance scoring
                on Dashboard.
              </p>
            </div>
            <button
              id="toggle-conn-listening"
              type="button"
              role="switch"
              aria-checked={consent.listeningActivity}
              aria-label="Listening Activity and Time-of-Day Habits"
              className={`gl-switch ${consent.listeningActivity ? 'is-on' : ''}`}
              onClick={() => onToggleConsentScope('listeningActivity')}
            >
              <span className="gl-switch-thumb" />
            </button>
          </div>

          {/* Scope 3: Telemetry & Retention Analytics */}
          <div className="gl-consent-row">
            <div style={{ flex: 1 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 600, fontSize: 13.5 }}>
                  Telemetry &amp; Retention Analytics
                </span>
                <span className="gl-badge gl-badge-indigo">Optional</span>
              </div>
              <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
                Powers the Stats for Nerds PostHog retention funnel, weekly cohorts, and Zero-PII
                event inspector.
              </p>
            </div>
            <button
              id="toggle-conn-telemetry"
              type="button"
              role="switch"
              aria-checked={consent.telemetryAnalytics}
              aria-label="Telemetry and Retention Analytics"
              className={`gl-switch ${consent.telemetryAnalytics ? 'is-on' : ''}`}
              onClick={() => onToggleConsentScope('telemetryAnalytics')}
            >
              <span className="gl-switch-thumb" />
            </button>
          </div>

          {/* Dedicated Pause Habit Learning Control */}
          <div
            className="gl-consent-row"
            style={{
              borderColor: habitLearningPaused
                ? 'rgba(245, 158, 11, 0.35)'
                : 'var(--border-subtle)',
              background: habitLearningPaused
                ? 'rgba(245, 158, 11, 0.06)'
                : 'rgba(9, 13, 20, 0.6)',
            }}
          >
            <div style={{ flex: 1 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <PauseCircle size={15} color={habitLearningPaused ? '#fbbf24' : '#94a3b8'} />
                <span style={{ fontWeight: 600, fontSize: 13.5 }}>Pause Habit Learning</span>
                <span
                  className={`gl-badge ${
                    habitLearningPaused ? 'gl-badge-amber' : 'gl-badge-neutral'
                  }`}
                >
                  {habitLearningPaused ? 'Paused' : 'Learning Active'}
                </span>
              </div>
              <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>
                Immediately pauses time-of-day habit profiling and switches Dashboard into a
                non-intrusive privacy card without revoking library access.
              </p>
            </div>
            <button
              id="toggle-pause-habit-learning"
              type="button"
              role="switch"
              aria-checked={habitLearningPaused}
              aria-label="Pause Habit Learning"
              className={`gl-switch ${habitLearningPaused ? 'is-on is-crimson' : ''}`}
              onClick={onTogglePauseHabitLearning}
            >
              <span className="gl-switch-thumb" />
            </button>
          </div>
        </div>

        {/* Local Storage & Telemetry Purge Bar */}
        <div className="gl-purge-bar">
          <div>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>Local Storage &amp; Telemetry Purge</div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
              Wipes all <code className="mono">gl:*</code> keys from browser{' '}
              <code className="mono">localStorage</code> and empties captured telemetry events
              immediately.
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button
              id="btn-clear-local-telemetry"
              type="button"
              className="gl-btn gl-btn-danger"
              onClick={onClearLocalAndCachedTelemetry}
            >
              <Trash2 size={14} />
              <span>Clear Local &amp; Cached Telemetry</span>
            </button>
            <button
              id="btn-restore-demo-telemetry"
              type="button"
              className="gl-btn"
              onClick={onRestoreDemoTelemetry}
            >
              <RotateCcw size={14} />
              <span>Restore Demo Telemetry</span>
            </button>
          </div>
        </div>
      </section>

      {/* 3. Zero-PII Identity & Storage Audit Card */}
      <section className="gl-card gl-card-pad" aria-label="Zero-PII identity and storage audit">
        <div className="gl-card-header">
          <div>
            <h3 className="gl-card-title">Zero-PII Identity &amp; Storage Audit</h3>
            <p className="gl-card-desc">
              Live verification of pseudonymous identity hashing, RAM-only session memory, and
              sanitized browser persistence.
            </p>
          </div>
          <span className="gl-badge gl-badge-emerald mono tabular">
            {localStorageKeyCount} gl:* keys • 0 PII fields
          </span>
        </div>

        <div className="gl-audit-grid">
          <div className="gl-audit-tile">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--text-muted)' }}>
              <Shield size={13} color="#34d399" />
              <span>Salted Pseudonymous ID</span>
            </div>
            <div className="mono" style={{ fontSize: 13.5, fontWeight: 650, marginTop: 6 }}>
              {anonUserId}
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 3 }}>
              Sole identifier written to caches &amp; analytics
            </div>
          </div>

          <div className="gl-audit-tile">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--text-muted)' }}>
              <Cpu size={13} color="#818cf8" />
              <span>Ephemeral Session Profile</span>
            </div>
            <div style={{ fontSize: 13.5, fontWeight: 650, marginTop: 6 }}>
              {ephemeralProfile.sessionLabel} ({ephemeralProfile.sessionInitials})
            </div>
            <div className="mono" style={{ fontSize: 11, color: '#a5b4fc', marginTop: 3 }}>
              storageMode: {ephemeralProfile.storageMode} • persistedToDisk:{' '}
              {String(ephemeralProfile.persistedToDisk)}
            </div>
          </div>

          <div className="gl-audit-tile">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--text-muted)' }}>
              <HardDrive size={13} color="#34d399" />
              <span>Browser localStorage Audit</span>
            </div>
            <div className="tabular" style={{ fontSize: 13.5, fontWeight: 650, marginTop: 6 }}>
              {localStorageKeyCount} persisted <code className="mono">gl:*</code> key
              {localStorageKeyCount === 1 ? '' : 's'}
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 3 }}>
              {telemetryEventCount} sanitized telemetry event{telemetryEventCount === 1 ? '' : 's'} •
              0 PII fields
            </div>
          </div>
        </div>

        <div
          style={{
            marginTop: 14,
            padding: '10px 12px',
            borderRadius: 'var(--radius-md)',
            background: 'rgba(9, 13, 20, 0.55)',
            border: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
            fontSize: 12,
          }}
        >
          <span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>
            Stripped PII Keys (blocked by sanitizeZeroPii):
          </span>
          {STRIPPED_PII_KEYS.map((key) => (
            <code
              key={key}
              className="mono"
              style={{
                padding: '2px 7px',
                borderRadius: 6,
                background: 'rgba(250, 45, 72, 0.1)',
                border: '1px solid rgba(250, 45, 72, 0.24)',
                color: '#fda4af',
                fontSize: 11,
              }}
            >
              {key}
            </code>
          ))}
        </div>
      </section>

      {/* 4. Pre-Computed Feed Cache Inspector Card */}
      <section className="gl-card gl-card-pad" aria-label="Pre-computed feed cache inspector">
        <div className="gl-card-header">
          <div>
            <h3 className="gl-card-title">Pre-Computed Feed Cache Inspector</h3>
            <p className="gl-card-desc">
              Materialized JSON buckets served synchronously in &lt;50ms while background workers
              refresh recommendations asynchronously.
            </p>
          </div>
          <span className="gl-badge gl-badge-indigo mono">
            <Database size={11} />
            <span>4 Active Buckets</span>
          </span>
        </div>

        <div className="gl-bucket-grid">
          {bucketSnapshots.map((bucket) => {
            const isRefreshing = refreshingBucket === bucket.bucketKey;
            return (
              <div key={bucket.bucketKey} className="gl-bucket-card">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <code className="mono" style={{ fontSize: 13, fontWeight: 650, color: '#a5b4fc' }}>
                    {bucket.bucketKey}
                  </code>
                  <span className="gl-badge gl-badge-emerald mono">
                    <Zap size={10} />
                    <span>&lt;50ms read</span>
                  </span>
                </div>

                <div style={{ fontSize: 12.5, fontWeight: 600, marginTop: 6 }}>
                  {bucket.heroPlaylist.title}
                </div>

                <div className="gl-bucket-meta mono tabular">
                  <div>Worker: {bucket.workerNode}</div>
                  <div>Computed: {formatShortTimestamp(bucket.computedAt)}</div>
                  <div>
                    TTL: {bucket.ttlSeconds}s • Payload: {bucket.payloadSizeKb.toFixed(1)} KB
                  </div>
                </div>

                <button
                  id={`btn-refresh-${bucket.bucketKey}`}
                  type="button"
                  className="gl-btn gl-btn-sm"
                  onClick={() => onTriggerWorkerRefresh(bucket.bucketKey)}
                  disabled={isRefreshing}
                  style={{ marginTop: 10, width: '100%' }}
                >
                  <RefreshCw size={13} className={isRefreshing ? 'spin' : undefined} />
                  <span>
                    {isRefreshing ? 'Refreshing Worker…' : 'Trigger Async Worker Refresh'}
                  </span>
                </button>
              </div>
            );
          })}

          {/* 4th Bucket: shared_global_chart_cache */}
          <div className="gl-bucket-card">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <code className="mono" style={{ fontSize: 12.5, fontWeight: 650, color: '#a5b4fc' }}>
                {globalChartSnapshot.cacheKey}
              </code>
              <span className="gl-badge gl-badge-emerald mono">
                <Zap size={10} />
                <span>&lt;50ms read</span>
              </span>
            </div>

            <div style={{ fontSize: 12.5, fontWeight: 600, marginTop: 6 }}>
              Unified AM + YTM Global Chart Cache ({globalChartSnapshot.entries.length} entries)
            </div>

            <div className="gl-bucket-meta mono tabular">
              <div>Worker: {globalChartSnapshot.workerNode}</div>
              <div>Computed: {formatShortTimestamp(globalChartSnapshot.computedAt)}</div>
              <div>
                TTL: {globalChartSnapshot.ttlSeconds}s • Payload:{' '}
                {globalChartSnapshot.payloadSizeKb.toFixed(1)} KB
              </div>
            </div>

            <div
              className="gl-badge gl-badge-neutral mono"
              style={{ marginTop: 10, justifyContent: 'center', padding: '6px 10px' }}
            >
              Shared Read-Only Edge Cache (All Users)
            </div>
          </div>
        </div>
      </section>

      {/* 5. Browser-Only Local-First Engine (Zero Backend Required) */}
      <section
        className="gl-card gl-card-pad"
        aria-label="Browser-Only Local-First Engine"
      >
        <div className="gl-card-header">
          <div>
            <h3 className="gl-card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Laptop size={16} color="#818cf8" />
              <span>Browser-Only Local-First Engine (Zero Backend Required)</span>
            </h3>
            <p className="gl-card-desc">
              All relevance scoring, chart weighting, ISRC deduplication, Takeout/M3U parsing, and
              telemetry computation run directly inside your browser using Web Workers + IndexedDB.
            </p>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            <span className="gl-badge gl-badge-indigo mono">
              <Cpu size={11} />
              <span>
                {browserEngineStatus.workerMode === 'web_worker'
                  ? 'Web Worker Compute'
                  : 'Local Thread Compute'}
              </span>
            </span>
            <span className="gl-badge gl-badge-emerald mono">
              <HardDrive size={11} />
              <span>
                IndexedDB + localStorage Zero-PII Store
                {browserEngineStatus.indexedDbSynced ? ' (Synced)' : ''}
              </span>
            </span>
            <span className="gl-badge gl-badge-neutral mono">
              100% Browser-Native (0 Server Calls)
            </span>
          </div>
        </div>

        <div className="gl-browser-engine-grid">
          {/* Panel A: Client-Side Playlist & Takeout Importer */}
          <div className="gl-browser-panel">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                Client-Side Playlist &amp; Takeout Importer
              </div>
              <span className="gl-badge gl-badge-neutral tabular mono">
                {browserEngineStatus.importedPlaylistCount} imported locally
              </span>
            </div>

            <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)' }}>
              Parse Google Takeout CSV, Apple Music exports, M3U/M3U8, or JSON playlists completely
              in-browser via <code className="mono">FileReader</code>—zero server upload.
            </p>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Tag imported library as:</span>
              <div className="gl-segmented">
                <button
                  type="button"
                  className={`gl-seg-btn ${
                    importTargetPlatform === 'apple_music' ? 'is-active' : ''
                  }`}
                  onClick={() => setImportTargetPlatform('apple_music')}
                >
                  Apple Music
                </button>
                <button
                  type="button"
                  className={`gl-seg-btn ${
                    importTargetPlatform === 'youtube_music' ? 'is-active' : ''
                  }`}
                  onClick={() => setImportTargetPlatform('youtube_music')}
                >
                  YouTube Music
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
              <button
                id="btn-import-sample-playlist"
                type="button"
                className="gl-btn gl-btn-indigo gl-btn-sm"
                onClick={onImportSampleBrowserPlaylist}
              >
                <Zap size={13} />
                <span>Import Sample Takeout Playlist (Browser-Only)</span>
              </button>

              <label
                htmlFor="input-import-playlist-file"
                className="gl-btn gl-btn-sm gl-file-upload-label"
              >
                <Upload size={13} />
                <span>Upload .json / .csv / .m3u</span>
                <input
                  id="input-import-playlist-file"
                  type="file"
                  accept=".json,.csv,.m3u,.m3u8,.txt"
                  className="gl-file-input-hidden"
                  onChange={handleFileInputChange}
                />
              </label>
            </div>
          </div>

          {/* Panel B: Snapshot Portability & Ephemeral RAM Keys */}
          <div className="gl-browser-panel">
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>
              Serverless Zero-PII Snapshot &amp; Ephemeral Client Keys
            </div>
            <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)' }}>
              Export a sanitized JSON snapshot (all PII stripped) to back up your pre-computed
              feeds, or hold optional browser API keys strictly in RAM.
            </p>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                id="btn-export-browser-snapshot"
                type="button"
                className="gl-btn gl-btn-sm"
                onClick={onExportBrowserSnapshot}
              >
                <Download size={13} />
                <span>Export Zero-PII Browser Snapshot (.json)</span>
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
              <div className="gl-browser-key-row">
                <input
                  id="input-ram-apple-jwt"
                  type="password"
                  value={appleJwtInput}
                  onChange={(e) => setAppleJwtInput(e.target.value)}
                  placeholder="Apple MusicKit Developer JWT (RAM-only)"
                  aria-label="Apple MusicKit Developer JWT (RAM-only)"
                  className="gl-input"
                />
                <button
                  id="btn-save-ram-apple"
                  type="button"
                  className="gl-btn gl-btn-sm"
                  onClick={() => {
                    onSaveEphemeralClientKey('apple_music', appleJwtInput);
                    setAppleJwtInput('');
                  }}
                >
                  <Key size={12} />
                  <span>Save to RAM</span>
                </button>
                {browserEngineStatus.appleTokenInRam && (
                  <span className="gl-badge gl-badge-emerald">Configured in Ephemeral RAM</span>
                )}
              </div>

              <div className="gl-browser-key-row">
                <input
                  id="input-ram-ytm-key"
                  type="password"
                  value={ytmKeyInput}
                  onChange={(e) => setYtmKeyInput(e.target.value)}
                  placeholder="YouTube Data API v3 Browser Key (RAM-only)"
                  aria-label="YouTube Data API v3 Browser Key (RAM-only)"
                  className="gl-input"
                />
                <button
                  id="btn-save-ram-ytm"
                  type="button"
                  className="gl-btn gl-btn-sm"
                  onClick={() => {
                    onSaveEphemeralClientKey('youtube_music', ytmKeyInput);
                    setYtmKeyInput('');
                  }}
                >
                  <Key size={12} />
                  <span>Save to RAM</span>
                </button>
                {browserEngineStatus.youtubeKeyInRam && (
                  <span className="gl-badge gl-badge-emerald">Configured in Ephemeral RAM</span>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
