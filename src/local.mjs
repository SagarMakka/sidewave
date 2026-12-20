import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { handleApi } from './api.mjs';
import { assetResponse, secure } from './assets.mjs';

const env = { ...process.env };
const port = Number(env.PORT || 3030);
const localCodes = process.argv.includes('--local-codes');
if (localCodes && env.SIDEWAVE_MODE === 'uk' && env.YOTI_ENVIRONMENT === 'production') {
  throw new Error('Local email codes can only be used with sandbox verification.');
}
if (localCodes) env.AUTH_SECRET ||= randomBytes(32).toString('hex');
const directory = new URL('../data/', import.meta.url);
mkdirSync(directory, { recursive: true });
const database = new DatabaseSync(fileURLToPath(new URL(env.SIDEWAVE_TEST_DATABASE || 'sidewave.sqlite', directory)));
database.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
const migrations = new URL('../drizzle/', import.meta.url);
const version = database.prepare('PRAGMA user_version').get().user_version;
const existing = database.prepare("SELECT 1 FROM sqlite_master WHERE name='profiles'").get();
const applied = version || (existing ? 1 : 0);
const pending = readdirSync(migrations).filter((name) => name.endsWith('.sql')).sort().slice(applied);
for (const [index, migration] of pending.entries()) {
  database.exec('BEGIN');
  try {
    database.exec(readFileSync(new URL(migration, migrations), 'utf8'));
    database.exec('PRAGMA user_version=' + (applied + index + 1));
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}
const db = {
  one(sql, ...args) { return database.prepare(sql).get(...args); },
  all(sql, ...args) { return database.prepare(sql).all(...args); },
  run(sql, ...args) { return database.prepare(sql).run(...args).changes; },
};

const server = createServer(async (incoming, outgoing) => {
  try {
    const origin = env.APP_ORIGIN || `http://localhost:${port}`;
    const url = new URL(origin);
    // Resolve only the request path, including when the client sends an absolute target.
    const target = new URL(incoming.url, origin);
    url.pathname = target.pathname;
    url.search = target.search;
    const body = ['GET', 'HEAD'].includes(incoming.method) ? undefined : Readable.toWeb(incoming);
    const request = new Request(url, { method: incoming.method, headers: incoming.headers, body, ...(body ? { duplex: 'half' } : {}) });
    const response = secure(url.pathname.startsWith('/api/')
      ? await handleApi(request, env, db, {
          clientIp: incoming.socket.remoteAddress,
          country: env.UK_TRUST_EDGE_COUNTRY === '1' ? request.headers.get('X-Sidewave-Country') : undefined,
          localCode: localCodes ? (email, code) => console.log(`[LOCAL ONLY] ${email}  ${code}`) : null,
        })
      : assetResponse(request.method, url.pathname, (file) => readFileSync(new URL('../public/' + file, import.meta.url))), env);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) Readable.fromWeb(response.body).pipe(outgoing);
    else outgoing.end();
  } catch (error) {
    console.error(error);
    if (!outgoing.headersSent) outgoing.writeHead(500);
    outgoing.end();
  }
});
server.listen(port, '127.0.0.1', () => console.log(`Sidewave at http://localhost:${port}`));
