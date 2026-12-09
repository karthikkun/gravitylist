import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Info, Shield, Sparkles, Zap } from 'lucide-react';
import type { LiveOAuthSyncResult } from './adapters/liveBrowserOAuth';
import { adapterRegistry, postHogZeroPiiAdapter } from './adapters/mockAdapters';
import {
  detectBrowserWorkerCapability,
  getIndexedDbStatus,
  parseBrowserPlaylistImport,
  SAMPLE_BROWSER_IMPORT_JSON,
  serializeZeroPiiBrowserSnapshot,
  type BrowserWorkerMode,
} from './architecture/browserOnlyEngine';
import { feedCacheEngine } from './architecture/feedCache';
import { formatRouteHash, parseRouteFromHash, type AppMode } from './architecture/routing';
import { ephemeralSessionMemory } from './architecture/zeroPii';
import { ConsentModal } from './components/ConsentModal';
import { MiniPlayer } from './components/MiniPlayer';
import { Sidebar } from './components/Sidebar';
import {
  DEFAULT_ANON_USER_ID,
  INITIAL_PLAYLISTS,
  INITIAL_TRACKS,
} from './data/mockCatalog';
import type {
  ConsentScopes,
  FeedBucketKey,
  NavTab,
  Platform,
  PlatformConnectionState,
  PreComputedFeedPayload,
  TelemetryEvent,
  Track,
  TransferOptions,
  UserPlaylist,
} from './types/gravity';
import { ConnectionsView } from './views/ConnectionsView';
import { DashboardView } from './views/DashboardView';
import { LandingView } from './views/LandingView';
import { PlaylistTransferView } from './views/PlaylistTransferView';
import { StatsForNerdsView } from './views/StatsForNerdsView';
import { UnifiedChartsView } from './views/UnifiedChartsView';

const VIEW_TITLES: Record<NavTab, string> = {
  dashboard: 'Dashboard',
  charts: 'Unified Charts',
  transfer: 'Transfer Playlists',
  stats: 'Stats for Nerds',
  connections: 'Connections & Privacy',
};

function readInitialRoute() {
  if (typeof window === 'undefined') {
    return { mode: 'landing' as AppMode, tab: 'dashboard' as NavTab };
  }
  return parseRouteFromHash(window.location.hash);
}

function buildScopeSummary(scopes: ConsentScopes): string[] {
  const list = ['Library & Playlists'];
  if (scopes.listeningActivity) list.push('Listening Activity');
  if (scopes.telemetryAnalytics) list.push('Telemetry Analytics');
  return list;
}

function createEventId(): string {
  const rand = Math.random().toString(36).slice(2, 10).toUpperCase();
  return `evt_${Date.now().toString(36).toUpperCase()}_${rand}`;
}

interface ToastState {
  id: number;
  message: string;
  tone: 'default' | 'emerald' | 'indigo' | 'amber';
}

export function App() {
  const anonUserId = DEFAULT_ANON_USER_ID;
  const ephemeralProfile = useMemo(() => ephemeralSessionMemory.getDisplayProfile(), []);

  const initialRoute = useMemo(() => readInitialRoute(), []);
  const [appMode, setAppMode] = useState<AppMode>(initialRoute.mode);
  const [activeTab, setActiveTab] = useState<NavTab>(initialRoute.tab);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [activeBucket, setActiveBucket] = useState<FeedBucketKey>('feed_afternoon');

  const [consent, setConsent] = useState<ConsentScopes>({
    libraryAccess: true,
    listeningActivity: true,
    telemetryAnalytics: true,
  });
  const [habitLearningPaused, setHabitLearningPaused] = useState<boolean>(false);

  const [connections, setConnections] = useState<Record<Platform, PlatformConnectionState>>(() => {
    const initialScopes = buildScopeSummary({
      libraryAccess: true,
      listeningActivity: true,
      telemetryAnalytics: true,
    });
    return {
      apple_music: {
        platform: 'apple_music',
        connected: true,
        connectedAt: '2026-12-04T05:12:00.000Z',
        adapterLabel: adapterRegistry.apple_music.adapterName,
        scopeSummary: initialScopes,
        tokenHealth: 'active',
        libraryTrackCount: 1428,
        playlistCount: 14,
      },
      youtube_music: {
        platform: 'youtube_music',
        connected: true,
        connectedAt: '2026-12-04T05:14:00.000Z',
        adapterLabel: adapterRegistry.youtube_music.adapterName,
        scopeSummary: initialScopes,
        tokenHealth: 'active',
        libraryTrackCount: 1192,
        playlistCount: 11,
      },
    };
  });

  const [tracks, setTracks] = useState<Track[]>(() => structuredClone(INITIAL_TRACKS));
  const [playlists, setPlaylists] = useState<UserPlaylist[]>(() =>
    structuredClone(INITIAL_PLAYLISTS)
  );
  const [queueIds, setQueueIds] = useState<string[]>(() => INITIAL_TRACKS.map((t) => t.id));
  const [currentTrackId, setCurrentTrackId] = useState<string>('trk_01');
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [progressSec, setProgressSec] = useState<number>(42);

  const [telemetryEvents, setTelemetryEvents] = useState<TelemetryEvent[]>(() => [
    ...postHogZeroPiiAdapter.getRecentEvents(),
  ]);
  const [liveRetainedDelta, setLiveRetainedDelta] = useState<number>(0);
  const [liveSkipCount, setLiveSkipCount] = useState<number>(0);

  const [cacheVersion, setCacheVersion] = useState<number>(0);
  const [localStorageKeyCount, setLocalStorageKeyCount] = useState<number>(
    () => feedCacheEngine.listPersistedKeys().length
  );
  const [refreshingBucket, setRefreshingBucket] = useState<FeedBucketKey | null>(null);
  const [lastWorkerMode, setLastWorkerMode] = useState<BrowserWorkerMode>(() =>
    detectBrowserWorkerCapability()
  );
  const [indexedDbSynced, setIndexedDbSynced] = useState<boolean>(false);
  const [importedPlaylistCount, setImportedPlaylistCount] = useState<number>(0);
  const [ramKeyTick, setRamKeyTick] = useState<number>(0);
  const [consentModalPlatform, setConsentModalPlatform] = useState<Platform | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    void getIndexedDbStatus().then((status) => {
      if (active) {
        setIndexedDbSynced(status.available && status.recordCount > 0);
      }
    });
    return () => {
      active = false;
    };
  }, [cacheVersion]);

  const showToast = useCallback(
    (message: string, tone: ToastState['tone'] = 'default') => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      setToast({ id: Date.now(), message, tone });
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
      }, 3400);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Sync URL hash routing (#landing, #app, #app/<tab>, #<tab>) for Back/Forward & GitHub Pages reloads
  useEffect(() => {
    const onHashChange = () => {
      const next = parseRouteFromHash(window.location.hash);
      setAppMode(next.mode);
      setActiveTab(next.tab);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigateRoute = useCallback((mode: AppMode, tab: NavTab = 'dashboard') => {
    setAppMode(mode);
    setActiveTab(tab);
    const targetHash = formatRouteHash(mode, tab);
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);

  const handleSelectTab = useCallback(
    (tab: NavTab) => {
      navigateRoute('app', tab);
    },
    [navigateRoute]
  );

  const handleLaunchApp = useCallback(
    (targetTab: NavTab = 'dashboard') => {
      navigateRoute('app', targetTab);
    },
    [navigateRoute]
  );

  const handleOpenLanding = useCallback(() => {
    navigateRoute('landing', 'dashboard');
  }, [navigateRoute]);

  const syncStorageCount = useCallback(() => {
    setLocalStorageKeyCount(feedCacheEngine.listPersistedKeys().length);
  }, []);

  const tracksById = useMemo(() => {
    const map: Record<string, Track> = {};
    for (const track of tracks) {
      map[track.id] = track;
    }
    return map;
  }, [tracks]);

  const currentTrack = tracksById[currentTrackId] ?? tracks[0];

  const feedResponse = useMemo(() => {
    void cacheVersion;
    return feedCacheEngine.readUserFeedBucket(anonUserId, activeBucket);
  }, [anonUserId, activeBucket, cacheVersion]);

  const chartCacheResponse = useMemo(() => {
    void cacheVersion;
    return feedCacheEngine.readSharedGlobalChartCache();
  }, [cacheVersion]);

  const bucketSnapshots = useMemo(() => {
    void cacheVersion;
    return feedCacheEngine.getAllBucketSnapshots(anonUserId);
  }, [anonUserId, cacheVersion]);

  const connectedCount =
    (connections.apple_music.connected ? 1 : 0) + (connections.youtube_music.connected ? 1 : 0);

  const captureTelemetryEvent = useCallback(
    (
      eventType: TelemetryEvent['event_type'],
      track: Track,
      options: {
        platform?: Platform | 'both';
        sourceSurface: TelemetryEvent['source_surface'];
        feedBucket?: FeedBucketKey | 'global_chart_cache';
        listenedSec?: number;
        consentScope?: 'telemetryAnalytics' | 'libraryAccess';
      }
    ) => {
      const evt: TelemetryEvent = {
        event_id: createEventId(),
        anon_user_id: anonUserId,
        event_type: eventType,
        timestamp: new Date().toISOString(),
        platform: options.platform ?? track.primaryPlatform,
        source_surface: options.sourceSurface,
        feed_bucket: options.feedBucket ?? activeBucket,
        track_metadata: {
          track_id: track.id,
          title: track.title,
          artist: track.artist,
          genre: track.genre,
          isrc: track.isrc,
          isrc_match_confidence: track.isrcMatchConfidence,
          duration_sec: track.durationSec,
          listened_sec: options.listenedSec,
        },
        privacy: {
          pii_stripped: true,
          consent_scope_verified: options.consentScope ?? 'telemetryAnalytics',
          ephemeral_session_only: true,
        },
      };
      const result = postHogZeroPiiAdapter.capture(evt, consent.telemetryAnalytics);
      if (result.accepted) {
        setTelemetryEvents([...postHogZeroPiiAdapter.getRecentEvents()]);
        syncStorageCount();
      }
      return result.accepted;
    },
    [anonUserId, activeBucket, consent.telemetryAnalytics, syncStorageCount]
  );

  // 1-second playback ticker (pure state updater)
  useEffect(() => {
    if (!isPlaying) return;
    const intervalId = window.setInterval(() => {
      setProgressSec((prev) => prev + 1);
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [isPlaying]);

  // Track completion side effects kept outside state updater for React 19 StrictMode purity
  const completedTrackRef = useRef<string | null>(null);
  useEffect(() => {
    if (progressSec < currentTrack.durationSec) {
      completedTrackRef.current = null;
      return;
    }
    if (!isPlaying) return;
    const completionKey = `${currentTrack.id}:${currentTrack.durationSec}`;
    if (completedTrackRef.current === completionKey) return;
    completedTrackRef.current = completionKey;

    captureTelemetryEvent('track_completed_80p', currentTrack, {
      sourceSurface: 'mini_player',
      listenedSec: currentTrack.durationSec,
    });
    const idx = queueIds.indexOf(currentTrack.id);
    const nextTrackId = queueIds[(idx + 1) % queueIds.length] ?? tracks[0].id;
    setCurrentTrackId(nextTrackId);
    setProgressSec(0);
  }, [progressSec, isPlaying, currentTrack, queueIds, tracks, captureTelemetryEvent]);

  const handlePlayTrack = useCallback(
    (track: Track, nextQueueIds?: string[]) => {
      if (track.id === currentTrackId) {
        setIsPlaying((prev) => !prev);
        return;
      }
      setCurrentTrackId(track.id);
      setProgressSec(0);
      setIsPlaying(true);
      if (nextQueueIds && nextQueueIds.length > 0) {
        setQueueIds(nextQueueIds);
      }
    },
    [currentTrackId]
  );

  const handleTogglePlay = useCallback(() => {
    setIsPlaying((prev) => !prev);
  }, []);

  const handleNext = useCallback(() => {
    if (progressSec > 0 && progressSec < currentTrack.durationSec * 0.8) {
      const accepted = captureTelemetryEvent('track_skipped', currentTrack, {
        sourceSurface: 'mini_player',
        listenedSec: progressSec,
      });
      if (accepted) {
        setLiveSkipCount((c) => c + 1);
        showToast(
          `Logged Zero-PII skip velocity (${progressSec}s) for "${currentTrack.title}"`,
          'indigo'
        );
      }
    }
    const idx = queueIds.indexOf(currentTrack.id);
    const nextTrackId = queueIds[(idx + 1) % queueIds.length] ?? tracks[0].id;
    setCurrentTrackId(nextTrackId);
    setProgressSec(0);
  }, [progressSec, currentTrack, captureTelemetryEvent, showToast, queueIds, tracks]);

  const handlePrev = useCallback(() => {
    if (progressSec > 5) {
      setProgressSec(0);
      return;
    }
    const idx = queueIds.indexOf(currentTrack.id);
    const prevIdx = idx <= 0 ? queueIds.length - 1 : idx - 1;
    setCurrentTrackId(queueIds[prevIdx] ?? tracks[0].id);
    setProgressSec(0);
  }, [progressSec, queueIds, currentTrack, tracks]);

  const handleSaveToBoth = useCallback(
    (track: Track) => {
      if (track.savedAppleMusic && track.savedYouTubeMusic) {
        showToast(`"${track.title}" is already saved to both libraries`, 'default');
        return;
      }

      setTracks((prev) =>
        prev.map((item) =>
          item.id === track.id
            ? { ...item, savedAppleMusic: true, savedYouTubeMusic: true }
            : item
        )
      );
      void adapterRegistry.apple_music.saveTrackToLibrary(track.isrc, track.appleMusicId);
      void adapterRegistry.youtube_music.saveTrackToLibrary(track.isrc, track.youtubeMusicId);

      const accepted = captureTelemetryEvent('track_retained_library', track, {
        platform: 'both',
        sourceSurface: 'mini_player',
        listenedSec: progressSec,
      });
      if (accepted) {
        setLiveRetainedDelta((d) => d + 1);
      }
      showToast(`Saved "${track.title}" to both Apple Music & YouTube Music`, 'emerald');
    },
    [captureTelemetryEvent, progressSec, showToast]
  );

  const handleSaveMixToBoth = useCallback(
    (trackIds: string[], mixTitle: string) => {
      const idSet = new Set(trackIds);
      setTracks((prev) =>
        prev.map((item) =>
          idSet.has(item.id)
            ? { ...item, savedAppleMusic: true, savedYouTubeMusic: true }
            : item
        )
      );
      const leadTrack = tracksById[trackIds[0]];
      if (leadTrack) {
        const accepted = captureTelemetryEvent('track_retained_library', leadTrack, {
          platform: 'both',
          sourceSurface: 'recommendations',
          feedBucket: activeBucket,
          listenedSec: leadTrack.durationSec,
        });
        if (accepted) {
          setLiveRetainedDelta((d) => d + 1);
        }
      }
      showToast(
        `Saved "${mixTitle}" (${trackIds.length} tracks) to Apple Music & YouTube Music`,
        'emerald'
      );
    },
    [tracksById, captureTelemetryEvent, activeBucket, showToast]
  );

  const handleAddTrackToPlaylist = useCallback(
    (track: Track, playlistId: string) => {
      const targetName = playlists.find((pl) => pl.id === playlistId)?.name ?? 'playlist';
      setPlaylists((prev) =>
        prev.map((pl) => {
          if (pl.id !== playlistId) return pl;
          return {
            ...pl,
            totalTrackCount: pl.totalTrackCount + 1,
            catalogStats: {
              ...pl.catalogStats,
              baseTracks: pl.catalogStats.baseTracks + 1,
            },
            updatedLabel: 'Updated just now',
          };
        })
      );
      captureTelemetryEvent('track_retained_library', track, {
        sourceSurface: 'custom_charts',
        feedBucket: 'global_chart_cache',
      });
      showToast(`Added "${track.title}" to ${targetName}`, 'emerald');
    },
    [playlists, captureTelemetryEvent, showToast]
  );

  const handleCommitTransfer = useCallback(
    (params: {
      sourcePlaylist: UserPlaylist;
      destinationMode: 'apple_music' | 'youtube_music' | 'merged_new';
      newPlaylistName: string;
      readyCount: number;
      duplicatesSkipped: number;
      explicitSkipped: number;
      options: TransferOptions;
    }) => {
      const isrcs = params.sourcePlaylist.sampleTracks.map((t) => t.isrc);
      if (params.destinationMode === 'apple_music' || params.destinationMode === 'merged_new') {
        void adapterRegistry.apple_music.createOrAppendPlaylist(
          params.newPlaylistName,
          isrcs,
          params.options
        );
      }
      if (params.destinationMode === 'youtube_music' || params.destinationMode === 'merged_new') {
        void adapterRegistry.youtube_music.createOrAppendPlaylist(
          params.newPlaylistName,
          isrcs,
          params.options
        );
      }

      const destPlatform: Platform =
        params.destinationMode === 'merged_new'
          ? params.sourcePlaylist.platform === 'apple_music'
            ? 'youtube_music'
            : 'apple_music'
          : params.destinationMode;

      const createdPlaylist: UserPlaylist = {
        ...structuredClone(params.sourcePlaylist),
        id: `pl_xfer_${Date.now().toString(36)}`,
        name: params.newPlaylistName,
        platform: destPlatform,
        totalTrackCount: params.readyCount,
        updatedLabel: 'Transferred just now',
        catalogStats: {
          ...params.sourcePlaylist.catalogStats,
          baseTracks: params.readyCount,
          duplicateIsrcCount: 0,
          duplicateFuzzyCount: 0,
          explicitMismatchCount: 0,
        },
      };

      setPlaylists((prev) => [createdPlaylist, ...prev]);
      setConnections((prev) => ({
        ...prev,
        [destPlatform]: {
          ...prev[destPlatform],
          playlistCount: prev[destPlatform].playlistCount + 1,
        },
      }));

      const sampleTrack = tracks[0];
      if (sampleTrack) {
        captureTelemetryEvent('playlist_transfer_committed', sampleTrack, {
          platform: params.destinationMode === 'merged_new' ? 'both' : params.destinationMode,
          sourceSurface: 'transfer_workspace',
          consentScope: 'libraryAccess',
        });
      }

      showToast(
        `Transferred ${params.readyCount} tracks to "${params.newPlaylistName}" (${params.duplicatesSkipped} dupes skipped)`,
        'emerald'
      );
    },
    [tracks, captureTelemetryEvent, showToast]
  );

  const updateConnectedScopeSummaries = useCallback((nextScopes: ConsentScopes) => {
    const summary = buildScopeSummary(nextScopes);
    setConnections((prev) => ({
      apple_music: prev.apple_music.connected
        ? { ...prev.apple_music, scopeSummary: summary }
        : prev.apple_music,
      youtube_music: prev.youtube_music.connected
        ? { ...prev.youtube_music, scopeSummary: summary }
        : prev.youtube_music,
    }));
  }, []);

  const justSyncedLiveRef = useRef<boolean>(false);

  const handleLiveOAuthSuccess = useCallback(
    (result: LiveOAuthSyncResult) => {
      justSyncedLiveRef.current = true;

      if (result.tracks.length > 0) {
        const incomingIds = new Set(result.tracks.map((t) => t.id));
        setTracks((prev) => [...result.tracks, ...prev.filter((t) => !incomingIds.has(t.id))]);
        setQueueIds((prev) => {
          const merged = [...result.tracks.map((t) => t.id), ...prev.filter((id) => !incomingIds.has(id))];
          return merged;
        });
        setCurrentTrackId(result.tracks[0].id);
        setProgressSec(0);
      }

      if (result.playlists.length > 0) {
        setPlaylists((prev) => [
          ...result.playlists,
          ...prev.filter((p) => p.platform !== result.platform),
        ]);
      }

      if (result.telemetryEvents.length > 0) {
        for (const evt of result.telemetryEvents) {
          postHogZeroPiiAdapter.capture(evt, consent.telemetryAnalytics);
        }
        setTelemetryEvents([...postHogZeroPiiAdapter.getRecentEvents()]);
      }

      feedCacheEngine.ingestLivePlatformCatalog(
        anonUserId,
        result.tracks,
        result.telemetryEvents
      );
      setCacheVersion((v) => v + 1);
      setLocalStorageKeyCount(feedCacheEngine.listPersistedKeys().length);
      setRamKeyTick((t) => t + 1);

      setConnections((prev) => ({
        ...prev,
        [result.platform]: {
          ...prev[result.platform],
          connected: true,
          connectedAt: new Date().toISOString(),
          adapterLabel: result.adapterLabel,
          tokenHealth: 'active',
          libraryTrackCount: result.libraryTrackCount,
          playlistCount: result.playlists.length,
        },
      }));

      const plWord = result.playlists.length === 1 ? 'playlist' : 'playlists';
      const trkWord = result.libraryTrackCount === 1 ? 'track' : 'tracks';
      showToast(
        `Synced ${result.playlists.length} real ${plWord} & ${result.libraryTrackCount} ${trkWord} from live ${
          result.platform === 'apple_music' ? 'Apple Music' : 'Google / YouTube'
        } account!`,
        'emerald'
      );
    },
    [anonUserId, consent.telemetryAnalytics, showToast]
  );

  const handleConfirmConsent = useCallback(
    (platform: Platform, nextScopes: ConsentScopes) => {
      const normalized: ConsentScopes = { ...nextScopes, libraryAccess: true };
      const syncedLive = justSyncedLiveRef.current;
      justSyncedLiveRef.current = false;

      if (!syncedLive) {
        void adapterRegistry[platform].authorize(normalized);
      }
      setConsent(normalized);
      if (normalized.listeningActivity) {
        setHabitLearningPaused(false);
      }

      const summary = buildScopeSummary(normalized);
      setConnections((prev) => ({
        ...prev,
        apple_music:
          platform === 'apple_music'
            ? {
                ...prev.apple_music,
                connected: true,
                connectedAt: new Date().toISOString(),
                tokenHealth: 'active',
                scopeSummary: summary,
              }
            : prev.apple_music.connected
              ? { ...prev.apple_music, scopeSummary: summary }
              : prev.apple_music,
        youtube_music:
          platform === 'youtube_music'
            ? {
                ...prev.youtube_music,
                connected: true,
                connectedAt: new Date().toISOString(),
                tokenHealth: 'active',
                scopeSummary: summary,
              }
            : prev.youtube_music.connected
              ? { ...prev.youtube_music, scopeSummary: summary }
              : prev.youtube_music,
      }));

      setConsentModalPlatform(null);
      if (!syncedLive) {
        showToast(
          `Authorized ${platform === 'apple_music' ? 'Apple Music' : 'YouTube Music'} with updated Zero-PII consent scopes`,
          'emerald'
        );
      }
    },
    [showToast]
  );

  const handleDisconnectPlatform = useCallback(
    (platform: Platform) => {
      void adapterRegistry[platform].revoke();
      setConnections((prev) => ({
        ...prev,
        [platform]: {
          ...prev[platform],
          connected: false,
          connectedAt: null,
          tokenHealth: 'disconnected',
          scopeSummary: [],
        },
      }));
      showToast(
        `Disconnected ${platform === 'apple_music' ? 'Apple Music' : 'YouTube Music'} adapter`,
        'amber'
      );
    },
    [showToast]
  );

  const handleToggleConsentScope = useCallback(
    (scope: 'listeningActivity' | 'telemetryAnalytics') => {
      const next: ConsentScopes = { ...consent, [scope]: !consent[scope] };
      setConsent(next);
      updateConnectedScopeSummaries(next);
      if (scope === 'listeningActivity' && next.listeningActivity) {
        setHabitLearningPaused(false);
      }
      const label =
        scope === 'listeningActivity'
          ? 'Listening Activity & Time-of-Day Habits'
          : 'Telemetry & Retention Analytics';
      showToast(`${label} ${next[scope] ? 'enabled' : 'disabled'}`, 'indigo');
    },
    [consent, updateConnectedScopeSummaries, showToast]
  );

  const handleTogglePauseHabitLearning = useCallback(() => {
    const next = !habitLearningPaused;
    setHabitLearningPaused(next);
    showToast(
      next
        ? 'Habit learning paused — Dashboard switched to non-intrusive privacy mode'
        : 'Habit learning resumed — personalized time-of-day relevance restored',
      next ? 'amber' : 'emerald'
    );
  }, [habitLearningPaused, showToast]);

  const handleEnableHabitTracking = useCallback(() => {
    const next: ConsentScopes = { ...consent, listeningActivity: true };
    setConsent(next);
    updateConnectedScopeSummaries(next);
    setHabitLearningPaused(false);
    showToast('Enabled Listening Activity & Time-of-Day Habits', 'emerald');
  }, [consent, updateConnectedScopeSummaries, showToast]);

  const handleEnableTelemetry = useCallback(() => {
    const next: ConsentScopes = { ...consent, telemetryAnalytics: true };
    setConsent(next);
    updateConnectedScopeSummaries(next);
    showToast('Enabled PostHog Zero-PII Telemetry & Retention Analytics', 'indigo');
  }, [consent, updateConnectedScopeSummaries, showToast]);

  const handleClearLocalAndCachedTelemetry = useCallback(() => {
    postHogZeroPiiAdapter.clearTelemetry(anonUserId);
    feedCacheEngine.purgeLocalCache(anonUserId);
    setTelemetryEvents([]);
    setLiveRetainedDelta(0);
    setLiveSkipCount(0);
    setIndexedDbSynced(false);
    setCacheVersion((v) => v + 1);
    setLocalStorageKeyCount(feedCacheEngine.listPersistedKeys().length);
    showToast('Cleared all local gl:* cache keys and telemetry events (0 PII stored)', 'amber');
  }, [anonUserId, showToast]);

  const handleRestoreDemoTelemetry = useCallback(() => {
    const restored = postHogZeroPiiAdapter.restoreDemoTelemetry(anonUserId);
    feedCacheEngine.restorePersistedCache(anonUserId);
    setTelemetryEvents([...restored]);
    setIndexedDbSynced(true);
    setCacheVersion((v) => v + 1);
    setLocalStorageKeyCount(feedCacheEngine.listPersistedKeys().length);
    showToast('Restored demo Zero-PII telemetry & pre-computed cache buckets', 'indigo');
  }, [anonUserId, showToast]);

  const handleTriggerWorkerRefresh = useCallback(
    async (bucket: FeedBucketKey) => {
      setRefreshingBucket(bucket);
      try {
        const res = await feedCacheEngine.triggerAsyncWorkerRefresh(
          anonUserId,
          bucket,
          telemetryEvents,
          tracks
        );
        setLastWorkerMode(res.executionMode);
        setCacheVersion((v) => v + 1);
        setLocalStorageKeyCount(feedCacheEngine.listPersistedKeys().length);
        showToast(
          `Refreshed ${res.bucket} via ${
            res.executionMode === 'web_worker' ? 'Browser Web Worker' : 'local thread'
          } in ${res.workerDurationMs}ms`,
          'emerald'
        );
      } finally {
        setRefreshingBucket(null);
      }
    },
    [anonUserId, telemetryEvents, tracks, showToast]
  );

  const handleImportBrowserPlaylist = useCallback(
    (rawText: string, fileName: string, platform: Platform) => {
      const imported = parseBrowserPlaylistImport(rawText, fileName, platform, tracks);
      setPlaylists((prev) => [imported, ...prev]);
      setImportedPlaylistCount((c) => c + 1);
      setConnections((prev) => ({
        ...prev,
        [platform]: {
          ...prev[platform],
          playlistCount: prev[platform].playlistCount + 1,
        },
      }));
      showToast(
        `Parsed "${imported.name}" (${imported.totalTrackCount} tracks) locally in browser`,
        'emerald'
      );
    },
    [tracks, showToast]
  );

  const handleImportSampleBrowserPlaylist = useCallback(() => {
    handleImportBrowserPlaylist(
      SAMPLE_BROWSER_IMPORT_JSON,
      'takeout_demo_playlist.json',
      'youtube_music'
    );
  }, [handleImportBrowserPlaylist]);

  const handleExportBrowserSnapshot = useCallback(() => {
    const feedsRecord: Partial<Record<FeedBucketKey, PreComputedFeedPayload>> = {};
    for (const snap of bucketSnapshots) {
      feedsRecord[snap.bucketKey] = snap;
    }
    const json = serializeZeroPiiBrowserSnapshot({
      anonUserId,
      consent,
      feeds: feedsRecord,
      telemetryEvents,
    });
    try {
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'gravitylist-zero-pii-snapshot.json';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
    } catch {
      // Ignore DOM download fallback issues in headless environments
    }
    showToast('Exported Zero-PII browser snapshot (gravitylist-zero-pii-snapshot.json)', 'indigo');
  }, [anonUserId, consent, bucketSnapshots, telemetryEvents, showToast]);

  const handleSaveEphemeralClientKey = useCallback(
    (platform: Platform, token: string) => {
      if (!token.trim()) {
        showToast('Enter a non-empty token or API key to stage in RAM', 'amber');
        return;
      }
      ephemeralSessionMemory.setBrowserClientKey(platform, token);
      setRamKeyTick((t) => t + 1);
      showToast(
        `Staged ${
          platform === 'apple_music' ? 'Apple MusicKit JWT' : 'YouTube Data API v3 Key'
        } strictly in ephemeral RAM (0 disk writes)`,
        'emerald'
      );
    },
    [showToast]
  );

  const ramStatus = useMemo(() => {
    void ramKeyTick;
    return ephemeralSessionMemory.getBrowserClientStatus();
  }, [ramKeyTick]);

  const browserEngineStatus = useMemo(
    () => ({
      workerMode: lastWorkerMode,
      indexedDbSynced,
      appleTokenInRam: ramStatus.appleMusicTokenConfigured,
      youtubeKeyInRam: ramStatus.youtubeDataApiKeyConfigured,
      importedPlaylistCount,
    }),
    [lastWorkerMode, indexedDbSynced, ramStatus, importedPlaylistCount]
  );

  const openHeaderConsentModal = () => {
    if (!connections.apple_music.connected) {
      setConsentModalPlatform('apple_music');
    } else if (!connections.youtube_music.connected) {
      setConsentModalPlatform('youtube_music');
    } else {
      setConsentModalPlatform('apple_music');
    }
  };

  return (
    <>
      {appMode === 'landing' ? (
        <LandingView
          onLaunchApp={handleLaunchApp}
          onOpenConsentPreview={openHeaderConsentModal}
          anonUserId={anonUserId}
          cacheLatencyMs={feedResponse.readLatencyMs}
        />
      ) : (
        <div className="gl-shell">
          <Sidebar
            activeTab={activeTab}
            onSelectTab={handleSelectTab}
            onOpenLanding={handleOpenLanding}
            collapsed={sidebarCollapsed}
            onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
            anonUserId={anonUserId}
            cacheLatencyMs={feedResponse.readLatencyMs}
            connectedCount={connectedCount}
          />

          <div className={`gl-main ${sidebarCollapsed ? 'is-collapsed' : ''}`}>
            <header className="gl-topbar">
              <div className="gl-topbar-left">
                <h1 className="gl-topbar-title">{VIEW_TITLES[activeTab]}</h1>
              </div>

              <div className="gl-topbar-right">
                <span
                  className="gl-badge gl-badge-emerald mono tabular"
                  title="Pre-computed Zero-PII cache read latency"
                >
                  <Zap size={11} />
                  <span>&lt;50ms Cache ({feedResponse.readLatencyMs.toFixed(1)}ms)</span>
                </span>

                <button
                  id="btn-product-tour"
                  type="button"
                  className="gl-btn gl-btn-ghost gl-btn-sm"
                  onClick={handleOpenLanding}
                >
                  <Sparkles size={13} color="#818cf8" />
                  <span>Product Tour</span>
                </button>

                <button
                  id="btn-header-consent"
                  type="button"
                  className="gl-btn gl-btn-sm"
                  onClick={openHeaderConsentModal}
                >
                  <Shield size={13} color="#34d399" />
                  <span>OAuth Consent Card</span>
                </button>
              </div>
            </header>

            <main className="gl-content">
              {activeTab === 'dashboard' && (
                <DashboardView
                  feedResponse={feedResponse}
                  activeBucket={activeBucket}
                  onSelectBucket={setActiveBucket}
                  consent={consent}
                  habitLearningPaused={habitLearningPaused}
                  onEnableHabitTracking={handleEnableHabitTracking}
                  onOpenConnections={() => handleSelectTab('connections')}
                  tracksById={tracksById}
                  currentTrackId={currentTrack.id}
                  isPlaying={isPlaying}
                  onPlayTrack={handlePlayTrack}
                  onSaveMixToBoth={handleSaveMixToBoth}
                />
              )}

              {activeTab === 'charts' && (
                <UnifiedChartsView
                  chartCacheResponse={chartCacheResponse}
                  tracksById={tracksById}
                  playlists={playlists}
                  currentTrackId={currentTrack.id}
                  onPlayTrack={handlePlayTrack}
                  onAddTrackToPlaylist={handleAddTrackToPlaylist}
                />
              )}

              {activeTab === 'transfer' && (
                <PlaylistTransferView
                  playlists={playlists}
                  onCommitTransfer={handleCommitTransfer}
                />
              )}

              {activeTab === 'stats' && (
                <StatsForNerdsView
                  consent={consent}
                  anonUserId={anonUserId}
                  telemetryEvents={telemetryEvents}
                  liveRetainedDelta={liveRetainedDelta}
                  liveSkipCount={liveSkipCount}
                  onEnableTelemetry={handleEnableTelemetry}
                  onOpenConnections={() => handleSelectTab('connections')}
                  onRestoreDemoTelemetry={handleRestoreDemoTelemetry}
                />
              )}

              {activeTab === 'connections' && (
                <ConnectionsView
                  connections={connections}
                  consent={consent}
                  habitLearningPaused={habitLearningPaused}
                  anonUserId={anonUserId}
                  ephemeralProfile={ephemeralProfile}
                  bucketSnapshots={bucketSnapshots}
                  globalChartSnapshot={chartCacheResponse.payload}
                  telemetryEventCount={telemetryEvents.length}
                  localStorageKeyCount={localStorageKeyCount}
                  refreshingBucket={refreshingBucket}
                  browserEngineStatus={browserEngineStatus}
                  onOpenConsentModal={(platform) => setConsentModalPlatform(platform)}
                  onDisconnectPlatform={handleDisconnectPlatform}
                  onToggleConsentScope={handleToggleConsentScope}
                  onTogglePauseHabitLearning={handleTogglePauseHabitLearning}
                  onClearLocalAndCachedTelemetry={handleClearLocalAndCachedTelemetry}
                  onRestoreDemoTelemetry={handleRestoreDemoTelemetry}
                  onTriggerWorkerRefresh={handleTriggerWorkerRefresh}
                  onImportBrowserPlaylist={handleImportBrowserPlaylist}
                  onImportSampleBrowserPlaylist={handleImportSampleBrowserPlaylist}
                  onExportBrowserSnapshot={handleExportBrowserSnapshot}
                  onSaveEphemeralClientKey={handleSaveEphemeralClientKey}
                />
              )}
            </main>
          </div>

          <MiniPlayer
            track={currentTrack}
            isPlaying={isPlaying}
            progressSec={progressSec}
            onTogglePlay={handleTogglePlay}
            onNext={handleNext}
            onPrev={handlePrev}
            onSeek={(sec) => setProgressSec(sec)}
            onSaveToBoth={handleSaveToBoth}
          />
        </div>
      )}

      {consentModalPlatform && (
        <ConsentModal
          targetPlatform={consentModalPlatform}
          initialScopes={consent}
          anonUserId={anonUserId}
          onConfirm={handleConfirmConsent}
          onLiveOAuthSuccess={handleLiveOAuthSuccess}
          onClose={() => setConsentModalPlatform(null)}
        />
      )}

      {toast && (
        <div key={toast.id} className="gl-toast" role="status" aria-live="polite">
          {toast.tone === 'emerald' ? (
            <CheckCircle2 size={16} color="#34d399" />
          ) : (
            <Info size={16} color={toast.tone === 'amber' ? '#fbbf24' : '#818cf8'} />
          )}
          <span>{toast.message}</span>
        </div>
      )}
    </>
  );
}

export default App;
