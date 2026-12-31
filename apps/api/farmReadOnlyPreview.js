import { fileURLToPath, pathToFileURL } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import express from 'express';
import mysql from 'mysql2/promise';
import { listPublicFarmEvents } from './lib/farmEventStore.js';
import { farmLegacyRoutes } from './lib/farmLegacyRoutes.js';
import { farmDiscoveryPages } from './lib/farmDiscoveryPages.js';
import { imageIdPattern } from './lib/newsletterContent.js';

const dist = new URL('../../design/template/vite-app/dist/', import.meta.url);
const store = 'https://store.deckfamilyfarm.com';
const newsletter = 'https://newsletter.deckfamilyfarm.com';
const admin = 'https://admin.deckfamilyfarm.com';
const contentRoutes = [
  [/^\/api\/(?:catalog|site-content|drop-sites|storefront\/settings)\/?$/, store],
  [/^\/api\/newsletter\/(?:latest-issue|entries\/(?:blog|issue)(?:\/[^/]+)?|images\/[a-f0-9]{64})\/?$/, newsletter],
  [/^\/api\/storefront\/sale\/?$/, 'https://turkeys.deckfamilyfarm.com'],
  [/^\/api\/merchandise\/catalog\/?$/, 'https://merchandise.deckfamilyfarm.com']
];

function eventCoversUnavailable(error) {
  return ['ER_TABLEACCESS_DENIED_ERROR', 'ER_NO_SUCH_TABLE'].includes(error.code);
}

function previewOriginHosts(origins) {
  if (!origins) throw new Error('Set the allowed HTTPS preview origins.');
  return new Set(origins.split(',').map(value => {
    const origin = new URL(value.trim());
    if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/') {
      throw new Error('Preview origins must be HTTPS hostnames.');
    }
    return origin.host;
  }));
}

function pickupSummaries(sites) {
  // The published signup table needs only the pickup name, address, and schedule.
  return sites.map(({ id, name, address, dayOfWeek, openTime, closeTime, type, fulfillmentType }) =>
    ({ id, name, address, dayOfWeek, openTime, closeTime, type, fulfillmentType }));
}

const previewData = new Map([
  ['/api/drop-sites', data => ({ dropSites: pickupSummaries(data.dropSites) })],
  ['/api/catalog', data => ({ ...data, dropSites: pickupSummaries(data.dropSites) })],
  ['/api/merchandise/catalog', data => ({ ...data, checkoutEnabled: false })],
  ['/api/storefront/sale', data => ({ ...data, sale: { ...data.sale, open: false } })]
]);

export async function createFarmReadOnlyPreview({ db, origins, frontend = dist, fetchPublic = fetch }) {
  const allowedHosts = previewOriginHosts(origins);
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
  app.use((req, res, next) => {
    res.set({
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      'Referrer-Policy': 'same-origin',
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'self'"
    });
    const read = req.method === 'GET' || req.method === 'HEAD';
    if (req.path === '/api/health' && read) return next();
    if (!allowedHosts.has(req.get('Host')?.toLowerCase())) return res.sendStatus(404);
    if (!read) return res.set('Allow', 'GET, HEAD').status(405).json({ error: 'The preview is read-only.' });
    next();
  });
  app.get('/api/health', (_req, res) => res.json({ ok: true, mode: 'public-content-review' }));
  app.get('/robots.txt', (_req, res) => res.type('text/plain').send('User-agent: *\nDisallow: /\n'));
  // An explicit empty fragment discards the key on a former share link.
  app.get(['/_staff-preview', '/_staff-preview/share'], (_req, res) => res.redirect(302, '/#'));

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
      const [events, showCovers] = await Promise.all([
        listPublicFarmEvents(db, req.params.slug),
        db.query('SELECT id FROM farm_published_event_images LIMIT 0').then(() => true, error => {
          if (eventCoversUnavailable(error)) return false;
          throw error;
        })
      ]);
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

  app.use('/api', async (req, res) => {
    const resource = new URL(`https://preview.invalid${req.originalUrl}`);
    const upstream = contentRoutes.find(([path]) => path.test(resource.pathname))?.[1];
    if (!upstream) return res.status(404).json({ error: 'This API is unavailable in the preview.' });
    try {
      const target = new URL(upstream);
      target.pathname = resource.pathname;
      target.search = resource.search;
      // Send only the public URL and method. Incoming cookies and credentials stay on this host.
      const response = await fetchPublic(target, { method: req.method, redirect: 'error', signal: AbortSignal.timeout(12000) });
      const type = response.headers.get('content-type') || '';
      if (!/^(?:application\/json|image\/(?:webp|jpeg|png|avif))(?:[;\s]|$)/i.test(type)) {
        await response.body?.cancel();
        return res.sendStatus(502);
      }
      const project = previewData.get(resource.pathname.replace(/\/$/, ''));
      if (project && response.ok && req.method === 'GET') return res.status(response.status).json(project(await response.json()));
      res.status(response.status).type(type);
      if (!response.body) return res.end();
      await pipeline(Readable.fromWeb(response.body), res);
    } catch {
      if (!res.headersSent) return res.sendStatus(502);
    }
  });

  const buildDir = fileURLToPath(frontend);
  const serveFrontend = (_req, res) => res.sendFile('index.html', { root: buildDir });
  app.get(['/admin', '/admin/*'], (_req, res) => res.redirect(302, `${admin}/`));
  // Serve the review copy before the Wix redirects for subscription and merchandise.
  app.use(farmDiscoveryPages(frontend, { isolatedPreview: true }));
  app.get('/merchandise', serveFrontend);
  app.use((req, res, next) => farmLegacyRoutes(req, res, next, { isolatedPreview: true }));
  app.use(express.static(buildDir));
  app.get('*', serveFrontend);
  return app;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { FARM_EVENTS_DB_HOST: host, FARM_EVENTS_DB_PORT: port, FARM_EVENTS_DB_USER: user,
    FARM_EVENTS_DB_PASSWORD: password, FARM_EVENTS_DB_CA: ca, FARM_STAFF_PREVIEW_ORIGIN: origins } = process.env;
  if (!host || !port || user !== 'dff_preview_events_reader' || !password || !ca) {
    throw new Error('Set the verified read-only event connection before starting the public preview.');
  }
  const db = mysql.createPool({ host, port: Number(port), user, password, database: 'store',
    ssl: { ca, rejectUnauthorized: true, verifyIdentity: true }, connectionLimit: 3, connectTimeout: 8000 });
  try {
    const app = await createFarmReadOnlyPreview({ db, origins });
    app.listen(Number(process.env.PORT || 8080), process.env.API_BIND_HOST || '0.0.0.0',
      () => console.log('Public read-only farm preview is listening.'));
  } catch (error) {
    await db.end();
    throw error;
  }
}
