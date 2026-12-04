import { feedCacheEngine } from '../architecture/feedCache';
import { deriveAnonUserIdSync, sanitizeZeroPii } from '../architecture/zeroPii';
import {
  DEFAULT_ANON_USER_ID,
  INITIAL_PLAYLISTS,
  INITIAL_TELEMETRY_EVENTS,
} from '../data/mockCatalog';
import type {
  AnalyticsTelemetryAdapter,
  AppleMusicKitAdapter,
  PlatformAdapterRegistry,
  YouTubeMusicAdapter,
} from './interfaces';
import type { ConsentScopes, TelemetryEvent, TransferOptions } from '../types/gravity';

const MAX_TELEMETRY_EVENTS = 40;
const TELEMETRY_KEY_PREFIX = 'gl:telemetry:';

export function telemetryStorageKey(anonUserId = DEFAULT_ANON_USER_ID): string {
  return `${TELEMETRY_KEY_PREFIX}${anonUserId}`;
}

function getSafeStorage(): Storage | null {
  try {
    if (
      typeof globalThis !== 'undefined' &&
      'localStorage' in globalThis &&
      globalThis.localStorage
    ) {
      return globalThis.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function persistTelemetryEvents(anonUserId: string, events: TelemetryEvent[]): TelemetryEvent[] {
  const { clean } = sanitizeZeroPii(events);
  const storage = getSafeStorage();
  if (storage) {
    try {
      storage.setItem(telemetryStorageKey(anonUserId), JSON.stringify(clean));
    } catch {
      // Ignore storage quota or sandbox restrictions
    }
  }
  return clean;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isValidTelemetryEvent(item: unknown): item is TelemetryEvent {
  if (!isPlainObject(item)) return false;
  if (typeof item.event_id !== 'string' || typeof item.event_type !== 'string') return false;
  const meta = item.track_metadata;
  if (
    !isPlainObject(meta) ||
    typeof meta.title !== 'string' ||
    typeof meta.artist !== 'string' ||
    typeof meta.isrc !== 'string' ||
    typeof meta.isrc_match_confidence !== 'number' ||
    !Number.isFinite(meta.isrc_match_confidence)
  ) {
    return false;
  }
  if (!isPlainObject(item.privacy)) return false;
  return true;
}

function hydrateTelemetryEvents(anonUserId: string): TelemetryEvent[] | null {
  const storage = getSafeStorage();
  if (!storage) return null;

  const key = telemetryStorageKey(anonUserId);
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return null;

    const validItems = parsed.filter(isValidTelemetryEvent);
    if (parsed.length > 0 && validItems.length === 0) {
      return null;
    }

    const { clean, strippedFields } = sanitizeZeroPii(validItems.slice(0, MAX_TELEMETRY_EVENTS));
    if (strippedFields.length > 0 || validItems.length !== parsed.length) {
      try {
        storage.setItem(key, JSON.stringify(clean));
      } catch {
        // Ignore storage write errors
      }
    }
    return clean;
  } catch {
    return null;
  }
}

class MockAppleMusicKitAdapter implements AppleMusicKitAdapter {
  readonly adapterName = 'Apple MusicKit JS v3' as const;

  async authorize(scopes: ConsentScopes) {
    await new Promise((r) => setTimeout(r, 260));
    return {
      authorized: scopes.libraryAccess,
      anonUserId: DEFAULT_ANON_USER_ID,
    };
  }

  async revoke() {
    await new Promise((r) => setTimeout(r, 140));
  }

  async fetchPlaylists() {
    return INITIAL_PLAYLISTS.filter((p) => p.platform === 'apple_music');
  }

  async saveTrackToLibrary(_isrc: string, _appleMusicId?: string) {
    await new Promise((r) => setTimeout(r, 120));
    return { ok: true };
  }

  async createOrAppendPlaylist(name: string, isrcs: string[], _options: TransferOptions) {
    await new Promise((r) => setTimeout(r, 320));
    return {
      playlistId: `pl_am_${deriveAnonUserIdSync(name).slice(5, 11)}`,
      writtenCount: isrcs.length,
    };
  }
}

class MockYouTubeMusicAdapter implements YouTubeMusicAdapter {
  readonly adapterName = 'Google OAuth / ytmusicapi' as const;

  async authorize(scopes: ConsentScopes) {
    await new Promise((r) => setTimeout(r, 260));
    return {
      authorized: scopes.libraryAccess,
      anonUserId: DEFAULT_ANON_USER_ID,
    };
  }

  async revoke() {
    await new Promise((r) => setTimeout(r, 140));
  }

  async fetchPlaylists() {
    return INITIAL_PLAYLISTS.filter((p) => p.platform === 'youtube_music');
  }

  async saveTrackToLibrary(_isrc: string, _youtubeMusicId?: string) {
    await new Promise((r) => setTimeout(r, 120));
    return { ok: true };
  }

  async createOrAppendPlaylist(name: string, isrcs: string[], _options: TransferOptions) {
    await new Promise((r) => setTimeout(r, 320));
    return {
      playlistId: `pl_ytm_${deriveAnonUserIdSync(name).slice(5, 11)}`,
      writtenCount: isrcs.length,
    };
  }
}

export class MockPostHogZeroPiiAdapter implements AnalyticsTelemetryAdapter {
  readonly adapterName = 'PostHog Zero-PII Telemetry' as const;
  private readonly anonUserId: string;
  private events: TelemetryEvent[];

  constructor(anonUserId = DEFAULT_ANON_USER_ID) {
    this.anonUserId = anonUserId;
    const hydrated = hydrateTelemetryEvents(this.anonUserId);
    if (hydrated !== null) {
      this.events = hydrated;
    } else {
      const seeded = structuredClone(INITIAL_TELEMETRY_EVENTS).map((evt) => ({
        ...evt,
        anon_user_id: this.anonUserId,
      }));
      this.events = persistTelemetryEvents(this.anonUserId, seeded);
    }
  }

  capture(event: TelemetryEvent, consentEnabled: boolean) {
    if (!consentEnabled) {
      return { accepted: false, strippedPiiFields: [] };
    }
    const { clean, strippedFields } = sanitizeZeroPii(event);
    const targetAnonId = clean.anon_user_id || this.anonUserId;
    const nextEvents = [clean, ...this.events].slice(0, MAX_TELEMETRY_EVENTS);
    this.events = persistTelemetryEvents(targetAnonId, nextEvents);
    return { accepted: true, strippedPiiFields: strippedFields };
  }

  getRecentEvents(): TelemetryEvent[] {
    return this.events;
  }

  clearTelemetry(anonUserId?: string): void {
    this.events = [];
    const storage = getSafeStorage();
    if (!storage) return;

    try {
      storage.removeItem(telemetryStorageKey(anonUserId ?? this.anonUserId));
      const keysToRemove: string[] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (key && key.startsWith(TELEMETRY_KEY_PREFIX)) {
          keysToRemove.push(key);
        }
      }
      for (const key of keysToRemove) {
        storage.removeItem(key);
      }
    } catch {
      // Ignore storage removal errors
    }
  }

  restoreDemoTelemetry(anonUserId?: string): TelemetryEvent[] {
    const targetAnonId = anonUserId ?? this.anonUserId;
    const seeded = structuredClone(INITIAL_TELEMETRY_EVENTS).map((evt) => ({
      ...evt,
      anon_user_id: targetAnonId,
    }));
    this.events = persistTelemetryEvents(targetAnonId, seeded);
    return this.events;
  }
}

export const postHogZeroPiiAdapter = new MockPostHogZeroPiiAdapter();

export const adapterRegistry: PlatformAdapterRegistry = {
  apple_music: new MockAppleMusicKitAdapter(),
  youtube_music: new MockYouTubeMusicAdapter(),
  feedCache: feedCacheEngine,
  telemetry: postHogZeroPiiAdapter,
};
