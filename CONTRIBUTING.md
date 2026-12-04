# Contributing to GravityList

Thank you for your interest in contributing to **GravityList**! GravityList is open source under the [MIT License](./LICENSE) and follows [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html) alongside strict **Zero-PII** and **pre-computed `<50ms` feed** architectural invariants.

---

## 1. Fork & Branch Workflow

1. **Fork** the repository on GitHub and clone your fork locally.
2. Create a focused feature or fix branch off `main`:
   - Features: `feat/<short-description>` (e.g., `feat/spotify-export-adapter`)
   - Bug fixes: `fix/<short-description>` (e.g., `fix/mobile-chart-popover`)
   - Documentation / chores: `docs/<short-description>` or `chore/<short-description>`
3. Keep pull requests scoped to a single cohesive change and target `main`.
4. Ensure all automated tests, linter checks, and builds pass before opening your PR.

---

## 2. Conventional Commits & Semantic Versioning (SemVer 2.0.0)

GravityList uses [Conventional Commits](https://www.conventionalcommits.org/) to keep history readable and map directly to SemVer 2.0.0 version bumps:

| Commit Prefix | SemVer Bump | Example |
| :--- | :--- | :--- |
| `fix:` | **PATCH** (`0.1.0` → `0.1.1`) | `fix(transfer): recalculate ready count when explicit filter toggles` |
| `feat:` | **MINOR** (`0.1.0` → `0.2.0`) | `feat(charts): add genre preset filter chips` |
| `feat!:` or `BREAKING CHANGE:` footer | **MAJOR** (`0.1.0` → `1.0.0`) | `feat(adapters)!: require async abort signal on FeedCacheStoreAdapter` |
| `docs:`, `test:`, `refactor:`, `chore:` | No bump (unless paired with `fix:`/`feat:`) | `docs(readme): clarify GitHub Pages enablement steps` |

### Cutting a Release (Maintainers)

1. Move entries in `CHANGELOG.md` from `## [Unreleased]` under the new version heading with today's UTC date (`YYYY-MM-DD`) and update comparison links.
2. Bump `package.json` and create an annotated SemVer tag:
   ```bash
   npm version patch   # or: npm version minor | npm version major
   ```
3. Push the commit and tag to trigger `.github/workflows/release.yml` (which verifies tests, lint, and build, then publishes the GitHub Release with auto-generated notes):
   ```bash
   git push origin main --follow-tags
   ```

---

## 3. Local Development & Verification Commands

Requires **Node.js 22+** and **npm 10+**.

```bash
# Install dependencies
npm ci

# Start local Vite dev server with HMR
npm run dev

# Run Vitest unit test suite (Zero-PII, <50ms cache & purge, charts, transfers, funnel math, routing)
npm run test

# Run Oxlint static analysis (must report 0 warnings and 0 errors)
npm run lint

# Typecheck (tsc -b) + production Vite bundle (outputs to dist/ with relative ./assets/ paths)
npm run build

# Compile self-contained single-file HTML preview bundle (outputs to dist-single/index.html)
SINGLEFILE=1 npm run build

# Preview production bundle locally on http://127.0.0.1:4173
npm run preview -- --host 127.0.0.1 --port 4173 --strictPort
```

### Browser E2E Verification (Optional / Recommended for UI Changes)

With `npm run preview -- --host 127.0.0.1 --port 4173 --strictPort` running:

```bash
# Full Phase 2 Landing Page + Phase 1 5-view E2E suite (40 checks)
python3 tests/e2e/verify_gravitylist.py --url http://127.0.0.1:4173 --mode full

# Standalone single-file HTML verification (3 checks)
python3 tests/e2e/verify_gravitylist.py --file dist-single/index.html --mode singlefile
```

---

## 4. Architecture Guardrails (Non-Negotiable)

Every PR is reviewed against GravityList's core engineering invariants:

1. **Zero-PII Persistence**:
   - **Never** persist `email`, `fullName`, `displayName`, `avatarUrl`, `raw_sub`, `oauthId`, `ip`, `phone`, or any personal identifier to `localStorage`, `sessionStorage`, Redis, PostgreSQL, or analytics payloads.
   - All persistent storage writes and analytics events **must** pass through `sanitizeZeroPii()` in `src/architecture/zeroPii.ts` and key strictly by salted `anon_user_id`.
   - Keep UI session labels strictly in RAM (`ephemeralSessionMemory`, `persistedToDisk: false`).
   - Clicking **Clear Local & Cached Telemetry** must genuinely wipe all `gl:*` keys from `localStorage`.
2. **Pre-Computed `<50ms` Feed Reads**:
   - Never introduce synchronous heavy recommendation joins on initial page render. Read materialized JSON buckets (`feed_morning`, `feed_afternoon`, `feed_night`, `shared_global_chart_cache`) and push heavy computation to async worker refresh hooks.
3. **GitHub Pages & Single-File Compatibility**:
   - Keep `vite.config.ts` `base: './'`, use URL hash routing (`#landing`, `#app/<tab>`), and use static ES imports for all local image assets so both `/gravitylist/` subpaths and `SINGLEFILE=1` builds work with zero 404s.
4. **TypeScript & Style Hygiene**:
   - Respect `verbatimModuleSyntax`, `erasableSyntaxOnly`, `noUnusedLocals`, and `noUnusedParameters` in `tsconfig.app.json`.
   - Maintain zero horizontal overflow on desktop (`1440×900`), tablet (`768×1024`), and mobile (`390×844` / `360×780`).

---

## 5. Working with Antigravity

GravityList was engineered and verified using **Antigravity** and is structured so contributors can pair with Antigravity agents cleanly from discovery through PR submission.

### Step 1: Connect the Repository in Antigravity
1. Open your fork (or `karthikkun/gravitylist`) as a workspace in Antigravity.
2. Enable the **GitHub** plugin (and optionally the **Chrome DevTools** / **browse** plugin for live UI checks) on the Customizations page.
3. Point Antigravity at `README.md`, `CONTRIBUTING.md`, and `src/architecture/` so it respects Zero-PII and `<50ms` cache contracts from the first turn.

### Step 2: Plan & Align Before Writing Code
- Use **`/grill-me`** when designing a new adapter, chart formula, or UI flow so Antigravity interviews you on edge cases (privacy scopes, mobile breakpoints, fallback states) before editing files.
- Use **`/plan`** to produce a concrete, reviewable implementation plan covering affected files, Vitest coverage, and browser verification criteria.
- For larger cross-cutting initiatives (e.g., adding a new streaming platform adapter + UI + E2E tests), use **`/teamwork`** to coordinate specialized implementer, QA, and verification agents cleanly.
  - *Note*: `.agents/` is already listed in `.gitignore` so local Teamwork metadata is never accidentally committed to the repository.

### Step 3: Verify Locally with Vitest + Browser Automation
Ask Antigravity to run the full verification loop before opening a PR:
1. `npm run test` (Vitest unit invariants)
2. `npm run lint` (Oxlint 0 warnings / 0 errors)
3. `npm run build` and `SINGLEFILE=1 npm run build`
4. Live browser verification via Playwright (`tests/e2e/verify_gravitylist.py --mode full`) or Chrome DevTools MCP (checking console errors, zero-PII `localStorage`, and desktop + mobile responsive overflow).

### Step 4: Submit a Clean PR via the GitHub Plugin
- Ask Antigravity to create a scoped branch (`feat/...` or `fix/...`), write Conventional Commit messages, push to your fork, and open a pull request against `main` using the connected GitHub plugin—filling out `.github/PULL_REQUEST_TEMPLATE.md` with exact verification outputs.

---

Thank you for helping keep GravityList fast, open, and private by design!
