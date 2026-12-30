import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import test from 'node:test';
import express from 'express';
import { createStaffPreview } from './staffPreview.js';

const origin = 'https://test.deckfamilyfarm.com';
const secondOrigin = 'https://test.subscriptions.deckfamilyfarm.com';
const env = {
  FARM_STAFF_PREVIEW_ORIGIN: `${origin},${secondOrigin}`,
  FARM_STAFF_PREVIEW_UNTIL: new Date(Date.now() + 60_000).toISOString(),
  FARM_STAFF_PREVIEW_SECRET: 'test signing key for staff sessions only',
  JWT_SECRET: 'test key for the store', STORE_DB_DATABASE: 'store', STORE_DB_TLS_CA: 'test CA',
  STORE_DB_HOST: 'localhost', STORE_DB_USER: 'test', STORE_DB_PASSWORD: 'test'
};

test('staff preview guards live routes and preserves their existing handlers', async t => {
  let active = true;
  const app = express();
  app.use(createStaffPreview(env, { authorize: async userId => active && userId === '42' }).router);
  app.post('/api/admin/login', (req, res) => {
    if (req.get('x-test-staff') !== 'yes') return res.sendStatus(403);
    req.staffPreviewSignIn(42, res);
    res.sendStatus(200);
  });
  app.get('/api/health', (_req, res) => res.sendStatus(200));
  app.get('/events', (_req, res) => res.sendStatus(200));
  app.get('/api/admin/events', (_req, res) => res.sendStatus(200));
  app.post('/api/admin/events', (_req, res) => res.sendStatus(201));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');

  async function call(path, headers = {}, method = 'GET') {
    return new Promise((resolve, reject) => {
      const outgoing = request({ host: '127.0.0.1', port: server.address().port, path, method,
        headers: { Host: new URL(origin).host, ...headers } }, response => {
        response.resume();
        resolve(response);
      });
      outgoing.on('error', reject);
      outgoing.end();
    });
  }

  assert.equal((await call('/api/health')).statusCode, 200);
  assert.equal((await call('/events')).headers.location, '/_staff-preview?next=%2Fevents');
  assert.equal((await call('/api/admin/events')).statusCode, 401);
  assert.match((await call('/_staff-preview')).headers['x-robots-tag'], /noindex/);
  assert.equal((await call('/_staff-preview', { Host: new URL(secondOrigin).host })).statusCode, 200);
  assert.equal((await call('/_staff-preview', { Host: 'example.invalid' })).statusCode, 404);
  assert.equal((await call('/api/admin/login', { 'x-test-staff': 'yes' }, 'POST')).statusCode, 403);
  assert.equal((await call('/api/admin/login', { Origin: origin }, 'POST')).headers['set-cookie'], undefined);
  const login = await call('/api/admin/login', { Origin: origin, 'x-test-staff': 'yes' }, 'POST');
  const [setCookie] = login.headers['set-cookie'];
  assert.match(setCookie, /HttpOnly; Secure; SameSite=Strict/);
  const Cookie = setCookie.split(';')[0];
  assert.equal((await call('/events', { Cookie })).statusCode, 200);
  assert.equal((await call('/api/admin/events', { Cookie })).statusCode, 200);
  assert.equal((await call('/api/admin/events', { Cookie }, 'POST')).statusCode, 403);
  assert.equal((await call('/api/admin/events', { Cookie, Origin: origin }, 'POST')).statusCode, 201);
  const logout = await call('/_staff-preview/logout', { Cookie, Origin: origin }, 'POST');
  assert.match(logout.headers['set-cookie'][0], /Max-Age=0|Expires=Thu, 01 Jan 1970/);
  active = false;
  assert.equal((await call('/api/admin/events', { Cookie })).statusCode, 401);
});

test('staff preview refuses missing transport security and reused signing keys', () => {
  assert.throws(() => createStaffPreview({ ...env, STORE_DB_TLS_CA: '' }), /verified store database/);
  assert.throws(() => createStaffPreview({ ...env, FARM_STAFF_PREVIEW_SECRET: env.JWT_SECRET }), /distinct signing keys/);
});
