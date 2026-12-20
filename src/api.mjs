import { hasCommunity, pools, preferred } from '../public/communities.js';
import { createYotiSession, getYotiOutcome, yotiConfigured } from './age-verification.mjs';
import { createPilotRoom, deletePilotRoom, pilotCredentials, pilotMediaConfigured } from './pilot-transport.mjs';

const MINUTE = 60_000;
const DAY = MINUTE * 1_440;
const HEARTBEAT = 22_000;
const SESSION = 30 * DAY;
const encoder = new TextEncoder();
const ALLOWED_REASONS = ['Harassment', 'Sexual content without consent', 'Suspected underage user'];
const STANDARD_REASONS = ['Nudity in a standard room', 'Other'];
const PRIORITY_SECONDS = 6;
const MATCH_CYCLE_SECONDS = 90;
const UK_TERMS = 'uk-pilot-consent-1';
const pilotMode = (env) => env.SIDEWAVE_MODE === 'uk' ? 'uk' : 'preview';
const priorityGroup = (alias) => `CASE ${alias}.community ${Object.entries(preferred).map(([key, value]) => `WHEN '${key}' THEN '${value}'`).join(' ')} ELSE '' END`;

function verificationAvailable(env, country) {
  return pilotMode(env) === 'uk' && country === 'GB' && yotiConfigured(env);
}
function adultAvailable(env, country) {
  return verificationAvailable(env, country) && env.UK_PILOT_LIVE === '1' &&
    env.YOTI_ENVIRONMENT === 'production' && pilotMediaConfigured(env) && env.UK_MODERATOR_TOKEN?.length >= 40;
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function fail(status, message) { throw new HttpError(status, message); }
function json(value, status = 200, headers = {}) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}
function hex(bytes) { return Array.from(new Uint8Array(bytes), (v) => v.toString(16).padStart(2, '0')).join(''); }
const digest = async (value) => hex(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
async function signature(value, secret) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(value)));
}
function sameSecret(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function oneTimeCode() {
  const number = new Uint32Array(1);
  do { crypto.getRandomValues(number); } while (number[0] >= 4_294_000_000);
  return String(number[0] % 1_000_000).padStart(6, '0');
}
function authCookie(url, token, age) {
  return `sw_session=${token}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Lax${url.protocol === 'https:' ? '; Secure' : ''}`;
}
function readToken(request) { return request.headers.get('Cookie')?.match(/(?:^|;\s*)sw_session=([a-f0-9]{64})(?:;|$)/)?.[1]; }
function emailOf(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Enter a valid email address.');
  return email;
}
function plan(profile, now) {
  if (profile.community === 'women') return 'women';
  if (profile.paid_until > now) return 'plus';
  return 'free';
}
function view(profile, now) {
  if (!profile) return null;
  return {
    name: profile.name, community: profile.community, plan: plan(profile, now),
    adultVerified: profile.adult_verified_until > now,
  };
}

async function verifiedAdult(db, id, now) {
  return Boolean(await db.one(`SELECT p.id FROM profiles p JOIN identity_checks i ON i.user_id=p.id
    WHERE p.id=? AND i.provider_session IS NOT NULL AND i.state='approved'
    AND i.verified_until=p.adult_verified_until AND i.verified_until>?`, id, now));
}
async function bodyOf(request, limit = 96_000) {
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) fail(415, 'Send JSON.');
  const reader = request.body?.getReader();
  if (!reader) fail(400, 'Request data is missing.');
  const decoder = new TextDecoder();
  let raw = '', bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) { await reader.cancel(); fail(413, 'Request is too large.'); }
      raw += decoder.decode(value, { stream: true });
    }
    const payload = JSON.parse(raw + decoder.decode());
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail(400, 'Invalid request data.');
    return payload;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    fail(400, 'Invalid request data.');
  }
}

async function rate(db, key, count, ttl, now) {
  const result = await db.one(`INSERT INTO limits VALUES (?, 1, ?)
    ON CONFLICT(key) DO UPDATE SET hits=CASE WHEN expires<=? THEN 1 ELSE hits+1 END,
    expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END RETURNING hits`, key, now + ttl, now, now);
  if (result.hits > count) fail(429, 'Too many attempts. Wait a little and try again.');
}

async function checkIdentity(db, env, profile, url, now, start) {
  const id = profile.id;
  const previous = await db.one('SELECT * FROM identity_checks WHERE user_id=?', id);
  if (!start) {
    if (!previous) return json({ state: 'none', profile: view(profile, now) });
    if (previous.state !== 'pending') {
      return json({ state: previous.state, sandbox: previous.state === 'approved' && previous.verified_until === 0, profile: view(profile, now) });
    }
    if (!previous.provider_session) return json({ state: 'pending', profile: view(profile, now) });
    await rate(db, 'idcheck:' + id, 20, MINUTE, now);
    const result = await getYotiOutcome(env, previous.provider_session, now, id);
    if (result.state === 'pending') return json({ state: 'pending', profile: view(profile, now) });
    const until = result.state === 'approved' && env.YOTI_ENVIRONMENT === 'production' &&
      Number.isSafeInteger(result.verifiedUntil) && result.verifiedUntil > now ? result.verifiedUntil : 0;
    const state = result.state === 'approved' && !until && env.YOTI_ENVIRONMENT !== 'sandbox' ? 'denied' : result.state;
    const updated = await db.run(`UPDATE identity_checks SET state=?,verified_until=?,hosted_url=NULL
      WHERE user_id=? AND provider_session=? AND state='pending'`, state, until, id, previous.provider_session);
    const account = await db.one('SELECT * FROM profiles WHERE id=?', id);
    if (!updated) {
      const latest = await db.one('SELECT state,verified_until FROM identity_checks WHERE user_id=?', id);
      return json({ state: latest?.state || 'none', sandbox: latest?.state === 'approved' && latest.verified_until === 0, profile: view(account, now) });
    }
    return json({ state, sandbox: state === 'approved' && until === 0, profile: view(account, now) });
  }

  if (profile.adult_verified_until > now) fail(409, 'Your identity check is already active.');
  if (previous?.state === 'pending' && previous.capture_expires > now && previous.hosted_url) return json({ url: previous.hosted_url });
  await rate(db, 'idstart:' + id, 4, DAY, now);
  const until = now + 20_000;
  const reserved = await db.run(`INSERT INTO identity_checks (user_id,lease_until) VALUES (?,?)
    ON CONFLICT(user_id) DO UPDATE SET lease_until=excluded.lease_until
    WHERE identity_checks.lease_until<=? AND (identity_checks.state<>'pending' OR identity_checks.capture_expires<=?)`,
    id, until, now, now);
  if (!reserved) fail(409, 'An identity check is starting. Try again in a moment.');
  try {
    const returnUrl = new URL('/?verification=return', env.APP_ORIGIN || url.origin).href;
    const session = await createYotiSession(env, { returnUrl, userId: id });
    const saved = await db.run(`UPDATE identity_checks SET provider_session=?,hosted_url=?,capture_expires=?,lease_until=0,
      state='pending',verified_until=0 WHERE user_id=? AND lease_until=?`, session.id, session.url, session.expiresAt, id, until);
    if (!saved) fail(409, 'An identity check is starting. Try again in a moment.');
    return json({ url: session.url });
  } finally {
    await db.run('UPDATE identity_checks SET lease_until=0 WHERE user_id=? AND lease_until=?', id, until);
  }
}

async function sendCode(email, code, env, options) {
  if (options.localCode) { options.localCode(email, code); return; }
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) fail(503, 'Email sign-in is unavailable in this environment.');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST', signal: AbortSignal.timeout(12_000),
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.EMAIL_FROM, to: [email], subject: 'Your Sidewave sign-in code',
      text: `Your Sidewave code is ${code}. It expires in 10 minutes. If you did not request it, you can ignore this email.` }),
  });
  if (!response.ok) fail(502, 'The email could not be sent. Try again in a minute.');
}

async function createSession(db, payload, email, url, now) {
  let profile = await db.one('SELECT * FROM profiles WHERE email=?', email);
  if (!profile) {
    const name = typeof payload.name === 'string' ? payload.name.trim().replace(/\s+/g, ' ') : '';
    if (name.length < 1 || name.length > 40 || /[\p{Cc}\p{Cf}]/u.test(name)) fail(400, 'Enter a name between 1 and 40 characters.');
    if (!hasCommunity(payload.community) || payload.adult !== true) fail(400, 'Choose a community and confirm that you’re 18 or older.');
    await db.run('INSERT OR IGNORE INTO profiles (id,email,name,community) VALUES (?,?,?,?)', crypto.randomUUID(), email, name, payload.community);
    profile = await db.one('SELECT * FROM profiles WHERE email=?', email);
  }
  const token = hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
  await db.run('INSERT INTO sessions VALUES (?,?,?)', await digest(token), profile.id, now + SESSION);
  return json({ profile: view(profile, now) }, 200, { 'Set-Cookie': authCookie(url, token, SESSION / 1000) });
}

async function currentCall(db, id, now) {
  return db.one(`SELECT * FROM calls WHERE (a=? OR b=?) AND ended IS NULL
    AND seen_a>? AND seen_b>? ORDER BY created DESC LIMIT 1`, id, id, now - HEARTBEAT, now - HEARTBEAT);
}
async function callState(db, call, id) {
  const initiator = call.a === id;
  const peer = await db.one(`SELECT name,community,EXISTS(
    SELECT 1 FROM friends WHERE a=min(?,p.id) AND b=max(?,p.id)
  ) AS is_friend FROM profiles p WHERE id=?`, id, id, initiator ? call.b : call.a);
  const signal = await db.one('SELECT kind,sdp FROM signals WHERE call_id=? AND kind=?', call.id, initiator ? 'answer' : 'offer');
  const theirReveal = initiator ? call.b_reveal : call.a_reveal;
  const ownReveal = initiator ? call.a_reveal : call.b_reveal;
  return {
    state: 'matched', id: call.id, initiator, peer: { name: peer.name, community: peer.community },
    adult: !!call.adult, privacyVersion: call.privacy_version, isFriend: !!peer.is_friend,
    revealed: !!(ownReveal && theirReveal), ownReveal: !!ownReveal, theirReveal: !!theirReveal,
    ownFriend: !!(initiator ? call.a_friend : call.b_friend),
    theirFriend: !!(initiator ? call.b_friend : call.a_friend),
    signal: signal ? { type: signal.kind, sdp: signal.sdp } : null,
  };
}

async function match(db, id, now, uk) {
  const allowFreePriority = Number(uk || Math.floor(now / 1000) % MATCH_CYCLE_SECONDS < PRIORITY_SECONDS);
  // One atomic statement claims both queue entries through the insert trigger.
  await db.run(`INSERT INTO calls (id,a,b,created,seen_a,seen_b,adult,adult_consented_a,adult_consented_b,adult_terms)
    SELECT ?, qr.user_id, q.user_id, ?, ?, ?, qr.adult, qr.adult_consented_at, q.adult_consented_at, CASE WHEN qr.adult=1 THEN ? END
    FROM queue qr JOIN profiles me ON me.id=qr.user_id
    JOIN queue q ON q.user_id<>qr.user_id JOIN profiles p ON p.id=q.user_id
    WHERE qr.user_id=? AND qr.seen>? AND q.seen>? AND qr.adult=q.adult
      AND (qr.adult=0 OR (qr.adult_consented_at IS NOT NULL AND q.adult_consented_at IS NOT NULL
        AND EXISTS (SELECT 1 FROM identity_checks iv WHERE iv.user_id=p.id AND iv.provider_session IS NOT NULL
          AND iv.state='approved' AND iv.verified_until=p.adult_verified_until AND iv.verified_until>?)
        AND EXISTS (SELECT 1 FROM identity_checks iv WHERE iv.user_id=me.id AND iv.provider_session IS NOT NULL
          AND iv.state='approved' AND iv.verified_until=me.adult_verified_until AND iv.verified_until>?)))
      AND (?=1 OR p.paid_until>? OR me.paid_until>? OR
        ((${priorityGroup('me')})<>p.community AND (${priorityGroup('p')})<>me.community))
      AND instr(qr.targets, ',' || p.community || ',')>0 AND instr(q.targets, ',' || me.community || ',')>0
      AND NOT EXISTS (SELECT 1 FROM calls c WHERE c.ended IS NULL AND c.seen_a>? AND c.seen_b>?
        AND (c.a IN (qr.user_id,q.user_id) OR c.b IN (qr.user_id,q.user_id)))
      AND NOT EXISTS (SELECT 1 FROM blocks x WHERE (x.owner=qr.user_id AND x.peer=q.user_id) OR (x.owner=q.user_id AND x.peer=qr.user_id))
      AND NOT EXISTS (SELECT 1 FROM calls c WHERE COALESCE(c.ended,c.created)>?
        AND ((c.a=qr.user_id AND c.b=q.user_id) OR (c.a=q.user_id AND c.b=qr.user_id)))
    ORDER BY (?=0 AND p.paid_until>?) DESC, random() LIMIT 1`, crypto.randomUUID(), now, now, now, UK_TERMS, id,
    now-HEARTBEAT, now-HEARTBEAT, now, now, allowFreePriority, now, now, now-HEARTBEAT, now-HEARTBEAT, now-8_000, Number(uk), now);
  const call = await currentCall(db, id, now);
  return call ? callState(db, call, id) : { state: 'waiting' };
}

async function closeModeratedRoom(db, env, call, now) {
  if (!call || !call.adult || call.media_closed || (!call.media_ready && !call.media_lease_until)) return true;
  if (!call.media_ready && call.media_lease_until > now) return false;
  try {
    await deletePilotRoom(env, call.id, now);
    await db.run('UPDATE calls SET media_closed=1 WHERE id=? AND ended IS NOT NULL', call.id);
    return true;
  } catch {
    // The ended row stays eligible for another teardown attempt.
    return false;
  }
}

async function transportFor(db, env, call, id, now) {
  if (!call.media_ready) {
    const lease = now + 10_000;
    const acquired = await db.run(`UPDATE calls SET media_lease_until=?
      WHERE id=? AND ended IS NULL AND media_ready=0 AND media_lease_until<=?`, lease, call.id, now);
    if (!acquired) fail(409, 'Your private room is opening. Try again in a moment.');
    try {
      await createPilotRoom(env, call.id, now);
      const ready = await db.run(`UPDATE calls SET media_ready=1,media_closed=0,media_lease_until=0
        WHERE id=? AND ended IS NULL AND media_lease_until=?`, call.id, lease);
      if (!ready) {
        await deletePilotRoom(env, call.id, now);
        await db.run('UPDATE calls SET media_closed=1,media_lease_until=0 WHERE id=? AND ended IS NOT NULL', call.id);
        fail(409, 'This call has ended.');
      }
    } finally {
      await db.run('UPDATE calls SET media_lease_until=0 WHERE id=? AND media_lease_until=? AND ended IS NULL', call.id, lease);
    }
  }
  const synced = await currentCall(db, id, Date.now());
  if (synced?.id !== call.id || !synced.media_ready || synced.media_closed) fail(409, 'This call has ended.');
  return json(await pilotCredentials(env, synced.id, id, Date.now()));
}

async function handleModerator(request, env, db, url, now) {
  const key = env.UK_MODERATOR_TOKEN || '';
  const supplied = request.headers.get('Authorization') || '';
  if (pilotMode(env) !== 'uk' || key.length < 40 || !sameSecret(supplied, 'Bearer ' + key)) fail(401, 'Moderator access required.');
  if (request.method === 'GET' && url.pathname === '/api/moderator/rooms') {
    const rooms = await db.all(`SELECT c.id,c.created,c.ended,c.media_closed,COUNT(r.call_id) AS reports
      FROM calls c LEFT JOIN reports r ON r.call_id=c.id
      WHERE c.adult=1 AND (c.media_ready=1 OR c.media_lease_until>0) AND (c.ended IS NULL OR c.media_closed=0)
      GROUP BY c.id ORDER BY (c.ended IS NULL) DESC, reports DESC,c.created ASC LIMIT 100`);
    return json({ rooms });
  }
  if (request.method !== 'POST') fail(404, 'This page could not be found.');
  const payload = await bodyOf(request, 1024);
  const call = typeof payload.callId === 'string' && await db.one('SELECT * FROM calls WHERE id=? AND adult=1', payload.callId);
  if (!call) fail(404, 'This room is unavailable.');
  if (url.pathname === '/api/moderator/observe') {
    if (call.ended || !call.media_ready || call.media_closed || Math.min(call.seen_a, call.seen_b) <= now-HEARTBEAT) {
      fail(409, 'This room has ended.');
    }
    return json(await pilotCredentials(env, call.id, '', now, true));
  }
  if (url.pathname === '/api/moderator/stop') {
    await db.run('UPDATE calls SET ended=? WHERE id=? AND ended IS NULL', now, call.id);
    const closed = await closeModeratedRoom(db, env, call, now);
    return json({ stopped: closed }, closed ? 200 : 503);
  }
  fail(404, 'This page could not be found.');
}

export async function handleApi(request, env, db, options = {}) {
  const url = new URL(request.url);
  const path = url.pathname;
  const now = Date.now();
  const uk = pilotMode(env) === 'uk';
  try {
    if (path.startsWith('/api/moderator/')) return await handleModerator(request, env, db, url, now);
    if (request.method !== 'GET' && request.headers.get('Origin') !== url.origin) fail(403, 'Open Sidewave directly and try again.');
    const token = readToken(request);
    const tokenHash = token ? await digest(token) : '';
    const profile = tokenHash ? await db.one(`SELECT p.* FROM profiles p JOIN sessions s ON s.user_id=p.id
      WHERE s.token=? AND s.expires>?`, tokenHash, now) : null;
    const siteEmail = options.trustSiteIdentity && request.headers.get('oai-authenticated-user-id')
      ? request.headers.get('oai-authenticated-user-email')?.trim().toLowerCase() : undefined;

    if (request.method === 'GET' && path === '/api/account') {
      return json({ profile: view(profile, now), pilot: pilotMode(env), adultAvailable: adultAvailable(env, options.country),
        verificationAvailable: verificationAvailable(env, options.country), siteEmail: siteEmail || null });
    }
    if (request.method === 'GET' && path === '/api/friends') {
      if (!profile) fail(401, 'Sign in to continue.');
      const rows = await db.all(`SELECT p.name,p.community FROM friends f JOIN profiles p
        ON p.id=CASE WHEN f.a=? THEN f.b ELSE f.a END
        WHERE f.a=? OR f.b=? ORDER BY f.created DESC LIMIT 100`, profile.id, profile.id, profile.id);
      return json({ friends: rows });
    }
    if (request.method !== 'POST') fail(404, 'This page could not be found.');
    const payload = await bodyOf(request);
    if (path === '/api/auth/start' || path === '/api/auth/verify') {
      if (uk && options.country !== 'GB') fail(403, 'The live pilot is available in the UK.');
      const email = emailOf(payload.email);
      if (siteEmail === email) return await createSession(db, payload, email, url, now);
      if (!options.localCode && (!env.RESEND_API_KEY || !env.EMAIL_FROM)) {
        fail(503, siteEmail ? 'Use the email on your preview account to sign in.' : 'Email sign-in is unavailable in this environment.');
      }
      if (!env.AUTH_SECRET) fail(503, 'Email sign-in is unavailable in this environment.');
      const ip = options.clientIp || request.headers.get('CF-Connecting-IP') || 'unknown';
      await rate(db, 'auth:' + await digest(ip), 35, MINUTE * 15, now);
      if (path === '/api/auth/start') {
        await rate(db, 'send:' + await digest(email), 5, MINUTE * 15, now);
        const code = oneTimeCode();
        const hash = await signature(email + ':' + code, env.AUTH_SECRET);
        const saved = await db.one(`INSERT INTO codes (email,digest,sent,expires) VALUES (?,?,?,?)
          ON CONFLICT(email) DO UPDATE SET digest=excluded.digest,sent=excluded.sent,expires=excluded.expires,attempts=0
          WHERE codes.sent<=? RETURNING email`, email, hash, now, now + 10 * MINUTE, now - 45_000);
        if (!saved) fail(429, 'Wait 45 seconds before requesting another code.');
        try { await sendCode(email, code, env, options); } catch (error) {
          await db.run('DELETE FROM codes WHERE email=? AND digest=?', email, hash);
          throw error;
        }
        return json({ sent: true });
      }
      if (typeof payload.code !== 'string' || !/^\d{6}$/.test(payload.code)) fail(400, 'Enter the six-digit code.');
      const saved = await db.one(`UPDATE codes SET attempts=attempts+1 WHERE email=? AND expires>? AND attempts<5 RETURNING digest`, email, now);
      const expected = await signature(email + ':' + payload.code, env.AUTH_SECRET);
      if (!saved || !sameSecret(expected, saved.digest)) fail(400, 'That code is incorrect or expired. Request another code.');
      const redeemed = await db.run('DELETE FROM codes WHERE email=? AND digest=?', email, saved.digest);
      if (!redeemed) fail(400, 'That code has already been used. Request another code.');
      return await createSession(db, payload, email, url, now);
    }

    if (!profile) fail(401, 'Sign in to continue.');
    const id = profile.id;
    const canAdult = adultAvailable(env, options.country) && profile.adult_verified_until > now && await verifiedAdult(db, id, now);
    if (path === '/api/verification/start' || path === '/api/verification/status') {
      if (!verificationAvailable(env, options.country)) fail(503, 'Identity verification is unavailable here.');
      return await checkIdentity(db, env, profile, url, now, path.endsWith('/start'));
    }
    if (path === '/api/logout' || path === '/api/room/leave') {
      await db.run('DELETE FROM queue WHERE user_id=?', id);
      const calls = await db.all('UPDATE calls SET ended=? WHERE ended IS NULL AND (a=? OR b=?) RETURNING *', now, id, id);
      await Promise.all(calls.map((call) => closeModeratedRoom(db, env, call, now)));
      if (path === '/api/room/leave') return json({ ok: true });
      await db.run('DELETE FROM sessions WHERE token=?', tokenHash);
      return json({ ok: true }, 200, { 'Set-Cookie': authCookie(url, '', 0) });
    }
    if (path === '/api/billing/checkout' || path === '/api/billing/manage') {
      if (profile.community === 'women') fail(409, 'Your community is always free.');
      fail(503, 'Checkout is unavailable in this preview.');
    }
    if (path === '/api/room/join') {
      await rate(db, 'join:' + id, 20, MINUTE, now);
      const adult = payload.adult === true;
      if (uk && (!canAdult || !adult)) fail(403, 'UK calls require verified adults and consent to this room.');
      if (!uk && adult) fail(403, 'Adult rooms are unavailable in the private preview.');
      const expired = await db.all(`UPDATE calls SET ended=? WHERE ended IS NULL AND (seen_a<=? OR seen_b<=?)
        AND (a=? OR b=?) RETURNING *`, now, now-HEARTBEAT, now-HEARTBEAT, id, id);
      await Promise.all(expired.map((call) => closeModeratedRoom(db, env, call, now)));
      const active = await currentCall(db, id, now);
      if (active) {
        if (adult !== Boolean(active.adult)) fail(409, 'Leave the current room before switching modes.');
        return json(await callState(db, active, id));
      }
      const targets = Array.isArray(payload.targets) ? [...new Set(payload.targets)] : [];
      if (!targets.length || targets.some((value) => !pools[profile.community].includes(value))) fail(400, 'Choose at least one available community.');
      await db.run(`INSERT INTO queue (user_id,targets,seen,adult,adult_consented_at) VALUES (?,?,?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET targets=excluded.targets,seen=excluded.seen,adult=excluded.adult,adult_consented_at=excluded.adult_consented_at`,
        id, ',' + targets.join(',') + ',', now, Number(adult), adult ? now : null);
      return json(await match(db, id, now, uk));
    }
    if (path === '/api/room/poll') {
      const call = await currentCall(db, id, now);
      if (call) {
        if ((call.adult && !canAdult) || (uk && !call.adult)) {
          await db.run('UPDATE calls SET ended=? WHERE id=? AND ended IS NULL', now, call.id);
          await closeModeratedRoom(db, env, call, now);
          return json({ state: 'ended' });
        }
        await db.run(call.a === id ? 'UPDATE calls SET seen_a=? WHERE id=? AND ended IS NULL' : 'UPDATE calls SET seen_b=? WHERE id=? AND ended IS NULL', now, call.id);
        return json(await callState(db, call, id));
      }
      if (typeof payload.callId === 'string') {
        const ended = await db.one(`UPDATE calls SET ended=COALESCE(ended,?) WHERE id=? AND (a=? OR b=?) RETURNING *`, now, payload.callId, id, id);
        await closeModeratedRoom(db, env, ended, now);
        return json({ state: 'ended' });
      }
      if (!canAdult) await db.run('DELETE FROM queue WHERE user_id=? AND adult=1', id);
      if (uk) await db.run('DELETE FROM queue WHERE user_id=? AND adult=0', id);
      const queued = await db.run('UPDATE queue SET seen=? WHERE user_id=? AND seen>?', now, id, now - HEARTBEAT);
      return json(queued ? await match(db, id, now, uk) : { state: 'ended' });
    }
    if (path === '/api/room/transport') {
      if (!canAdult) fail(403, 'UK calls require a verified adult profile.');
      const call = await currentCall(db, id, now);
      if (!call?.adult || call.id !== payload.callId || call.adult_terms !== UK_TERMS) fail(404, 'This room is unavailable.');
      if (!await verifiedAdult(db, call.a === id ? call.b : call.a, now)) fail(409, 'The other participant’s verification has expired.');
      return await transportFor(db, env, call, id, now);
    }
    if (path === '/api/room/ice') {
      const stun = { urls: 'stun:stun.l.google.com:19302' };
      if (env.TURN_URL && env.TURN_SECRET) {
        const username = Math.floor(now / 1000 + 3600) + ':' + id;
        const key = await crypto.subtle.importKey('raw', encoder.encode(env.TURN_SECRET), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
        const password = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(username)))));
        return json({ iceServers: [stun, { urls: env.TURN_URL.split(',').map(value => value.trim()), username, credential: password }] });
      }
      return json({ iceServers: [stun] });
    }
    if (path === '/api/room/signal' || path === '/api/room/report' || path === '/api/room/block' || path === '/api/room/privacy') {
      if (typeof payload.callId !== 'string' || payload.callId.length !== 36) fail(400, 'Invalid call.');
      const call = await db.one('SELECT * FROM calls WHERE id=? AND (a=? OR b=?)', payload.callId, id, id);
      if (!call) fail(404, 'This call is no longer available.');
      if (call.adult && !canAdult && (path === '/api/room/privacy' || path === '/api/room/signal')) {
        fail(403, 'Verified adult rooms are unavailable for this account.');
      }
      const peer = call.a === id ? call.b : call.a;
      if (path === '/api/room/privacy') {
        if (typeof payload.reveal !== 'boolean' || typeof payload.friend !== 'boolean') fail(400, 'Invalid privacy settings.');
        const side = call.a === id ? 'a' : 'b';
        if (call.seen_a <= now-HEARTBEAT || call.seen_b <= now-HEARTBEAT) fail(409, 'This call has ended.');
        const updated = await db.one(`UPDATE calls SET ${side}_reveal=?,${side}_friend=?,privacy_version=privacy_version+1
          WHERE id=? AND ended IS NULL RETURNING *`, Number(payload.reveal), Number(payload.friend), call.id);
        if (!updated) fail(409, 'This call has ended.');
        return json(await callState(db, updated, id));
      } else if (path === '/api/room/signal') {
        if (call.adult || uk) fail(403, 'This room uses the managed video connection.');
        const kind = call.a === id ? 'offer' : 'answer';
        if (call.ended || call.seen_a <= now-HEARTBEAT || call.seen_b <= now-HEARTBEAT) fail(409, 'This call has ended.');
        if (payload.type !== kind || typeof payload.sdp !== 'string' || payload.sdp.length > 70_000 || !payload.sdp.startsWith('v=0')) fail(400, 'Invalid call signal.');
        await db.run('INSERT OR IGNORE INTO signals VALUES (?,?,?)', call.id, kind, payload.sdp);
      } else if (path === '/api/room/report') {
        if (!ALLOWED_REASONS.includes(payload.reason) && (call.adult || !STANDARD_REASONS.includes(payload.reason))) fail(400, 'Choose a reason for the report.');
        const note = typeof payload.note === 'string' ? payload.note.trim().slice(0, 500) : '';
        await db.run('INSERT OR IGNORE INTO reports VALUES (?,?,?,?,?,?)', call.id, id, peer, payload.reason, note, now);
      } else {
        await db.run('INSERT OR IGNORE INTO blocks VALUES (?,?)', id, peer);
        await db.run('UPDATE calls SET ended=? WHERE id=? AND ended IS NULL', now, call.id);
        await closeModeratedRoom(db, env, call, now);
      }
      return json({ ok: true });
    }
    fail(404, 'This page could not be found.');
  } catch (error) {
    if (!(error instanceof HttpError)) console.error(error);
    return json({ error: error instanceof HttpError ? error.message : 'Something went wrong. Try again.' }, error.status || 500);
  }
}
