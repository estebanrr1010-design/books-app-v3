import type { BookReadingSession, SavedBook } from '../db';

export const SMART_PUSH_WORKER_URL = 'https://shelf-smart-push.estebanrr1010-shelf.workers.dev';
export const VAPID_PUBLIC_KEY =
  'BL8KaTWlMriCCA6MmOQEmBkp4DU0ZLQOJuJtop2keiJIcQQpdpydeCIfq9V0LC5PpLxczDbveqIqVmPaHssWXT4';

const APP_EDITION = 'v3';
const PREFS_STORAGE_KEY = 'books_v3_notification_prefs_v1';
const DEVICE_ID_KEY = 'books_v3_push_device_id_v1';
const DEVICE_SECRET_KEY = 'books_v3_push_device_secret_v1';
const CELEBRATED_MILESTONES_KEY = 'books_v3_celebrated_milestones_v1';

export type BookReminderScheduleType = 'recurring' | 'once';

export interface BookReminderRule {
  id: string;
  bookId: number;
  enabled: boolean;
  scheduleType: BookReminderScheduleType;
  time: string; // "HH:MM" 24h format, e.g. "21:00"
  daysOfWeek: number[]; // 0 = Sun .. 6 = Sat (for 'recurring')
  onceDateKey?: string; // "YYYY-MM-DD" (for 'once')
  note?: string; // Optional custom body; defaults to "Time for your reading session."
  skipIfReadToday: boolean;
  updatedAt: number;
}

export interface NotificationPrefs {
  timerAlarmEnabled: boolean;
  liveActivityEnabled: boolean;
  streakReminderEnabled: boolean;
  skipIfReadToday: boolean;
  reminderTime: string; // "HH:MM" 24h format, e.g. "20:30"
  milestonesEnabled: boolean;
  weeklyGoalMinutes: number;
  bookReminders: BookReminderRule[];
}

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  timerAlarmEnabled: true,
  liveActivityEnabled: true,
  streakReminderEnabled: false,
  skipIfReadToday: true,
  reminderTime: '20:30',
  milestonesEnabled: true,
  weeklyGoalMinutes: 120,
  bookReminders: []
};

export interface ReadingStreakStats {
  currentStreak: number;
  longestStreak: number;
  hasReadToday: boolean;
  lastReadDateKey: string;
  weeklyReadMinutes: number;
  weekId: string;
}

export interface MilestoneCelebration {
  id: string;
  title: string;
  subtitle: string;
}

export const STREAK_MILESTONE_DAYS = [3, 7, 14, 30, 60, 100];

export function formatLocalDateKey(ts: number): string {
  const d = new Date(ts);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function shiftLocalDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1, 12, 0, 0, 0);
  dt.setDate(dt.getDate() + deltaDays);
  return formatLocalDateKey(dt.getTime());
}

function getMondayStartKey(now: Date = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0, 0);
  const day = d.getDay(); // 0 = Sun, 1 = Mon ... 6 = Sat
  const diffToMonday = day === 0 ? 6 : day - 1;
  d.setDate(d.getDate() - diffToMonday);
  return formatLocalDateKey(d.getTime());
}

const SHORT_DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON_FIRST_ORDER = [1, 2, 3, 4, 5, 6, 0];

export function formatBookReminderSummary(rule: BookReminderRule): string {
  const timeLabel = rule.time || '20:30';
  if (rule.scheduleType === 'once') {
    const todayKey = formatLocalDateKey(Date.now());
    const tomorrowKey = shiftLocalDateKey(todayKey, 1);
    const targetKey = rule.onceDateKey || todayKey;
    if (targetKey === todayKey) return `Today · ${timeLabel}`;
    if (targetKey === tomorrowKey) return `Tomorrow · ${timeLabel}`;
    const [y, m, d] = targetKey.split('-').map(Number);
    if (y && m && d) {
      const dt = new Date(y, m - 1, d, 12, 0, 0);
      const shortDate = dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      return `${shortDate} · ${timeLabel}`;
    }
    return `Once · ${timeLabel}`;
  }

  const daySet = new Set(rule.daysOfWeek || []);
  if (daySet.size >= 7 || daySet.size === 0) {
    return `Daily · ${timeLabel}`;
  }
  if (
    daySet.size === 5 &&
    [1, 2, 3, 4, 5].every((d) => daySet.has(d))
  ) {
    return `Weekdays · ${timeLabel}`;
  }
  if (daySet.size === 2 && daySet.has(0) && daySet.has(6)) {
    return `Weekends · ${timeLabel}`;
  }
  const ordered = MON_FIRST_ORDER.filter((d) => daySet.has(d)).map((d) => SHORT_DAY_NAMES[d]);
  return `${ordered.join(', ')} · ${timeLabel}`;
}

export function computeReadingStreakStats(sessions: BookReadingSession[]): ReadingStreakStats {
  const todayKey = formatLocalDateKey(Date.now());
  const yesterdayKey = shiftLocalDateKey(todayKey, -1);
  const mondayKey = getMondayStartKey(new Date());

  const daySeconds = new Map<string, number>();
  let weeklySeconds = 0;

  for (const s of sessions) {
    if (!s.dateKey || s.durationSeconds <= 0) continue;
    daySeconds.set(s.dateKey, (daySeconds.get(s.dateKey) || 0) + s.durationSeconds);
    if (s.dateKey >= mondayKey && s.dateKey <= todayKey) {
      weeklySeconds += s.durationSeconds;
    }
  }

  const activeDays = Array.from(daySeconds.keys()).sort();
  const lastReadDateKey = activeDays.length > 0 ? activeDays[activeDays.length - 1] : '';
  const hasReadToday = daySeconds.has(todayKey);

  let currentStreak = 0;
  let cursorKey = hasReadToday ? todayKey : daySeconds.has(yesterdayKey) ? yesterdayKey : '';
  while (cursorKey && daySeconds.has(cursorKey)) {
    currentStreak++;
    cursorKey = shiftLocalDateKey(cursorKey, -1);
  }

  let longestStreak = 0;
  let run = 0;
  let prevKey = '';
  for (const k of activeDays) {
    if (prevKey && shiftLocalDateKey(prevKey, 1) === k) {
      run++;
    } else {
      run = 1;
    }
    if (run > longestStreak) longestStreak = run;
    prevKey = k;
  }

  return {
    currentStreak,
    longestStreak,
    hasReadToday,
    lastReadDateKey,
    weeklyReadMinutes: Math.round(weeklySeconds / 60),
    weekId: mondayKey
  };
}

export function sanitizeBookReminderRules(raw: unknown): BookReminderRule[] {
  if (!Array.isArray(raw)) return [];
  const out: BookReminderRule[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Partial<BookReminderRule>;
    if (typeof r.id !== 'string' || !r.id.trim()) continue;
    if (typeof r.bookId !== 'number' || !Number.isFinite(r.bookId)) continue;
    const scheduleType: BookReminderScheduleType =
      r.scheduleType === 'once' ? 'once' : 'recurring';
    const time =
      typeof r.time === 'string' && /^\d{2}:\d{2}$/.test(r.time) ? r.time : '20:30';
    const daysRaw = Array.isArray(r.daysOfWeek)
      ? r.daysOfWeek.filter((d): d is number => typeof d === 'number' && d >= 0 && d <= 6)
      : [0, 1, 2, 3, 4, 5, 6];
    const daysOfWeek =
      daysRaw.length > 0 ? Array.from(new Set(daysRaw)).sort() : [0, 1, 2, 3, 4, 5, 6];
    const onceDateKey =
      typeof r.onceDateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.onceDateKey)
        ? r.onceDateKey
        : undefined;
    const note = typeof r.note === 'string' ? r.note.slice(0, 120) : '';

    out.push({
      id: r.id.trim(),
      bookId: r.bookId,
      enabled: r.enabled !== false,
      scheduleType,
      time,
      daysOfWeek,
      ...(onceDateKey ? { onceDateKey } : {}),
      ...(note ? { note } : {}),
      skipIfReadToday: r.skipIfReadToday !== false,
      updatedAt: typeof r.updatedAt === 'number' ? r.updatedAt : Date.now()
    });
  }
  return out;
}

export function loadNotificationPrefs(): NotificationPrefs {
  if (typeof window === 'undefined') return DEFAULT_NOTIFICATION_PREFS;
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_NOTIFICATION_PREFS;
    const parsed = JSON.parse(raw) as Partial<NotificationPrefs>;
    return {
      timerAlarmEnabled:
        typeof parsed.timerAlarmEnabled === 'boolean'
          ? parsed.timerAlarmEnabled
          : DEFAULT_NOTIFICATION_PREFS.timerAlarmEnabled,
      liveActivityEnabled:
        typeof parsed.liveActivityEnabled === 'boolean'
          ? parsed.liveActivityEnabled
          : DEFAULT_NOTIFICATION_PREFS.liveActivityEnabled,
      streakReminderEnabled:
        typeof parsed.streakReminderEnabled === 'boolean'
          ? parsed.streakReminderEnabled
          : DEFAULT_NOTIFICATION_PREFS.streakReminderEnabled,
      skipIfReadToday:
        typeof parsed.skipIfReadToday === 'boolean'
          ? parsed.skipIfReadToday
          : DEFAULT_NOTIFICATION_PREFS.skipIfReadToday,
      reminderTime:
        typeof parsed.reminderTime === 'string' && /^\d{2}:\d{2}$/.test(parsed.reminderTime)
          ? parsed.reminderTime
          : DEFAULT_NOTIFICATION_PREFS.reminderTime,
      milestonesEnabled:
        typeof parsed.milestonesEnabled === 'boolean'
          ? parsed.milestonesEnabled
          : DEFAULT_NOTIFICATION_PREFS.milestonesEnabled,
      weeklyGoalMinutes:
        typeof parsed.weeklyGoalMinutes === 'number' && parsed.weeklyGoalMinutes >= 15
          ? parsed.weeklyGoalMinutes
          : DEFAULT_NOTIFICATION_PREFS.weeklyGoalMinutes,
      bookReminders: sanitizeBookReminderRules(parsed.bookReminders)
    };
  } catch {
    return DEFAULT_NOTIFICATION_PREFS;
  }
}

export function saveNotificationPrefs(prefs: NotificationPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

export function hasAnyEnabledPushReminder(prefs: NotificationPrefs, books?: SavedBook[]): boolean {
  if (prefs.streakReminderEnabled) return true;
  if (!prefs.bookReminders || prefs.bookReminders.length === 0) return false;
  if (!books) {
    return prefs.bookReminders.some((r) => r.enabled);
  }
  const finishedSet = new Set<number>();
  const existingSet = new Set<number>();
  for (const b of books) {
    if (b.id !== undefined) {
      existingSet.add(b.id);
      if (b.readingStatus === 'finished') finishedSet.add(b.id);
    }
  }
  return prefs.bookReminders.some(
    (r) => r.enabled && existingSet.has(r.bookId) && !finishedSet.has(r.bookId)
  );
}

function getOrCreateDeviceCredentials(): { deviceId: string; deviceSecret: string } {
  let deviceId: string;
  let deviceSecret: string;
  try {
    deviceId = localStorage.getItem(DEVICE_ID_KEY) || '';
    deviceSecret = localStorage.getItem(DEVICE_SECRET_KEY) || '';
    if (!deviceId || deviceId.length < 12) {
      deviceId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
      localStorage.setItem(DEVICE_ID_KEY, deviceId);
    }
    if (!deviceSecret || deviceSecret.length < 12) {
      deviceSecret =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `${crypto.randomUUID()}-${crypto.randomUUID()}`
          : `sec-${Date.now()}-${Math.random().toString(36).slice(2, 14)}`;
      localStorage.setItem(DEVICE_SECRET_KEY, deviceSecret);
    }
  } catch {
    deviceId = `ephem-${Date.now()}`;
    deviceSecret = `ephem-sec-${Date.now()}`;
  }
  return { deviceId, deviceSecret };
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isIOSNonStandaloneBrowser(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator?.userAgent || '';
  if (/Android/i.test(ua)) return false;
  const isIOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (window.navigator?.platform === 'MacIntel' && window.navigator?.maxTouchPoints > 1);
  if (!isIOS) return false;
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window.navigator as any)?.standalone === true;
  return !isStandalone;
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

async function ensureServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing) return existing;
    await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
    return await navigator.serviceWorker.ready;
  } catch {
    return null;
  }
}

export interface SyncedBookReminderPayload {
  id: string;
  bookId: number;
  bookTitle: string;
  enabled: boolean;
  isFinished: boolean;
  scheduleType: BookReminderScheduleType;
  time: string;
  daysOfWeek: number[];
  onceDateKey: string;
  note: string;
  skipIfReadToday: boolean;
  lastReadDateKey: string;
  updatedAt: number;
}

export interface SmartPushSyncContext {
  prefs: NotificationPrefs;
  stats: ReadingStreakStats;
  activeBookTitle?: string;
  books?: SavedBook[];
  sessions?: BookReadingSession[];
}

function buildSyncedBookReminders(
  prefs: NotificationPrefs,
  books: SavedBook[] = [],
  sessions: BookReadingSession[] = []
): SyncedBookReminderPayload[] {
  if (!prefs.bookReminders || prefs.bookReminders.length === 0) return [];
  const bookById = new Map<number, SavedBook>();
  for (const b of books) {
    if (b.id !== undefined) bookById.set(b.id, b);
  }
  const lastReadByBook = new Map<number, string>();
  for (const s of sessions) {
    if (!s.dateKey || s.durationSeconds <= 0) continue;
    const prev = lastReadByBook.get(s.bookId);
    if (!prev || s.dateKey > prev) {
      lastReadByBook.set(s.bookId, s.dateKey);
    }
  }

  const payloads: SyncedBookReminderPayload[] = [];
  for (const rule of prefs.bookReminders) {
    const book = bookById.get(rule.bookId);
    if (books.length > 0 && !book) continue;
    payloads.push({
      id: rule.id,
      bookId: rule.bookId,
      bookTitle: (book?.title || 'Time to Read').slice(0, 72),
      enabled: rule.enabled,
      isFinished: book?.readingStatus === 'finished',
      scheduleType: rule.scheduleType,
      time: rule.time,
      daysOfWeek: rule.daysOfWeek,
      onceDateKey: rule.onceDateKey || '',
      note: (rule.note || '').trim().slice(0, 120),
      skipIfReadToday: rule.skipIfReadToday !== false,
      lastReadDateKey: lastReadByBook.get(rule.bookId) || '',
      updatedAt: rule.updatedAt
    });
  }
  return payloads;
}

function buildSyncRequestBody(
  ctx: SmartPushSyncContext,
  subscriptionJson: PushSubscriptionJSON
) {
  const { deviceId, deviceSecret } = getOrCreateDeviceCredentials();
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  return {
    appEdition: APP_EDITION,
    deviceId,
    deviceSecret,
    subscription: subscriptionJson,
    enabled: Boolean(ctx.prefs.streakReminderEnabled),
    skipIfReadToday: ctx.prefs.skipIfReadToday !== false,
    reminderTime: ctx.prefs.reminderTime,
    timeZone,
    lastReadDateKey: ctx.stats.lastReadDateKey,
    currentStreak: ctx.stats.currentStreak,
    weeklyGoalMinutes: ctx.prefs.weeklyGoalMinutes,
    weeklyReadMinutes: ctx.stats.weeklyReadMinutes,
    activeBookTitle: ctx.activeBookTitle || '',
    bookReminders: buildSyncedBookReminders(ctx.prefs, ctx.books, ctx.sessions)
  };
}

export async function enableAndSubscribeSmartPush(
  ctx: SmartPushSyncContext,
  options?: { successMessage?: string }
): Promise<{ ok: boolean; message: string }> {
  if (isIOSNonStandaloneBrowser()) {
    return {
      ok: false,
      message: 'On iPhone, open Shelf from your Home Screen icon to enable push reminders.'
    };
  }
  if (!isWebPushSupported()) {
    return {
      ok: false,
      message: 'Push notifications are not supported in this browser.'
    };
  }

  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      return {
        ok: false,
        message: 'Notification permission was blocked — enable it in browser/phone settings.'
      };
    }

    const reg = await ensureServiceWorkerRegistration();
    if (!reg) {
      return { ok: false, message: 'Could not activate notification service worker.' };
    }

    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY)
      });
    }

    const res = await fetch(`${SMART_PUSH_WORKER_URL}/api/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildSyncRequestBody(ctx, sub.toJSON()))
    });

    if (!res.ok) {
      return { ok: false, message: 'Could not sync reminder schedule with push server.' };
    }

    return {
      ok: true,
      message:
        options?.successMessage || `✓ Daily reminder active for ${ctx.prefs.reminderTime}`
    };
  } catch {
    return { ok: false, message: 'Failed to subscribe to push notifications.' };
  }
}

export async function syncSmartPushMetadata(ctx: SmartPushSyncContext): Promise<void> {
  const anyActive =
    ctx.prefs.streakReminderEnabled ||
    (ctx.prefs.bookReminders && ctx.prefs.bookReminders.length > 0);
  if (!anyActive || !isWebPushSupported()) return;
  try {
    if (Notification.permission !== 'granted') return;
    const reg = await ensureServiceWorkerRegistration();
    if (!reg) return;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager
        .subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY)
        })
        .catch(() => null);
    }
    if (!sub) return;

    await fetch(`${SMART_PUSH_WORKER_URL}/api/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildSyncRequestBody(ctx, sub.toJSON()))
    });
  } catch {
    // non-blocking background sync
  }
}

export async function disableSmartPushSubscription(): Promise<void> {
  try {
    const { deviceId, deviceSecret } = getOrCreateDeviceCredentials();
    await fetch(`${SMART_PUSH_WORKER_URL}/api/unsubscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId, deviceSecret })
    });
  } catch {
    // ignore network failure on disable
  }
}

export async function triggerTestSmartPush(
  activeBookTitle?: string,
  delayMs = 6000,
  customBookTest?: { bookId: number; bookTitle: string; note?: string }
): Promise<{ ok: boolean; message: string }> {
  if (!isWebPushSupported() || Notification.permission !== 'granted') {
    return { ok: false, message: 'Enable push reminders first.' };
  }
  try {
    const reg = await ensureServiceWorkerRegistration();
    if (!reg) {
      return { ok: false, message: 'Could not access Service Worker.' };
    }
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager
        .subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY)
        })
        .catch(() => null);
    }
    if (!sub) {
      return { ok: false, message: 'No active push subscription — toggle OFF and ON again.' };
    }

    const res = await fetch(`${SMART_PUSH_WORKER_URL}/api/test-push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        appEdition: APP_EDITION,
        subscription: sub.toJSON(),
        activeBookTitle: activeBookTitle || '',
        delayMs,
        ...(customBookTest
          ? {
              customTitle: customBookTest.bookTitle,
              customBody: customBookTest.note?.trim() || 'Time for your reading session.',
              url: `./?focusBookId=${encodeURIComponent(String(customBookTest.bookId))}`,
              bookId: customBookTest.bookId
            }
          : {})
      })
    });
    const data = (await res.json().catch(() => null)) as { ok?: boolean } | null;
    if (res.ok && data?.ok) {
      return {
        ok: true,
        message:
          delayMs > 0
            ? `✓ Arriving in ${Math.round(delayMs / 1000)}s — close app or lock your phone now.`
            : '✓ Test push sent.'
      };
    }
    return { ok: false, message: 'Push server could not deliver test notification.' };
  } catch {
    return { ok: false, message: 'Network error while sending test push.' };
  }
}

export async function scheduleBackgroundReadingTimerPush(
  dueAtMs: number,
  minutes: number,
  bookTitle: string,
  bookId?: number
): Promise<void> {
  if (!isWebPushSupported()) return;
  try {
    if (Notification.permission !== 'granted') return;
    const reg = await ensureServiceWorkerRegistration();
    if (!reg) return;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager
        .subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY)
        })
        .catch(() => null);
    }
    if (!sub) return;

    const { deviceId, deviceSecret } = getOrCreateDeviceCredentials();
    await fetch(`${SMART_PUSH_WORKER_URL}/api/timer-schedule`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        appEdition: APP_EDITION,
        deviceId,
        deviceSecret,
        subscription: sub.toJSON(),
        timerId: `${deviceId}-${dueAtMs}`,
        dueAtMs,
        minutes,
        bookTitle,
        ...(typeof bookId === 'number' ? { bookId } : {})
      })
    });
  } catch {
    // non-blocking background timer sync
  }
}

export async function cancelBackgroundReadingTimerPush(): Promise<void> {
  if (!isWebPushSupported()) return;
  try {
    const { deviceId, deviceSecret } = getOrCreateDeviceCredentials();
    await fetch(`${SMART_PUSH_WORKER_URL}/api/timer-cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId, deviceSecret })
    });
  } catch {
    // non-blocking cancel
  }
}

export async function fireLocalSystemNotification(
  title: string,
  body: string,
  tag = 'books-app-v3-local-alert',
  focusBookId?: number
): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  const targetUrl =
    typeof focusBookId === 'number' ? `./?focusBookId=${encodeURIComponent(String(focusBookId))}` : './';
  try {
    const reg = await ensureServiceWorkerRegistration();
    if (reg && 'showNotification' in reg) {
      await reg.showNotification(title, {
        body,
        icon: './icon-192.png?v=3.0.6',
        badge: './icon-192.png?v=3.0.6',
        tag,
        data: {
          url: targetUrl,
          bookId: typeof focusBookId === 'number' ? focusBookId : null
        }
      });
      return;
    }
    new Notification(title, { body, icon: './icon-192.png?v=3.0.6', tag });
  } catch {
    // ignore if platform blocks foreground Notification constructor
  }
}

export function detectUnlockedMilestone(
  prevStats: ReadingStreakStats,
  nextStats: ReadingStreakStats,
  prefs: NotificationPrefs
): MilestoneCelebration | null {
  if (!prefs.milestonesEnabled) return null;

  let celebrated: Record<string, boolean> = {};
  try {
    const raw = localStorage.getItem(CELEBRATED_MILESTONES_KEY);
    if (raw) celebrated = JSON.parse(raw);
  } catch {
    celebrated = {};
  }

  const markCelebrated = (id: string) => {
    celebrated[id] = true;
    try {
      localStorage.setItem(CELEBRATED_MILESTONES_KEY, JSON.stringify(celebrated));
    } catch {
      // ignore
    }
  };

  // 1. Check Streak Day Milestones (3, 7, 14, 30, 60, 100 days)
  for (const milestoneDays of STREAK_MILESTONE_DAYS) {
    if (prevStats.currentStreak < milestoneDays && nextStats.currentStreak >= milestoneDays) {
      const id = `streak-${milestoneDays}-${nextStats.lastReadDateKey}`;
      if (!celebrated[id]) {
        markCelebrated(id);
        return {
          id,
          title: `${milestoneDays}-Day Streak`,
          subtitle: `You've read ${milestoneDays} days in a row.`
        };
      }
    }
  }

  // 2. Check Weekly Reading Goal Milestone
  if (
    prefs.weeklyGoalMinutes > 0 &&
    prevStats.weeklyReadMinutes < prefs.weeklyGoalMinutes &&
    nextStats.weeklyReadMinutes >= prefs.weeklyGoalMinutes
  ) {
    const id = `weekgoal-${nextStats.weekId}-${prefs.weeklyGoalMinutes}`;
    if (!celebrated[id]) {
      markCelebrated(id);
      const goalHrs =
        prefs.weeklyGoalMinutes >= 60
          ? prefs.weeklyGoalMinutes % 60 === 0
            ? `${prefs.weeklyGoalMinutes / 60}h`
            : `${Math.floor(prefs.weeklyGoalMinutes / 60)}h ${prefs.weeklyGoalMinutes % 60}m`
          : `${prefs.weeklyGoalMinutes}m`;
      return {
        id,
        title: 'Weekly Goal Met',
        subtitle: `${nextStats.weeklyReadMinutes}m read this week (${goalHrs} goal).`
      };
    }
  }

  return null;
}
