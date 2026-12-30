import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchLatestNewsletter } from './newsletterApi.js';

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
