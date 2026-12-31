import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { createFarmReadOnlyPreview } from '../farmReadOnlyPreview.js';

const host = 'preview.willamettevalleypastures.com';
const origins = 'https://' + host;
const cover = 'a'.repeat(64);
const grants = [
  'GRANT USAGE ON *.* TO `preview`@`%`',
  'GRANT SELECT (`published`, `slug`) ON `store`.`farm_events` TO `preview`@`%`',
  'GRANT SELECT ON `store`.`farm_published_event_images` TO `preview`@`%`'
];

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'farm-public-preview-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const template = await readFile(new URL('../../../design/template/vite-app/index.html', import.meta.url));
  await writeFile(join(dir, 'index.html'), template);
  const upstreamRequests = [];
  const pickup = { id: 1, name: 'Farm pickup', address: 'High Pass Road', dayOfWeek: 'Tue',
    openTime: '14:00', closeTime: '19:00', type: 'pickup', fulfillmentType: 'pickup',
    instructions: 'Host-only instructions', rawJson: 'Internal contact data', addressJson: 'Detailed address record' };
  const productionData = {
    '/api/catalog': { products: [{ name: 'Eggs' }], dropSites: [pickup] },
    '/api/drop-sites': { dropSites: [pickup] },
    '/api/newsletter/entries/blog': { entries: [{ title: 'Published story' }] },
    '/api/merchandise/catalog': { products: [{ name: 'Tote bag' }], checkoutEnabled: true },
    '/api/storefront/sale': { sale: { title: 'Turkey sale', open: true }, options: [] }
  };
  const app = await createFarmReadOnlyPreview({
    origins,
    frontend: pathToFileURL(dir + '/'),
    db: { async query(sql, args) {
      if (sql === 'SHOW GRANTS FOR CURRENT_USER') return [grants.map(grant => ({ grant }))];
      if (sql === 'SELECT id FROM farm_published_event_images LIMIT 0') return [[]];
      if (sql === 'SELECT bytes FROM farm_published_event_images WHERE id = ?') {
        return [args[0] === cover ? [{ bytes: Buffer.from('published image') }] : []];
      }
      assert.match(sql, /^SELECT slug, published FROM farm_events WHERE .*published IS NOT NULL$/);
      return [[{ slug: 'farm-tour', published: { title: 'Farm Tour', coverId: cover } }]];
    } },
    async fetchPublic(url, options) {
      upstreamRequests.push({ url: url.href, options });
      const data = productionData[url.pathname.replace(/\/$/, '')];
      assert.ok(data);
      return Response.json(data);
    }
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const call = (path, { method = 'GET', headers = {} } = {}) => new Promise((resolve, reject) => {
    const outgoing = request({ host: '127.0.0.1', port: server.address().port, path, method,
      headers: { Host: host, ...headers } }, async response => {
      const chunks = [];
      for await (const chunk of response) chunks.push(chunk);
      resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString() });
    });
    outgoing.on('error', reject);
    outgoing.end();
  });
  return { call, upstreamRequests };
}

test('the preview opens normally with no credentials and stays outside search indexes', async t => {
  const { call } = await fixture(t);
  for (const path of ['/', '/subscribe', '/delivery/eugene', '/events', '/newsletter', '/merchandise']) {
    const result = await call(path);
    assert.equal(result.status, 200, path);
    assert.match(result.headers['x-robots-tag'], /noindex/);
    assert.equal(result.headers['set-cookie'], undefined);
    assert.equal(result.headers['www-authenticate'], undefined);
    assert.equal(result.headers.location, undefined);
  }
  assert.match((await call('/')).body, /Feeding our community since 2004/);
  assert.equal((await call('/', { method: 'HEAD' })).status, 200);
  assert.equal((await call('/', { headers: { Host: 'unrecognized.invalid' } })).status, 404);
  assert.match((await call('/robots.txt')).body, /Disallow: \//);
  assert.equal((await call('/sitemap.xml')).status, 404);
  for (const oldPath of ['/_staff-preview?next=%2F', '/_staff-preview/share']) {
    const oldLink = await call(oldPath);
    assert.equal(oldLink.status, 302);
    assert.equal(oldLink.headers.location, '/#');
    assert.equal(oldLink.headers['set-cookie'], undefined);
  }
  assert.equal((await call('/admin')).headers.location, 'https://admin.deckfamilyfarm.com/');
});

test('anonymous visitors can read published content while write and private routes stay blocked', async t => {
  const { call, upstreamRequests } = await fixture(t);
  const events = JSON.parse((await call('/api/events')).body);
  assert.deepEqual(events.events, [{ title: 'Farm Tour', path: '/event-details/farm-tour', cover: '/api/events/images/' + cover }]);
  assert.match((await call(events.events[0].cover)).headers['content-type'], /^image\/webp/);
  assert.equal((await call('/api/events/images/' + 'b'.repeat(64))).status, 404);
  assert.equal((await call('/api/newsletter/entries/blog?topic=farm-news', {
    headers: { Cookie: 'preview=old', Authorization: 'Bearer ignored' }
  })).status, 200);
  assert.equal(upstreamRequests[0].url, 'https://newsletter.deckfamilyfarm.com/api/newsletter/entries/blog?topic=farm-news');
  assert.equal(upstreamRequests[0].options.headers, undefined);

  assert.equal(JSON.parse((await call('/api/storefront/sale')).body).sale.open, false);
  assert.equal(JSON.parse((await call('/api/merchandise/catalog')).body).checkoutEnabled, false);
  for (const path of ['/api/drop-sites', '/api/catalog/']) {
    const { dropSites } = JSON.parse((await call(path)).body);
    assert.equal(dropSites[0].name, 'Farm pickup');
    for (const field of ['instructions', 'rawJson', 'addressJson']) assert.ok(!(field in dropSites[0]));
  }
  const before = upstreamRequests.length;
  for (const path of ['/api/admin/events', '/api/auth/me', '/api/merchandise/orders/1', '/api/storefront/orders/1', '/api/newsletter/entries/draft']) {
    assert.equal((await call(path)).status, 404, path);
  }
  for (const path of ['/api/admin/login', '/api/farm/contact', '/api/subscribe', '/api/storefront/checkout', '/api/merchandise/checkout', '/_staff-preview/share']) {
    const response = await call(path, { method: 'POST', headers: { Origin: origins } });
    assert.equal(response.status, 405, path);
    assert.equal(response.headers.allow, 'GET, HEAD');
  }
  assert.equal(upstreamRequests.length, before);
});

test('the preview refuses broad database grants', async () => {
  const db = { query: async () => [[{ grant: 'GRANT ALL PRIVILEGES ON store.* TO preview' }]] };
  await assert.rejects(createFarmReadOnlyPreview({ db, origins }), /published event fields only/);
});
