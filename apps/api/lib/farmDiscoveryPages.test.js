import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { farmDiscoveryPages } from './farmDiscoveryPages.js';
import { farmLegacyRoutes } from './farmLegacyRoutes.js';
import { usesFarmDelivery } from '../../../design/template/vite-app/src/storefrontRouting.js';

const farmHost = 'www.deckfamilyfarm.com';
const subscribeHost = 'subscribe.deckfamilyfarm.com';

async function fixture(t, options) {
  const dist = await mkdtemp(join(tmpdir(), 'farm-discovery-test-'));
  t.after(() => rm(dist, { recursive: true, force: true }));
  const template = await readFile(new URL('../../../design/template/vite-app/index.html', import.meta.url), 'utf8');
  await writeFile(join(dist, 'index.html'), template);
  const middleware = farmDiscoveryPages(pathToFileURL(dist + '/'), options);
  return async function fetchPage(url, hostname = farmHost) {
    const result = { status: 200, body: '', headers: {} };
    const res = {
      set(key, value) { result.headers[key] = value; return this; },
      type(value) { result.type = value; return this; },
      status(value) { result.status = value; return this; },
      send(body) { result.body = body; },
      sendStatus(value) { result.status = value; }
    };
    await middleware({ method: 'GET', hostname, path: new URL(url, 'https://' + hostname).pathname }, res, (error) => {
      if (error) throw error;
      result.unhandled = true;
    });
    return result;
  };
}

test('homepage and signup send membership and guest shopping facts before JavaScript', async t => {
  const fetchPage = await fixture(t);
  const home = await fetchPage('/?utm_source=test');
  assert.equal(home.status, 200);
  assert.match(home.body, /<h1>Feeding our community since 2004<\/h1>/);
  assert.match(home.body, /support our community\.<\/p><h2>Shop Full Farm<\/h2>/);
  assert.match(home.body, />Full Farm Shopping<\/a>/);
  assert.match(home.body, />Merchandise<\/a>/);
  assert.match(home.body, /year-round, direct-purchase membership/);
  assert.doesNotMatch(home.body, /Full Farm CSA/);
  assert.match(home.body, /grocery credit each month.*carry unused credit forward/);
  assert.match(home.body, /href="https:\/\/fullfarmcsa\.deckfamilyfarm\.com\/guest">Shop as a Guest/);
  assert.match(home.body, /href="https:\/\/subscribe\.deckfamilyfarm\.com\/">Join Full Farm/);
  assert.match(home.body, /rel="canonical" href="https:\/\/www\.deckfamilyfarm\.com\/">/);
  assert.equal([...home.body.matchAll(/<title>/g)].length, 1);
  const schema = JSON.parse(home.body.match(/type="application\/ld\+json">([^<]+)/)[1]);
  assert.equal(schema['@graph'][0].address.addressLocality, 'Junction City');
  assert.equal(home.headers['X-Robots-Tag'], undefined);

  const signup = await fetchPage('/', subscribeHost);
  assert.match(signup.body, /<h1>Join Full Farm<\/h1>/);
  assert.match(signup.body, /community-supported agriculture \(CSA\) program/);
  assert.doesNotMatch(signup.body, /Full Farm CSA/);
  assert.match(signup.body, /rel="canonical" href="https:\/\/subscribe\.deckfamilyfarm\.com\/">/);
  assert.match(signup.body, /href="https:\/\/www\.deckfamilyfarm\.com\/delivery"/);
  assert.equal((await fetchPage('/subscribe')).unhandled, true);
  assert.equal((await fetchPage('/', 'store.deckfamilyfarm.com')).unhandled, true);
});

test('delivery city pages have canonical paths, specific service facts and consistent links', async t => {
  const fetchPage = await fixture(t);
  const index = await fetchPage('/delivery');
  const cases = [
    ['portland', /PSU Farmers Market/, /Wednesday at 11:59 p\.m\./, false],
    ['corvallis', /SW Hawkeye Ave\./, /Wednesday at 11:59 p\.m\./, true],
    ['junction-city', /25362 High Pass Rd\./, /Sunday at 11:59 p\.m\./, true],
    ['salem', /D St\. NE/, /Wednesday at 11:59 p\.m\./, false],
    ['eugene', /Quaker Street/, /Sunday at 11:59 p\.m\./, true]
  ];
  for (const [slug, pickup, cutoff, hasHomeDelivery] of cases) {
    const url = `https://${farmHost}/delivery/${slug}`;
    assert.equal(usesFarmDelivery(url), true);
    assert.ok(index.body.includes(url));
    const { body, status } = await fetchPage(`/delivery/${slug}/?utm_medium=referral`);
    assert.equal(status, 200);
    assert.ok(body.includes(`rel="canonical" href="${url}"`));
    assert.match(body, pickup);
    assert.match(body, cutoff);
    assert.match(body, /Check your address/);
    assert.match(body, /Pickup is free/);
    assert.equal(body.includes('Standard home delivery is $20'), hasHomeDelivery);
  }
  assert.equal((await fetchPage('/delivery/bend')).status, 404);
  assert.equal(usesFarmDelivery('https://store.deckfamilyfarm.com/delivery/eugene'), false);
});

test('public robots and sitemap are crawlable while preview pages stay excluded', async t => {
  const fetchPage = await fixture(t);
  const robots = await fetchPage('/robots.txt');
  assert.equal(robots.type, 'text/plain');
  assert.match(robots.body, /^User-agent: \*\nAllow: \/\n/);
  const sitemap = await fetchPage('/sitemap.xml');
  assert.equal(sitemap.type, 'application/xml');
  assert.match(sitemap.body, /\/delivery\/eugene<\/loc>/);
  assert.match(sitemap.body, /\/events<\/loc>/);
  assert.doesNotMatch(sitemap.body, /\/post\/|\/one-more-step|preview\.willamette/);
  assert.match((await fetchPage('/sitemap.xml', subscribeHost)).body, /<loc>https:\/\/subscribe\.deckfamilyfarm\.com\/<\/loc>/);

  const preview = await fixture(t, { isolatedPreview: true });
  const host = 'preview.willamettevalleypastures.com';
  assert.match((await preview('/robots.txt', host)).body, /Disallow: \/\n/);
  assert.equal((await preview('/sitemap.xml', host)).status, 404);
  const page = await preview('/subscribe', host);
  assert.equal(page.headers['X-Robots-Tag'], 'noindex, nofollow');
  assert.match(page.body, /name="robots" content="noindex, nofollow"/);
  assert.match(page.body, /href="\/delivery"/);
});

test('reviewed Wix redirects preserve campaign parameters and retired URLs return 410', async () => {
  const map = JSON.parse(await readFile(new URL('../../../deploy/farm-site/url-map.json', import.meta.url), 'utf8'));
  const campaign = 'utm_source=legacy_qr&utm_campaign=Farm%20tour';
  for (const [oldPath, expected, target] of map) {
    let response;
    farmLegacyRoutes(
      { method: 'GET', headers: { host: farmHost }, url: `${oldPath}?${campaign}` },
      { writeHead: (status, headers) => { response = { status, headers }; }, end() {} },
      () => { response = { status: 'fallthrough' }; }
    );
    assert.equal(response.status, [301, 410].includes(expected) ? expected : 'fallthrough', oldPath);
    if (expected === 301) {
      const actual = new URL(response.headers.Location, 'https://' + farmHost);
      const destination = new URL(target);
      assert.equal(actual.origin + actual.pathname, destination.origin + destination.pathname, oldPath);
      assert.equal(actual.searchParams.get('utm_source'), 'legacy_qr', oldPath);
      assert.equal(actual.searchParams.get('utm_campaign'), 'Farm tour', oldPath);
      for (const [key, value] of destination.searchParams) {
        assert.equal(actual.searchParams.get(key), value, oldPath);
      }
    }
  }
});
