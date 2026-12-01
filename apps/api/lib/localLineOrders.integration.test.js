import {test} from 'node:test';
import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import {getTableConfig} from 'drizzle-orm/mysql-core';
import * as schema from '../schema.js';
import {syncLocalLineOrdersToStore} from './localLineAutomationSync.js';
import {orderSnapshotPreflight,migrateOrderSnapshotSchema} from './localLineOrderSnapshotSchema.js';
const socket=process.env.PRODUCT_SYNC_TEST_SOCKET;
test('the actual order pull revisits old IDs, reconciles changed entries and refreshes both reporting months',{skip:!socket},async t=>{
 assert.match(socket,/^\/(private\/)?tmp\/csa-product-sync-/);
 t.mock.method(globalThis,'fetch',()=>assert.fail('No provider network access'));
 const root=await mysql.createConnection({socketPath:socket,user:'root'}),database=`csa_order_test_${process.pid}`;
 await root.query(`CREATE DATABASE \`${database}\``);
 const pool=mysql.createPool({socketPath:socket,user:'root',database});
 t.after(async()=>{await pool.end();await root.query(`DROP DATABASE \`${database}\``);await root.end();});
 for(const table of [schema.localLineOrders,schema.localLineOrderEntries,schema.localLineSyncCursors,schema.localLineOrderReportingEntries]){
  const c=getTableConfig(table),columns=c.columns.map(col=>`\`${col.name}\` ${col.getSQLType()}${col.notNull?' NOT NULL':''}${col.autoIncrement?' AUTO_INCREMENT':''}${col.primary?' PRIMARY KEY':''}${col.default!==undefined && (typeof col.default!=='object'||col.default===null)?` DEFAULT ${pool.escape(col.default)}`:''}`);
  for(const index of c.indexes.filter(index=>index.config.unique))columns.push(`UNIQUE KEY \`${index.config.name}\` (${index.config.columns.map(col=>`\`${col.name}\``).join(',')})`);
  await pool.query(`CREATE TABLE \`${c.name}\` (${columns.join(',')}) ENGINE=InnoDB`);
 }
 // Upgrade legacy TEXT columns explicitly, preserving existing order evidence.
 for(const table of ['local_line_orders','local_line_order_entries'])await pool.query(`ALTER TABLE ${table} MODIFY raw_json TEXT NULL`);
 await pool.query("INSERT INTO local_line_orders (local_line_order_id,total,raw_json) VALUES (9999,12.34,?)",[JSON.stringify({preserved:'order evidence'})]);
 await pool.query("INSERT INTO local_line_order_entries (local_line_order_entry_id,local_line_order_id,raw_json) VALUES (9999,9999,?)",[JSON.stringify({preserved:'entry evidence'})]);
 const migrationDb=await pool.getConnection();
 try {
  assert.ok((await orderSnapshotPreflight(migrationDb)).columns.every(c=>c.action==='widen to LONGTEXT'));
  assert.deepEqual((await migrateOrderSnapshotSchema(migrationDb)).widened,['local_line_orders','local_line_order_entries']);
  assert.deepEqual((await migrateOrderSnapshotSchema(migrationDb)).widened,[],'Repeat migration is a no-op');
 }finally{migrationDb.release();}
 assert.equal((await pool.query('SELECT raw_json FROM local_line_orders WHERE local_line_order_id=9999'))[0][0].raw_json,JSON.stringify({preserved:'order evidence'}));
 assert.equal((await pool.query('SELECT raw_json FROM local_line_order_entries WHERE local_line_order_entry_id=9999'))[0][0].raw_json,JSON.stringify({preserved:'entry evidence'}));
 const old={id:1,created_at:'2025-09-01T00:00:00Z',updated_at:'2026-09-01T00:00:00Z',status:'OPEN',customer_id:1,payment:{status:'PAID',store_credit_amount:10},
  fulfillment:{fulfillment_date:'2026-09-15'},total:10,back_office_note:'large order snapshot '.repeat(4000),
  order_entries:[{id:10,product:10,unit_quantity:1,total_price:10,product_description:'🐔'.repeat(20000)}]};
 const newer={...old,id:1000,created_at:'2026-10-01T00:00:00Z',order_entries:[]};
 let pages=[[newer],[old]],calls=[],months=[];
 const dependencies={pool,fetchOrders:async({page})=>{calls.push(page);return {results:structuredClone(pages[page-1] || []),count:2,next:page<pages.length?'next':null};},
  syncReporting:async({monthKeys})=>{months=monthKeys;return {refreshedMonths:monthKeys};}};
 const run=()=>syncLocalLineOrdersToStore({includeSubscriberSnapshot:false},dependencies);
 assert.equal((await run()).stored,2);
 assert.deepEqual(JSON.parse((await pool.query('SELECT raw_json FROM local_line_orders WHERE local_line_order_id=1'))[0][0].raw_json),old,'A provider snapshot over 64 KB survives intact');
 assert.equal(JSON.parse((await pool.query('SELECT raw_json FROM local_line_order_entries WHERE local_line_order_entry_id=10'))[0][0].raw_json).product_description,old.order_entries[0].product_description);
 pages=[[newer],[{...old,updated_at:'2026-10-02T00:00:00Z',fulfillment:{fulfillment_date:'2026-10-15'},total:15,order_entries:[{id:11,product:10,unit_quantity:2,total_price:15}]}]];
 calls=[];assert.equal((await run()).stored,1);assert.deepEqual(calls,[1,2]);
 assert.ok(months.includes('2026-09') && months.includes('2026-10'));
 assert.equal(Number((await pool.query('SELECT total FROM local_line_orders WHERE local_line_order_id=1'))[0][0].total),15);
 assert.deepEqual((await pool.query('SELECT local_line_order_entry_id FROM local_line_order_entries WHERE local_line_order_id=1'))[0].map(row=>row.local_line_order_entry_id),[11]);
 assert.equal((await run()).stored,0,'Identical order pages do not rewrite orders or entries');
 pages=[[newer],[old]];assert.equal((await run()).stored,0,'Stale provider snapshots cannot undo the changed order');
 assert.equal(Number((await pool.query('SELECT total FROM local_line_orders WHERE local_line_order_id=1'))[0][0].total),15);
 pages=[[newer],[{...old,updated_at:'2026-10-02T00:00:00Z',total:16}]];
 assert.equal((await run()).heldOrders[0].orderId,1);

 await t.test('scheduled pulls stop at the revision window and recover failed reporting', async () => {
  const now = Date.now();
  const daysAgo = days => new Date(now - days * 86_400_000).toISOString();
  const updatedOldOrder = {...old, updated_at:daysAgo(1), fulfillment:{fulfillment_date:'2026-08-15'}, total:17};
  const expired = {...newer, updated_at:daysAgo(40)};
  let revisionPages = [[updatedOldOrder], [expired]];
  let failReporting = true;
  const requests = [];
  const runScheduled = () => syncLocalLineOrdersToStore({
   byRevision:true, includeSubscriberSnapshot:false
  }, {
   pool,
   fetchOrders:async options => {
    requests.push(options);
    return {results:revisionPages[options.page - 1], count:100_000, next:'next'};
   },
   syncReporting:async ({monthKeys}) => {
    months = monthKeys;
    if (failReporting) throw new Error('reporting cache unavailable');
    return {refreshedMonths:monthKeys};
   }
  });
  const readCursor = async () => {
   const [[row]] = await pool.query("SELECT synced_through_at AS checkpoint, summary_json AS summary FROM local_line_sync_cursors WHERE sync_key='orders-revisions'");
   return {...row, summary:JSON.parse(row.summary)};
  };
  await assert.rejects(runScheduled(), /reporting cache unavailable/);
  const incomplete = await readCursor();
  assert.equal(incomplete.checkpoint, null);
  assert.deepEqual(incomplete.summary.pendingReportingMonths, ['2026-10', '2026-08']);
  assert.deepEqual(requests, [1,2].map(page => ({page, pageSize:25, ordering:'-updated_at'})));

  failReporting = false;
  requests.length = 0;
  const recovered = await runScheduled();
  assert.equal(recovered.fetched, 1);
  assert.equal(recovered.stored, 0, 'Retry reuses the already committed order snapshot');
  assert.equal(recovered.revisionCoverage.since, incomplete.summary.since);
  assert.ok(months.includes('2026-08') && months.includes('2026-10'));
  const completed = await readCursor();
  assert.ok(completed.checkpoint);
  assert.equal(completed.summary.pendingReportingMonths, undefined);
  assert.equal(requests.length, 2, 'The old revision stopped the scan before further pages');
  assert.equal(Number((await pool.query('SELECT total FROM local_line_orders WHERE local_line_order_id=1'))[0][0].total), 17);

  revisionPages = [[expired, updatedOldOrder]];
  await assert.rejects(runScheduled(), /not reliably sorted by revision/);
  assert.deepEqual(await readCursor(), completed);
 });
});
