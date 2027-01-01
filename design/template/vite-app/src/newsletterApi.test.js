import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchLatestNewsletter, searchBlogEntries } from './newsletterApi.js';

test('an empty error from the local Newsletter proxy keeps its status and reports a readable error', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 500 }));

  await assert.rejects(fetchLatestNewsletter(), {
    status: 500,
    message: 'The newsletter could not be loaded.'
  });
});

test('a successful HTTP response without JSON is treated as an upstream error', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('<html>Unavailable</html>'));

  await assert.rejects(fetchLatestNewsletter(), {
    status: 502,
    message: 'The newsletter could not be loaded.'
  });
});

test('Newsletter requests preserve valid data and API errors', async t => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({ entry: null }));
  assert.deepEqual(await fetchLatestNewsletter(), { entry: null });

  fetchMock.mock.mockImplementation(async () => Response.json({ error: 'Entry missing' }, { status: 404 }));
  await assert.rejects(fetchLatestNewsletter(), { status: 404, message: 'Entry missing' });
});

test('blog search finds older matches, keeps the topic, and paginates the results', async t => {
  const topics = [{ slug: 'recipes', label: 'Recipes' }];
  const post = (slug, title, summary = '') => ({ slug, title, summary, topics: ['Recipes'] });
  const pages = [
    [post('bread', 'Farm Bread'), post('beans', 'Beans', 'A quick supper from the farm.')],
    [post('cakes', 'Farm Cakes'), post('salad', 'Farm Salad')],
    [post('soup', 'Harvest Soup', 'Make this with produce from the farm.')]
  ];
  const requestedPages = [];
  const { signal } = new AbortController();
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const request = new URL(url, 'https://example.test');
    const page = Number(request.searchParams.get('page'));
    requestedPages.push(page);
    assert.equal(request.pathname, '/api/newsletter/entries/blog');
    assert.equal(request.searchParams.get('topic'), 'recipes');
    assert.equal(options.signal, signal);
    return Response.json({ entries: pages[page - 1], topics, total: 5, pageSize: 2 });
  });

  assert.deepEqual(await searchBlogEntries('recipes', 2, ' FARM   recipes ', signal), {
    entries: pages[1], topics, total: 5, pageSize: 2
  });
  assert.deepEqual(requestedPages, [1, 2, 3]);
  assert.deepEqual(await searchBlogEntries('recipes', 1, 'harvest farm', signal), {
    entries: pages[2], topics, total: 1, pageSize: 2
  });
  assert.deepEqual(await searchBlogEntries('recipes', 1, 'farm.*', signal), {
    entries: [], topics, total: 0, pageSize: 2
  });
});
