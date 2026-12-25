// Shelf Cloud Accounts & Cross-Platform Library Sync Worker (Cloudflare Workers + D1)

const PBKDF2_ITERATIONS = 100000;
const MAX_BODY_BYTES = 6 * 1024 * 1024; // 6 MB max sync batch payload
const MAX_AVATAR_CHARS = 700 * 1024; // ~512 KB base64 image cap
const VALID_ENTITY_TYPES = new Set(['shelf', 'book', 'entry', 'session']);

function buildCorsHeaders(request, env) {
  const reqOrigin = request.headers.get('Origin') || '*';
  const configured = env.ALLOWED_ORIGIN || '*';
  const allowOrigin = configured === '*' ? reqOrigin : configured;
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin'
  };
}

function jsonResponse(data, status, corsHeaders) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders
    }
  });
}

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex) {
  if (!hex || hex.length % 2 !== 0) return new Uint8Array(0);
  const arr = new Uint8Array(hex.length / 2);
  for (let i = 0; i < arr.length; i++) {
    arr[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return arr;
}

function base64UrlToBytes(b64url) {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const bin = atob(padded + '='.repeat(padLen));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return bytesToHex(new Uint8Array(digest));
}

async function timingSafeHexEqual(hexA, hexB) {
  const enc = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(hexA)),
    crypto.subtle.digest('SHA-256', enc.encode(hexB))
  ]);
  return crypto.subtle.timingSafeEqual(hashA, hashB);
}

async function derivePasswordHashHex(password, saltHex) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: hexToBytes(saltHex),
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256'
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

function generateSecureToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

function normalizeEmail(raw) {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

function sanitizeUserPublic(row) {
  let preferences = null;
  if (row.preferences_json) {
    try {
      preferences = JSON.parse(row.preferences_json);
    } catch {
      preferences = null;
    }
  }
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    avatarUrl: row.avatar_url || null,
    authProviders: {
      password: Boolean(row.password_hash),
      google: Boolean(row.google_sub),
      apple: Boolean(row.apple_sub)
    },
    preferences,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

async function verifyOidcJwt(idToken, jwksUrl, expectedIssuers, expectedAudience) {
  if (typeof idToken !== 'string' || !expectedAudience) {
    throw new Error('OAuth provider is not configured with a Client ID yet.');
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed OIDC ID token.');
  }
  const header = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[0])));
  const payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[1])));
  const signature = base64UrlToBytes(parts[2]);

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported OIDC token algorithm.');
  }

  const jwksRes = await fetch(jwksUrl, { cf: { cacheTtl: 3600, cacheEverything: true } });
  if (!jwksRes.ok) {
    throw new Error('Unable to fetch OAuth provider signing keys.');
  }
  const jwks = await jwksRes.json();
  const jwk = (jwks.keys || []).find((k) => k.kid === header.kid);
  if (!jwk) {
    throw new Error('No matching OIDC signing key found.');
  }

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const signedBytes = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const validSig = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', cryptoKey, signature, signedBytes);
  if (!validSig) {
    throw new Error('Invalid OIDC ID token signature.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!expectedIssuers.includes(payload.iss)) {
    throw new Error('Invalid OIDC token issuer.');
  }
  const audMatch = Array.isArray(payload.aud)
    ? payload.aud.includes(expectedAudience)
    : payload.aud === expectedAudience;
  if (!audMatch) {
    throw new Error('OIDC token audience mismatch.');
  }
  if (typeof payload.exp !== 'number' || payload.exp < nowSec - 30) {
    throw new Error('OIDC token has expired.');
  }

  return payload;
}

async function readBoundedJson(request) {
  const lenHeader = request.headers.get('Content-Length');
  if (lenHeader && Number(lenHeader) > MAX_BODY_BYTES) {
    throw new Error('Payload exceeds maximum allowed size.');
  }
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) {
    throw new Error('Payload exceeds maximum allowed size.');
  }
  return text ? JSON.parse(text) : {};
}

async function issuePermanentSession(env, userId, deviceLabel) {
  const rawToken = generateSecureToken();
  const tokenHash = await sha256Hex(rawToken);
  const now = Date.now();
  const cleanDevice = typeof deviceLabel === 'string' ? deviceLabel.slice(0, 120) : 'Web';
  await env.DB.prepare(
    'INSERT INTO auth_sessions (token_hash, user_id, device_label, created_at, last_seen_at) VALUES (?1, ?2, ?3, ?4, ?5)'
  )
    .bind(tokenHash, userId, cleanDevice, now, now)
    .run();
  return rawToken;
}

async function authenticateRequest(request, env, ctx) {
  const authHeader = request.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const rawToken = authHeader.slice(7).trim();
  if (rawToken.length < 32) return null;

  const tokenHash = await sha256Hex(rawToken);
  const row = await env.DB.prepare(
    `SELECT u.*, s.token_hash AS active_token_hash
     FROM auth_sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?1
     LIMIT 1`
  )
    .bind(tokenHash)
    .first();

  if (!row) return null;

  // Non-blocking sliding timestamp update — session never expires unless user explicitly signs out!
  ctx.waitUntil(
    env.DB.prepare('UPDATE auth_sessions SET last_seen_at = ?1 WHERE token_hash = ?2')
      .bind(Date.now(), tokenHash)
      .run()
      .catch((err) => {
        console.error(
          JSON.stringify({
            message: 'session_touch_failed',
            error: err instanceof Error ? err.message : String(err)
          })
        );
      })
  );

  return { userRow: row, tokenHash };
}

export default {
  async fetch(request, env, ctx) {
    const corsHeaders = buildCorsHeaders(request, env);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (request.method === 'GET' && (path === '/' || path === '/health')) {
        return jsonResponse({ ok: true, service: 'shelf-cloud-sync' }, 200, corsHeaders);
      }

      if (request.method === 'GET' && path === '/auth/config') {
        return jsonResponse(
          {
            ok: true,
            emailPasswordEnabled: true,
            googleClientId: env.GOOGLE_CLIENT_ID || null,
            appleClientId: env.APPLE_CLIENT_ID || null,
            appleRedirectUri: env.APPLE_REDIRECT_URI || null
          },
          200,
          corsHeaders
        );
      }

      // 1. EMAIL + PASSWORD REGISTRATION
      if (request.method === 'POST' && path === '/auth/register') {
        const body = await readBoundedJson(request);
        const email = normalizeEmail(body.email);
        const password = typeof body.password === 'string' ? body.password : '';
        const rawName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
        const displayName = (rawName || email.split('@')[0] || 'Reader').slice(0, 64);
        const avatarUrl =
          typeof body.avatarUrl === 'string' && body.avatarUrl.length <= MAX_AVATAR_CHARS
            ? body.avatarUrl
            : null;

        if (!isValidEmail(email)) {
          return jsonResponse({ ok: false, error: 'Please enter a valid email address.' }, 400, corsHeaders);
        }
        if (password.length < 6) {
          return jsonResponse(
            { ok: false, error: 'Password must be at least 6 characters.' },
            400,
            corsHeaders
          );
        }

        const existing = await env.DB.prepare('SELECT id FROM users WHERE email = ?1 LIMIT 1')
          .bind(email)
          .first();
        if (existing) {
          return jsonResponse(
            { ok: false, error: 'An account with this email already exists. Try signing in instead.' },
            409,
            corsHeaders
          );
        }

        const saltBytes = new Uint8Array(16);
        crypto.getRandomValues(saltBytes);
        const saltHex = bytesToHex(saltBytes);
        const passwordHash = await derivePasswordHashHex(password, saltHex);
        const userId = crypto.randomUUID();
        const now = Date.now();

        await env.DB.prepare(
          `INSERT INTO users (id, email, display_name, avatar_url, password_hash, password_salt, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
        )
          .bind(userId, email, displayName, avatarUrl, passwordHash, saltHex, now, now)
          .run();

        const token = await issuePermanentSession(env, userId, body.deviceLabel);
        const createdUser = await env.DB.prepare('SELECT * FROM users WHERE id = ?1 LIMIT 1')
          .bind(userId)
          .first();

        console.log(JSON.stringify({ message: 'user_registered', userId }));
        return jsonResponse(
          { ok: true, token, user: sanitizeUserPublic(createdUser) },
          201,
          corsHeaders
        );
      }

      // 2. EMAIL + PASSWORD SIGN IN
      if (request.method === 'POST' && path === '/auth/login') {
        const body = await readBoundedJson(request);
        const email = normalizeEmail(body.email);
        const password = typeof body.password === 'string' ? body.password : '';

        if (!isValidEmail(email) || !password) {
          return jsonResponse({ ok: false, error: 'Enter your email and password.' }, 400, corsHeaders);
        }

        const userRow = await env.DB.prepare('SELECT * FROM users WHERE email = ?1 LIMIT 1')
          .bind(email)
          .first();
        if (!userRow || !userRow.password_hash || !userRow.password_salt) {
          return jsonResponse({ ok: false, error: 'Invalid email or password.' }, 401, corsHeaders);
        }

        const candidateHash = await derivePasswordHashHex(password, userRow.password_salt);
        const matches = await timingSafeHexEqual(candidateHash, userRow.password_hash);
        if (!matches) {
          return jsonResponse({ ok: false, error: 'Invalid email or password.' }, 401, corsHeaders);
        }

        const token = await issuePermanentSession(env, userRow.id, body.deviceLabel);
        console.log(JSON.stringify({ message: 'user_logged_in', userId: userRow.id, method: 'password' }));
        return jsonResponse(
          { ok: true, token, user: sanitizeUserPublic(userRow) },
          200,
          corsHeaders
        );
      }

      // 3. GOOGLE SIGN-IN (AUTHORIZATION CODE EXCHANGE + OIDC RS256 JWKS VERIFICATION)
      if (request.method === 'POST' && path === '/auth/oauth/google') {
        if (!env.GOOGLE_CLIENT_ID) {
          return jsonResponse(
            { ok: false, error: 'Google Sign-In Client ID is not configured on the server yet.' },
            501,
            corsHeaders
          );
        }
        const body = await readBoundedJson(request);
        let idTokenToVerify = typeof body.idToken === 'string' ? body.idToken : '';

        // Authorization Code exchange (works universally across iOS Home Screen PWA, Mobile Safari & Desktop Popup!)
        if (!idTokenToVerify && typeof body.code === 'string' && body.code.length > 0) {
          if (!env.GOOGLE_CLIENT_SECRET) {
            return jsonResponse(
              { ok: false, error: 'Google OAuth Client Secret is missing on server.' },
              501,
              corsHeaders
            );
          }
          const redirectUri =
            typeof body.redirectUri === 'string' && body.redirectUri.length > 0
              ? body.redirectUri
              : 'postmessage';

          const tokenParams = new URLSearchParams({
            code: body.code,
            client_id: env.GOOGLE_CLIENT_ID,
            client_secret: env.GOOGLE_CLIENT_SECRET,
            redirect_uri: redirectUri,
            grant_type: 'authorization_code'
          });

          const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: tokenParams.toString()
          });
          const tokenJson = await tokenRes.json().catch(() => ({}));
          if (!tokenRes.ok || typeof tokenJson.id_token !== 'string') {
            return jsonResponse(
              {
                ok: false,
                error:
                  tokenJson.error_description ||
                  tokenJson.error ||
                  'Failed to exchange Google authorization code.'
              },
              401,
              corsHeaders
            );
          }
          idTokenToVerify = tokenJson.id_token;
        }

        const claims = await verifyOidcJwt(
          idTokenToVerify,
          'https://www.googleapis.com/oauth2/v3/certs',
          ['https://accounts.google.com', 'accounts.google.com'],
          env.GOOGLE_CLIENT_ID
        );
        const googleSub = String(claims.sub || '');
        const email = normalizeEmail(claims.email);
        if (!googleSub || !isValidEmail(email) || claims.email_verified === false) {
          return jsonResponse({ ok: false, error: 'Google account email could not be verified.' }, 400, corsHeaders);
        }

        let userRow = await env.DB.prepare(
          'SELECT * FROM users WHERE google_sub = ?1 OR email = ?2 LIMIT 1'
        )
          .bind(googleSub, email)
          .first();

        const now = Date.now();
        if (userRow) {
          const nextAvatar =
            userRow.avatar_url ||
            (typeof body.avatarUrl === 'string' && body.avatarUrl.length <= MAX_AVATAR_CHARS
              ? body.avatarUrl
              : typeof claims.picture === 'string'
              ? claims.picture
              : null);
          await env.DB.prepare(
            'UPDATE users SET google_sub = ?1, avatar_url = ?2, updated_at = ?3 WHERE id = ?4'
          )
            .bind(googleSub, nextAvatar, now, userRow.id)
            .run();
          userRow = await env.DB.prepare('SELECT * FROM users WHERE id = ?1 LIMIT 1')
            .bind(userRow.id)
            .first();
        } else {
          const userId = crypto.randomUUID();
          const displayName = String(claims.name || email.split('@')[0] || 'Reader').slice(0, 64);
          const avatarUrl =
            typeof body.avatarUrl === 'string' && body.avatarUrl.length <= MAX_AVATAR_CHARS
              ? body.avatarUrl
              : typeof claims.picture === 'string'
              ? claims.picture
              : null;
          await env.DB.prepare(
            `INSERT INTO users (id, email, display_name, avatar_url, google_sub, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`
          )
            .bind(userId, email, displayName, avatarUrl, googleSub, now, now)
            .run();
          userRow = await env.DB.prepare('SELECT * FROM users WHERE id = ?1 LIMIT 1')
            .bind(userId)
            .first();
        }

        const token = await issuePermanentSession(env, userRow.id, body.deviceLabel);
        console.log(JSON.stringify({ message: 'user_logged_in', userId: userRow.id, method: 'google' }));
        return jsonResponse({ ok: true, token, user: sanitizeUserPublic(userRow) }, 200, corsHeaders);
      }

      // 4. APPLE SIGN-IN (OIDC RS256 JWKS VERIFICATION)
      if (request.method === 'POST' && path === '/auth/oauth/apple') {
        if (!env.APPLE_CLIENT_ID) {
          return jsonResponse(
            { ok: false, error: 'Apple Sign-In Services ID is not configured on the server yet.' },
            501,
            corsHeaders
          );
        }
        const body = await readBoundedJson(request);
        const claims = await verifyOidcJwt(
          body.idToken,
          'https://appleid.apple.com/auth/keys',
          ['https://appleid.apple.com'],
          env.APPLE_CLIENT_ID
        );
        const appleSub = String(claims.sub || '');
        const email = normalizeEmail(claims.email || body.email);
        if (!appleSub) {
          return jsonResponse({ ok: false, error: 'Invalid Apple ID token.' }, 400, corsHeaders);
        }

        let userRow = await env.DB.prepare(
          email
            ? 'SELECT * FROM users WHERE apple_sub = ?1 OR email = ?2 LIMIT 1'
            : 'SELECT * FROM users WHERE apple_sub = ?1 LIMIT 1'
        )
          .bind(...(email ? [appleSub, email] : [appleSub]))
          .first();

        const now = Date.now();
        if (userRow) {
          await env.DB.prepare('UPDATE users SET apple_sub = ?1, updated_at = ?2 WHERE id = ?3')
            .bind(appleSub, now, userRow.id)
            .run();
          userRow = await env.DB.prepare('SELECT * FROM users WHERE id = ?1 LIMIT 1')
            .bind(userRow.id)
            .first();
        } else {
          const safeEmail = isValidEmail(email) ? email : `${appleSub.slice(0, 24)}@privaterelay.appleid.com`;
          const userId = crypto.randomUUID();
          const rawName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
          const displayName = (rawName || safeEmail.split('@')[0] || 'Reader').slice(0, 64);
          const avatarUrl =
            typeof body.avatarUrl === 'string' && body.avatarUrl.length <= MAX_AVATAR_CHARS
              ? body.avatarUrl
              : null;
          await env.DB.prepare(
            `INSERT INTO users (id, email, display_name, avatar_url, apple_sub, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`
          )
            .bind(userId, safeEmail, displayName, avatarUrl, appleSub, now, now)
            .run();
          userRow = await env.DB.prepare('SELECT * FROM users WHERE id = ?1 LIMIT 1')
            .bind(userId)
            .first();
        }

        const token = await issuePermanentSession(env, userRow.id, body.deviceLabel);
        console.log(JSON.stringify({ message: 'user_logged_in', userId: userRow.id, method: 'apple' }));
        return jsonResponse({ ok: true, token, user: sanitizeUserPublic(userRow) }, 200, corsHeaders);
      }

      // --- AUTHENTICATED ROUTES BELOW ---
      const auth = await authenticateRequest(request, env, ctx);
      if (!auth) {
        return jsonResponse({ ok: false, error: 'Unauthorized session.' }, 401, corsHeaders);
      }
      const { userRow, tokenHash } = auth;

      // 5. GET CURRENT USER + CLOUD STATS
      if (request.method === 'GET' && path === '/auth/me') {
        const countsRes = await env.DB.prepare(
          `SELECT entity_type, COUNT(*) AS cnt
           FROM sync_entities
           WHERE user_id = ?1 AND deleted_at IS NULL
           GROUP BY entity_type`
        )
          .bind(userRow.id)
          .all();

        const stats = { shelf: 0, book: 0, entry: 0, session: 0 };
        for (const r of countsRes.results || []) {
          if (r.entity_type in stats) {
            stats[r.entity_type] = Number(r.cnt) || 0;
          }
        }
        return jsonResponse(
          { ok: true, user: sanitizeUserPublic(userRow), stats },
          200,
          corsHeaders
        );
      }

      // 6. UPDATE PROFILE (DISPLAY NAME, PROFILE IMAGE, PREFERENCES, PASSWORD)
      if (request.method === 'PATCH' && path === '/auth/profile') {
        const body = await readBoundedJson(request);
        const now = Date.now();
        const nextName =
          typeof body.displayName === 'string' && body.displayName.trim()
            ? body.displayName.trim().slice(0, 64)
            : userRow.display_name;

        let nextAvatar = userRow.avatar_url;
        if (body.avatarUrl === null) {
          nextAvatar = null;
        } else if (typeof body.avatarUrl === 'string') {
          if (body.avatarUrl.length > MAX_AVATAR_CHARS) {
            return jsonResponse({ ok: false, error: 'Profile image is too large.' }, 400, corsHeaders);
          }
          nextAvatar = body.avatarUrl;
        }

        let nextPrefsJson = userRow.preferences_json;
        if (body.preferences && typeof body.preferences === 'object') {
          const serialized = JSON.stringify(body.preferences);
          if (serialized.length <= 128 * 1024) {
            nextPrefsJson = serialized;
          }
        }

        let nextPassHash = userRow.password_hash;
        let nextPassSalt = userRow.password_salt;
        if (typeof body.newPassword === 'string' && body.newPassword.length > 0) {
          if (body.newPassword.length < 6) {
            return jsonResponse(
              { ok: false, error: 'New password must be at least 6 characters.' },
              400,
              corsHeaders
            );
          }
          if (userRow.password_hash && userRow.password_salt) {
            const curPass = typeof body.currentPassword === 'string' ? body.currentPassword : '';
            const curHash = await derivePasswordHashHex(curPass, userRow.password_salt);
            const validCur = await timingSafeHexEqual(curHash, userRow.password_hash);
            if (!validCur) {
              return jsonResponse({ ok: false, error: 'Current password is incorrect.' }, 403, corsHeaders);
            }
          }
          const saltBytes = new Uint8Array(16);
          crypto.getRandomValues(saltBytes);
          nextPassSalt = bytesToHex(saltBytes);
          nextPassHash = await derivePasswordHashHex(body.newPassword, nextPassSalt);
        }

        await env.DB.prepare(
          `UPDATE users
           SET display_name = ?1, avatar_url = ?2, preferences_json = ?3,
               password_hash = ?4, password_salt = ?5, updated_at = ?6
           WHERE id = ?7`
        )
          .bind(
            nextName,
            nextAvatar,
            nextPrefsJson,
            nextPassHash,
            nextPassSalt,
            now,
            userRow.id
          )
          .run();

        const updated = await env.DB.prepare('SELECT * FROM users WHERE id = ?1 LIMIT 1')
          .bind(userRow.id)
          .first();
        return jsonResponse({ ok: true, user: sanitizeUserPublic(updated) }, 200, corsHeaders);
      }

      // 7. SIGN OUT (EXPLICIT DEVICE SESSION REVOCATION)
      if (request.method === 'POST' && path === '/auth/logout') {
        await env.DB.prepare('DELETE FROM auth_sessions WHERE token_hash = ?1')
          .bind(tokenHash)
          .run();
        return jsonResponse({ ok: true }, 200, corsHeaders);
      }

      // 8. DELETE CLOUD ACCOUNT
      if (request.method === 'DELETE' && path === '/auth/account') {
        await env.DB.batch([
          env.DB.prepare('DELETE FROM sync_entities WHERE user_id = ?1').bind(userRow.id),
          env.DB.prepare('DELETE FROM auth_sessions WHERE user_id = ?1').bind(userRow.id),
          env.DB.prepare('DELETE FROM users WHERE id = ?1').bind(userRow.id)
        ]);
        console.log(JSON.stringify({ message: 'user_deleted', userId: userRow.id }));
        return jsonResponse({ ok: true }, 200, corsHeaders);
      }

      // 9. BIDIRECTIONAL DELTA SYNC (SHELVES, BOOKS, SAVED PAGES, READING SESSIONS & PREFERENCES)
      if (request.method === 'POST' && path === '/sync') {
        const body = await readBoundedJson(request);
        const since = typeof body.since === 'number' && Number.isFinite(body.since) ? Math.max(0, Math.floor(body.since)) : 0;
        const upserts = Array.isArray(body.upserts) ? body.upserts.slice(0, 250) : [];
        const serverTime = Date.now();

        if (upserts.length > 0) {
          const statements = [];
          for (const item of upserts) {
            if (
              !item ||
              !VALID_ENTITY_TYPES.has(item.entityType) ||
              typeof item.syncId !== 'string' ||
              item.syncId.length < 4 ||
              item.syncId.length > 96
            ) {
              continue;
            }
            const updatedAt =
              typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)
                ? Math.floor(item.updatedAt)
                : serverTime;
            const deletedAt =
              typeof item.deletedAt === 'number' && Number.isFinite(item.deletedAt)
                ? Math.floor(item.deletedAt)
                : null;
            const payloadStr =
              deletedAt !== null
                ? null
                : item.payload && typeof item.payload === 'object'
                ? JSON.stringify(item.payload)
                : null;

            if (payloadStr && payloadStr.length > 1500 * 1024) {
              continue;
            }

            statements.push(
              env.DB.prepare(
                `INSERT INTO sync_entities (user_id, entity_type, sync_id, payload_json, updated_at, deleted_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(user_id, entity_type, sync_id) DO UPDATE SET
                   payload_json = excluded.payload_json,
                   updated_at = excluded.updated_at,
                   deleted_at = excluded.deleted_at
                 WHERE excluded.updated_at >= sync_entities.updated_at`
              ).bind(userRow.id, item.entityType, item.syncId, payloadStr, updatedAt, deletedAt)
            );
          }

          if (statements.length > 0) {
            await env.DB.batch(statements);
          }
        }

        // Sync user preferences if newer
        let currentPrefs = null;
        if (userRow.preferences_json) {
          try {
            currentPrefs = JSON.parse(userRow.preferences_json);
          } catch {
            currentPrefs = null;
          }
        }
        if (body.preferences && typeof body.preferences === 'object') {
          const incomingUpdated = Number(body.preferences.updatedAt) || 0;
          const existingUpdated = Number(currentPrefs?.updatedAt) || 0;
          if (incomingUpdated >= existingUpdated) {
            const prefStr = JSON.stringify(body.preferences);
            if (prefStr.length <= 128 * 1024) {
              currentPrefs = body.preferences;
              await env.DB.prepare('UPDATE users SET preferences_json = ?1 WHERE id = ?2')
                .bind(prefStr, userRow.id)
                .run();
            }
          }
        }

        const changesQuery = await env.DB.prepare(
          `SELECT entity_type, sync_id, payload_json, updated_at, deleted_at
           FROM sync_entities
           WHERE user_id = ?1 AND updated_at > ?2
           ORDER BY updated_at ASC
           LIMIT 2500`
        )
          .bind(userRow.id, since)
          .all();

        const changes = [];
        for (const r of changesQuery.results || []) {
          let payload = null;
          if (r.payload_json && r.deleted_at === null) {
            try {
              payload = JSON.parse(r.payload_json);
            } catch {
              payload = null;
            }
          }
          changes.push({
            entityType: r.entity_type,
            syncId: r.sync_id,
            payload,
            updatedAt: r.updated_at,
            deletedAt: r.deleted_at
          });
        }

        return jsonResponse(
          {
            ok: true,
            serverTime,
            changes,
            preferences: currentPrefs,
            user: sanitizeUserPublic(userRow)
          },
          200,
          corsHeaders
        );
      }

      return jsonResponse({ ok: false, error: 'Route not found.' }, 404, corsHeaders);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unexpected server error';
      console.error(
        JSON.stringify({
          message: 'worker_request_failed',
          path,
          method: request.method,
          error: message
        })
      );
      return jsonResponse({ ok: false, error: message }, 500, corsHeaders);
    }
  }
};
