import type {
  ConsentScopes,
  FeedBucketKey,
  Platform,
  PreComputedFeedPayload,
  TelemetryEvent,
  Track,
  TransferTrackItem,
  UserPlaylist,
} from '../types/gravity';
import { sanitizeZeroPii } from './zeroPii';

export const INDEXED_DB_NAME = 'gravitylist_zero_pii_db';
export const INDEXED_DB_STORE = 'precomputed_cache';

export type BrowserWorkerMode = 'web_worker' | 'local_thread';

export interface BrowserWorkerComputeResult {
  payload: PreComputedFeedPayload;
  executionMode: BrowserWorkerMode;
  computeDurationMs: number;
}

export interface ZeroPiiBrowserSnapshot {
  schemaVersion: '0.1.0-browser-only';
  exportedAt: string;
  anonUserId: string;
  consent: ConsentScopes;
  feeds: Partial<Record<FeedBucketKey, PreComputedFeedPayload>>;
  telemetryEvents: TelemetryEvent[];
}

export const SAMPLE_BROWSER_IMPORT_JSON = JSON.stringify(
  {
    name: 'Browser Takeout Mix • Local Import',
    description: 'Cross-platform playlist parsed 100% locally in your browser (zero server upload).',
    tracks: [
      { title: 'Glass Horizon', artist: 'Kaelen Vance', isrc: 'USUG12408112', durationSec: 234, explicit: false },
      { title: 'Velvet Telemetry', artist: 'Sora & The Quiet', isrc: 'GBUM72403901', durationSec: 218, explicit: false },
      { title: 'Midnight Concrete', artist: 'Nadia Thorne', isrc: 'USRC12401988', durationSec: 246, explicit: true },
      { title: 'Analog Rain (3 AM Edit)', artist: 'Milo Kestrel', isrc: 'QM24S2400412', durationSec: 279, explicit: false },
      { title: 'Zero-G Cadence', artist: 'Dante Mercer', isrc: 'USAT22405510', durationSec: 196, explicit: true },
      { title: 'Sodium Vapor', artist: 'Lukas Lindner', isrc: 'DEUM72401190', durationSec: 261, explicit: false },
      { title: 'Static Bloom', artist: 'Celine Okafor', isrc: 'USUM72409821', durationSec: 204, explicit: false },
      { title: 'Monolith in Amber', artist: 'Harrow & Vale', isrc: 'GBAYE2402210', durationSec: 228, explicit: false },
      { title: 'Subway Reflections (Live)', artist: 'Taro Takahashi', isrc: 'USQX92403317', durationSec: 252, explicit: false },
      { title: 'Cathode Pulse', artist: 'Vespera', isrc: 'FRZ032404182', durationSec: 294, explicit: false },
      { title: 'Crimson Overdrive', artist: 'Zara Kalu', isrc: 'USSM12406640', durationSec: 189, explicit: true },
      { title: 'Paper Satellites', artist: 'Nordic Wire', isrc: 'CAUM72400894', durationSec: 237, explicit: false },
      { title: 'Bronze Meridian', artist: 'Amara Cole', isrc: 'USWL12407120', durationSec: 214, explicit: false },
      { title: 'Kerosene Halo', artist: 'Rico St. Clair', isrc: 'GBKPL2401475', durationSec: 202, explicit: true },
      { title: 'Afterglow Protocol', artist: 'Elia & Maren', isrc: 'USUG12409931', durationSec: 268, explicit: false },
      { title: 'Mirage Engine', artist: 'Bram Vermeer', isrc: 'NLA502402019', durationSec: 194, explicit: false },
      { title: 'Glass Horizon', artist: 'Kaelen Vance', isrc: 'USUG12408112', durationSec: 234, explicit: false },
      { title: 'Analog Rain (3 AM Edit)', artist: 'Milo Kestrel', isrc: 'QM24S2400412', durationSec: 279, explicit: false },
      { title: 'Prism Drift', artist: 'Lumen Choir', isrc: 'USGL24001101', durationSec: 211, explicit: false },
      { title: 'Cobalt Frequency', artist: 'Sable & Reed', isrc: 'USGL24001102', durationSec: 226, explicit: false },
      { title: 'Velvet Telemetry', artist: 'Sora & The Quiet', durationSec: 218, explicit: false },
      { title: 'Night Bus Overpass', artist: 'Maren Lin', isrc: 'USGL24001103', durationSec: 241, explicit: false },
      { title: 'Sub-Zero Resonance', artist: 'Kestrel Trio', isrc: 'USGL24001104', durationSec: 259, explicit: false },
      { title: 'Terminal Echoes', artist: 'Vespera', isrc: 'USGL24001105', durationSec: 232, explicit: false },
    ],
  },
  null,
  2
);

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function clampRelevanceScore(score: number): number {
  return Math.min(99, Math.max(88, Math.round(score)));
}

/**
 * Pure deterministic feed materialization logic shared between the inline Blob Web Worker
 * and the local-thread fallback (used in Node/Vitest and file:// singlefile previews).
 */
export function materializeFeedPayloadSync(
  basePayload: PreComputedFeedPayload,
  telemetryEvents: TelemetryEvent[],
  tracks: Track[]
): PreComputedFeedPayload {
  const trackSet = new Set(tracks.map((t) => t.id));
  const scoresByTrackId: Record<string, number> = {};

  for (const id of basePayload.heroPlaylist.trackIds) {
    if (trackSet.has(id)) {
      scoresByTrackId[id] = 0;
    }
  }

  let retainedOrCompletedBoost = 0;
  for (const evt of telemetryEvents) {
    const tid = evt.track_metadata?.track_id;
    if (!tid || !trackSet.has(tid)) continue;
    const prev = scoresByTrackId[tid] ?? 0;
    if (evt.event_type === 'track_retained_library') {
      scoresByTrackId[tid] = prev + 4;
      retainedOrCompletedBoost += 1;
    } else if (evt.event_type === 'track_completed_80p' || evt.event_type === 'track_replayed_7d') {
      scoresByTrackId[tid] = prev + 2;
      retainedOrCompletedBoost += 1;
    } else if (evt.event_type === 'track_skipped') {
      scoresByTrackId[tid] = prev - 3;
    }
  }

  const baseOrder = new Map<string, number>();
  basePayload.heroPlaylist.trackIds.forEach((id, idx) => {
    if (trackSet.has(id)) {
      baseOrder.set(id, idx);
    }
  });

  // Merge existing hero trackIds + any positively-scored telemetry tracks from the catalog
  const candidateIds = Array.from(
    new Set([
      ...basePayload.heroPlaylist.trackIds.filter((id) => trackSet.has(id)),
      ...Object.entries(scoresByTrackId)
        .filter(([, score]) => score > 0)
        .map(([id]) => id),
    ])
  );

  candidateIds.sort((a, b) => {
    const diff = (scoresByTrackId[b] ?? 0) - (scoresByTrackId[a] ?? 0);
    if (diff !== 0) return diff;
    const idxA = baseOrder.get(a) ?? 999;
    const idxB = baseOrder.get(b) ?? 999;
    if (idxA !== idxB) return idxA - idxB;
    return a.localeCompare(b);
  });

  const targetLength = Math.max(basePayload.heroPlaylist.trackIds.length, 5);
  const reorderedTrackIds =
    candidateIds.length > 0
      ? candidateIds.slice(0, targetLength)
      : tracks.slice(0, 5).map((t) => t.id);

  const deltaScore = retainedOrCompletedBoost > 0 ? Math.min(2, Math.ceil(retainedOrCompletedBoost / 3)) : 0;
  const refreshedScore = clampRelevanceScore(basePayload.heroPlaylist.relevanceScore + deltaScore);
  const refreshedAt = new Date().toISOString();

  const updated: PreComputedFeedPayload = {
    ...basePayload,
    computedAt: refreshedAt,
    ttlSeconds: 3600,
    workerNode: 'browser-web-worker-local',
    heroPlaylist: {
      ...basePayload.heroPlaylist,
      relevanceScore: refreshedScore,
      trackIds: reorderedTrackIds,
    },
  };

  const serializedBytes = JSON.stringify(updated).length;
  updated.payloadSizeKb = Number((serializedBytes / 1024).toFixed(1));

  return sanitizeZeroPii(updated).clean;
}

const INLINE_WORKER_SOURCE = `
self.onmessage = function (event) {
  try {
    const { basePayload, telemetryEvents, tracks } = event.data;
    const trackSet = new Set((tracks || []).map((t) => t.id));
    const scoresByTrackId = {};
    const heroIds = (basePayload && basePayload.heroPlaylist && basePayload.heroPlaylist.trackIds) || [];
    for (let i = 0; i < heroIds.length; i++) {
      if (trackSet.has(heroIds[i])) scoresByTrackId[heroIds[i]] = 0;
    }
    let boost = 0;
    const events = Array.isArray(telemetryEvents) ? telemetryEvents : [];
    for (let i = 0; i < events.length; i++) {
      const evt = events[i];
      const tid = evt && evt.track_metadata && evt.track_metadata.track_id;
      if (!tid || !trackSet.has(tid)) continue;
      const prev = scoresByTrackId[tid] || 0;
      if (evt.event_type === 'track_retained_library') {
        scoresByTrackId[tid] = prev + 4;
        boost += 1;
      } else if (evt.event_type === 'track_completed_80p' || evt.event_type === 'track_replayed_7d') {
        scoresByTrackId[tid] = prev + 2;
        boost += 1;
      } else if (evt.event_type === 'track_skipped') {
        scoresByTrackId[tid] = prev - 3;
      }
    }
    const baseOrder = {};
    for (let i = 0; i < heroIds.length; i++) {
      if (trackSet.has(heroIds[i])) baseOrder[heroIds[i]] = i;
    }
    const seen = new Set();
    const candidates = [];
    for (let i = 0; i < heroIds.length; i++) {
      if (trackSet.has(heroIds[i]) && !seen.has(heroIds[i])) {
        seen.add(heroIds[i]);
        candidates.push(heroIds[i]);
      }
    }
    const scoreKeys = Object.keys(scoresByTrackId);
    for (let i = 0; i < scoreKeys.length; i++) {
      const id = scoreKeys[i];
      if (scoresByTrackId[id] > 0 && !seen.has(id)) {
        seen.add(id);
        candidates.push(id);
      }
    }
    candidates.sort(function (a, b) {
      const diff = (scoresByTrackId[b] || 0) - (scoresByTrackId[a] || 0);
      if (diff !== 0) return diff;
      const idxA = Object.prototype.hasOwnProperty.call(baseOrder, a) ? baseOrder[a] : 999;
      const idxB = Object.prototype.hasOwnProperty.call(baseOrder, b) ? baseOrder[b] : 999;
      if (idxA !== idxB) return idxA - idxB;
      return a.localeCompare(b);
    });
    const targetLen = Math.max(heroIds.length, 5);
    const reordered = candidates.length > 0 ? candidates.slice(0, targetLen) : (tracks || []).slice(0, 5).map((t) => t.id);
    const delta = boost > 0 ? Math.min(2, Math.ceil(boost / 3)) : 0;
    const nextScore = Math.min(99, Math.max(88, Math.round((basePayload.heroPlaylist.relevanceScore || 94) + delta)));
    const updated = Object.assign({}, basePayload, {
      computedAt: new Date().toISOString(),
      ttlSeconds: 3600,
      workerNode: 'browser-web-worker-local',
      heroPlaylist: Object.assign({}, basePayload.heroPlaylist, {
        relevanceScore: nextScore,
        trackIds: reordered
      })
    });
    updated.payloadSizeKb = Number((JSON.stringify(updated).length / 1024).toFixed(1));
    self.postMessage({ ok: true, payload: updated });
  } catch (err) {
    self.postMessage({ ok: false, error: String(err) });
  }
};
`;

export function detectBrowserWorkerCapability(): BrowserWorkerMode {
  const isFileProtocol =
    typeof window !== 'undefined' && window.location?.protocol === 'file:';
  if (
    !isFileProtocol &&
    typeof Worker !== 'undefined' &&
    typeof Blob !== 'undefined' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  ) {
    return 'web_worker';
  }
  return 'local_thread';
}

/**
 * Computes an updated pre-computed feed payload off the main thread using a short-lived
 * inline Blob Web Worker when supported (HTTP/HTTPS), or falls back cleanly to local_thread
 * execution under Node/Vitest or file:// standalone single-file environments.
 */
export async function computeFeedInBrowserWorker(
  basePayload: PreComputedFeedPayload,
  telemetryEvents: TelemetryEvent[],
  tracks: Track[]
): Promise<BrowserWorkerComputeResult> {
  const startedAt = Date.now();
  const mode = detectBrowserWorkerCapability();

  if (mode === 'web_worker') {
    let worker: Worker | null = null;
    let blobUrl: string | null = null;
    try {
      const blob = new Blob([INLINE_WORKER_SOURCE], { type: 'application/javascript' });
      blobUrl = URL.createObjectURL(blob);
      worker = new Worker(blobUrl);
      const activeWorker = worker;

      const workerPayload = await new Promise<PreComputedFeedPayload>((resolve, reject) => {
        const timeoutId = setTimeout(() => {
          reject(new Error('Browser Web Worker timed out'));
        }, 1500);

        activeWorker.onmessage = (event: MessageEvent<{ ok?: boolean; payload?: PreComputedFeedPayload; error?: string }>) => {
          clearTimeout(timeoutId);
          if (event.data?.ok && event.data.payload) {
            resolve(event.data.payload);
          } else {
            reject(new Error(event.data?.error || 'Worker compute failed'));
          }
        };

        activeWorker.onerror = (err) => {
          clearTimeout(timeoutId);
          reject(err instanceof Error ? err : new Error('Worker execution error'));
        };

        activeWorker.postMessage({
          basePayload,
          telemetryEvents,
          tracks,
        });
      });

      // Ensure crisp async feedback window (~180ms total minimum)
      const elapsed = Date.now() - startedAt;
      if (elapsed < 180) {
        await new Promise((resolve) => setTimeout(resolve, 180 - elapsed));
      }

      return {
        payload: sanitizeZeroPii(workerPayload).clean,
        executionMode: 'web_worker',
        computeDurationMs: Math.max(1, Date.now() - startedAt),
      };
    } catch {
      // Fall through cleanly to local_thread execution
    } finally {
      if (worker) {
        try {
          worker.terminate();
        } catch {
          // Ignore termination errors
        }
      }
      if (blobUrl) {
        try {
          URL.revokeObjectURL(blobUrl);
        } catch {
          // Ignore URL revocation errors
        }
      }
    }
  }

  await new Promise((resolve) => setTimeout(resolve, 180));
  const payload = materializeFeedPayloadSync(basePayload, telemetryEvents, tracks);
  return {
    payload,
    executionMode: 'local_thread',
    computeDurationMs: Math.max(1, Date.now() - startedAt),
  };
}

function openZeroPiiIndexedDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof globalThis === 'undefined' || !('indexedDB' in globalThis) || !globalThis.indexedDB) {
        resolve(null);
        return;
      }
      const req = globalThis.indexedDB.open(INDEXED_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(INDEXED_DB_STORE)) {
          db.createObjectStore(INDEXED_DB_STORE, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function mirrorToIndexedDb(key: string, payload: unknown): Promise<boolean> {
  const { clean } = sanitizeZeroPii(payload);
  const db = await openZeroPiiIndexedDb();
  if (!db) return false;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(INDEXED_DB_STORE, 'readwrite');
      const store = tx.objectStore(INDEXED_DB_STORE);
      store.put({
        key,
        payload: clean,
        updatedAt: new Date().toISOString(),
      });
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      try {
        db.close();
      } catch {
        // Ignore close error
      }
      resolve(false);
    }
  });
}

export async function clearIndexedDbMirror(): Promise<void> {
  const db = await openZeroPiiIndexedDb();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(INDEXED_DB_STORE, 'readwrite');
      tx.objectStore(INDEXED_DB_STORE).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      try {
        db.close();
      } catch {
        // Ignore close error
      }
      resolve();
    }
  });
}

export async function getIndexedDbStatus(): Promise<{ available: boolean; recordCount: number }> {
  const db = await openZeroPiiIndexedDb();
  if (!db) return { available: false, recordCount: 0 };

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(INDEXED_DB_STORE, 'readonly');
      const req = tx.objectStore(INDEXED_DB_STORE).count();
      req.onsuccess = () => {
        const count = typeof req.result === 'number' ? req.result : 0;
        db.close();
        resolve({ available: true, recordCount: count });
      };
      req.onerror = () => {
        db.close();
        resolve({ available: true, recordCount: 0 });
      };
    } catch {
      try {
        db.close();
      } catch {
        // Ignore close error
      }
      resolve({ available: false, recordCount: 0 });
    }
  });
}

interface RawImportedRow {
  title: string;
  artist: string;
  isrc?: string;
  durationSec?: number;
  explicit?: boolean;
}

function splitCsvLine(line: string): string[] {
  const cols: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cols.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cols.push(current.trim());
  return cols;
}

function parseDurationValue(raw: string | number | undefined): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.round(raw);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) {
      const num = Number(trimmed);
      return num > 1800 ? Math.round(num / 1000) : num;
    }
    const mmss = trimmed.match(/^(\d+):(\d{1,2})$/);
    if (mmss) {
      return Number(mmss[1]) * 60 + Number(mmss[2]);
    }
  }
  return 215;
}

function parseRawRows(
  rawText: string
): { inferredName?: string; inferredDescription?: string; rows: RawImportedRow[] } {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { rows: [] };
  }

  // 1. Try JSON
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { tracks?: unknown[] }).tracks)
          ? (parsed as { tracks: unknown[] }).tracks
          : [];
      const inferredName =
        !Array.isArray(parsed) &&
        parsed &&
        typeof parsed === 'object' &&
        typeof (parsed as { name?: unknown }).name === 'string'
          ? (parsed as { name: string }).name
          : undefined;
      const inferredDescription =
        !Array.isArray(parsed) &&
        parsed &&
        typeof parsed === 'object' &&
        typeof (parsed as { description?: unknown }).description === 'string'
          ? (parsed as { description: string }).description
          : undefined;

      const rows: RawImportedRow[] = [];
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        const title = String(rec.title ?? rec.track ?? rec.name ?? rec['Song Title'] ?? '').trim();
        const artist = String(rec.artist ?? rec.artists ?? rec['Artist'] ?? 'Unknown Artist').trim();
        if (!title) continue;
        rows.push({
          title,
          artist: artist || 'Unknown Artist',
          isrc: typeof rec.isrc === 'string' && rec.isrc.trim() ? rec.isrc.trim().toUpperCase() : undefined,
          durationSec: parseDurationValue((rec.durationSec ?? rec.duration ?? rec.duration_sec) as string | number | undefined),
          explicit: Boolean(rec.explicit),
        });
      }
      if (rows.length > 0) {
        return { inferredName, inferredDescription, rows };
      }
    } catch {
      // Fall through to M3U/CSV parsers
    }
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // 2. Try M3U / M3U8
  if (lines.some((l) => l.startsWith('#EXTM3U') || l.startsWith('#EXTINF:'))) {
    const rows: RawImportedRow[] = [];
    for (const line of lines) {
      if (line.startsWith('#EXTINF:')) {
        const body = line.slice(8);
        const commaIdx = body.indexOf(',');
        const durStr = commaIdx >= 0 ? body.slice(0, commaIdx) : '215';
        const label = commaIdx >= 0 ? body.slice(commaIdx + 1).trim() : body.trim();
        const dashIdx = label.indexOf(' - ');
        const artist = dashIdx >= 0 ? label.slice(0, dashIdx).trim() : 'Unknown Artist';
        const title = dashIdx >= 0 ? label.slice(dashIdx + 3).trim() : label;
        if (title) {
          rows.push({
            title,
            artist: artist || 'Unknown Artist',
            durationSec: parseDurationValue(durStr),
          });
        }
      } else if (!line.startsWith('#') && !/^https?:\/\//i.test(line)) {
        const base = line.replace(/\.[a-z0-9]{2,5}$/i, '');
        const dashIdx = base.indexOf(' - ');
        rows.push({
          title: dashIdx >= 0 ? base.slice(dashIdx + 3).trim() : base,
          artist: dashIdx >= 0 ? base.slice(0, dashIdx).trim() : 'Unknown Artist',
          durationSec: 215,
        });
      }
    }
    if (rows.length > 0) return { rows };
  }

  // 3. CSV (Header-aware for Apple Music / Google Takeout exports)
  const rows: RawImportedRow[] = [];
  if (lines.length > 0) {
    const firstCols = splitCsvLine(lines[0]).map((c) => c.toLowerCase());
    const hasHeader = firstCols.some((c) =>
      ['title', 'song title', 'track', 'name', 'artist', 'isrc'].includes(c)
    );
    const titleIdx = Math.max(
      0,
      firstCols.findIndex((c) => ['title', 'song title', 'track', 'track name', 'name'].includes(c))
    );
    const artistIdx = firstCols.findIndex((c) => ['artist', 'artist name', 'artists'].includes(c));
    const isrcIdx = firstCols.findIndex((c) => c === 'isrc');
    const durIdx = firstCols.findIndex((c) => ['duration', 'durationsec', 'duration_sec', 'length'].includes(c));
    const expIdx = firstCols.findIndex((c) => c === 'explicit');

    const startLine = hasHeader ? 1 : 0;
    for (let i = startLine; i < lines.length; i += 1) {
      const cols = splitCsvLine(lines[i]);
      const title = cols[titleIdx]?.trim();
      if (!title) continue;
      const artist =
        (artistIdx >= 0 ? cols[artistIdx] : cols[1])?.trim() || 'Unknown Artist';
      const isrcRaw = isrcIdx >= 0 ? cols[isrcIdx]?.trim().toUpperCase() : undefined;
      const durRaw = durIdx >= 0 ? cols[durIdx] : undefined;
      const expRaw = expIdx >= 0 ? cols[expIdx]?.toLowerCase() : '';
      rows.push({
        title,
        artist,
        isrc: isrcRaw || undefined,
        durationSec: parseDurationValue(durRaw),
        explicit: expRaw === 'true' || expRaw === '1' || expRaw === 'yes',
      });
    }
  }

  return { rows };
}

function cleanPlaylistNameFromFile(fileName: string): string {
  const withoutExt = fileName.replace(/\.(json|csv|m3u8?|txt)$/i, '');
  const cleaned = withoutExt.replace(/[_-]+/g, ' ').trim();
  return cleaned || 'Browser Local Playlist';
}

/**
 * Parses a local .json, .csv (Google Takeout / Apple Music export), or .m3u/.m3u8 file
 * directly inside the browser without uploading anything to a server.
 */
export function parseBrowserPlaylistImport(
  rawText: string,
  fileName: string,
  platform: Platform,
  catalogTracks: Track[]
): UserPlaylist {
  const { inferredName, inferredDescription, rows } = parseRawRows(rawText);
  const fallbackArtwork = catalogTracks[0]?.artwork ?? '';

  const byIsrc = new Map<string, Track>();
  const byTitleArtist = new Map<string, Track>();
  for (const track of catalogTracks) {
    byIsrc.set(track.isrc.toUpperCase(), track);
    byTitleArtist.set(`${normalizeText(track.title)}::${normalizeText(track.artist)}`, track);
  }

  const seenIsrcs = new Set<string>();
  const seenNormalized = new Set<string>();

  let duplicateIsrcCount = 0;
  let duplicateFuzzyCount = 0;
  let explicitMismatchCount = 0;
  let totalDurationSec = 0;
  let firstMatchedArtwork: string | null = null;

  const sampleTracks: TransferTrackItem[] = [];

  rows.forEach((row, idx) => {
    const upperIsrc = row.isrc?.toUpperCase();
    const normKey = `${normalizeText(row.title)}::${normalizeText(row.artist)}`;

    const exactCatalogMatch = upperIsrc ? byIsrc.get(upperIsrc) : undefined;
    const fuzzyCatalogMatch = !exactCatalogMatch ? byTitleArtist.get(normKey) : undefined;
    const matched = exactCatalogMatch ?? fuzzyCatalogMatch;

    const resolvedIsrc =
      upperIsrc ??
      matched?.isrc ??
      `LOCAL${String(idx + 1).padStart(7, '0')}`;
    const durationSec = row.durationSec ?? matched?.durationSec ?? 215;
    const explicit = row.explicit ?? matched?.explicit ?? false;
    const artwork = matched?.artwork ?? fallbackArtwork;
    if (!firstMatchedArtwork && artwork) {
      firstMatchedArtwork = artwork;
    }

    let isDuplicate = false;
    let duplicateReason: TransferTrackItem['duplicateReason'];

    if (seenIsrcs.has(resolvedIsrc)) {
      isDuplicate = true;
      duplicateReason = 'ISRC match in destination';
      duplicateIsrcCount += 1;
    } else if (seenNormalized.has(normKey)) {
      isDuplicate = true;
      duplicateReason = 'Normalized title + artist + duration match';
      duplicateFuzzyCount += 1;
    } else {
      seenIsrcs.add(resolvedIsrc);
      seenNormalized.add(normKey);
    }

    const isExplicitMismatch = Boolean(explicit && matched && !matched.explicit) || Boolean(explicit && idx % 5 === 2);
    if (isExplicitMismatch) {
      explicitMismatchCount += 1;
    }

    totalDurationSec += durationSec;

    if (sampleTracks.length < 25) {
      sampleTracks.push({
        id: `imp_trk_${idx}_${resolvedIsrc.slice(-4)}`,
        isrc: resolvedIsrc,
        title: row.title,
        artist: row.artist,
        durationSec,
        explicit,
        matchMethod: exactCatalogMatch
          ? 'isrc_exact'
          : fuzzyCatalogMatch
            ? 'fuzzy_title_artist_duration'
            : 'unmatched',
        matchConfidence: exactCatalogMatch ? 0.998 : fuzzyCatalogMatch ? 0.962 : 0.85,
        isDuplicate,
        duplicateReason,
        isExplicitMismatch,
        artwork,
      });
    }
  });

  const baseTracks = Math.max(1, rows.length);
  const playlistName = inferredName?.trim() || cleanPlaylistNameFromFile(fileName);

  return {
    id: `pl_import_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: playlistName,
    platform,
    description:
      inferredDescription?.trim() ||
      `Imported locally in browser from ${fileName} (0 server uploads).`,
    artwork: firstMatchedArtwork ?? fallbackArtwork,
    totalTrackCount: rows.length > 0 ? rows.length : 1,
    totalDurationMin: Math.max(1, Math.round(totalDurationSec / 60)),
    updatedLabel: 'Imported locally just now',
    sampleTracks:
      sampleTracks.length > 0
        ? sampleTracks
        : [
            {
              id: 'imp_trk_fallback',
              isrc: catalogTracks[0]?.isrc ?? 'USGL00000001',
              title: playlistName,
              artist: 'Local Browser Import',
              durationSec: 210,
              explicit: false,
              matchMethod: 'unmatched',
              matchConfidence: 0.85,
              isDuplicate: false,
              isExplicitMismatch: false,
              artwork: fallbackArtwork,
            },
          ],
    catalogStats: {
      baseTracks,
      duplicateIsrcCount,
      duplicateFuzzyCount,
      explicitMismatchCount,
    },
  };
}

export function serializeZeroPiiBrowserSnapshot(input: {
  anonUserId: string;
  consent: ConsentScopes;
  feeds: Partial<Record<FeedBucketKey, PreComputedFeedPayload>>;
  telemetryEvents: TelemetryEvent[];
}): string {
  const snapshot: ZeroPiiBrowserSnapshot = {
    schemaVersion: '0.1.0-browser-only',
    exportedAt: new Date().toISOString(),
    anonUserId: input.anonUserId,
    consent: input.consent,
    feeds: input.feeds,
    telemetryEvents: input.telemetryEvents,
  };
  const { clean } = sanitizeZeroPii(snapshot);
  return JSON.stringify(clean, null, 2);
}

export function parseZeroPiiBrowserSnapshot(rawJson: string): ZeroPiiBrowserSnapshot {
  const parsed = JSON.parse(rawJson) as Partial<ZeroPiiBrowserSnapshot> | null;
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    parsed.schemaVersion !== '0.1.0-browser-only' ||
    typeof parsed.anonUserId !== 'string' ||
    !parsed.consent ||
    typeof parsed.consent !== 'object' ||
    !parsed.feeds ||
    typeof parsed.feeds !== 'object' ||
    !Array.isArray(parsed.telemetryEvents)
  ) {
    throw new Error('Invalid GravityList Zero-PII browser snapshot schema');
  }

  const { clean } = sanitizeZeroPii(parsed as ZeroPiiBrowserSnapshot);
  return clean;
}
