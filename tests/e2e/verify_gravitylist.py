#!/usr/bin/env python3
"""
GravityList Opaque-Box Browser E2E Verification Suite (Tiers 1-4) & HiDPI Screen Capture.

Usage examples:
  Phase 1 verification + HiDPI PNG & compressed Phase 2 JPEG capture:
    python3 tests/e2e/verify_gravitylist.py \
      --url http://127.0.0.1:4173 \
      --mode phase1 \
      --capture-dir .captures \
      --export-jpg-dir src/assets/screens

  Phase 2 full verification (Landing Page + round-trip + complete Phase 1 suite):
    python3 tests/e2e/verify_gravitylist.py \
      --url http://127.0.0.1:4173 \
      --mode full \
      --capture-dir .captures_full

  Standalone single-file HTML artifact verification:
    python3 tests/e2e/verify_gravitylist.py \
      --file dist-single/index.html \
      --mode singlefile
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import re
import sys
import time
import traceback
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Callable, Iterable, Optional

from playwright.sync_api import Browser, BrowserContext, Locator, Page, sync_playwright

try:
    from PIL import Image  # type: ignore
except ImportError:  # pragma: no cover - graceful fallback to Playwright native JPEG
    Image = None


# Canonical Zero-PII forbidden keys derived from src/architecture/zeroPii.ts
FORBIDDEN_PII_KEYS: set[str] = {
    "email",
    "user_email",
    "name",
    "full_name",
    "fullName",
    "display_name",
    "displayName",
    "avatar",
    "avatar_url",
    "avatarUrl",
    "photo",
    "picture",
    "oauth_id",
    "oauthId",
    "raw_sub",
    "sub",
    "google_id",
    "apple_id",
    "phone",
    "ip",
    "ip_address",
}

FORBIDDEN_PII_VALUE_PATTERNS: list[re.Pattern[str]] = [
    re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"),
    re.compile(r"oauth_sub_demo", re.IGNORECASE),
]

EXPECTED_BG_CANVAS_RGB = (11, 15, 23)     # #0B0F17
EXPECTED_BG_SURFACE_RGB = (19, 26, 38)    # #131A26

DESKTOP_VIEWPORT = {"width": 1440, "height": 900}
MOBILE_VIEWPORT = {"width": 390, "height": 844}

CORE_SCREEN_EXPORTS = {
    "screen_dashboard",
    "screen_charts",
    "screen_transfer",
    "screen_stats",
    "screen_connections",
}


@dataclass
class CheckResult:
    id: str
    tier: str
    description: str
    passed: bool
    duration_ms: float
    details: str = ""
    error: str = ""


@dataclass
class RuntimeMonitors:
    console_errors: list[str] = field(default_factory=list)
    page_errors: list[str] = field(default_factory=list)
    failed_requests: list[str] = field(default_factory=list)

    def attach(self, page: Page) -> None:
        def on_console(msg: Any) -> None:
            if msg.type == "error":
                self.console_errors.append(f"[{page.url}] {msg.text}")

        def on_pageerror(err: Any) -> None:
            self.page_errors.append(f"[{page.url}] {err}")

        def on_response(resp: Any) -> None:
            try:
                status = resp.status
                url = resp.url
            except Exception:
                return
            if status >= 400 and not url.endswith("/favicon.ico"):
                self.failed_requests.append(f"HTTP {status}: {url}")

        page.on("console", on_console)
        page.on("pageerror", on_pageerror)
        page.on("response", on_response)


class SuiteRunner:
    def __init__(self) -> None:
        self.results: list[CheckResult] = []
        self.captures: list[dict[str, Any]] = []
        self.telemetry_audit: dict[str, Any] = {}
        self.latencies_ms: dict[str, float] = {}

    def run_check(
        self,
        check_id: str,
        tier: str,
        description: str,
        fn: Callable[[], Optional[str]],
    ) -> bool:
        t0 = time.perf_counter()
        try:
            detail = fn() or "OK"
            elapsed = round((time.perf_counter() - t0) * 1000.0, 1)
            self.results.append(
                CheckResult(
                    id=check_id,
                    tier=tier,
                    description=description,
                    passed=True,
                    duration_ms=elapsed,
                    details=detail,
                )
            )
            return True
        except Exception as exc:
            elapsed = round((time.perf_counter() - t0) * 1000.0, 1)
            tb_lines = traceback.format_exc().strip().splitlines()
            short_err = f"{type(exc).__name__}: {exc}"
            if tb_lines:
                short_err = f"{short_err} ({tb_lines[-2].strip() if len(tb_lines) >= 2 else ''})"
            self.results.append(
                CheckResult(
                    id=check_id,
                    tier=tier,
                    description=description,
                    passed=False,
                    duration_ms=elapsed,
                    error=short_err,
                )
            )
            return False

    @property
    def passed_count(self) -> int:
        return sum(1 for r in self.results if r.passed)

    @property
    def failed_count(self) -> int:
        return sum(1 for r in self.results if not r.passed)


# ---------------------------------------------------------------------------
# Utility helpers
# ---------------------------------------------------------------------------


def parse_rgb(css_color: str) -> Optional[tuple[int, int, int]]:
    m = re.search(r"rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)", css_color or "")
    if not m:
        return None
    return int(m.group(1)), int(m.group(2)), int(m.group(3))


def parse_latency_ms(text: str) -> Optional[float]:
    m = re.search(r"(\d+(?:\.\d+)?)\s*ms", text, re.IGNORECASE)
    if not m:
        return None
    return float(m.group(1))


def parse_int_from_text(text: str) -> Optional[int]:
    m = re.search(r"\b(\d{1,3}(?:,\d{3})*|\d+)\b", text)
    if not m:
        return None
    return int(m.group(1).replace(",", ""))


def find_forbidden_pii(obj: Any, path: str = "$") -> list[str]:
    """Recursively scan parsed JSON for forbidden PII keys or raw email/OAuth values."""
    violations: list[str] = []
    if isinstance(obj, dict):
        for k, v in obj.items():
            key_path = f"{path}.{k}"
            if k in FORBIDDEN_PII_KEYS:
                violations.append(f"forbidden key '{k}' at {key_path}")
            violations.extend(find_forbidden_pii(v, key_path))
    elif isinstance(obj, list):
        for idx, item in enumerate(obj):
            violations.extend(find_forbidden_pii(item, f"{path}[{idx}]"))
    elif isinstance(obj, str):
        for pat in FORBIDDEN_PII_VALUE_PATTERNS:
            if pat.search(obj):
                violations.append(f"forbidden PII pattern '{pat.pattern}' in value at {path}")
    return violations


def first_visible_locator(page: Page, candidates: Iterable[Locator], timeout_ms: int = 3000) -> Locator:
    """Return the first locator from candidates that exists and becomes visible."""
    candidate_list = list(candidates)
    deadline = time.perf_counter() + (timeout_ms / 1000.0)
    while time.perf_counter() < deadline:
        for loc in candidate_list:
            try:
                if loc.count() > 0 and loc.first.is_visible():
                    return loc.first
            except Exception:
                continue
        page.wait_for_timeout(80)
    # Final error diagnostic
    raise AssertionError(f"None of {len(candidate_list)} candidate locators became visible within {timeout_ms}ms")


def set_range_value(locator: Locator, value: str) -> None:
    """Reliably set a controlled React <input type='range'> value."""
    locator.wait_for(state="visible")
    locator.fill(str(value))
    # Verify value took effect; fallback to native setter + input/change dispatch
    if locator.input_value() != str(value):
        locator.evaluate(
            """(el, val) => {
                const setter = Object.getOwnPropertyDescriptor(
                    window.HTMLInputElement.prototype, 'value'
                ).set;
                setter.call(el, val);
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
            }""",
            str(value),
        )


def check_images_loaded(page: Page) -> list[str]:
    """Return list of broken visible images on the current page."""
    return page.evaluate(
        """() => {
            const broken = [];
            for (const img of document.querySelectorAll('img')) {
                const rect = img.getBoundingClientRect();
                const style = window.getComputedStyle(img);
                if (style.display === 'none' || style.visibility === 'hidden' || (rect.width === 0 && rect.height === 0)) {
                    continue;
                }
                if (!img.complete || img.naturalWidth === 0) {
                    broken.push(img.getAttribute('alt') || img.src.slice(0, 80));
                }
            }
            return broken;
        }"""
    )


def check_horizontal_overflow(page: Page) -> tuple[int, int]:
    """Return (scrollWidth, innerWidth)."""
    res = page.evaluate(
        "() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth })"
    )
    return int(res["scrollWidth"]), int(res["innerWidth"])


def capture_screen(
    suite: SuiteRunner,
    page: Page,
    screen_name: str,
    capture_dir: Optional[Path],
    export_jpg_dir: Optional[Path],
) -> None:
    """Capture 2x HiDPI PNG and/or supersampled compressed 1440x900 JPEG."""
    if not capture_dir and not (export_jpg_dir and screen_name in CORE_SCREEN_EXPORTS):
        return

    page.evaluate("() => window.scrollTo(0, 0)")
    page.wait_for_timeout(180)

    png_bytes: Optional[bytes] = None
    if capture_dir:
        capture_dir.mkdir(parents=True, exist_ok=True)
        png_path = capture_dir / f"{screen_name}.png"
        png_bytes = page.screenshot(type="png")
        png_path.write_bytes(png_bytes)
        suite.captures.append(
            {"file": str(png_path), "format": "png", "bytes": len(png_bytes)}
        )

    if export_jpg_dir and screen_name in CORE_SCREEN_EXPORTS:
        export_jpg_dir.mkdir(parents=True, exist_ok=True)
        jpg_path = export_jpg_dir / f"{screen_name}.jpg"
        if Image is not None:
            raw_png = png_bytes if png_bytes is not None else page.screenshot(type="png")
            with Image.open(io.BytesIO(raw_png)) as im:
                rgb = im.convert("RGB")
                if rgb.size != (1440, 900):
                    rgb = rgb.resize((1440, 900), Image.Resampling.LANCZOS)
                rgb.save(jpg_path, format="JPEG", quality=88, optimize=True, progressive=True)
            jpg_size = jpg_path.stat().st_size
        else:
            jpg_bytes = page.screenshot(type="jpeg", quality=88)
            jpg_path.write_bytes(jpg_bytes)
            jpg_size = len(jpg_bytes)
        suite.captures.append(
            {"file": str(jpg_path), "format": "jpeg", "bytes": jpg_size}
        )


def resolve_chrome_executable(explicit: Optional[str]) -> Optional[str]:
    if explicit:
        return explicit
    system_chrome = "/usr/bin/google-chrome"
    if os.path.exists(system_chrome) and os.access(system_chrome, os.X_OK):
        return system_chrome
    return None


def launch_browser(p: Any, executable_path: Optional[str]) -> Browser:
    kwargs: dict[str, Any] = {
        "headless": True,
        "args": ["--no-sandbox", "--disable-dev-shm-usage"],
    }
    if executable_path:
        kwargs["executable_path"] = executable_path
    return p.chromium.launch(**kwargs)


def open_desktop_context(
    browser: Browser,
    hidpi: bool,
    timeout_ms: int,
) -> tuple[BrowserContext, Page, RuntimeMonitors]:
    ctx = browser.new_context(
        viewport=DESKTOP_VIEWPORT,
        device_scale_factor=2 if hidpi else 1,
    )
    page = ctx.new_page()
    page.set_default_timeout(timeout_ms)
    monitors = RuntimeMonitors()
    monitors.attach(page)
    return ctx, page, monitors


def ensure_in_app(page: Page) -> str:
    """If app opened on Landing Page during phase1 mode, transition into #app."""
    if page.locator("#nav-dashboard").count() > 0 and page.locator("#nav-dashboard").is_visible():
        return "opened directly in #app"
    launch = first_visible_locator(
        page,
        [
            page.locator("#btn-landing-nav-launch"),
            page.locator("#btn-landing-hero-launch"),
            page.get_by_role("button", name=re.compile(r"Launch App|Open Command Center", re.I)),
        ],
        timeout_ms=4000,
    )
    launch.click()
    page.locator("#nav-dashboard").wait_for(state="visible")
    return "transitioned from Landing Page via Launch CTA"


def read_funnel_step_counts(page: Page) -> list[int]:
    """Read the 5 integer counts displayed inside .gl-funnel-col elements."""
    cols = page.locator(".gl-funnel-col")
    count = cols.count()
    assert count == 5, f"Expected 5 funnel columns (.gl-funnel-col), found {count}"
    values: list[int] = []
    for i in range(count):
        col = cols.nth(i)
        tag = col.locator(".gl-funnel-count-tag")
        txt = tag.inner_text() if tag.count() > 0 else col.inner_text()
        val = parse_int_from_text(txt)
        assert val is not None, f"Could not parse funnel count from column {i + 1}: {txt!r}"
        values.append(val)
    return values


def get_chart_track_titles(page: Page) -> list[str]:
    """Return ordered list of track titles currently rendered in Unified Charts table."""
    return page.evaluate(
        """() => {
            const rows = Array.from(document.querySelectorAll('table.gl-table tbody tr'));
            return rows.map((tr) => {
                const cell = tr.querySelector('.gl-track-cell');
                if (!cell) return tr.innerText.trim().split('\\n')[0] || '';
                const titleSpan = cell.querySelector('span');
                return (titleSpan ? titleSpan.textContent : cell.textContent || '').trim();
            });
        }"""
    )


def get_chart_composite_scores(page: Page) -> list[float]:
    return page.evaluate(
        """() => {
            const rows = Array.from(document.querySelectorAll('table.gl-table tbody tr'));
            return rows.map((tr) => {
                const meter = tr.querySelector('.gl-score-meter .mono');
                const val = meter ? parseFloat(meter.textContent || '0') : NaN;
                return val;
            });
        }"""
    )


# ---------------------------------------------------------------------------
# Phase 2 Landing Page Suite (L1)
# ---------------------------------------------------------------------------


def run_landing_suite(
    suite: SuiteRunner,
    browser: Browser,
    page: Page,
    base_url: str,
    capture_dir: Optional[Path],
    timeout_ms: int,
    monitors: RuntimeMonitors,
) -> None:
    def check_l1_1() -> str:
        page.goto(base_url, wait_until="networkidle")
        page.wait_for_timeout(200)
        assert page.locator(".gl-sidebar").count() == 0 or not page.locator(".gl-sidebar").is_visible(), (
            "Root URL should open Product Landing Page first, not the app sidebar"
        )
        bg = page.evaluate("() => window.getComputedStyle(document.body).backgroundColor")
        rgb = parse_rgb(bg)
        assert rgb == EXPECTED_BG_CANVAS_RGB, f"Expected Landing canvas #0B0F17 {EXPECTED_BG_CANVAS_RGB}, got {bg}"
        launch_btn = first_visible_locator(
            page,
            [
                page.locator("#btn-landing-nav-launch"),
                page.locator("#btn-landing-hero-launch"),
                page.get_by_role("button", name=re.compile(r"Launch App|Open Command Center", re.I)),
            ],
            timeout_ms=4000,
        )
        assert launch_btn.is_visible(), "Primary Launch App CTA not visible on Landing Page"
        capture_screen(suite, page, "screen_landing", capture_dir, None)
        return f"Landing opens at root with canvas {bg} and visible Launch CTA"

    suite.run_check("L1.1_landing_initial_route", "Tier 1", "Root URL opens Phase 2 Landing Page on #0B0F17", check_l1_1)

    def check_l1_2() -> str:
        body_text = page.locator("body").inner_text()
        for expected in ("Features", "Zero-PII", "Apple Music", "YouTube Music"):
            assert expected.lower() in body_text.lower(), f"Landing page missing expected text: {expected}"
        nav = first_visible_locator(
            page,
            [page.locator(".gl-land-nav"), page.locator("header nav"), page.locator("nav")],
            timeout_ms=3000,
        )
        pos = nav.evaluate("el => window.getComputedStyle(el).position")
        assert pos in ("sticky", "fixed"), f"Expected sticky/fixed landing nav, got position={pos}"
        return f"Sticky nav ({pos}) + core anchors & copy verified"

    suite.run_check("L1.2_landing_nav_and_hero", "Tier 1", "Sticky nav anchors and Hero value proposition render", check_l1_2)

    def check_l1_3() -> str:
        stage_labels = [
            re.compile(r"Dashboard", re.I),
            re.compile(r"Unified Charts|Charts", re.I),
            re.compile(r"Transfer", re.I),
            re.compile(r"Stats for Nerds|Stats", re.I),
            re.compile(r"Privacy Hub|Connections", re.I),
        ]
        stage = page.locator("#live-screens")
        scope = stage if stage.count() > 0 else page.locator("body")
        verified_srcs: set[str] = set()
        for pat in stage_labels:
            tab_btn = first_visible_locator(
                page,
                [
                    scope.get_by_role("tab", name=pat),
                    scope.get_by_role("button", name=pat),
                ],
                timeout_ms=3000,
            )
            tab_btn.click()
            page.wait_for_timeout(120)
            broken = check_images_loaded(page)
            assert not broken, f"Broken images after switching stage tab {pat.pattern}: {broken}"
            img = scope.locator("img").first
            img.wait_for(state="visible")
            nat_w = img.evaluate("el => el.naturalWidth")
            assert nat_w and nat_w > 0, f"Stage image naturalWidth={nat_w} for tab {pat.pattern}"
            src = img.get_attribute("src") or ""
            verified_srcs.add(hashlib.sha256(src.encode("utf-8")).hexdigest())
        assert len(verified_srcs) >= 5, f"Expected 5 distinct stage screen images, saw {len(verified_srcs)}"
        return f"All 5 Product Stage tabs switched cleanly with {len(verified_srcs)} distinct loaded screenshots"

    suite.run_check("L1.3_landing_product_stage_5_tabs", "Tier 1", "5-tab interactive Product Stage loads all real captured screens", check_l1_3)

    def check_l1_4() -> str:
        body_text = page.locator("body").inner_text()
        required_highlights = [
            (r"pre-computed|<50ms|94%", "Pre-Computed <50ms Relevance section"),
            (r"unified charts|weighting|dual-chart", "Unified Charts highlight"),
            (r"transfer|142|dedupe|isrc", "Deterministic Playlist Transfers highlight"),
            (r"stats for nerds|funnel|cohort", "PostHog Stats for Nerds highlight"),
            (r"anon_user_id|never stored|zero-pii", "Zero-PII comparison architecture section"),
        ]
        for pat, label in required_highlights:
            assert re.search(pat, body_text, re.I), f"Missing Landing highlight content for: {label}"
        broken = check_images_loaded(page)
        assert not broken, f"Broken images on Landing Page: {broken}"
        img_count = page.locator("img").count()
        assert img_count >= 5, f"Expected >=5 real screen images across Landing Page, found {img_count}"
        return f"All 5 highlight sections + Zero-PII comparison verified ({img_count} loaded images)"

    suite.run_check("L1.4_landing_feature_highlights_and_zeropii", "Tier 1", "5 alternating feature highlights & Zero-PII comparison render cleanly", check_l1_4)

    def check_l1_5() -> str:
        d_scroll, d_inner = check_horizontal_overflow(page)
        assert d_scroll <= d_inner, f"Desktop landing overflow: scrollWidth={d_scroll} > innerWidth={d_inner}"

        m_ctx = browser.new_context(viewport=MOBILE_VIEWPORT, device_scale_factor=2)
        m_page = m_ctx.new_page()
        m_page.set_default_timeout(timeout_ms)
        monitors.attach(m_page)
        try:
            m_page.goto(base_url, wait_until="networkidle")
            m_page.wait_for_timeout(200)
            m_scroll, m_inner = check_horizontal_overflow(m_page)
            assert m_scroll <= m_inner, f"Mobile (390x844) landing overflow: scrollWidth={m_scroll} > innerWidth={m_inner}"
            broken_m = check_images_loaded(m_page)
            assert not broken_m, f"Broken images on mobile landing: {broken_m}"
        finally:
            m_ctx.close()
        return f"Zero overflow on desktop ({d_scroll}<= {d_inner}) & mobile ({m_scroll}<={m_inner})"

    suite.run_check("L1.5_landing_responsive_overflow", "Tier 2", "Landing Page zero horizontal overflow on 1440x900 & 390x844", check_l1_5)

    def check_l1_6() -> str:
        launch_btn = first_visible_locator(
            page,
            [
                page.locator("#btn-landing-hero-launch"),
                page.locator("#btn-landing-nav-launch"),
                page.get_by_role("button", name=re.compile(r"Open Command Center|Launch App", re.I)),
            ],
            timeout_ms=3000,
        )
        launch_btn.click()
        page.locator("#nav-dashboard").wait_for(state="visible")
        app_hash = page.evaluate("() => window.location.hash")
        assert app_hash.startswith("#app"), f"Expected #app hash after Launch App, got {app_hash!r}"

        tour_btn = first_visible_locator(
            page,
            [
                page.locator("#btn-product-tour"),
                page.get_by_role("button", name=re.compile(r"Product Tour", re.I)),
            ],
            timeout_ms=3000,
        )
        tour_btn.click()
        first_visible_locator(
            page,
            [
                page.locator("#btn-landing-nav-launch"),
                page.get_by_role("button", name=re.compile(r"Launch App|Open Command Center", re.I)),
            ],
            timeout_ms=3000,
        )
        land_hash = page.evaluate("() => window.location.hash")
        assert land_hash in ("", "#landing"), f"Expected #landing hash after Product Tour, got {land_hash!r}"

        # Re-enter app for Phase 1 verification
        relaunch = first_visible_locator(
            page,
            [
                page.locator("#btn-landing-nav-launch"),
                page.locator("#btn-landing-hero-launch"),
                page.get_by_role("button", name=re.compile(r"Launch App|Open Command Center", re.I)),
            ],
            timeout_ms=3000,
        )
        relaunch.click()
        page.locator("#nav-dashboard").wait_for(state="visible")
        return f"Round-trip Landing -> {app_hash} -> {land_hash} -> #app verified"

    suite.run_check("L1.6_landing_to_app_and_product_tour_roundtrip", "Tier 3", "Seamless Launch App -> #app -> Product Tour -> #landing round-trip", check_l1_6)


# ---------------------------------------------------------------------------
# Phase 1 Core App Suite (G1, V1-V5, MP1, T4)
# ---------------------------------------------------------------------------


def capture_pristine_app_screens(
    suite: SuiteRunner,
    page: Page,
    capture_dir: Optional[Path],
    export_jpg_dir: Optional[Path],
) -> None:
    """Capture pristine default screenshots of all 5 views before interactive mutations."""
    if not capture_dir and not export_jpg_dir:
        return
    tab_screens = [
        ("#nav-dashboard", "screen_dashboard"),
        ("#nav-charts", "screen_charts"),
        ("#nav-transfer", "screen_transfer"),
        ("#nav-stats", "screen_stats"),
        ("#nav-connections", "screen_connections"),
    ]
    for nav_sel, screen_name in tab_screens:
        page.locator(nav_sel).click()
        page.wait_for_timeout(200)
        capture_screen(suite, page, screen_name, capture_dir, export_jpg_dir)
    # Return to Dashboard for test sequence
    page.locator("#nav-dashboard").click()
    page.wait_for_timeout(150)


def run_phase1_suite(
    suite: SuiteRunner,
    browser: Browser,
    page: Page,
    app_entry_url: str,
    capture_dir: Optional[Path],
    export_jpg_dir: Optional[Path],
    timeout_ms: int,
    monitors: RuntimeMonitors,
    already_in_app: bool = False,
) -> None:
    if not already_in_app:
        page.goto(app_entry_url, wait_until="networkidle")
        ensure_in_app(page)

    # Capture crisp pristine screenshots of all 5 core views before mutating state
    capture_pristine_app_screens(suite, page, capture_dir, export_jpg_dir)

    # ---- G1: Global Aesthetic & Sidebar ----
    def check_g1_1() -> str:
        bg_canvas = page.evaluate("() => window.getComputedStyle(document.body).backgroundColor")
        canvas_rgb = parse_rgb(bg_canvas)
        assert canvas_rgb == EXPECTED_BG_CANVAS_RGB, (
            f"Expected body background #0B0F17 {EXPECTED_BG_CANVAS_RGB}, got {bg_canvas}"
        )
        card = page.locator(".gl-card").first
        card.wait_for(state="visible")
        bg_surface = card.evaluate("el => window.getComputedStyle(el).backgroundColor")
        surface_rgb = parse_rgb(bg_surface)
        assert surface_rgb == EXPECTED_BG_SURFACE_RGB, (
            f"Expected .gl-card surface #131A26 {EXPECTED_BG_SURFACE_RGB}, got {bg_surface}"
        )
        return f"canvas={bg_canvas} (#0B0F17), surface={bg_surface} (#131A26)"

    suite.run_check("G1.1_theme_colors", "Tier 1", "Dark slate #0B0F17 canvas and #131A26 surface cards verified", check_g1_1)

    def check_g1_2() -> str:
        sidebar = page.locator(".gl-sidebar")
        toggle = page.locator("#btn-toggle-sidebar")
        sidebar.wait_for(state="visible")
        w_expanded = sidebar.bounding_box()["width"]
        toggle.click()
        page.wait_for_timeout(240)
        assert "is-collapsed" in (sidebar.get_attribute("class") or ""), "Sidebar missing .is-collapsed after toggle"
        w_collapsed = sidebar.bounding_box()["width"]
        assert w_collapsed < w_expanded, f"Sidebar did not shrink: expanded={w_expanded}, collapsed={w_collapsed}"
        toggle.click()
        page.wait_for_timeout(240)
        assert "is-collapsed" not in (sidebar.get_attribute("class") or ""), "Sidebar stayed collapsed after restore"
        return f"Sidebar toggled width {w_expanded:.0f}px -> {w_collapsed:.0f}px -> expanded"

    suite.run_check("G1.2_sidebar_collapse_toggle", "Tier 1", "Persistent collapsible left sidebar toggles cleanly", check_g1_2)

    # ---- V1: Home Dashboard ----
    def check_v1_1() -> str:
        page.locator("#nav-dashboard").click()
        main_text = page.locator(".gl-main").inner_text()
        for expected in (
            "Most Relevant For You",
            "94% Match",
            "Based on your Afternoon Listening Habits",
            "Served from Pre-Computed Feed Cache",
            "Velvet Meridian",
        ):
            assert expected in main_text, f"Dashboard missing required text: {expected!r}"
        badge_text = page.locator(".gl-badge-indigo").first.inner_text()
        lat = parse_latency_ms(badge_text)
        assert lat is not None and lat < 50.0, f"Expected <50ms cache latency badge, got {badge_text!r}"
        suite.latencies_ms["dashboard_feed_afternoon"] = lat
        return f"94% Match Afternoon Pulse verified; cache read latency={lat}ms (<50ms)"

    suite.run_check("V1.1_afternoon_hero_defaults", "Tier 1", "Dashboard shows 94% Match Afternoon Pulse & <50ms Pre-Computed Cache badge", check_v1_1)

    def check_v1_2() -> str:
        page.locator("#btn-bucket-feed_morning").click()
        txt_m = page.locator(".gl-main").inner_text()
        assert "91% Match" in txt_m and "Morning Listening Habits" in txt_m and "feed_morning" in txt_m, (
            "Morning bucket did not update Hero card to 91% Match / feed_morning"
        )
        page.locator("#btn-bucket-feed_night").click()
        txt_n = page.locator(".gl-main").inner_text()
        assert "96% Match" in txt_n and "Night Listening Habits" in txt_n and "feed_night" in txt_n, (
            "Night bucket did not update Hero card to 96% Match / feed_night"
        )
        page.locator("#btn-bucket-feed_afternoon").click()
        txt_a = page.locator(".gl-main").inner_text()
        assert "94% Match" in txt_a and "Afternoon Listening Habits" in txt_a, (
            "Afternoon bucket did not restore 94% Match"
        )
        return "Morning (91%) -> Night (96%) -> Afternoon (94%) bucket switching verified"

    suite.run_check("V1.2_bucket_switching", "Tier 1", "Morning / Afternoon / Night pre-computed feed buckets switch cleanly", check_v1_2)

    def check_v1_3() -> str:
        mix_cards = page.locator(".gl-mix-card")
        count = mix_cards.count()
        assert count >= 4, f"Expected 4 Smart Activity Mix cards, found {count}"
        grid_text = page.locator(".gl-mixes-grid").inner_text()
        for title in ("Heavy Rotation Blend", "Cross-Platform Forgotten Gems", "Zero-Skip Queue", "Dual-Chart Crossover"):
            assert title in grid_text, f"Missing Smart Activity Mix: {title}"
        assert "AM " in grid_text and "YTM " in grid_text, "Smart Activity Mixes missing AM/YTM platform split indicators"
        broken = check_images_loaded(page)
        assert not broken, f"Broken artwork on Dashboard: {broken}"
        return f"{count} Smart Activity Mixes rendered with platform split bars and valid artwork"

    suite.run_check("V1.3_smart_activity_mixes", "Tier 1", "Smart Activity Mixes grid renders all 4 mixes with platform splits", check_v1_3)

    def check_v1_4() -> str:
        play_toggle = page.locator("#btn-player-toggle")
        page.locator("#btn-hero-play").click()
        page.wait_for_timeout(150)
        aria = play_toggle.get_attribute("aria-label") or ""
        assert aria.lower() == "pause", f"Expected MiniPlayer to be playing (aria-label='Pause'), got {aria!r}"
        # Pause again to keep playback controlled
        play_toggle.click()
        page.wait_for_timeout(100)
        return "Hero Play button started MiniPlayer playback"

    suite.run_check("V1.4_hero_play_starts_miniplayer", "Tier 1", "Hero Play button starts persistent MiniPlayer playback", check_v1_4)

    # ---- V2: Unified Top Charts ----
    def check_v2_1() -> str:
        page.locator("#nav-charts").click()
        page.locator("table.gl-table tbody tr").first.wait_for(state="visible")
        badge = page.locator(".gl-badge-indigo").first.inner_text()
        assert "shared_global_chart_cache" in badge, f"Missing shared_global_chart_cache badge: {badge!r}"
        lat = parse_latency_ms(badge)
        assert lat is not None and lat < 50.0, f"Expected <50ms global chart read latency, got {badge!r}"
        suite.latencies_ms["shared_global_chart_cache"] = lat
        rows = page.locator("table.gl-table tbody tr").count()
        assert rows == 16, f"Expected 16 chart rows, found {rows}"
        table_text = page.locator("table.gl-table").inner_text()
        for marker in ("▲", "▼", "NEW", "AM #", "YTM #"):
            assert marker in table_text, f"Unified Charts table missing marker: {marker!r}"
        return f"shared_global_chart_cache ({lat}ms), {rows} rows, rank deltas & platform badges verified"

    suite.run_check("V2.1_global_chart_cache_badge", "Tier 1", "Unified Charts shows shared_global_chart_cache (<50ms), 16 rows & rank deltas", check_v2_1)

    def check_v2_2() -> str:
        slider = page.locator("#slider-platform-weight")
        set_range_value(slider, "100")
        page.wait_for_timeout(100)
        order_am = get_chart_track_titles(page)

        set_range_value(slider, "0")
        page.wait_for_timeout(100)
        order_ytm = get_chart_track_titles(page)

        assert order_am != order_ytm, "Moving Platform Weight 100 vs 0 did not re-order chart rows"
        assert order_am[0] != order_ytm[0], (
            f"Expected #1 track to change between 100% AM ({order_am[0]}) and 100% YTM ({order_ytm[0]})"
        )
        # Restore default 50/50
        set_range_value(slider, "50")
        page.wait_for_timeout(100)
        return f"100% AM #1='{order_am[0]}' vs 100% YTM #1='{order_ytm[0]}'"

    suite.run_check("V2.2_platform_weight_slider_reorders", "Tier 1", "Platform Weight slider (100 vs 0) deterministically re-orders Unified Charts", check_v2_2)

    def check_v2_3() -> str:
        weight_slider = page.locator("#slider-platform-weight")
        boost_slider = page.locator("#slider-dual-boost")

        # At 50/50 verify composite scores scale with dual boost
        set_range_value(weight_slider, "50")
        set_range_value(boost_slider, "1")
        page.wait_for_timeout(100)
        scores_1x = get_chart_composite_scores(page)

        set_range_value(boost_slider, "2")
        page.wait_for_timeout(100)
        scores_2x = get_chart_composite_scores(page)
        assert scores_2x[0] > scores_1x[0] * 1.5, (
            f"Expected top dual-chart score to roughly double from 1.0x ({scores_1x[0]}) to 2.0x ({scores_2x[0]})"
        )

        # At 100% YTM (0% AM), verify single-platform #5 track drops behind dual-charting tracks at 2.0x
        set_range_value(weight_slider, "0")
        set_range_value(boost_slider, "1")
        page.wait_for_timeout(100)
        order_1x = get_chart_track_titles(page)

        set_range_value(boost_slider, "2")
        page.wait_for_timeout(100)
        order_2x = get_chart_track_titles(page)
        assert order_1x != order_2x, "Dual-Chart Boost slider (1.0x vs 2.0x) did not re-order tracks"

        # Restore defaults
        set_range_value(weight_slider, "50")
        set_range_value(boost_slider, "1.35")
        page.wait_for_timeout(100)
        return f"50/50 top score {scores_1x[0]} -> {scores_2x[0]}; 100% YTM order shifted between 1.0x & 2.0x"

    suite.run_check("V2.3_dual_boost_slider_reorders", "Tier 1", "Dual-Chart Boost slider (1.0x vs 2.0x) deterministically updates scores & order", check_v2_3)

    def check_v2_4() -> str:
        # Genre filter
        electronic_btn = page.locator(".gl-segmented button", has_text=re.compile(r"^Electronic$")).first
        electronic_btn.click()
        page.wait_for_timeout(80)
        elec_count = page.locator("table.gl-table tbody tr").count()
        assert 0 < elec_count < 16, f"Expected filtered Electronic rows (1..15), got {elec_count}"

        page.locator(".gl-segmented button", has_text=re.compile(r"^All$")).first.click()
        page.wait_for_timeout(80)
        assert page.locator("table.gl-table tbody tr").count() == 16, "Resetting genre to All did not restore 16 rows"

        # Search by ISRC
        search = page.locator("#input-chart-search")
        search.fill("USUG12408112")
        page.wait_for_timeout(80)
        assert page.locator("table.gl-table tbody tr").count() == 1, "ISRC search should match exactly 1 track"
        assert "Glass Horizon" in page.locator("table.gl-table tbody").inner_text()

        # Adversarial empty match
        search.fill("__no_such_track_999__")
        page.wait_for_timeout(80)
        assert page.locator("table.gl-table tbody tr").count() == 0, "Unmatched search should yield 0 rows cleanly"

        search.fill("")
        page.wait_for_timeout(80)
        assert page.locator("table.gl-table tbody tr").count() == 16, "Clearing search did not restore 16 rows"
        return f"Genre filter (Electronic={elec_count}), ISRC search (1), empty search (0), restore (16)"

    suite.run_check("V2.4_genre_and_search_filtering", "Tier 2", "Genre pills, ISRC search & adversarial empty search filter accurately", check_v2_4)

    def check_v2_5() -> str:
        # First row add
        first_row = page.locator("table.gl-table tbody tr").first
        first_row.get_by_role("button", name=re.compile(r"Add to Playlist", re.I)).click()
        picker_header = first_row.get_by_text("Select target playlist")
        picker_header.wait_for(state="visible")
        first_row.get_by_role("button", name=re.compile(r"Weekend Run Cadence", re.I)).click()
        assert "Added" in first_row.inner_text(), "First row did not show 'Added' confirmation"

        # Last row add + unclipped popover check
        last_row = page.locator("table.gl-table tbody tr").last
        last_row.scroll_into_view_if_needed()
        page.wait_for_timeout(100)
        last_row.get_by_role("button", name=re.compile(r"Add to Playlist", re.I)).click()
        last_picker_header = last_row.get_by_text("Select target playlist")
        last_picker_header.wait_for(state="visible")
        picker_box = last_picker_header.locator("xpath=..").bounding_box()
        wrap_box = page.locator(".gl-table-wrap").first.bounding_box()
        assert picker_box is not None and wrap_box is not None
        assert picker_box["height"] > 40, f"Last-row popover collapsed: {picker_box}"
        # Verify popover fits within the table scroll container bottom (upward flip fix!)
        assert picker_box["y"] + picker_box["height"] <= wrap_box["y"] + wrap_box["height"] + 4, (
            f"Last-row Add-to-Playlist popover clipped below .gl-table-wrap: "
            f"popover_bottom={picker_box['y'] + picker_box['height']:.1f} > wrap_bottom={wrap_box['y'] + wrap_box['height']:.1f}"
        )
        last_row.get_by_role("button", name=re.compile(r"Late Night Vinyl", re.I)).click()
        assert "Added" in last_row.inner_text(), "Last row did not show 'Added' confirmation"
        page.evaluate("() => window.scrollTo(0, 0)")
        return "Row #1 & last row #16 Add-to-Playlist popovers open unclipped and confirm 'Added'"

    suite.run_check("V2.5_add_to_playlist_including_last_row", "Tier 2", "Add to Playlist works on row 1 & last row without popover clipping", check_v2_5)

    # ---- V3: Playlist Transfer ----
    def check_v3_1() -> str:
        page.locator("#nav-transfer").click()
        summary = page.locator(".gl-inline-summary")
        summary.wait_for(state="visible")
        txt = summary.inner_text()
        assert "142 tracks ready to transfer" in txt, f"Expected '142 tracks ready to transfer', got {txt!r}"
        assert "12 duplicates skipped" in txt, f"Expected '12 duplicates skipped', got {txt!r}"
        return "Deep Work Architecture defaults to '142 tracks ready to transfer • 12 duplicates skipped'"

    suite.run_check("V3.1_default_deep_work_summary", "Tier 1", "Default Deep Work Architecture shows 142 ready & 12 duplicates skipped", check_v3_1)

    def check_v3_2() -> str:
        summary = page.locator(".gl-inline-summary")
        chk_dupes = page.locator("#chk-remove-dupes")
        chk_explicit = page.locator("#chk-skip-explicit")
        chk_order = page.locator("#chk-preserve-order")

        # Uncheck dedupe -> 154 ready, 0 duplicates skipped
        chk_dupes.uncheck()
        txt_no_dupe = summary.inner_text()
        assert "154 tracks ready to transfer" in txt_no_dupe and "0 duplicates skipped" in txt_no_dupe, (
            f"Unchecking remove-dupes expected 154 & 0 skipped, got {txt_no_dupe!r}"
        )
        chk_dupes.check()
        assert "142 tracks ready to transfer" in summary.inner_text()

        # Check skip explicit -> 138 ready (154 - 12 - 4)
        if not chk_explicit.is_checked():
            chk_explicit.check()
        txt_exp = summary.inner_text()
        assert "138 tracks ready to transfer" in txt_exp, (
            f"Checking skip-explicit expected 138 ready, got {txt_exp!r}"
        )
        chk_explicit.uncheck()
        assert "142 tracks ready to transfer" in summary.inner_text()

        # Toggle preserve order
        chk_order.check()
        assert "Strict order locked" in summary.inner_text(), "Checking preserve-order did not update inline summary flag"
        chk_order.uncheck()
        return "Checkboxes live-recalculate: dedupe off=154/0, explicit on=138, preserve-order flag toggled"

    suite.run_check("V3.2_checkbox_recalculations", "Tier 2", "Dedupe, explicit mismatch & preserve-order checkboxes recalculate accurately", check_v3_2)

    def check_v3_3() -> str:
        page.locator("#btn-dest-merged").click()
        merged_input = page.locator("#input-merged-name")
        partner_select = page.locator("#select-merge-partner")
        merged_input.wait_for(state="visible")
        partner_select.wait_for(state="visible")
        txt_merged = page.locator(".gl-inline-summary").inner_text()
        ready_merged = parse_int_from_text(txt_merged)
        assert ready_merged is not None and ready_merged > 142, (
            f"Expected merged ready count > 142, got {txt_merged!r}"
        )
        # Switch back to single YTM destination
        page.locator("#btn-dest-ytm").click()
        assert "142 tracks ready to transfer" in page.locator(".gl-inline-summary").inner_text()
        return f"Merged destination revealed name/partner controls and updated ready count to {ready_merged}"

    suite.run_check("V3.3_merged_destination_mode", "Tier 1", "Create New Merged Playlist reveals inputs and recalculates counts", check_v3_3)

    def check_v3_4() -> str:
        btn = page.locator("#btn-toggle-transfer-diff")
        btn.click()
        diff_table = page.locator("table.gl-table")
        diff_table.wait_for(state="visible")
        diff_txt = diff_table.inner_text()
        assert "ISRC Exact" in diff_txt and "Title+Artist+Dur" in diff_txt, (
            "Transfer diff preview missing ISRC Exact or Title+Artist+Dur strategy badges"
        )
        assert "Skipped" in diff_txt and "Ready to Transfer" in diff_txt
        btn.click()
        return "ISRC & Fuzzy Track Match Preview expanded with exact/fuzzy badges"

    suite.run_check("V3.4_transfer_diff_inspector", "Tier 2", "Expandable ISRC & Fuzzy diff preview renders match strategies & skip reasons", check_v3_4)

    def check_v3_5() -> str:
        page.locator("#btn-execute-transfer").click()
        banner = page.locator(".gl-content").get_by_text(re.compile(r"Transferred\s+142\s+tracks\s+into", re.I)).first
        banner.wait_for(state="visible", timeout=5000)
        assert "Deep Work Architecture" in banner.inner_text()
        return "Transfer executed and displayed emerald completion banner for 142 tracks"

    suite.run_check("V3.5_execute_transfer_completion", "Tier 1", "Confirm Transfer runs progress flow and displays completion banner", check_v3_5)

    # ---- V4: Stats for Nerds ----
    def check_v4_1() -> str:
        page.locator("#nav-stats").click()
        page.locator(".gl-funnel-col").first.wait_for(state="visible")
        counts = read_funnel_step_counts(page)
        assert counts[0] == 1240, f"Expected all:all Step 1 count 1240, got {counts}"
        assert counts == sorted(counts, reverse=True), f"Funnel counts should be monotonically non-increasing: {counts}"
        funnel_text = page.locator(".gl-funnel-grid").inner_text()
        for label in ("Surfaced", "100%", "Sampled", "Completed", "Replayed", "Retained"):
            assert label.lower() in funnel_text.lower(), f"Funnel missing label {label!r}"
        assert page.locator(".gl-funnel-dropoff").count() == 5, "Expected 5 funnel drop-off indicators"
        return f"5-step funnel verified: {counts}"

    suite.run_check("V4.1_five_step_retention_funnel", "Tier 1", "Stats for Nerds renders 5-step retention funnel (100% -> Retained) with drop-offs", check_v4_1)

    def check_v4_2() -> str:
        # Source: Recommendations -> 740
        src_rec = first_visible_locator(
            page,
            [page.locator("#btn-funnel-src-recommendations"), page.get_by_role("button", name=re.compile(r"^Recommendations$", re.I))],
        )
        src_rec.click()
        c_rec = read_funnel_step_counts(page)
        assert c_rec[0] == 740, f"Expected Recommendations Step 1 = 740, got {c_rec}"

        # Source: Custom Charts -> 500
        src_charts = first_visible_locator(
            page,
            [page.locator("#btn-funnel-src-custom_charts"), page.get_by_role("button", name=re.compile(r"^Custom Charts$", re.I))],
        )
        src_charts.click()
        c_charts = read_funnel_step_counts(page)
        assert c_charts[0] == 500, f"Expected Custom Charts Step 1 = 500, got {c_charts}"

        # Reset Source to All
        src_all = first_visible_locator(
            page,
            [page.locator("#btn-funnel-src-all"), page.locator(".gl-segmented").first.get_by_role("button", name=re.compile(r"^All$", re.I))],
        )
        src_all.click()
        assert read_funnel_step_counts(page)[0] == 1240

        # Platform: Apple Music -> 680
        plat_am = first_visible_locator(
            page,
            [page.locator("#btn-funnel-plat-apple_music"), page.get_by_role("button", name=re.compile(r"^Apple Music$", re.I))],
        )
        plat_am.click()
        c_am = read_funnel_step_counts(page)
        assert c_am[0] == 680, f"Expected Apple Music Step 1 = 680, got {c_am}"

        # Platform: YouTube Music -> 560
        plat_ytm = first_visible_locator(
            page,
            [page.locator("#btn-funnel-plat-youtube_music"), page.get_by_role("button", name=re.compile(r"^YouTube Music$", re.I))],
        )
        plat_ytm.click()
        c_ytm = read_funnel_step_counts(page)
        assert c_ytm[0] == 560, f"Expected YouTube Music Step 1 = 560, got {c_ytm}"

        # Reset Platform to All
        plat_all = first_visible_locator(
            page,
            [page.locator("#btn-funnel-plat-all"), page.locator(".gl-segmented").nth(1).get_by_role("button", name=re.compile(r"^All$", re.I))],
        )
        plat_all.click()
        assert read_funnel_step_counts(page)[0] == 1240
        return f"Filters verified: Rec={c_rec[0]}, Charts={c_charts[0]}, AM={c_am[0]}, YTM={c_ytm[0]}"

    suite.run_check("V4.2_funnel_source_and_platform_filters", "Tier 2", "Source & Platform funnel filters deterministically recalculate counts", check_v4_2)

    def check_v4_3() -> str:
        cohort_table = page.locator(".gl-cohort-table")
        cohort_table.wait_for(state="visible")
        header_txt = cohort_table.locator("thead").inner_text()
        for wk in ("Week 0", "Week 1", "Week 2", "Week 3", "Week 4"):
            assert wk.lower() in header_txt.lower(), f"Cohort header missing {wk}"
        rows = cohort_table.locator("tbody tr").count()
        assert rows == 6, f"Expected 6 weekly cohort rows, found {rows}"
        return f"Weekly Song Retention Cohort Grid verified: {rows} rows x Week 0-Week 4"

    suite.run_check("V4.3_weekly_cohort_grid", "Tier 1", "Weekly Song Retention Cohort Grid renders 6 rows x Week 0-Week 4", check_v4_3)

    def check_v4_4() -> str:
        txt = page.locator(".gl-main").inner_text()
        for expected in ("41.8", "34.6", "Ambient / Electronic", "Pop / Dance", "64", "18"):
            assert expected in txt, f"Stats geek panels missing expected metric: {expected!r}"
        return "Platform Split Metrics (41.8h / 34.6h) & Genre Skip Velocity (64s..18s) verified"

    suite.run_check("V4.4_platform_split_and_skip_velocity", "Tier 1", "Platform Split Metrics & Avg Skip Velocity by Genre render accurately", check_v4_4)

    def check_v4_5() -> str:
        first_evt = page.locator(".gl-event-summary").first
        first_evt.wait_for(state="visible")
        if first_evt.get_attribute("aria-expanded") != "true":
            first_evt.click()
        pre = page.locator(".gl-json-pre").first
        pre.wait_for(state="visible")
        raw_json = pre.inner_text()
        parsed = json.loads(raw_json)
        assert isinstance(parsed.get("anon_user_id"), str) and parsed["anon_user_id"].startswith("anon_"), (
            f"Invalid anon_user_id in telemetry JSON: {parsed.get('anon_user_id')!r}"
        )
        tm = parsed.get("track_metadata", {})
        assert tm.get("isrc"), f"Missing ISRC in telemetry JSON: {tm}"
        assert isinstance(tm.get("isrc_match_confidence"), (int, float)), "Missing isrc_match_confidence"
        assert parsed.get("privacy", {}).get("pii_stripped") is True, "Expected privacy.pii_stripped === true"
        violations = find_forbidden_pii(parsed)
        assert not violations, f"Forbidden PII found in Telemetry JSON: {violations}"
        # Collapse row back
        first_evt.click()
        return f"Expanded Telemetry JSON valid: anon_user_id={parsed['anon_user_id']}, isrc={tm['isrc']}, pii_stripped=true, 0 PII"

    suite.run_check("V4.5_raw_telemetry_json_inspector_zero_pii", "Tier 2", "Raw Track Telemetry Inspector JSON verifies anon_user_id, ISRC, pii_stripped=true & 0 PII", check_v4_5)

    # ---- MP1: Persistent Mini-Player Cross-View Loop (Tier 3) ----
    def check_mp1_1() -> str:
        player = page.locator(".gl-player")
        for nav_sel in ("#nav-dashboard", "#nav-charts", "#nav-transfer", "#nav-stats", "#nav-connections"):
            page.locator(nav_sel).click()
            assert player.is_visible(), f"MiniPlayer not visible on tab {nav_sel}"
        return "MiniPlayer persists visibly across all 5 tabs"

    suite.run_check("MP1.1_miniplayer_persists_across_all_5_tabs", "Tier 3", "Persistent bottom MiniPlayer remains visible across all 5 views", check_mp1_1)

    def check_mp1_2() -> str:
        page.locator("#nav-dashboard").click()
        # Ensure progressSec > 0 and < 80% via scrubber before skipping
        scrubber = page.locator(".gl-player input[type='range']")
        if scrubber.count() > 0 and scrubber.is_visible():
            set_range_value(scrubber, "25")
        page.locator("#btn-player-next").click()
        page.wait_for_timeout(150)

        page.locator("#nav-stats").click()
        first_evt = page.locator(".gl-event-summary").first
        first_evt.wait_for(state="visible")
        if first_evt.get_attribute("aria-expanded") != "true":
            first_evt.click()
        pre = page.locator(".gl-json-pre").first
        pre.wait_for(state="visible")
        parsed = json.loads(pre.inner_text())
        assert parsed.get("event_type") == "track_skipped", (
            f"Expected latest event_type='track_skipped' after early skip, got {parsed.get('event_type')!r}"
        )
        assert parsed.get("privacy", {}).get("pii_stripped") is True
        assert not find_forbidden_pii(parsed)
        first_evt.click()
        return f"Early skip emitted live track_skipped event for {parsed.get('track_metadata', {}).get('title')}"

    suite.run_check("MP1.2_early_skip_emits_telemetry", "Tier 3", "MiniPlayer early skip emits live zero-PII track_skipped telemetry event", check_mp1_2)

    def check_mp1_3() -> str:
        page.locator("#nav-stats").click()
        save_btn = page.locator("#btn-player-save-both")
        # Advance tracks until we find one not yet saved to both (e.g. trk_02 Velvet Telemetry)
        for _ in range(6):
            if "Saved to Both" not in save_btn.inner_text():
                break
            page.locator("#btn-player-next").click()
            page.wait_for_timeout(100)

        before_counts = read_funnel_step_counts(page)
        before_retained = before_counts[4]

        save_btn.click()
        page.wait_for_timeout(180)
        assert "Saved to Both" in save_btn.inner_text(), "Save to Both button did not transition to 'Saved to Both'"

        after_counts = read_funnel_step_counts(page)
        after_retained = after_counts[4]
        assert after_retained == before_retained + 1, (
            f"Expected Funnel Step 5 Retained to increment {before_retained} -> {before_retained + 1}, got {after_retained}"
        )

        # Verify top Raw Telemetry event is track_retained_library with pii_stripped=true
        first_evt = page.locator(".gl-event-summary").first
        if first_evt.get_attribute("aria-expanded") != "true":
            first_evt.click()
        pre = page.locator(".gl-json-pre").first
        pre.wait_for(state="visible")
        parsed = json.loads(pre.inner_text())
        assert parsed.get("event_type") == "track_retained_library", (
            f"Expected top event track_retained_library, got {parsed.get('event_type')!r}"
        )
        assert parsed.get("privacy", {}).get("pii_stripped") is True
        assert not find_forbidden_pii(parsed)
        first_evt.click()
        return f"Save to Both incremented Retained {before_retained} -> {after_retained} and logged track_retained_library"

    suite.run_check("MP1.3_save_to_both_increments_funnel_and_telemetry", "Tier 3", "MiniPlayer Save to Both increments Stats Retained count & logs track_retained_library", check_mp1_3)

    # ---- V5: Connections, Consent & Zero-PII localStorage ----
    def check_v5_1() -> str:
        page.locator("#nav-connections").click()
        open_btn = first_visible_locator(
            page,
            [
                page.locator("#btn-review-consent-apple_music"),
                page.locator("#btn-header-consent"),
                page.get_by_role("button", name=re.compile(r"Review Consent|OAuth Consent", re.I)),
            ],
            timeout_ms=3000,
        )
        open_btn.click()
        modal = page.locator(".gl-modal")
        modal.wait_for(state="visible")
        modal_txt = modal.inner_text()
        assert "Library & Playlist Access" in modal_txt and "Required" in modal_txt
        assert "anon_" in modal_txt, "ConsentModal missing salted anon_* Zero-PII guarantee box"

        # Locked required switch must be disabled & checked
        locked_switch = modal.locator("button[role='switch'][disabled]").first
        assert locked_switch.count() == 1 and locked_switch.get_attribute("aria-checked") == "true", (
            "Required Library Access switch must be locked (disabled & aria-checked=true)"
        )
        # Optional switches interactive
        assert page.locator("#toggle-consent-listening").is_enabled()
        assert page.locator("#toggle-consent-telemetry").is_enabled()
        # Close cleanly
        modal.get_by_role("button", name=re.compile(r"Cancel|Close", re.I)).first.click()
        modal.wait_for(state="hidden")
        return "ConsentModal verified: locked Library Access, optional toggles & anon_* guarantee box"

    suite.run_check("V5.1_consent_modal_contract", "Tier 1", "ConsentModal enforces locked Library Access, optional toggles & Zero-PII box", check_v5_1)

    def check_v5_2() -> str:
        page.locator("#nav-connections").click()
        pause_toggle = first_visible_locator(
            page,
            [
                page.locator("#toggle-pause-habit-learning"),
                page.get_by_role("switch", name=re.compile(r"Pause Habit Learning", re.I)),
            ],
            timeout_ms=3000,
        )
        pause_toggle.click()
        page.wait_for_timeout(120)

        page.locator("#nav-dashboard").click()
        nudge = page.locator(".gl-consent-nudge")
        nudge.wait_for(state="visible")
        assert page.locator(".gl-hero-card").count() == 0, "Hero card should degrade to privacy nudge when habits paused"

        # One-click re-enable from Dashboard nudge
        page.locator("#btn-nudge-enable-habits").click()
        page.locator(".gl-hero-card").wait_for(state="visible")
        assert "94% Match" in page.locator(".gl-hero-card").inner_text()

        # Also test disabling Listening Activity scope directly in Connections
        page.locator("#nav-connections").click()
        listen_toggle = first_visible_locator(
            page,
            [
                page.locator("#toggle-conn-listening"),
                page.get_by_role("switch", name=re.compile(r"Listening Activity", re.I)),
            ],
            timeout_ms=3000,
        )
        listen_toggle.click()
        page.locator("#nav-dashboard").click()
        page.locator(".gl-consent-nudge").wait_for(state="visible")
        page.locator("#btn-nudge-enable-habits").click()
        page.locator(".gl-hero-card").wait_for(state="visible")
        return "Both Pause Habit Learning and Listening Activity off trigger .gl-consent-nudge & one-click re-enable"

    suite.run_check("V5.2_habit_pause_and_dashboard_nudge", "Tier 2", "Pausing/disabling habits triggers Dashboard privacy nudge & one-click re-enable", check_v5_2)

    def check_v5_3() -> str:
        page.locator("#nav-connections").click()
        tel_toggle = first_visible_locator(
            page,
            [
                page.locator("#toggle-conn-telemetry"),
                page.get_by_role("switch", name=re.compile(r"Telemetry", re.I)),
            ],
            timeout_ms=3000,
        )
        tel_toggle.click()
        page.wait_for_timeout(120)

        page.locator("#nav-stats").click()
        assert page.locator(".gl-funnel-grid").count() == 0, "Funnel should be hidden when telemetry consent is disabled"
        enable_btn = first_visible_locator(
            page,
            [
                page.locator("#btn-enable-telemetry"),
                page.get_by_role("button", name=re.compile(r"Enable Telemetry", re.I)),
            ],
            timeout_ms=3000,
        )
        enable_btn.click()
        page.locator(".gl-funnel-grid").wait_for(state="visible")
        return "Disabling Telemetry shows Stats privacy gate & one-click re-enable restores funnel"

    suite.run_check("V5.3_telemetry_consent_gate", "Tier 2", "Disabling Telemetry triggers Stats for Nerds privacy gate & one-click re-enable", check_v5_3)

    def check_v5_4() -> str:
        storage: dict[str, str] = page.evaluate(
            """() => {
                const out = {};
                for (let i = 0; i < window.localStorage.length; i++) {
                    const k = window.localStorage.key(i);
                    if (k) out[k] = window.localStorage.getItem(k) || '';
                }
                return out;
            }"""
        )
        gl_keys = sorted(k for k in storage if k.startswith("gl:"))
        has_morning = any(re.match(r"^gl:feed:anon_[0-9a-f]+:feed_morning$", k) for k in gl_keys)
        has_afternoon = any(re.match(r"^gl:feed:anon_[0-9a-f]+:feed_afternoon$", k) for k in gl_keys)
        has_night = any(re.match(r"^gl:feed:anon_[0-9a-f]+:feed_night$", k) for k in gl_keys)
        has_charts = "gl:charts:shared_global_chart_cache" in gl_keys
        has_telemetry = any(re.match(r"^gl:telemetry:anon_[0-9a-f]+$", k) for k in gl_keys)
        assert all([has_morning, has_afternoon, has_night, has_charts, has_telemetry]), (
            f"Missing required gl:* localStorage keys. Found: {gl_keys}"
        )

        all_violations: list[str] = []
        for k in gl_keys:
            raw = storage[k]
            try:
                parsed = json.loads(raw)
                all_violations.extend(find_forbidden_pii(parsed, path=k))
            except json.JSONDecodeError:
                all_violations.extend(find_forbidden_pii(raw, path=k))
        assert not all_violations, f"Zero-PII localStorage audit FAILED: {all_violations}"
        suite.telemetry_audit = {
            "gl_keys_before_purge": gl_keys,
            "pii_violations": 0,
        }
        return f"Audited {len(gl_keys)} gl:* localStorage keys: 0 forbidden PII keys/patterns"

    suite.run_check("V5.4_localstorage_zero_pii_audit", "Tier 2", "window.localStorage contains gl:feed/charts/telemetry keys with ZERO forbidden PII", check_v5_4)

    def check_v5_5() -> str:
        page.locator("#nav-connections").click()
        before_ts = page.evaluate(
            """() => {
                for (let i = 0; i < localStorage.length; i++) {
                    const k = localStorage.key(i);
                    if (k && k.endsWith(':feed_afternoon')) {
                        const obj = JSON.parse(localStorage.getItem(k) || '{}');
                        return obj.computedAt || '';
                    }
                }
                return '';
            }"""
        )
        refresh_btn = first_visible_locator(
            page,
            [
                page.locator("#btn-refresh-feed_afternoon"),
                page.get_by_role("button", name=re.compile(r"Refresh|Worker Refresh", re.I)),
            ],
            timeout_ms=3000,
        )
        refresh_btn.click()
        # Wait for async worker refresh (~350-600ms) to write updated computedAt
        deadline = time.perf_counter() + 4.0
        after_ts = before_ts
        while time.perf_counter() < deadline:
            page.wait_for_timeout(150)
            after_ts = page.evaluate(
                """() => {
                    for (let i = 0; i < localStorage.length; i++) {
                        const k = localStorage.key(i);
                        if (k && k.endsWith(':feed_afternoon')) {
                            const obj = JSON.parse(localStorage.getItem(k) || '{}');
                            return obj.computedAt || '';
                        }
                    }
                    return '';
                }"""
            )
            if after_ts and after_ts != before_ts:
                break
        assert after_ts and after_ts != before_ts, (
            f"Async Worker Refresh did not update feed_afternoon computedAt (still {before_ts!r})"
        )
        return f"Async Worker Refresh updated feed_afternoon computedAt: {before_ts} -> {after_ts}"

    suite.run_check("V5.5_async_worker_refresh", "Tier 2", "Trigger Async Worker Refresh updates feed bucket computedAt timestamp", check_v5_5)

    def check_v5_6() -> str:
        page.locator("#nav-connections").click()
        clear_btn = first_visible_locator(
            page,
            [
                page.locator("#btn-clear-local-telemetry"),
                page.get_by_role("button", name=re.compile(r"Clear Local & Cached Telemetry", re.I)),
            ],
            timeout_ms=3000,
        )
        clear_btn.click()
        page.wait_for_timeout(200)

        remaining_gl_keys: list[str] = page.evaluate(
            """() => {
                const keys = [];
                for (let i = 0; i < localStorage.length; i++) {
                    const k = localStorage.key(i);
                    if (k && k.startsWith('gl:')) keys.push(k);
                }
                return keys;
            }"""
        )
        assert len(remaining_gl_keys) == 0, (
            f"Clear Local & Cached Telemetry failed to wipe all gl:* keys; remaining: {remaining_gl_keys}"
        )
        suite.telemetry_audit["gl_keys_after_purge"] = remaining_gl_keys

        # Verify Stats Telemetry Inspector is now empty
        page.locator("#nav-stats").click()
        page.wait_for_timeout(120)
        assert page.locator(".gl-event-row").count() == 0, (
            f"Expected 0 telemetry rows after clear, found {page.locator('.gl-event-row').count()}"
        )

        # Restore demo telemetry (from Stats empty state if present, else Connections tab)
        stats_restore = page.locator("#btn-stats-restore-telemetry")
        generic_restore = page.get_by_role("button", name=re.compile(r"Restore Demo Telemetry", re.I))
        if stats_restore.count() > 0 and stats_restore.first.is_visible():
            stats_restore.first.click()
        elif generic_restore.count() > 0 and generic_restore.first.is_visible():
            generic_restore.first.click()
        else:
            page.locator("#nav-connections").click()
            conn_restore = first_visible_locator(
                page,
                [
                    page.locator("#btn-restore-demo-telemetry"),
                    page.get_by_role("button", name=re.compile(r"Restore Demo Telemetry", re.I)),
                ],
                timeout_ms=3000,
            )
            conn_restore.click()
            page.locator("#nav-stats").click()
        page.locator(".gl-event-row").first.wait_for(state="visible")
        restored_count = page.locator(".gl-event-row").count()
        assert restored_count >= 6, f"Expected >=6 restored demo telemetry events, found {restored_count}"

        restored_gl_keys: list[str] = page.evaluate(
            """() => {
                const keys = [];
                for (let i = 0; i < localStorage.length; i++) {
                    const k = localStorage.key(i);
                    if (k && k.startsWith('gl:')) keys.push(k);
                }
                return keys;
            }"""
        )
        assert any(k.startswith("gl:telemetry:") for k in restored_gl_keys), (
            f"Restore Demo Telemetry did not re-persist gl:telemetry:* key: {restored_gl_keys}"
        )
        suite.telemetry_audit["gl_keys_after_restore"] = sorted(restored_gl_keys)
        return f"Purged all gl:* keys (0 left), Stats inspector emptied, Restore repopulated {restored_count} events"

    suite.run_check("V5.6_clear_and_restore_telemetry", "Tier 2", "Clear Local & Cached Telemetry wipes all gl:* localStorage keys & Restore repopulates", check_v5_6)

    # ---- G1.3 Desktop Zero Overflow & Image Integrity Across All 5 Views ----
    def check_g1_3() -> str:
        overflows: list[str] = []
        broken_all: list[str] = []
        for nav_sel in ("#nav-dashboard", "#nav-charts", "#nav-transfer", "#nav-stats", "#nav-connections"):
            page.locator(nav_sel).click()
            page.wait_for_timeout(120)
            sw, iw = check_horizontal_overflow(page)
            if sw > iw:
                overflows.append(f"{nav_sel}: {sw}>{iw}")
            broken = check_images_loaded(page)
            if broken:
                broken_all.append(f"{nav_sel}: {broken}")
        assert not overflows, f"Desktop (1440x900) horizontal overflow detected: {overflows}"
        assert not broken_all, f"Desktop broken images detected: {broken_all}"
        return "All 5 views verified at 1440x900: 0 horizontal overflow, 0 broken images"

    suite.run_check("G1.3_desktop_zero_overflow", "Tier 2", "Desktop 1440x900 zero horizontal overflow & valid images across all 5 views", check_g1_3)

    # ---- G1.4 Mobile (390x844) Layout, Stacked Mobile Nav & MiniPlayer Controls ----
    def check_g1_4() -> str:
        m_ctx = browser.new_context(viewport=MOBILE_VIEWPORT, device_scale_factor=2)
        m_page = m_ctx.new_page()
        m_page.set_default_timeout(timeout_ms)
        monitors.attach(m_page)
        try:
            m_page.goto(app_entry_url, wait_until="networkidle")
            if m_page.locator(".gl-mobile-nav").count() == 0 or not m_page.locator(".gl-mobile-nav").is_visible():
                # Phase 2 default landing -> click Launch App
                launch = first_visible_locator(
                    m_page,
                    [
                        m_page.locator("#btn-landing-nav-launch"),
                        m_page.locator("#btn-landing-hero-launch"),
                        m_page.get_by_role("button", name=re.compile(r"Launch App|Open Command Center", re.I)),
                    ],
                    timeout_ms=4000,
                )
                launch.click()
            mobile_nav = m_page.locator(".gl-mobile-nav")
            mobile_nav.wait_for(state="visible")
            main_el = m_page.locator(".gl-main")
            main_el.wait_for(state="visible")

            nav_box = mobile_nav.bounding_box()
            main_box = main_el.bounding_box()
            assert nav_box is not None and main_box is not None
            # Verify .gl-mobile-nav is stacked ABOVE .gl-main (not beside it horizontally)
            assert nav_box["y"] + nav_box["height"] <= main_box["y"] + 8, (
                f"Mobile nav not stacked above .gl-main: nav_bottom={nav_box['y'] + nav_box['height']:.1f}, main_top={main_box['y']:.1f}"
            )

            # Verify MiniPlayer playback controls remain visible & accessible on 390x844
            for ctrl_sel in ("#btn-player-toggle", "#btn-player-next", "#btn-player-save-both"):
                ctrl = m_page.locator(ctrl_sel)
                assert ctrl.is_visible(), f"Mobile MiniPlayer control {ctrl_sel} is hidden at 390x844"
                cbox = ctrl.bounding_box()
                assert cbox is not None and cbox["width"] >= 24 and cbox["height"] >= 24, (
                    f"Mobile MiniPlayer control {ctrl_sel} has unusable hit box: {cbox}"
                )
                assert cbox["x"] + cbox["width"] <= MOBILE_VIEWPORT["width"] + 2, (
                    f"Mobile MiniPlayer control {ctrl_sel} overflows viewport right edge: {cbox}"
                )

            # Check zero horizontal overflow across all 5 views via .gl-mobile-nav buttons
            nav_btns = mobile_nav.locator("button")
            btn_count = nav_btns.count()
            assert btn_count == 5, f"Expected 5 mobile nav buttons, found {btn_count}"
            overflows: list[str] = []
            for idx in range(btn_count):
                label = nav_btns.nth(idx).inner_text().strip()
                nav_btns.nth(idx).click()
                m_page.wait_for_timeout(140)
                sw, iw = check_horizontal_overflow(m_page)
                if sw > iw:
                    overflows.append(f"mobile[{label}]: {sw}>{iw}")
            assert not overflows, f"Mobile (390x844) horizontal overflow detected: {overflows}"
            return "Mobile 390x844: .gl-mobile-nav stacked above .gl-main, MiniPlayer controls visible, 0 overflow across 5 views"
        finally:
            m_ctx.close()

    suite.run_check("G1.4_mobile_responsive_layout", "Tier 2", "Mobile 390x844 stacks .gl-mobile-nav above .gl-main, keeps MiniPlayer usable & 0 overflow", check_g1_4)

    # ---- G1.5 Zero Runtime Errors ----
    def check_g1_5() -> str:
        assert len(monitors.console_errors) == 0, f"Console errors: {monitors.console_errors}"
        assert len(monitors.page_errors) == 0, f"Uncaught page errors: {monitors.page_errors}"
        assert len(monitors.failed_requests) == 0, f"Failed network requests: {monitors.failed_requests}"
        return "0 console errors, 0 uncaught pageerror, 0 failed asset requests"

    suite.run_check("G1.5_zero_runtime_errors", "Tier 1", "Zero console errors, zero uncaught pageerror, zero failed asset requests", check_g1_5)

    # ---- T4.1 End-to-End Cross-Feature Continuity Gate ----
    def check_t4_1() -> str:
        required_ids = [
            "V1.1_afternoon_hero_defaults",
            "V1.4_hero_play_starts_miniplayer",
            "V2.2_platform_weight_slider_reorders",
            "V2.5_add_to_playlist_including_last_row",
            "V3.5_execute_transfer_completion",
            "V4.5_raw_telemetry_json_inspector_zero_pii",
            "MP1.2_early_skip_emits_telemetry",
            "MP1.3_save_to_both_increments_funnel_and_telemetry",
            "V5.2_habit_pause_and_dashboard_nudge",
            "V5.4_localstorage_zero_pii_audit",
            "V5.6_clear_and_restore_telemetry",
            "G1.5_zero_runtime_errors",
        ]
        by_id = {r.id: r.passed for r in suite.results}
        failed_deps = [cid for cid in required_ids if not by_id.get(cid, False)]
        assert not failed_deps, f"End-to-end journey failed prerequisite checks: {failed_deps}"
        return "Full Tier 4 user journey (Dashboard -> Play -> Save to Both -> Charts -> Transfer -> Stats -> Connections purge/restore) verified cleanly"

    suite.run_check("T4.1_full_cross_view_journey", "Tier 4", "End-to-end cross-view user journey passes without errors", check_t4_1)


# ---------------------------------------------------------------------------
# Single-File Standalone Artifact Suite (S1)
# ---------------------------------------------------------------------------


def run_singlefile_suite(
    suite: SuiteRunner,
    page: Page,
    file_path: Path,
    capture_dir: Optional[Path],
    monitors: RuntimeMonitors,
) -> None:
    abs_path = file_path.resolve()
    if not abs_path.is_file():
        raise FileNotFoundError(f"Standalone HTML artifact not found: {abs_path}")
    file_url = abs_path.as_uri()

    def check_s1_1() -> str:
        page.goto(file_url, wait_until="load")
        page.wait_for_timeout(300)
        assert len(monitors.console_errors) == 0, f"Console errors on singlefile load: {monitors.console_errors}"
        assert len(monitors.page_errors) == 0, f"Page errors on singlefile load: {monitors.page_errors}"
        assert len(monitors.failed_requests) == 0, f"Failed requests on singlefile load: {monitors.failed_requests}"
        size_kb = round(abs_path.stat().st_size / 1024.0, 1)
        return f"Loaded {abs_path.name} ({size_kb} KB) via file:// with 0 errors"

    suite.run_check("S1.1_singlefile_loads_zero_errors", "Tier 4", "Standalone single-file artifact loads via file:// with 0 errors", check_s1_1)

    def check_s1_2() -> str:
        launch_btn = first_visible_locator(
            page,
            [
                page.locator("#btn-landing-nav-launch"),
                page.locator("#btn-landing-hero-launch"),
                page.get_by_role("button", name=re.compile(r"Launch App|Open Command Center", re.I)),
            ],
            timeout_ms=4000,
        )
        assert launch_btn.is_visible()
        capture_screen(suite, page, "screen_landing", capture_dir, None)

        # Verify all images on Landing Page (including all 5 stage tabs) are inlined & loaded
        broken = check_images_loaded(page)
        assert not broken, f"Broken inlined images on singlefile Landing Page: {broken}"

        stage = page.locator("#live-screens")
        scope = stage if stage.count() > 0 else page.locator("body")
        for pat in (
            re.compile(r"Dashboard", re.I),
            re.compile(r"Unified Charts|Charts", re.I),
            re.compile(r"Transfer", re.I),
            re.compile(r"Stats for Nerds|Stats", re.I),
            re.compile(r"Privacy Hub|Connections", re.I),
        ):
            tab_btn = first_visible_locator(
                page,
                [scope.get_by_role("tab", name=pat), scope.get_by_role("button", name=pat)],
                timeout_ms=2500,
            )
            tab_btn.click()
            page.wait_for_timeout(100)
            b2 = check_images_loaded(page)
            assert not b2, f"Broken inlined stage image on tab {pat.pattern}: {b2}"

        img_count = page.locator("img").count()
        assert img_count >= 5, f"Expected >=5 inlined images on Landing Page, found {img_count}"
        return f"Landing Page renders in singlefile mode with all {img_count} inlined images loaded (naturalWidth > 0)"

    suite.run_check("S1.2_singlefile_landing_and_inlined_images", "Tier 4", "Single-file Landing Page renders with all base64-inlined images loaded", check_s1_2)

    def check_s1_3() -> str:
        launch_btn = first_visible_locator(
            page,
            [
                page.locator("#btn-landing-hero-launch"),
                page.locator("#btn-landing-nav-launch"),
                page.get_by_role("button", name=re.compile(r"Open Command Center|Launch App", re.I)),
            ],
            timeout_ms=3000,
        )
        launch_btn.click()
        page.locator("#nav-dashboard").wait_for(state="visible")

        view_assertions = [
            ("#nav-dashboard", "94% Match"),
            ("#nav-charts", "shared_global_chart_cache"),
            ("#nav-transfer", "142 tracks ready to transfer"),
            ("#nav-stats", "Surfaced"),
            ("#nav-connections", "anon_"),
        ]
        for nav_sel, expected_txt in view_assertions:
            page.locator(nav_sel).click()
            page.wait_for_timeout(150)
            body = page.locator(".gl-main").inner_text()
            assert expected_txt.lower() in body.lower(), f"Single-file view {nav_sel} missing {expected_txt!r}"
            broken = check_images_loaded(page)
            assert not broken, f"Broken inlined images in singlefile view {nav_sel}: {broken}"

        assert len(monitors.console_errors) == 0, f"Console errors during singlefile nav: {monitors.console_errors}"
        assert len(monitors.page_errors) == 0, f"Page errors during singlefile nav: {monitors.page_errors}"
        assert len(monitors.failed_requests) == 0, f"Failed requests during singlefile nav: {monitors.failed_requests}"
        return "Single-file artifact navigated all 5 views with 0 broken assets & 0 runtime errors"

    suite.run_check("S1.3_singlefile_all_5_views_functional", "Tier 4", "Single-file artifact visits all 5 app views with zero broken assets or errors", check_s1_3)


# ---------------------------------------------------------------------------
# Reporting & Entry Point
# ---------------------------------------------------------------------------


def build_report_dict(
    mode: str,
    target: str,
    suite: SuiteRunner,
    monitors: RuntimeMonitors,
    total_duration_ms: float,
) -> dict[str, Any]:
    return {
        "mode": mode,
        "target": target,
        "status": "PASS" if suite.failed_count == 0 else "FAIL",
        "summary": {
            "total": len(suite.results),
            "passed": suite.passed_count,
            "failed": suite.failed_count,
            "duration_ms": round(total_duration_ms, 1),
        },
        "runtime_health": {
            "console_errors": monitors.console_errors,
            "page_errors": monitors.page_errors,
            "failed_requests": monitors.failed_requests,
        },
        "latencies_ms": suite.latencies_ms,
        "localstorage_audit": suite.telemetry_audit,
        "captures": suite.captures,
        "checks": [asdict(r) for r in suite.results],
    }


def print_markdown_summary(report: dict[str, Any]) -> None:
    s = report["summary"]
    rh = report["runtime_health"]
    print("\n# GravityList E2E Verification Report\n")
    print(f"- **Mode**: `{report['mode']}`")
    print(f"- **Target**: `{report['target']}`")
    print(f"- **Status**: **{report['status']}** ({s['passed']}/{s['total']} passed, {s['failed']} failed, {s['duration_ms']}ms)")
    print(
        f"- **Runtime Health**: console_errors={len(rh['console_errors'])}, "
        f"page_errors={len(rh['page_errors'])}, failed_requests={len(rh['failed_requests'])}"
    )
    if report["latencies_ms"]:
        lat_str = ", ".join(f"{k}={v}ms" for k, v in report["latencies_ms"].items())
        print(f"- **Pre-Computed Cache Latency**: {lat_str}")
    if report["localstorage_audit"]:
        audit = report["localstorage_audit"]
        print(
            f"- **Zero-PII localStorage Audit**: "
            f"before_purge={len(audit.get('gl_keys_before_purge', []))} keys, "
            f"after_purge={len(audit.get('gl_keys_after_purge', []))} keys, "
            f"pii_violations={audit.get('pii_violations', 0)}"
        )
    if report["captures"]:
        print(f"- **Captured Screens**: {len(report['captures'])} files")
        for c in report["captures"]:
            kb = round(c["bytes"] / 1024.0, 1)
            print(f"  - `{c['file']}` ({c['format']}, {kb} KB)")

    print("\n| Check ID | Tier | Status | Time | Details / Error |")
    print("|---|---|---|---:|---|")
    for chk in report["checks"]:
        badge = "PASS" if chk["passed"] else "FAIL"
        msg = chk["details"] if chk["passed"] else chk["error"]
        msg_clean = msg.replace("\n", " ").replace("|", "\\|")
        print(f"| `{chk['id']}` | {chk['tier']} | **{badge}** | {chk['duration_ms']}ms | {msg_clean} |")

    print("\n```json")
    print(json.dumps(report, indent=2))
    print("```")


def parse_args(argv: Optional[list[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="GravityList Opaque-Box Browser E2E Verification Suite (Playwright, Tiers 1-4)"
    )
    parser.add_argument(
        "--url",
        type=str,
        default=None,
        help="Base HTTP URL of running GravityList app (e.g., http://127.0.0.1:4173). Required for phase1/full.",
    )
    parser.add_argument(
        "--file",
        type=str,
        default=None,
        help="Path to standalone single-file HTML artifact (e.g., dist-single/index.html). Required for singlefile.",
    )
    parser.add_argument(
        "--mode",
        choices=("phase1", "full", "singlefile"),
        default="phase1",
        help="Verification mode: phase1 (5 core views + MiniPlayer), full (Phase 2 Landing + Phase 1), or singlefile (file:// artifact).",
    )
    parser.add_argument(
        "--capture-dir",
        type=str,
        default=None,
        help="Optional directory to save crisp 2x HiDPI PNG screenshots (screen_*.png).",
    )
    parser.add_argument(
        "--export-jpg-dir",
        type=str,
        default=None,
        help="Optional directory to export lightweight compressed 1440x900 JPEGs (screen_*.jpg) for Phase 2 LandingView.",
    )
    parser.add_argument(
        "--json-out",
        type=str,
        default=None,
        help="Optional path to write the structured JSON verification report.",
    )
    parser.add_argument(
        "--timeout-ms",
        type=int,
        default=10000,
        help="Default Playwright action timeout in milliseconds (default: 10000).",
    )
    parser.add_argument(
        "--executable-path",
        type=str,
        default=None,
        help="Optional explicit Chromium/Chrome binary path (auto-detects /usr/bin/google-chrome if present).",
    )
    args = parser.parse_args(argv)
    if args.mode in ("phase1", "full") and not args.url:
        parser.error(f"--url is required when --mode {args.mode} is selected")
    if args.mode == "singlefile" and not args.file:
        parser.error("--file is required when --mode singlefile is selected")
    return args


def main(argv: Optional[list[str]] = None) -> int:
    args = parse_args(argv)
    capture_dir = Path(args.capture_dir) if args.capture_dir else None
    export_jpg_dir = Path(args.export_jpg_dir) if args.export_jpg_dir else None
    exec_path = resolve_chrome_executable(args.executable_path)
    hidpi = bool(capture_dir or export_jpg_dir)

    suite = SuiteRunner()
    t_start = time.perf_counter()
    target = args.file if args.mode == "singlefile" else args.url

    with sync_playwright() as p:
        browser = launch_browser(p, exec_path)
        ctx, page, monitors = open_desktop_context(browser, hidpi=hidpi, timeout_ms=args.timeout_ms)
        try:
            if args.mode == "phase1":
                run_phase1_suite(
                    suite=suite,
                    browser=browser,
                    page=page,
                    app_entry_url=args.url,
                    capture_dir=capture_dir,
                    export_jpg_dir=export_jpg_dir,
                    timeout_ms=args.timeout_ms,
                    monitors=monitors,
                    already_in_app=False,
                )
            elif args.mode == "full":
                run_landing_suite(
                    suite=suite,
                    browser=browser,
                    page=page,
                    base_url=args.url,
                    capture_dir=capture_dir,
                    timeout_ms=args.timeout_ms,
                    monitors=monitors,
                )
                # After L1.6 we are inside #app; ensure #app cleanly even if L1.6 failed
                if page.locator("#nav-dashboard").count() == 0 or not page.locator("#nav-dashboard").is_visible():
                    app_hash_url = args.url.rstrip("/") + "/#app/dashboard"
                    page.goto(app_hash_url, wait_until="networkidle")
                    ensure_in_app(page)
                run_phase1_suite(
                    suite=suite,
                    browser=browser,
                    page=page,
                    app_entry_url=args.url.rstrip("/") + "/#app/dashboard",
                    capture_dir=capture_dir,
                    export_jpg_dir=export_jpg_dir,
                    timeout_ms=args.timeout_ms,
                    monitors=monitors,
                    already_in_app=True,
                )
            elif args.mode == "singlefile":
                run_singlefile_suite(
                    suite=suite,
                    page=page,
                    file_path=Path(args.file),
                    capture_dir=capture_dir,
                    monitors=monitors,
                )
        finally:
            ctx.close()
            browser.close()

    total_ms = (time.perf_counter() - t_start) * 1000.0
    report = build_report_dict(args.mode, str(target), suite, monitors, total_ms)
    if args.json_out:
        out_path = Path(args.json_out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(report, indent=2), encoding="utf-8")

    print_markdown_summary(report)
    return 0 if suite.failed_count == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
