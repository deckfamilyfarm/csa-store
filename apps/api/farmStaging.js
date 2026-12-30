import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { stagingDbPool, verifyStagingDatabase } from './lib/farmStagingDb.js';
import { listPublicFarmEvents } from './lib/farmEventStore.js';
import { farmLegacyRoutes } from './lib/farmLegacyRoutes.js';

const buildDir = new URL('../../design/template/vite-app/dist-staging/', import.meta.url);
const index = fileURLToPath(new URL('index.html', buildDir));
const publicReview = process.env.FARM_STAGING_PUBLIC_REVIEW === 'true';
const previewPassword = process.env.FARM_STAGING_PREVIEW_PASSWORD;
if (!publicReview && (!previewPassword || previewPassword.length < 24)) {
  throw new Error('Set a separate staging preview password (at least 24 characters).');
}
if (!(await readFile(index, 'utf8')).includes('name="farm-release" content="staging"')) {
  throw new Error('Build the staging frontend before running this service.');
}
if (Object.entries(process.env).some(([name, value]) => value &&
  /^(?:DATABASE_URL$|STORE_DB_|STRIPE_|BREVO_|SMTP_|MAIL_|EMAIL_|LL_|LOCALLINE_|LOCAL_LINE_|SQUARE_|PRINTIFY_|TIMESHEETS_|DO_SPACES_|AWS_)/.test(name))) {
  throw new Error('Remove production database and provider configuration before starting staging.');
}
const auth = 'Basic ' + Buffer.from('preview:' + previewPassword).toString('base64');
const digest = value => createHash('sha256').update(value).digest();
const expectedAuth = digest(auth);
const pool = stagingDbPool();
await verifyStagingDatabase(pool);

const app = express();
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.set({
    'X-Robots-Tag': 'noindex, nofollow',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'self'; connect-src 'self'; form-action 'none'; frame-src 'none'; frame-ancestors 'none'; base-uri 'self'; img-src 'self' data: https://dff-website-media.sfo3.cdn.digitaloceanspaces.com https://dff-website-media.sfo3.digitaloceanspaces.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com"
  });
  next();
});
app.get('/api/health', (_req, res) => res.json({ ok: true, mode: 'synthetic-staging' }));
app.use((req, res, next) => {
  if (!publicReview && !timingSafeEqual(digest(req.get('authorization') || ''), expectedAuth)) {
    return res.set('WWW-Authenticate', 'Basic realm="Farm staging"').sendStatus(401);
  }
  if (!['GET', 'HEAD'].includes(req.method)) {
    return res.set('Allow', 'GET, HEAD').status(405).json({ error: 'Staging is read-only.' });
  }
  next();
});

const respond = operation => (req, res, next) => Promise.resolve(operation(req, res)).catch(next);
app.get('/api/events', respond(async (_req, res) => res.json({ events: await listPublicFarmEvents(pool) })));
app.get('/api/events/:slug', respond(async (req, res) => res.json({ event: await listPublicFarmEvents(pool, req.params.slug) })));
app.get('/api/staging/:fixture(catalog|orders)', respond(async (req, res) => {
  const [[row]] = await pool.query('SELECT payload FROM staging_fixtures WHERE name = ?', [req.params.fixture]);
  res.json(typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload);
}));
app.use('/api', (_req, res) => res.status(404).json({ error: 'This service is disabled in staging.' }));

app.use((req, res, next) => farmLegacyRoutes(req, res, next, { isolatedPreview: true }));
app.use(express.static(fileURLToPath(buildDir), { index: false }));
app.get(['/', '/farm', '/the-farm', '/the-farmily', '/intern-program', '/dogs', '/land-search', '/events',
  '/event-details/:slug', '/staging/catalog'], (_req, res) => res.sendFile(index));
app.use((_req, res) => res.status(404).send('This page is disabled in staging.'));
app.use((error, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.status === 404) return res.status(404).json({ error: 'Event not found.' });
  console.error('Staging request failed.');
  return res.status(500).json({ error: 'Staging request failed.' });
});

app.listen(Number(process.env.PORT || 8080), process.env.NODE_ENV === 'test' ? '127.0.0.1' : '0.0.0.0',
  () => console.log('Synthetic farm staging is listening.'));
