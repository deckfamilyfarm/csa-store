import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import sharp from 'sharp';
import { certificates, poultryCopy, poultryTitle } from '../design/template/vite-app/src/data/farmAboutContent.js';
import { isCurrentFarmFeedLabel, updateArchivedFullFarmCopy } from '../design/template/vite-app/src/farmBuying.js';

const fromApi = createRequire(new URL('../apps/api/package.json', import.meta.url));
const sanitizeHtml = fromApi('sanitize-html');
const archive = new URL('../tmp/wix-archive/', import.meta.url);
const releaseDir = new URL('../design/template/vite-app/src/generated/', import.meta.url);
const payloadDir = new URL('public-website-media/', archive);
const manifestFile = new URL('public-website-media-manifest.json', archive);
const pages = {
  '/the-farm': 'about', '/the-farmily': 'farmily', '/intern-program': 'education',
  '/dogs': 'dogs', '/land-search': 'land-search'
};
const homeNames = ['cattle-on-pasture', 'hero-eggs-tomatoes', 'hero-farm-tour', 'csa-produce', 'farm-table', 'market-garden', 'market-stand'];
const deliveryPhotos = {
  'delivery-order': '/delivery',
  'delivery-corvallis': '/delivery/corvallis',
  'delivery-junction-city': '/delivery/junction-city',
  'delivery-farm-entrance': '/delivery/junction-city',
  'delivery-salem': '/delivery/salem',
  'delivery-van': '/delivery/eugene'
};
const archivePhoto = /^\/__farm-copy\/images\/([a-f0-9]{24}\.webp)$/;
const objects = new Map();
const photoCache = new Map();
const readJson = async file => JSON.parse(await readFile(file, 'utf8'));

async function preparePhoto(relativePath) {
  const source = new URL(relativePath, archive);
  if (!(await lstat(source)).isFile()) throw new Error('Expected a regular public photo file.');
  const original = await readFile(source);
  const input = await sharp(original, { failOn: 'warning' }).metadata();
  if (input.format !== 'webp' || (input.pages || 1) !== 1) throw new Error('Expected a single WebP photo.');
  // Sharp strips EXIF, XMP and IPTC unless metadata preservation is requested.
  const bytes = await sharp(original).rotate().webp({ quality: 85 }).toBuffer();
  const clean = await sharp(bytes).metadata();
  if (clean.exif || clean.xmp || clean.iptc || clean.orientation) throw new Error('Photo metadata was retained.');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const key = 'farm-site/v1/' + sha256 + '.webp';
  if (!objects.has(key)) {
    const output = new URL(key, payloadDir);
    const entry = { key, sha256, contentType: 'image/webp', bytes: bytes.length,
      width: clean.width, height: clean.height, sources: [] };
    objects.set(key, entry);
    await mkdir(new URL('./', output), { recursive: true });
    await writeFile(output, bytes);
  }
  return objects.get(key);
}

async function media(relativePath, sourcePage) {
  if (!photoCache.has(relativePath)) photoCache.set(relativePath, preparePhoto(relativePath));
  const object = await photoCache.get(relativePath);
  if (!object.sources.some(source => source.file === relativePath && source.page === sourcePage)) {
    object.sources.push({ file: relativePath, page: sourcePage });
  }
  return object.key;
}

function safeCopy(html) {
  return sanitizeHtml(updateArchivedFullFarmCopy(html), {
    allowedTags: ['p','br','strong','b','em','i','u','a','ul','ol','li','h2','h3','h4','h5','h6','blockquote','div','section'],
    allowedAttributes: { a: ['href'] },
    allowedSchemes: ['mailto'],
    allowProtocolRelative: false,
    transformTags: {
      a: (_tag, attrs) => attrs.href === 'mailto:info@deckfamilyfarm.com'
        ? { tagName: 'a', attribs: { href: attrs.href } }
        : { tagName: 'span', attribs: {} }
    }
  });
}

async function publishedLayout(value, page) {
  if (Array.isArray(value)) return Promise.all(value.map(item => publishedLayout(item, page)));
  if (typeof value === 'string') return value.startsWith('<') ? safeCopy(value) : value;
  if (!value || typeof value !== 'object') return value;
  if (Object.hasOwn(value, 'src')) {
    const file = value.src.match(archivePhoto)?.[1];
    if (!file) throw new Error('Unapproved photo reference in ' + page);
    const { src, ...caption } = value;
    return { ...caption, mediaKey: await media('site-preview/images/' + file, page) };
  }
  return Object.fromEntries(await Promise.all(Object.entries(value).map(async ([key, item]) =>
    [key, await publishedLayout(item, page)]
  )));
}

const index = await readJson(new URL('site-preview/index.json', archive));
const content = {};
for (const [path, kind] of Object.entries(pages)) {
  const id = index.pages[path]?.id;
  if (!/^[a-f0-9]{24}$/.test(id || '')) throw new Error('Missing approved page: ' + path);
  const page = await readJson(new URL(join('site-preview/pages', id + '.json'), archive));
  if (page.layout?.kind !== kind) throw new Error('Unexpected layout for ' + path);
  if (kind === 'about') {
    page.layout.animalLabels = page.layout.animalLabels.filter(isCurrentFarmFeedLabel).map(({ alt }) => ({ alt }));
    const poultry = page.layout.animals.find(animal => animal.title === poultryTitle);
    if (!poultry) throw new Error('Missing poultry card on the About page.');
    poultry.blocks = poultryCopy;
    page.layout.certificates = certificates;
  }
  content[path] = { title: page.title, layout: await publishedLayout(page.layout, path) };
}
const home = {};
for (const name of homeNames) home[name] = await media('farm-home/' + name + '.webp', '/');
for (const [name, path] of Object.entries(deliveryPhotos)) home[name] = await media('farm-home/' + name + '.webp', path);

const report = [...objects.values()].sort((a, b) => a.key.localeCompare(b.key));
for (const item of report) item.sources.sort((a, b) => a.file.localeCompare(b.file) || a.page.localeCompare(b.page));
const serialized = JSON.stringify(content);
const emails = serialized.match(/[\w.%+-]+@[\w.-]+\.[a-z]{2,}/gi) || [];
if (emails.some(email => email.toLowerCase() !== 'info@deckfamilyfarm.com') ||
    /<\/?(?:script|iframe|form|input)\b|X-Amz-(?:Signature|Credential)|\.pdf\b|\/__farm-copy\//i.test(serialized)) {
  throw new Error('Generated pages contain a nonpublic reference.');
}
await mkdir(releaseDir, { recursive: true });
await writeFile(new URL('farmSitePages.json', releaseDir), JSON.stringify(content, null, 2) + '\n');
await writeFile(new URL('farmHomeMedia.json', releaseDir), JSON.stringify(home, null, 2) + '\n');
await writeFile(manifestFile, JSON.stringify({
  bucket: 'dff-website-media', region: 'sfo3', publicListing: false, intendedObjectAcl: 'public-read',
  sourcePaths: [...new Set(Object.keys(pages).concat('/', Object.values(deliveryPhotos)))], objects: report
}, null, 2) + '\n');
console.log(`Prepared ${Object.keys(content).length} public pages and ${report.length} unique photos; no network calls.`);
