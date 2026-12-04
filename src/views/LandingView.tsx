import React, { useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  Database,
  LayoutDashboard,
  Link2,
  Lock,
  Shield,
  ShieldCheck,
  Sliders,
  Sparkles,
  TrendingUp,
  XCircle,
  Zap,
} from 'lucide-react';
import screenCharts from '../assets/screens/screen_charts.jpg';
import screenConnections from '../assets/screens/screen_connections.jpg';
import screenDashboard from '../assets/screens/screen_dashboard.jpg';
import screenStats from '../assets/screens/screen_stats.jpg';
import screenTransfer from '../assets/screens/screen_transfer.jpg';
import '../styles/landing.css';
import type { NavTab } from '../types/gravity';

export interface LandingViewProps {
  onLaunchApp: (targetTab?: NavTab) => void;
  onOpenConsentPreview: () => void;
  anonUserId: string;
  cacheLatencyMs: number;
}

interface StageTabDefinition {
  id: NavTab;
  label: string;
  urlPath: string;
  image: string;
  imageAlt: string;
  badge: string;
  hotspots: {
    label: string;
    tone: 'apple' | 'coral' | 'indigo' | 'emerald';
  }[];
}

const STAGE_TABS: StageTabDefinition[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    urlPath: 'gravitylist.app/#app/dashboard',
    image: screenDashboard,
    imageAlt: 'GravityList Home Dashboard showing 94% Match Afternoon Pulse and Smart Activity Mixes',
    badge: 'Pre-Computed <50ms',
    hotspots: [
      { label: '94% Afternoon Match', tone: 'apple' },
      { label: 'Morning / Afternoon / Night Buckets', tone: 'indigo' },
      { label: '4 Smart Activity Mixes', tone: 'emerald' },
    ],
  },
  {
    id: 'charts',
    label: 'Unified Charts',
    urlPath: 'gravitylist.app/#app/charts',
    image: screenCharts,
    imageAlt: 'GravityList Unified Charts with Apple Music and YouTube Music platform weighting sliders',
    badge: 'shared_global_chart_cache',
    hotspots: [
      { label: 'Live AM / YTM Weighting Slider', tone: 'coral' },
      { label: 'Dual-Chart ISRC Boost', tone: 'indigo' },
      { label: 'One-Click Add to Playlist', tone: 'emerald' },
    ],
  },
  {
    id: 'transfer',
    label: 'Transfer Playlists',
    urlPath: 'gravitylist.app/#app/transfer',
    image: screenTransfer,
    imageAlt: 'GravityList Playlist Transfer Workspace showing ISRC and fuzzy deduplication summary',
    badge: 'ISRC + Fuzzy Dedupe',
    hotspots: [
      { label: '142 Ready • 12 Dupes Skipped', tone: 'emerald' },
      { label: 'Create New Merged Playlist', tone: 'apple' },
      { label: 'Explicit / Clean Guardrail', tone: 'coral' },
    ],
  },
  {
    id: 'stats',
    label: 'Stats for Nerds',
    urlPath: 'gravitylist.app/#app/stats',
    image: screenStats,
    imageAlt: 'GravityList Stats for Nerds with PostHog 5-step retention funnel and weekly cohort heatmap',
    badge: 'PostHog Zero-PII',
    hotspots: [
      { label: '5-Step Retention Funnel', tone: 'indigo' },
      { label: 'Weekly Song Cohort Heatmap', tone: 'indigo' },
      { label: 'Expandable Zero-PII JSON Inspector', tone: 'emerald' },
    ],
  },
  {
    id: 'connections',
    label: 'Privacy Hub',
    urlPath: 'gravitylist.app/#app/connections',
    image: screenConnections,
    imageAlt: 'GravityList Connections and Privacy Hub with live OAuth scopes and cache diagnostics',
    badge: 'Zero-PII Verified',
    hotspots: [
      { label: 'OAuth Consent Card Controls', tone: 'emerald' },
      { label: 'Pause Habit Learning Toggle', tone: 'coral' },
      { label: 'Clear Local & Cached Telemetry', tone: 'apple' },
    ],
  },
];

const TAB_ICONS: Record<NavTab, React.FC<{ size?: number }>> = {
  dashboard: LayoutDashboard,
  charts: TrendingUp,
  transfer: ArrowLeftRight,
  stats: Activity,
  connections: Link2,
};

export const LandingView: React.FC<LandingViewProps> = ({
  onLaunchApp,
  onOpenConsentPreview,
  anonUserId,
  cacheLatencyMs,
}) => {
  const [activeStageId, setActiveStageId] = useState<NavTab>('dashboard');

  const activeStage = STAGE_TABS.find((t) => t.id === activeStageId) ?? STAGE_TABS[0];

  const handleSmoothScroll = (sectionId: string) => (e: React.MouseEvent<HTMLAnchorElement | HTMLButtonElement>) => {
    e.preventDefault();
    const target = document.getElementById(sectionId);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div className="gl-land-page">
      {/* Sticky Top Navigation */}
      <header className="gl-land-nav">
        <div className="gl-land-nav-inner">
          <button
            type="button"
            className="gl-land-brand"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            aria-label="GravityList home"
          >
            <span className="gl-land-brand-mark" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                <circle cx="12" cy="12" r="9" stroke="#FA2D48" strokeWidth="1.75" strokeOpacity="0.92" />
                <circle cx="12" cy="12" r="5" stroke="#FF5630" strokeWidth="1.75" strokeOpacity="0.92" />
                <circle cx="12" cy="12" r="2" fill="#818CF8" />
                <path d="M18.4 5.6L14 10" stroke="#F1F5F9" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            </span>
            <span className="gl-land-brand-name">GravityList</span>
            <span className="gl-land-version-pill">v0.1.0</span>
          </button>

          <nav className="gl-land-links" aria-label="Landing sections">
            <a href="#features" className="gl-land-link" onClick={handleSmoothScroll('features')}>
              Features
            </a>
            <a href="#live-screens" className="gl-land-link" onClick={handleSmoothScroll('live-screens')}>
              Live Screens
            </a>
            <a href="#architecture" className="gl-land-link" onClick={handleSmoothScroll('architecture')}>
              Zero-PII Architecture
            </a>
          </nav>

          <div className="gl-land-nav-actions">
            <button
              id="btn-landing-nav-launch"
              type="button"
              className="gl-btn gl-btn-primary gl-btn-sm"
              onClick={() => onLaunchApp('dashboard')}
            >
              <span>Launch App</span>
              <ArrowRight size={14} />
            </button>
          </div>
        </div>
      </header>

      <main>
        {/* Hero Showcase */}
        <section className="gl-land-hero">
          <div className="gl-land-container">
            <div className="gl-land-eyebrow">
              <span className="gl-land-eyebrow-dot" aria-hidden="true" />
              <span>Zero-PII • Pre-Computed &lt;50ms Feed Architecture</span>
            </div>

            <h1 className="gl-land-hero-title">
              Unify{' '}
              <span className="gl-land-gradient-text">
                Apple&nbsp;Music &amp; YouTube&nbsp;Music
              </span>{' '}
              in one zero-PII command center.
            </h1>

            <p className="gl-land-hero-sub">
              GravityList merges your listening worlds into instant pre-computed time-of-day mixes,
              custom-weighted charts, deterministic ISRC playlist transfers, and PostHog-style
              retention telemetry—without ever storing your email, name, avatar, or raw OAuth ID.
            </p>

            <div className="gl-land-hero-ctas">
              <button
                id="btn-landing-hero-launch"
                type="button"
                className="gl-btn gl-btn-primary gl-land-cta-lg"
                onClick={() => onLaunchApp('dashboard')}
              >
                <Sparkles size={15} />
                <span>Open Command Center</span>
                <ArrowRight size={15} />
              </button>

              <button
                type="button"
                className="gl-btn gl-land-cta-lg"
                onClick={handleSmoothScroll('live-screens')}
              >
                <span>Explore Live Screens</span>
              </button>
            </div>

            <div className="gl-land-metrics" aria-label="Architecture guarantees">
              <div className="gl-land-metric-card">
                <span className="gl-land-metric-val mono tabular">
                  &lt;{Math.max(5, Math.ceil(cacheLatencyMs))}ms
                </span>
                <span className="gl-land-metric-label">
                  Pre-computed cache reads ({cacheLatencyMs.toFixed(1)}ms live)
                </span>
              </div>
              <div className="gl-land-metric-card">
                <span className="gl-land-metric-val mono tabular">0 PII</span>
                <span className="gl-land-metric-label">
                  Personal fields persisted to storage or telemetry
                </span>
              </div>
              <div className="gl-land-metric-card">
                <span className="gl-land-metric-val mono">ISRC + Fuzzy</span>
                <span className="gl-land-metric-label">
                  Deterministic cross-platform deduplication
                </span>
              </div>
              <div className="gl-land-metric-card">
                <span className="gl-land-metric-val tabular">5 Views</span>
                <span className="gl-land-metric-label">
                  Integrated workspace + persistent Save-to-Both player
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Interactive Framed Product Stage */}
        <section id="live-screens" className="gl-land-section">
          <div className="gl-land-container">
            <div className="gl-land-section-head">
              <div className="gl-land-section-tag">
                <Zap size={13} />
                <span>Real Verified Application Screens</span>
              </div>
              <h2 className="gl-land-section-title">Inspect every workspace before you launch</h2>
              <p className="gl-land-section-desc">
                Switch between live-captured views of the GravityList SPA and click any highlight
                hotspot to jump directly into that exact tab.
              </p>
            </div>

            <div className="gl-land-stage-tabs-wrap">
              <div className="gl-land-stage-tabs" role="tablist" aria-label="GravityList workspaces">
                {STAGE_TABS.map((tab) => {
                  const Icon = TAB_ICONS[tab.id];
                  const active = tab.id === activeStage.id;
                  return (
                    <button
                      key={tab.id}
                      id={`btn-stage-tab-${tab.id}`}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={`gl-land-stage-tab ${active ? 'is-active' : ''}`}
                      onClick={() => setActiveStageId(tab.id)}
                    >
                      <Icon size={15} />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="gl-land-browser">
              <div className="gl-land-browser-bar">
                <div className="gl-land-window-dots" aria-hidden="true">
                  <span className="gl-land-dot is-red" />
                  <span className="gl-land-dot is-amber" />
                  <span className="gl-land-dot is-green" />
                </div>

                <div className="gl-land-url-bar">{activeStage.urlPath}</div>

                <span className="gl-badge gl-badge-indigo mono">
                  <Zap size={11} />
                  <span>{activeStage.badge}</span>
                </span>
              </div>

              <div className="gl-land-stage-viewport">
                <img
                  key={activeStage.id}
                  src={activeStage.image}
                  alt={activeStage.imageAlt}
                  decoding="async"
                  className="gl-land-stage-img"
                />
              </div>

              <div className="gl-land-stage-footer">
                <div className="gl-land-hotspots">
                  {activeStage.hotspots.map((spot) => (
                    <button
                      key={spot.label}
                      type="button"
                      className="gl-land-hotspot-btn"
                      onClick={() => onLaunchApp(activeStage.id)}
                    >
                      <span
                        className={`gl-land-hotspot-dot is-${spot.tone}`}
                        aria-hidden="true"
                      />
                      <span>{spot.label}</span>
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  className="gl-btn gl-btn-primary gl-btn-sm"
                  onClick={() => onLaunchApp(activeStage.id)}
                >
                  <span>Open this screen live</span>
                  <ArrowRight size={14} />
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* 5 Alternating Editorial Feature Highlights */}
        <section id="features" className="gl-land-section">
          <div className="gl-land-container">
            <div className="gl-land-section-head">
              <div className="gl-land-section-tag">
                <Sparkles size={13} />
                <span>Engineered for Speed &amp; Signal</span>
              </div>
              <h2 className="gl-land-section-title">
                Built like a modern telemetry tool, tuned for music obsessives
              </h2>
              <p className="gl-land-section-desc">
                Every workflow in GravityList pairs instant pre-computed data pipelines with
                transparent, consent-gated controls across Apple Music and YouTube Music.
              </p>
            </div>

            <div className="gl-land-features-stack">
              {/* Feature 1: Instant <50ms Pre-Computed Relevance */}
              <article className="gl-land-feature-row">
                <div className="gl-land-feature-copy">
                  <span className="gl-land-feature-kicker is-apple">
                    <Zap size={12} />
                    <span>Instant &lt;50ms Pre-Computed Relevance</span>
                  </span>
                  <h3 className="gl-land-feature-title">
                    94% Match • Afternoon Pulse served before your first click settles
                  </h3>
                  <p className="gl-land-feature-desc">
                    Instead of recomputing recommendations synchronously on page load, background
                    workers materialize <code className="mono">feed_morning</code>,{' '}
                    <code className="mono">feed_afternoon</code>, and{' '}
                    <code className="mono">feed_night</code> JSON buckets for sub-50ms reads.
                  </p>
                  <ul className="gl-land-bullets">
                    <li className="gl-land-bullet">
                      <CheckCircle2 size={15} color="#34d399" className="gl-land-bullet-icon" />
                      <span>Instant switching across Morning, Afternoon, and Night habit buckets</span>
                    </li>
                    <li className="gl-land-bullet">
                      <CheckCircle2 size={15} color="#34d399" className="gl-land-bullet-icon" />
                      <span>Four Smart Activity Mixes with live AM / YTM platform ratios</span>
                    </li>
                    <li className="gl-land-bullet">
                      <CheckCircle2 size={15} color="#34d399" className="gl-land-bullet-icon" />
                      <span>Graceful non-intrusive privacy state whenever habit learning is paused</span>
                    </li>
                  </ul>
                  <button
                    type="button"
                    className="gl-btn gl-btn-primary"
                    onClick={() => onLaunchApp('dashboard')}
                  >
                    <span>Explore Dashboard Live</span>
                    <ArrowRight size={14} />
                  </button>
                </div>

                <div className="gl-land-feature-media">
                  <div className="gl-land-feature-frame">
                    <img
                      src={screenDashboard}
                      alt="GravityList Home Dashboard with 94% Match Afternoon Pulse"
                      decoding="async"
                      className="gl-land-feature-img"
                    />
                    <div className="gl-land-feature-caption">
                      <span className="mono">gl:feed:{anonUserId.slice(0, 10)}…:feed_afternoon</span>
                      <span className="gl-badge gl-badge-emerald mono">&lt;50ms Cache Hit</span>
                    </div>
                  </div>
                </div>
              </article>

              {/* Feature 2: Unified Charts You Control */}
              <article className="gl-land-feature-row is-reversed">
                <div className="gl-land-feature-copy">
                  <span className="gl-land-feature-kicker is-coral">
                    <Sliders size={12} />
                    <span>Unified Charts You Control</span>
                  </span>
                  <h3 className="gl-land-feature-title">
                    Dial in Apple Music vs. YouTube Music weighting in real time
                  </h3>
                  <p className="gl-land-feature-desc">
                    Read once from <code className="mono">shared_global_chart_cache</code> and
                    re-rank every track client-side using a continuous platform split slider and a
                    dual-chart ISRC crossover multiplier.
                  </p>
                  <ul className="gl-land-bullets">
                    <li className="gl-land-bullet">
                      <CheckCircle2 size={15} color="#34d399" className="gl-land-bullet-icon" />
                      <span>Continuous 0–100% Apple Music / YouTube Music weighting slider</span>
                    </li>
                    <li className="gl-land-bullet">
                      <CheckCircle2 size={15} color="#34d399" className="gl-land-bullet-icon" />
                      <span>Dual-chart boost multiplier (1.0x–2.0x) highlighting ISRC crossovers</span>
                    </li>
                    <li className="gl-land-bullet">
                      <CheckCircle2 size={15} color="#34d399" className="gl-land-bullet-icon" />
                      <span>Rank movement indicators (▲ / ▼ / NEW) and one-click Add to Playlist</span>
                    </li>
                  </ul>
                  <button
                    type="button"
                    className="gl-btn"
                    onClick={() => onLaunchApp('charts')}
                  >
                    <span>Tune Unified Charts</span>
                    <ArrowRight size={14} />
                  </button>
                </div>

                <div className="gl-land-feature-media">
                  <div className="gl-land-feature-frame">
                    <img
                      src={screenCharts}
                      alt="GravityList Unified Top Charts with custom platform weighting controls"
                      decoding="async"
                      className="gl-land-feature-img"
                    />
                    <div className="gl-land-feature-caption">
                      <span className="mono">shared_global_chart_cache • 16 ISRC-linked tracks</span>
                      <span className="gl-badge gl-badge-ytm">AM + YTM Merged</span>
                    </div>
                  </div>
                </div>
              </article>

              {/* Feature 3: Deterministic Playlist Transfers */}
              <article className="gl-land-feature-row">
                <div className="gl-land-feature-copy">
                  <span className="gl-land-feature-kicker is-emerald">
                    <ArrowLeftRight size={12} />
                    <span>Deterministic Playlist Transfers</span>
                  </span>
                  <h3 className="gl-land-feature-title">
                    142 tracks ready to transfer • 12 duplicates skipped before commit
                  </h3>
                  <p className="gl-land-feature-desc">
                    Migrate playlists between Apple Music and YouTube Music—or spin up a merged
                    cross-platform playlist—with live dry-run totals backed by ISRC matching and
                    normalized <code className="mono">title + artist + duration</code> fuzzy dedupe.
                  </p>
                  <ul className="gl-land-bullets">
                    <li className="gl-land-bullet">
                      <CheckCircle2 size={15} color="#34d399" className="gl-land-bullet-icon" />
                      <span>Remove duplicate tracks via exact ISRC or fuzzy metadata fingerprints</span>
                    </li>
                    <li className="gl-land-bullet">
                      <CheckCircle2 size={15} color="#34d399" className="gl-land-bullet-icon" />
                      <span>Skip explicit/clean version mismatches with instant count recalculation</span>
                    </li>
                    <li className="gl-land-bullet">
                      <CheckCircle2 size={15} color="#34d399" className="gl-land-bullet-icon" />
                      <span>Preserve original sequence order or merge two catalogs cleanly</span>
                    </li>
                  </ul>
                  <button
                    type="button"
                    className="gl-btn"
                    onClick={() => onLaunchApp('transfer')}
                  >
                    <span>Open Transfer Workspace</span>
                    <ArrowRight size={14} />
                  </button>
                </div>

                <div className="gl-land-feature-media">
                  <div className="gl-land-feature-frame">
                    <img
                      src={screenTransfer}
                      alt="GravityList Playlist Transfer Workspace with ISRC and fuzzy dedupe controls"
                      decoding="async"
                      className="gl-land-feature-img"
                    />
                    <div className="gl-land-feature-caption">
                      <span className="mono">ISRC exact + fuzzy dedupe dry-run</span>
                      <span className="gl-badge gl-badge-emerald">142 Ready • 12 Skipped</span>
                    </div>
                  </div>
                </div>
              </article>

              {/* Feature 4: PostHog-Style Stats for Nerds */}
              <article className="gl-land-feature-row is-reversed">
                <div className="gl-land-feature-copy">
                  <span className="gl-land-feature-kicker is-indigo">
                    <Activity size={12} />
                    <span>PostHog-Style Stats for Nerds</span>
                  </span>
                  <h3 className="gl-land-feature-title">
                    Retention funnels, weekly song cohorts &amp; raw zero-PII JSON
                  </h3>
                  <p className="gl-land-feature-desc">
                    Track how discovered songs actually stick in your library across a 5-step
                    conversion funnel, inspect Week 0–4 cohort decay, compare skip velocity by
                    genre, and audit every emitted telemetry payload live.
                  </p>
                  <ul className="gl-land-bullets">
                    <li className="gl-land-bullet">
                      <CheckCircle2 size={15} color="#818cf8" className="gl-land-bullet-icon" />
                      <span>Filterable 5-step retention funnel with live Save-to-Both updates</span>
                    </li>
                    <li className="gl-land-bullet">
                      <CheckCircle2 size={15} color="#818cf8" className="gl-land-bullet-icon" />
                      <span>6-week Song Retention Cohort heatmap &amp; genre skip-velocity breakdown</span>
                    </li>
                    <li className="gl-land-bullet">
                      <CheckCircle2 size={15} color="#818cf8" className="gl-land-bullet-icon" />
                      <span>Expandable Raw Track Telemetry Inspector verifying pii_stripped: true</span>
                    </li>
                  </ul>
                  <button
                    type="button"
                    className="gl-btn gl-btn-indigo"
                    onClick={() => onLaunchApp('stats')}
                  >
                    <span>Inspect Stats for Nerds</span>
                    <ArrowRight size={14} />
                  </button>
                </div>

                <div className="gl-land-feature-media">
                  <div className="gl-land-feature-frame">
                    <img
                      src={screenStats}
                      alt="GravityList Stats for Nerds showing 5-step retention funnel and cohort heatmap"
                      decoding="async"
                      className="gl-land-feature-img"
                    />
                    <div className="gl-land-feature-caption">
                      <span className="mono">person_profiles: &apos;never&apos; • ip: false</span>
                      <span className="gl-badge gl-badge-indigo">PostHog Analytics</span>
                    </div>
                  </div>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* Feature 5: Zero-PII & Consent-First Architecture */}
        <section id="architecture" className="gl-land-section">
          <div className="gl-land-container">
            <div className="gl-land-arch-card">
              <div className="gl-land-arch-header">
                <div>
                  <span className="gl-land-feature-kicker is-emerald">
                    <ShieldCheck size={12} />
                    <span>Zero-PII &amp; Consent-First by Architecture</span>
                  </span>
                  <h2 className="gl-land-feature-title" style={{ marginBottom: 8 }}>
                    Privacy enforced in schema, sanitizer, and local storage
                  </h2>
                  <p className="gl-land-feature-desc" style={{ marginBottom: 0, maxWidth: 680 }}>
                    Every cache entry and telemetry event passes through{' '}
                    <code className="mono">sanitizeZeroPii()</code> before touching disk. Display
                    labels stay strictly in ephemeral RAM and disappear when your tab closes.
                  </p>
                </div>

                <div className="gl-badge gl-badge-emerald mono">
                  <Lock size={12} />
                  <span>Active ID: {anonUserId}</span>
                </div>
              </div>

              <div className="gl-land-arch-compare">
                <div className="gl-land-arch-col is-stored">
                  <h3 className="gl-land-arch-col-head" style={{ color: '#34d399' }}>
                    <Database size={16} />
                    <span>Stored (Zero-PII Pseudonymous Only)</span>
                  </h3>
                  <ul className="gl-land-arch-list">
                    <li className="gl-land-arch-item">
                      <CheckCircle2 size={14} color="#34d399" className="gl-land-bullet-icon" />
                      <span>
                        <strong>Salted <code className="mono">anon_user_id</code></strong> (
                        <code className="mono">{anonUserId}</code>) derived via salted hash
                      </span>
                    </li>
                    <li className="gl-land-arch-item">
                      <CheckCircle2 size={14} color="#34d399" className="gl-land-bullet-icon" />
                      <span>
                        <strong>Track ISRCs &amp; Match Confidence</strong> for deterministic
                        cross-platform joins
                      </span>
                    </li>
                    <li className="gl-land-arch-item">
                      <CheckCircle2 size={14} color="#34d399" className="gl-land-bullet-icon" />
                      <span>
                        <strong>Materialized JSON Feed Buckets</strong> (
                        <code className="mono">feed_morning</code>,{' '}
                        <code className="mono">feed_afternoon</code>,{' '}
                        <code className="mono">feed_night</code>)
                      </span>
                    </li>
                    <li className="gl-land-arch-item">
                      <CheckCircle2 size={14} color="#34d399" className="gl-land-bullet-icon" />
                      <span>
                        <strong>Consent-Gated Telemetry</strong> with{' '}
                        <code className="mono">pii_stripped: true</code> &amp; one-click purge
                      </span>
                    </li>
                  </ul>
                </div>

                <div className="gl-land-arch-col is-never">
                  <h3 className="gl-land-arch-col-head" style={{ color: '#ff8596' }}>
                    <XCircle size={16} />
                    <span>Never Stored (Recursively Stripped)</span>
                  </h3>
                  <ul className="gl-land-arch-list">
                    <li className="gl-land-arch-item">
                      <XCircle size={14} color="#fa2d48" className="gl-land-bullet-icon" />
                      <span>
                        <strong>Email Address</strong> (<code className="mono">email</code>,{' '}
                        <code className="mono">user_email</code>)
                      </span>
                    </li>
                    <li className="gl-land-arch-item">
                      <XCircle size={14} color="#fa2d48" className="gl-land-bullet-icon" />
                      <span>
                        <strong>Real Name &amp; Avatar URL</strong> (
                        <code className="mono">fullName</code>,{' '}
                        <code className="mono">displayName</code>,{' '}
                        <code className="mono">avatarUrl</code>)
                      </span>
                    </li>
                    <li className="gl-land-arch-item">
                      <XCircle size={14} color="#fa2d48" className="gl-land-bullet-icon" />
                      <span>
                        <strong>Raw OAuth Subject Tokens</strong> (
                        <code className="mono">raw_sub</code>,{' '}
                        <code className="mono">oauthId</code>,{' '}
                        <code className="mono">google_id</code>,{' '}
                        <code className="mono">apple_id</code>)
                      </span>
                    </li>
                    <li className="gl-land-arch-item">
                      <XCircle size={14} color="#fa2d48" className="gl-land-bullet-icon" />
                      <span>
                        <strong>IP Addresses &amp; Phone Numbers</strong> (
                        <code className="mono">ip</code>,{' '}
                        <code className="mono">ip_address</code>,{' '}
                        <code className="mono">phone</code>)
                      </span>
                    </li>
                  </ul>
                </div>
              </div>

              <div className="gl-land-arch-bottom">
                <div>
                  <h3 className="gl-land-feature-title" style={{ fontSize: 21, marginBottom: 8 }}>
                    Granular OAuth Scopes &amp; Instant Local Storage Purge
                  </h3>
                  <p className="gl-land-feature-desc" style={{ marginBottom: 0 }}>
                    Preview the Consent-First OAuth Card right here, or jump into the Privacy Hub to
                    toggle Listening Activity, pause habit learning, trigger async worker refreshes,
                    and wipe every <code className="mono">gl:*</code> key from browser storage.
                  </p>
                  <div className="gl-land-arch-actions">
                    <button
                      id="btn-landing-consent-preview"
                      type="button"
                      className="gl-btn gl-btn-primary"
                      onClick={onOpenConsentPreview}
                    >
                      <Shield size={14} />
                      <span>Preview Consent Card</span>
                    </button>
                    <button
                      type="button"
                      className="gl-btn"
                      onClick={() => onLaunchApp('connections')}
                    >
                      <span>Open Privacy Hub</span>
                      <ArrowRight size={14} />
                    </button>
                  </div>
                </div>

                <div className="gl-land-feature-frame">
                  <img
                    src={screenConnections}
                    alt="GravityList Connections and Privacy Hub with Zero-PII controls"
                    decoding="async"
                    className="gl-land-feature-img"
                  />
                  <div className="gl-land-feature-caption">
                    <span className="mono">Ephemeral RAM session • persistedToDisk: false</span>
                    <span className="gl-badge gl-badge-emerald">0 PII Fields</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Closing CTA Band */}
        <section className="gl-land-section" style={{ paddingTop: 12 }}>
          <div className="gl-land-container">
            <div className="gl-land-cta-band">
              <h2 className="gl-land-cta-title">Ready to explore GravityList live?</h2>
              <p className="gl-land-cta-sub">
                Launch the full interactive 5-view Command Center with pre-computed feeds, live
                chart weighting sliders, ISRC playlist transfers, and PostHog-style retention
                telemetry.
              </p>
              <div className="gl-land-hero-ctas" style={{ marginBottom: 0 }}>
                <button
                  type="button"
                  className="gl-btn gl-btn-primary gl-land-cta-lg"
                  onClick={() => onLaunchApp('dashboard')}
                >
                  <span>Launch GravityList</span>
                  <ArrowRight size={15} />
                </button>
                <button
                  type="button"
                  className="gl-btn gl-land-cta-lg"
                  onClick={onOpenConsentPreview}
                >
                  <Shield size={15} color="#34d399" />
                  <span>Preview Consent Card</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Minimal Footer */}
      <footer className="gl-land-footer">
        <div className="gl-land-container">
          <div className="gl-land-footer-inner">
            <span>
              <strong>GravityList</strong> v0.1.0 • MIT License • Semantic Versioning 2.0.0
            </span>
            <span className="gl-land-footer-stack">
              Apple MusicKit JS v3 • Google OAuth / ytmusicapi • Redis/Postgres • PostHog Zero-PII
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
};
