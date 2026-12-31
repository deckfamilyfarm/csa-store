import { createHash, timingSafeEqual } from 'node:crypto';
import { Router, json } from 'express';
import jwt from 'jsonwebtoken';
import { getPool } from '../db.js';

const loginPath = '/_staff-preview';
const sharePath = `${loginPath}/share`;
const cookieName = '__Host-dff-staff-preview';
const loginApi = '/api/admin/login';
const sessionSeconds = 4 * 60 * 60;
const cookieOptions = { httpOnly: true, secure: true, sameSite: 'strict', path: '/' };
const tokenOptions = { audience: 'farm-staff-preview', issuer: 'csa-store' };

const page = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Deck Family Farm staff preview</title><script defer src="/_staff-preview.js"></script></head>
<body><main><h1>Deck Family Farm staff preview</h1>
<p>Use your existing staff account. Changes can affect the live store.</p>
<form method="post" action="/_staff-preview" id="staff-login">
<p><label>Username <input name="username" autocomplete="username" required></label></p>
<p><label>Password <input name="password" type="password" autocomplete="current-password" required></label></p>
<button id="sign-in" disabled>Sign in</button><p id="result" role="alert"></p>
<noscript>Enable JavaScript to sign in.</noscript></form></main></body></html>`;

const loginScript = `const form = document.getElementById('staff-login');
const button = document.getElementById('sign-in');
const result = document.getElementById('result');
button.disabled = false;
form.addEventListener('submit', async event => {
  event.preventDefault();
  button.disabled = true;
  result.textContent = '';
  try {
    const response = await fetch('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(form))) });
    if (!response.ok) {
      result.textContent = response.status === 429 ? 'Too many attempts. Try again shortly.' : 'Staff sign-in failed.';
      return;
    }
    const { token } = await response.json();
    if (token) localStorage.setItem('adminToken', token);
    const next = new URLSearchParams(location.search).get('next') || '/';
    const destination = new URL(next, location.origin);
    location.replace(destination.origin === location.origin ? destination.href : '/');
  } catch {
    result.textContent = 'Staff sign-in is temporarily unavailable.';
  } finally {
    button.disabled = false;
  }
});`;

const sharePage = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Deck Family Farm preview</title>
<script defer src="/_staff-preview/share.js"></script></head><body><main>
<h1>Deck Family Farm preview</h1><p id="status" role="status">Opening the farm website…</p>
<noscript>Enable JavaScript to open this preview link.</noscript></main></body></html>`;

const shareScript = `const key = location.hash.slice(1);
history.replaceState(null, '', location.pathname);
const status = document.getElementById('status');
fetch('/_staff-preview/share', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ key }) }).then(response => {
  if (response.ok) location.replace('/');
  else status.textContent = 'This preview link is invalid or has expired.';
}).catch(() => { status.textContent = 'The preview is temporarily unavailable.'; });`;

async function isActiveStaff(userId) {
  const [[row]] = await getPool().query(`
    SELECT 1 AS allowed FROM users u WHERE u.id = ? AND COALESCE(u.active, 1) = 1
      AND (u.role IN ('admin', 'administrator') OR EXISTS (
        SELECT 1 FROM admin_user_roles ur JOIN admin_roles r ON r.id = ur.role_id WHERE ur.user_id = u.id
      ))`, [userId]);
  return Boolean(row);
}

export function createStaffPreview(env, { authorize = isActiveStaff, readOnly = false } = {}) {
  const origins = new Map(env.FARM_STAFF_PREVIEW_ORIGIN.split(',').map(value => {
    const origin = new URL(value.trim());
    if (origin.protocol !== 'https:' || origin.href !== `${origin.origin}/`) {
      throw new Error('Staff preview origins must be HTTPS hostnames.');
    }
    return [origin.host, origin.origin];
  }));
  const expiresAt = Date.parse(env.FARM_STAFF_PREVIEW_UNTIL || '');
  const secret = env.FARM_STAFF_PREVIEW_SECRET;
  const shareHash = env.FARM_STAFF_PREVIEW_SHARE_SHA256;
  if (shareHash && (!readOnly || !/^[a-f0-9]{64}$/.test(shareHash))) {
    throw new Error('Share links require a read-only preview and a valid SHA-256 digest.');
  }
  const shareUser = shareHash ? `share:${shareHash}` : null;
  const shareDigest = shareHash ? Buffer.from(shareHash, 'hex') : null;
  const storeConfigured = Boolean(
    env.JWT_SECRET && env.JWT_SECRET !== 'dev-secret' && env.STORE_DB_DATABASE === 'store' && env.STORE_DB_TLS_CA &&
    env.STORE_DB_HOST && env.STORE_DB_USER && env.STORE_DB_PASSWORD
  );
  if (!Number.isFinite(expiresAt) || !secret || secret.length < 32 || secret === env.JWT_SECRET || (!readOnly && !storeConfigured) ||
      env.CSA_LOCAL_ONLY === 'true' || env.AUTO_SEED_ADMIN === 'true' || env.AUTO_SEED_USER === 'true') {
    throw new Error('Staff preview requires an expiration, distinct signing keys, verified store database settings and no auto-seeding.');
  }

  const router = Router();
  let rateWindow = 0;
  let attempts = 0;

  function issueCookie(userId, response) {
    const limit = Math.min(sessionSeconds, Math.floor((expiresAt - Date.now()) / 1000));
    if (limit <= 0) return;
    const token = jwt.sign({}, secret, { ...tokenOptions, subject: String(userId), expiresIn: limit });
    response.cookie(cookieName, token, { ...cookieOptions, maxAge: limit * 1000 });
  }

  router.use(async (req, res, next) => {
    if (req.path === '/api/health' && ['GET', 'HEAD'].includes(req.method)) return next();
    res.set({ 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow',
      'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff' });
    const origin = origins.get(req.get('Host')?.toLowerCase());
    if (!origin) return res.sendStatus(404);
    const now = Date.now();
    if (now >= expiresAt) return res.status(410).send('This staff preview has ended.');

    const read = req.method === 'GET' || req.method === 'HEAD';
    if (!read && req.get('Origin') !== origin) return res.sendStatus(403);
    if (shareDigest && req.path === sharePath) {
      if (read) {
        res.set('Content-Security-Policy', "default-src 'none'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'");
        res.set('Referrer-Policy', 'no-referrer');
        return res.type('html').send(sharePage);
      }
      if (req.method === 'POST') return next();
    }
    if (shareDigest && read && req.path === `${sharePath}.js`) return res.type('js').send(shareScript);
    if (read && req.path === loginPath) {
      res.set('Content-Security-Policy', "default-src 'none'; script-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'");
      return res.type('html').send(readOnly ? page.replace('Changes can affect the live store.', 'Review the site with live published content.') : page);
    }
    if (read && req.path === `${loginPath}.js`) return res.type('js').send(loginScript);
    if (req.method === 'POST' && req.path === `${loginPath}/logout`) {
      res.clearCookie(cookieName, cookieOptions);
      res.set('Clear-Site-Data', '"storage"');
      return res.redirect(303, loginPath);
    }
    if (req.method === 'POST' && req.path === loginApi) {
      if (now - rateWindow >= 5 * 60 * 1000) {
        attempts = 0;
        rateWindow = now;
      }
      if (++attempts > 40) return res.status(429).json({ error: 'Try again shortly.' });
      req.staffPreviewSignIn = issueCookie;
      return next();
    }

    const cookie = (req.get('Cookie') || '').split(';').map(part => part.trim())
      .find(part => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
    let userId;
    try {
      if (cookie) userId = jwt.verify(cookie, secret, { ...tokenOptions, algorithms: ['HS256'] }).sub;
    } catch {
      userId = undefined;
    }
    if (shareUser && userId === shareUser) {
      if (read) return next();
      return res.status(405).json({ error: 'The shared preview is read-only.' });
    }
    if (userId) {
      try {
        if (await authorize(userId)) return next();
      } catch {
        return res.sendStatus(503);
      }
    }
    if (!read || req.path.startsWith('/api/')) return res.status(401).json({ error: 'Staff sign-in required.' });
    return res.redirect(303, `${loginPath}?next=${encodeURIComponent(req.originalUrl)}`);
  });
  if (shareDigest) {
    router.post(sharePath, json({ limit: '1kb' }), (req, res) => {
      const key = req.body?.key;
      if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(key) ||
          !timingSafeEqual(createHash('sha256').update(key).digest(), shareDigest)) return res.sendStatus(403);
      issueCookie(shareUser, res);
      return res.sendStatus(204);
    });
  }
  return { router };
}
