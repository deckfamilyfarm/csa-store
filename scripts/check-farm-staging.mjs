import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const base = new URL(process.argv[2] || 'http://127.0.0.1:4196');
const publicReview = process.argv.includes('--public-review');
const password = process.env.FARM_STAGING_PREVIEW_PASSWORD;
if (!publicReview) assert.ok(password, 'Provide the staging preview password via the environment.');
assert.ok(base.protocol === 'https:' || base.hostname === '127.0.0.1' || base.hostname === 'localhost');
const headers = publicReview ? {} : { authorization: 'Basic ' + Buffer.from('preview:' + password).toString('base64') };
const request = (path, options = {}) => fetch(new URL(path, base), {
  ...options, headers: { ...headers, ...options.headers }, redirect: 'manual', signal: AbortSignal.timeout(10000)
});

const health = await request('/api/health', { headers: { authorization: '' } });
assert.deepEqual(await health.json(), { ok: true, mode: 'synthetic-staging' });
if (!publicReview) {
  for (const path of ['/', '/api/events', '/api/staging/orders']) {
    assert.equal((await request(path, { headers: { authorization: '' } })).status, 401, path);
  }
}
const home = await request('/');
assert.equal(home.status, 200);
assert.match(home.headers.get('x-robots-tag'), /\bnoindex\b/);
assert.match(home.headers.get('content-security-policy'), /connect-src 'self'; form-action 'none'; frame-src 'none'/);
assert.match(await home.text(), /name="farm-release" content="staging"/);

for (const [method, path] of [
  ['POST', '/api/farm/contact'], ['POST', '/api/subscribe'], ['POST', '/api/dropsites/host-interest'],
  ['POST', '/api/newsletter/subscribe'], ['POST', '/api/auth/forgot-password'],
  ['POST', '/api/storefront/checkout'], ['POST', '/api/merchandise/checkout'],
  ['POST', '/api/member/stripe/webhook'], ['POST', '/api/storefront/stripe/webhook'],
  ['POST', '/api/merchandise/printify/webhook'],
  ['PUT', '/api/admin/events/1'], ['DELETE', '/api/staging/orders'], ['PATCH', '/api/admin/products/1']
]) {
  assert.equal((await request(path, { method })).status, 405, method + ' ' + path);
}
for (const path of ['/api/admin/events', '/api/member', '/api/newsletter', '/api/catalog', '/liability/visitor', '/admin']) {
  assert.equal((await request(path)).status, 404, path);
}
const [catalog, orders, eventList] = await Promise.all(
  ['/api/staging/catalog','/api/staging/orders','/api/events'].map(async path => {
    const response = await request(path);
    assert.equal(response.status, 200, path);
    return response.json();
  })
);
assert.equal(catalog.length, 3);
assert.ok(catalog.every(item => /^DEMO-/.test(item.sku) && Number.isInteger(item.stock)));
assert.equal(orders.length, 2);
assert.ok(orders.every(order => /@example\.invalid$/.test(order.email)));
assert.equal(eventList.events.length, 8);
assert.ok(eventList.events.every(event => /^Synthetic farm event/.test(event.title)));

const map = JSON.parse(await readFile(new URL('../deploy/farm-site/url-map.json', import.meta.url)));
const campaign = 'utm_source=staging-check&ref=x%2Fy';
let checked = 0;
for (const [path, status, destination] of map) {
  if (status === null) continue;
  const response = await request(path + '?' + campaign);
  if (status !== 301) assert.equal(response.status, status, path);
  else if (new URL(destination).host === 'www.deckfamilyfarm.com') {
    assert.equal(response.status, 301, path);
    assert.equal(response.headers.get('location'), '/?' + campaign, path);
  } else {
    const expected = new URL(destination);
    expected.search += (expected.search ? '&' : '?') + campaign;
    assert.equal(response.status, 409, path);
    assert.equal(response.headers.get('x-staging-redirect'), expected.href, path);
    assert.equal(response.headers.has('location'), false, path);
  }
  await response.body?.cancel();
  checked++;
}
console.log(`Staging ${publicReview ? 'password-free review' : 'authentication'}, synthetic data, 19 blocked routes, and ${checked} reviewed URL responses passed.`);
