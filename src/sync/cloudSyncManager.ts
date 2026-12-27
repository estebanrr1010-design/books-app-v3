import {
  db,
  type BookPageEntry,
  type BookReadingSession,
  type SavedBook,
  type ShelfCollection,
  type SyncTombstoneRecord
} from '../db';

export function generateEntitySyncId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    try {
      return crypto.randomUUID();
    } catch {
      // Fall through to getRandomValues / Math.random UUID v4 fallback
    }
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const SHELF_CLOUD_SYNC_ENDPOINT =
  'https://shelf-cloud-sync.estebanrr1010-shelf.workers.dev';

const AUTH_STORAGE_KEY = 'books_v3_auth_session_v1';
const GOOGLE_OAUTH_PENDING_KEY = 'books_v3_google_oauth_pending_v1';
const LAST_SYNC_KEY_PREFIX = 'books_v3_cloud_since_';
const LAST_PUSHED_KEY_PREFIX = 'books_v3_cloud_pushed_';

export const DEFAULT_GOOGLE_CLIENT_ID =
  '455608101909-ibevotqq3c4o2lq5989iq6872lhaj1vl.apps.googleusercontent.com';
export const GOOGLE_OAUTH_CANONICAL_REDIRECT_URI =
  'https://estebanrr1010-design.github.io/books-app-v3';

export interface CloudUserProfile {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  authProviders: {
    password: boolean;
    google: boolean;
  };
  preferences?: CloudUserPreferences | null;
  createdAt: number;
  updatedAt: number;
}

export interface CloudUserPreferences {
  theme?: 'dark' | 'light';
  festiveSkin?: boolean;
  bookTilt?: boolean;
  weeklyGoalMinutes?: number;
  updatedAt: number;
}

export interface CloudSyncStats {
  shelf: number;
  book: number;
  entry: number;
  session: number;
}

export interface OAuthServerConfig {
  emailPasswordEnabled: boolean;
  googleClientId: string | null;
}

export type SyncStatusKind = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';

export interface CloudAuthSnapshot {
  token: string | null;
  user: CloudUserProfile | null;
  syncStatus: SyncStatusKind;
  lastSyncedAt: number | null;
  syncError: string | null;
  oauthConfig: OAuthServerConfig;
}

export interface AvatarPresetOption {
  id: string;
  label: string;
  dataUrl: string;
}

function makeSvgAvatarDataUrl(bgA: string, bgB: string, fg: string, glyphSvg: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bgA}"/><stop offset="100%" stop-color="${bgB}"/></linearGradient></defs><rect width="160" height="160" rx="80" fill="url(#g)"/><g fill="none" stroke="${fg}" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round">${glyphSvg}</g></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export const PRESET_PROFILE_AVATARS: AvatarPresetOption[] = [
  {
    id: 'walnut-folio',
    label: 'Walnut',
    dataUrl: makeSvgAvatarDataUrl(
      '#5b4432',
      '#2e2016',
      '#f3e5d0',
      '<rect x="44" y="38" width="22" height="84" rx="5" fill="#f3e5d0" fill-opacity="0.16"/><rect x="69" y="34" width="22" height="88" rx="5" fill="#f3e5d0" fill-opacity="0.24"/><rect x="97" y="40" width="22" height="82" rx="5" transform="rotate(-7 108 81)" fill="#f3e5d0" fill-opacity="0.16"/>'
    )
  },
  {
    id: 'sage-reader',
    label: 'Sage',
    dataUrl: makeSvgAvatarDataUrl(
      '#6f9478',
      '#395241',
      '#f4fbf5',
      '<path d="M40 52c14 0 28 5 40 15 12-10 26-15 40-15v58c-14 0-28 5-40 15-12-10-26-15-40-15V52z" fill="#f4fbf5" fill-opacity="0.16"/><line x1="80" y1="67" x2="80" y2="125"/>'
    )
  },
  {
    id: 'terracotta-lamp',
    label: 'Terracotta',
    dataUrl: makeSvgAvatarDataUrl(
      '#b86548',
      '#6e3320',
      '#fff1e6',
      '<path d="M56 76l12-30h24l12 30H56z" fill="#fff1e6" fill-opacity="0.2"/><line x1="80" y1="76" x2="80" y2="116"/><line x1="60" y1="116" x2="100" y2="116"/>'
    )
  },
  {
    id: 'midnight-star',
    label: 'Midnight',
    dataUrl: makeSvgAvatarDataUrl(
      '#343d52',
      '#191e2b',
      '#e8ecf7',
      '<path d="M96 46a34 34 0 1 0 18 62 30 30 0 0 1-18-62z" fill="#e8ecf7" fill-opacity="0.18"/><circle cx="104" cy="58" r="3" fill="#e8ecf7"/>'
    )
  },
  {
    id: 'parchment-quill',
    label: 'Parchment',
    dataUrl: makeSvgAvatarDataUrl(
      '#c7a87c',
      '#8c6d43',
      '#2c2013',
      '<path d="M108 42c-24 4-44 24-52 54l-8 22 22-8c30-8 50-28 54-52l-16-16z" fill="#2c2013" fill-opacity="0.14"/><line x1="48" y1="118" x2="94" y2="72"/>'
    )
  },
  {
    id: 'rosewood-heart',
    label: 'Rosewood',
    dataUrl: makeSvgAvatarDataUrl(
      '#8e4652',
      '#4d2028',
      '#fdecef',
      '<path d="M54 40h52a6 6 0 0 1 6 6v76l-32-18-32 18V46a6 6 0 0 1 6-6z" fill="#fdecef" fill-opacity="0.18"/>'
    )
  }
];

export async function compressProfileImageFile(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Unsupported image format.'));
    el.src = dataUrl;
  });

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable.');

  const minSide = Math.max(1, Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height));
  const sx = ((img.naturalWidth || img.width) - minSide) / 2;
  const sy = ((img.naturalHeight || img.height) - minSide) / 2;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);

  return canvas.toDataURL('image/jpeg', 0.86);
}

async function compressDataUrlIfOversized(
  rawDataUrl: string | undefined,
  maxChars = 240000,
  maxW = 460,
  maxH = 690
): Promise<string | undefined> {
  if (!rawDataUrl || rawDataUrl.length <= maxChars || typeof document === 'undefined') {
    return rawDataUrl;
  }
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('decode failed'));
      el.src = rawDataUrl;
    });
    const iw = Math.max(1, img.naturalWidth || img.width);
    const ih = Math.max(1, img.naturalHeight || img.height);
    const scale = Math.min(1, maxW / iw, maxH / ih);
    const tw = Math.max(1, Math.round(iw * scale));
    const th = Math.max(1, Math.round(ih * scale));
    const cv = document.createElement('canvas');
    cv.width = tw;
    cv.height = th;
    const ctx = cv.getContext('2d');
    if (!ctx) return undefined;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, tw, th);
    return cv.toDataURL('image/jpeg', 0.8);
  } catch {
    return undefined;
  }
}

function getDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Web';
  const ua = navigator.userAgent || '';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android';
  if (/Mac/i.test(ua)) return 'Mac';
  if (/Win/i.test(ua)) return 'Windows';
  return 'Web Browser';
}

interface StoredAuthBundle {
  token: string;
  user: CloudUserProfile;
  lastSyncedAt?: number | null;
}

function readInitialStoredAuth(): StoredAuthBundle | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredAuthBundle;
    if (parsed && typeof parsed.token === 'string' && parsed.user?.id) {
      return parsed;
    }
  } catch {
    // ignore corrupt JSON
  }
  return null;
}

interface SyncWireRecord {
  entityType: 'shelf' | 'book' | 'entry' | 'session';
  syncId: string;
  payload: Record<string, unknown> | null;
  updatedAt: number;
  deletedAt: number | null;
}

class CloudSyncManager {
  private token: string | null = null;
  private user: CloudUserProfile | null = null;
  private syncStatus: SyncStatusKind = 'idle';
  private lastSyncedAt: number | null = null;
  private syncError: string | null = null;
  private oauthConfig: OAuthServerConfig = {
    emailPasswordEnabled: true,
    googleClientId: DEFAULT_GOOGLE_CLIENT_ID
  };

  private listeners = new Set<(snap: CloudAuthSnapshot) => void>();
  private snapshotCache: CloudAuthSnapshot;
  private isApplyingRemote = false;
  private isSyncInFlight = false;
  private pendingResync = false;
  private debounceTimer: number | null = null;
  private hooksInstalled = false;
  private preferenceApplyCallback: ((prefs: CloudUserPreferences) => void) | null = null;
  private preferenceReadCallback: (() => CloudUserPreferences) | null = null;

  constructor() {
    const initial = readInitialStoredAuth();
    if (initial) {
      this.token = initial.token;
      this.user = initial.user;
      this.lastSyncedAt = initial.lastSyncedAt ?? null;
      this.syncStatus = initial.lastSyncedAt ? 'synced' : 'idle';
    }
    this.snapshotCache = this.buildSnapshot();
  }

  private buildSnapshot(): CloudAuthSnapshot {
    return {
      token: this.token,
      user: this.user,
      syncStatus: this.syncStatus,
      lastSyncedAt: this.lastSyncedAt,
      syncError: this.syncError,
      oauthConfig: this.oauthConfig
    };
  }

  private emit(): void {
    this.snapshotCache = this.buildSnapshot();
    for (const fn of this.listeners) {
      fn(this.snapshotCache);
    }
  }

  subscribe = (listener: (snap: CloudAuthSnapshot) => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): CloudAuthSnapshot => {
    return this.snapshotCache;
  };

  setPreferenceBridge(
    reader: () => CloudUserPreferences,
    applier: (prefs: CloudUserPreferences) => void
  ): void {
    this.preferenceReadCallback = reader;
    this.preferenceApplyCallback = applier;
  }

  private async persistAuthBundle(): Promise<void> {
    if (typeof window === 'undefined') return;
    if (!this.token || !this.user) {
      try {
        localStorage.removeItem(AUTH_STORAGE_KEY);
      } catch {
        // ignore
      }
      await db.syncMeta.delete(AUTH_STORAGE_KEY).catch(() => {});
      return;
    }

    const serialized = JSON.stringify({
      token: this.token,
      user: this.user,
      lastSyncedAt: this.lastSyncedAt
    } satisfies StoredAuthBundle);

    try {
      localStorage.setItem(AUTH_STORAGE_KEY, serialized);
    } catch {
      // ignore storage quota errors
    }
    await db.syncMeta.put({ key: AUTH_STORAGE_KEY, value: serialized }).catch(() => {});
  }

  /**
   * Initializes Dexie CRUD hooks, self-heals permanent session from IndexedDB if needed,
   * fetches live OAuth config, and kicks off initial background cloud sync when logged in!
   */
  async init(): Promise<void> {
    this.installDexieHooks();

    // Dual-storage self-healing: if localStorage was evicted on iOS, restore permanent session from IndexedDB!
    if (!this.token) {
      try {
        const row = await db.syncMeta.get(AUTH_STORAGE_KEY);
        if (row?.value) {
          const parsed = JSON.parse(row.value) as StoredAuthBundle;
          if (parsed?.token && parsed.user?.id) {
            this.token = parsed.token;
            this.user = parsed.user;
            this.lastSyncedAt = parsed.lastSyncedAt ?? null;
            this.syncStatus = this.lastSyncedAt ? 'synced' : 'idle';
            try {
              localStorage.setItem(AUTH_STORAGE_KEY, row.value);
            } catch {
              // ignore
            }
            this.emit();
          }
        }
      } catch {
        // ignore
      }
    } else {
      // Ensure IndexedDB mirror is populated too
      void this.persistAuthBundle();
    }

    void this.refreshOAuthConfig();

    // Consume incoming Google OAuth 2.0 Authorization Code redirect (?code=...&state=...) on iOS PWA & Mobile Safari!
    await this.consumePendingGoogleRedirectIfPresent();

    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        if (this.token) void this.syncNow();
      });
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && this.token) {
          void this.syncNow();
        }
      });
      // Gentle 60s background sync poll while open so multi-device edits stay fresh
      window.setInterval(() => {
        if (
          typeof document !== 'undefined' &&
          document.visibilityState === 'visible' &&
          this.token
        ) {
          void this.syncNow();
        }
      }, 60000);
    }

    if (this.token) {
      void this.syncNow();
    }
  }

  async refreshOAuthConfig(): Promise<OAuthServerConfig> {
    try {
      const res = await fetch(`${SHELF_CLOUD_SYNC_ENDPOINT}/auth/config`);
      if (res.ok) {
        const data = (await res.json()) as Partial<OAuthServerConfig> & { ok?: boolean };
        if (data.ok) {
          this.oauthConfig = {
            emailPasswordEnabled: data.emailPasswordEnabled !== false,
            googleClientId: data.googleClientId || DEFAULT_GOOGLE_CLIENT_ID
          };
          this.emit();
        }
      }
    } catch {
      // offline — keep cached config
    }
    return this.oauthConfig;
  }

  private installDexieHooks(): void {
    if (this.hooksInstalled) return;
    this.hooksInstalled = true;

    const attachHooks = <T extends { id?: number; syncId?: string; updatedAt?: number }>(
      table: typeof db.books | typeof db.shelves | typeof db.entries | typeof db.sessions,
      entityType: 'shelf' | 'book' | 'entry' | 'session'
    ) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (table as any).hook('creating', (_primKey: number, obj: T) => {
        if (this.isApplyingRemote) return;
        if (!obj.syncId) {
          obj.syncId = generateEntitySyncId();
        }
        obj.updatedAt = Date.now();
        this.scheduleDebouncedSync();
      });

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (table as any).hook('updating', (modifications: Partial<T>, _primKey: number, obj: T) => {
        if (this.isApplyingRemote) return undefined;
        this.scheduleDebouncedSync();
        return {
          ...modifications,
          syncId: modifications.syncId || obj.syncId || generateEntitySyncId(),
          updatedAt: Date.now()
        };
      });

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (table as any).hook('deleting', (_primKey: number, obj: T) => {
        if (this.isApplyingRemote) return;
        if (obj?.syncId) {
          const syncId = obj.syncId;
          const deletedAt = Date.now();
          queueMicrotask(() => {
            void db.syncTombstones
              .add({ entityType, syncId, deletedAt })
              .then(() => this.scheduleDebouncedSync())
              .catch(() => {});
          });
        }
      });
    };

    attachHooks(db.shelves, 'shelf');
    attachHooks(db.books, 'book');
    attachHooks(db.entries, 'entry');
    attachHooks(db.sessions, 'session');
  }

  scheduleDebouncedSync(delayMs = 1200): void {
    if (!this.token || typeof window === 'undefined') return;
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null;
      void this.syncNow();
    }, delayMs);
  }

  private async adoptNewSession(token: string, user: CloudUserProfile, isFreshLogin = true): Promise<void> {
    this.token = token;
    this.user = user;
    this.syncError = null;
    if (isFreshLogin && typeof window !== 'undefined') {
      // Force full merge pull & push on fresh sign-in so all existing local & cloud books unite seamlessly!
      try {
        localStorage.removeItem(`${LAST_SYNC_KEY_PREFIX}${user.id}`);
        localStorage.removeItem(`${LAST_PUSHED_KEY_PREFIX}${user.id}`);
      } catch {
        // ignore
      }
    }
    await this.persistAuthBundle();
    this.emit();
    await this.syncNow(true);
  }

  async registerWithEmail(params: {
    email: string;
    password: string;
    displayName: string;
    avatarUrl?: string | null;
  }): Promise<CloudUserProfile> {
    const res = await fetch(`${SHELF_CLOUD_SYNC_ENDPOINT}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: params.email,
        password: params.password,
        displayName: params.displayName,
        avatarUrl: params.avatarUrl ?? null,
        deviceLabel: getDeviceLabel()
      })
    });
    const data = (await res.json()) as {
      ok?: boolean;
      error?: string;
      token?: string;
      user?: CloudUserProfile;
    };
    if (!res.ok || !data.ok || !data.token || !data.user) {
      throw new Error(data.error || 'Could not create account.');
    }
    await this.adoptNewSession(data.token, data.user, true);
    return data.user;
  }

  async signInWithEmail(params: { email: string; password: string }): Promise<CloudUserProfile> {
    const res = await fetch(`${SHELF_CLOUD_SYNC_ENDPOINT}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: params.email,
        password: params.password,
        deviceLabel: getDeviceLabel()
      })
    });
    const data = (await res.json()) as {
      ok?: boolean;
      error?: string;
      token?: string;
      user?: CloudUserProfile;
    };
    if (!res.ok || !data.ok || !data.token || !data.user) {
      throw new Error(data.error || 'Invalid email or password.');
    }
    await this.adoptNewSession(data.token, data.user, true);
    return data.user;
  }

  async signInWithGoogleIdToken(idToken: string, avatarUrl?: string | null): Promise<CloudUserProfile> {
    const res = await fetch(`${SHELF_CLOUD_SYNC_ENDPOINT}/auth/oauth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idToken,
        avatarUrl: avatarUrl ?? undefined,
        deviceLabel: getDeviceLabel()
      })
    });
    const data = (await res.json()) as {
      ok?: boolean;
      error?: string;
      token?: string;
      user?: CloudUserProfile;
    };
    if (!res.ok || !data.ok || !data.token || !data.user) {
      throw new Error(data.error || 'Google Sign-In failed.');
    }
    await this.adoptNewSession(data.token, data.user, true);
    return data.user;
  }

  async signInWithGoogleCode(
    code: string,
    redirectUri: string,
    avatarUrl?: string | null
  ): Promise<CloudUserProfile> {
    const res = await fetch(`${SHELF_CLOUD_SYNC_ENDPOINT}/auth/oauth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code,
        redirectUri,
        avatarUrl: avatarUrl ?? undefined,
        deviceLabel: getDeviceLabel()
      })
    });
    const data = (await res.json()) as {
      ok?: boolean;
      error?: string;
      token?: string;
      user?: CloudUserProfile;
    };
    if (!res.ok || !data.ok || !data.token || !data.user) {
      throw new Error(data.error || 'Google Sign-In failed.');
    }
    await this.adoptNewSession(data.token, data.user, true);
    return data.user;
  }

  startGoogleRedirectOAuth(clientId: string, avatarUrl?: string | null): void {
    if (typeof window === 'undefined') return;
    const stateBytes = new Uint8Array(16);
    crypto.getRandomValues(stateBytes);
    const state = Array.from(stateBytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    const cleanPath = `${window.location.origin}${window.location.pathname}`;
    const baseDir = cleanPath.endsWith('/') ? cleanPath : cleanPath.replace(/\/[^/]*$/, '/');
    const redirectUri = baseDir.includes('estebanrr1010-design.github.io')
      ? GOOGLE_OAUTH_CANONICAL_REDIRECT_URI
      : baseDir;

    try {
      localStorage.setItem(
        GOOGLE_OAUTH_PENDING_KEY,
        JSON.stringify({
          state,
          redirectUri,
          avatarUrl: avatarUrl ?? null,
          createdAt: Date.now()
        })
      );
    } catch {
      // ignore
    }

    const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authUrl.searchParams.set('client_id', clientId);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', 'openid email profile');
    authUrl.searchParams.set('prompt', 'select_account');
    authUrl.searchParams.set('state', state);

    window.location.assign(authUrl.toString());
  }

  private async consumePendingGoogleRedirectIfPresent(): Promise<void> {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const oauthErr = params.get('error');
    if (!code && !oauthErr) return;

    const returnedState = params.get('state') || '';

    // Scrub OAuth query parameters immediately so reloading never replays the single-use code!
    const cleanParams = new URLSearchParams(window.location.search);
    for (const key of ['code', 'state', 'scope', 'authuser', 'hd', 'prompt', 'error']) {
      cleanParams.delete(key);
    }
    const cleanSearch = cleanParams.toString();
    const cleanUrl = `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ''}${window.location.hash}`;
    window.history.replaceState(null, '', cleanUrl);

    let pending: {
      state?: string;
      redirectUri?: string;
      avatarUrl?: string | null;
    } | null = null;
    try {
      const raw = localStorage.getItem(GOOGLE_OAUTH_PENDING_KEY);
      localStorage.removeItem(GOOGLE_OAUTH_PENDING_KEY);
      if (raw) pending = JSON.parse(raw);
    } catch {
      pending = null;
    }

    if (oauthErr || !code) {
      return;
    }
    if (pending?.state && returnedState && pending.state !== returnedState) {
      this.syncStatus = 'error';
      this.syncError = 'Google Sign-In state check failed. Please try again.';
      this.emit();
      return;
    }

    const cleanOriginPath = `${window.location.origin}${window.location.pathname}`;
    const fallbackBase = cleanOriginPath.endsWith('/')
      ? cleanOriginPath
      : cleanOriginPath.replace(/\/[^/]*$/, '/');
    const redirectUri =
      pending?.redirectUri ||
      (fallbackBase.includes('estebanrr1010-design.github.io')
        ? GOOGLE_OAUTH_CANONICAL_REDIRECT_URI
        : fallbackBase);

    this.syncStatus = 'syncing';
    this.syncError = null;
    this.emit();

    try {
      await this.signInWithGoogleCode(code, redirectUri, pending?.avatarUrl ?? null);
    } catch (err) {
      this.syncStatus = 'error';
      this.syncError = err instanceof Error ? err.message : 'Google Sign-In failed.';
      this.emit();
    }
  }

  async updateProfile(patch: {
    displayName?: string;
    avatarUrl?: string | null;
    currentPassword?: string;
    newPassword?: string;
  }): Promise<CloudUserProfile> {
    if (!this.token) throw new Error('Not signed in.');
    const res = await fetch(`${SHELF_CLOUD_SYNC_ENDPOINT}/auth/profile`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.token}`
      },
      body: JSON.stringify(patch)
    });
    const data = (await res.json()) as {
      ok?: boolean;
      error?: string;
      user?: CloudUserProfile;
    };
    if (!res.ok || !data.ok || !data.user) {
      throw new Error(data.error || 'Failed to update profile.');
    }
    this.user = data.user;
    await this.persistAuthBundle();
    this.emit();
    return data.user;
  }

  async fetchCloudStats(): Promise<CloudSyncStats | null> {
    if (!this.token) return null;
    try {
      const res = await fetch(`${SHELF_CLOUD_SYNC_ENDPOINT}/auth/me`, {
        headers: { Authorization: `Bearer ${this.token}` }
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        ok?: boolean;
        user?: CloudUserProfile;
        stats?: CloudSyncStats;
      };
      if (data.ok && data.user) {
        this.user = data.user;
        await this.persistAuthBundle();
        this.emit();
      }
      return data.stats ?? null;
    } catch {
      return null;
    }
  }

  async signOut(): Promise<void> {
    const activeToken = this.token;
    this.token = null;
    this.user = null;
    this.syncStatus = 'idle';
    this.lastSyncedAt = null;
    this.syncError = null;
    await this.persistAuthBundle();
    this.emit();

    if (activeToken) {
      await fetch(`${SHELF_CLOUD_SYNC_ENDPOINT}/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${activeToken}` }
      }).catch(() => {});
    }
  }

  async deleteCloudAccount(): Promise<void> {
    if (!this.token) return;
    const res = await fetch(`${SHELF_CLOUD_SYNC_ENDPOINT}/auth/account`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${this.token}` }
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error || 'Could not delete cloud account.');
    }
    this.token = null;
    this.user = null;
    this.syncStatus = 'idle';
    this.lastSyncedAt = null;
    this.syncError = null;
    await this.persistAuthBundle();
    this.emit();
  }

  /**
   * Atomically replaces the local IndexedDB library from a v2 or v3 JSON backup
   * while suppressing per-row Dexie sync hooks (avoiding out-of-transaction tombstone errors)
   * and cleanly pushing the restored snapshot to Cloudflare D1 if the user is signed in.
   */
  async replaceLocalLibraryFromBackup(payload: {
    shelves: ShelfCollection[];
    books: SavedBook[];
    entries: BookPageEntry[];
    sessions: BookReadingSession[];
    restoreTs: number;
  }): Promise<void> {
    if (this.debounceTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    const { shelves, books, entries, sessions, restoreTs } = payload;
    const isSignedIn = Boolean(this.token && this.user);

    this.isApplyingRemote = true;
    try {
      await db.transaction(
        'rw',
        [db.shelves, db.books, db.entries, db.sessions, db.syncTombstones],
        async () => {
          const tombstonesToAdd: SyncTombstoneRecord[] = [];
          if (isSignedIn) {
            const [oldShelves, oldBooks, oldEntries, oldSessions] = await Promise.all([
              db.shelves.toArray(),
              db.books.toArray(),
              db.entries.toArray(),
              db.sessions.toArray()
            ]);
            const nextShelfSyncIds = new Set(shelves.map((s) => s.syncId).filter(Boolean));
            const nextBookSyncIds = new Set(books.map((b) => b.syncId).filter(Boolean));
            const nextEntrySyncIds = new Set(entries.map((e) => e.syncId).filter(Boolean));
            const nextSessionSyncIds = new Set(sessions.map((s) => s.syncId).filter(Boolean));
            const deletedAt = Math.max(1, restoreTs - 1);

            for (const s of oldShelves) {
              if (s.syncId && !nextShelfSyncIds.has(s.syncId)) {
                tombstonesToAdd.push({ entityType: 'shelf', syncId: s.syncId, deletedAt });
              }
            }
            for (const b of oldBooks) {
              if (b.syncId && !nextBookSyncIds.has(b.syncId)) {
                tombstonesToAdd.push({ entityType: 'book', syncId: b.syncId, deletedAt });
              }
            }
            for (const e of oldEntries) {
              if (e.syncId && !nextEntrySyncIds.has(e.syncId)) {
                tombstonesToAdd.push({ entityType: 'entry', syncId: e.syncId, deletedAt });
              }
            }
            for (const sess of oldSessions) {
              if (sess.syncId && !nextSessionSyncIds.has(sess.syncId)) {
                tombstonesToAdd.push({ entityType: 'session', syncId: sess.syncId, deletedAt });
              }
            }
          }

          await Promise.all([
            db.shelves.clear(),
            db.books.clear(),
            db.entries.clear(),
            db.sessions.clear()
          ]);

          if (!isSignedIn) {
            await db.syncTombstones.clear();
          } else if (tombstonesToAdd.length > 0) {
            await db.syncTombstones.bulkAdd(tombstonesToAdd);
          }

          if (shelves.length > 0) await db.shelves.bulkPut(shelves);
          if (books.length > 0) await db.books.bulkPut(books);
          if (entries.length > 0) await db.entries.bulkPut(entries);
          if (sessions.length > 0) await db.sessions.bulkPut(sessions);
        }
      );
    } finally {
      this.isApplyingRemote = false;
    }

    if (isSignedIn && this.user && typeof window !== 'undefined') {
      try {
        localStorage.setItem(`${LAST_PUSHED_KEY_PREFIX}${this.user.id}`, '0');
      } catch {
        // ignore storage errors
      }
      void this.syncNow(true);
    }
  }

  /**
   * Ensures every existing local shelf, book, saved page entry, and reading session
   * has a stable UUID `syncId` and `updatedAt` timestamp before syncing.
   */
  private async ensureAllLocalEntitiesHaveSyncIds(): Promise<void> {
    this.isApplyingRemote = true;
    try {
      const now = Date.now();
      const [shelves, books, entries, sessions] = await Promise.all([
        db.shelves.toArray(),
        db.books.toArray(),
        db.entries.toArray(),
        db.sessions.toArray()
      ]);

      for (const s of shelves) {
        if (!s.syncId && s.id !== undefined) {
          await db.shelves.update(s.id, {
            syncId: generateEntitySyncId(),
            updatedAt: s.updatedAt || s.createdAt || now
          });
        }
      }
      for (const b of books) {
        if (!b.syncId && b.id !== undefined) {
          await db.books.update(b.id, {
            syncId: generateEntitySyncId(),
            updatedAt: b.updatedAt || b.dateAdded || now
          });
        }
      }
      for (const e of entries) {
        if (!e.syncId && e.id !== undefined) {
          await db.entries.update(e.id, {
            syncId: generateEntitySyncId(),
            updatedAt: e.updatedAt || e.createdAt || now
          });
        }
      }
      for (const sess of sessions) {
        if (!sess.syncId && sess.id !== undefined) {
          await db.sessions.update(sess.id, {
            syncId: generateEntitySyncId(),
            updatedAt: sess.updatedAt || sess.createdAt || now
          });
        }
      }
    } finally {
      this.isApplyingRemote = false;
    }
  }

  /**
   * Bidirectional cross-platform delta sync with Cloudflare D1.
   */
  async syncNow(forceFullUpload = false): Promise<boolean> {
    if (!this.token || !this.user) return false;
    if (this.isSyncInFlight) {
      this.pendingResync = true;
      return false;
    }

    this.isSyncInFlight = true;
    this.syncStatus = 'syncing';
    this.syncError = null;
    this.emit();

    const activeUserId = this.user.id;
    const activeToken = this.token;

    try {
      await this.ensureAllLocalEntitiesHaveSyncIds();

      const sinceKey = `${LAST_SYNC_KEY_PREFIX}${activeUserId}`;
      const pushedKey = `${LAST_PUSHED_KEY_PREFIX}${activeUserId}`;
      const sinceVal = forceFullUpload
        ? 0
        : Number(localStorage.getItem(sinceKey) || '0') || 0;
      const lastPushedVal = forceFullUpload
        ? 0
        : Number(localStorage.getItem(pushedKey) || '0') || 0;

      const [shelves, books, entries, sessions, tombstones] = await Promise.all([
        db.shelves.toArray(),
        db.books.toArray(),
        db.entries.toArray(),
        db.sessions.toArray(),
        db.syncTombstones.toArray()
      ]);

      const shelfIdToSyncId = new Map<number, string>();
      for (const s of shelves) {
        if (s.id !== undefined && s.syncId) shelfIdToSyncId.set(s.id, s.syncId);
      }
      const bookIdToSyncId = new Map<number, string>();
      for (const b of books) {
        if (b.id !== undefined && b.syncId) bookIdToSyncId.set(b.id, b.syncId);
      }

      const outgoing: SyncWireRecord[] = [];
      const syncStartWatermark = Date.now();

      for (const s of shelves) {
        const uAt = s.updatedAt || s.createdAt || syncStartWatermark;
        if (s.syncId && uAt > lastPushedVal) {
          outgoing.push({
            entityType: 'shelf',
            syncId: s.syncId,
            updatedAt: uAt,
            deletedAt: null,
            payload: {
              name: s.name,
              createdAt: s.createdAt
            }
          });
        }
      }

      for (const b of books) {
        const uAt = b.updatedAt || b.dateAdded || syncStartWatermark;
        if (b.syncId && uAt > lastPushedVal) {
          const compactCoverData = await compressDataUrlIfOversized(b.coverDataUrl);
          const { id: _localId, shelfCollectionId, coverDataUrl: _rawData, ...restBook } = b;
          void _localId;
          void _rawData;
          outgoing.push({
            entityType: 'book',
            syncId: b.syncId,
            updatedAt: uAt,
            deletedAt: null,
            payload: {
              ...restBook,
              coverDataUrl: compactCoverData,
              shelfSyncId:
                shelfCollectionId !== undefined
                  ? shelfIdToSyncId.get(shelfCollectionId) ?? null
                  : null
            }
          });
        }
      }

      for (const e of entries) {
        const uAt = e.updatedAt || e.createdAt || syncStartWatermark;
        const parentBookSyncId = bookIdToSyncId.get(e.bookId);
        if (e.syncId && parentBookSyncId && uAt > lastPushedVal) {
          const compactThumb = await compressDataUrlIfOversized(
            e.sourcePhotoThumb,
            120000,
            320,
            440
          );
          const { id: _localId, bookId: _bId, sourcePhotoThumb: _rawThumb, ...restEntry } = e;
          void _localId;
          void _bId;
          void _rawThumb;
          outgoing.push({
            entityType: 'entry',
            syncId: e.syncId,
            updatedAt: uAt,
            deletedAt: null,
            payload: {
              ...restEntry,
              sourcePhotoThumb: compactThumb,
              bookSyncId: parentBookSyncId
            }
          });
        }
      }

      for (const sess of sessions) {
        const uAt = sess.updatedAt || sess.createdAt || syncStartWatermark;
        const parentBookSyncId = bookIdToSyncId.get(sess.bookId);
        if (sess.syncId && parentBookSyncId && uAt > lastPushedVal) {
          const { id: _localId, bookId: _bId, ...restSess } = sess;
          void _localId;
          void _bId;
          outgoing.push({
            entityType: 'session',
            syncId: sess.syncId,
            updatedAt: uAt,
            deletedAt: null,
            payload: {
              ...restSess,
              bookSyncId: parentBookSyncId
            }
          });
        }
      }

      for (const tomb of tombstones) {
        outgoing.push({
          entityType: tomb.entityType,
          syncId: tomb.syncId,
          updatedAt: tomb.deletedAt,
          deletedAt: tomb.deletedAt,
          payload: null
        });
      }

      // Send in bounded chunks of 60 records so even large custom-cover libraries upload effortlessly!
      const CHUNK_SIZE = 60;
      const totalChunks = Math.max(1, Math.ceil(outgoing.length / CHUNK_SIZE));
      let collectedChanges: SyncWireRecord[] = [];
      let latestServerTime = syncStartWatermark;
      let remotePreferences: CloudUserPreferences | null = null;
      const localPreferences = this.preferenceReadCallback ? this.preferenceReadCallback() : undefined;

      for (let c = 0; c < totalChunks; c++) {
        const slice = outgoing.slice(c * CHUNK_SIZE, (c + 1) * CHUNK_SIZE);
        const isLastChunk = c === totalChunks - 1;
        const res = await fetch(`${SHELF_CLOUD_SYNC_ENDPOINT}/sync`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${activeToken}`
          },
          body: JSON.stringify({
            since: isLastChunk ? sinceVal : latestServerTime + 100000000,
            upserts: slice,
            preferences: isLastChunk ? localPreferences : undefined
          })
        });

        if (res.status === 401) {
          // Session was explicitly revoked on server — clear local token
          this.token = null;
          this.user = null;
          this.syncStatus = 'idle';
          await this.persistAuthBundle();
          this.emit();
          return false;
        }

        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          serverTime?: number;
          changes?: SyncWireRecord[];
          preferences?: CloudUserPreferences | null;
          user?: CloudUserProfile;
        };

        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'Sync request failed.');
        }

        if (data.user) {
          this.user = data.user;
        }
        if (typeof data.serverTime === 'number') {
          latestServerTime = data.serverTime;
        }
        if (isLastChunk) {
          collectedChanges = data.changes || [];
          remotePreferences = data.preferences ?? null;
        }
      }

      if (tombstones.length > 0) {
        const tombIds = tombstones.map((t) => t.id!).filter((id) => id !== undefined);
        await db.syncTombstones.bulkDelete(tombIds);
      }

      // Apply incoming remote changes in dependency order: shelves -> books -> entries & sessions!
      if (collectedChanges.length > 0) {
        await this.applyRemoteChanges(collectedChanges);
      }

      if (remotePreferences && this.preferenceApplyCallback) {
        const localUpdated = localPreferences?.updatedAt ?? 0;
        if ((remotePreferences.updatedAt || 0) > localUpdated) {
          this.preferenceApplyCallback(remotePreferences);
        }
      }

      const maxChangeTs = collectedChanges.reduce(
        (acc, item) => Math.max(acc, item.updatedAt || 0),
        sinceVal
      );
      const nextSince = Math.max(sinceVal, maxChangeTs);

      try {
        localStorage.setItem(sinceKey, String(nextSince));
        localStorage.setItem(pushedKey, String(syncStartWatermark - 1));
      } catch {
        // ignore
      }

      this.lastSyncedAt = Date.now();
      this.syncStatus = 'synced';
      this.syncError = null;
      await this.persistAuthBundle();
      this.emit();
      return true;
    } catch (err) {
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      this.syncStatus = isOffline ? 'offline' : 'error';
      this.syncError = isOffline
        ? 'Offline — changes saved locally and will sync automatically.'
        : err instanceof Error
        ? err.message
        : 'Sync temporarily unavailable.';
      this.emit();
      return false;
    } finally {
      this.isSyncInFlight = false;
      if (this.pendingResync && this.token) {
        this.pendingResync = false;
        this.scheduleDebouncedSync(600);
      }
    }
  }

  private async applyRemoteChanges(changes: SyncWireRecord[]): Promise<void> {
    this.isApplyingRemote = true;
    try {
      const shelfChanges = changes.filter((c) => c.entityType === 'shelf');
      const bookChanges = changes.filter((c) => c.entityType === 'book');
      const entryChanges = changes.filter((c) => c.entityType === 'entry');
      const sessionChanges = changes.filter((c) => c.entityType === 'session');

      // 1. SHELVES
      for (const ch of shelfChanges) {
        const existing = await db.shelves.where('syncId').equals(ch.syncId).first();
        if (ch.deletedAt !== null) {
          if (existing?.id !== undefined) {
            await db.shelves.delete(existing.id);
          }
          continue;
        }
        if (!ch.payload) continue;
        const incomingName = String(ch.payload.name || 'Shelf');
        const incomingCreated = Number(ch.payload.createdAt) || Date.now();

        if (existing?.id !== undefined) {
          if ((ch.updatedAt || 0) >= (existing.updatedAt || 0)) {
            await db.shelves.update(existing.id, {
              name: incomingName,
              createdAt: incomingCreated,
              syncId: ch.syncId,
              updatedAt: ch.updatedAt
            });
          }
        } else {
          // Deduplicate default "Main Shelf" across devices on first merge!
          const allShelves = await db.shelves.toArray();
          const sameNameDefault = allShelves.find(
            (s) => s.name.trim().toLowerCase() === incomingName.trim().toLowerCase()
          );
          if (sameNameDefault?.id !== undefined && incomingName.trim().toLowerCase() === 'main shelf') {
            await db.shelves.update(sameNameDefault.id, {
              syncId: ch.syncId,
              updatedAt: Math.max(ch.updatedAt, sameNameDefault.updatedAt || 0)
            });
          } else {
            await db.shelves.add({
              name: incomingName,
              createdAt: incomingCreated,
              syncId: ch.syncId,
              updatedAt: ch.updatedAt
            } satisfies ShelfCollection);
          }
        }
      }

      const freshShelves = await db.shelves.toArray();
      const syncIdToShelfId = new Map<string, number>();
      for (const s of freshShelves) {
        if (s.syncId && s.id !== undefined) syncIdToShelfId.set(s.syncId, s.id);
      }
      const fallbackShelfId = freshShelves[0]?.id ?? 1;

      // 2. BOOKS
      for (const ch of bookChanges) {
        const existing = await db.books.where('syncId').equals(ch.syncId).first();
        if (ch.deletedAt !== null) {
          if (existing?.id !== undefined) {
            await db.entries.where('bookId').equals(existing.id).delete();
            await db.sessions.where('bookId').equals(existing.id).delete();
            await db.books.delete(existing.id);
          }
          continue;
        }
        if (!ch.payload) continue;

        const p = ch.payload as Record<string, unknown>;
        const shelfSyncId = typeof p.shelfSyncId === 'string' ? p.shelfSyncId : null;
        const mappedShelfId =
          (shelfSyncId ? syncIdToShelfId.get(shelfSyncId) : undefined) ?? fallbackShelfId;

        const bookFields: Omit<SavedBook, 'id'> = {
          shelfCollectionId: mappedShelfId,
          title: String(p.title || 'Untitled'),
          author: String(p.author || 'Unknown Author'),
          isbn: String(p.isbn || ''),
          coverUrl: String(p.coverUrl || ''),
          coverDataUrl: typeof p.coverDataUrl === 'string' ? p.coverDataUrl : undefined,
          spineUrl: typeof p.spineUrl === 'string' ? p.spineUrl : undefined,
          backCoverUrl: typeof p.backCoverUrl === 'string' ? p.backCoverUrl : undefined,
          color: String(p.color || '#4a3d28'),
          extractedColor: typeof p.extractedColor === 'string' ? p.extractedColor : undefined,
          rating: Number(p.rating) || 0,
          review: String(p.review || ''),
          personalNotes: typeof p.personalNotes === 'string' ? p.personalNotes : undefined,
          pageCount: typeof p.pageCount === 'number' ? p.pageCount : undefined,
          currentPage: typeof p.currentPage === 'number' ? p.currentPage : undefined,
          customHeight: typeof p.customHeight === 'number' ? p.customHeight : undefined,
          customThickness: typeof p.customThickness === 'number' ? p.customThickness : undefined,
          customDepth: typeof p.customDepth === 'number' ? p.customDepth : undefined,
          format: typeof p.format === 'string' ? p.format : undefined,
          bindingFinish: p.bindingFinish as SavedBook['bindingFinish'],
          foilStyle: p.foilStyle as SavedBook['foilStyle'],
          readingStatus: p.readingStatus as SavedBook['readingStatus'],
          isFavorite: typeof p.isFavorite === 'boolean' ? p.isFavorite : undefined,
          shelfRow: typeof p.shelfRow === 'number' ? p.shelfRow : undefined,
          shelfIndex: typeof p.shelfIndex === 'number' ? p.shelfIndex : undefined,
          dateAdded: Number(p.dateAdded) || Date.now(),
          syncId: ch.syncId,
          updatedAt: ch.updatedAt
        };

        if (existing?.id !== undefined) {
          if ((ch.updatedAt || 0) >= (existing.updatedAt || 0)) {
            await db.books.update(existing.id, {
              ...bookFields,
              // Preserve local high-res cached coverDataUrl if remote omitted it
              coverDataUrl: bookFields.coverDataUrl || existing.coverDataUrl
            });
          }
        } else {
          await db.books.add(bookFields);
        }
      }

      const freshBooks = await db.books.toArray();
      const syncIdToBookId = new Map<string, number>();
      for (const b of freshBooks) {
        if (b.syncId && b.id !== undefined) syncIdToBookId.set(b.syncId, b.id);
      }

      // 3. SAVED PAGE ENTRIES / QUOTES
      for (const ch of entryChanges) {
        const existing = await db.entries.where('syncId').equals(ch.syncId).first();
        if (ch.deletedAt !== null) {
          if (existing?.id !== undefined) {
            await db.entries.delete(existing.id);
          }
          continue;
        }
        if (!ch.payload) continue;
        const p = ch.payload as Record<string, unknown>;
        const bookSyncId = typeof p.bookSyncId === 'string' ? p.bookSyncId : '';
        const localBookId = syncIdToBookId.get(bookSyncId);
        if (localBookId === undefined) continue;

        const entryFields: Omit<BookPageEntry, 'id'> = {
          bookId: localBookId,
          pageNumber: typeof p.pageNumber === 'string' ? p.pageNumber : undefined,
          chapterTitle: typeof p.chapterTitle === 'string' ? p.chapterTitle : undefined,
          rawText: String(p.rawText || ''),
          blocks: Array.isArray(p.blocks) ? (p.blocks as BookPageEntry['blocks']) : [],
          dropCap: typeof p.dropCap === 'boolean' ? p.dropCap : undefined,
          highlightColor: p.highlightColor as BookPageEntry['highlightColor'],
          highlightedQuote: typeof p.highlightedQuote === 'string' ? p.highlightedQuote : undefined,
          marginNote: typeof p.marginNote === 'string' ? p.marginNote : undefined,
          tag: p.tag as BookPageEntry['tag'],
          sourcePhotoThumb:
            typeof p.sourcePhotoThumb === 'string' ? p.sourcePhotoThumb : undefined,
          isFavorite: typeof p.isFavorite === 'boolean' ? p.isFavorite : undefined,
          createdAt: Number(p.createdAt) || Date.now(),
          syncId: ch.syncId,
          updatedAt: ch.updatedAt
        };

        if (existing?.id !== undefined) {
          if ((ch.updatedAt || 0) >= (existing.updatedAt || 0)) {
            await db.entries.update(existing.id, entryFields);
          }
        } else {
          await db.entries.add(entryFields);
        }
      }

      // 4. READING SESSIONS (TIMER & STOPWATCH LOGS)
      for (const ch of sessionChanges) {
        const existing = await db.sessions.where('syncId').equals(ch.syncId).first();
        if (ch.deletedAt !== null) {
          if (existing?.id !== undefined) {
            await db.sessions.delete(existing.id);
          }
          continue;
        }
        if (!ch.payload) continue;
        const p = ch.payload as Record<string, unknown>;
        const bookSyncId = typeof p.bookSyncId === 'string' ? p.bookSyncId : '';
        const localBookId = syncIdToBookId.get(bookSyncId);
        if (localBookId === undefined) continue;

        const sessFields: Omit<BookReadingSession, 'id'> = {
          bookId: localBookId,
          durationSeconds: Number(p.durationSeconds) || 0,
          dateKey: String(p.dateKey || ''),
          mode: (p.mode as BookReadingSession['mode']) || 'timer',
          createdAt: Number(p.createdAt) || Date.now(),
          syncId: ch.syncId,
          updatedAt: ch.updatedAt
        };

        if (existing?.id !== undefined) {
          if ((ch.updatedAt || 0) >= (existing.updatedAt || 0)) {
            await db.sessions.update(existing.id, sessFields);
          }
        } else {
          await db.sessions.add(sessFields);
        }
      }
    } finally {
      this.isApplyingRemote = false;
    }
  }
}

export const cloudSyncManager = new CloudSyncManager();
