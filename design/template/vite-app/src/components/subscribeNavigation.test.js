import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSubscribeNavLinks, getFarmHomeUrl, guestShopUrl, subscriptionStoreUrl } from './subscribeNavigation.js';

test('all shared menus link directly to the live CSA shop, merchandise, subscribe and dropsites', () => {
  for (const origin of ['http://localhost:5176', 'http://127.0.0.1:5176', 'https://store.deckfamilyfarm.com', 'https://subscribe.deckfamilyfarm.com', 'https://dropsites.deckfamilyfarm.com', 'https://turkeys.deckfamilyfarm.com', 'https://merchandise.deckfamilyfarm.com', 'https://newsletter.deckfamilyfarm.com']) {
    globalThis.window = { location: new URL(origin) };
    try {
      const links = buildSubscribeNavLinks().flatMap(link => link.children || [link]);
      assert.equal(getFarmHomeUrl(), origin.startsWith('http:') ? `${origin}/farm` : 'https://www.deckfamilyfarm.com/');
      for (const [label, path] of [['About', 'the-farm'], ['Our Farmily', 'the-farmily'], ['Education', 'intern-program'], ['Farm Dogs', 'dogs'], ['Events', 'events'], ['Delivery & Pickup', 'delivery']]) {
        assert.equal(links.find(link => link.label === label).href,
          `${origin.startsWith('http:') ? origin : 'https://www.deckfamilyfarm.com'}/${path}`);
      }
      const menu = buildSubscribeNavLinks();
      assert.ok(menu.find(link => link.label === 'Full Farm')?.children.some(link => link.label === 'Subscribe'));
      const shop = menu.find(link => link.label === 'Shop');
      assert.deepEqual(shop.children.map(({ label }) => label), ['Full Farm Shopping', 'Merchandise']);
      assert.equal(shop.children[0].href, 'https://fullfarmcsa.deckfamilyfarm.com/');
      assert.equal(shop.children[0].analyticsEvent, 'shop_click');
      assert.equal(menu.some(link => link.label === 'Merchandise'), false);
      assert.equal(guestShopUrl(), 'https://fullfarmcsa.deckfamilyfarm.com/guest');
      assert.ok(links.every(link => !/turkey/i.test(link.label) && !/\/turkeys(?:\/|$)|\/\/turkeys\./.test(link.href)));
      assert.equal(links.find(link => link.label === 'Newsletter').href,
        origin.startsWith('http:') ? `${origin}/newsletter/` : 'https://newsletter.deckfamilyfarm.com/');
      assert.equal(links.find(link => link.label === 'Newsletter').current, false);
      const happenings = menu.find(link => link.label === 'Happenings');
      assert.deepEqual(happenings.children.map(({ label }) => label), ['Newsletter', 'Blog', 'Events']);
      assert.equal(happenings.children[1].href,
        origin.startsWith('http:') ? `${origin}/newsletter/blog` : 'https://newsletter.deckfamilyfarm.com/blog');
      assert.ok(menu.every(link => !happenings.children.some(child => child.label === link.label)));
      for (const child of happenings.children) {
        const current = buildSubscribeNavLinks({ happeningsCurrent: child.label.toLowerCase() })
          .find(link => link.label === 'Happenings').children.filter(link => link.current);
        assert.deepEqual(current.map(link => link.label), [child.label]);
      }
      for (const [label, route] of [['Merchandise', 'merchandise'], ['Subscribe', 'subscribe'], ['Become a Drop Site Host', 'dropsites']]) {
        assert.equal(links.find(link => link.label === label).href,
          origin.startsWith('http:') ? `${origin}/${route}` : `https://${route}.deckfamilyfarm.com/`);
      }
    } finally { delete globalThis.window; }
  }
});

test('the connected preview sends Shop to the live CSA store and keeps merchandise within the preview', () => {
  globalThis.window = { location: new URL('https://test.deckfamilyfarm.com/') };
  try {
    const links = buildSubscribeNavLinks();
    assert.equal(subscriptionStoreUrl(), 'https://fullfarmcsa.deckfamilyfarm.com/');
    const { children } = links.find(link => link.label === 'Shop');
    assert.equal(children.find(link => link.label === 'Full Farm Shopping').href, subscriptionStoreUrl());
    assert.equal(children.find(link => link.label === 'Merchandise').href, 'https://test.deckfamilyfarm.com/merchandise');
    assert.deepEqual(links.find(link => link.label === 'Happenings').children.map(link => link.href), [
      'https://test.deckfamilyfarm.com/newsletter/',
      'https://test.deckfamilyfarm.com/newsletter/blog',
      'https://test.deckfamilyfarm.com/events'
    ]);
  } finally {
    delete globalThis.window;
  }
});
