import { readFileSync } from 'node:fs';

const retiredPaths = new Set(['/test', '/one-more-step', '/one-more-test']);
const canonicalHost = 'www.deckfamilyfarm.com';
const apexHost = 'deckfamilyfarm.com';
function routePath(path) {
  const escaped = new URL('https://' + canonicalHost + path).pathname;
  return escaped.replace(/%[a-f\d]{2}/gi, token => token.toUpperCase()).replace(/\/$/, '') || '/';
}

const redirects = new Map(JSON.parse(readFileSync(
  new URL('../../../deploy/farm-site/url-map.json', import.meta.url), 'utf8'
)).filter(([, status]) => status === 301).map(([path, , target]) => [routePath(path), new URL(target).href]));

export function isRetiredFarmPath(path) {
  return retiredPaths.has(path.replace(/\/$/, '').toLowerCase());
}

export function farmLegacyRoutes(req, res, next, { isolatedPreview = false } = {}) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const host = (req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(host) || host.endsWith('.localhost');
  const preview = isolatedPreview || Boolean(process.env.FARM_PREVIEW_HOST?.split(',').map(value => value.trim()).includes(host));
  if (!local && !preview && host !== canonicalHost && host !== apexHost) return next();
  if (preview) res.setHeader('X-Robots-Tag', 'noindex');

  const [rawPath] = req.url.split('?');
  if (!rawPath.startsWith('/')) return next();
  const path = routePath(rawPath);
  const query = req.url.slice(rawPath.length);
  const home = isolatedPreview ? '/' : local ? '/farm' : host === apexHost ? `https://${canonicalHost}/` : '/';
  if (isRetiredFarmPath(path)) {
    res.writeHead(410, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(req.method === 'HEAD' ? undefined : `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Page retired | Deck Family Farm</title></head><body>
<main><h1>This page has been retired</h1><p><a href="${home}">Back to Deck Family Farm</a></p></main>
</body></html>`);
  }

  let destination = /^\/product-page\/[^/]+$/i.test(path) ? home : redirects.get(path);
  if (!isolatedPreview && local && destination && destination.startsWith('https://')) {
    const target = new URL(destination);
    const localPrefixes = {
      'newsletter.deckfamilyfarm.com': '/newsletter',
      'turkeys.deckfamilyfarm.com': '/turkeys'
    };
    const prefix = localPrefixes[target.hostname];
    destination = prefix ? prefix + target.pathname + target.search : null;
  }
  if (!destination && !isolatedPreview && host === apexHost) destination = `https://${canonicalHost}${rawPath}`;
  if (!destination) return next();

  const [targetPath, fixedQuery] = destination.split('?');
  if (fixedQuery) {
    const fixedKeys = new Set(new URLSearchParams(fixedQuery).keys());
    const campaign = query.slice(1).split('&').filter(part => part && !fixedKeys.has(new URLSearchParams(part).keys().next().value));
    destination = targetPath + '?' + [fixedQuery, ...campaign].join('&');
  } else {
    destination += query;
  }
  // Review the real target without navigating from the isolated site into a live form or shop.
  if (isolatedPreview && destination.startsWith('https://')) {
    res.writeHead(409, { 'X-Staging-Redirect': destination, 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('This production redirect is disabled in staging.');
  }
  res.writeHead(301, { Location: destination });
  return res.end();
}
