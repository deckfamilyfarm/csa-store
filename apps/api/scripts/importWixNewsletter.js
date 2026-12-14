import dotenv from 'dotenv';
import { getPool } from '../db.js';
import { importWixNewsletter, repairWixBodyPhotos, repairWixGalleries } from '../lib/newsletterImports.js';

const args = new Set(process.argv.slice(2));
const apply = args.has('--apply');
if (apply === args.has('--check')) throw new Error('Use exactly one of --check or --apply.');
const repairPhotos = args.has('--repair-body-photos');
const repairGalleries = args.has('--repair-galleries');
if (repairPhotos && repairGalleries) throw new Error('Choose one Wix repair at a time.');
const needsDatabase = apply || repairPhotos || repairGalleries;
if (needsDatabase && args.has('--local')) {
  const { installLocalEnvironment, assertLocalDatabase } = await import('../../../scripts/local-pricing/env.mjs');
  installLocalEnvironment();
  assertLocalDatabase();
} else if (needsDatabase && process.env.CSA_LOCAL_ONLY !== 'true') {
  dotenv.config({ path: new URL('../../../.env', import.meta.url), quiet: true });
}
const pool = needsDatabase ? getPool() : null;
let processed = 0;
try {
  let operation = importWixNewsletter;
  if (repairPhotos) operation = repairWixBodyPhotos;
  if (repairGalleries) operation = repairWixGalleries;
  const report = await operation(pool, {
    apply, onProgress: () => { if (++processed % 20 === 0) console.error(`Checked ${processed} Wix posts.`); }
  });
  console.log(JSON.stringify(report, null, 2));
  if (report.results.some(result => result.status === 'failed')) process.exitCode = 1;
} finally {
  await pool?.end();
}
