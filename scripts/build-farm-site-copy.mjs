import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import sharp from 'sharp';
import { farmEditorialLayout } from './farm-site-editorial-layout.mjs';
import { isRetiredFarmPath } from '../apps/api/lib/farmLegacyRoutes.js';

const requireFromApi = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { load } = requireFromApi('cheerio');
const sanitizeHtml = requireFromApi('sanitize-html');

const archive = resolve(process.argv[2] || 'tmp/wix-archive');
const output = resolve('tmp/wix-archive/site-preview');
const farmHosts = new Set(['www.deckfamilyfarm.com', 'deckfamilyfarm.com']);
const topicSlugs = { 'policies-and-procedures': 'policies', recipies: 'recipes' };
const readArchiveJson = async name => JSON.parse(await readFile(resolve(archive, name), 'utf8'));
const [snapshots, imageManifest] = await Promise.all([
  readArchiveJson('public-pages.json'), readArchiveJson('published-images.json')
]);
const publicImages = new Map(imageManifest.filter(row => row.file).map(row => [row.filename, row.file]));
const knownPaths = new Set(snapshots.map(row => new URL(row.url).pathname));
const routes = { '/turkey': '/turkeys', '/blog': '/newsletter/' };
const pages = {};
const events = [];
const imageJobs = new Map();
const missingImages = new Set();

await mkdir(resolve(output, 'pages'), { recursive: true });
await mkdir(resolve(output, 'images'), { recursive: true });

function archivedImage(src) {
  if (!src) return '';
  let url;
  try { url = new URL(src); } catch { return ''; }
  const filename = url.hostname === 'static.wixstatic.com' ? url.pathname.split('/')[2] : '';
  if (!filename) return '';
  const source = publicImages.get(filename);
  if (!source || !/^published-images\/(farm-site|legacy-shop)\/[^/]+$/.test(source) || basename(source) !== filename) {
    missingImages.add(filename);
    return '';
  }
  const key = createHash('sha256').update(filename).digest('hex').slice(0, 24) + '.webp';
  imageJobs.set(key, source);
  return '/__farm-copy/images/' + key;
}

function localHref(href, sourceUrl) {
  if (!href || href.startsWith('#')) return href;
  let url;
  try { url = new URL(href, sourceUrl); } catch { return ''; }
  if (farmHosts.has(url.hostname) && knownPaths.has(url.pathname)) {
    return (url.pathname === '/' ? '/farm' : url.pathname) + url.search + url.hash;
  }
  const homes = {
    'subscribe.deckfamilyfarm.com': '/subscribe', 'dropsites.deckfamilyfarm.com': '/dropsites',
    'merchandise.deckfamilyfarm.com': '/merchandise', 'turkeys.deckfamilyfarm.com': '/turkeys'
  };
  if (homes[url.hostname] && url.pathname === '/') return homes[url.hostname] + url.search + url.hash;
  if (url.hostname === 'newsletter.deckfamilyfarm.com') return '/newsletter' + url.pathname + url.search + url.hash;
  if (url.hostname === 'store.deckfamilyfarm.com' && url.pathname.startsWith('/liability/')) return url.pathname;
  return url.href;
}

function cleanHtml($, selection, sourceUrl) {
  // Wix runtime widgets include forms, guest lists, comments, videos, and tracking scripts.
  selection.find('script, style, noscript, iframe, form, input, textarea, select, button, svg, video, audio, [hidden], [aria-hidden="true"], [data-hook*="comment"], [data-hook*="rsvp"]').remove();
  selection.find('img').each((_, node) => {
    const img = $(node);
    const src = archivedImage(img.attr('src') || img.attr('data-src'));
    if (src) img.replaceWith($('<img>').attr({ src, alt: img.attr('alt') || '', loading: 'lazy' }));
    else img.remove();
  });
  selection.find('a').each((_, node) => {
    const link = $(node);
    link.attr('href', localHref(link.attr('href'), sourceUrl) || '');
  });
  selection.find('div,section').each((_, node) => {
    if (!$(node).text().trim() && !$(node).find('img').length) $(node).remove();
  });
  return sanitizeHtml(selection.html() || '', {
    allowedTags: ['p', 'div', 'section', 'a', 'img', 'br', 'hr', 'strong', 'b', 'em', 'i', 'u', 'blockquote',
      'ul', 'ol', 'li', 'h2', 'h3', 'h4', 'h5', 'h6', 'figure', 'figcaption', 'table', 'thead', 'tbody', 'tr', 'td', 'th'],
    allowedAttributes: { '*': ['id'], a: ['href'], img: ['src', 'alt', 'loading'] },
    allowedSchemes: ['https', 'http', 'mailto', 'tel'],
    allowedSchemesByTag: { img: [] },
    allowProtocolRelative: false
  });
}

for (const snapshot of snapshots) {
  const path = new URL(snapshot.url).pathname;
  if (isRetiredFarmPath(path) || path.startsWith('/product-page/')) continue;
  if (path.startsWith('/post/')) {
    routes[path] = '/newsletter' + path;
    continue;
  }
  if (path === '/farm-blog-archive') {
    routes[path] = '/newsletter/blog';
    continue;
  }
  if (path.startsWith('/farm-blog-archive/categories/')) {
    const topic = path.split('/').at(-1);
    routes[path] = '/newsletter/blog?topic=' + encodeURIComponent(topicSlugs[topic] || topic);
    continue;
  }
  if (['/', '/events', '/merchandise', '/subscribe'].includes(path) || routes[path]) continue;
  if (!/^public-pages\/[a-f0-9]+\.html\.gz$/.test(snapshot.file || '')) {
    throw new Error('Missing public snapshot for ' + path);
  }
  const $ = load(gunzipSync(await readFile(resolve(archive, snapshot.file))));
  const main = $('main').first();
  if (!main.length) throw new Error('Missing main content for ' + path);
  const title = main.find('h1').first().text().replace(/\s+/g, ' ').trim() || $('title').text().split('|')[0].trim();
  const id = createHash('sha256').update(path).digest('hex').slice(0, 24);
  const record = { title };

  if (path.startsWith('/event-details/')) {
    const schema = $('script[type="application/ld+json"]').toArray().map(node => {
      try { return JSON.parse($(node).html()); } catch { return null; }
    }).find(value => value?.['@type'] === 'Event');
    if (!Number.isFinite(Date.parse(schema?.startDate))) throw new Error('Missing or invalid start date for ' + path);
    const cover = (Array.isArray(schema.image) ? schema.image : [schema.image])
      .map(image => archivedImage(typeof image === 'string' ? image : image?.url)).find(Boolean);
    const event = {
      path, title: schema.name || title, start: schema.startDate, end: schema.endDate,
      date: main.find('[data-hook="event-full-date"]').first().text().trim(),
      venue: main.find('[data-hook="event-full-location"]').first().text().trim(),
      summary: main.find('[data-hook="event-description"]').first().text().trim(),
      cover
    };
    events.push(event);
    const about = main.find('[data-hook="about-section"]').first();
    about.find('h2').first().remove();
    Object.assign(record, event, { bodyHtml: cleanHtml($, about, snapshot.url) });
  } else {
    main.find('h1').first().remove();
    record.bodyHtml = cleanHtml($, main, snapshot.url);
    const layout = farmEditorialLayout(load, path, record.bodyHtml);
    if (layout) record.layout = layout;
  }
  pages[path] = { id, title: record.title };
  await writeFile(resolve(output, 'pages', id + '.json'), JSON.stringify(record));
}

const images = [...imageJobs.entries()];
for (let offset = 0; offset < images.length; offset += 6) {
  await Promise.all(images.slice(offset, offset + 6).map(async ([name, source]) => {
    const input = resolve(archive, source);
    const destination = resolve(output, 'images', name);
    await sharp(input).rotate().resize({ width: 1440, height: 1440, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toFile(destination);
  }));
}
events.sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
await writeFile(resolve(output, 'index.json'), JSON.stringify({ pages, events, routes }));
console.log(`Local copy: ${Object.keys(pages).length} snapshot pages, ${events.length} events, ${Object.keys(routes).length} legacy paths, and ${images.length} local images.`);
if (missingImages.size) console.log(`${missingImages.size} Wix image references were absent from the public image archive.`);
