// Shelf Smart Push Cloudflare Worker (RFC 8292 VAPID ES256 + RFC 8291 aes128gcm Web Push + SQLite Durable Object Exact-Millisecond Timer Alarms + Per-Book Reminders)
// Live URL: https://shelf-smart-push.estebanrr1010-shelf.workers.dev
// Note: VAPID_PRIVATE_JWK is stored exclusively in Cloudflare secret_text binding (never in source control).
// Backward compatibility: v2 subscriptions (appEdition !== 'v3') retain legacy v2 copy untouched.

import { DurableObject } from 'cloudflare:workers';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

const INDEX_KV_KEY = 'push:index_v1';

function jsonResp(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS
    }
  });
}

function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

function b64UrlEncode(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64UrlDecode(str) {
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  const b64 = (str + pad).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function concatBytes(...arrays) {
  const total = arrays.reduce((acc, a) => acc + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

async function hmacSha256(keyBytes, dataBytes) {
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, dataBytes);
  return new Uint8Array(sig);
}

async function hkdfExtractAndExpand(salt, ikm, info, length) {
  const prk = await hmacSha256(salt, ikm);
  const infoPlusOne = concatBytes(info, new Uint8Array([1]));
  const okm = await hmacSha256(prk, infoPlusOne);
  return okm.slice(0, length);
}

async function createVapidJwt(endpointUrl, vapidSubject, privateJwk) {
  const parsed = new URL(endpointUrl);
  const audience = `${parsed.protocol}//${parsed.host}`;
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const enc = new TextEncoder();

  const headerB64 = b64UrlEncode(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payloadB64 = b64UrlEncode(
    enc.encode(JSON.stringify({ aud: audience, exp, sub: vapidSubject }))
  );
  const unsignedToken = `${headerB64}.${payloadB64}`;

  const signingKey = await crypto.subtle.importKey(
    'jwk',
    privateJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    signingKey,
    enc.encode(unsignedToken)
  );

  return `${unsignedToken}.${b64UrlEncode(new Uint8Array(signature))}`;
}

async function encryptWebPushPayload(subscription, payloadObj) {
  const enc = new TextEncoder();
  const uaPublicBytes = b64UrlDecode(subscription.keys.p256dh);
  const authSecretBytes = b64UrlDecode(subscription.keys.auth);

  const clientPublicKey = await crypto.subtle.importKey(
    'raw',
    uaPublicBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    []
  );
  const asKeyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const asPublicBytes = new Uint8Array(
    await crypto.subtle.exportKey('raw', asKeyPair.publicKey)
  );
  const ecdhSecretBytes = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'ECDH', public: clientPublicKey },
      asKeyPair.privateKey,
      256
    )
  );

  const keyInfo = concatBytes(enc.encode('WebPush: info\0'), uaPublicBytes, asPublicBytes);
  const ikm = await hkdfExtractAndExpand(authSecretBytes, ecdhSecretBytes, keyInfo, 32);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdfExtractAndExpand(
    salt,
    ikm,
    enc.encode('Content-Encoding: aes128gcm\0'),
    16
  );
  const nonce = await hkdfExtractAndExpand(
    salt,
    ikm,
    enc.encode('Content-Encoding: nonce\0'),
    12
  );

  const plaintext = enc.encode(JSON.stringify(payloadObj));
  const paddedPlaintext = concatBytes(plaintext, new Uint8Array([2]));

  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, paddedPlaintext)
  );

  const rsBytes = new Uint8Array(4);
  new DataView(rsBytes.buffer).setUint32(0, 4096, false);
  const header = concatBytes(salt, rsBytes, new Uint8Array([asPublicBytes.length]), asPublicBytes);
  return concatBytes(header, ciphertext);
}

async function sendEncryptedWebPush(subscription, payloadObj, env) {
  const privateJwk = JSON.parse(env.VAPID_PRIVATE_JWK);
  const jwt = await createVapidJwt(
    subscription.endpoint,
    env.VAPID_SUBJECT || 'mailto:estebanrr1010@gmail.com',
    privateJwk
  );
  const bodyBytes = await encryptWebPushPayload(subscription, payloadObj);

  // IMPORTANT FOR iOS APNs (web.push.apple.com):
  // Urgency: 'high' maps to apns-priority: 10 so iOS immediately wakes the Lock Screen
  // and displays the push notification even when the PWA is closed or the phone is locked!
  return fetch(subscription.endpoint, {
    method: 'POST',
    headers: {
      Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}`,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '43200',
      Urgency: 'high'
    },
    body: bodyBytes
  });
}

function getLocalClockInZone(timeZone) {
  let fmt;
  try {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
  } catch {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
  }
  const parts = Object.fromEntries(fmt.formatToParts(new Date()).map((p) => [p.type, p.value]));
  const year = Number(parts.year || 2026);
  const month = Number(parts.month || 1);
  const day = Number(parts.day || 1);
  const hour = Number(parts.hour || 0) % 24;
  const minute = Number(parts.minute || 0);
  // Calendar weekday 0=Sun..6=Sat in the user's local timezone
  const dayOfWeek = new Date(Date.UTC(year, month - 1, day, 12, 0, 0)).getUTCDay();
  return {
    localDateKey: `${parts.year}-${parts.month}-${parts.day}`,
    minutesOfDay: hour * 60 + minute,
    dayOfWeek
  };
}

function buildTimerCompletePushPayload(appEdition, minutes, bookTitle, timerId) {
  if (appEdition === 'v3') {
    return {
      title: "Time's Up",
      body: `${minutes}m read in "${bookTitle}". Tap to save or extend.`,
      tag: `shelf-timer-${timerId}`,
      url: './'
    };
  }
  return {
    title: '⏱️ Reading Timer Complete',
    body: `${minutes}m session finished for "${bookTitle}". Tap to save or add +5m / +10m.`,
    tag: `shelf-timer-${timerId}`,
    url: './'
  };
}

function buildDailyStreakPushPayload(appEdition, streakCount, activeBookTitle, localDateKey) {
  if (appEdition === 'v3') {
    const title = streakCount > 0 ? `${streakCount}-Day Streak` : 'Time to Read';
    const body =
      streakCount > 0
        ? activeBookTitle
          ? `Read a few pages of "${activeBookTitle}" tonight.`
          : 'Read a few minutes to keep your streak.'
        : activeBookTitle
        ? `Spend a few quiet minutes with "${activeBookTitle}".`
        : 'Take 10 quiet minutes with a book.';
    return {
      title,
      body,
      tag: `shelf-streak-${localDateKey}-${Date.now()}`,
      url: './'
    };
  }

  const title =
    streakCount > 0
      ? `🔥 Keep your ${streakCount}-day reading streak alive!`
      : '📖 Time for a quiet reading session';
  const body = activeBookTitle
    ? `Open "${activeBookTitle}" for a few minutes tonight to log today's reading.`
    : 'Even 10 minutes with a book tonight keeps your Shelf progress moving.';
  return {
    title,
    body,
    tag: `shelf-streak-${localDateKey}-${Date.now()}`,
    url: './'
  };
}

function sanitizeIncomingBookReminders(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  for (const item of rawList.slice(0, 50)) {
    if (!item || typeof item !== 'object') continue;
    if (typeof item.id !== 'string' || !item.id.trim()) continue;
    const bookId = Number(item.bookId);
    if (!Number.isFinite(bookId) || bookId <= 0) continue;
    const scheduleType = item.scheduleType === 'once' ? 'once' : 'recurring';
    const time =
      typeof item.time === 'string' && /^\d{2}:\d{2}$/.test(item.time) ? item.time : '20:30';
    const daysRaw = Array.isArray(item.daysOfWeek)
      ? item.daysOfWeek.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
      : [0, 1, 2, 3, 4, 5, 6];
    const daysOfWeek = daysRaw.length > 0 ? Array.from(new Set(daysRaw)).sort() : [0, 1, 2, 3, 4, 5, 6];
    const onceDateKey =
      typeof item.onceDateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.onceDateKey)
        ? item.onceDateKey
        : '';
    out.push({
      id: item.id.trim().slice(0, 64),
      bookId,
      bookTitle:
        typeof item.bookTitle === 'string' && item.bookTitle.trim()
          ? item.bookTitle.trim().slice(0, 72)
          : 'Time to Read',
      enabled: item.enabled !== false,
      isFinished: item.isFinished === true,
      scheduleType,
      time,
      daysOfWeek,
      onceDateKey,
      note: typeof item.note === 'string' ? item.note.trim().slice(0, 120) : '',
      skipIfReadToday: item.skipIfReadToday !== false,
      lastReadDateKey:
        typeof item.lastReadDateKey === 'string' ? item.lastReadDateKey.slice(0, 12) : '',
      updatedAt: Number(item.updatedAt) || 0,
      firedOnce: item.firedOnce === true
    });
  }
  return out;
}

async function getDeviceIndex(env) {
  const arr = await env.SHELF_PUSH_KV.get(INDEX_KV_KEY, 'json');
  return Array.isArray(arr) ? arr : [];
}

async function addDeviceToIndex(env, kvKey) {
  const current = await getDeviceIndex(env);
  if (!current.includes(kvKey)) {
    current.push(kvKey);
    await env.SHELF_PUSH_KV.put(INDEX_KV_KEY, JSON.stringify(current));
  }
}

async function removeDeviceFromIndex(env, kvKey) {
  const current = await getDeviceIndex(env);
  const next = current.filter((k) => k !== kvKey);
  if (next.length !== current.length) {
    await env.SHELF_PUSH_KV.put(INDEX_KV_KEY, JSON.stringify(next));
  }
}

export class ReadingTimerAlarmDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS active_timer (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          timer_id TEXT NOT NULL,
          due_at_ms INTEGER NOT NULL,
          minutes INTEGER NOT NULL,
          book_title TEXT NOT NULL,
          subscription_json TEXT NOT NULL,
          app_edition TEXT NOT NULL DEFAULT 'v2'
        )
      `);
      const cols = this.ctx.storage.sql.exec('PRAGMA table_info(active_timer)').toArray();
      if (!cols.some((c) => c.name === 'app_edition')) {
        this.ctx.storage.sql.exec(
          "ALTER TABLE active_timer ADD COLUMN app_edition TEXT NOT NULL DEFAULT 'v2'"
        );
      }
    });
  }

  async scheduleTimer(spec) {
    const edition = spec.appEdition === 'v3' ? 'v3' : 'v2';
    this.ctx.storage.sql.exec(
      `INSERT INTO active_timer (id, timer_id, due_at_ms, minutes, book_title, subscription_json, app_edition)
       VALUES (1, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         timer_id = excluded.timer_id,
         due_at_ms = excluded.due_at_ms,
         minutes = excluded.minutes,
         book_title = excluded.book_title,
         subscription_json = excluded.subscription_json,
         app_edition = excluded.app_edition`,
      spec.timerId,
      spec.dueAtMs,
      spec.minutes,
      spec.bookTitle,
      JSON.stringify(spec.subscription),
      edition
    );
    await this.ctx.storage.setAlarm(spec.dueAtMs);
    return { ok: true, timerId: spec.timerId, dueAtMs: spec.dueAtMs };
  }

  async cancelTimer() {
    this.ctx.storage.sql.exec('DELETE FROM active_timer WHERE id = 1');
    await this.ctx.storage.deleteAlarm();
    return { ok: true };
  }

  async alarm() {
    const rows = this.ctx.storage.sql
      .exec(
        'SELECT timer_id, minutes, book_title, subscription_json, app_edition FROM active_timer WHERE id = 1'
      )
      .toArray();
    if (rows.length === 0) return;
    const row = rows[0];
    this.ctx.storage.sql.exec('DELETE FROM active_timer WHERE id = 1');

    const subscription = JSON.parse(row.subscription_json);
    const payload = buildTimerCompletePushPayload(
      row.app_edition,
      row.minutes,
      row.book_title,
      row.timer_id
    );
    const res = await sendEncryptedWebPush(subscription, payload, this.env);
    console.log(
      JSON.stringify({
        event: 'do_timer_alarm_fired',
        timerId: row.timer_id,
        edition: row.app_edition || 'v2',
        pushStatus: res.status
      })
    );
  }
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    const url = new URL(request.url);

    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/api/health')) {
      return jsonResp({
        ok: true,
        service: 'shelf-smart-push',
        vapidPublicKey: env.VAPID_PUBLIC_KEY
      });
    }

    if (request.method === 'POST' && url.pathname === '/api/sync') {
      const body = await request.json().catch(() => null);
      if (
        !body ||
        typeof body.deviceId !== 'string' ||
        body.deviceId.length < 8 ||
        typeof body.deviceSecret !== 'string' ||
        !body.subscription?.endpoint ||
        !body.subscription?.keys?.p256dh ||
        !body.subscription?.keys?.auth
      ) {
        return jsonResp({ ok: false, error: 'Invalid sync payload' }, 400);
      }

      const kvKey = `sub:${body.deviceId}`;
      const existing = await env.SHELF_PUSH_KV.get(kvKey, 'json');
      if (existing && existing.deviceSecret && existing.deviceSecret !== body.deviceSecret) {
        return jsonResp({ ok: false, error: 'Device secret mismatch' }, 403);
      }

      const appEdition = body.appEdition === 'v3' ? 'v3' : existing?.appEdition || 'v2';
      const incomingTime =
        typeof body.reminderTime === 'string' && /^\d{2}:\d{2}$/.test(body.reminderTime)
          ? body.reminderTime
          : '20:30';
      const timeZone = typeof body.timeZone === 'string' ? body.timeZone : 'UTC';
      const { localDateKey, minutesOfDay } = getLocalClockInZone(timeZone);
      const [rh, rm] = incomingTime.split(':').map(Number);
      const targetMin = (rh || 20) * 60 + (rm || 30);

      // If the user explicitly changed their reminderTime to an upcoming time today,
      // allow today's reminder to fire at that new time even if they already read earlier today!
      const timeChanged = existing && existing.reminderTime !== incomingTime;
      let lastNotifiedDateKey = existing?.lastNotifiedDateKey || '';
      let forceRemindDateKey = existing?.forceRemindDateKey || '';

      if (timeChanged && targetMin >= minutesOfDay) {
        if (lastNotifiedDateKey === localDateKey) {
          lastNotifiedDateKey = '';
        }
        forceRemindDateKey = localDateKey;
      } else if (body.forceRemindToday === true && targetMin >= minutesOfDay) {
        lastNotifiedDateKey = '';
        forceRemindDateKey = localDateKey;
      }

      // Reconcile per-book reminders & notified/force maps
      const incomingBookReminders = sanitizeIncomingBookReminders(body.bookReminders);
      const prevBookMap = new Map(
        Array.isArray(existing?.bookReminders)
          ? existing.bookReminders.map((r) => [r.id, r])
          : []
      );
      const prevNotifiedMap =
        existing?.bookReminderNotifiedMap && typeof existing.bookReminderNotifiedMap === 'object'
          ? existing.bookReminderNotifiedMap
          : {};
      const prevForceMap =
        existing?.bookReminderForceMap && typeof existing.bookReminderForceMap === 'object'
          ? existing.bookReminderForceMap
          : {};
      const nextBookNotifiedMap = {};
      const nextBookForceMap = {};

      for (const br of incomingBookReminders) {
        const prevBr = prevBookMap.get(br.id);
        if (prevNotifiedMap[br.id]) {
          nextBookNotifiedMap[br.id] = prevNotifiedMap[br.id];
        }
        if (prevForceMap[br.id]) {
          nextBookForceMap[br.id] = prevForceMap[br.id];
        }

        const [bh, bm] = br.time.split(':').map(Number);
        const bTargetMin = (Number.isFinite(bh) ? bh : 20) * 60 + (Number.isFinite(bm) ? bm : 30);
        const wasRescheduledOrEnabled =
          !prevBr ||
          prevBr.time !== br.time ||
          prevBr.scheduleType !== br.scheduleType ||
          prevBr.onceDateKey !== br.onceDateKey ||
          (!prevBr.enabled && br.enabled);

        if (prevBr && prevBr.firedOnce && !wasRescheduledOrEnabled) {
          br.firedOnce = true;
        }

        if (wasRescheduledOrEnabled && br.enabled && bTargetMin >= minutesOfDay) {
          if (nextBookNotifiedMap[br.id] === localDateKey) {
            delete nextBookNotifiedMap[br.id];
          }
          nextBookForceMap[br.id] = localDateKey;
          br.firedOnce = false;
        }
      }

      const record = {
        appEdition,
        deviceId: body.deviceId,
        deviceSecret: body.deviceSecret,
        subscription: body.subscription,
        enabled: body.enabled !== false,
        skipIfReadToday: body.skipIfReadToday !== false,
        reminderTime: incomingTime,
        timeZone,
        lastReadDateKey: typeof body.lastReadDateKey === 'string' ? body.lastReadDateKey : '',
        currentStreak: Number(body.currentStreak) || 0,
        weeklyGoalMinutes: Number(body.weeklyGoalMinutes) || 120,
        weeklyReadMinutes: Number(body.weeklyReadMinutes) || 0,
        activeBookTitle:
          typeof body.activeBookTitle === 'string' ? body.activeBookTitle.slice(0, 90) : '',
        lastNotifiedDateKey,
        forceRemindDateKey,
        bookReminders: incomingBookReminders,
        bookReminderNotifiedMap: nextBookNotifiedMap,
        bookReminderForceMap: nextBookForceMap,
        pendingTimer: existing?.pendingTimer || null,
        updatedAt: Date.now()
      };

      await env.SHELF_PUSH_KV.put(kvKey, JSON.stringify(record), {
        expirationTtl: 60 * 60 * 24 * 120
      });
      await addDeviceToIndex(env, kvKey);
      console.log(
        JSON.stringify({
          event: 'sync_subscription',
          deviceId: body.deviceId,
          edition: appEdition,
          bookRemindersCount: incomingBookReminders.length
        })
      );
      return jsonResp({ ok: true });
    }

    if (request.method === 'POST' && url.pathname === '/api/unsubscribe') {
      const body = await request.json().catch(() => null);
      if (!body?.deviceId || !body?.deviceSecret) {
        return jsonResp({ ok: false, error: 'Missing credentials' }, 400);
      }
      const kvKey = `sub:${body.deviceId}`;
      const existing = await env.SHELF_PUSH_KV.get(kvKey, 'json');
      if (existing && existing.deviceSecret === body.deviceSecret) {
        await env.SHELF_PUSH_KV.delete(kvKey);
        await removeDeviceFromIndex(env, kvKey);
      }
      return jsonResp({ ok: true });
    }

    if (request.method === 'POST' && url.pathname === '/api/test-push') {
      const body = await request.json().catch(() => null);
      if (!body?.subscription?.endpoint) {
        return jsonResp({ ok: false, error: 'Missing subscription' }, 400);
      }
      const delayMs = Math.min(12000, Math.max(0, Number(body.delayMs) || 0));
      const isV3 = body.appEdition === 'v3';

      let payload;
      if (isV3) {
        const customTitle =
          typeof body.customTitle === 'string' && body.customTitle.trim()
            ? body.customTitle.trim().slice(0, 64)
            : 'Notifications On';
        const customBody =
          typeof body.customBody === 'string' && body.customBody.trim()
            ? body.customBody.trim().slice(0, 120)
            : 'Lock-screen alerts are working.';
        const targetUrl =
          typeof body.url === 'string' && body.url.startsWith('./') ? body.url : './';
        payload = {
          title: customTitle,
          body: customBody,
          tag: `shelf-test-${Date.now()}`,
          url: targetUrl,
          ...(typeof body.bookId === 'number' ? { bookId: body.bookId } : {})
        };
      } else {
        const bookPart = body.activeBookTitle ? ` Pick up "${body.activeBookTitle}" anytime.` : '';
        payload = {
          title: '📚 Shelf Notifications Connected',
          body: `Lock-screen push delivery is working!${bookPart}`,
          tag: `shelf-test-${Date.now()}`,
          url: './'
        };
      }

      if (delayMs > 0) {
        ctx.waitUntil(
          (async () => {
            await sleepMs(delayMs);
            await sendEncryptedWebPush(body.subscription, payload, env);
          })()
        );
        return jsonResp({ ok: true, scheduledDelayMs: delayMs });
      }

      const pushRes = await sendEncryptedWebPush(body.subscription, payload, env);
      return jsonResp({ ok: pushRes.ok, status: pushRes.status });
    }

    // Exact-millisecond Durable Object Reading Table Timer 00:00 push alarm
    if (request.method === 'POST' && url.pathname === '/api/timer-schedule') {
      const body = await request.json().catch(() => null);
      if (
        !body ||
        typeof body.deviceId !== 'string' ||
        body.deviceId.length < 8 ||
        typeof body.deviceSecret !== 'string' ||
        typeof body.dueAtMs !== 'number'
      ) {
        return jsonResp({ ok: false, error: 'Invalid timer payload' }, 400);
      }

      const kvKey = `sub:${body.deviceId}`;
      const existing = await env.SHELF_PUSH_KV.get(kvKey, 'json');
      if (existing && existing.deviceSecret && existing.deviceSecret !== body.deviceSecret) {
        return jsonResp({ ok: false, error: 'Device secret mismatch' }, 403);
      }

      const subscription = body.subscription?.endpoint
        ? body.subscription
        : existing?.subscription;
      if (!subscription?.endpoint) {
        return jsonResp({ ok: false, error: 'No push subscription on device' }, 400);
      }

      const appEdition = body.appEdition === 'v3' ? 'v3' : existing?.appEdition || 'v2';

      if (!existing) {
        await env.SHELF_PUSH_KV.put(
          kvKey,
          JSON.stringify({
            appEdition,
            deviceId: body.deviceId,
            deviceSecret: body.deviceSecret,
            subscription,
            enabled: false,
            reminderTime: '20:30',
            timeZone: 'UTC',
            bookReminders: [],
            updatedAt: Date.now()
          }),
          { expirationTtl: 60 * 60 * 24 * 120 }
        );
      }

      const timerId = String(body.timerId || Date.now());
      const bookTitle =
        typeof body.bookTitle === 'string' && body.bookTitle.trim()
          ? body.bookTitle.trim().slice(0, 80)
          : 'your book';
      const minutes = Math.max(1, Math.round(Number(body.minutes) || 25));

      const stub = env.TIMER_ALARM_DO.getByName(body.deviceId);
      const scheduled = await stub.scheduleTimer({
        appEdition,
        timerId,
        dueAtMs: body.dueAtMs,
        minutes,
        bookTitle,
        subscription
      });
      return jsonResp(scheduled);
    }

    if (request.method === 'POST' && url.pathname === '/api/timer-cancel') {
      const body = await request.json().catch(() => null);
      if (!body?.deviceId || !body?.deviceSecret) {
        return jsonResp({ ok: false, error: 'Missing credentials' }, 400);
      }
      const kvKey = `sub:${body.deviceId}`;
      const existing = await env.SHELF_PUSH_KV.get(kvKey, 'json');
      if (existing && existing.deviceSecret && existing.deviceSecret !== body.deviceSecret) {
        return jsonResp({ ok: false, error: 'Device secret mismatch' }, 403);
      }
      const stub = env.TIMER_ALARM_DO.getByName(body.deviceId);
      await stub.cancelTimer();
      return jsonResp({ ok: true });
    }

    return jsonResp({ ok: false, error: 'Not found' }, 404);
  },

  async scheduled(_controller, env, ctx) {
    let keys = await getDeviceIndex(env);
    if (keys.length === 0) {
      const listRes = await env.SHELF_PUSH_KV.list({ prefix: 'sub:' });
      keys = listRes.keys.map((k) => k.name);
      if (keys.length > 0) {
        await env.SHELF_PUSH_KV.put(INDEX_KV_KEY, JSON.stringify(keys));
      }
    }

    let delivered = 0;
    let bookRemindersDelivered = 0;
    let timersDelivered = 0;
    let skipped = 0;
    const nowMs = Date.now();

    for (const kvKey of keys) {
      const rec = await env.SHELF_PUSH_KV.get(kvKey, 'json');
      if (!rec || !rec.subscription?.endpoint) {
        await removeDeviceFromIndex(env, kvKey);
        skipped++;
        continue;
      }

      const appEdition = rec.appEdition === 'v3' ? 'v3' : 'v2';
      let subscriptionGone = false;
      let recDirty = false;

      // 1. Legacy pendingTimer fallback check
      if (rec.pendingTimer && typeof rec.pendingTimer.dueAtMs === 'number') {
        const remMs = rec.pendingTimer.dueAtMs - nowMs;
        if (remMs <= 0) {
          const tInfo = rec.pendingTimer;
          rec.pendingTimer = null;
          recDirty = true;
          const tRes = await sendEncryptedWebPush(
            rec.subscription,
            buildTimerCompletePushPayload(appEdition, tInfo.minutes, tInfo.bookTitle, tInfo.timerId),
            env
          ).catch(() => null);
          if (tRes && (tRes.status === 404 || tRes.status === 410)) {
            await env.SHELF_PUSH_KV.delete(kvKey);
            await removeDeviceFromIndex(env, kvKey);
            continue;
          }
          if (tRes?.ok) timersDelivered++;
        } else if (remMs <= 25000) {
          const targetTimerId = rec.pendingTimer.timerId;
          ctx.waitUntil(
            (async () => {
              await sleepMs(remMs);
              const fresh = await env.SHELF_PUSH_KV.get(kvKey, 'json');
              if (!fresh?.pendingTimer || fresh.pendingTimer.timerId !== targetTimerId) return;
              const tInfo = fresh.pendingTimer;
              fresh.pendingTimer = null;
              await env.SHELF_PUSH_KV.put(kvKey, JSON.stringify(fresh), {
                expirationTtl: 60 * 60 * 24 * 120
              });
              await sendEncryptedWebPush(
                fresh.subscription,
                buildTimerCompletePushPayload(
                  fresh.appEdition === 'v3' ? 'v3' : 'v2',
                  tInfo.minutes,
                  tInfo.bookTitle,
                  tInfo.timerId
                ),
                env
              ).catch(() => null);
            })()
          );
        }
      }

      const { localDateKey, minutesOfDay, dayOfWeek } = getLocalClockInZone(rec.timeZone);

      // 2. Check Per-Book Reading Reminders (independent of general Daily Streak toggle!)
      if (Array.isArray(rec.bookReminders) && rec.bookReminders.length > 0) {
        if (!rec.bookReminderNotifiedMap || typeof rec.bookReminderNotifiedMap !== 'object') {
          rec.bookReminderNotifiedMap = {};
        }
        if (!rec.bookReminderForceMap || typeof rec.bookReminderForceMap !== 'object') {
          rec.bookReminderForceMap = {};
        }

        for (const br of rec.bookReminders) {
          if (!br || !br.enabled || br.isFinished) continue;
          if (rec.bookReminderNotifiedMap[br.id] === localDateKey) continue;

          if (br.scheduleType === 'once') {
            if (br.firedOnce === true) continue;
            if (br.onceDateKey !== localDateKey) continue;
          } else {
            const days = Array.isArray(br.daysOfWeek) ? br.daysOfWeek : [];
            if (!days.includes(dayOfWeek)) continue;
          }

          const skipBecauseReadThisBook =
            br.skipIfReadToday !== false &&
            br.lastReadDateKey === localDateKey &&
            rec.bookReminderForceMap[br.id] !== localDateKey;
          if (skipBecauseReadThisBook) continue;

          const [bh, bm] = (br.time || '20:30').split(':').map(Number);
          const bTargetMin = (Number.isFinite(bh) ? bh : 20) * 60 + (Number.isFinite(bm) ? bm : 30);
          if (minutesOfDay < bTargetMin || minutesOfDay > bTargetMin + 60) continue;

          const bTitle =
            typeof br.bookTitle === 'string' && br.bookTitle.trim()
              ? br.bookTitle.trim().slice(0, 64)
              : 'Time to Read';
          const bBody =
            typeof br.note === 'string' && br.note.trim()
              ? br.note.trim().slice(0, 120)
              : 'Time for your reading session.';
          const bUrl =
            typeof br.bookId === 'number' && br.bookId > 0
              ? `./?focusBookId=${encodeURIComponent(String(br.bookId))}`
              : './';

          const bRes = await sendEncryptedWebPush(
            rec.subscription,
            {
              title: bTitle,
              body: bBody,
              tag: `shelf-book-${br.id}-${localDateKey}-${Date.now()}`,
              url: bUrl,
              ...(typeof br.bookId === 'number' ? { bookId: br.bookId } : {})
            },
            env
          ).catch(() => null);

          if (bRes && (bRes.status === 404 || bRes.status === 410)) {
            await env.SHELF_PUSH_KV.delete(kvKey);
            await removeDeviceFromIndex(env, kvKey);
            subscriptionGone = true;
            break;
          }

          if (bRes && bRes.ok) {
            rec.bookReminderNotifiedMap[br.id] = localDateKey;
            delete rec.bookReminderForceMap[br.id];
            if (br.scheduleType === 'once') {
              br.firedOnce = true;
              br.enabled = false;
            }
            recDirty = true;
            bookRemindersDelivered++;
          }
        }
      }

      if (subscriptionGone) continue;

      // 3. Check General Daily Reading Streak Reminder
      if (rec.enabled) {
        const alreadySentDaily = rec.lastNotifiedDateKey === localDateKey;
        const shouldSkipBecauseRead =
          rec.skipIfReadToday !== false &&
          rec.lastReadDateKey === localDateKey &&
          rec.forceRemindDateKey !== localDateKey;
        const [rh, rm] = (rec.reminderTime || '20:30').split(':').map(Number);
        const targetMin = (rh || 20) * 60 + (rm || 30);
        const withinWindow = minutesOfDay >= targetMin && minutesOfDay <= targetMin + 60;

        if (!alreadySentDaily && !shouldSkipBecauseRead && withinWindow) {
          const streakCount = Number(rec.currentStreak) || 0;
          const payload = buildDailyStreakPushPayload(
            appEdition,
            streakCount,
            rec.activeBookTitle,
            localDateKey
          );

          const pushRes = await sendEncryptedWebPush(rec.subscription, payload, env).catch(
            () => null
          );

          if (pushRes && (pushRes.status === 404 || pushRes.status === 410)) {
            await env.SHELF_PUSH_KV.delete(kvKey);
            await removeDeviceFromIndex(env, kvKey);
            continue;
          }

          if (pushRes && pushRes.ok) {
            rec.lastNotifiedDateKey = localDateKey;
            rec.forceRemindDateKey = '';
            recDirty = true;
            delivered++;
          }
        } else {
          skipped++;
        }
      } else {
        skipped++;
      }

      if (recDirty) {
        await env.SHELF_PUSH_KV.put(kvKey, JSON.stringify(rec), {
          expirationTtl: 60 * 60 * 24 * 120
        });
      }
    }

    console.log(
      JSON.stringify({
        event: 'cron_sweep_complete',
        delivered,
        bookRemindersDelivered,
        timersDelivered,
        skipped
      })
    );
  }
};
