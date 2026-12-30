import assert from 'node:assert/strict';
import test from 'node:test';
import { connectedPreviewUrl, previewExperience, usesAdminPortal, usesFarmHomepage, usesTurkeyStorefront, usesMerchandiseStorefront, usesNewsletterStorefront } from './storefrontRouting.js';

test('staff preview aliases choose the intended experience', () => {
  assert.equal(usesFarmHomepage('https://test.deckfamilyfarm.com/'), true);
  assert.equal(usesFarmHomepage('https://test.deckfamilyfarm.com/?experience=store'), false);
  assert.equal(previewExperience('test-subscribe.deckfamilyfarm.com'), 'subscribe');
  assert.equal(previewExperience('test.subscriptions.deckfamilyfarm.com'), 'subscribe');
  assert.equal(usesAdminPortal('https://test-admin.deckfamilyfarm.com/'), true);
  assert.equal(usesTurkeyStorefront('https://test-turkeys.deckfamilyfarm.com/'), true);
  assert.equal(usesMerchandiseStorefront('https://test-merchandise.deckfamilyfarm.com/'), true);
  assert.equal(usesNewsletterStorefront('https://test-newsletter.deckfamilyfarm.com/'), true);
  assert.equal(connectedPreviewUrl('/events', new URL('https://test.subscriptions.deckfamilyfarm.com/')), 'https://test.deckfamilyfarm.com/events');
});

test('the farm homepage has its own public host and local preview', () => {
  for (const href of [
    'https://www.deckfamilyfarm.com/',
    'https://www.deckfamilyfarm.com/?utm_source=market#contact',
    'http://localhost:5176/farm',
    'http://127.0.0.1:5176/farm/#markets'
  ]) assert.equal(usesFarmHomepage(href), true, href);

  for (const href of [
    'http://localhost:5176/',
    'http://localhost:5176/farmers',
    'http://localhost:5176/farm#/admin',
    'https://www.deckfamilyfarm.com/#reset-password?token=test',
    'https://www.deckfamilyfarm.com/?experience=subscribe',
    'https://www.deckfamilyfarm.com/liability/visitor',
    'https://store.deckfamilyfarm.com/farm',
    'https://newsletter.deckfamilyfarm.com/'
  ]) assert.equal(usesFarmHomepage(href), false, href);
});

test('newsletter opens on its hostname and local paths while preserving staff and recovery routes', () => {
  for (const url of [
    'https://newsletter.deckfamilyfarm.com/',
    'https://newsletter.deckfamilyfarm.com/post/easy-b%C3%B9n',
    'http://127.0.0.1:5176/newsletter/archive/winter',
    'http://127.0.0.1:5176/newsletter/blog?topic=recipes'
  ]) assert.equal(usesNewsletterStorefront(url), true, url);
  for (const url of [
    'https://newsletter.deckfamilyfarm.com/admin',
    'https://newsletter.deckfamilyfarm.com/#/admin',
    'https://newsletter.deckfamilyfarm.com/#/reset-password',
    'https://www.deckfamilyfarm.com/blog',
    'http://127.0.0.1:5176/newslettering'
  ]) assert.equal(usesNewsletterStorefront(url), false, url);
});

test('the admin host and local entry points open the staff portal', () => {
  for (const url of [
    'https://admin.deckfamilyfarm.com/',
    'https://admin.deckfamilyfarm.com/#/admin',
    'https://admin.deckfamilyfarm.com/#/home',
    'https://admin.deckfamilyfarm.com/#/turkeys',
    'https://admin.deckfamilyfarm.com/?experience=subscribe',
    'http://localhost:5176/admin',
    'http://localhost:5176/admin/',
    'http://localhost:5176/?experience=admin',
    'http://127.0.0.1:5176/?experience=admin#/admin?adminToken=launch'
  ]) {
    assert.equal(usesAdminPortal(url), true, url);
    assert.equal(usesTurkeyStorefront(url), false, url);
  }
});

test('admin routing preserves public sites, legacy admin links and password recovery', () => {
  for (const url of [
    'https://store.deckfamilyfarm.com/',
    'https://store.deckfamilyfarm.com/#/admin',
    'https://subscribe.deckfamilyfarm.com/',
    'https://dropsites.deckfamilyfarm.com/',
    'https://turkeys.deckfamilyfarm.com/',
    'http://localhost:5176/',
    'http://localhost:5176/administrator',
    'https://admin.deckfamilyfarm.com.evil.example/',
    'https://admin.deckfamilyfarm.com/#/reset-password?token=reset',
    'http://localhost:5176/admin#/reset-password?token=reset'
  ]) assert.equal(usesAdminPortal(url), false, url);
});

test('turkeys have a dedicated host and local path; the main store keeps its landing page', () => {
  for (const url of ['https://turkeys.deckfamilyfarm.com/', 'https://turkeys.deckfamilyfarm.com/#/turkeys?order=123', 'http://localhost:5176/turkeys', 'http://localhost:5176/?experience=turkeys', 'http://localhost:5176/#/turkeys?order=123', 'https://store.deckfamilyfarm.com/#/turkeys']) assert.equal(usesTurkeyStorefront(url), true, url);
  for (const url of ['https://store.deckfamilyfarm.com/', 'https://store.deckfamilyfarm.com/#/home', 'http://localhost:5176/', 'http://127.0.0.1:5176/', 'https://subscribe.deckfamilyfarm.com/', 'https://dropsites.deckfamilyfarm.com/', 'https://fullfarmcsa.deckfamilyfarm.com/', 'http://localhost:5173/', 'https://turkeys.deckfamilyfarm.com/?experience=store&storePreview=1#/home']) assert.equal(usesTurkeyStorefront(url), false, url);
});
test('admin, accounts, password resets, liability and subscription routes stay available', () => {
  for (const host of ['https://store.deckfamilyfarm.com', 'https://turkeys.deckfamilyfarm.com', 'http://localhost:5176']) {
    for (const path of ['/#/admin', '/#/account', '/#/reset-password?token=abc', '/#/subscribe', '/#/dropsites', '/#/liability/farm-visit', '/liability/farm-visit', '/subscribe', '/dropsites', '/?experience=subscribe']) assert.equal(usesTurkeyStorefront(`${host}${path}`), false, path);
  }
});

test('turkey detail and cart routes work on local, turkey, and legacy store URLs', () => {
  for (const host of ['https://store.deckfamilyfarm.com','https://turkeys.deckfamilyfarm.com','http://localhost:5176']) {
    for (const route of ['product','cart']) assert.equal(usesTurkeyStorefront(`${host}/#/turkeys/${route}?preview=1`), true);
  }
});

test('merchandise has a dedicated host, local path, preview mode and legacy hash routes', () => {
  for (const url of [
    'https://merchandise.deckfamilyfarm.com/',
    'https://merchandise.deckfamilyfarm.com/#/merchandise/cart',
    'https://merchandise.deckfamilyfarm.com/#/merchandise/checkout',
    'https://merchandise.deckfamilyfarm.com/#/merchandise/order?order=existing',
    'http://localhost:5176/merchandise',
    'http://127.0.0.1:5176/merchandise/cart',
    'http://localhost:5176/?experience=merchandise',
    'https://store.deckfamilyfarm.com/#/merchandise?preview=1',
    'https://store.deckfamilyfarm.com/#/merchandise/order?order=existing',
    'https://turkeys.deckfamilyfarm.com/#/merchandise'
  ]) {
    assert.equal(usesMerchandiseStorefront(url), true, url);
    assert.equal(usesTurkeyStorefront(url), false, url);
  }
  for (const url of [
    'https://store.deckfamilyfarm.com/',
    'https://subscribe.deckfamilyfarm.com/',
    'https://dropsites.deckfamilyfarm.com/',
    'https://turkeys.deckfamilyfarm.com/',
    'https://admin.deckfamilyfarm.com/#/merchandise',
    'https://merchandise.deckfamilyfarm.com.evil.example/',
    'http://localhost:5176/merchandise-other',
    'https://merchandise.deckfamilyfarm.com/?experience=store'
  ]) assert.equal(usesMerchandiseStorefront(url), false, url);
});

test('merchandise keeps public navigation, staff access and account recovery available', () => {
  const origin = 'https://merchandise.deckfamilyfarm.com';
  for (const path of [
    '/admin', '/#/admin', '/#/account', '/#/reset-password?token=reset',
    '/merchandise#/reset-password?token=reset', '/subscribe', '/#/subscribe',
    '/dropsites', '/#/dropsites', '/liability/visitor', '/#/liability/horse',
    '/?experience=subscribe', '/?experience=dropsites', '/?experience=turkeys',
    '/turkeys', '/#/turkeys', '/#/turkeys/cart', '/#/turkeys?order=existing'
  ]) assert.equal(usesMerchandiseStorefront(`${origin}${path}`), false, path);
  assert.equal(usesTurkeyStorefront(`${origin}/#/turkeys?order=existing`), true);
});
