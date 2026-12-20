export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (!path.startsWith('/api/')) {
      return secure(assetResponse(request.method, path, (file) => Uint8Array.from(atob(embedded[file]), (character) => character.charCodeAt(0))), env);
    }
    if (!env.DB) return secure(json({ error: 'The preview database is unavailable.' }, 503));
    const db = {
      one(sql, ...args) { return env.DB.prepare(sql).bind(...args).first(); },
      async all(sql, ...args) { return (await env.DB.prepare(sql).bind(...args).all()).results; },
      async run(sql, ...args) { return (await env.DB.prepare(sql).bind(...args).run()).meta.changes; },
    };
    return secure(await handleApi(request, env, db, { trustSiteIdentity: true, country: request.cf?.country }), env);
  },
};
