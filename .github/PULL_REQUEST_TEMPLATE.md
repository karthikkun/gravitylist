## Summary
<!-- Describe what this PR changes and why. Link any related issue(s). -->

## Conventional Commit & SemVer 2.0.0 Impact
- [ ] Commit title/messages follow Conventional Commits (`fix:`, `feat:`, `docs:`, `refactor:`, `test:`, `chore:`)
- [ ] SemVer impact: `none` / `patch` (`fix:`) / `minor` (`feat:`) / `major` (`BREAKING CHANGE`)
- [ ] `CHANGELOG.md` updated under `## [Unreleased]` (for user-facing changes)

## Zero-PII & Architecture Verification
- [ ] No PII (`email`, `fullName`, `avatarUrl`, `raw_sub`, `oauthId`, `ip`, `phone`) is persisted to `localStorage`, Redis, PostgreSQL, or analytics
- [ ] All storage writes and telemetry events pass through `sanitizeZeroPii()` and use salted `anon_user_id`
- [ ] Pre-computed `<50ms` read path preserved (no synchronous heavy joins on render)
- [ ] Compatible with GitHub Pages subpath (`base: './'`, hash routing) and `SINGLEFILE=1` builds

## Testing & Verification
- [ ] `npm run test` passes (Vitest)
- [ ] `npm run lint` passes (Oxlint — 0 warnings, 0 errors)
- [ ] `npm run build` passes (`tsc -b && vite build`)
- [ ] Browser verification performed (0 console errors, 0 horizontal overflow on desktop & mobile)
