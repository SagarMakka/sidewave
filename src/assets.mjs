import { pilotTransportUrl } from './pilot-transport.mjs';

export const assets = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/face-privacy.js': ['face-privacy.js', 'text/javascript; charset=utf-8'],
  '/pilot-media.js': ['pilot-media.js', 'text/javascript; charset=utf-8'],
  '/communities.js': ['communities.js', 'text/javascript; charset=utf-8'],
  '/hero.jpg': ['hero.jpg', 'image/jpeg'],
  '/mark.svg': ['mark.svg', 'image/svg+xml'],
};

export function secure(response, env = {}) {
  const headers = response.headers;
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
  const relay = pilotTransportUrl(env);
  const connections = relay ? ` ${relay.origin} https://${relay.host}` : '';
  headers.set('Content-Security-Policy', `default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' https://cdn.jsdelivr.net https://storage.googleapis.com${connections}; worker-src 'self' blob:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'`);
  return response;
}

export function assetResponse(method, path, getBytes) {
  const asset = Object.hasOwn(assets, path) && assets[path];
  if (!asset || (method !== 'GET' && method !== 'HEAD')) return new Response('Not found', { status: 404 });
  const [file, type] = asset;
  return new Response(method === 'HEAD' ? null : getBytes(file), {
    headers: { 'Content-Type': type, 'Cache-Control': path === '/hero.jpg' ? 'public, max-age=86400' : 'no-cache' },
  });
}
