# GravityList

**GravityList** is a dark-mode personal music command center unifying **Apple Music** and **YouTube Music** into a single workspace for instant discovery, deterministic playlist transfers, and PostHog-style listening retention telemetry—engineered on a **Zero-PII**, **consent-first**, **pre-computed feed cache** architecture.

---

## Core Capabilities

- **Product Showcase Landing Page (`LandingView`)** — Linear/Raycast-inspired dark editorial product tour (`#landing`) featuring a 5-tab interactive Product Stage powered by real captured app screens, clickable jump-to-tab hotspots, 5 alternating feature highlight blocks, a Zero-PII storage comparison, and seamless `#landing` ↔ `#app[/<tab>]` hash routing (plus a `Product Tour` button in the app top bar).
- **Home Dashboard (`DashboardView`)** — Time-of-day Hero Relevance Engine (`94% Match • Based on your Afternoon Listening Habits`) served in `<50ms` from materialized feed buckets (`feed_morning`, `feed_afternoon`, `feed_night`), paired with Smart Activity Mixes and a graceful privacy state when habit learning is paused or disabled.
- **Custom Unified Top Charts (`UnifiedChartsView`)** — Merges Apple Music and YouTube Music chart snapshots from `shared_global_chart_cache` with real-time platform weighting sliders, dual-charting boost multipliers, rank movement badges (`▲`, `▼`, `NEW`), and one-click `Add to Playlist`.
- **Playlist Transfer Workspace (`PlaylistTransferView`)** — Two-column Apple Music ↔ YouTube Music migration and **Create New Merged Playlist** workflow with ISRC exact matching + normalized `title + artist + duration` fuzzy deduplication, explicit/clean mismatch guardrails, and live inline dry-run counts.
- **Stats for Nerds (`StatsForNerdsView`)** — PostHog-style 5-step Music Retention Funnel filterable by Source and Platform, Weekly Song Retention Cohort heatmap (`Week 0–4`), Platform Split metrics, Average Skip Velocity by Genre, and an expandable Raw Track Telemetry JSON Inspector.
- **Consent-First Sign-In & Connections Hub (`ConnectionsView` + `ConsentModal`)** — Granular OAuth scope controls (`Library Access`, `Listening Activity & Time-of-Day Habits`, `Telemetry & Retention Analytics`), **Pause Habit Learning**, **Clear Local & Cached Telemetry**, and live Pre-Computed Feed Cache diagnostics.
- **Persistent Mini-Player (`MiniPlayer`)** — Cross-platform playback controls with source platform badges, early-skip telemetry emission, and one-click **Save to Both** updating library state and retention funnel metrics in real time.

---

## Zero-PII Security Boundary

All persistence, feed caches, and analytics pipelines obey strict Zero-PII invariants enforced in `src/architecture/zeroPii.ts`:

1. **Salted Pseudonymous Identity (`anon_user_id`)** — Raw OAuth subject IDs are transformed via `deriveAnonUserIdSync()` / `deriveAnonUserIdSha256()` into salted `anon_<16-hex>` identifiers before entering caches, databases, or telemetry.
2. **Recursive PII Stripping (`sanitizeZeroPii()`)** — Every cache write and telemetry capture recursively removes 21 forbidden keys (`email`, `user_email`, `name`, `fullName`, `displayName`, `avatarUrl`, `raw_sub`, `oauthId`, `ip`, `phone`, etc.) before serialization.
3. **Ephemeral RAM-Only Session Profile (`ephemeralSessionMemory`)** — UI display labels/initials live strictly in volatile browser memory (`persistedToDisk: false`) and are discarded when the tab closes.
4. **Genuine Local Purge** — Triggering **Clear Local & Cached Telemetry** wipes all `gl:*` keys from browser `localStorage` (`feedCacheEngine.purgeLocalCache()` + `postHogZeroPiiAdapter.clearTelemetry()`) without immediately re-writing storage, while keeping an in-memory baseline live so the UI remains responsive.

---

## Twitter/X-Style Pre-Computed Feed Cache Architecture

Recommendations and global chart joins are **never** recomputed synchronously on page load. Instead, GravityList uses a three-tier materialized feed design:

| Tier | Technology | Key / Table Format | Target Latency | Role |
| :--- | :--- | :--- | :--- | :--- |
| **Browser Demo Tier** | Zero-PII `localStorage` + L1 `Map` (`src/architecture/feedCache.ts`) | `gl:feed:{anon_user_id}:{bucket}`<br>`gl:charts:shared_global_chart_cache`<br>`gl:telemetry:{anon_user_id}` | `<5ms` (`<50ms` budget) | Out-of-the-box frontend persistence with genuine DevTools-verifiable purge |
| **Production Hot Tier** | Redis (`GET` / `SET EX`) via `src/adapters/redisPostgresFeedAdapter.ts` | `gl:feed:{anon_user_id}:feed_morning\|afternoon\|night`<br>`gl:charts:shared_global_chart_cache` | `<10ms` | Edge-cached materialized JSON reads |
| **Production Durable Tier** | PostgreSQL 15+ JSONB (`src/adapters/schema.sql`) | `precomputed_feeds (anon_user_id, bucket_key)`<br>`shared_global_chart_cache`<br>`consent_scope_audit` | `<30ms` fallback | Durable JSONB store & async worker refresh target (zero PII columns by schema design) |

Background workers materialize each user's morning/afternoon/night buckets asynchronously via `triggerAsyncWorkerRefresh()`, writing sanitized JSON payloads with explicit `expires_at` timestamps.

---

## Swappable Adapter Guide

All external integrations are isolated behind TypeScript contracts in `src/adapters/interfaces.ts` and wired through `adapterRegistry` in `src/adapters/mockAdapters.ts`:

### 1. Apple MusicKit JS v3 (`AppleMusicKitAdapter`)
- Load Apple's MusicKit JS v3 script and configure with a signed developer JWT (`MusicKit.configure({ developerToken, app })`).
- Implement `authorize(scopes)` using `music.authorize()` and hash the opaque subject into `anon_user_id` via `deriveAnonUserIdSha256()`.
- Map `fetchPlaylists()`, `saveTrackToLibrary(isrc)`, and `createOrAppendPlaylist()` to Apple Music API `/v1/me/library/*` endpoints.

### 2. Google OAuth 2.0 / `ytmusicapi` (`YouTubeMusicAdapter`)
- Route OAuth 2.0 authorization through a lightweight backend proxy wrapping `ytmusicapi` with encrypted, short-lived refresh tokens.
- Never return raw Google email/profile fields to persistent storage; derive `anon_user_id` server-side before returning session payloads.

### 3. Production Redis + PostgreSQL Cache (`FeedCacheStoreAdapter`)
- Provision PostgreSQL 15+ tables with `src/adapters/schema.sql`.
- Instantiate `RedisPostgresFeedAdapter` from `src/adapters/redisPostgresFeedAdapter.ts` passing any client matching `RedisClientLike` (e.g., `ioredis` or `node-redis`) and `PostgresPoolLike` (e.g., `pg.Pool`):

```ts
import { RedisPostgresFeedAdapter } from './src/adapters/redisPostgresFeedAdapter';

const feedCache = new RedisPostgresFeedAdapter({
  redis: redisClient,
  postgres: pgPool,
  keyPrefix: 'gl',
  defaultTtlSeconds: 3600,
});
```

### 4. PostHog Zero-PII Telemetry (`AnalyticsTelemetryAdapter`)
- Initialize `posthog-js` (or `posthog-node`) with `person_profiles: 'never'`, `ip: false`, and `distinct_id = anon_user_id`.
- Gate every `posthog.capture()` call behind `consent.telemetryAnalytics` and pass payloads through `sanitizeZeroPii()` before emission.

---

## Free Hosting on GitHub Pages

GravityList is pre-configured for zero-cost static hosting on **GitHub Pages** at:

`https://karthikkun.github.io/gravitylist/`

- **Subpath-safe assets**: `vite.config.ts` sets `base: './'` so all JS, CSS, album covers, and captured product screens resolve cleanly under `/gravitylist/`, custom domains, local preview, and `SINGLEFILE=1`.
- **Zero-404 SPA routing**: All views use URL hash routing (`#landing`, `#app`, `#app/dashboard`, `#app/charts`, `#app/transfer`, `#app/stats`, `#app/connections`, plus short `#dashboard` / `#stats` aliases).
- **Automated CI/CD**: `.github/workflows/deploy-pages.yml` runs `npm ci`, `npm run test && npm run lint`, `npm run build`, and deploys `./dist` on every push to `main` (or manual `workflow_dispatch`).

### One-Click Enablement
1. Open your repository on GitHub and go to **Settings → Pages**.
2. Under **Build and deployment**, set **Source** to **GitHub Actions**.
3. Merge to `main` (or trigger **Deploy GravityList to GitHub Pages** via the **Actions** tab) to publish live to `https://karthikkun.github.io/gravitylist/`.

---

## Project Structure

```text
.github/
├── PULL_REQUEST_TEMPLATE.md             # Zero-PII, SemVer & test checklist for PRs
└── workflows/
    ├── deploy-pages.yml                 # Automated CI/CD deployment to GitHub Pages
    └── release.yml                      # Automated SemVer (v*.*.*) GitHub Releases
src/
├── types/gravity.ts                     # Domain types for tracks, feeds, charts, transfers, funnels, telemetry
├── architecture/
│   ├── zeroPii.ts                       # Salted anon_user_id hashing, recursive PII stripper, RAM-only session
│   ├── feedCache.ts                     # <50ms pre-computed feed cache + Zero-PII localStorage persistence
│   ├── calculations.ts                  # Pure chart weighting, playlist dedupe, and 5-step funnel math
│   ├── routing.ts                       # Pure URL hash router (#landing, #app/<tab>, #<tab>)
│   └── gravity.test.ts                  # Vitest unit test suite covering core invariants
├── adapters/
│   ├── interfaces.ts                    # Swappable platform, cache, and telemetry adapter contracts
│   ├── mockAdapters.ts                  # Out-of-the-box adapters + Zero-PII telemetry localStorage store
│   ├── schema.sql                       # Production PostgreSQL 15+ Zero-PII DDL
│   └── redisPostgresFeedAdapter.ts      # Production Redis + Postgres JSONB write-through adapter template
├── assets/
│   ├── cover_*.jpg                      # 6 editorial album covers
│   └── screens/screen_*.jpg             # 5 verified Phase 1 app captures for LandingView
├── data/mockCatalog.ts                  # 16 ISRC-verified tracks, feeds, charts, playlists, funnels, cohorts
├── components/                          # Sidebar, MiniPlayer, ConsentModal, PlatformBadge
├── views/                               # LandingView, Dashboard, UnifiedCharts, PlaylistTransfer, StatsForNerds, Connections
└── styles/                              # tokens.css, app.css, and scoped landing.css (#0B0F17 / #131A26)
tests/
└── e2e/verify_gravitylist.py            # Opaque-box Playwright E2E suite (phase1, full, singlefile modes)
```

---

## Development, Testing & Build Commands

```bash
# Install dependencies
npm install

# Start local Vite dev server
npm run dev

# Run Vitest unit test suite (Zero-PII, <50ms cache & purge, chart weighting, transfer dedupe, funnel math, routing)
npm run test

# Run Oxlint static analysis
npm run lint

# Typecheck (tsc -b) + production bundle (outputs to dist/ with relative ./assets/ paths)
npm run build

# Compile self-contained single-file HTML preview artifact (outputs to dist-single/index.html)
SINGLEFILE=1 npm run build

# Preview production build locally
npm run preview
```

---

## Versioning & Releases (SemVer 2.0.0)

GravityList adheres to [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html) (starting at `v0.1.0`) and maintains release history in [CHANGELOG.md](./CHANGELOG.md):

- `fix:` commits → **PATCH** bump (`npm version patch`)
- `feat:` commits → **MINOR** bump (`npm version minor`)
- `BREAKING CHANGE:` / `!:` commits → **MAJOR** bump (`npm version major`)

Pushing a SemVer tag (`git push origin main --follow-tags`) automatically triggers `.github/workflows/release.yml`, verifying tests, lint, and build before publishing a GitHub Release with auto-generated release notes.

---

## Contributing

Contributions are warmly welcomed! Please read [CONTRIBUTING.md](./CONTRIBUTING.md) for fork/branch guidelines, Conventional Commits, Zero-PII guardrails, and our dedicated **Working with Antigravity** contributor guide.

---

## License

GravityList is open-source software licensed under the [MIT License](./LICENSE).

