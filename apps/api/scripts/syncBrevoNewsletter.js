import dotenv from 'dotenv';
import { getPool } from '../db.js';
import { syncBrevoNewsletter } from '../lib/newsletterImports.js';

const args = new Set(process.argv.slice(2));
const apply = args.has('--apply');
if (apply === args.has('--check')) throw new Error('Use exactly one of --check or --apply.');
const local = args.has('--local');
if (!local && process.env.CSA_LOCAL_ONLY !== 'true') {
  dotenv.config({ path: new URL('../../../.env', import.meta.url), quiet: true });
}
const apiKey = process.env.BREVO_API_KEY;
const listId = Number(process.env.BREVO_NEWSLETTER_LIST_ID);
if (local) {
  const { installLocalEnvironment, assertLocalDatabase } = await import('../../../scripts/local-pricing/env.mjs');
  installLocalEnvironment();
  assertLocalDatabase();
}
const pool = apply ? getPool() : null;
try {
  const results = await syncBrevoNewsletter(pool, { apiKey, listId, apply });
  console.log(JSON.stringify({ checked: results.length, results }, null, 2));
  if (results.some(result => result.status === 'failed')) process.exitCode = 1;
} finally {
  await pool?.end();
}
