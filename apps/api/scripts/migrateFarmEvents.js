import dotenv from 'dotenv';
import { getPool } from '../db.js';
import { checkFarmEvents, migrateFarmEvents } from '../lib/farmEventStore.js';

const args = new Set(process.argv.slice(2));
if (args.has('--check') === args.has('--apply')) throw new Error('Use exactly one of --check or --apply.');
if (args.has('--local')) {
  const { installLocalEnvironment, assertLocalDatabase, installLoopbackNetworkGuard } = await import('../../../scripts/local-pricing/env.mjs');
  installLocalEnvironment();
  assertLocalDatabase();
  installLoopbackNetworkGuard();
} else {
  const envFile = [...args].find(arg => arg.startsWith('--env-file='))?.slice('--env-file='.length);
  const result = dotenv.config({ path: envFile || new URL('../../../.env', import.meta.url), override: true, quiet: true });
  if (result.error || !process.env.STORE_DB_HOST || process.env.CSA_LOCAL_ONLY === 'true') {
    throw new Error('Select the connected database configuration or use --local.');
  }
}

const pool = getPool();
try {
  const operation = args.has('--apply') ? migrateFarmEvents : checkFarmEvents;
  console.log(JSON.stringify(await operation(pool), null, 2));
} finally {
  await pool.end();
}
