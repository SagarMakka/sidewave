export function pilotTransportUrl(env) {
  try {
    const url = new URL(env.UK_LIVEKIT_URL || '');
    return url.protocol === 'wss:' && !url.username && !url.password && !url.search && !url.hash && url.pathname === '/' ? url : null;
  } catch { return null; }
}

export function pilotMediaConfigured(env) {
  return Boolean(pilotTransportUrl(env) && env.UK_LIVEKIT_KEY && env.UK_LIVEKIT_SECRET?.length >= 32);
}

function pilotBase64(value) {
  return btoa(String.fromCharCode(...value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function pilotToken(env, video, identity, now, ttl) {
  const utf8 = new TextEncoder();
  const issued = Math.floor(now / 1000);
  const claims = { iss: env.UK_LIVEKIT_KEY, sub: identity, iat: issued, nbf: issued - 3, exp: issued + ttl, video };
  const payload = pilotBase64(utf8.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))) + '.' +
    pilotBase64(utf8.encode(JSON.stringify(claims)));
  const key = await crypto.subtle.importKey('raw', utf8.encode(env.UK_LIVEKIT_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, utf8.encode(payload));
  return payload + '.' + pilotBase64(new Uint8Array(sig));
}

function pilotRoomName(id) { return 'sidewave-' + id; }

async function pilotRoomRequest(env, method, body, now) {
  const url = pilotTransportUrl(env);
  if (!url || !pilotMediaConfigured(env)) throw new Error('UK media server unavailable.');
  const api = 'https://' + url.host + '/twirp/livekit.RoomService/' + method;
  const token = await pilotToken(env, { roomCreate: true }, 'sidewave-service', now, 30);
  const result = await fetch(api, { method: 'POST', redirect: 'error',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(6500) });
  if (result.ok || (method === 'DeleteRoom' && result.status === 404)) return;
  throw new Error('UK media room could not be managed.');
}

export async function createPilotRoom(env, id, now) {
  return pilotRoomRequest(env, 'CreateRoom', {
    name: pilotRoomName(id), empty_timeout: 20, departure_timeout: 5, max_participants: 3,
  }, now);
}

export async function deletePilotRoom(env, id, now) {
  return pilotRoomRequest(env, 'DeleteRoom', { room: pilotRoomName(id) }, now);
}

export async function pilotCredentials(env, id, userId, now, moderator = false) {
  const token = await pilotToken(env, {
    room: pilotRoomName(id), roomJoin: true,
    canPublish: !moderator, canSubscribe: true, canPublishData: false, canUpdateOwnMetadata: false,
    ...(!moderator ? { canPublishSources: ['camera', 'microphone'] } : {}),
  }, moderator ? 'sidewave-moderator' : userId, now, 20);
  return { url: pilotTransportUrl(env).origin, token };
}
