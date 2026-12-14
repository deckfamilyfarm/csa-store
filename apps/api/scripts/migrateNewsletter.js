import dotenv from 'dotenv';
import { getPool } from '../db.js';
import { checkNewsletterSchema, migrateNewsletter } from '../lib/newsletterSchema.js';

const args = new Set(process.argv.slice(2));
if (args.has('--check') === args.has('--apply')) throw new Error('Use exactly one of --check or --apply.');
if (args.has('--local')) {
  const { installLocalEnvironment, assertLocalDatabase } = await import('../../../scripts/local-pricing/env.mjs');
  installLocalEnvironment();
  assertLocalDatabase();
} else if (process.env.CSA_LOCAL_ONLY !== 'true') {
  dotenv.config({ path: new URL('../../../.env', import.meta.url), quiet: true });
}
const pool = getPool();
try {
  const operation = args.has('--apply') ? migrateNewsletter : checkNewsletterSchema;
  console.log(JSON.stringify(await operation(pool), null, 2));
} finally {
  await pool.end();
}
