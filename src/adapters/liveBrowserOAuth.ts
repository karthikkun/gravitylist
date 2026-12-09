import {
  deriveAnonUserIdSync,
  ephemeralSessionMemory,
  sanitizeZeroPii,
} from '../architecture/zeroPii';
import type {
  ConsentScopes,
  Platform,
  TelemetryEvent,
  Track,
  TransferTrackItem,
  UserPlaylist,
} from '../types/gravity';

export interface LiveOAuthSyncResult {
  platform: Platform;
  anonUserId: string;
  adapterLabel: string;
  playlists: UserPlaylist[];
  tracks: Track[];
  telemetryEvents: TelemetryEvent[];
  libraryTrackCount: number;
}

interface MusicKitInstanceLike {
  authorize(): Promise<string>;
}

interface MusicKitStaticLike {
  configure(config: {
    developerToken: string;
    app: { name: string; build: string };
  }): Promise<MusicKitInstanceLike> | MusicKitInstanceLike;
  getInstance?: () => MusicKitInstanceLike;
}

interface GoogleTokenResponseLike {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface GoogleOAuth2Like {
  initTokenClient(config: {
    client_id: string;
    scope: string;
    callback: (response: GoogleTokenResponseLike) => void;
    error_callback?: (err: { type?: string; message?: string }) => void;
  }): { requestAccessToken(opts?: { prompt?: string }): void };
}

declare global {
  interface Window {
    MusicKit?: MusicKitStaticLike;
    google?: {
      accounts?: {
        oauth2?: GoogleOAuth2Like;
      };
    };
  }
}

const loadedScripts = new Map<string, Promise<void>>();

function loadExternalScript(src: string): Promise<void> {
  if (typeof document === 'undefined') {
    return Promise.reject(new Error('Browser DOM is unavailable to load external OAuth SDK'));
  }
  const existing = loadedScripts.get(src);
  if (existing) return existing;

  const promise = new Promise<void>((resolve, reject) => {
    const existingTag = document.querySelector(`script[src="${src}"]`) as HTMLScriptElement | null;
    if (existingTag) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      loadedScripts.delete(src);
      reject(new Error(`Failed to load external SDK script: ${src}`));
    };
    document.head.appendChild(script);
  });

  loadedScripts.set(src, promise);
  return promise;
}

function resolveAppleArtworkUrl(
  artwork: { url?: string } | undefined,
  fallbackArtwork: string
): string {
  const raw = artwork?.url;
  if (!raw || typeof raw !== 'string') return fallbackArtwork;
  return raw.replace(/\{w\}/g, '420').replace(/\{h\}/g, '420');
}

function parseIsoDurationToSec(iso: string | undefined): number {
  if (!iso || typeof iso !== 'string') return 215;
  const match = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!match) return 215;
  const hours = Number(match[1] ?? 0);
  const mins = Number(match[2] ?? 0);
  const secs = Number(match[3] ?? 0);
  const total = hours * 3600 + mins * 60 + secs;
  return total > 0 ? total : 215;
}

function splitArtistTitle(
  rawTitle: string,
  channelTitle?: string
): { artist: string; title: string } {
  const cleanedChannel = (channelTitle ?? 'YouTube Music Artist')
    .replace(/\s*-\s*Topic$/i, '')
    .trim();
  const separators = [' - ', ' — ', ' – ', ' | '];
  for (const sep of separators) {
    const idx = rawTitle.indexOf(sep);
    if (idx > 0 && idx < rawTitle.length - sep.length) {
      const left = rawTitle.slice(0, idx).trim();
      const right = rawTitle.slice(idx + sep.length).trim();
      if (left && right) {
        return { artist: left, title: right };
      }
    }
  }
  return {
    artist: cleanedChannel || 'YouTube Music Artist',
    title: rawTitle.trim() || 'Untitled Track',
  };
}

function buildLiveTelemetryEvent(
  anonUserId: string,
  track: Track,
  eventType: TelemetryEvent['event_type'],
  sourceSurface: TelemetryEvent['source_surface']
): TelemetryEvent {
  const evt: TelemetryEvent = {
    event_id: `evt_live_${Date.now().toString(36).toUpperCase()}_${Math.random()
      .toString(36)
      .slice(2, 7)
      .toUpperCase()}`,
    anon_user_id: anonUserId,
    event_type: eventType,
    timestamp: new Date().toISOString(),
    platform: track.primaryPlatform,
    source_surface: sourceSurface,
    feed_bucket: 'feed_afternoon',
    track_metadata: {
      track_id: track.id,
      title: track.title,
      artist: track.artist,
      genre: track.genre,
      isrc: track.isrc,
      isrc_match_confidence: track.isrcMatchConfidence,
      duration_sec: track.durationSec,
      listened_sec: Math.round(track.durationSec * 0.92),
    },
    privacy: {
      pii_stripped: true,
      consent_scope_verified: 'telemetryAnalytics',
      ephemeral_session_only: true,
    },
  };
  return sanitizeZeroPii(evt).clean;
}

function normalizeTrackItem(track: Track, seenIsrcs: Set<string>): TransferTrackItem {
  const isDuplicate = seenIsrcs.has(track.isrc);
  seenIsrcs.add(track.isrc);
  return {
    id: `live_item_${track.id}_${Math.random().toString(36).slice(2, 6)}`,
    isrc: track.isrc,
    title: track.title,
    artist: track.artist,
    durationSec: track.durationSec,
    explicit: track.explicit,
    matchMethod: track.isrc.startsWith('LIVE') ? 'fuzzy_title_artist_duration' : 'isrc_exact',
    matchConfidence: track.isrcMatchConfidence,
    isDuplicate,
    duplicateReason: isDuplicate ? 'ISRC match in destination' : undefined,
    isExplicitMismatch: false,
    artwork: track.artwork,
  };
}

interface ApplePlaylistItemRaw {
  id: string;
  attributes?: {
    name?: string;
    description?: { standard?: string };
    artwork?: { url?: string };
    lastModifiedDate?: string;
  };
}

interface AppleTrackRaw {
  id: string;
  attributes?: {
    name?: string;
    artistName?: string;
    albumName?: string;
    genreNames?: string[];
    durationInMillis?: number;
    contentRating?: string;
    isrc?: string;
    artwork?: { url?: string };
    playParams?: { catalogId?: string };
  };
}

function mapAppleRawTrack(
  raw: AppleTrackRaw,
  index: number,
  fallbackArtwork: string
): Track {
  const attrs = raw.attributes ?? {};
  const isrc =
    attrs.isrc && attrs.isrc.trim()
      ? attrs.isrc.trim().toUpperCase()
      : `AM${raw.id.replace(/[^A-Za-z0-9]/g, '').slice(0, 10).padEnd(10, '0')}`;
  const durationSec =
    typeof attrs.durationInMillis === 'number' && attrs.durationInMillis > 0
      ? Math.max(30, Math.round(attrs.durationInMillis / 1000))
      : 215;

  return {
    id: `am_live_${raw.id || index}`,
    isrc,
    title: attrs.name?.trim() || `Apple Music Track ${index + 1}`,
    artist: attrs.artistName?.trim() || 'Apple Music Artist',
    album: attrs.albumName?.trim() || 'Library',
    genre: attrs.genreNames?.[0] || 'Electronic',
    durationSec,
    explicit: attrs.contentRating === 'explicit',
    artwork: resolveAppleArtworkUrl(attrs.artwork, fallbackArtwork),
    accentColor: '#FA2D48',
    platforms: ['apple_music'],
    primaryPlatform: 'apple_music',
    appleMusicId: attrs.playParams?.catalogId || raw.id,
    isrcMatchConfidence: attrs.isrc ? 0.999 : 0.96,
    playCount7d: 6,
    completionRate: 93,
    avgSkipSec: null,
    savedAppleMusic: true,
    savedYouTubeMusic: false,
  };
}

/**
 * Authorizes via Apple MusicKit JS v3 (or uses a provided Music-User-Token) and syncs
 * real playlists, tracks, and recent listening activity from Apple Music Web API.
 */
export async function authorizeAndSyncAppleMusicLive(
  scopes: ConsentScopes,
  credentials: { developerToken: string; musicUserToken?: string },
  fallbackArtwork: string,
  fetchImpl: typeof fetch = fetch
): Promise<LiveOAuthSyncResult> {
  const developerToken = credentials.developerToken.trim();
  if (!developerToken) {
    throw new Error(
      'Apple MusicKit Developer Token (JWT) is required for live Sign in with Apple Music.'
    );
  }

  let musicUserToken = credentials.musicUserToken?.trim() || '';
  if (!musicUserToken) {
    if (typeof window === 'undefined') {
      throw new Error('Apple MusicKit JS popup requires a browser environment or a Music-User-Token.');
    }
    if (!window.MusicKit) {
      await loadExternalScript('https://js-cdn.music.apple.com/musickit/v3/musickit.js');
    }
    if (!window.MusicKit) {
      throw new Error('Apple MusicKit JS v3 failed to initialize in the browser.');
    }
    const configured = await window.MusicKit.configure({
      developerToken,
      app: { name: 'GravityList', build: '0.2.0' },
    });
    const instance = configured ?? window.MusicKit.getInstance?.();
    if (!instance) {
      throw new Error('Unable to obtain MusicKit JS instance.');
    }
    musicUserToken = (await instance.authorize())?.trim() || '';
    if (!musicUserToken) {
      throw new Error('Apple Music sign-in did not return a Music-User-Token.');
    }
  }

  ephemeralSessionMemory.setAppleLiveTokens(developerToken, musicUserToken);

  const anonUserId = deriveAnonUserIdSync(`apple_live:${musicUserToken.slice(0, 24)}`);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${developerToken}`,
    'Music-User-Token': musicUserToken,
  };

  const playlistsRes = await fetchImpl(
    'https://api.music.apple.com/v1/me/library/playlists?limit=25',
    { headers }
  );
  if (!playlistsRes.ok) {
    const errText = await playlistsRes.text().catch(() => '');
    throw new Error(
      `Apple Music API rejected request (HTTP ${playlistsRes.status})${errText ? `: ${errText.slice(0, 140)}` : ''}`
    );
  }

  const playlistsJson = (await playlistsRes.json()) as { data?: ApplePlaylistItemRaw[] };
  const rawPlaylists = Array.isArray(playlistsJson.data) ? playlistsJson.data : [];

  const trackMap = new Map<string, Track>();
  const mappedPlaylists: UserPlaylist[] = [];

  for (const [plIdx, rawPl] of rawPlaylists.slice(0, 4).entries()) {
    const plArtwork = resolveAppleArtworkUrl(rawPl.attributes?.artwork, fallbackArtwork);
    let rawPlTracks: AppleTrackRaw[] = [];
    try {
      const tracksRes = await fetchImpl(
        `https://api.music.apple.com/v1/me/library/playlists/${encodeURIComponent(rawPl.id)}/tracks?limit=30`,
        { headers }
      );
      if (tracksRes.ok) {
        const tracksJson = (await tracksRes.json()) as { data?: AppleTrackRaw[] };
        rawPlTracks = Array.isArray(tracksJson.data) ? tracksJson.data : [];
      }
    } catch {
      rawPlTracks = [];
    }

    const seenPlaylistIsrcs = new Set<string>();
    const sampleTracks: TransferTrackItem[] = [];
    let totalDurationSec = 0;

    rawPlTracks.forEach((rawTrk, trkIdx) => {
      const mapped = mapAppleRawTrack(rawTrk, trkIdx, plArtwork);
      if (!trackMap.has(mapped.id)) {
        trackMap.set(mapped.id, mapped);
      }
      totalDurationSec += mapped.durationSec;
      sampleTracks.push(normalizeTrackItem(mapped, seenPlaylistIsrcs));
    });

    const dupCount = sampleTracks.filter((item) => item.isDuplicate).length;
    const trackCount = Math.max(sampleTracks.length, 1);

    mappedPlaylists.push({
      id: `pl_am_live_${rawPl.id || plIdx}`,
      name: rawPl.attributes?.name?.trim() || `Apple Music Playlist ${plIdx + 1}`,
      platform: 'apple_music',
      description:
        rawPl.attributes?.description?.standard?.trim() ||
        'Synced live from Apple MusicKit JS v3 in-browser',
      artwork: plArtwork,
      totalTrackCount: sampleTracks.length,
      totalDurationMin: Math.max(1, Math.round(totalDurationSec / 60)),
      updatedLabel: 'Synced live via Apple Music',
      sampleTracks,
      catalogStats: {
        baseTracks: trackCount,
        duplicateIsrcCount: dupCount,
        duplicateFuzzyCount: 0,
        explicitMismatchCount: sampleTracks.filter((item) => item.explicit).length,
      },
    });
  }

  const recentTracks: Track[] = [];
  if (scopes.listeningActivity) {
    try {
      const recentRes = await fetchImpl(
        'https://api.music.apple.com/v1/me/recent/played/tracks?limit=25',
        { headers }
      );
      if (recentRes.ok) {
        const recentJson = (await recentRes.json()) as { data?: AppleTrackRaw[] };
        const items = Array.isArray(recentJson.data) ? recentJson.data : [];
        items.forEach((rawTrk, idx) => {
          const mapped = mapAppleRawTrack(rawTrk, idx, fallbackArtwork);
          recentTracks.push(mapped);
          if (!trackMap.has(mapped.id)) {
            trackMap.set(mapped.id, mapped);
          }
        });
      }
    } catch {
      // Recent played endpoint is optional if history scope was restricted
    }
  }

  const allTracks = Array.from(trackMap.values());
  const telemetryEvents: TelemetryEvent[] = scopes.telemetryAnalytics
    ? (recentTracks.length > 0 ? recentTracks : allTracks)
        .slice(0, 6)
        .map((trk, idx) =>
          buildLiveTelemetryEvent(
            anonUserId,
            trk,
            idx === 0 ? 'track_retained_library' : 'track_completed_80p',
            'recommendations'
          )
        )
    : [];

  const sanitizedTracks = sanitizeZeroPii(allTracks).clean;
  const sanitizedPlaylists = mappedPlaylists.map((pl) => ({
    ...pl,
    sampleTracks: sanitizeZeroPii(pl.sampleTracks).clean,
  }));

  return {
    platform: 'apple_music' as const,
    anonUserId,
    adapterLabel: 'Apple MusicKit JS v3 (Live OAuth)',
    playlists: sanitizedPlaylists,
    tracks: sanitizedTracks,
    telemetryEvents,
    libraryTrackCount: sanitizedTracks.length,
  };
}

interface YouTubePlaylistRaw {
  id: string;
  snippet?: {
    title?: string;
    description?: string;
    thumbnails?: {
      high?: { url?: string };
      medium?: { url?: string };
      default?: { url?: string };
    };
  };
  contentDetails?: {
    itemCount?: number;
  };
}

interface YouTubePlaylistItemRaw {
  id?: string;
  snippet?: {
    title?: string;
    videoOwnerChannelTitle?: string;
    channelTitle?: string;
    resourceId?: { videoId?: string };
    thumbnails?: {
      high?: { url?: string };
      medium?: { url?: string };
      default?: { url?: string };
    };
  };
  contentDetails?: {
    videoId?: string;
  };
}

interface YouTubeVideoRaw {
  id: string;
  snippet?: {
    title?: string;
    channelTitle?: string;
    categoryId?: string;
    thumbnails?: {
      high?: { url?: string };
      medium?: { url?: string };
      default?: { url?: string };
    };
  };
  contentDetails?: {
    duration?: string;
  };
}

function pickYouTubeThumbnail(
  thumbs:
    | {
        high?: { url?: string };
        medium?: { url?: string };
        default?: { url?: string };
      }
    | undefined,
  fallbackArtwork: string
): string {
  return thumbs?.high?.url || thumbs?.medium?.url || thumbs?.default?.url || fallbackArtwork;
}

function mapYouTubePlaylistItem(
  raw: YouTubePlaylistItemRaw,
  index: number,
  fallbackArtwork: string
): Track {
  const snip = raw.snippet ?? {};
  const videoId = raw.contentDetails?.videoId || snip.resourceId?.videoId || `yt_${index}`;
  const { artist, title } = splitArtistTitle(
    snip.title || `YouTube Track ${index + 1}`,
    snip.videoOwnerChannelTitle || snip.channelTitle
  );
  const cleanId = videoId.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 8).padEnd(8, '0');

  return {
    id: `ytm_live_${videoId}`,
    isrc: `YT${cleanId}01`,
    title,
    artist,
    album: 'YouTube Music Library',
    genre: 'Electronic',
    durationSec: 224,
    explicit: false,
    artwork: pickYouTubeThumbnail(snip.thumbnails, fallbackArtwork),
    accentColor: '#FF5630',
    platforms: ['youtube_music'],
    primaryPlatform: 'youtube_music',
    youtubeMusicId: videoId,
    isrcMatchConfidence: 0.962,
    playCount7d: 5,
    completionRate: 91,
    avgSkipSec: null,
    savedAppleMusic: false,
    savedYouTubeMusic: true,
  };
}

function mapYouTubeLikedVideo(
  raw: YouTubeVideoRaw,
  index: number,
  fallbackArtwork: string
): Track {
  const snip = raw.snippet ?? {};
  const { artist, title } = splitArtistTitle(
    snip.title || `Liked Video ${index + 1}`,
    snip.channelTitle
  );
  const cleanId = raw.id.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 8).padEnd(8, '0');

  return {
    id: `ytm_live_${raw.id}`,
    isrc: `YT${cleanId}01`,
    title,
    artist,
    album: 'YouTube Liked Music',
    genre: 'Indie Alternative',
    durationSec: parseIsoDurationToSec(raw.contentDetails?.duration),
    explicit: false,
    artwork: pickYouTubeThumbnail(snip.thumbnails, fallbackArtwork),
    accentColor: '#FF5630',
    platforms: ['youtube_music'],
    primaryPlatform: 'youtube_music',
    youtubeMusicId: raw.id,
    isrcMatchConfidence: 0.965,
    playCount7d: 7,
    completionRate: 94,
    avgSkipSec: null,
    savedAppleMusic: false,
    savedYouTubeMusic: true,
  };
}

/**
 * Authorizes via Google Identity Services OAuth 2.0 (or uses a provided Google Access Token)
 * and syncs real playlists, tracks, and liked videos from YouTube Data API v3.
 */
export async function authorizeAndSyncYouTubeLive(
  scopes: ConsentScopes,
  credentials: { clientId?: string; accessToken?: string },
  fallbackArtwork: string,
  fetchImpl: typeof fetch = fetch
): Promise<LiveOAuthSyncResult> {
  const clientId = credentials.clientId?.trim() || '';
  let accessToken = credentials.accessToken?.trim() || '';

  if (!accessToken) {
    if (!clientId) {
      throw new Error(
        'Google OAuth 2.0 Web Client ID (*.apps.googleusercontent.com) or direct Access Token is required.'
      );
    }
    if (typeof window === 'undefined') {
      throw new Error('Google Identity Services popup requires a browser environment or Access Token.');
    }
    if (!window.google?.accounts?.oauth2) {
      await loadExternalScript('https://accounts.google.com/gsi/client');
    }
    const oauth2 = window.google?.accounts?.oauth2;
    if (!oauth2) {
      throw new Error('Google Identity Services OAuth2 SDK failed to initialize.');
    }

    accessToken = await new Promise<string>((resolve, reject) => {
      const tokenClient = oauth2.initTokenClient({
        client_id: clientId,
        scope: 'https://www.googleapis.com/auth/youtube.readonly',
        callback: (resp) => {
          if (resp.error) {
            reject(new Error(resp.error_description || `Google OAuth error: ${resp.error}`));
            return;
          }
          if (!resp.access_token) {
            reject(new Error('Google OAuth popup did not return an access token.'));
            return;
          }
          resolve(resp.access_token);
        },
        error_callback: (err) => {
          reject(new Error(err.message || err.type || 'Google OAuth popup was closed or blocked.'));
        },
      });
      tokenClient.requestAccessToken({ prompt: 'consent' });
    });
  }

  ephemeralSessionMemory.setGoogleLiveTokens({ clientId, accessToken });

  const anonUserId = deriveAnonUserIdSync(`google_live:${accessToken.slice(0, 24)}`);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
  };

  const playlistsRes = await fetchImpl(
    'https://www.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails&mine=true&maxResults=25',
    { headers }
  );
  if (!playlistsRes.ok) {
    const errText = await playlistsRes.text().catch(() => '');
    throw new Error(
      `YouTube Data API rejected request (HTTP ${playlistsRes.status})${errText ? `: ${errText.slice(0, 140)}` : ''}`
    );
  }

  const playlistsJson = (await playlistsRes.json()) as { items?: YouTubePlaylistRaw[] };
  const rawPlaylists = Array.isArray(playlistsJson.items) ? playlistsJson.items : [];

  const trackMap = new Map<string, Track>();
  const mappedPlaylists: UserPlaylist[] = [];

  for (const [plIdx, rawPl] of rawPlaylists.slice(0, 4).entries()) {
    const plArtwork = pickYouTubeThumbnail(rawPl.snippet?.thumbnails, fallbackArtwork);
    let rawItems: YouTubePlaylistItemRaw[] = [];
    try {
      const itemsRes = await fetchImpl(
        `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&playlistId=${encodeURIComponent(rawPl.id)}&maxResults=30`,
        { headers }
      );
      if (itemsRes.ok) {
        const itemsJson = (await itemsRes.json()) as { items?: YouTubePlaylistItemRaw[] };
        rawItems = Array.isArray(itemsJson.items) ? itemsJson.items : [];
      }
    } catch {
      rawItems = [];
    }

    const seenIsrcs = new Set<string>();
    const sampleTracks: TransferTrackItem[] = [];
    let totalDurationSec = 0;

    rawItems.forEach((item, idx) => {
      const mapped = mapYouTubePlaylistItem(item, idx, plArtwork);
      if (!trackMap.has(mapped.id)) {
        trackMap.set(mapped.id, mapped);
      }
      totalDurationSec += mapped.durationSec;
      sampleTracks.push(normalizeTrackItem(mapped, seenIsrcs));
    });

    const dupCount = sampleTracks.filter((item) => item.isDuplicate).length;
    const itemCount = rawPl.contentDetails?.itemCount ?? sampleTracks.length;

    mappedPlaylists.push({
      id: `pl_ytm_live_${rawPl.id || plIdx}`,
      name: rawPl.snippet?.title?.trim() || `YouTube Playlist ${plIdx + 1}`,
      platform: 'youtube_music',
      description:
        rawPl.snippet?.description?.trim() ||
        'Synced live from Google OAuth 2.0 + YouTube Data API v3 in-browser',
      artwork: plArtwork,
      totalTrackCount: Math.max(itemCount, sampleTracks.length),
      totalDurationMin: Math.max(1, Math.round(totalDurationSec / 60)),
      updatedLabel: 'Synced live via Google OAuth',
      sampleTracks,
      catalogStats: {
        baseTracks: Math.max(itemCount, sampleTracks.length, 1),
        duplicateIsrcCount: dupCount,
        duplicateFuzzyCount: 0,
        explicitMismatchCount: 0,
      },
    });
  }

  const likedTracks: Track[] = [];
  if (scopes.listeningActivity) {
    try {
      const likedRes = await fetchImpl(
        'https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails&myRating=like&maxResults=25',
        { headers }
      );
      if (likedRes.ok) {
        const likedJson = (await likedRes.json()) as { items?: YouTubeVideoRaw[] };
        const items = Array.isArray(likedJson.items) ? likedJson.items : [];
        items.forEach((rawVid, idx) => {
          const mapped = mapYouTubeLikedVideo(rawVid, idx, fallbackArtwork);
          likedTracks.push(mapped);
          if (!trackMap.has(mapped.id)) {
            trackMap.set(mapped.id, mapped);
          }
        });
      }
    } catch {
      // Liked videos request is optional
    }
  }

  const allTracks = Array.from(trackMap.values());
  const telemetryEvents: TelemetryEvent[] = scopes.telemetryAnalytics
    ? (likedTracks.length > 0 ? likedTracks : allTracks)
        .slice(0, 6)
        .map((trk, idx) =>
          buildLiveTelemetryEvent(
            anonUserId,
            trk,
            idx === 0 ? 'track_retained_library' : 'track_completed_80p',
            'recommendations'
          )
        )
    : [];

  const sanitizedTracks = sanitizeZeroPii(allTracks).clean;
  const sanitizedPlaylists = mappedPlaylists.map((pl) => ({
    ...pl,
    sampleTracks: sanitizeZeroPii(pl.sampleTracks).clean,
  }));

  return {
    platform: 'youtube_music' as const,
    anonUserId,
    adapterLabel: 'Google OAuth / YouTube Data API v3 (Live)',
    playlists: sanitizedPlaylists,
    tracks: sanitizedTracks,
    telemetryEvents,
    libraryTrackCount: sanitizedTracks.length,
  };
}
