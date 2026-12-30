import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSubscribeNavLinks, getFarmHomeUrl } from './subscribeNavigation.js';

test('all shared menus link to merchandise, turkeys, subscribe and dropsites on their hosts', () => {
  for (const origin of ['http://localhost:5176', 'http://127.0.0.1:5176', 'https://store.deckfamilyfarm.com', 'https://subscribe.deckfamilyfarm.com', 'https://dropsites.deckfamilyfarm.com', 'https://turkeys.deckfamilyfarm.com', 'https://merchandise.deckfamilyfarm.com', 'https://newsletter.deckfamilyfarm.com']) {
    globalThis.window = { location: new URL(origin) };
    try {
      const links = buildSubscribeNavLinks().flatMap(link => link.children || [link]);
      assert.equal(getFarmHomeUrl(), origin.startsWith('http:') ? `${origin}/farm` : 'https://www.deckfamilyfarm.com/');
      for (const [label, path] of [['About', 'the-farm'], ['Our Farmily', 'the-farmily'], ['Education', 'intern-program'], ['Farm Dogs', 'dogs'], ['Events', 'events']]) {
        assert.equal(links.find(link => link.label === label).href,
          `${origin.startsWith('http:') ? origin : 'https://www.deckfamilyfarm.com'}/${path}`);
      }
      assert.equal(links.find(link => link.label === 'CSA Shopping').href, 'https://fullfarmcsa.deckfamilyfarm.com/');
      assert.equal(links.find(link => link.label === 'Newsletter').href,
        origin.startsWith('http:') ? `${origin}/newsletter/` : 'https://newsletter.deckfamilyfarm.com/');
      assert.equal(links.find(link => link.label === 'Newsletter').current, false);
      assert.equal(buildSubscribeNavLinks({ newsletterCurrent: true }).find(link => link.current).label, 'Newsletter');
      for (const [label, route] of [['Turkeys', 'turkeys'], ['Merchandise', 'merchandise'], ['Subscribe', 'subscribe'], ['Become a Drop Site Host', 'dropsites']]) {
        assert.equal(links.find(link => link.label === label).href,
          origin.startsWith('http:') ? `${origin}/${route}` : `https://${route}.deckfamilyfarm.com/`);
      }
    } finally { delete globalThis.window; }
  }
});
