import { test } from "node:test";
import assert from "node:assert/strict";
import mysql from "mysql2/promise";
import { getTableConfig } from "drizzle-orm/mysql-core";
import * as schema from "../schema.js";

// Opt-in, disposable MySQL only. Never reads .env or connects to the application database.
const socket = process.env.PRODUCT_SYNC_TEST_SOCKET;
test("persisted audits, pagination, mixed releases, retries, drift, and legacy compatibility", { skip: !socket }, async t => {
  assert.ok(socket.startsWith("/tmp/csa-product-sync-") || socket.startsWith("/private/tmp/csa-product-sync-"));
  const database = `csa_sync_test_${process.pid}_${Date.now()}`;
  const root = await mysql.createConnection({ socketPath: socket, user: "root" });
  await root.query(`CREATE DATABASE \`${database}\``);
  await root.end();
  Object.assign(process.env, { STORE_DB_HOST: "127.0.0.1", STORE_DB_PORT: "1", STORE_DB_DATABASE: database, STORE_DB_USER: "root", STORE_DB_PASSWORD: "",
    LL_BASEURL: "https://localline.test/api/backoffice/v2/", LL_USERNAME: "test", LL_PASSWORD: "test", LL_PRICE_LIST_GUEST_ID: "1", LL_PRICE_LIST_GUEST_MARKUP: "0",
    SQUARE_BASE_URL: "https://square.test", SQUARE_ACCESS_TOKEN: "test", LOCALLINE_TEST: "false", LOCALLINE_UPDATE_PRICES: "true" });
  const { getPool } = await import("../db.js");
  const pool = getPool();
  pool.pool.config.connectionConfig.socketPath = socket;
  t.after(() => pool.end());
  for (const table of [schema.products, schema.packages, schema.vendors, schema.categories, schema.productPricingProfiles, schema.productSales, schema.productTags, schema.productImages, schema.productMedia, schema.localLineProductMeta, schema.localLinePackageMeta, schema.users, schema.productPriceListMemberships, schema.packagePriceListMemberships, schema.reviews]) {
    const config = getTableConfig(table);
    const columns = config.columns.map(col => `\`${col.name}\` ${col.getSQLType()}${col.notNull ? " NOT NULL" : ""}${col.autoIncrement ? " AUTO_INCREMENT" : ""}${col.primary ? " PRIMARY KEY" : ""}${col.default !== undefined && (typeof col.default !== "object" || col.default === null) ? ` DEFAULT ${pool.escape(col.default)}` : ""}`);
    for (const index of config.indexes.filter(index => index.config.unique)) columns.push(`UNIQUE KEY \`${index.config.name}\` (${index.config.columns.map(col => `\`${col.name}\``).join(",")})`);
    await pool.query(`CREATE TABLE \`${config.name}\` (${columns.join(",")}) ENGINE=InnoDB`);
  }
  await pool.query("INSERT INTO categories (id,name) VALUES (1,'Meat'),(2,'Membership')");
  await pool.query("INSERT INTO vendors (id,name) VALUES (1,'Deck Family Farm')");
  const { ensureProductSyncSchema } = await import("./productSyncSchema.js");
  await ensureProductSyncSchema();
  const service = await import("./productSync.js");
  const { createScheduledPricelistBatch, getActiveScheduledPricelistProductChangeMap } = await import("./scheduledPricelistReleases.js");
  const { prepareLocalLineAction } = await import("./productSyncAdapters.js");
  const remoteProducts = new Map();
  const squareObjects = new Map();
  const requests = [];
  const remoteVendors = [{ id: 101, name: "Deck Family Farm" }, { id: 102, name: "Creamy Cow, LLC" }, { id: 103, name: "Hyland Meats" }, { id: 104, name: "Other Farm" }];
  let failSquare = false, loseCreateResponse = false, failCreateReads = 0, pausePublication = null, dropVendor = false, loseInventoryResponseFor = null, sellAfterInventoryPatchFor = null, inventoryProbe = null, pauseInventoryRead = null;
  let failedDeleteRead = null, loseSquareCheckoutResponse = false;
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const parsed = new URL(url); assert.ok(["localline.test", "square.test"].includes(parsed.hostname), `Unexpected external request: ${parsed.hostname}`);
    const method = options.method || "GET"; const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ path: parsed.pathname, method, body });
    const json = (value, status = 200) => new Response(JSON.stringify(value), { status });
    if (parsed.pathname.endsWith("/token/")) return json({ access: "test" });
    if (parsed.pathname.endsWith("/vendors/")) return json({ results: remoteVendors });
    const vendorMatch = parsed.pathname.match(/\/vendors\/(\d+)\//);
    if (vendorMatch) return json(remoteVendors.find(vendor => vendor.id === Number(vendorMatch[1])) || {}, remoteVendors.some(vendor => vendor.id === Number(vendorMatch[1])) ? 200 : 404);
    if (parsed.pathname.endsWith("/product-units/")) return json({ results: [{ id: 1, name: "Each", abbrieviation: "ea", unit_type: "item" }] });
    if (parsed.pathname.endsWith("/products/") && method === "POST") {
      if (loseCreateResponse) throw new Error("Lost create response");
      const id = 99000 + requests.length;
      const remote = { ...body, id, inventory: body.set_inventory, packages: body.packages.map((pkg, i) => ({ ...pkg, id: id + i + 100, price_list_entries: [{ id: id + i + 200, product_price_list_entry: id + i + 200, price_list: 1, adjustment_type: 2, adjustment_value: 0, on_sale: false, on_sale_toggle: false, calculated_value: pkg.unit_price, strikethrough_display_value: null, max_units_per_order: null }] })) };
      remoteProducts.set(id, remote);
      return json(remote);
    }
    const productMatch = parsed.pathname.match(/\/products\/(\d+)\//);
    if (productMatch) {
      const id = Number(productMatch[1]); const remote = remoteProducts.get(id);
      if (method === "GET" && id === failedDeleteRead && !remote) throw new Error("Cannot verify the deletion yet");
      if (!remote) return json({ error: "missing" }, 404);
      if (method === "DELETE") {
        remoteProducts.delete(id);
        if (id === failedDeleteRead) throw new Error("Lost deletion response");
        return new Response(null, { status: 204 });
      }
      if(method==='GET' && pauseInventoryRead?.id===id){const pause=pauseInventoryRead;pauseInventoryRead=null;const snapshot=structuredClone(remote);pause.entered();await pause.wait;return json(snapshot);}
      if(method==='GET' && inventoryProbe?.ids.has(id)){const probe=inventoryProbe;probe.active++;probe.max=Math.max(probe.max,probe.active);await new Promise(resolve=>setTimeout(resolve,40));probe.active--;}
      if (method === "GET" && id > 99000 && failCreateReads > 0) { failCreateReads -= 1; throw new Error("Interrupted after confirmed creation"); }
      if (method === "PATCH") {
        if (pausePublication?.id === id) { pausePublication.entered(); await pausePublication.wait; }
        const packageInventoryPatch=body.packages?.some(p=>Object.hasOwn(p,'set_inventory'));
        const mergedPackages=packageInventoryPatch?body.packages.map(p=>({...remote.packages.find(old=>old.id===p.id),...p,...(Object.hasOwn(p,'set_inventory')?{current_inventory:p.set_inventory}:{})})):body.packages;
        Object.assign(remote, body);if(mergedPackages)remote.packages=mergedPackages;
        if (Object.hasOwn(body, "set_inventory")) remote.inventory = body.set_inventory;
        if (dropVendor && Object.hasOwn(body, "vendor")) remote.vendor = null;
        if(sellAfterInventoryPatchFor===id){sellAfterInventoryPatchFor=null;remote.inventory-=1;}
        if(loseInventoryResponseFor===id){loseInventoryResponseFor=null;throw new Error('Lost inventory response');}
      }
      return json(remote);
    }
    if (parsed.pathname === "/v2/catalog/list") return json({ objects: [...squareObjects.values()].filter(obj => obj.type === parsed.searchParams.get('types')) });
    if (parsed.pathname.endsWith("/batch-retrieve")) return json({ objects: body.object_ids.map(id => squareObjects.get(id)).filter(Boolean) });
    if (parsed.pathname.endsWith("/batch-upsert")) {
      if (failSquare) throw new Error("Temporary Square outage");
      for (const object of body.batches[0].objects) {
        const updated = { ...object, version: object.version + 1 };
        squareObjects.set(object.id, updated);
        if (object.type === "ITEM") {
          for (const child of updated.item_data.variations) squareObjects.set(child.id, child);
          if (loseSquareCheckoutResponse) {
            loseSquareCheckoutResponse = false;
            throw new Error("Lost checkout update response");
          }
        }
        const parent = squareObjects.get(object.item_variation_data?.item_id);
        if (parent) parent.item_data.variations = parent.item_data.variations.map(v => v.id === object.id ? updated : v);
      }
      return json({ objects: body.batches[0].objects.map(object => squareObjects.get(object.id)) });
    }
    throw new Error(`Unhandled mock path ${parsed.pathname}`);
  });
  async function product(id, linked = true) {
    await pool.query("INSERT INTO products (id,name,vendor_id,category_id,visible,track_inventory,inventory,is_deleted) VALUES (?, ?, 1,1,1,1,20,0)", [id, `Product ${id}`]);
    await pool.query("INSERT INTO packages (id,product_id,name,price,unit,num_of_items,visible,track_inventory,inventory) VALUES (?,?,'ea',10,'ea',1,1,0,0)", [id * 10, id]);
    await pool.query("INSERT INTO product_pricing_profiles (product_id,unit_of_measure,source_unit_price,source_multiplier,on_sale,sale_discount) VALUES (?,'each',10,1,0,0)", [id]);
    await pool.query("INSERT INTO product_sales (product_id,on_sale,sale_discount) VALUES (?,0,0)", [id]);
    if (linked) {
      await pool.query("INSERT INTO local_line_product_meta (product_id,local_line_product_id) VALUES (?,?)", [id, id + 1000]);
      await pool.query("INSERT INTO local_line_package_meta (product_id,package_id,local_line_package_id) VALUES (?,?,?)", [id, id * 10, id + 2000]);
      remoteProducts.set(id + 1000, { id: id + 1000, vendor: 101, name: `Product ${id}`, description: "", visible: true, track_inventory: true, inventory: 20, package_codes_enabled: true,
        packages: [{ id: id + 2000, name: "ea", unit_price: 8, package_price: 8, package_unit_price: 8, inventory_per_unit: 1,
          price_list_entries: [{ id: id + 3000, product_price_list_entry: id + 3000, price_list: 1, adjustment_type: 2, adjustment_value: 0, on_sale: false, on_sale_toggle: false, calculated_value: 8, strikethrough_display_value: null, max_units_per_order: null, adjustment: true }] }] });
    } else await pool.query("INSERT INTO local_line_product_meta (product_id,local_line_product_id) VALUES (?,0)", [id]);
    const variation = { id: `V${id}`, type: "ITEM_VARIATION", version: 1, item_variation_data: { item_id: `I${id}`, name: "ea", pricing_type: "FIXED_PRICING", price_money: { amount: 1100, currency: "USD" } } };
    const item = { id: `I${id}`, type: "ITEM", version: 1, item_data: { name: `Product ${id}`, variations: [variation] } };
    squareObjects.set(item.id, item); squareObjects.set(variation.id, variation);
    await pool.query("INSERT INTO square_variation_links (product_id,package_id,square_item_id,square_variation_id,approved_at) VALUES (?,?,?,?,UTC_TIMESTAMP())", [id,id*10,item.id,variation.id]);
  }
  const user = { userId: 1, adminRoles: ["admin"] };
  async function audit(ids, staged = [], options = {}) {
    const started = await service.createProductSyncAudit({ platforms: ["localline", "square"], productIds: ids, staged, ...options }, user);
    let result;
    for (let attempt = 0; attempt < 300; attempt++) {
      result = await service.getProductSyncAudit(started.id);
      if (result.status !== "running") break;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(result.status, "completed", JSON.stringify(result));
    return { audit: result, ...(await service.listProductSyncActions(started.id, { status: "changed" })) };
  }
  await product(1);
  const first = await audit([1], [{ productId: 1, changes: { visible: 0, onSale: 1, saleDiscount: 0.1 } }]);
  assert.equal(first.rows.length, 2, JSON.stringify(await service.listProductSyncActions(first.audit.id, {})));
  assert.equal(first.audit.options.auditedProductCount, 1);
  assert.equal(first.audit.overview.find(row => row.platform === "square").changedProducts, 1);
  assert.equal(requests.filter(request => request.method === "PATCH" || request.path.endsWith("/batch-upsert")).length, 0, "Audits cannot publish");
  const [[before]] = await pool.query("SELECT inventory FROM products WHERE id=1"); assert.equal(before.inventory, 20);
  await assert.rejects(service.createProductSyncRelease({ auditId: first.audit.id, actionIds: first.rows.map(row => row.id) }, { adminRoles: ["square_push"] }), /Push permission/);
  await assert.rejects(service.createProductSyncRelease({ auditId: first.audit.id, actionIds: [99999] }, user), /belong/);
  const created = await service.createProductSyncRelease({ auditId: first.audit.id, actionIds: first.rows.map(row => row.id), name: "Both platforms" }, user);
  const duplicate = await audit([1], [], { platforms: ['localline'] });
  await assert.rejects(service.createProductSyncRelease({ auditId: duplicate.audit.id, actionIds: duplicate.rows.map(row => row.id) }, user), error => {
    assert.equal(error.status, 409);
    assert.equal(error.syncConflict.releaseId, created.id);
    assert.equal(error.syncConflict.status, 'scheduled');
    assert.match(error.message, new RegExp('release #' + created.id));
    return true;
  });
  assert.equal((await service.listProductSyncActions(first.audit.id, {status:"changed"})).productCount, 0, "Approved changes leave the awaiting-approval view");
  assert.equal((await service.listProductSyncActions(first.audit.id, {status:"all"})).productCount, 1, "All results preserve released products");
  assert.ok((await service.getProductSyncAudit(first.audit.id)).overview.every(row => row.changedProducts===0));
  await assert.rejects(service.createProductSyncRelease({ auditId: first.audit.id, actionIds: first.rows.map(row => row.id) }, user), /unreleased/);
  failSquare = true;
  let release = await service.runProductSyncRelease(created.id, { user, allowFuture: true });
  assert.equal(release.status, "partial", JSON.stringify(release.actions.map(a => ({ status: a.status, message: a.message }))));
  assert.equal(release.actions.find(a => a.platform === "localline").status, "completed");
  const [[staged]] = await pool.query("SELECT inventory FROM products WHERE id=1"); assert.equal(staged.inventory, 20);
  const llWrites = requests.filter(request => request.method === "PATCH").length;
  failSquare = false;
  release = await service.runProductSyncRelease(created.id, { user, allowFuture: true });
  assert.equal(release.status, "completed", JSON.stringify(release.actions.map(a => ({ status: a.status, message: a.message }))));
  assert.equal(requests.filter(request => request.method === "PATCH").length, llWrites);
  assert.equal(squareObjects.get("V1").item_variation_data.price_money.amount, 900);
  await assert.rejects(service.cancelProductSyncRelease(created.id, user), /Only unstarted/);
  const state = await service.productSyncStatus(); assert.ok(state.platforms.every(platform => platform.lastPush));

  await product(2); await product(3);
  const drift = await audit([2,3]);
  const future = new Date(Math.ceil((Date.now()+7200000)/3600000)*3600000).toISOString();
  const heldRelease = await service.createProductSyncRelease({ auditId: drift.audit.id, actionIds: drift.rows.map(row => row.id), scheduledAt: future }, user);
  await pool.query("UPDATE product_pricing_profiles SET source_unit_price=99 WHERE product_id=2");
  squareObjects.get("V3").item_variation_data.price_money.amount = 1200;
  const held = await service.runProductSyncRelease(heldRelease.id, { user, allowFuture: true });
  assert.equal(held.actions.filter(a => a.productId===2 && a.status==="held").length, 2);
  assert.equal(held.actions.find(a => a.productId===3 && a.platform==="square").status, "held");
  assert.equal(held.actions.find(a => a.productId===3 && a.platform==="localline").status, "completed");

  await product(4);
  const links = await audit([4]);
  const linkRelease = await service.createProductSyncRelease({ auditId: links.audit.id, actionIds: links.rows.filter(a=>a.platform==="square").map(a=>a.id) }, user);
  await pool.query("DELETE FROM square_variation_links WHERE product_id=4");
  const changedLink = await service.runProductSyncRelease(linkRelease.id, { user, allowFuture: true });
  assert.equal(changedLink.actions[0].status,"held");

  await product(5, false);
  const createAudit = await audit([5]);
  const createRelease = await service.createProductSyncRelease({ auditId: createAudit.audit.id, actionIds: createAudit.rows.filter(a=>a.platform==="localline").map(a=>a.id) }, user);
  const newProduct = await service.runProductSyncRelease(createRelease.id, { user, allowFuture: true });
  assert.equal(newProduct.status, "completed", JSON.stringify(newProduct.actions.map(a=>({status:a.status,message:a.message}))));
  assert.ok(newProduct.actions[0].checkpoint.remoteId);

  await product(6, false);
  const uncertainAudit = await audit([6]);
  const uncertainRelease = await service.createProductSyncRelease({ auditId: uncertainAudit.audit.id, actionIds: uncertainAudit.rows.filter(a=>a.platform==="localline").map(a=>a.id) }, user);
  loseCreateResponse = true;
  await service.runProductSyncRelease(uncertainRelease.id, { user, allowFuture: true });
  const attempts = requests.filter(r=>r.method==="POST" && r.path.endsWith("/products/")).length;
  loseCreateResponse = false;
  const uncertain = await service.runProductSyncRelease(uncertainRelease.id, { user, allowFuture: true });
  assert.equal(uncertain.status,"held");
  assert.equal(requests.filter(r=>r.method==="POST" && r.path.endsWith("/products/")).length, attempts);
  await assert.rejects(prepareLocalLineAction({ id:6,name:"Product 6" }), /reconciliation/);

  await product(7);
  const cancelAudit = await audit([7]);
  const cancelRelease = await service.createProductSyncRelease({ auditId:cancelAudit.audit.id, actionIds:cancelAudit.rows.map(a=>a.id), scheduledAt:future },user);
  await service.cancelProductSyncRelease(cancelRelease.id,user);
  await assert.rejects(service.runProductSyncRelease(cancelRelease.id,{user,allowFuture:true}),/cancelled/);
  const legacy = await createScheduledPricelistBatch({ name:"Existing Local Line release", scheduledAt:future, rows:[{productId:7, changes:{inventory:10}}] });
  const history = await service.listProductSyncReleases();
  assert.ok(history.legacy.some(item=>item.id===legacy.id));
  assert.ok(history.releases.some(item=>item.id===created.id));

  await product(8, false);
  const restartAudit = await audit([8]);
  const restartRelease = await service.createProductSyncRelease({ auditId: restartAudit.audit.id, actionIds: restartAudit.rows.filter(a=>a.platform==="localline").map(a=>a.id) }, user);
  failCreateReads = 2;
  const interrupted = await service.runProductSyncRelease(restartRelease.id,{user,allowFuture:true});
  assert.equal(interrupted.status,"failed");
  assert.ok(interrupted.actions[0].checkpoint.remoteId);
  const createCount = requests.filter(r=>r.method==="POST"&&r.path.endsWith("/products/")).length;
  const resumed = await service.runProductSyncRelease(restartRelease.id,{user,allowFuture:true});
  assert.equal(resumed.status,"completed", JSON.stringify(resumed.actions.map(a=>({status:a.status,message:a.message}))));
  assert.equal(requests.filter(r=>r.method==="POST"&&r.path.endsWith("/products/")).length,createCount);

  await product(9);
  const { readIncomingSnapshot, applyIncomingAction } = await import("./productSyncIncoming.js");
  const { fingerprint } = await import("./productSyncCore.js");
  const proposals = [
    {action:"update-store-product-from-localline",productId:9,localLineProductId:1009,changes:{name:{from:"Product 9",to:"Renamed product"}}},
    {action:"update-store-package-from-localline",productId:9,packageId:90,localLineProductId:1009,changes:{name:{from:"ea",to:"Each"}}}
  ];
  const incoming = [];
  for (const proposal of proposals) {
    const action={kind:proposal.action,productId:proposal.productId,proposal,proposalHash:fingerprint(proposal),localBefore:await readIncomingSnapshot(proposal)};
    const [inserted] = await pool.query("INSERT INTO product_sync_actions (audit_id,product_id,product_name,platform,direction,status,data_json) VALUES (?,9,'Product 9','localline','incoming','changed',?)",[restartAudit.audit.id,JSON.stringify(action)]);
    incoming.push({...action,id:Number(inserted.insertId)});
  }
  const { saveProductFarmStock } = await import('./productFarmStock.js');
  await saveProductFarmStock(9, { stockOnFarmLbs: 12.125, expectedRevision: 0 }, user);
  const connection = await pool.getConnection();
  try {
    for (const action of incoming) assert.equal((await applyIncomingAction(action,new Set([action.proposalHash]),connection)).status,"applied");
    const [[row]] = await pool.query("SELECT name, stock_on_farm, stock_on_farm_lbs FROM products WHERE id=9"); assert.equal(row.name,"Renamed product");
    assert.equal(row.stock_on_farm, 1, 'Incoming repairs preserve local farm availability, including changes since the audit');
    assert.equal(Number(row.stock_on_farm_lbs), 12.125, 'Incoming repairs preserve local farm pounds');
    const [[pkg]] = await pool.query("SELECT name, price FROM packages WHERE id=90"); assert.equal(pkg.name,"Each"); assert.equal(Number(pkg.price),10);
    const stale = await applyIncomingAction(incoming[0],new Set([incoming[0].proposalHash]),connection);
    assert.equal(stale.status,"held","Reapplying stale incoming snapshots is held");
  } finally {connection.release();}

  assert.ok((await getActiveScheduledPricelistProductChangeMap()).has(2));
  const reviewed = await service.reviewProductSyncRelease(heldRelease.id,user);
  assert.equal((await getActiveScheduledPricelistProductChangeMap()).has(2),false,"Superseded actions must release incoming field protection");
  for (let attempt=0; attempt<300; attempt++) {
    if ((await service.getProductSyncAudit(reviewed.id)).status!=="running") break;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  // Full stored audits paginate by product without splitting platform rows or returning samples.
  for (let id=10; id<45; id++) await product(id);
  const many = await audit(Array.from({length:35},(_,i)=>i+10));
  assert.equal(many.productCount,35); assert.equal(many.rows.length,60);
  const page2 = await service.listProductSyncActions(many.audit.id,{status:"changed",page:2}); assert.equal(page2.rows.length,10);
  const selected = await service.listProductSyncActions(many.audit.id,{status:"changed"},true,["square_push"]); assert.equal(selected.ids.length,35);
  // The same vendor scope governs both destinations, including new local-only products.
  await pool.query("INSERT INTO vendors (id,name) VALUES (2,'Creamy Cow, LLC'),(3,'Hyland Meats'),(4,'Other Farm')");
  for (const id of [100, 101, 102, 103]) await product(id, false);
  await pool.query("UPDATE products SET vendor_id=2 WHERE id=100");
  await pool.query("UPDATE products SET vendor_id=3 WHERE id=101");
  await pool.query("UPDATE products SET vendor_id=4 WHERE id=102");
  await pool.query("UPDATE products SET category_id=2 WHERE id=103");
  await pool.query("DELETE FROM product_pricing_profiles WHERE product_id=102");
  const pending = await service.pendingProductSync();
  assert.ok(pending.rows.some(row => row.productId===100 && row.kind==="create"));
  assert.ok(pending.rows.some(row => row.productId===101 && row.kind==="create"));
  assert.ok(!pending.rows.some(row => [102,103].includes(row.productId)));
  assert.ok((await service.pendingProductSync({vendorGroup:"all"})).rows.some(row => row.productId===102), "New standard products need no pricing profile to be pending");
  const scoped = await audit([100,101,102,103]);
  assert.deepEqual([...new Set(scoped.rows.map(row => row.productId))].sort(), [100,101]);
  assert.equal(scoped.rows.length,4, "Creamy Cow and Hyland are audited on both platforms");
  const requestCount = requests.length;
  const emptyScope = await audit([102]);
  assert.equal(emptyScope.productCount,0);
  assert.equal(requests.length,requestCount, "An empty vendor intersection cannot audit all Square products");
  assert.equal((await audit([102],[],{vendorGroup:"all"})).rows.length,2);
  // Nine pending products must stay nine across destinations even with multiple Square packages.
  const pendingIds = Array.from({length:9}, (_,i) => 110+i);
  for (const id of pendingIds) await product(id);
  await pool.query("INSERT INTO packages (id,product_id,name,price,unit,num_of_items,visible,track_inventory,inventory) VALUES (1101,110,'large',10,'ea',1,1,0,0)");
  await pool.query("INSERT INTO local_line_package_meta (product_id,package_id,local_line_package_id) VALUES (110,1101,50000)");
  remoteProducts.get(1110).packages.push({...structuredClone(remoteProducts.get(1110).packages[0]), id:50000, name:"large"});
  const extraVariation = structuredClone(squareObjects.get("V110"));
  extraVariation.id="V110large"; extraVariation.item_variation_data.name="large";
  squareObjects.set(extraVariation.id,extraVariation); squareObjects.get("I110").item_data.variations.push(extraVariation);
  await pool.query("INSERT INTO square_variation_links (product_id,package_id,square_item_id,square_variation_id,approved_at) VALUES (110,1101,'I110','V110large',UTC_TIMESTAMP())");
  squareObjects.get("V118").item_variation_data.price_money.amount=1000;
  const nine = await audit(pendingIds,[],{productScope:"pending"});
  assert.equal(nine.audit.options.productScope,"pending");
  assert.equal(nine.audit.options.auditedProductCount,9);
  assert.equal(nine.productCount,9); assert.equal(nine.total,18);
  assert.deepEqual(nine.platformCounts,[{platform:"localline",productCount:9,updateCount:9},{platform:"square",productCount:8,updateCount:9}]);
  assert.ok(nine.rows.every(row => pendingIds.includes(row.productId)), "Unrelated pending catalog products stay outside the audit");
  const squareOverview=nine.audit.overview.find(row=>row.platform==="square");
  assert.equal(squareOverview.productCount,9); assert.equal(squareOverview.changedProducts,8); assert.equal(squareOverview.syncedProducts,1);
  const squareResults=await service.listProductSyncActions(nine.audit.id,{direction:"outgoing",platform:"square",status:"changed",pageSize:1});
  assert.equal(squareResults.productCount,8); assert.equal(squareResults.total,9);
  assert.equal(squareResults.rows.length,2,"Packages stay grouped while totals cover every page");
  await assert.rejects(service.createProductSyncAudit({platforms:["localline","square"],productScope:"pending",productIds:[]},user),/no products/);
  // A slow destination must not hold the approval response or hide durable progress.
  await product(120); await product(121);
  const asyncAudit = await audit([120,121]);
  const approval = await service.createProductSyncRelease({auditId:asyncAudit.audit.id, actionIds:asyncAudit.rows.filter(row=>row.productId===120).map(row=>row.id)},user);
  const nextApproval = await service.createProductSyncRelease({auditId:asyncAudit.audit.id, actionIds:asyncAudit.rows.filter(row=>row.productId===121).map(row=>row.id)},user);
  await assert.rejects(service.queueProductSyncRelease(approval.id,{adminRoles:["square_push"]}),/Push permission/);
  let resume, entered;
  const entry = new Promise(resolve => { entered=resolve; });
  pausePublication={id:1120,entered,wait:new Promise(resolve=>{resume=resolve;})};
  failSquare=true;
  const receipt=await service.queueProductSyncRelease(approval.id,user);
  assert.ok(["queued","running"].includes(receipt.status));
  await entry;
  const progress=await service.getProductSyncReleaseProgress(approval.id);
  assert.equal(progress.status,"running");
  assert.ok(progress.actions.some(row=>row.status==="working" && row.message.includes("Applying")));
  assert.ok(progress.actions.every(row=>!Object.hasOwn(row,"payload")&&!Object.hasOwn(row,"localBefore")),"Progress responses omit frozen payloads");
  assert.ok((await service.activeProductSyncReleases()).releases.some(row=>row.id===approval.id));
  const queued=await service.queueProductSyncRelease(nextApproval.id,user);
  assert.equal(queued.status,"queued","Another release keeps its receipt while waiting for the shared execution lock");
  await service.queueProductSyncRelease(approval.id,user); // Duplicate start/poll must not publish twice.
  resume(); pausePublication=null;
  async function waitForRelease(id) {
    for (let i=0;i<600;i++) {
      const result=await service.getProductSyncReleaseProgress(id);
      if (!["queued","running"].includes(result.status)) return result;
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert.fail("Background release did not finish");
  }
  const partial=await waitForRelease(approval.id);
  assert.equal(partial.status,"partial"); assert.ok(partial.finishedAt);
  failSquare=false;
  await service.queueProductSyncRelease(approval.id,user);
  assert.equal((await waitForRelease(approval.id)).status,"completed");
  assert.equal((await waitForRelease(nextApproval.id)).status,"completed");
  assert.equal(requests.filter(row=>row.path.endsWith('/products/1120/')&&row.method==='PATCH').length,1,"Retries and status polling never resend the confirmed Local Line change");
  const {refreshFullFarmInventory,saveInventoryToLocalLine,saveInventoryBatch}=await import('./inventorySync.js');
  const {inventoryOperationsPreflight,migrateInventoryOperationsSchema,assertInventoryOperationsSchema}=await import('./inventoryOperationsSchema.js');
  const migrationConnection=await pool.getConnection();
  try {
    const beforeTables=(await migrationConnection.query('SHOW TABLES'))[0].map(row=>Object.values(row)[0]);
    assert.equal((await inventoryOperationsPreflight(migrationConnection)).exists,false);
    await assert.rejects(assertInventoryOperationsSchema(migrationConnection),{status:503});
    assert.equal((await migrateInventoryOperationsSchema(migrationConnection)).created,true);
    assert.equal((await migrateInventoryOperationsSchema(migrationConnection)).created,false);
    const added=(await migrationConnection.query('SHOW TABLES'))[0].map(row=>Object.values(row)[0]).filter(name=>!beforeTables.includes(name));
    assert.deepEqual(added,['local_line_inventory_operations'],'Scoped migration creates only inventory receipts');
  }finally{migrationConnection.release();}
  const inventoryUser = { userId: 1, adminRoles: ["inventory_admin"] };
  await product(130);
  await pool.query("UPDATE product_pricing_profiles SET remote_sync_status='synced', updated_at='2026-01-01', remote_synced_at='2026-01-02' WHERE product_id=130");
  const [[profileBefore]]=await pool.query("SELECT * FROM product_pricing_profiles WHERE product_id=130");
  const [[saleBefore]]=await pool.query("SELECT * FROM product_sales WHERE product_id=130");
  const pricingAudit=await audit([130]);
  const llPriceAction=pricingAudit.rows.find(row=>row.platform==='localline');
  assert.equal(llPriceAction.includeInventory,false);
  assert.equal(llPriceAction.includeVisibility,false);
  assert.ok(!Object.hasOwn(llPriceAction.payload,'set_inventory'));
  assert.ok(!Object.hasOwn(llPriceAction.payload,'track_inventory'));
  assert.ok(!Object.hasOwn(llPriceAction.payload,'visible'));
  const startRequests=requests.length;
  await saveProductFarmStock(130, { stockOnFarmLbs: 18.5, expectedRevision: 0 }, inventoryUser);
  assert.equal(requests.length, startRequests, 'Farm-only saves never contact remote services');
  await assert.rejects(saveInventoryToLocalLine(130,{inventory:7},inventoryUser),{status:428});
  const inventoryResult=await saveInventoryToLocalLine(130,{trackInventory:1,visible:0},inventoryUser);
  assert.equal(inventoryResult.localLineUpdate,true);
  const inventoryRequests=requests.slice(startRequests);
  assert.deepEqual(inventoryRequests.filter(row=>row.method==='PATCH').map(row=>row.body),[{track_inventory:true,visible:false}]);
  assert.ok(!inventoryRequests.some(row=>row.path.includes('/v2/catalog/')),"Inventory never contacts Square");
  const [[inventoryAfter]]=await pool.query("SELECT inventory, track_inventory, visible FROM products WHERE id=130");
  assert.deepEqual(inventoryAfter,{inventory:20,track_inventory:1,visible:0});
  const [[profileAfter]]=await pool.query("SELECT * FROM product_pricing_profiles WHERE product_id=130");
  const [[saleAfter]]=await pool.query("SELECT * FROM product_sales WHERE product_id=130");
  assert.deepEqual(profileAfter,profileBefore);assert.deepEqual(saleAfter,saleBefore);
  assert.equal((await service.pendingProductSync()).rows.some(row=>row.productId===130),false,"Inventory success does not create pending Product Sync work");
  loseInventoryResponseFor=1130;
  await assert.rejects(saveInventoryToLocalLine(130,{visible:1},inventoryUser),/Lost inventory response/);
  const uncertainVisibilityWrites=requests.filter(row=>row.method==='PATCH').length;
  await assert.rejects(saveInventoryToLocalLine(130,{visible:0},inventoryUser),/earlier inventory publication/);
  await saveInventoryToLocalLine(130,{visible:1},inventoryUser);
  assert.equal(requests.filter(row=>row.method==='PATCH').length,uncertainVisibilityWrites,'Lost-response visibility retries confirm without another PATCH');
  assert.equal((await pool.query("SELECT COUNT(*) n FROM local_line_inventory_operations WHERE product_id=130 AND status='attempted'"))[0][0].n,0);
  await saveInventoryToLocalLine(130,{visible:0},inventoryUser);
  const priceRelease=await service.createProductSyncRelease({auditId:pricingAudit.audit.id,actionIds:pricingAudit.rows.map(row => row.id)},user);
  assert.equal((await service.runProductSyncRelease(priceRelease.id,{user,allowFuture:true})).status,'completed',"An ordinary pricing approval survives an independent inventory update");
  const [[farmAfterRelease]] = await pool.query('SELECT stock_on_farm, stock_on_farm_lbs FROM products WHERE id=130');
  assert.equal(farmAfterRelease.stock_on_farm, 1, 'Local Line and Square approvals survive farm-only changes and preserve the flag');
  assert.equal(Number(farmAfterRelease.stock_on_farm_lbs), 18.5, 'Pricing releases preserve the physical farm count');
  assert.equal(remoteProducts.get(1130).inventory,20,"Product Sync must not overwrite inventory");
  assert.equal(remoteProducts.get(1130).visible,false,"An unrelated pricing release must not overwrite visibility");
  remoteProducts.get(1130).inventory=3;
  const beforeConflict=requests.filter(r=>r.method==='PATCH').length;
  await assert.rejects(saveInventoryToLocalLine(130,{inventory:8},inventoryUser,{inventory:7,trackInventory:true}),{status:409});
  assert.equal(requests.filter(r=>r.method==='PATCH').length,beforeConflict,'stale stock never sends a PATCH');
  assert.equal((await pool.query('SELECT inventory FROM products WHERE id=130'))[0][0].inventory,20);
  remoteProducts.get(1130).inventory=2;
  const fresh=await refreshFullFarmInventory([130]);assert.equal(fresh.rows[0].inventory,2);
  assert.equal(requests.filter(r=>r.method==='PATCH').length,beforeConflict,'refresh only reads the channel');
  await pool.query("UPDATE product_pricing_profiles SET remote_sync_status='pending' WHERE product_id=130");
  await assert.rejects(saveInventoryToLocalLine(130,{inventory:6},inventoryUser),{status:428});
  await saveInventoryToLocalLine(130,{visible:1},inventoryUser);
  assert.equal(remoteProducts.get(1130).visible,true);
  assert.equal((await service.pendingProductSync()).rows.some(row=>row.productId===130),true,"Inventory does not clear pending pricing changes");
  await assert.rejects(saveInventoryToLocalLine(130,{inventory:4},{adminRoles:['pricing_admin']}), {status:403});
  await assert.rejects(saveInventoryToLocalLine(130,{inventory:4},{adminRoles:['localline_push']}), {status:403});
  await assert.rejects(saveInventoryToLocalLine(130,{inventory:4,onSale:0},inventoryUser),/stock, inventory tracking, and visibility only/);
  await product(131,false);
  await assert.rejects(saveInventoryToLocalLine(131,{visible:1},user),/Create and link/);
  remoteProducts.delete(1130);
  await assert.rejects(saveInventoryToLocalLine(130,{visible:0},user),/GET failed/);
  const [[unchangedInventory]]=await pool.query("SELECT inventory FROM products WHERE id=130");
  assert.equal(unchangedInventory.inventory,2,"A failed remote update preserves the previously confirmed local inventory");

  await product(132);
  const packageRemote=remoteProducts.get(1132);packageRemote.inventory_type='package';packageRemote.inventory=0;packageRemote.track_inventory=true;packageRemote.packages[0].current_inventory=9;
  packageRemote.packages.push({id:99932,name:'Second package',current_inventory:7,unit_price:23});
  const pkgLocal=(await pool.query('SELECT package_id AS id FROM local_line_package_meta WHERE product_id=132'))[0][0].id;
  const refreshedPackage=(await refreshFullFarmInventory([132])).rows[0];
  assert.equal(refreshedPackage.inventory,null);assert.equal(refreshedPackage.packages[0].inventory,9);
  assert.equal((await pool.query('SELECT inventory FROM packages WHERE id=?',[pkgLocal]))[0][0].inventory,9);
  const packageResult=await saveInventoryToLocalLine(132,{packageInventory:[{packageId:pkgLocal,inventory:5}]},inventoryUser,refreshedPackage);
  assert.equal(packageResult.currentInventory.packages[0].inventory,5);
  assert.equal(packageRemote.packages[1].current_inventory,7,'Sibling stock is preserved');
  const packageWrites=requests.filter(r=>r.method==='PATCH').length;
  packageRemote.packages[0].current_inventory=4; // A sale after the confirmed save.
  const replay=await saveInventoryToLocalLine(132,{packageInventory:[{packageId:pkgLocal,inventory:5}]},inventoryUser,refreshedPackage);
  assert.equal(replay.replayed,true);
  assert.equal(replay.currentInventory.packages[0].inventory,4);
  assert.equal(requests.filter(r=>r.method==='PATCH').length,packageWrites,'A confirmed retry never overwrites a subsequent sale');
  await product(133);
  remoteProducts.get(1133).track_inventory=true;
  const baseline=(await refreshFullFarmInventory([133])).rows[0];
  const saved=await saveInventoryToLocalLine(133,{inventory:6},inventoryUser,baseline);
  assert.equal(saved.currentInventory.inventory,6);
  assert.equal((await pool.query('SELECT inventory FROM products WHERE id=133'))[0][0].inventory,6);
  const nextBaseline=(await refreshFullFarmInventory([133])).rows[0];
  loseInventoryResponseFor=1133;
  await assert.rejects(saveInventoryToLocalLine(133,{inventory:8},inventoryUser,nextBaseline),/Lost inventory response/);
  const uncertainWrites=requests.filter(r=>r.method==='PATCH').length;
  await assert.rejects(saveInventoryToLocalLine(133,{inventory:8},inventoryUser,nextBaseline),/uncertain outcome/);
  remoteProducts.get(1133).inventory=7;
  const latestBaseline=(await refreshFullFarmInventory([133])).rows[0];
  await assert.rejects(saveInventoryToLocalLine(133,{inventory:9},inventoryUser,latestBaseline),/uncertain outcome/);
  assert.equal(requests.filter(r=>r.method==='PATCH').length,uncertainWrites,'No replacement PATCH after uncertain stock writes');

  await product(134);
  remoteProducts.get(1134).track_inventory=true;
  const concurrentBaseline=(await refreshFullFarmInventory([134])).rows[0];
  const competing=await Promise.allSettled([
    saveInventoryToLocalLine(134,{inventory:6},inventoryUser,concurrentBaseline),
    saveInventoryToLocalLine(134,{inventory:7},inventoryUser,concurrentBaseline)
  ]);
  assert.equal(competing.filter(r=>r.status==='fulfilled').length,1,'CSA quantity saves are serialized');
  assert.equal(competing.find(r=>r.status==='rejected').reason.status,409);
  const postSaleBaseline=(await refreshFullFarmInventory([134])).rows[0];
  sellAfterInventoryPatchFor=1134;
  await assert.rejects(saveInventoryToLocalLine(134,{inventory:10},inventoryUser,postSaleBaseline),/did not confirm/);
  const postSaleWrites=requests.filter(r=>r.method==='PATCH').length;
  await assert.rejects(saveInventoryToLocalLine(134,{inventory:10},inventoryUser,postSaleBaseline),/uncertain outcome/);
  assert.equal(requests.filter(r=>r.method==='PATCH').length,postSaleWrites,'Read-back mismatch holds instead of overwriting a sale');

  for(const id of [135,136,137]){await product(id);remoteProducts.get(id+1000).track_inventory=true;}
  let requestStart=requests.length;
  const batchBaselines=(await refreshFullFarmInventory([135,136,137])).rows;
  assert.equal(requests.slice(requestStart).filter(r=>r.path.endsWith('/vendors/')).length,1,'Refresh shares vendor verification across the batch');
  inventoryProbe={ids:new Set([1135,1136,1137]),active:0,max:0};
  requestStart=requests.length;
  const batchItems=batchBaselines.map(row=>({productId:row.productId,changes:{inventory:8},expectedInventory:row}));
  const batchResult=await saveInventoryBatch(batchItems,inventoryUser);
  assert.equal(batchResult.rows.filter(r=>r.ok).length,3);
  assert.ok(inventoryProbe.max>=2,'Different products overlap remote reads instead of serializing on shared vendor/category rows');
  inventoryProbe=null;
  assert.equal(requests.slice(requestStart).filter(r=>r.path.endsWith('/vendors/')).length,1,'One live vendor list per save batch');
  assert.equal(requests.slice(requestStart).filter(r=>r.method==='PATCH').length,3,'Each product receives exactly one PATCH');
  const freshBatch=(await refreshFullFarmInventory([135,136,137])).rows;
  remoteProducts.get(1136).inventory=7;
  const mixed=await saveInventoryBatch(freshBatch.map(row=>({productId:row.productId,changes:{inventory:9},expectedInventory:row})),inventoryUser);
  assert.deepEqual(mixed.rows.map(r=>[r.productId,r.ok]).sort((a,b)=>a[0]-b[0]),[[135,true],[136,false],[137,true]]);
  assert.equal(mixed.rows.find(r=>r.productId===136).inventoryConflict.inventory,7);
  const beforeBatchRetry=requests.filter(r=>r.method==='PATCH').length;
  await saveInventoryBatch(freshBatch.map(row=>({productId:row.productId,changes:{inventory:9},expectedInventory:row})),inventoryUser);
  assert.equal(requests.filter(r=>r.method==='PATCH').length,beforeBatchRetry,'Confirmed members of a partially failed batch never resend');
  await assert.rejects(saveInventoryBatch([batchItems[0],batchItems[0]],inventoryUser),/unique product IDs/);
  await assert.rejects(saveInventoryBatch(batchItems,{adminRoles:['pricing_admin']}),{status:403});

  await product(138);remoteProducts.get(1138).track_inventory=true;
  const refreshBaseline=(await refreshFullFarmInventory([138])).rows[0];
  let readEntered,resumeRead;
  const readStarted=new Promise(resolve=>{readEntered=resolve;});
  const readWait=new Promise(resolve=>{resumeRead=resolve;});
  pauseInventoryRead={id:1138,entered:readEntered,wait:readWait};
  const delayedRefresh=refreshFullFarmInventory([138]);
  await readStarted;
  let timeout;
  try {
    const result=await Promise.race([
      saveInventoryToLocalLine(138,{inventory:11},inventoryUser,refreshBaseline),
      new Promise((_,reject)=>{timeout=setTimeout(()=>reject(new Error('Slow refresh blocked a stock save')),2000);})
    ]);
    assert.equal(result.currentInventory.inventory,11);
  }finally{clearTimeout(timeout);resumeRead();}
  assert.match((await delayedRefresh).rows[0].error,/changed during this refresh/);
  assert.equal((await pool.query('SELECT inventory FROM products WHERE id=138'))[0][0].inventory,11,'A delayed refresh cannot overwrite confirmed stock');

  await product(139);
  await pool.query('UPDATE products SET track_inventory=0,inventory=17 WHERE id=139');
  remoteProducts.get(1139).track_inventory=false;
  remoteProducts.get(1139).inventory=999;
  let offStart=requests.length;
  const untracked=await refreshFullFarmInventory([139]);
  assert.equal(untracked.rows[0].skipped,true);
  assert.equal(untracked.rows[0].inventory,null);
  assert.equal(requests.length,offStart,'Untracked refresh makes no provider request, including vendors');
  assert.equal((await pool.query('SELECT inventory FROM products WHERE id=139'))[0][0].inventory,17);
  await assert.rejects(saveInventoryToLocalLine(139,{inventory:4},inventoryUser,{inventory:17,trackInventory:false}),{status:409});
  assert.equal(requests.length,offStart,'Untracked quantities are rejected before provider reads');
  const visibilityOnly=await saveInventoryToLocalLine(139,{visible:0},inventoryUser);
  assert.equal(visibilityOnly.currentInventory.trackInventory,false);
  assert.equal((await pool.query('SELECT inventory FROM products WHERE id=139'))[0][0].inventory,17,'Verifying visibility does not copy untracked quantities');
  const enabled=await saveInventoryToLocalLine(139,{trackInventory:1},inventoryUser);
  assert.equal(enabled.currentInventory.inventory,999,'Saving tracking enabled supplies a fresh stock baseline');
  await saveInventoryToLocalLine(139,{inventory:5},inventoryUser,enabled.currentInventory);
  await saveInventoryToLocalLine(139,{trackInventory:0},inventoryUser);
  offStart=requests.length;
  await refreshFullFarmInventory([139]);
  assert.equal(requests.length,offStart,'Turning tracking off stops subsequent stock reads');

  await product(140);
  remoteProducts.get(1140).vendor = null;
  const vendorAudit = await audit([140], [], { platforms: ["localline"] });
  assert.equal(vendorAudit.rows[0].remoteBefore.fields.vendor, null);
  assert.equal(vendorAudit.rows[0].payload.vendor, 101, "Use the verified remote vendor ID, not the local ID");
  const vendorRelease = await service.createProductSyncRelease({ auditId: vendorAudit.audit.id, actionIds: vendorAudit.rows.map(row => row.id) }, user);
  dropVendor = true;
  const unconfirmedVendor = await service.runProductSyncRelease(vendorRelease.id, { user, allowFuture: true });
  assert.equal(unconfirmedVendor.status, "failed");
  assert.match(unconfirmedVendor.actions[0].message, /did not confirm the assigned vendor/);
  dropVendor = false;
  assert.equal((await service.runProductSyncRelease(vendorRelease.id, { user, allowFuture: true })).status, "completed");
  assert.equal(remoteProducts.get(1140).vendor, 101);

  // Vendor drift and old approvals must not bypass vendor review.
  await product(141);
  const vendorDriftAudit = await audit([141], [], { platforms: ["localline"] });
  const vendorDriftRelease = await service.createProductSyncRelease({ auditId: vendorDriftAudit.audit.id, actionIds: vendorDriftAudit.rows.map(row => row.id) }, user);
  remoteProducts.get(1141).vendor = 102;
  const vendorDrift = await service.runProductSyncRelease(vendorDriftRelease.id, { user, allowFuture: true });
  assert.equal(vendorDrift.status, "held");
  assert.equal(remoteProducts.get(1141).vendor, 102);
  await product(142);
  const oldAction = await prepareLocalLineAction({ id: 142, name: "Product 142" });
  delete oldAction.payload.vendor;
  const { inspectAction } = await import("./productSyncAdapters.js");
  await assert.rejects(inspectAction(oldAction), /approval does not include a vendor/);
  remoteVendors[0].name = "Unrelated vendor";
  const renamedAction = { ...oldAction, payload: { ...oldAction.payload, vendor: 101 } };
  await assert.rejects(inspectAction(renamedAction), /no matching vendor/);
  remoteVendors[0].name = "Deck Family Farm";

  await product(150,false);await pool.query('DELETE FROM local_line_product_meta WHERE product_id=150');
  const {loadLocalLineSyncContext}=await import('../localLine.js');
  assert.equal((await loadLocalLineSyncContext((await import('../db.js')).getDb(),150)).remoteId,null,'A local ID is never a remote product mapping');
  await product(151);
  await assert.rejects(prepareLocalLineAction({id:151,name:'Product 151'},{inventory:5}),{code:'LOCAL_LINE_STOCK_READ_ONLY'});
  await product(143);
  await pool.query("UPDATE products SET vendor_id=NULL WHERE id=143");
  await assert.rejects(prepareLocalLineAction({ id: 143, name: "Product 143" }), /vendor is required/);
  await assert.rejects(saveInventoryToLocalLine(143, { visible: 1 }, user), /vendor is required/);
  const [[noVendorStock]] = await pool.query("SELECT inventory FROM products WHERE id=143");
  assert.equal(noVendorStock.inventory, 20);
  remoteProducts.get(1140).vendor = null;
  const beforeMissingVendor = requests.length;
  await assert.rejects(saveInventoryToLocalLine(140, { visible: 1 }, user), /did not confirm the assigned vendor/);
  assert.equal(requests.slice(beforeMissingVendor).filter(row => row.method === "PATCH").length, 0);

  // Exercise actual save handlers against the isolated database, bypassing only HTTP/auth middleware.
  const { default: adminRouter } = await import("../routes/admin.js");
  async function saveRoute(method, path, params, body, admin = user) {
    const handler = adminRouter.stack.find(layer => layer.route?.path === path && layer.route.methods[method]).route.stack.at(-1).handle;
    const response = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(data) { this.body = data; return this; } };
    await handler({ params, body, query: ['get', 'delete'].includes(method) ? body || {} : {}, admin }, response);
    return response;
  }
  await t.test("deletion verifies the confirmed destination and preserves local rows after an uncertain outcome", async () => {
    const localId = 501, linkedId = 502, remoteId = 1502;
    await product(localId, false);
    await product(linkedId);
    const requestDelete = (id, expected, admin) => saveRoute("delete", "/products/:id", { id }, { expectedLocalLineProductId: String(expected) }, admin);
    const editor = { userId: 1, adminRoles: ["inventory_admin"] };
    const firstRequest = requests.length;
    const localOnly = await requestDelete(localId, 0, editor);
    assert.equal(localOnly.statusCode, 200, JSON.stringify(localOnly.body));
    assert.equal(localOnly.body.remoteDeleted, false);
    assert.equal((await requestDelete(linkedId, 0)).statusCode, 409);
    assert.equal((await requestDelete(linkedId, remoteId, editor)).statusCode, 403);
    assert.equal(requests.length, firstRequest);

    await pool.query("CREATE TABLE test_product_reference (product_id INT NOT NULL, FOREIGN KEY (product_id) REFERENCES products(id)) ENGINE=InnoDB");
    await pool.query("INSERT INTO test_product_reference VALUES (?)", [linkedId]);
    assert.equal((await requestDelete(linkedId, remoteId)).statusCode, 400);
    assert.equal(requests.length, firstRequest, "Failed local cleanup cannot delete the remote listing");
    await pool.query("DROP TABLE test_product_reference");

    failedDeleteRead = remoteId;
    const uncertain = await requestDelete(linkedId, remoteId);
    assert.equal(uncertain.statusCode, 400);
    assert.match(uncertain.body.error, /Could not confirm the Local Line deletion/);
    assert.deepEqual((await pool.query("SELECT id FROM products WHERE id IN (?,?)", [localId, linkedId]))[0], [{ id: linkedId }]);
    assert.deepEqual((await pool.query("SELECT id FROM packages WHERE product_id=?", [linkedId]))[0], [{ id: linkedId * 10 }]);
    failedDeleteRead = null;
    const recovered = await requestDelete(linkedId, remoteId);
    assert.equal(recovered.statusCode, 200, JSON.stringify(recovered.body));
    assert.equal(recovered.body.remoteDeleted, true);
    assert.equal((await pool.query("SELECT id FROM products WHERE id=?", [linkedId]))[0].length, 0);
    assert.equal(requests.slice(firstRequest).filter(request => request.method === "DELETE").length, 1);
  });
  const farmSaved = await saveRoute('put', '/products/:id/farm-stock', { id: 142 }, { stockOnFarm: false });
  assert.equal(farmSaved.statusCode, 200);
  assert.equal(farmSaved.body.stockOnFarm, false);
  assert.equal((await saveRoute('put', '/products/:id/farm-stock', { id: 142 }, { stockOnFarm: null })).statusCode, 400);
  assert.equal((await saveRoute('put', '/products/:id/farm-stock', { id: 143 }, { stockOnFarm: false })).statusCode, 400);
  for (const vendorId of [null, "", 0, 99999]) {
    const result = await saveRoute("put", "/products/:id", { id: 142 }, { name: "Must not save", vendorId });
    assert.equal(result.statusCode, 400);
    assert.match(result.body.error, /vendor/i);
  }
  const [[notSaved]] = await pool.query("SELECT name, vendor_id FROM products WHERE id=142");
  assert.deepEqual(notSaved, { name: "Product 142", vendor_id: 1 });
  assert.equal((await saveRoute("put", "/products/:id", { id: 143 }, { name: "Must not save" })).statusCode, 400);
  assert.equal((await saveRoute("put", "/packages/:id", { id: 1430 }, { price: 99 })).statusCode, 400);
  assert.equal((await saveRoute("put", "/products/:id/pricing-profile", { id: 143 }, { sourceUnitPrice: 99 })).statusCode, 400);
  const createRejected = await saveRoute("post", "/products", {}, { name: "Vendorless create", packages: [{ name: "ea", price: 10 }] });
  assert.equal(createRejected.statusCode, 400);
  assert.match(createRejected.body.error, /vendor is required/);
  for (const unitOfMeasure of [undefined, '', 'bag']) {
    const invalidUnit = await saveRoute('post', '/products', {}, { name: 'Missing pricing unit', vendorId: 1, packages: [{ name: 'bag', price: 10 }], pricingProfile: { sourceUnitPrice: 10, unitOfMeasure } });
    assert.equal(invalidUnit.statusCode, 400); assert.match(invalidUnit.body.error, /Pricing unit is required/);
  }
  const [[notCreated]] = await pool.query("SELECT COUNT(*) AS count FROM products WHERE name='Missing pricing unit'");
  assert.equal(notCreated.count, 0);
  for (const unitOfMeasure of ['each', 'lbs']) {
    const created = await saveRoute('post', '/products', {}, { name: `Explicit unit ${unitOfMeasure}`, vendorId: 1, packages: [{ name: 'bag', price: 10 }], pricingProfile: { sourceUnitPrice: 10, unitOfMeasure } });
    assert.equal(created.statusCode, 200, JSON.stringify(created.body));
    const [[profile]] = await pool.query('SELECT unit_of_measure FROM product_pricing_profiles WHERE product_id=?', [created.body.productId]);
    assert.equal(profile.unit_of_measure, unitOfMeasure);
  }
  await saveProductFarmStock(142, { stockOnFarmLbs: 33.5, expectedRevision: farmSaved.body.farmStockRevision }, user);
  const conflict = await saveRoute('put', '/products/:id/farm-stock', { id: 142 }, { stockOnFarmLbs: 9, expectedRevision: farmSaved.body.farmStockRevision });
  assert.equal(conflict.statusCode, 409);
  assert.equal(conflict.body.farmStockConflict.stockOnFarmLbs, 33.5);
  const readCount = await saveRoute('get', '/pricelist', {}, { search: 'Product 142', pageSize: '200' });
  assert.equal(readCount.statusCode, 200);
  const countRow = readCount.body.rows.find(row => row.productId === 142);
  assert.equal(countRow.stockOnFarm, true);
  assert.equal(countRow.stockOnFarmLbs, 33.5);
  assert.equal(countRow.farmStockRevision, conflict.body.farmStockConflict.farmStockRevision);
  const duplicatedFarm = await saveRoute('post', '/products/:id/duplicate', { id: 142 }, {});
  assert.equal(duplicatedFarm.statusCode, 200, JSON.stringify(duplicatedFarm.body));
  const [[duplicateFlag]] = await pool.query('SELECT stock_on_farm, stock_on_farm_lbs, farm_stock_revision FROM products WHERE id=?', [duplicatedFarm.body.productId]);
  assert.equal(duplicateFlag.stock_on_farm, null, 'A duplicate needs a fresh physical stock review');
  assert.equal(duplicateFlag.stock_on_farm_lbs, null);
  assert.equal(duplicateFlag.farm_stock_revision, 0);
  const duplicateRejected = await saveRoute("post", "/products/:id/duplicate", { id: 143 }, {});
  assert.equal(duplicateRejected.statusCode, 400);
  assert.match(duplicateRejected.body.error, /vendor is required/);
  const writesBeforeBulk=requests.filter(row=>row.method==='PATCH' || row.method==='POST').length;
  const stockBeforeBulk=(await pool.query('SELECT inventory FROM products WHERE id=142'))[0][0].inventory;
  for(const payload of [{applyRemote:true,updates:[{productId:142,changes:{inventory:99}}]},
    {applyRemote:false,updates:[{productId:142,changes:{forcePriceSync:true}}]}]) {
    const blockedBulk=await saveRoute('post','/products/bulk-update',{},payload);
    assert.equal(blockedBulk.statusCode,400);
    assert.match(blockedBulk.body.error,/Save locally/);
  }
  assert.equal(requests.filter(row=>row.method==='PATCH' || row.method==='POST').length,writesBeforeBulk);
  assert.equal((await pool.query('SELECT inventory FROM products WHERE id=142'))[0][0].inventory,stockBeforeBulk);
  const bulkRejected = await saveRoute("post", "/products/bulk-update", {}, { applyRemote: false, updates: [{ productId: 143, changes: { inventory: 1 } }] });
  assert.equal(bulkRejected.body.results[0].databaseUpdate, false);
  assert.match(bulkRejected.body.results[0].message, /vendor is required/);
  assert.equal((await saveRoute("post", "/pricelist/bulk-save", {}, { rows: [{ productId: 142, sourceUnitPrice: 99 }, { productId: 143, sourceUnitPrice: 99 }] })).statusCode, 400);
  const [[notPartlySaved]] = await pool.query("SELECT source_unit_price FROM product_pricing_profiles WHERE product_id=142");
  assert.equal(Number(notPartlySaved.source_unit_price), 10);
  assert.equal((await saveRoute("put", "/products/:id", { id: 143 }, { vendorId: 1 })).statusCode, 200, "Allow repairing an existing vendorless product");
  // Connection lists use confirmed publication receipts, never cache refresh dates.
  await product(901, false);
  await product(902, false);
  await pool.query("UPDATE products SET category_id=2 WHERE id=902");
  await pool.query("UPDATE product_pricing_profiles SET remote_sync_status='synced', updated_at='2026-01-01', remote_synced_at='2026-01-02' WHERE product_id=901");
  await pool.query("UPDATE local_line_product_meta SET local_line_product_id=9901,last_synced_at='2026-10-08',raw_json=? WHERE product_id=901", [JSON.stringify({name:'Remote 901',packages:[{id:99010,name:'Remote package',unit_price:12}]})]);
  await pool.query("INSERT INTO local_line_package_meta (product_id,package_id,local_line_package_id) VALUES (901,9010,99010)");
  const [llAudit] = await pool.query("INSERT INTO product_sync_audits (status,options_json,created_at,finished_at) VALUES ('completed',?,'2026-10-01','2026-10-01')", [JSON.stringify({platforms:['localline'],incoming:false})]);
  const [llAction] = await pool.query("INSERT INTO product_sync_actions (audit_id,product_id,product_name,platform,direction,status,data_json) VALUES (?,901,'Product 901','localline','outgoing','changed',?)", [llAudit.insertId,JSON.stringify({kind:'update'})]);
  const [llRelease] = await pool.query("INSERT INTO product_sync_releases (audit_id,name,status,scheduled_at,created_at) VALUES (?,'Test','failed','2026-10-02','2026-10-02')", [llAudit.insertId]);
  await pool.query("INSERT INTO product_sync_release_actions (release_id,action_id,status,completed_at) VALUES (?,?,'failed','2026-10-02')", [llRelease.insertId,llAction.insertId]);
  const [sqAudit] = await pool.query("INSERT INTO product_sync_audits (status,options_json,created_at,finished_at) VALUES ('completed',?,'2026-10-03','2026-10-03')", [JSON.stringify({platforms:['square'],incoming:false})]);
  const { localLineMatches } = await import('./productSyncMatches.js');
  let matches = await localLineMatches();
  let linked = matches.rows.find(row => row.id === 901);
  assert.equal(linked.localLineName, 'Remote 901');
  assert.equal(linked.packages[0].localLinePackageId, 99010);
  assert.equal(linked.lastCheckedAt, '2026-10-01T00:00:00Z');
  assert.equal(linked.lastPublishedAt, '2026-01-02T00:00:00Z');
  assert.equal(linked.publicationStatus, 'attention');
  assert(!matches.rows.some(row => row.id === 902));
  await pool.query("UPDATE product_sync_release_actions SET status='completed' WHERE action_id=?",[llAction.insertId]);
  linked = (await localLineMatches()).rows.find(row => row.id === 901);
  assert.equal(linked.lastPublishedAt, '2026-10-02T00:00:00Z');
  assert.equal((await service.getProductSyncAudit('latest', {platform:'localline'})).id, llAudit.insertId);
  assert.equal((await service.getProductSyncAudit('latest', {platform:'square'})).id, sqAudit.insertId);
  assert.equal((await service.getProductSyncAudit('latest', {platform:'localline',incoming:false})).id, llAudit.insertId);
  // Unit-only changes must be reviewable, freeze the local basis, and confirm remotely.
  const pound = { id: 'LB', type: 'MEASUREMENT_UNIT', measurement_unit_data: { measurement_unit: { type: 'TYPE_WEIGHT', weight_unit: 'IMPERIAL_POUND' }, precision: 3 } };
  squareObjects.set('LB', pound);
  for (const id of [950, 951, 952]) {
    await product(id);
    await pool.query("UPDATE product_pricing_profiles SET unit_of_measure='lbs',source_unit_price=2.5 WHERE product_id=?", [id]);
    squareObjects.get(`V${id}`).item_variation_data.price_money.amount = 250;
  }
  const unitAudit = await audit([950, 951, 952], [], { platforms: ['square'] });
  assert.equal(unitAudit.rows.length, 3);
  assert(unitAudit.rows.every(row => row.payload.sellingUnit.id === 'LB' && row.display.current.price === row.display.proposed.price));
  const unitRelease = await service.createProductSyncRelease({ auditId: unitAudit.audit.id, actionIds: unitAudit.rows.map(row => row.id) }, user);
  await pool.query("UPDATE product_pricing_profiles SET unit_of_measure='each' WHERE product_id=951");
  squareObjects.get('V952').item_variation_data.track_inventory = true;
  const unitResult = await service.runProductSyncRelease(unitRelease.id, { user, allowFuture: true });
  assert.equal(unitResult.actions.find(a => a.productId === 950).status, 'completed');
  assert.equal(unitResult.actions.find(a => a.productId === 951).status, 'held');
  assert.equal(unitResult.actions.find(a => a.productId === 952).status, 'held');
  assert.equal(squareObjects.get('V950').item_variation_data.measurement_unit_id, 'LB');
  assert.equal(squareObjects.get('V950').item_variation_data.price_money.amount, 250);
  assert.equal(squareObjects.get('V951').item_variation_data.measurement_unit_id, undefined);
  assert.equal(squareObjects.get('V952').item_variation_data.measurement_unit_id, undefined);
  assert.equal((await audit([950], [], { platforms: ['square'] })).rows.length, 0);
  await t.test('weight checkout is reviewed and confirmed even when the price and unit already match', async () => {
    await product(953);
    await pool.query("UPDATE product_pricing_profiles SET unit_of_measure='lbs',source_unit_price=12 WHERE product_id=953");
    await pool.query("INSERT INTO packages (id,product_id,name,price) VALUES (9531,953,'Large',25)");
    await pool.query("UPDATE square_variation_links SET shared_package_ids='[9530,9531]' WHERE product_id=953");
    const remote = squareObjects.get('V953');
    remote.item_variation_data.price_money.amount = 1200;
    remote.item_variation_data.measurement_unit_id = 'LB';
    const item = squareObjects.get('I953');
    item.item_data.skip_modifier_screen = true;
    const sibling = structuredClone(remote);
    sibling.id = 'OTHER953';
    sibling.item_variation_data.sellable = false;
    squareObjects.set(sibling.id, sibling);
    item.item_data.variations.push(sibling);

    const { audit: review, rows } = await audit([953], [], { platforms: ['square'] });
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0].mapping.sharedPackageIds, [9530,9531]);
    assert.equal(rows[0].display.current.price, rows[0].display.proposed.price);
    assert.equal(rows[0].display.current.checkoutScreen, 'Skip item details');
    assert.equal(rows[0].desired.checkoutDetails, true);
    const all = await service.listProductSyncActions(review.id, {});
    assert.equal(all.rows.some(row => row.kind === 'unmatched'), false);
    const release = await service.createProductSyncRelease({ auditId: review.id, actionIds: [rows[0].id] }, user);
    sibling.item_variation_data.sku = 'a later unrelated edit';
    loseSquareCheckoutResponse = true;
    const initial = await service.runProductSyncRelease(release.id, { user, allowFuture: true });
    assert.equal(initial.actions[0].status, 'failed');
    const writes = () => requests.filter(request => request.path.endsWith('/batch-upsert') &&
      request.body.batches[0].objects[0].id === 'I953');
    assert.equal(writes().length, 1);
    const retried = await service.runProductSyncRelease(release.id, { user, allowFuture: true });
    assert.equal(retried.actions[0].status, 'completed');
    assert.equal(writes().length, 1, 'Confirmed checkout updates are never resent.');
    const confirmed = squareObjects.get('I953').item_data;
    assert.equal(confirmed.skip_modifier_screen, false);
    assert.deepEqual(confirmed.variations[1], sibling);
    const [[cached]] = await pool.query("SELECT raw_json FROM square_catalog_items WHERE square_item_id='I953'");
    assert.equal(JSON.parse(cached.raw_json).item_data.skip_modifier_screen, false);

    await pool.query("UPDATE product_pricing_profiles SET unit_of_measure='each' WHERE product_id=953");
    const changed = await audit([953], [], { platforms: ['square'] });
    assert.equal(changed.rows.length, 0);
    const [blocked] = (await service.listProductSyncActions(changed.audit.id, { status: 'blocked' })).rows;
    assert.match(blocked.message, /shared Square variation requires/);
  });
  await t.test('active enterprise pricing can recheck and repair drift with coordinated approvals', async () => {
    await product(960);
    Object.assign(process.env, { LL_PRICE_LIST_CSA_MEMBERS_ID: '2', LL_PRICE_LIST_HERDSHARE_ID: '3', LL_PRICE_LIST_SNAP_ID: '4' });
    const remote = remoteProducts.get(1960);
    remote.packages[0].price_list_entries = [1,2,3,4].map(price_list => ({...remote.packages[0].price_list_entries[0],price_list,product_price_list_entry:4000+price_list}));
    const input={squareEnabled:true,pricingUnit:'each',packages:[{packageId:9600,quantity:1}]};
    const output={pricingUnit:"each",buyFromTenThousandths:50000,squareUnitCents:1000,csaUnitCents:900,packages:[{packageId:9600,quantity:1,localLineRegularCents:900,squareVariationCents:1000}]};
    const [inserted]=await pool.query(`INSERT INTO enterprise_pricing_revisions (product_id,settings_version_id,status,input_json,output_json,editor_id,approver_id,created_at,approved_at)
      VALUES (960,1,'active',?,?,1,2,UTC_TIMESTAMP(),UTC_TIMESTAMP())`,[JSON.stringify(input),JSON.stringify(output)]);
    const revisionId=inserted.insertId;
    await pool.query("INSERT INTO enterprise_pricing_product_state (product_id,latest_revision_id,active_revision_id,updated_at) VALUES (960,?,?,UTC_TIMESTAMP())",[revisionId,revisionId]);
    // Tests use only the disposable schema and the existing fake platform transports.
    await pool.query("INSERT INTO local_line_price_list_entries (product_id,package_id,local_line_package_id,local_line_price_list_id,price_list_id,entry_scope) VALUES (960,9600,2960,1,1,'package')");
    const beforeWrites=requests.filter(r=>r.method==='PATCH'||r.path.endsWith('batch-upsert')).length;
    const checked=await audit([960],[],{enterpriseRevisionId:revisionId});
    assert.equal(checked.rows.length,2);
    assert.equal(requests.filter(r=>r.method==='PATCH'||r.path.endsWith('batch-upsert')).length,beforeWrites);
    assert.equal(checked.rows.find(r=>r.platform==='localline').display.pricingComparison[0].currentCents,800);
    const [[cached]]=await pool.query("SELECT final_price_cache FROM local_line_price_list_entries WHERE product_id=960");assert.equal(Number(cached.final_price_cache),8);
    await assert.rejects(service.createProductSyncRelease({auditId:checked.audit.id,actionIds:[checked.rows[0].id]},user),/every required destination/);
    const release=await service.createProductSyncRelease({auditId:checked.audit.id,actionIds:checked.rows.map(r=>r.id)},user);
    const result=await service.runProductSyncRelease(release.id,{user,allowFuture:true});
    assert.equal(result.status,'completed',JSON.stringify(result.actions.map(a=>({status:a.status,message:a.message}))));
    const [[confirmed]]=await pool.query("SELECT final_price_cache FROM local_line_price_list_entries WHERE product_id=960");assert.equal(Number(confirmed.final_price_cache),9);
    const [publications]=await pool.query("SELECT status FROM enterprise_pricing_publications WHERE revision_id=?",[revisionId]);assert.equal(publications.length,2);assert(publications.every(p=>p.status==='verified'));
    // Pricing's duplicate entry point retains the model, with independent stock and approval.
    await pool.query("UPDATE enterprise_pricing_revisions SET input_json=?,output_json=? WHERE id=?",[JSON.stringify({...input,purchaseCosts:[],wholesale:[],markupCategory:'shelfStable',saleBp:0}),JSON.stringify({...output,wholesale:[],saleBp:0}),revisionId]);
    const duplicate=await saveRoute('post','/products/:id/duplicate',{id:960},{forPricing:true});
    assert.equal(duplicate.statusCode,200,JSON.stringify(duplicate.body));
    const duplicateId=duplicate.body.productId;
    const [[copied]]=await pool.query('SELECT * FROM products WHERE id=?',[duplicateId]);
    assert.equal(Number(copied.inventory),0);assert.equal(Number(copied.visible),0);assert.equal(copied.stock_on_farm,null);
    const [[newRevision]]=await pool.query('SELECT * FROM enterprise_pricing_revisions WHERE product_id=?',[duplicateId]);
    assert.equal(newRevision.status,'pending');assert.equal(newRevision.approver_id,null);
    const copiedInput=JSON.parse(newRevision.input_json),copiedOutput=JSON.parse(newRevision.output_json);
    assert.equal(copiedInput.markupCategory,'shelfStable');assert.notEqual(copiedInput.packages[0].packageId,9600);
    assert.equal(copiedOutput.squareUnitCents,1000);
    assert.equal((await pool.query('SELECT COUNT(*) n FROM square_variation_links WHERE product_id=?',[duplicateId]))[0][0].n,0);
    assert.equal((await pool.query('SELECT COUNT(*) n FROM enterprise_pricing_publications WHERE revision_id=?',[newRevision.id]))[0][0].n,0);
    await pool.query("UPDATE enterprise_pricing_revisions SET status='local-preview' WHERE id=?",[revisionId]);
    await assert.rejects(service.createProductSyncAudit({platforms:['localline','square'],productIds:[960],enterpriseRevisionId:revisionId},user),/no longer approved/);
  });
  console.log(`Validated isolated MySQL database ${database}`);
});
