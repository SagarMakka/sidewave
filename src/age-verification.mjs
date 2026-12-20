const YOTI_ORIGIN = 'https://api.yoti.com';
const YOTI_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const YOTI_CAPTURE_SECONDS = 900;
const YOTI_VERIFIED_MS = 30 * 24 * 60 * 60 * 1000;
const YOTI_SIGNING_ALGORITHM = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
const yotiTextEncoder = new TextEncoder();

function yotiAppOrigin(env) {
  try {
    const url = new URL(env.APP_ORIGIN);
    if (url.protocol === 'https:' && !url.username && !url.password &&
        url.pathname === '/' && !url.search && !url.hash) return url.origin;
  } catch {
    // Public verification requires an explicitly configured HTTPS origin.
  }
  return null;
}

export function yotiConfigured(env) {
  return Boolean((env.YOTI_ENVIRONMENT === 'sandbox' || env.YOTI_ENVIRONMENT === 'production') &&
    typeof env.YOTI_CLIENT_SDK_ID === 'string' && YOTI_UUID.test(env.YOTI_CLIENT_SDK_ID) &&
    typeof env.YOTI_PRIVATE_KEY_PEM === 'string' &&
    /^\s*-----BEGIN (?:RSA )?PRIVATE KEY-----/.test(env.YOTI_PRIVATE_KEY_PEM) && yotiAppOrigin(env));
}

function yotiBasePath(env) {
  return env.YOTI_ENVIRONMENT === 'sandbox' ? '/sandbox/idverify/v1' : '/idverify/v1';
}

function yotiBase64(bytes) {
  return btoa(String.fromCharCode(...bytes));
}

function yotiDer(tag, content) {
  const length = [];
  if (content.length < 128) {
    length.push(content.length);
  } else {
    for (let size = content.length; size > 0; size = Math.floor(size / 256)) length.unshift(size % 256);
    length.unshift(0x80 | length.length);
  }
  return Uint8Array.of(tag, ...length, ...content);
}

async function yotiSigningKey(pem) {
  const match = pem.replace(/\\n/g, '\n').trim().match(
    /^-----BEGIN ((?:RSA )?PRIVATE KEY)-----\s+([A-Za-z0-9+/=\s]+)\s+-----END \1-----$/,
  );
  if (!match) throw new Error('The Yoti private key is invalid.');
  let der = Uint8Array.from(atob(match[2].replace(/\s/g, '')), (character) => character.charCodeAt(0));
  if (match[1] === 'RSA PRIVATE KEY') {
    // Wrap PKCS#1 RSA keys in the PKCS#8 envelope required by Web Crypto.
    const rsaEncryption = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
    der = yotiDer(0x30, Uint8Array.of(0x02, 0x01, 0x00, ...rsaEncryption, ...yotiDer(0x04, der)));
  }
  return crypto.subtle.importKey('pkcs8', der, YOTI_SIGNING_ALGORITHM, false, ['sign']);
}

async function yotiJson(response) {
  if (!response.body) throw new Error('Yoti returned an empty response.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let content = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 1024 * 1024) {
      await reader.cancel();
      throw new Error('Yoti returned an oversized response.');
    }
    content += decoder.decode(value, { stream: true });
  }
  try {
    return JSON.parse(content + decoder.decode());
  } catch {
    throw new Error('Yoti returned an invalid response.');
  }
}

async function yotiRequest(env, path, body) {
  if (!yotiConfigured(env)) throw new Error('Yoti identity verification is not configured.');
  const url = new URL(yotiBasePath(env) + path, YOTI_ORIGIN);
  url.searchParams.set('sdkId', env.YOTI_CLIENT_SDK_ID);
  url.searchParams.set('nonce', crypto.randomUUID());
  url.searchParams.set('timestamp', String(Math.floor(Date.now() / 1000)));
  const method = body === undefined ? 'GET' : 'POST';
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const message = method + '&' + path + url.search +
    (payload === undefined ? '' : '&' + yotiBase64(yotiTextEncoder.encode(payload)));
  const key = await yotiSigningKey(env.YOTI_PRIVATE_KEY_PEM);
  const signature = await crypto.subtle.sign(YOTI_SIGNING_ALGORITHM.name, key, yotiTextEncoder.encode(message));
  const headers = { Accept: 'application/json', 'X-Yoti-Auth-Digest': yotiBase64(new Uint8Array(signature)) };
  if (payload !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(url, { method, headers, body: payload, signal: AbortSignal.timeout(10_000), redirect: 'error' });
  if (response.status === 204) return null;
  if (!response.ok) {
    if (response.body) await response.body.cancel();
    throw new Error('Yoti verification request failed.');
  }
  return yotiJson(response);
}

export async function createYotiSession(env, { returnUrl, userId }) {
  if (typeof userId !== 'string' || !YOTI_UUID.test(userId)) throw new Error('Invalid verification account.');
  const redirect = new URL(returnUrl);
  if (redirect.protocol !== 'https:' || redirect.origin !== yotiAppOrigin(env) || redirect.username || redirect.password) {
    throw new Error('Invalid verification return URL.');
  }
  const startedAt = Date.now();
  const result = await yotiRequest(env, '/sessions', {
    client_session_token_ttl: YOTI_CAPTURE_SECONDS,
    resources_ttl: 86_700,
    user_tracking_id: userId,
    block_biometric_consent: false,
    requested_checks: [
      { type: 'ID_DOCUMENT_AUTHENTICITY', config: { manual_check: 'FALLBACK' } },
      { type: 'LIVENESS', config: { liveness_type: 'STATIC', max_retries: 3 } },
      { type: 'ID_DOCUMENT_FACE_MATCH', config: { manual_check: 'FALLBACK' } },
    ],
    requested_tasks: [{ type: 'ID_DOCUMENT_TEXT_DATA_EXTRACTION', config: { manual_check: 'FALLBACK' } }],
    sdk_config: { success_url: redirect.href, error_url: redirect.href, allow_handoff: true },
  });
  const id = result?.session_id ?? result?.sessionId;
  const token = result?.client_session_token;
  const ttl = result?.client_session_token_ttl;
  if (typeof id !== 'string' || !YOTI_UUID.test(id) || typeof token !== 'string' || !YOTI_UUID.test(token) ||
      !Number.isSafeInteger(ttl) || ttl <= 0) throw new Error('Yoti returned an invalid session.');
  const hosted = new URL(yotiBasePath(env) + '/web/index.html', YOTI_ORIGIN);
  hosted.searchParams.set('sessionID', id);
  hosted.searchParams.set('sessionToken', token);
  return { id, url: hosted.href, expiresAt: startedAt + Math.min(ttl, YOTI_CAPTURE_SECONDS) * 1000 };
}

function yotiAdultOnDate(dateOfBirth, now) {
  if (typeof dateOfBirth !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) return false;
  const birth = new Date(dateOfBirth + 'T00:00:00.000Z');
  if (!Number.isFinite(birth.getTime()) || birth.toISOString().slice(0, 10) !== dateOfBirth) return false;
  // Use UK calendar dates for the cutoff. The date can change before UTC in summer.
  const ukDate = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: 'numeric', day: 'numeric' });
  const parts = Object.fromEntries(ukDate.formatToParts(now).map(({ type, value }) => [type, Number(value)]));
  const years = parts.year - birth.getUTCFullYear();
  return years > 18 || (years === 18 && (parts.month > birth.getUTCMonth() + 1 ||
    (parts.month === birth.getUTCMonth() + 1 && parts.day >= birth.getUTCDate())));
}

function yotiVerifiedDocuments(result) {
  if (!Array.isArray(result.checks) || !Array.isArray(result.resources?.id_documents) ||
      !Array.isArray(result.resources?.liveness_capture)) return [];
  const approved = result.checks.filter((check) => check?.state === 'DONE' &&
    check.report?.recommendation?.value === 'APPROVE' && Array.isArray(check.resources_used));
  const liveIds = result.resources.liveness_capture.filter((resource) =>
    typeof resource?.id === 'string' && YOTI_UUID.test(resource.id) && approved.some((check) =>
      check.type === 'LIVENESS' && check.resources_used.includes(resource.id)),
  ).map((resource) => resource.id);
  return result.resources.id_documents.filter((document) =>
    typeof document?.id === 'string' && YOTI_UUID.test(document.id) &&
    approved.some((check) => check.type === 'ID_DOCUMENT_AUTHENTICITY' && check.resources_used.includes(document.id)) &&
    approved.some((check) => check.type === 'ID_DOCUMENT_FACE_MATCH' && check.resources_used.includes(document.id) &&
      liveIds.some((liveId) => check.resources_used.includes(liveId))),
  );
}

export async function getYotiOutcome(env, id, now, expectedUserId) {
  if (typeof id !== 'string' || !YOTI_UUID.test(id) || !Number.isSafeInteger(now) || now <= 0 ||
      !Number.isFinite(new Date(now).getTime())) {
    return { state: 'denied' };
  }
  const endpoint = '/sessions/' + id;
  const result = await yotiRequest(env, endpoint);
  if (!result || (result.session_id ?? result.sessionId) !== id ||
      (expectedUserId !== undefined && result.user_tracking_id !== expectedUserId)) return { state: 'denied' };
  if (result.state === 'ONGOING') return { state: 'pending' };
  if (result.state !== 'COMPLETED') return { state: 'denied' };

  const documents = yotiVerifiedDocuments(result);
  if (documents.length !== 1) return { state: 'denied' };
  const document = documents[0];
  const fieldsMedia = document.document_fields?.media;
  if (fieldsMedia?.type !== 'JSON' || typeof fieldsMedia.id !== 'string' || !YOTI_UUID.test(fieldsMedia.id) ||
      !Array.isArray(document.tasks) || !document.tasks.some((task) =>
        task?.type === 'ID_DOCUMENT_TEXT_DATA_EXTRACTION' && task.state === 'DONE' &&
        Array.isArray(task.generated_media) && task.generated_media.some((media) =>
          media?.id === fieldsMedia.id && media.type === 'JSON'))) return { state: 'denied' };

  // Request only the extracted JSON. Images, date of birth, and the remaining fields are never persisted.
  const fields = await yotiRequest(env, endpoint + '/media/' + fieldsMedia.id + '/content');
  if (!yotiAdultOnDate(fields?.date_of_birth, now)) return { state: 'denied' };
  if (env.YOTI_ENVIRONMENT !== 'production') return { state: 'approved' };
  return { state: 'approved', verifiedUntil: now + YOTI_VERIFIED_MS };
}
