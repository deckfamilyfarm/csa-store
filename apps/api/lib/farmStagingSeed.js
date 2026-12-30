import { readFile } from 'node:fs/promises';
import { importFarmEvent, migrateFarmEvents } from './farmEventStore.js';
import { stagingDatabase, stagingMarker } from './farmStagingDb.js';

// An explicit, synthetic public catalog. No source IDs, images, prices, or quantities come from production.
const catalog = [
  { sku: 'DEMO-001', name: 'Sample pasture-raised chicken', priceCents: 1600, stock: 18 },
  { sku: 'DEMO-002', name: 'Sample organic eggs', priceCents: 750, stock: 24 },
  { sku: 'DEMO-003', name: 'Sample produce box', priceCents: 2200, stock: 10 }
];
const orders = [
  { reference: 'DEMO-ORDER-001', customer: 'Example Customer One', email: 'customer-one@example.invalid', stockSku: 'DEMO-001', quantity: 2, status: 'sample paid' },
  { reference: 'DEMO-ORDER-002', customer: 'Example Customer Two', email: 'customer-two@example.invalid', stockSku: 'DEMO-003', quantity: 1, status: 'sample pending' }
];

export async function seedFarmStaging(pool) {
  const [[active]] = await pool.query('SELECT DATABASE() AS db');
  if (active.db !== stagingDatabase) throw new Error('Select test_store before seeding synthetic data.');
  const [tables] = await pool.query('SHOW TABLES');
  const names = tables.map(row => Object.values(row)[0]);
  if (names.length) {
    if (!names.includes('staging_identity')) throw new Error('Existing test_store is missing its staging marker.');
    const [[identity]] = await pool.query('SELECT marker FROM staging_identity WHERE id=1');
    if (identity?.marker !== stagingMarker) throw new Error('Existing test_store has a different marker.');
  }
  await pool.query('CREATE TABLE IF NOT EXISTS staging_identity (id INT PRIMARY KEY, marker VARCHAR(64) NOT NULL)');
  await pool.query('INSERT IGNORE INTO staging_identity (id, marker) VALUES (1, ?)', [stagingMarker]);
  await pool.query('CREATE TABLE IF NOT EXISTS staging_fixtures (name VARCHAR(32) PRIMARY KEY, payload JSON NOT NULL)');
  for (const [name, values] of Object.entries({ catalog, orders })) {
    await pool.query('INSERT IGNORE INTO staging_fixtures (name, payload) VALUES (?, ?)', [name, JSON.stringify(values)]);
  }
  await migrateFarmEvents(pool);
  const urls = JSON.parse(await readFile(new URL('../../../deploy/farm-site/url-map.json', import.meta.url), 'utf8'));
  const events = urls.filter(([path, status]) => status === 200 && path.startsWith('/event-details/'));
  for (const [index, [path]] of events.entries()) {
    await importFarmEvent(pool, path.split('/').at(-1), {
      title: 'Synthetic farm event ' + (index + 1),
      start: '2026-04-15T20:00:00.000Z', end: null, venue: 'Example venue',
      summary: 'Synthetic event for testing.', description: 'This is a staging record.'
    }, null);
  }
}
