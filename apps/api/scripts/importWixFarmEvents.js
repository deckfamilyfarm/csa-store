import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'cheerio';
import dotenv from 'dotenv';
import { getPool } from '../db.js';
import { importFarmEvent } from '../lib/farmEventStore.js';
import { installLocalEnvironment, assertLocalDatabase, installLoopbackNetworkGuard } from '../../../scripts/local-pricing/env.mjs';

const args = new Set(process.argv.slice(2));
if (args.has('--local') === args.has('--connected') || args.has('--check') === args.has('--apply')) {
  throw new Error('Choose --local or --connected, and --check or --apply.');
}
const valueOf = name => [...args].find(arg => arg.startsWith(name + '='))?.slice(name.length + 1);
if (args.has('--local')) {
  installLocalEnvironment();
  assertLocalDatabase();
  installLoopbackNetworkGuard();
} else {
  const result = dotenv.config({ path: valueOf('--env-file') || new URL('../../../.env', import.meta.url), override: true, quiet: true });
  if (result.error || !process.env.STORE_DB_HOST || process.env.CSA_LOCAL_ONLY === 'true') {
    throw new Error('Select the connected database configuration or use --local.');
  }
}

const directory = valueOf('--archive-dir') || fileURLToPath(new URL('../../../tmp/wix-archive/site-preview/', import.meta.url));
const readJson = async file => JSON.parse(await readFile(resolve(directory, file), 'utf8'));
const index = await readJson('index.json');
const pool = getPool();
try {
  let imported = 0;
  for (const event of index.events) {
    const slug = event.path.match(/^\/event-details\/([a-z0-9-]+)$/)?.[1];
    const id = index.pages[event.path]?.id;
    if (!slug || !/^[a-f0-9]{24}$/.test(id || '')) throw new Error('Invalid event source path.');
    const page = await readJson('pages/' + id + '.json');
    const $ = load(page.bodyHtml);
    $('br').replaceWith('\n');
    $('p,li,h2,h3,blockquote').append('\n\n');
    const description = $('body').text().replace(/\n{3,}/g, '\n\n').trim();
    const imageName = event.cover?.match(/^\/__farm-copy\/images\/([a-f0-9]{24}\.webp)$/)?.[1];
    const photo = imageName ? await readFile(resolve(directory, 'images', imageName)) : null;
    const content = {
      title: event.title,
      start: new Date(event.start).toISOString(),
      end: event.end ? new Date(event.end).toISOString() : null,
      venue: event.venue,
      summary: event.summary,
      description
    };
    if (args.has('--apply')) imported += Number(await importFarmEvent(pool, slug, content, photo));
    else console.log(slug, content.start, photo ? 'with photo' : '');
  }
  console.log(`Archived events: ${index.events.length}. Imported: ${imported}.`);
} finally {
  await pool.end();
}
