import { assertNoRetiredLocalLinePrices, expectedLocalLineLists, validateProductBasketMappings } from "./lib/localLinePricingLists.js";
import { eq } from "drizzle-orm";
import { setTimeout as delay } from "node:timers/promises";
import { assertNoUnsafeLocalLineStock } from './lib/localLineInventorySafety.js';
import { requireProductVendor, requireVendorId, matchLocalLineVendor, confirmLocalLineVendor } from "./lib/productVendor.js";
import { findCustomerPriceOverride, customerOverridePrice, assertProductWideSaleAllowed } from './lib/customerPriceOverrides.js';
import {
  categories,
  localLineProductMeta,
  localLinePackageMeta,
  packages,
  productImages,
  productMedia,
  products,
  productPricingProfiles,
  productSales,
  vendors
} from "./schema.js";
import {
  getLocalLineAccessToken,
  getLocalLineBaseUrl,
  isLocalLineAuthConfigured
} from "./localLineAuth.js";
import {
  computePackageBasePrice,
  getCustomerFacingSaleDiscount,
  getPriceListDefinitions,
  resolvePricingProfile
} from "./lib/productPricing.js";

const LL_BASEURL = getLocalLineBaseUrl();
const isTestMode = process.env.LOCALLINE_TEST === "true";
const updatePrices = process.env.LOCALLINE_UPDATE_PRICES !== "false";

function parseNumber(value, fallback = null) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function toBooleanFlag(value) {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  const normalized = String(value ?? "").trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off", ""].includes(normalized)) return false;
  return Boolean(value);
}

function roundCurrency(value) {
  return Number(Number(value).toFixed(2));
}

function parseIdList(value) {
  if (!value) return [];
  return value
    .split(",")
    .map((item) => Number(item.trim()))
    .filter((item) => Number.isFinite(item));
}

function buildPriceListsFromEnv() {
  const defaultGuest = parseNumber(process.env.LL_MARKUP_GUEST);
  const defaultMember = parseNumber(process.env.LL_MARKUP_MEMBER);
  const priceLists = {};
  const entries = [
    {
      key: "Guest Basket",
      id: parseNumber(process.env.LL_PRICE_LIST_GUEST_ID),
      markup: parseNumber(process.env.LL_PRICE_LIST_GUEST_MARKUP, defaultGuest)
    },
    {
      key: "Herd Share Members",
      id: parseNumber(process.env.LL_PRICE_LIST_HERDSHARE_ID),
      markup: parseNumber(process.env.LL_PRICE_LIST_HERDSHARE_MARKUP, defaultMember)
    },
    {
      key: "SNAP",
      id: parseNumber(process.env.LL_PRICE_LIST_SNAP_ID),
      markup: parseNumber(process.env.LL_PRICE_LIST_SNAP_MARKUP, defaultMember)
    }
  ];

  entries.forEach((entry) => {
    if (!Number.isFinite(entry.id) || !Number.isFinite(entry.markup)) {
      return;
    }
    priceLists[entry.key] = {
      id: entry.id,
      markup: entry.markup
    };
  });

  return priceLists;
}

const DAIRY_PRICE_LIST_IDS = parseIdList(process.env.LL_DAIRY_PRICE_LIST_IDS);
const DAIRY_MARKUP = parseNumber(process.env.LL_MARKUP_DAIRY, null);
const DEBUG_PRODUCT_ID = Number(process.env.LL_DEBUG_PRODUCT_ID || "");
const LOCAL_LINE_RETRY_ATTEMPTS = Math.max(
  1,
  Number.parseInt(process.env.LOCALLINE_FETCH_RETRY_ATTEMPTS || "2", 10) || 2
);
let cachedProductUnits = null;

function debugEnabled(productId) {
  return Number.isFinite(DEBUG_PRODUCT_ID) && DEBUG_PRODUCT_ID === productId;
}

function isDairyCategoryName(name) {
  return typeof name === "string" && /dairy|milk|cheese|yogurt/i.test(name);
}

export function isLocalLineEnabled() {
  return isLocalLineAuthConfigured();
}

async function fetchLocalLineWithRetry(url, options, label, timeoutMs = 15000) {
  let lastError = null;
  // A lost POST/PATCH response is uncertain, not permission to send it again.
  const attempts = !options.method || options.method === 'GET' ? LOCAL_LINE_RETRY_ATTEMPTS : 1;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      lastError = error;
      if (attempt >= attempts) {
        break;
      }
    }
  }
  throw new Error(`${label} request failed: ${lastError?.message || "fetch failed"}`);
}

async function fetchLocalLineCollection(path, accessToken) {
  const results = [];
  let nextUrl = path.startsWith("http") ? path : `${LL_BASEURL}${path}`;

  while (nextUrl) {
    const response = await fetchLocalLineWithRetry(nextUrl, {
      headers: { Authorization: `Bearer ${accessToken}` }
    }, "LocalLine collection fetch");
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`LocalLine collection fetch failed: ${response.status} ${body}`);
    }

    const payload = await response.json();
    if (Array.isArray(payload?.results)) {
      results.push(...payload.results);
      nextUrl = payload.next || null;
      continue;
    }

    if (Array.isArray(payload)) {
      results.push(...payload);
      break;
    }

    break;
  }

  return results;
}

async function fetchLocalLineProduct(productId, accessToken) {
  const url = `${LL_BASEURL}products/${productId}/?expand=packages,product_price_list_entries`;
  const response = await fetchLocalLineWithRetry(url, {
    headers: { Authorization: `Bearer ${accessToken}` }
  }, `LocalLine GET product ${productId}`);
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`LocalLine GET failed: ${response.status} ${body}`);
  }
  return response.json();
}

async function patchLocalLineProduct(productId, accessToken, payload) {
  assertNoRetiredLocalLinePrices(payload);
  assertNoUnsafeLocalLineStock(payload);
  const url = `${LL_BASEURL}products/${productId}/`;
  const companyBaseUrl = process.env.LL_COMPANY_BASEURL || "";
  const response = await fetchLocalLineWithRetry(url, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      ...(companyBaseUrl
        ? {
            Referer: companyBaseUrl,
            Origin: companyBaseUrl
          }
        : {})
    },
    body: JSON.stringify(payload)
  }, `LocalLine PATCH product ${productId}`);
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`LocalLine PATCH failed: ${response.status} ${body}`);
  }
}

// Dedicated inventory workflow only: one attempt, never automatic PATCH retries.
export async function patchReviewedLocalLineInventory(productId, accessToken, payload) {
  const validCount = n => Number.isSafeInteger(n) && n >= 0 && n <= 2147483647;
  const keys = Object.keys(payload);
  if (!keys.length || keys.some(k => !['set_inventory','packages','track_inventory','visible'].includes(k)) ||
      (Object.hasOwn(payload,'set_inventory') && !validCount(payload.set_inventory)) ||
      ['track_inventory','visible'].some(k => Object.hasOwn(payload,k) && typeof payload[k] !== 'boolean') ||
      (payload.packages && (!Array.isArray(payload.packages) || !payload.packages.length || payload.packages.some(p =>
        !Number.isSafeInteger(p.id) || p.id <= 0 || Object.keys(p).some(k => !['id','set_inventory'].includes(k)) ||
        (Object.hasOwn(p,'set_inventory') && !validCount(p.set_inventory)))))) {
    throw new Error('Invalid reviewed inventory payload.');
  }
  const companyBaseUrl = process.env.LL_COMPANY_BASEURL || '';
  const response = await fetch(`${LL_BASEURL}products/${productId}/`, {
    method: 'PATCH', headers: {Authorization: `Bearer ${accessToken}`, 'Content-Type':'application/json',
      ...(companyBaseUrl ? {Referer:companyBaseUrl,Origin:companyBaseUrl} : {})},
    body: JSON.stringify(payload), signal: AbortSignal.timeout(30000)
  });
  if (!response.ok) throw new Error(`LocalLine inventory PATCH failed: ${response.status}`);
}

async function deleteLocalLineProduct(productId, accessToken) {
  const url = `${LL_BASEURL}products/${productId}/`;
  const companyBaseUrl = process.env.LL_COMPANY_BASEURL || "";
  const response = await fetchLocalLineWithRetry(url, {
    method: "DELETE",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(companyBaseUrl
        ? {
            Referer: companyBaseUrl,
            Origin: companyBaseUrl
          }
        : {})
    }
  }, `LocalLine DELETE product ${productId}`);
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`LocalLine DELETE failed: ${response.status} ${body}`);
  }
}

async function localLineProductIsDeleted(productId, accessToken) {
  const response = await fetchLocalLineWithRetry(`${LL_BASEURL}products/${productId}/`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  }, `LocalLine GET product ${productId}`);
  if (response.status === 404) return true;
  if (!response.ok) throw new Error(`Local Line product verification failed (${response.status}).`);
  const product = await response.json();
  if (Number(product?.id) !== productId) throw new Error("Local Line returned a different product during deletion verification.");
  return product.is_deleted === true || product.is_deleted === 1;
}

async function createLocalLineProduct(accessToken, payload) {
  assertNoRetiredLocalLinePrices(payload);
  const url = `${LL_BASEURL}products/`;
  const companyBaseUrl = process.env.LL_COMPANY_BASEURL || "";
  // Retrying a POST after a lost response can create a duplicate product.
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      ...(companyBaseUrl
        ? {
            Referer: companyBaseUrl,
            Origin: companyBaseUrl
          }
        : {})
    },
    body: JSON.stringify(payload)
  }).catch((error) => {
    throw new Error(`Local Line create request failed: ${error.message}. Check Local Line for the product before retrying.`);
  });
  if (!response.ok) {
    const body = await response.text();
    throw Object.assign(new Error(`LocalLine POST failed: ${response.status} ${body}`), { remoteRejected: response.status >= 400 && response.status < 500 && response.status !== 408 });
  }
  return response.json();
}

async function createLocalLineProductImage(accessToken, imageBuffer, filename, contentType = "image/jpeg") {
  const url = `${LL_BASEURL}product-images/`;
  const companyBaseUrl = process.env.LL_COMPANY_BASEURL || "";
  const formData = new FormData();
  formData.append("image", new Blob([imageBuffer], { type: contentType }), filename);

  const response = await fetchLocalLineWithRetry(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(companyBaseUrl
        ? {
            Referer: companyBaseUrl,
            Origin: companyBaseUrl
          }
        : {})
    },
    body: formData
  }, "LocalLine product image upload");
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`LocalLine product image upload failed: ${response.status} ${body}`);
  }
  return response.json();
}

async function fetchLocalLineProductUnits(accessToken) {
  if (Array.isArray(cachedProductUnits) && cachedProductUnits.length) {
    return cachedProductUnits;
  }

  cachedProductUnits = await fetchLocalLineCollection("product-units/?page_size=100", accessToken);
  return cachedProductUnits;
}

export async function fetchAllLocalLineFulfillmentStrategies() {
  const accessToken = await getLocalLineAccessToken();
  return fetchLocalLineCollection("fulfillment-strategies/?page_size=100", accessToken);
}

export async function fetchLocalLineVendors(token) {
  return fetchLocalLineCollection("vendors/?page_size=100", token);
}

export async function resolveLocalLineVendor(context, token) {
  requireProductVendor(context.product, context.vendor);
  return matchLocalLineVendor(context.product, context.vendor, await fetchLocalLineVendors(token));
}

export async function verifyReviewedLocalLineVendor(context, vendorId, token) {
  requireProductVendor(context.product, context.vendor);
  const id = requireVendorId(vendorId);
  const response = await fetchLocalLineWithRetry(`${LL_BASEURL}vendors/${id}/`, {
    headers: { Authorization: `Bearer ${token}` }
  }, "LocalLine vendor fetch");
  if (!response.ok) throw new Error("The reviewed Local Line vendor is unavailable. Run a new audit before publishing.");
  const vendor = await response.json();
  if (matchLocalLineVendor(context.product, context.vendor, [vendor]) !== id) {
    throw new Error("The reviewed Local Line vendor changed. Run a new audit before publishing.");
  }
}

export async function fetchLocalLineOrdersPage(options = {}) {
  const accessToken = await getLocalLineAccessToken();
  const page = Number.isFinite(options.page) ? options.page : 1;
  const pageSize = Number.isFinite(options.pageSize) ? options.pageSize : 100;
  const ordering = String(options.ordering || "-id").trim() || "-id";
  const params = new URLSearchParams({
    page: String(Math.max(1, page)),
    page_size: String(Math.max(1, pageSize)),
    ordering
  });
  const allowedDateFilters = new Set(['start_date','end_date','fulfillment_date_start','fulfillment_date_end','payment_date_start','payment_date_end']);
  for (const [key,value] of Object.entries(options.dateFilters || {})) {
    if (!allowedDateFilters.has(key) || !/^\d{4}-\d{2}-\d{2}$/.test(String(value))) throw new Error('Invalid Local Line order date filter.');
    params.set(key,String(value));
  }
  const url = `${LL_BASEURL}orders/?${params.toString()}`;
  const timeoutMs = Math.max(15000, Math.min(120000, Number(process.env.LL_ORDER_FETCH_TIMEOUT_MS) || 60000));
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetchLocalLineWithRetry(url, {
      headers: { Authorization: `Bearer ${accessToken}` }
    }, "LocalLine orders fetch", timeoutMs);
    if (response.ok) return response.json();
    const transient = response.status === 429 || response.status >= 500;
    if (!transient || attempt === 3) {
      const body = await response.text();
      throw new Error(`LocalLine orders fetch failed: ${response.status} on page ${page} ${body}`);
    }
    const retryAfter = Number(response.headers.get("retry-after"));
    await response.body?.cancel();
    await delay(Math.max(attempt, Math.min(retryAfter || 0, 15)) * 1000);
  }
}

function normalizeUnitLabel(value) {
  return String(value || "").trim().toLowerCase();
}

function isThumbnailUrl(url) {
  return /(?:^|\/)[^/]+\.thumbnail\.(jpg|jpeg|png|webp)$/i.test(String(url || ""));
}

function buildFileNameFromUrl(url, fallback = "product-image.jpg") {
  try {
    const parsed = new URL(String(url || ""));
    const candidate = parsed.pathname.split("/").pop() || fallback;
    return candidate.includes(".") ? candidate : fallback;
  } catch (_error) {
    return fallback;
  }
}

export async function getLocalProductImageSources(db, productId) {
  let mediaRows = [];
  try {
    mediaRows = await db.select().from(productMedia).where(eq(productMedia.productId, productId));
  } catch (_error) {
    mediaRows = [];
  }

  const preferred = mediaRows
    .slice()
    .sort((left, right) => {
      const primaryDelta = Number(right.isPrimary || 0) - Number(left.isPrimary || 0);
      if (primaryDelta !== 0) return primaryDelta;
      return Number(left.sortOrder || 0) - Number(right.sortOrder || 0);
    })
    .map((row) => row.publicUrl || row.remoteUrl || row.sourceUrl || "")
    .filter((url) => url && !isThumbnailUrl(url));

  const imageRows = await db.select().from(productImages).where(eq(productImages.productId, productId));
  const fallback = imageRows
    .map((row) => row.url)
    .filter((url) => url && !isThumbnailUrl(url));

  return [...new Set([...preferred, ...fallback])];
}

async function syncLocalLineProductImages(db, productId, remoteProductId, accessToken) {
  const imageUrls = await getLocalProductImageSources(db, productId);
  if (!imageUrls.length) {
    return { uploaded: 0 };
  }

  const uploadedImages = [];
  for (const [index, imageUrl] of imageUrls.entries()) {
    const response = await fetch(imageUrl);
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Unable to fetch local product image ${index + 1}: ${response.status} ${body}`);
    }
    const arrayBuffer = await response.arrayBuffer();
    const contentType = response.headers.get("content-type") || "image/jpeg";
    const uploaded = await createLocalLineProductImage(
      accessToken,
      Buffer.from(arrayBuffer),
      buildFileNameFromUrl(imageUrl, `product-${productId}-${index + 1}.jpg`),
      contentType
    );
    const uploadedId = parseNumber(uploaded?.id);
    if (uploadedId !== null) {
      uploadedImages.push({
        priority_order: index,
        product_image: uploadedId
      });
    }
  }

  if (!uploadedImages.length) {
    return { uploaded: 0 };
  }

  await patchLocalLineProduct(remoteProductId, accessToken, {
    images: uploadedImages
  });

  return { uploaded: uploadedImages.length };
}

async function updateLocalLineImages(db, productId, changes = {}) {
  if (!Boolean(changes.forceImageSync)) {
    return { ok: null };
  }

  const metaRow = await getLocalLineMetaRow(db, productId);
  const remoteProductId = resolveRemoteProductId(metaRow, productId);
  if (!Number.isFinite(remoteProductId) || remoteProductId <= 0) {
    return { ok: null };
  }

  if (isTestMode) {
    return { ok: null };
  }

  const token = await getLocalLineAccessToken();
  await syncLocalLineProductImages(db, productId, remoteProductId, token);
  return { ok: true };
}

function pickUnitByNames(units, names) {
  const normalizedNames = names.map((value) => normalizeUnitLabel(value));
  return (
    units.find((unit) => {
      const unitName = normalizeUnitLabel(unit?.name);
      const unitAbbreviation = normalizeUnitLabel(unit?.abbrieviation);
      return normalizedNames.includes(unitName) || normalizedNames.includes(unitAbbreviation);
    }) || null
  );
}

export function resolveLocalLineUnitIds(productUnits, resolvedProfile, packageRows = []) {
  const itemUnits = productUnits.filter((unit) => unit?.unit_type === "item");
  const weightUnits = productUnits.filter((unit) => unit?.unit_type === "weight");
  const packageUnitNames = packageRows
    .map((pkg) => normalizeUnitLabel(pkg?.unit))
    .filter(Boolean);
  const weightAliases = [
    ["pound", "pounds", "lb", "lbs"],
    ["ounce", "ounces", "oz"],
    ["kilogram", "kilograms", "kg"],
    ["gram", "grams", "g"]
  ];
  // Match the actual measurement. API ordering must never choose ounces for pounds,
  // and item labels such as "bag" must not match the weight abbreviation "g".
  const requestedWeight = resolvedProfile?.unitOfMeasure === "lbs"
    ? weightAliases[0]
    : weightAliases.find(aliases => packageUnitNames.some(unit => aliases.includes(unit)));
  const chosenUnit = requestedWeight
    ? pickUnitByNames(weightUnits, requestedWeight)
    : pickUnitByNames(itemUnits, ["ea", "each", "item"]);
  if (!chosenUnit?.id) {
    throw new Error(`Local Line is missing the required ${requestedWeight?.[0] || "each"} unit. Configure that unit before publishing; other units cannot be substituted.`);
  }

  return {
    baseUnitId: Number(chosenUnit.id),
    chargeUnitId: Number(chosenUnit.id)
  };
}

async function getLocalLineMetaRow(db, productId) {
  const rows = await db
    .select()
    .from(localLineProductMeta)
    .where(eq(localLineProductMeta.productId, productId));
  return rows[0] || null;
}

function resolveRemoteProductId(metaRow, productId) {
  const mappedId = Number(metaRow?.localLineProductId);
  if (Number.isFinite(mappedId) && mappedId > 0) {
    return mappedId;
  }
  // Local IDs are not remote IDs. Creation/linking must save an explicit mapping.
  return null;
}

async function upsertLocalLineProductMeta(db, productId, localLineProductId, payload = {}) {
  const now = new Date();
  const existing = await getLocalLineMetaRow(db, productId);
  const record = {
    localLineProductId,
    internalId: payload.internalId ?? existing?.internalId ?? null,
    vendorName: payload.vendorName ?? existing?.vendorName ?? null,
    status: payload.status ?? existing?.status ?? null,
    visible: payload.visible ?? existing?.visible ?? null,
    trackInventory: payload.trackInventory ?? existing?.trackInventory ?? null,
    inventoryType: payload.inventoryType ?? existing?.inventoryType ?? null,
    productInventory: payload.productInventory ?? existing?.productInventory ?? null,
    packageCodesEnabled: payload.packageCodesEnabled ?? existing?.packageCodesEnabled ?? null,
    rawJson: payload.rawJson ?? existing?.rawJson ?? null,
    updatedAt: now,
    lastSyncedAt: payload.lastSyncedAt ?? now
  };

  if (existing) {
    await db
      .update(localLineProductMeta)
      .set(record)
      .where(eq(localLineProductMeta.productId, productId));
    return;
  }

  await db.insert(localLineProductMeta).values({
    productId,
    createdAt: now,
    ...record
  });
}

async function upsertLocalLinePackageMetaRows(db, productId, localPackageRows, remotePackages = []) {
  if (!localPackageRows.length || !remotePackages.length) {
    return;
  }

  const now = new Date();
  const existingRows = await db
    .select()
    .from(localLinePackageMeta)
    .where(eq(localLinePackageMeta.productId, productId))
    .catch(() => []);
  const existingByPackageId = new Map(
    existingRows.map((row) => [Number(row.packageId), row])
  );

  for (let index = 0; index < localPackageRows.length; index += 1) {
    const localPackage = localPackageRows[index];
    const remotePackage = remotePackages[index];
    const localPackageId = Number(localPackage?.id);
    const remotePackageId = Number(remotePackage?.id);
    if (!Number.isFinite(localPackageId) || !Number.isFinite(remotePackageId) || remotePackageId <= 0) {
      continue;
    }

    const record = {
      productId,
      localLinePackageId: remotePackageId,
      liveName: remotePackage?.name || localPackage?.name || "",
      livePrice: parseNumber(remotePackage?.package_price ?? remotePackage?.unit_price),
      liveVisible:
        typeof remotePackage?.visible === "boolean" ? (remotePackage.visible ? 1 : 0) : null,
      liveTrackInventory:
        typeof remotePackage?.track_inventory === "boolean"
          ? (remotePackage.track_inventory ? 1 : 0)
          : null,
      inventoryType: remotePackage?.inventory_type || null,
      packageInventory: parseNumber(remotePackage?.current_inventory),
      packageReservedInventory: parseNumber(remotePackage?.current_reserved_inventory),
      packageAvailableInventory: parseNumber(remotePackage?.current_unreserved_inventory),
      avgPackageWeight: parseNumber(remotePackage?.average_pack_weight),
      numOfItems: parseNumber(localPackage?.numOfItems),
      packageCode: remotePackage?.package_code || localPackage?.packageCode || null,
      rawJson: JSON.stringify(remotePackage || {}),
      updatedAt: now,
      lastSyncedAt: now
    };

    if (existingByPackageId.has(localPackageId)) {
      await db
        .update(localLinePackageMeta)
        .set(record)
        .where(eq(localLinePackageMeta.packageId, localPackageId));
      continue;
    }

    await db.insert(localLinePackageMeta).values({
      packageId: localPackageId,
      createdAt: now,
      ...record
    });
  }
}

function buildInventoryPayload(changes) {
  const payload = {};
  if (typeof changes.visible !== "undefined") {
    payload.visible = toBooleanFlag(changes.visible);
  }
  if (typeof changes.trackInventory !== "undefined") {
    payload.track_inventory = toBooleanFlag(changes.trackInventory);
  }
  if (typeof changes.inventory !== "undefined") {
    const inventory = Number(changes.inventory);
    if (Number.isFinite(inventory)) {
      const shouldSet = payload.track_inventory === true || inventory === 0;
      if (shouldSet) {
        payload.set_inventory = inventory;
      }
    }
  }
  return payload;
}

function getLocalLineUpdateFailureMessage(result = {}) {
  const failed = [];
  if (result.inventoryOk === false) failed.push("visibility/inventory");
  if (result.priceOk === false) failed.push("pricing");
  if (result.imagesOk === false) failed.push("images");
  return failed.length ? `Local Line sync failed for ${failed.join(", ")}.` : null;
}

function buildPriceListEntry(basePrice, regularBasePrice, entry, markupDecimal, saleEnabled, saleDiscount) {
  if (!entry) return null;
  const safeMarkup = Number(markupDecimal);
  if (!Number.isFinite(safeMarkup)) return null;
  const safeBase = Number(basePrice);
  if (!Number.isFinite(safeBase)) return null;
  const priceListId = Number(entry.price_list_id ?? entry.price_list);
  const productPriceListEntryId = Number(entry.product_price_list_entry ?? entry.id);
  const liveAdjustmentType = Number(entry.adjustment_type);
  const adjustmentType =
    liveAdjustmentType === 1 || liveAdjustmentType === 2 || liveAdjustmentType === 3
      ? liveAdjustmentType
      : 2;
  if (!Number.isFinite(priceListId) || !Number.isFinite(productPriceListEntryId)) {
    return null;
  }

  let basePriceUsed = roundCurrency(safeBase);
  const unroundedRegularFinalPrice = safeBase * (1 + safeMarkup);
  const regularFinalPrice = roundCurrency(unroundedRegularFinalPrice);
  let adjustmentValue =
    adjustmentType === 1
      ? roundCurrency(regularFinalPrice - basePriceUsed)
      : adjustmentType === 2
        ? roundCurrency(safeMarkup * 100)
        : regularFinalPrice;
  let calculated = regularFinalPrice;
  let strikethrough = null;
  let onSaleToggle = false;

  const salePct = Number(saleDiscount);
  if (saleEnabled && Number.isFinite(salePct) && salePct > 0) {
    const discountedFinal = unroundedRegularFinalPrice * (1 - salePct);
    calculated = roundCurrency(discountedFinal);
    strikethrough = regularFinalPrice;
    onSaleToggle = true;

    if (adjustmentType === 1) {
      adjustmentValue = roundCurrency(calculated - basePriceUsed);
    } else if (adjustmentType === 2) {
      basePriceUsed = roundCurrency(safeBase);
      const saleMarkup = basePriceUsed > 0 ? (calculated - basePriceUsed) / basePriceUsed : 0;
      adjustmentValue = roundCurrency(saleMarkup * 100);
    } else {
      adjustmentValue = calculated;
    }
  }

  return {
    adjustment: true,
    adjustment_type: adjustmentType,
    adjustment_value: adjustmentValue,
    price_list: priceListId,
    checked: true,
    notSubmitted: false,
    edited: false,
    dirty: true,
    product_price_list_entry: productPriceListEntryId,
    calculated_value: calculated,
    on_sale: Boolean(saleEnabled),
    on_sale_toggle: onSaleToggle,
    max_units_per_order: null,
    strikethrough_display_value: strikethrough,
    base_price_used: basePriceUsed
  };
}

async function updateLocalLineInventory(db, productId, changes) {
  const payload = buildInventoryPayload(changes);
  if (!Object.keys(payload).length) {
    return { ok: null };
  }
  const metaRow = await getLocalLineMetaRow(db, productId);
  const remoteProductId = resolveRemoteProductId(metaRow, productId);
  if (!Number.isFinite(remoteProductId) || remoteProductId <= 0) {
    return { ok: null };
  }
  if (isTestMode) {
    return { ok: null, payload };
  }
  const token = await getLocalLineAccessToken();
  if(Object.hasOwn(payload,'set_inventory')){
    const before=await fetchLocalLineProduct(remoteProductId,token);
    if(before.inventory_type==='package')throw new Error('This product tracks inventory by package. Use Store → Inventory to refresh and edit its package quantities.');
  }
  await patchLocalLineProduct(remoteProductId, token, payload);
  const remoteProduct = await fetchLocalLineProduct(remoteProductId, token);
  const localPackageRows = await db
    .select()
    .from(packages)
    .where(eq(packages.productId, productId))
    .catch(() => []);
  await upsertLocalLineProductMeta(db, productId, remoteProductId, {
    status: remoteProduct?.status || null,
    visible: typeof remoteProduct?.visible === "boolean" ? (remoteProduct.visible ? 1 : 0) : null,
    trackInventory:
      typeof remoteProduct?.track_inventory === "boolean"
        ? (remoteProduct.track_inventory ? 1 : 0)
        : null,
    inventoryType: remoteProduct?.inventory_type || null,
    productInventory: parseNumber(remoteProduct?.inventory),
    packageCodesEnabled:
      typeof remoteProduct?.package_codes_enabled === "boolean"
        ? (remoteProduct.package_codes_enabled ? 1 : 0)
        : null,
    rawJson: JSON.stringify(remoteProduct || {}),
    lastSyncedAt: new Date()
  });
  await upsertLocalLinePackageMetaRows(db, productId, localPackageRows, remoteProduct?.packages || []);

  const visibleMatches =
    !Object.prototype.hasOwnProperty.call(payload, "visible") ||
    remoteProduct?.visible === payload.visible;
  const trackInventoryMatches =
    !Object.prototype.hasOwnProperty.call(payload, "track_inventory") ||
    remoteProduct?.track_inventory === payload.track_inventory;

  return { ok: visibleMatches && trackInventoryMatches && (!Object.hasOwn(payload,'set_inventory') || Number(remoteProduct?.inventory)===payload.set_inventory) };
}

async function updateLocalLinePrices(db, productId, changes, context) {
  if (!updatePrices) {
    if (changes.forcePriceSync) {
      throw new Error("Local Line price updates are disabled (LOCALLINE_UPDATE_PRICES=false).");
    }
    return { ok: null };
  }

  const saleFieldsProvided =
    Object.prototype.hasOwnProperty.call(changes, "onSale") ||
    Object.prototype.hasOwnProperty.call(changes, "saleDiscount") ||
    Boolean(changes.forcePriceSync);
  if (!saleFieldsProvided) {
    return { ok: null };
  }

  const { assertLegacyPricingPublicationAllowed } = await import('./lib/enterprisePricingService.js');
  await assertLegacyPricingPublicationAllowed([productId]);

  const token = await getLocalLineAccessToken();
  const metaRow = await getLocalLineMetaRow(db, productId);
  const remoteProductId = resolveRemoteProductId(metaRow, productId);
  if (!Number.isFinite(remoteProductId) || remoteProductId <= 0) return { ok: null };
  const remote = await fetchLocalLineProduct(remoteProductId, token);
  const payload = buildLocalLinePricePayload(context, remote, changes);
  if (isTestMode) return { ok: null, payload };
  await patchLocalLineProduct(remoteProductId, token, payload);
  confirmLocalLineVendor(await fetchLocalLineProduct(remoteProductId, token), payload.vendor);
  return { ok: true };
}

export async function loadLocalLineSyncContext(db, productId) {
  const productRows = await db.select().from(products).where(eq(products.id, productId));
  if (!productRows.length) {
    throw new Error(`Product ${productId} not found`);
  }
  const product = productRows[0];

  const vendorRows = product.vendorId
    ? await db.select().from(vendors).where(eq(vendors.id, product.vendorId))
    : [];
  const profileRows = await db
    .select()
    .from(productPricingProfiles)
    .where(eq(productPricingProfiles.productId, productId));

  const packageRows = await db.select().from(packages).where(eq(packages.productId, productId));
  const packageMetaRows = packageRows.length
    ? await db
        .select()
        .from(localLinePackageMeta)
        .where(eq(localLinePackageMeta.productId, productId))
        .catch(() => [])
    : [];

  const saleRows = await db.select().from(productSales).where(eq(productSales.productId, productId));
  const meta = await getLocalLineMetaRow(db, productId);
  const categoryRows = product.categoryId ? await db.select().from(categories).where(eq(categories.id, product.categoryId)) : [];
  return { product, categoryName: categoryRows[0]?.name || "", vendor: vendorRows[0] || null, profile: profileRows[0] || null,
    packages: packageRows, packageMeta: packageMetaRows, sale: saleRows[0] || {},
    remoteId: Number(meta?.localLineProductId) || null,
    imageUrls: await getLocalProductImageSources(db, productId) };
}

export function stageLocalLineContext(context, changes = {}) {
  assertProductWideSaleAllowed(context.profile, changes);
  const next = structuredClone(context);
  for (const key of ["visible", "trackInventory", "inventory"]) {
    if (Object.hasOwn(changes, key)) next.product[key] = changes[key];
  }
  for (const key of ["onSale", "saleDiscount"]) {
    if (Object.hasOwn(changes, key)) next.sale[key] = changes[key];
  }
  if (next.profile) Object.assign(next.profile, next.sale);
  return next;
}

export function buildLocalLinePricePayload(context, llProduct, changes = {}) {
  const { product, vendor, profile, packages: packageRows, packageMeta: packageMetaRows, sale: saleRow } = context;
  requireProductVendor(product, vendor);
  assertProductWideSaleAllowed(profile, changes);
  const vendorId = requireVendorId(context.localLineVendorId);
  const productId = product.id;
  const profileRows = profile ? [profile] : [];
  const vendorRows = vendor ? [vendor] : [];
  const packageMetaByPackageId = new Map(packageMetaRows.map(row => [Number(row.packageId), row]));
  const remotePackageIdByPackageId = new Map(packageMetaRows
    .map(row => [Number(row.packageId), Number(row.localLinePackageId)])
    .filter(([, id]) => Number.isFinite(id) && id > 0));
  const resolvedProfile = resolvePricingProfile({
    profile: profileRows[0] || null,
    product,
    packages: packageRows,
    packageMetaByPackageId,
    vendor: vendorRows[0] || null
  });
  if (Number(llProduct?.id) > 0 && (Boolean(product.excludeFromSnap) || Boolean(product.excludeFromGuest))) validateProductBasketMappings(llProduct, product, vendor.name);
  const priceLists = getPriceListDefinitions(resolvedProfile).filter(list => (!product.excludeFromGuest && !product.excludeFromSnap) || expectedLocalLineLists(product).includes(list.id));
  if (!priceLists || Object.keys(priceLists).length === 0) {
    throw new Error("No Local Line price lists are configured for this product.");
  }

  if (debugEnabled(productId)) {
    console.log("[LocalLine debug] price list config", {
      productId,
      priceListIds: priceLists.map((entry) => entry.id),
      sourceUnitPrice: resolvedProfile.sourceUnitPrice,
      unitOfMeasure: resolvedProfile.unitOfMeasure
    });
  }

  const saleEnabled =
    typeof changes.onSale !== "undefined"
      ? Boolean(changes.onSale)
      : profileRows.length
        ? Boolean(resolvedProfile.onSale)
        : Boolean(saleRow.onSale);
  const saleDiscountRaw =
    typeof changes.saleDiscount === "number"
      ? changes.saleDiscount
      : profileRows.length
        ? resolvedProfile.saleDiscount
        : saleRow.saleDiscount;
  const saleDiscount = getCustomerFacingSaleDiscount({
    ...resolvedProfile,
    onSale: saleEnabled,
    saleDiscount: Number(saleDiscountRaw || 0)
  });

  if (!packageRows.length) {
    if (debugEnabled(productId)) {
      console.log("[LocalLine debug] no packages found for product.");
    }
    throw new Error("Product must have at least one package before pushing prices to Local Line.");
  }

  const llEntries = Array.isArray(llProduct?.product_price_list_entries)
    ? llProduct.product_price_list_entries
    : [];
  const productEntryByListId = new Map(
    llEntries.map((entry) => [Number(entry.price_list), entry]).filter(([id]) => Number.isFinite(id))
  );

  if (debugEnabled(productId)) {
    console.log("[LocalLine debug] LocalLine entries", {
      entryListIds: [...productEntryByListId.keys()],
      packageCount: packageRows.length,
      saleEnabled,
      saleDiscount
    });
  }

  const packagePayloads = [];
  for (const pkg of packageRows) {
    const packageMeta = packageMetaByPackageId.get(Number(pkg.id));
    const purchasePrice =
      computePackageBasePrice(resolvedProfile, pkg, packageMeta) ??
      Number(pkg.price);
    const regularPurchasePrice =
      computePackageBasePrice(
        {
          ...resolvedProfile,
          onSale: false,
          saleDiscount: 0
        },
        pkg,
        packageMeta
      ) ??
      Number(pkg.price);
    if (!Number.isFinite(purchasePrice) || purchasePrice < 0) {
      throw new Error(`Package ${pkg.name || pkg.id} has no valid nonnegative price.`);
    }
    const llPackage = Array.isArray(llProduct?.packages)
      ? llProduct.packages.find((item) => {
          const remotePackageId = remotePackageIdByPackageId.get(Number(pkg.id)) ?? Number(pkg.id);
          return Number(item.id) === Number(remotePackageId);
        })
      : null;
    if (!llPackage) throw new Error(`Package ${pkg.name || pkg.id} has no matching Local Line package. Review its link first.`);
    const packageEntryByListId = new Map(productEntryByListId);
    if (Array.isArray(llPackage?.price_list_entries)) {
      llPackage.price_list_entries.forEach((entry) => {
        const listId = Number(entry.price_list_id ?? entry.price_list);
        if (Number.isFinite(listId)) {
          packageEntryByListId.set(listId, entry);
        }
      });
    }

    const entries = [];
    for (const list of priceLists) {
      const markup = list.markup;
      const existingEntry = packageEntryByListId.get(list.id);
      if (!existingEntry) {
        if (findCustomerPriceOverride(resolvedProfile, pkg.id, list.id)) throw new Error(`Customer pricing for ${pkg.name || pkg.id} / ${list.name} has no existing Local Line listing. Review the listing before publishing.`);
        continue;
      }
      const override = findCustomerPriceOverride(resolvedProfile, pkg.id, list.id);
      const built = override ? {
        adjustment: override.adjustment,
        adjustment_type: override.adjustmentType,
        adjustment_value: override.adjustmentValue,
        price_list: list.id,
        product_price_list_entry: Number(existingEntry.product_price_list_entry ?? existingEntry.id),
        calculated_value: customerOverridePrice(purchasePrice, override).final,
        on_sale_toggle: override.onSale,
        strikethrough_display_value: override.strikethrough,
        max_units_per_order: existingEntry.max_units_per_order ?? null
      } : buildPriceListEntry(
        purchasePrice,
        regularPurchasePrice,
        existingEntry,
        markup,
        saleEnabled,
        saleDiscount
      );
      if (built) {
        entries.push(built);
      }
    }

    if (!entries.length) {
      continue;
    }

    packagePayloads.push({
      id: remotePackageIdByPackageId.get(Number(pkg.id)) ?? Number(pkg.id),
      name: pkg.name,
      unit_price: purchasePrice,
      package_price: purchasePrice,
      package_unit_price: purchasePrice,
      inventory_per_unit: 1,
      price_list_entries: entries,
      package_code: pkg.packageCode || undefined
    });
  }

  if (!packagePayloads.length) {
    if (debugEnabled(productId)) {
      console.log("[LocalLine debug] no price list entries matched for payload.");
    }
    throw new Error("No matching Local Line package price-list entries were found. Prices were not pushed.");
  }

  const payload = {
    name: product.name,
    vendor: vendorId,
    description: product.description || "",
    package_codes_enabled: true,
    packages: packagePayloads
  };
  return payload;
}

export function buildLocalLineCreatePayload(context, productUnits) {
  const { product, packages: packageRows } = context;
  requireProductVendor(product, context.vendor);
  const vendorId = requireVendorId(context.localLineVendorId);
  if (!packageRows.length) throw new Error("Product must have at least one package before pushing to Local Line");
  const packageMetaByPackageId = new Map(context.packageMeta.map(row => [Number(row.packageId), row]));
  const resolvedProfile = resolvePricingProfile({
    profile: context.profile,
    product,
    packages: packageRows,
    packageMetaByPackageId,
    vendor: context.vendor
  });
  const priceLists = getPriceListDefinitions(resolvedProfile).filter(list => (!product.excludeFromGuest && !product.excludeFromSnap) || expectedLocalLineLists(product).includes(list.id));
  if (!priceLists.length) {
    throw new Error("No Local Line price lists are configured for this product.");
  }

  const { baseUnitId, chargeUnitId } = resolveLocalLineUnitIds(
    productUnits,
    resolvedProfile,
    packageRows
  );

  const packagePayloads = packageRows.map((pkg) => {
    const purchasePrice =
      computePackageBasePrice(resolvedProfile, pkg, packageMetaByPackageId.get(Number(pkg.id))) ??
      Number(pkg.price);
    if (!Number.isFinite(purchasePrice)) {
      throw new Error(`Package ${pkg.name || pkg.id} is missing a valid price`);
    }

    return {
      name: pkg.name || "Package",
      unit_price: purchasePrice,
      inventory_per_unit: Number(pkg.numOfItems) > 0 ? Number(pkg.numOfItems) : 1,
      package_code: pkg.packageCode || undefined,
      set_inventory:
        Number(pkg.trackInventory)
          ? parseNumber(pkg.inventory, null)
          : undefined,
      price_list_entries: priceLists.map((list) => ({ price_list: list.id }))
    };
  });

  const payload = {
    name: product.name,
    vendor: vendorId,
    description: product.description || "",
    visible: toBooleanFlag(product.visible),
    track_inventory: toBooleanFlag(product.trackInventory),
    set_inventory:
      toBooleanFlag(product.trackInventory) || Number(product.inventory) === 0
        ? parseNumber(product.inventory, 0)
        : undefined,
    base_unit_id: baseUnitId,
    charge_unit_id: chargeUnitId,
    track_type: "package",
    charge_type: "package",
    package_codes_enabled: packagePayloads.some((pkg) => Boolean(pkg.package_code)),
    packages: packagePayloads,
    product_price_list_entries: priceLists.map((list) => ({
      price_list: list.id,
      taxed: false,
      valid_for_storecredits: true
    }))
  };

  return payload;
}

export async function createLocalLineProductFromStoreProduct(db, productId) {
  const { assertLegacyPricingPublicationAllowed } = await import('./lib/enterprisePricingService.js');
  await assertLegacyPricingPublicationAllowed([productId]);
  if (!isLocalLineEnabled()) {
    throw new Error("Local Line authentication is not configured");
  }
  if (isTestMode) {
    throw new Error("Local Line test mode is enabled (LOCALLINE_TEST=true). No changes were sent to Local Line.");
  }
  if (!updatePrices) {
    throw new Error("Local Line price updates are disabled (LOCALLINE_UPDATE_PRICES=false).");
  }

  const productRows = await db.select().from(products).where(eq(products.id, productId));
  if (!productRows.length) {
    throw new Error(`Product ${productId} not found`);
  }
  const product = productRows[0];

  const existingMeta = await getLocalLineMetaRow(db, productId);
  const existingRemoteProductId = Number(existingMeta?.localLineProductId);
  const saleRows = await db.select().from(productSales).where(eq(productSales.productId, productId));
  const saleRow = saleRows[0] || null;
  if (Number.isFinite(existingRemoteProductId) && existingRemoteProductId > 0) {
    const updateResult = await updateLocalLineForProduct(db, productId, {
      visible: product.visible,
      trackInventory: product.trackInventory,
      inventory: product.inventory,
      onSale: saleRow?.onSale ?? 0,
      saleDiscount:
        saleRow?.saleDiscount === null || typeof saleRow?.saleDiscount === "undefined"
          ? 0
          : Number(saleRow.saleDiscount),
      forcePriceSync: true,
      forceImageSync: true
    });
    const failureMessage = getLocalLineUpdateFailureMessage(updateResult);
    if (failureMessage) {
      throw new Error(failureMessage);
    }
    return {
      ok: true,
      ...updateResult,
      alreadyLinked: true,
      localLineProductId: existingRemoteProductId
    };
  }

  const context = await loadLocalLineSyncContext(db, productId);
  const packageRows = context.packages;
  const token = await getLocalLineAccessToken();
  context.localLineVendorId = await resolveLocalLineVendor(context, token);
  const payload = buildLocalLineCreatePayload(context, await fetchLocalLineProductUnits(token));

  const createdProduct = await createLocalLineProduct(token, payload);
  const createdProductId = Number(createdProduct?.id);
  if (!Number.isFinite(createdProductId) || createdProductId <= 0) {
    throw new Error("Local Line create response did not include a product id");
  }

  try {
    // Save the link before further API calls so a failed follow-up can be retried
    // as an update rather than creating another remote product.
    await upsertLocalLineProductMeta(db, productId, createdProductId, {
      status: createdProduct.status || "created",
      rawJson: JSON.stringify(createdProduct)
    });
    await upsertLocalLinePackageMetaRows(db, productId, packageRows, createdProduct.packages || []);

    const updateResult = await updateLocalLineForProduct(db, productId, {
      visible: product.visible,
      trackInventory: product.trackInventory,
      inventory: product.inventory,
      onSale: saleRow?.onSale ?? 0,
      saleDiscount:
        saleRow?.saleDiscount === null || typeof saleRow?.saleDiscount === "undefined"
          ? 0
          : Number(saleRow.saleDiscount),
      forcePriceSync: true,
      forceImageSync: true
    });
    const failureMessage = getLocalLineUpdateFailureMessage(updateResult);
    if (failureMessage) throw new Error(failureMessage);
    return {
      ok: true,
      ...updateResult,
      alreadyLinked: false,
      localLineProductId: createdProductId
    };
  } catch (error) {
    throw new Error(`Local Line product ${createdProductId} was created, but completing the push failed: ${error.message}`);
  }
}

export async function updateLocalLineForProduct(db, productId, changes = {}) {
  const { assertLegacyPricingPublicationAllowed } = await import('./lib/enterprisePricingService.js');
  await assertLegacyPricingPublicationAllowed([productId]);
  if (!isLocalLineEnabled()) {
    throw new Error("Local Line authentication is not configured");
  }
  if (isTestMode) {
    throw new Error("Local Line test mode is enabled (LOCALLINE_TEST=true). No changes were sent to Local Line.");
  }
  const metaRow = await getLocalLineMetaRow(db, productId);
  const remoteProductId = resolveRemoteProductId(metaRow, productId);
  if (!Number.isFinite(remoteProductId) || remoteProductId <= 0) {
    throw new Error("This product only exists locally. Use Push Product to create it in Local Line first.");
  }

  const context = await loadLocalLineSyncContext(db, productId);
  const token = await getLocalLineAccessToken();
  context.localLineVendorId = await resolveLocalLineVendor(context, token);
  const publishesPrices = updatePrices && (changes.forcePriceSync || Object.hasOwn(changes, "onSale") || Object.hasOwn(changes, "saleDiscount"));
  if (!publishesPrices) confirmLocalLineVendor(await fetchLocalLineProduct(remoteProductId, token), context.localLineVendorId);
  const inventoryResult = await updateLocalLineInventory(db, productId, changes);
  const priceResult = await updateLocalLinePrices(db, productId, changes, context);
  const imageResult = await updateLocalLineImages(db, productId, changes);
  confirmLocalLineVendor(await fetchLocalLineProduct(remoteProductId, token), context.localLineVendorId);

  return {
    inventoryOk: inventoryResult.ok ?? null,
    priceOk: priceResult.ok ?? null,
    imagesOk: imageResult.ok ?? null
  };
}

export async function deleteLocalLineProductById(productId) {
  if (!isLocalLineEnabled()) {
    throw new Error("Local Line authentication is not configured");
  }

  const remoteProductId = Number(productId);
  if (!Number.isSafeInteger(remoteProductId) || remoteProductId <= 0) {
    throw new Error("Invalid Local Line product id");
  }

  const token = await getLocalLineAccessToken();
  const result = { ok: true, localLineProductId: remoteProductId };
  if (await localLineProductIsDeleted(remoteProductId, token)) return result;

  let deleteError;
  try {
    await deleteLocalLineProduct(remoteProductId, token);
  } catch (error) {
    deleteError = error;
  }
  let deleted;
  try {
    deleted = await localLineProductIsDeleted(remoteProductId, token);
  } catch (error) {
    throw new Error("Could not confirm the Local Line deletion. The local product was retained. Retry to check its current status.", { cause: error });
  }
  if (!deleted) {
    throw deleteError || new Error("Local Line still lists this product. The local product was retained.");
  }
  return result;
}

// Shared adapter primitives. Callers must enforce reviewed payloads and permissions.
export { buildInventoryPayload, fetchLocalLineProduct, patchLocalLineProduct,
  createLocalLineProduct, fetchLocalLineProductUnits, createLocalLineProductImage,
  upsertLocalLineProductMeta, upsertLocalLinePackageMetaRows };
