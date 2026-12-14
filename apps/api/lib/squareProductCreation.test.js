import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSquareCreationPreview, squareCreationRequest, creationLinks } from "./squareProductCreation.js";

const product = { productId: 7, productName: "Classic Meatballs", vendorId: 1, vendorName: "Hyland",
  vendor: { id: 1, name: "Hyland", sourceMultiplier: 0.54, guestMarkup: 2 },
  profile: { sourceUnitPrice: 10, unitOfMeasure: "lbs", minWeight: 3, maxWeight: 5, onSale: 1, saleDiscount: 0.1 } };
const units = new Map([["LB", { id: "LB", type: "MEASUREMENT_UNIT", measurement_unit_data: { measurement_unit: { type: "TYPE_WEIGHT", weight_unit: "IMPERIAL_POUND" }, precision: 3 } }]]);
const previewFor = (product, packages) => buildSquareCreationPreview(product, packages, new Map(), units);
const packages = [{ id: 70, name: "One pound", price: 35, numOfItems: 3, packageCode: "MB" }, { id: 71, name: "Two pounds", price: 70 }];

test("creation uses one discounted vendor rate for equivalent pound sizes and retains each/package pricing", () => {
  const preview = previewFor(product, packages);
  assert.deepEqual(preview.variations.map(row => row.amount), [900]);
  assert.deepEqual(preview.variations[0].sharedPackageIds, [70, 71]);
  assert.ok(preview.variations.every(row => row.priceBasis === "vendor-retail-price"));
  const standard = buildSquareCreationPreview({ ...product, vendorName: "Other", vendor: { name: "Other" } }, packages);
  assert.deepEqual(standard.variations.map(row => row.amount), [3150, 6300]);
  assert.throws(() => buildSquareCreationPreview({ ...product, profile: {} }, packages), /Retail Price/);
});
test("ineligible products, invalid prices, missing vendors, and ambiguous packages cannot be created", () => {
  for (const source of [null, { ...product, isDeleted: 1 }, { ...product, categoryName: "Membership" }, { ...product, vendorName: "" }]) {
    assert.throws(() => buildSquareCreationPreview(source, packages));
  }
  assert.throws(() => buildSquareCreationPreview(product, []));
  assert.throws(() => previewFor(product, [packages[0], { ...packages[1], name: packages[0].name, packageCode: "DISTINCT" }]), /distinct name/);
  assert.throws(() => buildSquareCreationPreview({ ...product, profile: { sourceUnitPrice: -1 } }, packages), /valid retail price/);
});
test("creation freezes one item with temporary variation IDs and no stock, images, or online settings", () => {
  const preview = previewFor(product, packages);
  const request = squareCreationRequest(preview, "stable-key");
  assert.equal(request.idempotency_key, "stable-key");
  assert.equal(request.object.id, "#product-7");
  assert.equal(request.object.item_data.skip_modifier_screen, false);
  assert.equal(request.object.item_data.variations.length, 1);
  assert.equal(request.object.item_data.variations[0].id, "#package-70");
  assert.deepEqual(request.object.item_data.variations[0].item_variation_data, {
    item_id: "#product-7", name: "By the Pound", sku: "MB", measurement_unit_id: "LB", pricing_type: "FIXED_PRICING", price_money: { amount: 900, currency: "USD" }
  });
  assert.doesNotMatch(JSON.stringify(request), /track_inventory|ecom_visibility|image_ids|inventory_count/);
});
test("new items and every variation are available at all locations even when one location is configured", t => {
  const previous = process.env.SQUARE_LOCATION_ID;
  t.after(() => { if (previous === undefined) delete process.env.SQUARE_LOCATION_ID; else process.env.SQUARE_LOCATION_ID = previous; });
  process.env.SQUARE_LOCATION_ID = "single-location";
  const preview = previewFor(product, packages);
  assert.equal(preview.presentAtAllLocations, true);
  const request = squareCreationRequest(preview, "all-locations-key");
  for (const object of [request.object, ...request.object.item_data.variations]) {
    assert.equal(object.present_at_all_locations, true);
    assert.equal(Object.hasOwn(object, "present_at_location_ids"), false);
    assert.equal(Object.hasOwn(object, "absent_at_location_ids"), false);
  }
});
test("creation with reviewed locations limits the item and variation and checks both before linking", () => {
  const preview = { ...previewFor(product, [packages[0]]), presentAtAllLocations: false, locationIds: ['MARKET-A', 'MARKET-B'] };
  const confirmed = squareCreationRequest(preview, 'market-key').object;
  const [variation] = confirmed.item_data.variations;
  for (const object of [confirmed, variation]) {
    assert.equal(object.present_at_all_locations, false);
    assert.deepEqual(object.present_at_location_ids, preview.locationIds);
  }
  confirmed.id = 'ITEM';
  variation.id = 'VARIATION';
  variation.item_variation_data.item_id = confirmed.id;
  const receipt = { id_mappings: [
    { client_object_id: '#product-7', object_id: confirmed.id },
    { client_object_id: '#package-70', object_id: variation.id }
  ] };
  assert.equal(creationLinks(preview, receipt, confirmed).length, 1);
  variation.present_at_location_ids = ['MARKET-A'];
  assert.throws(() => creationLinks(preview, receipt, confirmed), /approved locations/);
  variation.present_at_location_ids = preview.locationIds;
  confirmed.present_at_all_locations = true;
  assert.throws(() => creationLinks(preview, receipt, confirmed), /approved locations/);
});
test("links require matching IDs, parent, names, SKUs and confirmed frozen prices", () => {
  const preview = previewFor(product, packages);
  const confirmed = structuredClone(squareCreationRequest(preview, "key").object);
  confirmed.id = "ITEM";
  confirmed.item_data.variations.forEach((row, i) => { row.id = `V${i}`; row.item_variation_data.item_id = "ITEM"; });
  const receipt = { id_mappings: [{ client_object_id: "#product-7", object_id: "ITEM" },
    ...packages.map((row, i) => ({ client_object_id: `#package-${row.id}`, object_id: `V${i}` }))] };
  assert.deepEqual(creationLinks(preview, receipt, confirmed), [
    { productId: 7, packageId: 70, itemId: 'ITEM', variationId: 'V0', sharedPackageIds: [70, 71] }
  ]);
  for (const mutate of [
    obj => { obj.is_deleted = true; },
    obj => { delete obj.item_data.variations[0].item_variation_data.measurement_unit_id; },
    obj => { obj.present_at_all_locations = false; },
    obj => { obj.item_data.variations[0].present_at_all_locations = false; },
    obj => { obj.item_data.variations[0].absent_at_location_ids = ["excluded-location"]; },
    obj => { obj.item_data.variations[0].item_variation_data.price_money.amount++; },
    obj => { obj.item_data.variations[0].item_variation_data.item_id = "OTHER"; },
    obj => { obj.item_data.skip_modifier_screen = true; },
    obj => { obj.item_data.variations[0].item_variation_data.sellable = false; },
    obj => { obj.item_data.variations.pop(); }
  ]) { const changed = structuredClone(confirmed); mutate(changed); assert.throws(() => creationLinks(preview, receipt, changed)); }
  assert.throws(() => creationLinks(preview, { id_mappings: [] }, confirmed));
  const legacyPreview = previewFor(product, [packages[0], { ...packages[1], packageCode: 'OTHER' }]);
  delete legacyPreview.presentAtAllLocations;
  delete legacyPreview.openCheckoutDetails;
  const legacyItem = squareCreationRequest(legacyPreview, 'old-key').object;
  legacyItem.id = 'ITEM';
  legacyItem.item_data.skip_modifier_screen = true;
  legacyItem.item_data.variations.forEach((row, i) => { row.id = `V${i}`; row.item_variation_data.item_id = 'ITEM'; });
  for (const object of [legacyItem, ...legacyItem.item_data.variations]) {
    object.present_at_all_locations = false; object.present_at_location_ids = ["original-location"];
  }
  assert.equal(creationLinks(legacyPreview, receipt, legacyItem).length, 2);
});

test("per-pound creation cannot omit a verified unit; per-each creations do not add one", () => {
  assert.throws(() => buildSquareCreationPreview(product, packages), /pound unit/);
  const each = buildSquareCreationPreview({ ...product, profile: { ...product.profile, unitOfMeasure: "each" } }, packages);
  assert.equal(squareCreationRequest(each, "each-key").object.item_data.variations[0].item_variation_data.measurement_unit_id, undefined);
  assert.equal(squareCreationRequest(each, "each-key").object.item_data.skip_modifier_screen, undefined);
});

const enterpriseRevision = { id: 17, status: 'partial', input: { squareEnabled: true, pricingUnit: 'lb' },
  output: { saleBp: 0, packages: packages.map(pkg => ({ packageId: pkg.id, squareVariationCents: 1200 })) } };

test('enterprise creation freezes the current revision, regular Square rates and units independently of legacy pricing and sales', () => {
  const source = { ...product, profile: { sourceUnitPrice: 99, unitOfMeasure: 'each', onSale: 1, saleDiscount: 0.5 }, enterpriseRevision };
  const preview = previewFor(source, packages);
  assert.equal(preview.enterpriseRevisionId, 17);
  assert.deepEqual(preview.variations.map(row => row.amount), [1200]);
  assert.ok(preview.variations.every(row => row.priceBasis === 'enterprise-pricing' && row.sellingUnit.id === 'LB'));
  assert.throws(() => buildSquareCreationPreview(source, packages), /pound unit/);
  const each = previewFor({ ...source, enterpriseRevision: { ...enterpriseRevision, input: { squareEnabled: true, pricingUnit: 'each' } } }, packages);
  assert.equal(each.variations.length, 2);
  assert.ok(each.variations.every(row => row.sellingUnit.id === null));
});

test('different verified pound rates or distinct SKUs keep separate sellable options', () => {
  const withSkus = previewFor(product, [packages[0], { ...packages[1], packageCode: 'MB-LARGE' }]);
  assert.deepEqual(withSkus.variations.map(row => row.sku), ['MB', 'MB-LARGE']);
  const output = { ...enterpriseRevision.output, packages: [{ packageId: 70, squareVariationCents: 1200 }, { packageId: 71, squareVariationCents: 1300 }] };
  const withRates = previewFor({ ...product, enterpriseRevision: { ...enterpriseRevision, output } }, packages);
  assert.deepEqual(withRates.variations.map(row => row.amount), [1200, 1300]);
  assert.equal(squareCreationRequest(withRates, 'rates-key').object.item_data.skip_modifier_screen, false);
});

test('enterprise creation holds unapproved, disabled, missing or changed package pricing without falling back to legacy fields', () => {
  for (const revision of [
    { ...enterpriseRevision, status: 'pending' },
    { ...enterpriseRevision, input: { squareEnabled: false, pricingUnit: 'lb' } },
    { ...enterpriseRevision, input: { squareEnabled: true } },
    { ...enterpriseRevision, output: { saleBp: 1000, packages: enterpriseRevision.output.packages } },
    { ...enterpriseRevision, output: { packages: enterpriseRevision.output.packages.slice(1) } },
    { ...enterpriseRevision, output: { packages: [enterpriseRevision.output.packages[0], enterpriseRevision.output.packages[0]] } },
    { ...enterpriseRevision, output: { packages: enterpriseRevision.output.packages.map(row => ({ ...row, packageId: row.packageId + 10 })) } },
    ...[null, -1, 12.5].map(amount => ({ ...enterpriseRevision, output: { packages: enterpriseRevision.output.packages.map(row => ({ ...row, squareVariationCents: amount })) } }))
  ]) assert.throws(() => previewFor({ ...product, enterpriseRevision: revision }, packages));
});
