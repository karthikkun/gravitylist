import type { NavTab } from '../types/gravity';

export type AppMode = 'landing' | 'app';

export interface ParsedRoute {
  mode: AppMode;
  tab: NavTab;
}

export const VALID_NAV_TABS: readonly NavTab[] = [
  'dashboard',
  'charts',
  'transfer',
  'stats',
  'connections',
];

/**
 * Parses URL hash fragments into GravityList view state.
 * Supports:
 * - "" or "#landing" -> Landing Page
 * - "#app" or "#app/<tab>" -> Live App on that tab
 * - "#<tab>" (e.g., "#stats", "#connections") -> Live App on that tab (GitHub Pages direct reload safe)
 */
export function parseRouteFromHash(hashValue: string): ParsedRoute {
  const raw = hashValue.replace(/^#\/?/, '').trim().toLowerCase();
  if (!raw || raw === 'landing') {
    return { mode: 'landing', tab: 'dashboard' };
  }
  if (raw === 'app') {
    return { mode: 'app', tab: 'dashboard' };
  }
  const appMatch = raw.match(/^app\/([a-z]+)$/);
  if (appMatch && (VALID_NAV_TABS as readonly string[]).includes(appMatch[1])) {
    return { mode: 'app', tab: appMatch[1] as NavTab };
  }
  if ((VALID_NAV_TABS as readonly string[]).includes(raw)) {
    return { mode: 'app', tab: raw as NavTab };
  }
  return { mode: 'landing', tab: 'dashboard' };
}

export function formatRouteHash(mode: AppMode, tab: NavTab = 'dashboard'): string {
  return mode === 'landing' ? '#landing' : `#app/${tab}`;
}
