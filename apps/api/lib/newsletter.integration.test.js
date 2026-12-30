import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import jwt from 'jsonwebtoken';
import mysql from 'mysql2/promise';
import sharp from 'sharp';
import { load } from 'cheerio';
import { sanitizeNewsletterBody } from './newsletterContent.js';
import { checkNewsletterSchema, migrateNewsletter } from './newsletterSchema.js';
import { importPublishedNewsletter, listPublishedNewsletter } from './newsletterStore.js';
import { parseWixPost, repairWixBodyPhotos, repairWixGalleries, syncBrevoNewsletter, wixPhotoSources, wixPostPath } from './newsletterImports.js';
import { createNewsletterRouters } from '../routes/newsletter.js';
import { requireAdmin } from '../middleware/auth.js';

const socket = process.env.PRODUCT_SYNC_TEST_SOCKET;

test('newsletter separates private editing, local publication and verified Brevo imports', { skip: !socket }, async t => {
  assert.match(socket, /^\/(?:private\/)?tmp\/csa-product-sync-/);
  const database = `csa_newsletter_test_${process.pid}`;
  const root = await mysql.createConnection({ socketPath: socket, user: 'root' });
  await root.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4`);
  Object.assign(process.env, {
    STORE_DB_HOST: '127.0.0.1', STORE_DB_PORT: '1', STORE_DB_DATABASE: database,
    STORE_DB_USER: 'root', STORE_DB_PASSWORD: '', JWT_SECRET: 'disposable-newsletter-test'
  });
  const { getPool, ensureAdminAccessSchema } = await import('../db.js');
  const pool = getPool();
  pool.pool.config.connectionConfig.socketPath = socket;
  t.after(async () => {
    await pool.end();
    await root.query(`DROP DATABASE \`${database}\``);
    await root.end();
  });
  assert.equal((await checkNewsletterSchema(pool)).ready, false);
  assert.equal((await migrateNewsletter(pool)).ready, true);
  assert.equal((await migrateNewsletter(pool)).ready, true);
  await pool.query(`CREATE TABLE users(
    id INT AUTO_INCREMENT PRIMARY KEY, username VARCHAR(100) NOT NULL,
    email VARCHAR(200), name VARCHAR(100), phone VARCHAR(40), password_hash VARCHAR(255),
    role VARCHAR(32), created_at DATETIME, updated_at DATETIME
  )`);
  await pool.query("INSERT INTO users (id, username, role) VALUES (1, 'blog', 'member'), (2, 'other', 'member')");
  await ensureAdminAccessSchema();
  await pool.query(`INSERT INTO admin_user_roles (user_id, role_id)
    SELECT 1, id FROM admin_roles WHERE role_key = 'blog_newsletter_editor'`);
  await pool.query(`INSERT INTO admin_user_roles (user_id, role_id)
    SELECT 2, id FROM admin_roles WHERE role_key = 'marketing_admin'`);

  const farmMediaDirectory = await mkdtemp(join(tmpdir(), 'csa-newsletter-media-'));
  t.after(() => rm(farmMediaDirectory, { recursive: true, force: true }));
  const image = await sharp({ create: { width: 12, height: 14, channels: 3, background: '#177344' } }).png().toBuffer();
  await writeFile(join(farmMediaDirectory, 'Field photo.png'), image);
  await writeFile(join(farmMediaDirectory, 'Old contacts.csv'), 'private');
  await symlink('Field photo.png', join(farmMediaDirectory, 'linked.png'));

  const app = express();
  app.use(express.json());
  const routes = createNewsletterRouters(getPool, { farmMediaDirectory });
  app.use('/public', routes.publicRouter);
  app.use('/editor', routes.adminRouter);
  app.get('/operational', requireAdmin, (_req, res) => res.status(204).end());
  const server = await new Promise(resolve => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const tokens = [1, 2].map(userId => jwt.sign({ userId }, process.env.JWT_SECRET));
  const req = (path, options = {}) => {
    const { token, data, body, method = 'GET' } = options;
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    if (data) headers['Content-Type'] = 'application/json';
    return fetch(origin + path, { method, headers, body: data ? JSON.stringify(data) : body });
  };
  const [editor, unrelated] = tokens;
  assert.equal((await req('/editor/entries?kind=blog')).status, 401);
  assert.equal((await req('/editor/entries?kind=blog', { token: unrelated })).status, 403);
  assert.equal((await req('/operational', { token: editor })).status, 403);
  assert.equal((await req('/operational', { token: unrelated })).status, 204);
  const farmMedia = '/editor/farm-media';
  assert.equal((await req(farmMedia)).status, 401);
  assert.equal((await req(farmMedia, { token: unrelated })).status, 403);
  assert.deepEqual(await (await req(farmMedia + '?search=FIELD', { token: editor })).json(), {
    configured: true, images: ['Field photo.png'], total: 1
  });
  assert.deepEqual((await (await req(farmMedia, { token: editor })).json()).images, ['Field photo.png']);
  const farmPreview = farmMedia + '/preview?name=Field%20photo.png';
  assert.equal((await req(farmPreview)).status, 401);
  const previewResponse = await req(farmPreview, { token: editor });
  assert.equal(previewResponse.status, 200);
  assert.equal(previewResponse.headers.get('content-type'), 'image/webp');
  const useFarmImage = name => req(farmMedia, { method: 'POST', token: editor, data: { name } });
  assert.equal((await useFarmImage('../Field photo.png')).status, 404);
  assert.equal((await useFarmImage('linked.png')).status, 404);
  assert.equal((await useFarmImage('Old contacts.csv')).status, 404);
  const imported = await useFarmImage('Field photo.png');
  assert.equal(imported.status, 201);
  const farmImageUrl = (await imported.json()).url;
  const form = new FormData();
  form.set('file', new Blob([image], { type: 'image/png' }), 'photo.png');
  const response = await req('/editor/images', { method: 'POST', token: editor, body: form });
  assert.equal(response.status, 201);
  const { url } = await response.json();
  assert.equal(url, farmImageUrl);
  const imageId = url.split('/').pop();
  assert.equal((await req(`/public/images/${imageId}`)).status, 404);
  assert.equal((await req(`/editor/images/${imageId}`, { token: editor })).status, 200);
  const created = await req('/editor/entries', { method: 'POST', token: editor, data: { content: {
    title: 'A farm note', summary: 'Summary', topics: ['Farm News'], coverImage: url,
    html: `<p>Ready <strong>for spring</strong></p><img src="${url}" onerror="alert(1)"><img src="https://example.com/pixel"><script>privateScript()</script>`
  } } });
  assert.equal(created.status, 201);
  let { entry } = await created.json();
  assert.match(entry.draft.html, /<strong>for spring<\/strong>/);
  assert.doesNotMatch(entry.draft.html, /onerror|privateScript|example\.com/);
  assert.equal((await req('/public/entries/blog/a-farm-note')).status, 404);
  const path = `/editor/entries/${entry.id}`;
  const publication = publish => req(`${path}/publication`, {
    method: 'POST', token: editor, data: { revision: entry.revision, publish }
  });
  ({ entry } = await (await publication(true)).json());
  assert.equal((await req(`/public/images/${imageId}`)).status, 200);
  assert.equal((await (await req('/public/entries/blog?topic=farm-news')).json()).total, 1);
  const previousRevision = entry.revision;
  ({ entry } = await (await req(path, { method: 'PUT', token: editor, data: {
    revision: previousRevision, content: { ...entry.draft, title: 'Next edition' }
  } })).json());
  assert.equal((await req(path, { method: 'PUT', token: editor, data: {
    revision: previousRevision, content: { ...entry.draft, title: 'Stale draft' }
  } })).status, 409);
  assert.equal((await (await req('/public/entries/blog/a-farm-note')).json()).entry.title, 'A farm note');
  ({ entry } = await (await publication(false)).json());
  assert.equal((await req('/public/entries/blog/a-farm-note')).status, 404);
  assert.equal((await req(`/public/images/${imageId}`)).status, 404);

  assert.equal(wixPostPath('https://www.deckfamilyfarm.com/post/easy-bùn'), '/post/easy-b%C3%B9n');
  const wixPhoto = 'https://static.wixstatic.com/media/farm-photo.jpg';
  assert.deepEqual(wixPhotoSources(`${wixPhoto}/v1/fill/w_49,h_32,blur_2/file.jpg`), [
    `${wixPhoto}/v1/fit/w_1600,h_1600/file.webp`, wixPhoto
  ]);
  assert.deepEqual(wixPhotoSources('https://example.com/media/farm-photo.jpg'), []);
  const orders = await Promise.all([1, 2, 3].map(n => importPublishedNewsletter(pool, {
    kind: 'blog', sourceKey: `wix:${n}`, slug: `import-${n}`,
    content: { title: `Imported ${n}`, sourceDate: '2025-01-02T16:00:00Z', html: `<p>Post</p><img src="${url}">` }
  })));
  assert.deepEqual(orders, [true, true, true]);
  const latestIssue = () => req('/public/latest-issue');
  assert.deepEqual(await (await latestIssue()).json(), { entry: null });

  const send = {
    type: 'classic', sentDate: '2025-01-02T16:00:00Z', status: 'sent', testSent: true,
    recipients: { lists: [65] }, statistics: { campaignStats: [{ listId: 65, sent: 74 }] },
    subject: 'Farm news',
    htmlContent: '<p>Our farm update.</p><a href="https://www.deckfamilyfarm.com/">Farm website</a><a href="{{ unsubscribe }}">Unsubscribe</a><img src="https://creative-assets.mailinblue.com/farm.png" alt="Farm logo"><img src="https://img.mailinblue.com/track/pixel" width="1">'
  };
  const reports = [
    { ...send, id: 1 },
    { ...send, id: 2, status: 'draft' },
    { ...send, id: 3, status: 'queued' },
    { ...send, id: 4, statistics: { campaignStats: [{ listId: 65, sent: 0 }] } },
    { ...send, id: 5, recipients: { lists: [66] } },
    { ...send, id: 6, subject: 'Earlier farm news', sentDate: '2024-12-20T16:00:00Z' }
  ];
  let outage = false;
  const fetchImpl = async input => {
    const target = new URL(input);
    if (target.href === 'https://creative-assets.mailinblue.com/farm.png') return new Response(image);
    assert.equal(target.origin, 'https://api.brevo.com');
    if (outage) return new Response(null, { status: 503 });
    if (target.pathname.endsWith('/contacts/lists/65')) {
      return Response.json({ id: 65, name: 'Full Farm Confirmed Subscribers' });
    }
    if (target.pathname.endsWith('/emailCampaigns')) {
      assert.equal(target.searchParams.get('status'), 'sent');
      return Response.json({ campaigns: reports });
    }
    return Response.json(reports.find(item => item.id === Number(target.pathname.split('/').pop())));
  };
  const options = { fetchImpl, apiKey: 'fixture', listId: 65, apply: true };
  const sync = await syncBrevoNewsletter(pool, options);
  assert.deepEqual(sync.map(item => item.status), ['imported', 'unverified', 'unverified', 'unverified', 'imported']);
  assert.equal((await listPublishedNewsletter(pool, { kind: 'issue' })).total, 2);
  const issue = await (await req('/public/entries/issue/farm-news-1')).json();
  const latest = await latestIssue();
  assert.equal(latest.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await latest.json(), issue);
  assert.match(issue.entry.html, /<p>Our farm update\.<\/p>/);
  assert.match(issue.entry.html, /href="https:\/\/www\.deckfamilyfarm\.com\/"/);
  assert.match(issue.entry.html, /<img src="\/api\/newsletter\/images\/[a-f0-9]{64}" alt="Farm logo"/);
  assert.doesNotMatch(issue.entry.html, /Unsubscribe|track\/pixel/);
  const ids = await (await req('/editor/entries?kind=issue', { token: editor })).json();
  const brevo = ids.entries[0];
  assert.equal((await req(`/editor/entries/${brevo.id}/publication`, {
    method: 'POST', token: editor, data: { revision: brevo.revision, publish: false }
  })).status, 200);
  assert.equal((await (await latestIssue()).json()).entry.slug, 'earlier-farm-news-6');
  await syncBrevoNewsletter(pool, options);
  assert.equal((await listPublishedNewsletter(pool, { kind: 'issue' })).total, 1);
  assert.equal((await (await latestIssue()).json()).entry.slug, 'earlier-farm-news-6');
  outage = true;
  await assert.rejects(syncBrevoNewsletter(pool, options), /503/);
  assert.equal((await listPublishedNewsletter(pool, { kind: 'blog' })).total, 3);

  const sourceUrl = 'https://www.deckfamilyfarm.com/post/wix-recipe';
  const sourcePhoto = 'https://static.wixstatic.com/media/recipe.png';
  const sentDate = '2025-02-03T16:00:00Z';
  assert.equal(await importPublishedNewsletter(pool, {
    kind: 'blog', slug: 'wix-recipe', sourceKey: `wix:${sourceUrl}`,
    content: {
      title: 'Wix recipe', sourceDate: sentDate, coverImage: url,
      html: `<p>Keep this recipe.</p><img src="${url}" alt="Recipe card">`
    }
  }), true);
  const before = (await (await req('/public/entries/blog/wix-recipe')).json()).entry;
  const fullPhoto = await sharp({ create: { width: 640, height: 480, channels: 3, background: '#57724d' } }).png().toBuffer();
  let sameArticle = false;
  async function wixFetch(input) {
    if (String(input) === sourceUrl) return new Response(`
      <script type="application/ld+json">${JSON.stringify({
        '@type': 'BlogPosting', url: sourceUrl, headline: 'Wix recipe', datePublished: sentDate
      })}</script>
      <article data-hook="post"><div data-hook="post-description">
        <p>${sameArticle ? 'Keep this recipe.' : 'Changed Wix article.'}</p><img src="${sourcePhoto}/v1/fill/w_49,h_38,blur_2/file.png" alt="Recipe card">
      </div></article>`);
    assert.equal(String(input), `${sourcePhoto}/v1/fit/w_1600,h_1600/file.webp`);
    return new Response(fullPhoto);
  }
  const plan = await repairWixBodyPhotos(pool, { apply: false, fetchImpl: wixFetch });
  assert.equal(plan.results.find(result => result.slug === 'wix-recipe').status, 'held');
  sameArticle = true;
  const dryRun = await repairWixBodyPhotos(pool, { apply: false, fetchImpl: wixFetch });
  assert.equal(dryRun.results.find(result => result.slug === 'wix-recipe').status, 'ready');
  assert.deepEqual((await (await req('/public/entries/blog/wix-recipe')).json()).entry, before);
  const repaired = await repairWixBodyPhotos(pool, { apply: true, fetchImpl: wixFetch });
  assert.equal(repaired.results.find(result => result.slug === 'wix-recipe').photos, 1);
  const after = (await (await req('/public/entries/blog/wix-recipe')).json()).entry;
  assert.equal(after.date, before.date);
  assert.equal(after.coverImage, before.coverImage);
  assert.match(after.html, /<p>Keep this recipe\.<\/p>/);
  assert.ok(!after.html.includes(url));
  assert.equal((await repairWixBodyPhotos(pool, { apply: true, fetchImpl: wixFetch })).results
    .find(result => result.slug === 'wix-recipe').status, 'unchanged');

  const galleryPath = '/post/wix-gallery';
  const galleryUrl = 'https://www.deckfamilyfarm.com' + galleryPath;
  const orderedList = '<ol start="3"><li><p>Keep this step.</p><ul><li>&nbsp;<br></li><li>Keep this note.</li></ul></li></ol>';
  const legacyGallery = `<h3>First gallery</h3><ul><li><figure></figure></li></ul><ul><li></li></ul>${orderedList}`;
  const gallerySource = `
    <script type="application/ld+json">${JSON.stringify({
      '@type': 'BlogPosting', url: galleryUrl, headline: 'Wix gallery', datePublished: sentDate
    })}</script>
    <article data-hook="post"><div data-hook="post-description"><h3>First gallery</h3>
      <ul data-hook="gallery-horizontal-items"><li><figure>
        <button><img src="${sourcePhoto}" alt="Recipe card"></button><figcaption>A farm recipe</figcaption>
      </figure></li></ul>
      <nav data-hook="gallery-thumbnail-navigation"><ul><li><button><img src="${sourcePhoto}"></button></li></ul></nav>
      ${orderedList}
    </div></article>`;
  const parsedGallery = load(parseWixPost(gallerySource, galleryPath).html, {}, false);
  assert.equal(parsedGallery('.newsletter-gallery img').attr('src'), sourcePhoto);
  assert.equal(parsedGallery('img').length, 1);
  assert.equal(parsedGallery('.newsletter-gallery figcaption').text(), 'A farm recipe');
  const cleanedList = load(sanitizeNewsletterBody(orderedList), {}, false);
  assert.equal(cleanedList('ol').attr('start'), '3');
  assert.deepEqual(cleanedList('ul li').map((_index, item) => cleanedList(item).text()).get(), ['Keep this note.']);

  const legacyContent = JSON.stringify({
    title: 'Wix gallery', summary: '', author: '', topics: ['Recipes'], sourceDate: sentDate,
    coverImage: null, coverAlt: '', html: legacyGallery
  });
  await pool.query(`INSERT INTO newsletter_entries (kind, slug, source_key, public_date, draft, published)
    VALUES ('blog', 'wix-gallery', ?, '2025-02-03 16:00:00', ?, ?)`,
  [`wix:${galleryUrl}`, legacyContent, legacyContent]);
  const fetchGallery = async input => {
    if (String(input) === galleryUrl) return new Response(gallerySource);
    assert.equal(String(input), `${sourcePhoto}/v1/fit/w_1600,h_1600/file.webp`);
    return new Response(fullPhoto);
  };
  const publicGallery = async () => (await (await req('/public/entries/blog/wix-gallery')).json()).entry;
  const galleryBefore = await publicGallery();
  const plannedGallery = await repairWixGalleries(pool, { apply: false, fetchImpl: fetchGallery });
  assert.deepEqual(plannedGallery.results.find(result => result.slug === 'wix-gallery'),
    { slug: 'wix-gallery', status: 'ready', photos: 1 });
  assert.deepEqual(await publicGallery(), galleryBefore);
  const appliedGallery = await repairWixGalleries(pool, { apply: true, fetchImpl: fetchGallery });
  assert.equal(appliedGallery.results.find(result => result.slug === 'wix-gallery').status, 'repaired');
  const { html: repairedGallery, ...remainingGallery } = await publicGallery();
  const { html: _legacy, ...originalGallery } = galleryBefore;
  assert.deepEqual(remainingGallery, originalGallery);
  const restoredGallery = load(repairedGallery, {}, false);
  assert.equal(restoredGallery('.newsletter-gallery img').length, 1);
  assert.equal(restoredGallery('li').length, 2);
  assert.equal(restoredGallery('.newsletter-gallery figcaption').text(), 'A farm recipe');
  const galleryImage = restoredGallery('.newsletter-gallery img').attr('src').split('/').pop();
  assert.equal((await req(`/public/images/${galleryImage}`)).status, 200);
  assert.equal((await repairWixGalleries(pool, { apply: true, fetchImpl: fetchGallery })).results
    .find(result => result.slug === 'wix-gallery').status, 'unchanged');
});
