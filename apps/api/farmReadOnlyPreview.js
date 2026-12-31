import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import express from 'express';
import mysql from 'mysql2/promise';
import { createStaffPreview } from './lib/staffPreview.js';
import { listPublicFarmEvents } from './lib/farmEventStore.js';
import { farmLegacyRoutes } from './lib/farmLegacyRoutes.js';
import { farmDiscoveryPages } from './lib/farmDiscoveryPages.js';
import { imageIdPattern } from './lib/newsletterContent.js';

const store = 'https://store.deckfamilyfarm.com';
const newsletter = 'https://newsletter.deckfamilyfarm.com';
const admin = 'https://admin.deckfamilyfarm.com';
const sessions = new Map();
const sessionMs = 4 * 60 * 60 * 1000;
const preview = createStaffPreview(process.env, {
  readOnly: true,
  authorize: async id => (sessions.get(id) || 0) > Date.now()
});

const { FARM_EVENTS_DB_HOST: dbHost, FARM_EVENTS_DB_PORT: dbPort, FARM_EVENTS_DB_USER: dbUser,
  FARM_EVENTS_DB_PASSWORD: dbPassword, FARM_EVENTS_DB_CA: dbCa } = process.env;
if (!dbHost || !dbPort || dbUser !== 'dff_preview_events_reader' || !dbPassword || !dbCa) {
  throw new Error('Set the verified read-only event connection before starting the staff preview.');
}
const db = mysql.createPool({ host: dbHost, port: Number(dbPort), user: dbUser, password: dbPassword, database: 'store',
  ssl: { ca: dbCa, rejectUnauthorized: true, verifyIdentity: true }, connectionLimit: 3, connectTimeout: 8000 });
const [grants] = await db.query('SHOW GRANTS FOR CURRENT_USER');
const permissions = grants.map(row => Object.values(row)[0].replaceAll('"', '`'));
const hasEventCoverGrant = permissions.some(line => /^GRANT SELECT ON `store`\.`farm_published_event_images` TO /.test(line));
if (permissions.length !== (hasEventCoverGrant ? 3 : 2) || !permissions.some(line => /^GRANT USAGE ON \*\.\* TO /.test(line)) ||
    !permissions.some(line => /^GRANT SELECT \(`published`, `slug`\) ON `store`\.`farm_events` TO /.test(line)) ||
    permissions.some(line => /WITH GRANT OPTION/i.test(line))) {
  throw new Error('Preview events require SELECT on the published event fields only.');
}

const app = express();
app.disable('x-powered-by');
app.get('/robots.txt', (_req, res) => res.set('X-Robots-Tag', 'noindex, nofollow')
  .type('text/plain').send('User-agent: *\nDisallow: /\n'));
app.use(preview.router);
app.get('/api/health', (_req, res) => res.json({ ok: true, mode: 'staff-content-review' }));
app.post('/api/admin/login', express.json({ limit: '4kb' }), async (req, res) => {
  if (!req.staffPreviewSignIn || typeof req.body?.username !== 'string' || typeof req.body?.password !== 'string') {
    return res.sendStatus(400);
  }
  try {
    const response = await fetch(`${store}/api/admin/login`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: req.body.username, password: req.body.password })
    });
    if (!response.ok) return res.sendStatus(response.status >= 500 ? 503 : 403);
    const result = await response.json();
    if (!result.user?.id || !result.token) return res.sendStatus(403);
    const id = randomBytes(24).toString('base64url');
    const now = Date.now();
    for (const [key, deadline] of sessions) if (deadline <= now) sessions.delete(key);
    sessions.set(id, now + sessionMs);
    req.staffPreviewSignIn(id, res);
    return res.json({ ok: true });
  } catch {
    return res.sendStatus(503);
  }
});

function eventCoversUnavailable(error) {
  return ['ER_TABLEACCESS_DENIED_ERROR', 'ER_NO_SUCH_TABLE'].includes(error.code);
}

async function canReadEventCovers() {
  try {
    await db.query('SELECT id FROM farm_published_event_images LIMIT 0');
    return true;
  } catch (error) {
    if (eventCoversUnavailable(error)) return false;
    throw error;
  }
}

app.get('/api/events/images/:id', async (req, res) => {
  if (!imageIdPattern.test(req.params.id)) return res.sendStatus(404);
  try {
    const [[image]] = await db.query('SELECT bytes FROM farm_published_event_images WHERE id = ?', [req.params.id]);
    return image ? res.type('image/webp').send(image.bytes) : res.sendStatus(404);
  } catch (error) {
    return res.sendStatus(eventCoversUnavailable(error) ? 404 : 503);
  }
});

app.get('/api/events/:slug?', async (req, res) => {
  try {
    const [events, showCovers] = await Promise.all([listPublicFarmEvents(db, req.params.slug), canReadEventCovers()]);
    const publicFields = event => {
      if (showCovers) return event;
      const { cover: _cover, ...fields } = event;
      return fields;
    };
    return res.json(req.params.slug ? { event: publicFields(events) } : { events: events.map(publicFields) });
  } catch (error) {
    return res.sendStatus(error.status === 404 ? 404 : 503);
  }
});

const contentRoutes = [
  [/^\/api\/(?:catalog|site-content|drop-sites|storefront\/settings)\/?$/, store],
  [/^\/api\/newsletter\/(?:latest-issue|entries\/(?:blog|issue)(?:\/[^/]+)?|images\/[a-f0-9]{64})\/?$/, newsletter],
  [/^\/api\/storefront\/sale\/?$/, 'https://turkeys.deckfamilyfarm.com'],
  [/^\/api\/merchandise\/catalog\/?$/, 'https://merchandise.deckfamilyfarm.com']
];

app.use('/api', async (req, res) => {
  if (!['GET', 'HEAD'].includes(req.method)) return res.status(405).json({ error: 'The preview is read-only.' });
  const resource = new URL(`https://preview.invalid${req.originalUrl}`);
  const upstream = contentRoutes.find(([path]) => path.test(resource.pathname))?.[1];
  if (!upstream) return res.status(404).json({ error: 'This API is unavailable in the preview.' });
  try {
    const target = new URL(upstream);
    target.pathname = resource.pathname;
    target.search = resource.search;
    const response = await fetch(target, { method: req.method, redirect: 'error', signal: AbortSignal.timeout(12000) });
    const type = response.headers.get('content-type') || '';
    if (!/^(?:application\/json|image\/(?:webp|jpeg|png|avif))(?:[;\s]|$)/i.test(type)) return res.sendStatus(502);
    res.status(response.status).type(type);
    if (!response.body) return res.end();
    await pipeline(Readable.fromWeb(response.body), res);
  } catch {
    if (!res.headersSent) return res.sendStatus(502);
  }
});

const dist = fileURLToPath(new URL('../../design/template/vite-app/dist/', import.meta.url));
const serveFrontend = (_req, res) => res.sendFile('index.html', { root: dist });
app.get('/admin', (_req, res) => res.redirect(302, `${admin}/`));
// Serve the review copy before the Wix redirects for subscription and merchandise.
app.use(farmDiscoveryPages(new URL('../../design/template/vite-app/dist/', import.meta.url), { isolatedPreview: true }));
app.get('/merchandise', serveFrontend);
app.use((req, res, next) => farmLegacyRoutes(req, res, next, { isolatedPreview: true }));
app.use(express.static(dist));
app.get('*', serveFrontend);
app.listen(Number(process.env.PORT || 8080), process.env.API_BIND_HOST || '0.0.0.0', () => console.log('Read-only farm staff preview is listening.'));
