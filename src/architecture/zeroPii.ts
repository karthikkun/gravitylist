/**
 * GravityList Zero-PII Architecture Guardrails
 *
 * Guarantees:
 * 1. No PII (email, real name, avatar URL, raw OAuth subject ID, IP) is ever written
 *    to persistent storage, feed caches, or PostHog telemetry payloads.
 * 2. Users are identified strictly by a salted pseudonymous hash (`anon_user_id`).
 * 3. Display handles/avatars (if any) exist strictly inside EphemeralSessionMemory
 *    and are discarded immediately when the browser tab closes.
 */

const FORBIDDEN_PII_KEYS = new Set([
  'email',
  'user_email',
  'name',
  'full_name',
  'fullName',
  'display_name',
  'displayName',
  'avatar',
  'avatar_url',
  'avatarUrl',
  'photo',
  'picture',
  'oauth_id',
  'oauthId',
  'raw_sub',
  'sub',
  'google_id',
  'apple_id',
  'phone',
  'ip',
  'ip_address',
]);

const FORBIDDEN_PII_KEYS_LOWER = new Set(
  Array.from(FORBIDDEN_PII_KEYS).flatMap((key) => {
    const lower = key.toLowerCase();
    return [lower, lower.replace(/_/g, '')];
  })
);

/**
 * Deterministic salted FNV-1a + Murmur-mix pseudonymous hash for synchronous zero-latency IDs,
 * paired with an optional Web Crypto SHA-256 upgrade helper.
 */
export function deriveAnonUserIdSync(rawOAuthSub: string, salt = 'gl_v2_salt_91f7a'): string {
  const input = `${salt}::${rawOAuthSub}`;
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `anon_${hex1}${hex2}`;
}

export async function deriveAnonUserIdSha256(
  rawOAuthSub: string,
  salt = 'gl_v2_salt_91f7a'
): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const data = new TextEncoder().encode(`${salt}::${rawOAuthSub}`);
    const digest = await crypto.subtle.digest('SHA-256', data);
    const hex = Array.from(new Uint8Array(digest))
      .slice(0, 8)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `anon_${hex}`;
  }
  return deriveAnonUserIdSync(rawOAuthSub, salt);
}

/**
 * Recursively strips any forbidden PII field from an object before writing to
 * cache, storage, or analytics sinks.
 */
export function sanitizeZeroPii<T>(payload: T): { clean: T; strippedFields: string[] } {
  const strippedFields: string[] = [];
  const visited = new WeakSet<object>();

  function walk(value: unknown, path: string): unknown {
    if (Array.isArray(value)) {
      if (visited.has(value)) {
        return [];
      }
      visited.add(value);
      try {
        return value.map((item, idx) => walk(item, `${path}[${idx}]`));
      } finally {
        visited.delete(value);
      }
    }
    if (value && typeof value === 'object') {
      if (visited.has(value)) {
        return '[Circular]';
      }
      visited.add(value);
      try {
        const result: Record<string, unknown> = {};
        for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
          if (FORBIDDEN_PII_KEYS_LOWER.has(key.toLowerCase())) {
            strippedFields.push(path ? `${path}.${key}` : key);
            continue;
          }
          result[key] = walk(val, path ? `${path}.${key}` : key);
        }
        return result;
      } finally {
        visited.delete(value);
      }
    }
    return value;
  }

  return {
    clean: walk(payload, '') as T,
    strippedFields,
  };
}

/**
 * Ephemeral in-memory session state for UI convenience only.
 * Never written to localStorage, IndexedDB, Postgres, Redis, or PostHog.
 */
class EphemeralSessionMemoryStore {
  private sessionLabel = 'Listener Session';
  private sessionInitials = 'GL';
  private readonly createdAt = new Date().toISOString();
  private appleMusicDevJwt = '';
  private appleMusicUserToken = '';
  private youtubeDataApiKey = '';
  private googleOAuthClientId = '';
  private googleAccessToken = '';

  getDisplayProfile() {
    return {
      sessionLabel: this.sessionLabel,
      sessionInitials: this.sessionInitials,
      storageMode: 'ephemeral_ram_only' as const,
      persistedToDisk: false as const,
      createdAt: this.createdAt,
    };
  }

  setEphemeralLabel(label: string) {
    this.sessionLabel = label.trim() || 'Listener Session';
    const parts = this.sessionLabel.split(/\s+/).filter(Boolean);
    this.sessionInitials =
      parts.length >= 2
        ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
        : this.sessionLabel.slice(0, 2).toUpperCase();
  }

  setBrowserClientKey(platform: 'apple_music' | 'youtube_music', token: string): void {
    const trimmed = token.trim();
    if (platform === 'apple_music') {
      this.appleMusicDevJwt = trimmed;
    } else {
      this.youtubeDataApiKey = trimmed;
    }
  }

  getBrowserClientKey(platform: 'apple_music' | 'youtube_music'): string {
    return platform === 'apple_music' ? this.appleMusicDevJwt : this.youtubeDataApiKey;
  }

  setAppleLiveTokens(developerJwt: string, musicUserToken?: string): void {
    this.appleMusicDevJwt = developerJwt.trim();
    if (musicUserToken !== undefined) {
      this.appleMusicUserToken = musicUserToken.trim();
    }
  }

  getAppleLiveTokens(): { developerJwt: string; musicUserToken: string } {
    return {
      developerJwt: this.appleMusicDevJwt,
      musicUserToken: this.appleMusicUserToken,
    };
  }

  setGoogleLiveTokens(params: { clientId?: string; accessToken?: string; apiKey?: string }): void {
    if (params.clientId !== undefined) {
      this.googleOAuthClientId = params.clientId.trim();
    }
    if (params.accessToken !== undefined) {
      this.googleAccessToken = params.accessToken.trim();
    }
    if (params.apiKey !== undefined) {
      this.youtubeDataApiKey = params.apiKey.trim();
    }
  }

  getGoogleLiveTokens(): { clientId: string; accessToken: string; apiKey: string } {
    return {
      clientId: this.googleOAuthClientId,
      accessToken: this.googleAccessToken,
      apiKey: this.youtubeDataApiKey,
    };
  }

  getBrowserClientStatus() {
    return {
      appleMusicTokenConfigured: this.appleMusicDevJwt.length > 0,
      appleUserTokenConfigured: this.appleMusicUserToken.length > 0,
      youtubeDataApiKeyConfigured: this.youtubeDataApiKey.length > 0,
      googleClientIdConfigured: this.googleOAuthClientId.length > 0,
      googleAccessTokenConfigured: this.googleAccessToken.length > 0,
      storageMode: 'ephemeral_ram_only' as const,
    };
  }
}

export const ephemeralSessionMemory = new EphemeralSessionMemoryStore();


