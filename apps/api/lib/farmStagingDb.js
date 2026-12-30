import mysql from 'mysql2/promise';

export const stagingDatabase = 'test_store';
export const stagingReader = 'dff_staging_reader';
export const stagingMarker = 'dff-farm-synthetic-v1';
export const stagingReadableTables = ['staging_identity', 'staging_fixtures', 'farm_events'];

export function stagingDbPool(env = process.env) {
  const socketPath = env.FARM_STAGING_TEST_SOCKET;
  const host = env.FARM_STAGING_DB_HOST;
  const port = Number(env.FARM_STAGING_DB_PORT || 25060);
  if (socketPath ? env.NODE_ENV !== 'test' : !/^(?:[a-z0-9-]+\.)+db\.ondigitalocean\.com$/i.test(host || '') ||
    !Number.isInteger(port) || port < 1 || port > 65535 || !env.FARM_STAGING_DB_CA || !env.FARM_STAGING_DB_PASSWORD) {
    throw new Error('Staging requires an explicit managed database, TLS certificate and staging password.');
  }
  return mysql.createPool({
    ...(socketPath ? { socketPath } : {
      host, port, ssl: { ca: env.FARM_STAGING_DB_CA, rejectUnauthorized: true, verifyIdentity: true }
    }),
    user: stagingReader, password: env.FARM_STAGING_DB_PASSWORD,
    database: stagingDatabase, connectionLimit: 3, connectTimeout: 8000
  });
}

export async function verifyStagingDatabase(pool) {
  const [grants] = await pool.query('SHOW GRANTS FOR CURRENT_USER');
  const permissions = grants.map(row => Object.values(row)[0].replaceAll('"', '`'));
  if (permissions.length !== stagingReadableTables.length + 1 ||
      !permissions.some(grant => /^GRANT USAGE ON \*\.\* TO /i.test(grant)) ||
      !stagingReadableTables.every(table => permissions.some(grant =>
        grant.startsWith('GRANT SELECT ON `test_store`.`' + table + '` TO '))) ||
      permissions.some(grant => /WITH GRANT OPTION/i.test(grant))) {
    throw new Error('The staging account must have SELECT-only access to test_store.');
  }
  const [[row]] = await pool.query('SELECT DATABASE() AS db, marker FROM staging_identity WHERE id = 1');
  if (row?.db !== stagingDatabase || row?.marker !== stagingMarker) {
    throw new Error('The selected database is missing the synthetic staging identity.');
  }
}
