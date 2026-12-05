# Changelog

All notable changes to **GravityList** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- `ci.yml` workflow: runs tests, lint and build on every pull request into `main`.

## [0.1.0] - 2026-12-04

### Added
- **Zero-PII Security Boundary (`src/architecture/zeroPii.ts`)**: Salted `anon_user_id` derivation, recursive `sanitizeZeroPii()` stripper across 21 forbidden PII keys, and ephemeral RAM-only session display profiles (`persistedToDisk: false`).
- **Pre-Computed Feed Cache (`src/architecture/feedCache.ts`)**: Sub-50ms reads for `feed_morning`, `feed_afternoon`, `feed_night`, and `shared_global_chart_cache`, backed by sanitized browser `localStorage` (`gl:*`) with genuine full-wipe purge and async worker refresh simulation.
- **5 Core Command Center Views**:
  - **Home Dashboard (`DashboardView`)**: Hero Relevance Engine (`94% Match • Based on your Afternoon Listening Habits`), Morning/Afternoon/Night bucket switching, 4 Smart Activity Mixes, and graceful privacy state when habit learning is paused/disabled.
  - **Custom Unified Top Charts (`UnifiedChartsView`)**: Merged Apple Music + YouTube Music charts with continuous platform weighting slider, dual-chart ISRC boost multiplier, rank deltas (`▲`, `▼`, `NEW`), and `Add to Playlist`.
  - **Playlist Transfer Workspace (`PlaylistTransferView`)**: Two-column migration and Create New Merged Playlist workflow with ISRC exact + fuzzy deduplication (`142 tracks ready to transfer • 12 duplicates skipped`), explicit/clean mismatch filtering, and order preservation.
  - **Stats for Nerds (`StatsForNerdsView`)**: PostHog-style 5-step retention funnel filterable by Source and Platform, Weekly Song Retention Cohort heatmap (`Week 0–4`), Platform Split metrics, Genre Skip Velocity, and expandable Raw Track Telemetry JSON Inspector.
  - **Connections & Privacy Hub (`ConnectionsView` + `ConsentModal`)**: Consent-First OAuth scope controls, Pause Habit Learning toggle, Clear Local & Cached Telemetry, Restore Demo Telemetry, and Pre-Computed Cache Bucket Inspector.
- **Persistent Shell & Mini-Player (`Sidebar`, `MiniPlayer`)**: Collapsible left sidebar, mobile top navigation strip, 1-second playback ticker, early-skip telemetry capture, and one-click `Save to Both`.
- **Phase 2 Product Showcase Landing Page (`LandingView` + `landing.css`)**: Sticky top navigation, Hero Showcase, 5-tab interactive Product Stage displaying real captured app screens with clickable hotspots, 5 alternating editorial feature highlights, Zero-PII comparison card, and seamless `#landing` ↔ `#app[/<tab>]` hash routing with a `Product Tour` toggle.
- **Production Infrastructure Templates**: Zero-PII PostgreSQL 15+ DDL (`src/adapters/schema.sql`) and Redis + Postgres JSONB write-through adapter template (`src/adapters/redisPostgresFeedAdapter.ts`).
- **Automated Verification**: Vitest unit test suite (`src/architecture/gravity.test.ts`), Oxlint static analysis, Playwright opaque-box E2E suite (`tests/e2e/verify_gravitylist.py`), and `SINGLEFILE=1` standalone preview build (`gravitylist.html`).
- **GitHub Pages CI/CD & Open-Source Governance**: Relative Vite `base: './'`, automated GitHub Pages deployment (`.github/workflows/deploy-pages.yml`), automated SemVer GitHub Releases (`.github/workflows/release.yml`), MIT `LICENSE`, `CONTRIBUTING.md` (with dedicated Antigravity guide), and `.github/PULL_REQUEST_TEMPLATE.md`.

[Unreleased]: https://github.com/karthikkun/gravitylist/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/karthikkun/gravitylist/releases/tag/v0.1.0
