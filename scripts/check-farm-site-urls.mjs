import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { get as getHttp } from 'node:http';
import { get as getHttps } from 'node:https';

const [base, overrideHost] = process.argv.slice(2);
if (!base) throw new Error('Pass the release base URL and, optionally, a test Host header.');
const host = overrideHost || new URL(base).host;
const map = JSON.parse(await readFile(new URL('../deploy/farm-site/url-map.json', import.meta.url)));
const expectedHost = new URL(base).hostname;
const preview = host !== 'www.deckfamilyfarm.com';
const campaign = 'utm_source=release-check&utm_content=old%2Flink&tag=a&tag=b';
assert.equal(new Set(map.map(([path]) => path)).size, map.length);

function get(path) {
  const url = new URL(path, base);
  const request = url.protocol === 'https:' ? getHttps : getHttp;
  return new Promise((resolve, reject) => {
    request(url, { headers: { Host: host }, signal: AbortSignal.timeout(10_000) }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('error', reject);
      response.on('end', () => resolve({ status: response.statusCode, location: response.headers.location,
        body: Buffer.concat(chunks).toString('utf8') }));
    }).on('error', reject);
  });
}

let checked = 0;
let pending = 0;
for (const [path, status, target] of map) {
  if (status === null) {
    pending += 1;
    continue;
  }
  const response = await get(path + '?' + campaign);
  assert.equal(response.status, status, path);
  if (status === 301) {
    assert.ok(response.location, path);
    const redirect = new URL(response.location, 'https://' + host);
    const expected = new URL(target);
    if (preview && expected.hostname === 'www.deckfamilyfarm.com') expected.host = host;
    expected.search += (expected.search ? '&' : '?') + campaign;
    assert.equal(redirect.href, expected.href, path);
  } else if (status === 200) {
    assert.match(response.body, /<div id="root"/, path);
    if (path.startsWith('/event-details/')) {
      const detail = await get('/api/events/' + path.split('/').at(-1));
      assert.equal(detail.status, 200, path);
      assert.equal(JSON.parse(detail.body).event.path, path);
    }
  }
  checked += 1;
}
console.log(`${checked} URL responses passed at ${expectedHost} for ${host}; ${pending} author profiles pending.`);
