import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import mysql from 'mysql2/promise';
import sharp from 'sharp';
import { checkNewsletterSchema, migrateNewsletter } from './newsletterSchema.js';
import { importPublishedNewsletter, listPublishedNewsletter } from './newsletterStore.js';
import { syncBrevoNewsletter, wixPostPath } from './newsletterImports.js';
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

  const app = express();
  app.use(express.json());
  const routes = createNewsletterRouters();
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
  const image = await sharp({ create: { width: 12, height: 14, channels: 3, background: '#177344' } }).png().toBuffer();
  const form = new FormData();
  form.set('file', new Blob([image], { type: 'image/png' }), 'photo.png');
  const response = await req('/editor/images', { method: 'POST', token: editor, body: form });
  assert.equal(response.status, 201);
  const { url } = await response.json();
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
  const orders = await Promise.all([1, 2, 3].map(n => importPublishedNewsletter(pool, {
    kind: 'blog', sourceKey: `wix:${n}`, slug: `import-${n}`,
    content: { title: `Imported ${n}`, sourceDate: '2025-01-02T16:00:00Z', html: `<p>Post</p><img src="${url}">` }
  })));
  assert.deepEqual(orders, [true, true, true]);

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
    { ...send, id: 5, recipients: { lists: [66] } }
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
  assert.deepEqual(sync.map(item => item.status), ['imported', 'unverified', 'unverified', 'unverified']);
  assert.equal((await listPublishedNewsletter(pool, { kind: 'issue' })).total, 1);
  const issue = await (await req('/public/entries/issue/farm-news-1')).json();
  assert.match(issue.entry.html, /<p>Our farm update\.<\/p>/);
  assert.match(issue.entry.html, /href="https:\/\/www\.deckfamilyfarm\.com\/"/);
  assert.match(issue.entry.html, /<img src="\/api\/newsletter\/images\/[a-f0-9]{64}" alt="Farm logo"/);
  assert.doesNotMatch(issue.entry.html, /Unsubscribe|track\/pixel/);
  const ids = await (await req('/editor/entries?kind=issue', { token: editor })).json();
  const brevo = ids.entries[0];
  assert.equal((await req(`/editor/entries/${brevo.id}/publication`, {
    method: 'POST', token: editor, data: { revision: brevo.revision, publish: false }
  })).status, 200);
  await syncBrevoNewsletter(pool, options);
  assert.equal((await listPublishedNewsletter(pool, { kind: 'issue' })).total, 0);
  outage = true;
  await assert.rejects(syncBrevoNewsletter(pool, options), /503/);
  assert.equal((await listPublishedNewsletter(pool, { kind: 'blog' })).total, 3);
});
