import { productBasketFlags, BASKET_FLAG_KEYS } from '../lib/productBasketEligibility.js';
import { copyEnterprisePricing } from "../lib/duplicateEnterprisePricing.js";
import { ensureEnterprisePricingSchema } from "../lib/enterprisePricingSchema.js";
import { requireProductPricingUnit } from '../lib/productPricingUnitInput.js';
import productSyncRouter from "./productSync.js";
import enterprisePricingRouter from "./enterprisePricing.js";
import enterprisePromotionsRouter from "./enterprisePromotions.js";
import { assertLegacyPricingPublicationAllowed, assertNoMigratedLegacySquarePublication } from "../lib/enterprisePricingService.js";
import { saveInventoryToLocalLine, saveInventoryBatch, refreshFullFarmInventory } from "../lib/inventorySync.js";
import { withSyncLock } from "../lib/productSyncSchema.js";
import { saveProductFarmStock } from "../lib/productFarmStock.js";
import { farmInventorySnapshot } from "../lib/farmInventory.js";
import { validateVendorAssignment, validateSavedProductVendor } from "../lib/productVendor.js";
import { buildPricelistWhereClause, PRICELIST_PENDING_REMOTE_APPLY_SQL, PRODUCT_ON_SALE_SQL } from "../lib/productWorkspaceFilters.js";
import express from "express";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import multer from "multer";
import xlsx from "xlsx";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { DeleteObjectCommand, S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import {
  ensureMarketingSchema,
  ensureScheduledPricelistSchema,
  ensureSubscriberCaptureSchema,
  ensureSiteContentSchema,
  ensureSubscriptionPortalSchema,
  ensureSquareSyncSchema,
  ensureAdminAccessSchema,
  ensureAdminPricelistIndexes,
  ensureLocalLineSyncSchema,
  ensureLiabilityReleaseSchema,
  ensureProductPricingSchema,
  ensureVendorPricingSchema,
  getDb,
  getPool,
  isMissingTableError
} from "../db.js";
import { and, eq, inArray } from "drizzle-orm";
import {
  categories,
  dropSites,
  marketingCampaigns,
  marketingClickEvents,
  marketingSessions,
  marketingSubscriberEvents,
  marketingUtmLinks,
  localLinePackageMeta,
  localLinePriceListEntries,
  localLineProductMeta,
  localLineSyncCursors,
  localLineSyncIssues,
  packagePriceListMemberships,
  packages,
  productMedia,
  productImages,
  productPricingProfiles,
  products,
  productSales,
  recipes,
  reviews,
  siteContentBlocks,
  subscribeLeads,
  tags,
  users,
  vendors
} from "../schema.js";
import { requireAdmin, requireAdminPermission, requireAdminSession } from "../middleware/auth.js";
import { getGoogleDrivePublishStatus } from "../lib/googleDrivePublishing.js";
import {
  createLocalLineProductFromStoreProduct,
  deleteLocalLineProductById,
  fetchAllLocalLineFulfillmentStrategies,
  fetchLocalLineOrdersPage,
  isLocalLineEnabled,
  updateLocalLineForProduct
} from "../localLine.js";
import { getLocalLineAccessToken, getLocalLineBaseUrl } from "../localLineAuth.js";
import {
  getLatestLocalLinePullJob,
  getLatestLocalLinePullJobs,
  getLocalLinePullJob,
  startLocalLinePullJob
} from "../lib/localLinePullJobs.js";
import { getLatestPersistedLocalLineJobRun } from "../lib/localLineJobStore.js";
import {
  syncLocalLineFulfillmentStrategiesToStore as runLocalLineFulfillmentSync,
  syncLocalLineOrdersToStore as runLocalLineOrdersSync
} from "../lib/localLineAutomationSync.js";
import {
  getLatestLocalLineFullSyncJob,
  getLocalLineFullSyncJob,
  startLocalLineFullSyncJob
} from "../lib/localLineFullSyncJobs.js";
import {
  computeProductPricingSnapshot,
  getPriceListDefinitions,
  isNoMarkupProduct,
  isSourcePricingVendor
} from "../lib/productPricing.js";
import { hasAdminPermission, PRODUCT_DELETE_ROLES } from "../lib/adminRoles.js";
import { saveProductMarkupOverride } from "../lib/productMarkup.js";
import { saveCustomerPriceOverrides } from '../lib/customerPriceOverrideSave.js';
import { assertProductWideSaleAllowed } from '../lib/customerPriceOverrides.js';
import { prepareProductImageUpload } from "../lib/productImageUpload.js";
import {
  authenticateLocalAdminWithTimesheets,
  issueAdminToken,
  shouldUseTimesheetsAdminAuth
} from "../lib/timesheetsAuth.js";
import {
  applyTimesheetsUserSync,
  previewTimesheetsUserSync
} from "../lib/timesheetsUserSync.js";
import { runLocalLineAudit } from "../scripts/auditLocalLineSync.js";
import {
  exportMasterPricelist,
  isGooglePricelistVendorName
} from "../scripts/exportMasterPricelist.js";
import {
  DASHBOARD_SHEET_ID,
  importLocalLineSubscriberHistory,
  publishLocalLineDashboard,
  syncLocalLineSubscriberSnapshotCache
} from "../lib/dashboardPublisher.js";
import {
  ADMIN_ROLE_DEFINITIONS,
  normalizeAdminRoleKeys
} from "../lib/adminRoles.js";
import { sendPasswordResetForUser } from "../lib/passwordReset.js";
import {
  listMemberLocalLineCreditStatus,
  processPausedMemberHerdshareBilling,
  syncMemberLocalLineCredits,
  syncMemberLocalLinePurchaseDebits,
  reconcileMemberLocalLineOrderRefund
} from "../lib/memberPortalSync.js";
import {
  commitLegacyImport,
  ensureDefaultLiabilityReleaseTemplates,
  listLiabilityReleaseTemplates,
  listSignedLiabilityReleases,
  publishLiabilityReleaseTemplate,
  updateLiabilityReleaseSubmissionStatus,
  upsertLiabilityReleaseTemplate,
  validateLegacyImport
} from "../lib/liabilityReleases.js";
import { buildDropSitePerformancePayload } from "../lib/dropSitePerformance.js";
import {
  cancelScheduledPricelistBatch,
  createScheduledPricelistBatch,
  getScheduledPricelistBatch,
  listScheduledPricelistBatches,
  retryScheduledPricelistBatch,
  runScheduledPricelistBatch
} from "../lib/scheduledPricelistReleases.js";
import {
  applySquarePrices,
  approveSquareVariationLink,
  auditSquarePrices,
  buildSquareMatchReview,
  getSquareStatus,
  syncSquareCatalogCache,
  unlinkSquareVariation
} from "../lib/squareStoreSync.js";
import { previewSquareProductCreation, applySquareProductCreation } from "../lib/squareProductCreation.js";

import { listLocalLineEventTransfers } from '../lib/memberCreditTransfers.js';
import { runMemberFinancialMaintenance } from '../lib/memberFinancialMaintenance.js';
import { stripeMode, cents } from '../lib/memberFinancialOperations.js';
import { saveVerifiedLocalLineLink, approveLocalLineCreditStartingPoint } from '../lib/memberExternalLinks.js';
const router = express.Router();
const upload = multer({ storage: multer.memoryStorage() });
const CONTENT_EDITOR_ROLES = ["content_editor", "marketing_admin"];
const ORDER_VIEW_ROLES = ADMIN_ROLE_DEFINITIONS.map((role) => role.key).filter(
  (roleKey) => !["content_editor", "blog_newsletter_editor", "event_editor"].includes(roleKey)
);

function serializeSiteContentBlock(row) {
  return {
    id: row.id,
    page: row.page,
    section: row.section,
    field: row.field,
    label: row.label || "",
    value: row.value || "",
    inputType: row.inputType || "textarea",
    sortOrder: Number(row.sortOrder || 0),
    updatedByUserId: row.updatedByUserId || null,
    updatedAt: row.updatedAt || null,
    createdAt: row.createdAt || null
  };
}

router.use(async (_req, _res, next) => {
  await ensureProductPricingSchema().catch((error) => {
    console.warn("Product pricing schema bootstrap skipped:", error.message);
  });
  await ensureVendorPricingSchema().catch((error) => {
    console.warn("Vendor pricing schema bootstrap skipped:", error.message);
  });
  await ensureLiabilityReleaseSchema().catch((error) => {
    console.warn("Liability release schema bootstrap skipped:", error.message);
  });
  await ensureSiteContentSchema().catch((error) => {
    console.warn("Site content schema bootstrap skipped:", error.message);
  });
  await ensureSquareSyncSchema().catch((error) => {
    console.warn("Square schema bootstrap skipped:", error.message);
  });
  next();
});

router.use("/product-sync", productSyncRouter);
router.use("/enterprise-pricing", enterprisePricingRouter);
router.use("/enterprise-promotions", enterprisePromotionsRouter);
router.put("/products/:id/farm-stock", requireAdminPermission(["inventory_admin", "pricing_admin", "local_pricelist_admin"]), async (req, res) => {
  try { res.json(await saveProductFarmStock(req.params.id, req.body, req.admin)); }
  catch (error) { res.status(error.status || 400).json({ error: error.message, ...(error.farmStockConflict ? { farmStockConflict: error.farmStockConflict } : {}) }); }
});

router.post('/products/inventory/refresh', requireAdminPermission(['inventory_admin','pricing_admin','pricing_editor','pricing_publisher','local_pricelist_admin','localline_pull','localline_push']), async(req,res)=>{
 try{res.json(await refreshFullFarmInventory(req.body?.productIds));}catch(e){res.status(e.status||400).json({error:e.message});}
});
router.post('/products/inventory/batch', requireAdminPermission(['inventory_admin','pricing_admin','local_pricelist_admin']), async(req,res)=>{
  try{res.json(await saveInventoryBatch(req.body?.items,req.admin));}
  catch(error){res.status(error.status || 400).json({error:error.message});}
});
router.post("/products/:id/inventory", requireAdminPermission(["inventory_admin", "pricing_admin", "local_pricelist_admin"]), async (req, res) => {
  try {
    if((Object.hasOwn(req.body?.changes||{},'inventory')||req.body?.changes?.packageInventory) && !req.body?.expectedInventory) return res.status(428).json({error:'Refresh FF inventory before editing its quantity.'});
    res.json(await saveInventoryToLocalLine(req.params.id, req.body?.changes, req.admin, req.body?.expectedInventory)); }
  catch (error) { res.status(error.status || 400).json({ error: error.message, ...(error.inventoryConflict ? {inventoryConflict:error.inventoryConflict} : {}) }); }
});

let spacesClient = null;

function getSpacesClient() {
  if (!spacesClient) {
    spacesClient = new S3Client({
      region: process.env.DO_SPACES_REGION || "sfo3",
      endpoint: process.env.DO_SPACES_ENDPOINT,
      credentials: {
        accessKeyId: process.env.DO_SPACES_KEY,
        secretAccessKey: process.env.DO_SPACES_SECRET
      }
    });
  }
  return spacesClient;
}

function buildPublicUrl(key) {
  const base = process.env.DO_SPACES_PUBLIC_BASE_URL;
  if (base) return `${base.replace(/\/$/, "")}/${key}`;
  return `${process.env.DO_SPACES_ENDPOINT}/${process.env.DO_SPACES_BUCKET}/${key}`;
}

function extractSpacesKeyFromPublicUrl(url) {
  if (!url) return null;

  try {
    const parsed = new URL(String(url));
    const configuredPublicBase = process.env.DO_SPACES_PUBLIC_BASE_URL;
    if (configuredPublicBase) {
      const baseUrl = new URL(configuredPublicBase);
      const basePath = baseUrl.pathname.replace(/\/$/, "");
      const urlPath = parsed.pathname || "";
      if (parsed.origin === baseUrl.origin && urlPath.startsWith(`${basePath}/`)) {
        return decodeURIComponent(urlPath.slice(basePath.length + 1));
      }
    }

    const endpoint = process.env.DO_SPACES_ENDPOINT;
    const bucket = process.env.DO_SPACES_BUCKET;
    if (endpoint && bucket) {
      const endpointUrl = new URL(endpoint);
      const bucketPath = `/${bucket}/`;
      if (parsed.origin === endpointUrl.origin && parsed.pathname.startsWith(bucketPath)) {
        return decodeURIComponent(parsed.pathname.slice(bucketPath.length));
      }
      if (
        parsed.protocol === endpointUrl.protocol &&
        parsed.hostname === `${bucket}.${endpointUrl.hostname}`
      ) {
        return decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
      }
    }
  } catch (_error) {
    return null;
  }

  return null;
}

function hasSpacesUploadConfig() {
  return Boolean(
    process.env.DO_SPACES_BUCKET &&
    process.env.DO_SPACES_ENDPOINT &&
    process.env.DO_SPACES_KEY &&
    process.env.DO_SPACES_SECRET
  );
}

function toNumber(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function toTimestamp(value) {
  const timestamp = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function toDbDecimal(value) {
  const numeric = toNumber(value);
  return numeric === null ? null : numeric;
}

function normalizeVendorMarkupInput(value) {
  const numeric = toNumber(value);
  if (numeric === null || numeric <= 0) return null;
  return numeric;
}

function normalizeVendorSourceMultiplierInput(value) {
  const numeric = toNumber(value);
  if (numeric === null || numeric <= 0) return null;
  return numeric;
}

function isSourcePricingVendorName(value) {
  return isSourcePricingVendor({ name: value });
}

async function syncVendorPricingDefaultsForProducts(connection, vendorRecord, defaults = {}) {
  const vendorId = Number(vendorRecord?.id);
  const priceListMarkup = normalizeVendorMarkupInput(defaults.priceListMarkup);
  const sourceMultiplier = normalizeVendorSourceMultiplierInput(defaults.sourceMultiplier);
  if (!Number.isFinite(vendorId) || (!priceListMarkup && !sourceMultiplier)) {
    return 0;
  }

  const isSourceVendor = isSourcePricingVendorName(vendorRecord?.name);
  const updates = [];
  const params = [];

  if (priceListMarkup !== null) {
    const markup = isSourceVendor ? "?" : "COALESCE(pp.markup_override, ?)";
    updates.push(
      `pp.guest_markup = CASE WHEN LOWER(p.name) LIKE '%deposit%' THEN 0 ELSE ${markup} END`,
      `pp.member_markup = CASE WHEN LOWER(p.name) LIKE '%deposit%' THEN 0 ELSE ${markup} END`,
      `pp.herd_share_markup = CASE WHEN LOWER(p.name) LIKE '%deposit%' THEN 0 ELSE ${markup} END`,
      `pp.snap_markup = CASE WHEN LOWER(p.name) LIKE '%deposit%' THEN 0 ELSE ${markup} END`
    );
    params.push(priceListMarkup, priceListMarkup, priceListMarkup, priceListMarkup);
  }

  if (isSourceVendor && sourceMultiplier !== null) {
    updates.push(
      "pp.source_multiplier = CASE WHEN LOWER(p.name) LIKE '%deposit%' THEN pp.source_multiplier ELSE ? END"
    );
    params.push(sourceMultiplier);
  }

  updates.push(
    "pp.remote_sync_status = 'pending'",
    "pp.remote_sync_message = 'Vendor pricing defaults updated. Apply to remote store pending.'",
    "pp.price_changed_at = NOW()",
    "pp.updated_at = NOW()"
  );
  params.push(vendorId);

  const [result] = await connection.query(
    `
      UPDATE product_pricing_profiles pp
      JOIN products p ON p.id = pp.product_id
      SET ${updates.join(", ")}
      WHERE p.vendor_id = ?
    `,
    params
  );

  return Number(result?.affectedRows || 0);
}

function normalizeCategoryName(value) {
  return String(value || "").trim().toLowerCase();
}

function isMembershipCategoryName(value) {
  return normalizeCategoryName(value) === "membership";
}

function toActiveFlag(value) {
  return value === false || value === 0 || value === "0" ? 0 : 1;
}

function toBooleanFlag(value, fallback = false) {
  if (value === null || typeof value === "undefined" || value === "") {
    return fallback;
  }
  return Number(value) ? true : Boolean(value);
}

function toInventoryValue(value, fallback = 0) {
  const numeric = toOptionalInteger(value, fallback);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function resolveAdminProductPricingProfile({
  product = null,
  packageRows = [],
  packageMetaRows = [],
  pricingProfile = null,
  saleRow = null,
  vendor = null
}) {
  const productId = Number(product?.id ?? pricingProfile?.productId);
  if (!Number.isFinite(productId)) return pricingProfile || null;
  if (!isSourcePricingVendor(vendor)) {
    const snapshot = computeProductPricingSnapshot({ product, vendor, packages: packageRows, profile: pricingProfile });
    return { ...pricingProfile, customerPriceOverrides: snapshot.profile.customerPriceOverrides,
      customerPriceLists: getPriceListDefinitions(snapshot.profile).map(({id,key,name}) => ({id,key,name})) };
  }

  const mergedProfile = {
    ...(pricingProfile || {}),
    productId,
    onSale: saleRow?.onSale ?? pricingProfile?.onSale ?? 0,
    saleDiscount: saleRow?.saleDiscount ?? pricingProfile?.saleDiscount ?? 0
  };
  const packageMetaByPackageId = new Map(
    (packageMetaRows || [])
      .map((row) => [Number(row.packageId), row])
      .filter(([packageId]) => Number.isFinite(packageId))
  );
  const snapshot = computeProductPricingSnapshot({
    product,
    packages: packageRows || [],
    packageMetaByPackageId,
    vendor,
    profile: mergedProfile
  });

  return {
    ...mergedProfile,
    ...snapshot.profile,
    remoteSyncStatus: pricingProfile?.remoteSyncStatus || "not-applied",
    remoteSyncMessage: pricingProfile?.remoteSyncMessage || "",
    remoteSyncedAt: pricingProfile?.remoteSyncedAt || null,
    createdAt: pricingProfile?.createdAt || null,
    updatedAt: pricingProfile?.updatedAt || null
  };
}

function isEmailAddress(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim());
}

function toOptionalInteger(value, fallback = null) {
  if (value === null || value === "" || typeof value === "undefined") {
    return fallback;
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function toNullableString(value) {
  if (value === null || typeof value === "undefined") return null;
  const trimmed = String(value).trim();
  return trimmed ? trimmed : null;
}

const SUBSCRIBE_LEAD_STATUS_LABELS = {
  new: "New",
  in_progress: "In progress",
  guest: "Guest",
  won: "Won",
  lost: "Lost"
};

const SUBSCRIBE_LEAD_STATUS_VALUES = new Set(Object.keys(SUBSCRIBE_LEAD_STATUS_LABELS));

function normalizeSubscribeLeadStatus(value) {
  const normalized = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (normalized === "new") return "new";
  if (normalized === "in_progress") return "in_progress";
  if (normalized === "guest") return "guest";
  if (normalized === "won") return "won";
  if (normalized === "lost" || normalized === "inactive") return "lost";
  return "new";
}

function formatSubscribeLeadStatusLabel(value) {
  return SUBSCRIBE_LEAD_STATUS_LABELS[normalizeSubscribeLeadStatus(value)] || "New";
}

function normalizeSubscribeLeadStatusFilter(value) {
  const normalized = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (!normalized || normalized === "all" || normalized === "all_statuses") return "all";
  if (normalized === "inactive") return "lost";
  return SUBSCRIBE_LEAD_STATUS_VALUES.has(normalized) ? normalized : "all";
}

function isTruthyQueryValue(value) {
  return ["1", "true", "yes", "on"].includes(String(value || "").trim().toLowerCase());
}

function serializeSubscribeLead(row = {}) {
  return {
    ...row,
    status: normalizeSubscribeLeadStatus(row.status)
  };
}

function filterSubscribeLeadRows(
  rows = [],
  { includeInactive = false, includeLost = includeInactive, statusFilter = "all" } = {}
) {
  const normalizedStatusFilter = normalizeSubscribeLeadStatusFilter(statusFilter);
  if (normalizedStatusFilter !== "all") {
    return rows.filter((row) => normalizeSubscribeLeadStatus(row.status) === normalizedStatusFilter);
  }
  if (includeLost) return rows;
  return rows.filter((row) => normalizeSubscribeLeadStatus(row.status) !== "lost");
}

function sortSubscribeLeadRows(rows = []) {
  return rows.slice().sort((left, right) => {
    const leftTime = toTimestamp(left.submittedAt || left.createdAt);
    const rightTime = toTimestamp(right.submittedAt || right.createdAt);
    return rightTime - leftTime || Number(right.id || 0) - Number(left.id || 0);
  });
}

const TEST_SUBSCRIBE_SIGNUP_NAMES = new Set(["john deck", "laura wayte"]);

function normalizeMarketingText(value) {
  return String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function getSignupName(row = {}) {
  return normalizeMarketingText([row.firstName, row.lastName].filter(Boolean).join(" "));
}

function isTestSubscribeSignup(row = {}, linkedLead = null) {
  return [row, linkedLead].some((candidate) => {
    const name = getSignupName(candidate || {});
    return name && TEST_SUBSCRIBE_SIGNUP_NAMES.has(name);
  });
}

function isReportableSubscribeLead(row = {}) {
  return normalizeSubscribeLeadStatus(row.status) !== "lost" && !isTestSubscribeSignup(row);
}

function parseJsonObject(value) {
  if (!value) return {};
  try {
    const parsed = JSON.parse(String(value));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (_error) {
    return {};
  }
}

function appendQueryParams(target, queryValue) {
  const query = String(queryValue || "").trim().replace(/^\?/, "");
  if (!query) return;
  for (const [key, value] of new URLSearchParams(query)) {
    if (!target.has(key)) target.set(key, value);
  }
}

function appendUrlQueryParams(target, urlValue) {
  const value = String(urlValue || "").trim();
  if (!value) return;
  try {
    const parsed = new URL(value);
    appendQueryParams(target, parsed.search);
    const hash = String(parsed.hash || "");
    const hashQueryIndex = hash.indexOf("?");
    if (hashQueryIndex >= 0) {
      appendQueryParams(target, hash.slice(hashQueryIndex + 1).split("#")[0]);
    }
  } catch (_error) {
    // Ignore invalid or relative URLs; explicit stored fields still cover attribution.
  }
}

function collectMarketingParams(row = {}, linkedLead = null, session = null) {
  row = row || {};
  const params = new URLSearchParams();
  const rawPayload = parseJsonObject(linkedLead?.rawJson || row.rawJson);
  appendQueryParams(params, rawPayload.queryString);
  appendQueryParams(params, row.queryString);
  appendUrlQueryParams(params, rawPayload.pageUrl);
  appendUrlQueryParams(params, row.pageUrl);
  appendUrlQueryParams(params, session?.landingUrl);
  return params;
}

function getFirstValue(...values) {
  for (const value of values) {
    const trimmed = String(value || "").trim();
    if (trimmed) return trimmed;
  }
  return "";
}

function isPaidMarketingMedium(value) {
  const normalized = normalizeMarketingText(value).replace(/[_-]+/g, "-");
  return /\b(ad|ads|cpc|cpm|display|paid|paid-social|ppc|retargeting)\b/.test(normalized);
}

function formatMarketingSourceLabel(value) {
  const normalized = String(value || "").trim();
  if (!normalized) return "";
  return normalized
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function deriveMarketingSource(row = {}, { linkedLead = null, session = null, link = null } = {}) {
  row = row || {};
  const params = collectMarketingParams(row, linkedLead, session);
  const rawPayload = parseJsonObject(linkedLead?.rawJson || row.rawJson);
  const utmSource = getFirstValue(
    row.utmSource,
    linkedLead?.utmSource,
    session?.utmSource,
    params.get("utm_source")
  );
  const utmMedium = getFirstValue(
    row.utmMedium,
    linkedLead?.utmMedium,
    session?.utmMedium,
    params.get("utm_medium")
  );
  const referrerUrl = getFirstValue(
    row.referrerUrl,
    linkedLead?.referrerUrl,
    session?.referrerUrl,
    rawPayload.referrerUrl
  );
  const referrerHost = deriveHostFromUrl(referrerUrl);
  const utmSourceLower = normalizeMarketingText(utmSource);
  const utmMediumLower = normalizeMarketingText(utmMedium);
  const referrerHostLower = normalizeMarketingText(referrerHost);

  if (params.get("fbclid")) {
    return { label: "Facebook Ads", detail: "fbclid", referrerHost };
  }
  if (params.get("gclid") || params.get("gbraid") || params.get("wbraid")) {
    return { label: "Google Ads", detail: "google click id", referrerHost };
  }
  if (params.get("msclkid")) {
    return { label: "Microsoft Ads", detail: "msclkid", referrerHost };
  }
  if (params.get("ttclid")) {
    return { label: "TikTok Ads", detail: "ttclid", referrerHost };
  }

  if (utmSourceLower) {
    if (
      /(^|\b)(facebook|fb|meta|instagram|ig)(\b|$)/.test(utmSourceLower) &&
      isPaidMarketingMedium(utmMediumLower)
    ) {
      return { label: "Facebook Ads", detail: `utm_source=${utmSource}`, referrerHost };
    }
    if (/google|adwords/.test(utmSourceLower) && isPaidMarketingMedium(utmMediumLower)) {
      return { label: "Google Ads", detail: `utm_source=${utmSource}`, referrerHost };
    }
    return {
      label: formatMarketingSourceLabel(utmSource),
      detail: utmMedium ? `utm_medium=${utmMedium}` : "utm_source",
      referrerHost
    };
  }

  if (/facebook\.com|fb\.com|instagram\.com/.test(referrerHostLower)) {
    return { label: "Facebook Referral", detail: referrerHost, referrerHost };
  }
  if (/google\./.test(referrerHostLower)) {
    return { label: "Google Referral", detail: referrerHost, referrerHost };
  }
  if (referrerHost) {
    return { label: referrerHost, detail: "referrer", referrerHost };
  }
  if (link || row.csaLinkSlug || linkedLead?.csaLinkSlug) {
    return { label: "Tracked Link", detail: link?.slug || row.csaLinkSlug || linkedLead?.csaLinkSlug || "", referrerHost };
  }
  return { label: "Direct / Unknown", detail: "", referrerHost };
}

function resolveMarketingRecordAttribution(
  row = {},
  { linkedLead = null, campaignById, campaignBySlug, linkById, linkBySlug, sessionById, sessionByToken }
) {
  const session =
    sessionById.get(Number(row.sessionId)) ||
    sessionByToken.get(String(row.csaTrackToken || linkedLead?.csaTrackToken || "")) ||
    null;
  const link =
    linkById.get(Number(row.utmLinkId)) ||
    linkBySlug.get(String(row.csaLinkSlug || linkedLead?.csaLinkSlug || "")) ||
    linkById.get(Number(session?.utmLinkId)) ||
    null;
  const campaign =
    campaignById.get(Number(row.campaignId)) ||
    campaignBySlug.get(String(row.csaCampaignSlug || linkedLead?.csaCampaignSlug || "")) ||
    (link ? campaignById.get(Number(link.campaignId)) : null) ||
    campaignById.get(Number(session?.campaignId)) ||
    null;
  const source = deriveMarketingSource(row, { linkedLead, session, link });
  return { campaign, link, session, source };
}

function buildMarketingConversionRecords({
  leadRows = [],
  subscriberRows = [],
  campaignById,
  campaignBySlug,
  linkById,
  linkBySlug,
  sessionById,
  sessionByToken
}) {
  const leadById = new Map(leadRows.map((row) => [Number(row.id), row]));
  const reportableLeadById = new Map(
    leadRows.filter(isReportableSubscribeLead).map((row) => [Number(row.id), row])
  );
  const seenLeadIds = new Set();
  const records = [];
  const sortedSubscriberRows = subscriberRows.slice().sort((left, right) => {
    const leftTime = toTimestamp(left.subscribedAt || left.createdAt);
    const rightTime = toTimestamp(right.subscribedAt || right.createdAt);
    return rightTime - leftTime || Number(right.id || 0) - Number(left.id || 0);
  });

  for (const event of sortedSubscriberRows) {
    const leadId = Number(event.subscribeLeadId);
    const linkedLead = leadById.get(leadId) || null;
    if (linkedLead && !isReportableSubscribeLead(linkedLead)) continue;
    if (!linkedLead && isTestSubscribeSignup(event)) continue;
    if (Number.isFinite(leadId) && leadId > 0) {
      if (seenLeadIds.has(leadId)) continue;
      seenLeadIds.add(leadId);
    }
    const attribution = resolveMarketingRecordAttribution(event, {
      linkedLead,
      campaignById,
      campaignBySlug,
      linkById,
      linkBySlug,
      sessionById,
      sessionByToken
    });
    records.push({
      id: `subscriber-${event.id}`,
      sourceRecordType: "subscriber_event",
      subscribeLeadId: Number.isFinite(leadId) && leadId > 0 ? leadId : null,
      subscriberEventId: event.id,
      subscribedAt: event.subscribedAt || linkedLead?.submittedAt || event.createdAt || linkedLead?.createdAt,
      campaignId: attribution.campaign?.id || null,
      campaignSlug: attribution.campaign?.slug || event.csaCampaignSlug || linkedLead?.csaCampaignSlug || null,
      campaignName: attribution.campaign?.name || null,
      linkId: attribution.link?.id || null,
      linkSlug: attribution.link?.slug || event.csaLinkSlug || linkedLead?.csaLinkSlug || null,
      linkLabel: attribution.link?.label || null,
      email: event.email || linkedLead?.email || null,
      firstName: event.firstName || linkedLead?.firstName || null,
      lastName: event.lastName || linkedLead?.lastName || null,
      city: event.city || linkedLead?.city || null,
      postalCode: event.postalCode || linkedLead?.postalCode || null,
      selectedDropSite: event.selectedDropSite || linkedLead?.selectedDropSite || null,
      leadStatus: linkedLead ? normalizeSubscribeLeadStatus(linkedLead.status) : null,
      sourceHost: event.sourceHost || linkedLead?.sourceHost || attribution.session?.sourceHost || null,
      sourceLabel: attribution.source.label,
      sourceDetail: attribution.source.detail,
      referrerHost: attribution.source.referrerHost,
      referrerUrl: event.referrerUrl || linkedLead?.referrerUrl || attribution.session?.referrerUrl || null,
      utmSource: event.utmSource || linkedLead?.utmSource || attribution.session?.utmSource || null,
      utmMedium: event.utmMedium || linkedLead?.utmMedium || attribution.session?.utmMedium || null,
      utmCampaign: event.utmCampaign || linkedLead?.utmCampaign || attribution.session?.utmCampaign || null,
      utmContent: event.utmContent || linkedLead?.utmContent || attribution.session?.utmContent || null,
      messageFocus: event.messageFocus || linkedLead?.messageFocus || attribution.link?.messageFocus || attribution.campaign?.messageFocus || null,
      matchMethod: event.matchMethod || "subscriber_event"
    });
  }

  for (const lead of reportableLeadById.values()) {
    const leadId = Number(lead.id);
    if (seenLeadIds.has(leadId)) continue;
    const attribution = resolveMarketingRecordAttribution(lead, {
      linkedLead: lead,
      campaignById,
      campaignBySlug,
      linkById,
      linkBySlug,
      sessionById,
      sessionByToken
    });
    records.push({
      id: `lead-${lead.id}`,
      sourceRecordType: "subscribe_lead",
      subscribeLeadId: leadId,
      subscriberEventId: null,
      subscribedAt: lead.submittedAt || lead.createdAt,
      campaignId: attribution.campaign?.id || null,
      campaignSlug: attribution.campaign?.slug || lead.csaCampaignSlug || null,
      campaignName: attribution.campaign?.name || null,
      linkId: attribution.link?.id || null,
      linkSlug: attribution.link?.slug || lead.csaLinkSlug || null,
      linkLabel: attribution.link?.label || null,
      email: lead.email || null,
      firstName: lead.firstName || null,
      lastName: lead.lastName || null,
      city: lead.city || null,
      postalCode: lead.postalCode || null,
      selectedDropSite: lead.selectedDropSite || null,
      leadStatus: normalizeSubscribeLeadStatus(lead.status),
      sourceHost: lead.sourceHost || attribution.session?.sourceHost || null,
      sourceLabel: attribution.source.label,
      sourceDetail: attribution.source.detail,
      referrerHost: attribution.source.referrerHost,
      referrerUrl: lead.referrerUrl || attribution.session?.referrerUrl || null,
      utmSource: lead.utmSource || attribution.session?.utmSource || null,
      utmMedium: lead.utmMedium || attribution.session?.utmMedium || null,
      utmCampaign: lead.utmCampaign || attribution.session?.utmCampaign || null,
      utmContent: lead.utmContent || attribution.session?.utmContent || null,
      messageFocus: lead.messageFocus || attribution.link?.messageFocus || attribution.campaign?.messageFocus || null,
      matchMethod: attribution.session ? "session_lead" : lead.csaLinkSlug ? "lead_link" : lead.utmSource ? "lead_utm" : "lead"
    });
  }

  return records.sort((left, right) => {
    const leftTime = toTimestamp(left.subscribedAt);
    const rightTime = toTimestamp(right.subscribedAt);
    return rightTime - leftTime || String(right.id).localeCompare(String(left.id));
  });
}

function formatReportDate(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

function formatReportDateTime(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short"
  });
}

function formatReportCurrency(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return "N/A";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0
  }).format(numeric);
}

function formatReportOptionalCount(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric === 0) return "";
  return String(numeric);
}

function getReportLabel(value, fallback = "not selected") {
  const text = String(value || "").trim();
  return text || fallback;
}

function countRecordsBy(records = [], getKey, { fallback = "unknown", limit = 12 } = {}) {
  const counts = new Map();
  for (const record of records) {
    const key = getReportLabel(getKey(record), fallback);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, limit)
    .map(([label, count]) => [label, String(count)]);
}

function buildMarketingSourceStats({ conversionRecords = [], sessionRows = [], clickRows = [], context }) {
  const sourceStatsByLabel = new Map();
  const ensureSourceStat = (label) => {
    const key = label || "Direct / Unknown";
    if (!sourceStatsByLabel.has(key)) {
      sourceStatsByLabel.set(key, {
        sourceLabel: key,
        signups: 0,
        visits: 0,
        pageViews: 0,
        clicks: 0,
        arrivals: 0,
        conversionRate: null
      });
    }
    return sourceStatsByLabel.get(key);
  };

  for (const conversion of conversionRecords) {
    ensureSourceStat(conversion.sourceLabel).signups += 1;
  }

  for (const session of sessionRows) {
    const attribution = resolveMarketingRecordAttribution(session, context);
    const stat = ensureSourceStat(attribution.source.label);
    stat.visits += 1;
    stat.arrivals += 1;
  }

  for (const event of clickRows) {
    const attribution = resolveMarketingRecordAttribution(event, context);
    const stat = ensureSourceStat(attribution.source.label);
    const eventType = String(event.eventType || "").toLowerCase();
    if (eventType === "page_view") {
      stat.pageViews += 1;
    } else if (eventType === "click" || !eventType) {
      stat.clicks += 1;
    }
  }

  return [...sourceStatsByLabel.values()]
    .map((row) => ({
      ...row,
      conversionRate: formatMarketingRate(row.signups, row.arrivals)
    }))
    .sort((left, right) => right.signups - left.signups || right.visits - left.visits || left.sourceLabel.localeCompare(right.sourceLabel));
}

function getMarketingArrivalKey(row = {}, fallbackPrefix = "row") {
  const sessionToken = String(row.sessionToken || row.csaTrackToken || "").trim();
  if (sessionToken) return `token:${sessionToken}`;
  const sessionId = Number(row.sessionId || row.id);
  if (Number.isFinite(sessionId) && sessionId > 0) return `session:${sessionId}`;
  const rowId = Number(row.id);
  return Number.isFinite(rowId) && rowId > 0 ? `${fallbackPrefix}:${rowId}` : "";
}

function getMarketingEventArrivalKey(row = {}, session = null) {
  const sessionToken = String(session?.sessionToken || row.csaTrackToken || "").trim();
  if (sessionToken) return `token:${sessionToken}`;
  const sessionId = Number(row.sessionId);
  if (Number.isFinite(sessionId) && sessionId > 0) return `session:${sessionId}`;
  return getMarketingArrivalKey(row, "event");
}

function formatMarketingRate(signups, arrivals) {
  const signupCount = Number(signups || 0);
  const arrivalCount = Number(arrivals || 0);
  if (!arrivalCount || signupCount > arrivalCount) return null;
  return Number(((signupCount / arrivalCount) * 100).toFixed(1));
}

function parseMarketingDateBound(value, { endOfDay = false } = {}) {
  const text = String(value || "").trim();
  if (!text) return null;
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(text);
  const parsed = toDateOrNull(text);
  if (!parsed) return null;
  if (dateOnly) {
    parsed.setHours(endOfDay ? 23 : 0, endOfDay ? 59 : 0, endOfDay ? 59 : 0, endOfDay ? 999 : 0);
  }
  return parsed;
}

function buildMarketingDateRange(query = {}) {
  const from = parseMarketingDateBound(query.dateFrom || query.startDate || query.from);
  const to = parseMarketingDateBound(query.dateTo || query.endDate || query.to, { endOfDay: true });
  if (from && to && from > to) {
    return { from: to, to: from };
  }
  return { from, to };
}

function serializeMarketingDateRange(range = {}) {
  return {
    dateFrom: range.from ? formatReportDate(range.from) : null,
    dateTo: range.to ? formatReportDate(range.to) : null
  };
}

function isWithinMarketingDateRange(value, range = {}) {
  if (!range.from && !range.to) return true;
  const timestamp = toTimestamp(value);
  if (!timestamp) return false;
  if (range.from && timestamp < range.from.getTime()) return false;
  if (range.to && timestamp > range.to.getTime()) return false;
  return true;
}

function filterMarketingRowsByDate(rows = [], getDateValue, range = {}) {
  if (!range.from && !range.to) return rows;
  return rows.filter((row) => isWithinMarketingDateRange(getDateValue(row), range));
}

function getMarketingSessionDate(row = {}) {
  return row.firstSeenAt || row.createdAt || row.lastSeenAt;
}

function getMarketingClickDate(row = {}) {
  return row.occurredAt || row.createdAt;
}

function getMarketingSubscriberDate(row = {}) {
  return row.subscribedAt || row.createdAt;
}

function getSubscribeLeadDate(row = {}) {
  return row.submittedAt || row.createdAt || row.updatedAt;
}

function getMarketingConversionDate(row = {}) {
  return row.subscribedAt || row.createdAt;
}

const FARM_BRAND_FOCUS_LABELS = {
  farm: "Farm Angle",
  csa: "CSA Angle",
  food: "Food Angle"
};

const FARM_BRAND_SITE_VARIANTS = [
  {
    key: "eat-full-farm",
    label: "Eat Full Farm",
    slug: "farm-brand-tests-eat-full-farm",
    focus: "food",
    patterns: ["eat-full-farm", "eat_full_farm", "eatfullfarm.com", "eatfullfarm"]
  },
  {
    key: "full-farm-direct",
    label: "Full Farm Direct",
    slug: "farm-brand-tests-full-farm-direct",
    focus: "farm",
    patterns: ["full-farm-direct", "full_farm_direct", "fullfarmdirect.com", "fullfarmdirect"]
  },
  {
    key: "willamette-valley-pastures",
    label: "Willamette Valley Pastures",
    slug: "farm-brand-tests-willamette-valley-pastures",
    focus: "csa",
    patterns: [
      "willamette-valley-pastures",
      "willamette_valley_pastures",
      "willamettevalleypastures.com",
      "willamettevalleypastures"
    ]
  }
];

function isFarmBrandTestValue(value) {
  return /farm[\s_-]*brand(?:[\s_-]*tests?)?/i.test(String(value || ""));
}

function inferFarmBrandFocus(...values) {
  for (const value of values) {
    const normalized = normalizeMarketingText(value);
    if (!normalized) continue;
    if (["farm", "csa", "food"].includes(normalized)) return normalized;
    if (/farm angle/.test(normalized) || /[-_\s]farm$/.test(normalized)) return "farm";
    if (/csa angle/.test(normalized) || /[-_\s]csa$/.test(normalized)) return "csa";
    if (/food angle/.test(normalized) || /[-_\s]food$/.test(normalized)) return "food";
  }
  return "";
}

function inferFarmBrandSiteVariant(...values) {
  for (const value of values) {
    const normalized = normalizeMarketingText(value);
    if (!normalized) continue;
    const squashed = normalized.replace(/[\s_-]+/g, "");
    for (const variant of FARM_BRAND_SITE_VARIANTS) {
      if (
        variant.patterns.some((pattern) => {
          const normalizedPattern = normalizeMarketingText(pattern);
          const squashedPattern = normalizedPattern.replace(/[\s_-]+/g, "");
          return (
            normalized.includes(normalizedPattern) ||
            (squashedPattern && squashed.includes(squashedPattern))
          );
        })
      ) {
        return variant;
      }
    }
  }
  return null;
}

function getFarmBrandVariant(row = {}, attribution = {}) {
  row = row || {};
  attribution = attribution || {};
  const params = collectMarketingParams(row, null, attribution.session || null);
  const values = [
    row.sourceLabel,
    row.sourceDetail,
    row.utmSource,
    row.utmMedium,
    row.utmCampaign,
    row.utmContent,
    row.csaLinkSlug,
    row.csaCampaignSlug,
    row.slug,
    row.label,
    row.linkSlug,
    row.linkLabel,
    row.campaignSlug,
    row.campaignName,
    row.messageFocus,
    row.destinationUrl,
    row.landingUrl,
    row.pageUrl,
    params.get("utm_source"),
    params.get("utm_campaign"),
    params.get("utm_content"),
    params.get("csa_link"),
    params.get("csa_campaign"),
    params.get("csa_message_focus"),
    attribution.source?.label,
    attribution.source?.detail,
    attribution.link?.slug,
    attribution.link?.label,
    attribution.link?.utmSource,
    attribution.link?.utmCampaign,
    attribution.link?.utmContent,
    attribution.link?.messageFocus,
    attribution.campaign?.slug,
    attribution.campaign?.name,
    attribution.campaign?.messageFocus
  ];
  if (!values.some(isFarmBrandTestValue)) return null;
  const siteVariant = inferFarmBrandSiteVariant(...values);
  if (siteVariant) {
    return {
      key: `farm-brand:${siteVariant.key}`,
      focus: siteVariant.focus,
      label: siteVariant.label,
      slug: siteVariant.slug
    };
  }
  const focus = inferFarmBrandFocus(
    row.messageFocus,
    params.get("csa_message_focus"),
    attribution.link?.messageFocus,
    attribution.campaign?.messageFocus,
    row.utmContent,
    params.get("utm_content"),
    row.csaLinkSlug,
    row.slug,
    params.get("csa_link"),
    attribution.link?.slug,
    attribution.link?.utmContent,
    row.linkSlug,
    row.label,
    row.linkLabel,
    attribution.link?.label
  );
  if (!focus) return null;
  return {
    key: `farm-brand:${focus}`,
    focus,
    label: FARM_BRAND_FOCUS_LABELS[focus] || `${focus} Angle`,
    slug: `farm-brand-tests-${focus}`
  };
}

function buildMarketingArrivalStats({
  linkRows = [],
  conversionRecords = [],
  sessionRows = [],
  clickRows = [],
  context,
  includeDirectUnknown = false
}) {
  const statsByKey = new Map();
  const ensureFarmBrandStat = (variant, link = null) => {
    if (!variant) return null;
    if (!statsByKey.has(variant.key)) {
      statsByKey.set(variant.key, {
        key: variant.key,
        linkId: null,
        slug: link?.slug || variant.slug,
        label: link?.label || variant.label,
        messageFocus: variant.focus,
        utmContent: link?.utmContent || "",
        sourceLabel: "Farm Brand Tests",
        arrivalKeys: new Set(),
        visitKeys: new Set(),
        sourceKeysByLabel: new Map(),
        clicks: 0,
        pageViews: 0,
        signups: 0
      });
    }
    const stat = statsByKey.get(variant.key);
    if (link) {
      stat.linkId = stat.linkId || Number(link.id) || null;
      stat.slug = stat.slug === variant.slug && link.slug ? link.slug : stat.slug;
      stat.utmContent = stat.utmContent || link.utmContent || "";
    }
    return stat;
  };
  const ensureLinkStat = (link) => {
    const farmBrandStat = ensureFarmBrandStat(getFarmBrandVariant(link), link);
    if (farmBrandStat) return farmBrandStat;
    const linkId = Number(link?.id);
    const key = Number.isFinite(linkId) && linkId > 0 ? `link:${linkId}` : "direct";
    if (!statsByKey.has(key)) {
      statsByKey.set(key, {
        key,
        linkId: Number.isFinite(linkId) && linkId > 0 ? linkId : null,
        slug: link?.slug || "Direct / Unknown",
        label: link?.label || "Direct / Unknown",
        messageFocus: link?.messageFocus || (link ? "" : "direct landing"),
        utmContent: link?.utmContent || "",
        sourceLabel: link ? "Tracked Link" : "Direct / Unknown",
        arrivalKeys: new Set(),
        visitKeys: new Set(),
        sourceKeysByLabel: new Map(),
        clicks: 0,
        pageViews: 0,
        signups: 0
      });
    }
    return statsByKey.get(key);
  };
  const directStat = includeDirectUnknown ? ensureLinkStat(null) : null;
  const addSource = (stat, label, visitKey) => {
    if (!stat || !visitKey) return;
    const sourceLabel = label || "Direct / Unknown";
    const sourceKeys = stat.sourceKeysByLabel.get(sourceLabel) || new Set();
    sourceKeys.add(visitKey);
    stat.sourceKeysByLabel.set(sourceLabel, sourceKeys);
  };

  for (const link of linkRows) ensureLinkStat(link);

  for (const session of sessionRows) {
    const attribution = resolveMarketingRecordAttribution(session, context);
    const arrivalKey = getMarketingArrivalKey(session, "session");
    if (!arrivalKey) continue;
    const farmBrandStat = ensureFarmBrandStat(getFarmBrandVariant(session, attribution), attribution.link);
    if (farmBrandStat) {
      farmBrandStat.arrivalKeys.add(arrivalKey);
      farmBrandStat.visitKeys.add(arrivalKey);
      addSource(farmBrandStat, attribution.source.label, arrivalKey);
    } else if (attribution.link) {
      const stat = ensureLinkStat(attribution.link);
      stat.arrivalKeys.add(arrivalKey);
      stat.visitKeys.add(arrivalKey);
      addSource(stat, attribution.source.label, arrivalKey);
    } else if (directStat && attribution.source.label === "Direct / Unknown") {
      directStat.arrivalKeys.add(arrivalKey);
      directStat.visitKeys.add(arrivalKey);
      addSource(directStat, attribution.source.label, arrivalKey);
    }
  }

  for (const event of clickRows) {
    const eventType = String(event.eventType || "click").toLowerCase();
    if (eventType !== "click" && eventType !== "page_view") continue;
    const attribution = resolveMarketingRecordAttribution(event, context);
    const arrivalKey = getMarketingEventArrivalKey(event, attribution.session);
    if (!arrivalKey) continue;
    const farmBrandStat = ensureFarmBrandStat(getFarmBrandVariant(event, attribution), attribution.link);
    const applyEventCounts = (stat) => {
      stat.arrivalKeys.add(arrivalKey);
      stat.visitKeys.add(arrivalKey);
      addSource(stat, attribution.source.label, arrivalKey);
      if (eventType === "page_view") {
        stat.pageViews += 1;
      } else {
        stat.clicks += 1;
      }
    };
    if (farmBrandStat) {
      applyEventCounts(farmBrandStat);
    } else if (attribution.link) {
      applyEventCounts(ensureLinkStat(attribution.link));
    } else if (directStat && attribution.source.label === "Direct / Unknown") {
      applyEventCounts(directStat);
    }
  }

  for (const conversion of conversionRecords) {
    const linkId = Number(conversion.linkId);
    const link = Number.isFinite(linkId) && linkId > 0 ? context.linkById.get(linkId) || { id: linkId, slug: conversion.linkSlug } : null;
    const campaign = conversion.campaignId ? context.campaignById.get(Number(conversion.campaignId)) : null;
    const farmBrandStat = ensureFarmBrandStat(getFarmBrandVariant(conversion, { link, campaign }), link);
    if (farmBrandStat) {
      farmBrandStat.signups += 1;
    } else if (Number.isFinite(linkId) && linkId > 0) {
      ensureLinkStat(link).signups += 1;
    } else if (directStat && conversion.sourceLabel === "Direct / Unknown") {
      directStat.signups += 1;
    }
  }

  return [...statsByKey.values()]
    .map((row) => {
      const arrivals = row.arrivalKeys.size;
      const visits = row.visitKeys.size || arrivals;
      const conversionRate = formatMarketingRate(row.signups, visits);
      const topSources = [...row.sourceKeysByLabel.entries()]
        .map(([label, keys]) => ({ label, count: keys.size }))
        .filter((entry) => entry.count > 0)
        .sort((left, right) => right.count - left.count || left.label.localeCompare(right.label));
      return {
        key: row.key,
        linkId: row.linkId,
        slug: row.slug,
        label: row.label,
        messageFocus: row.messageFocus,
        utmContent: row.utmContent,
        sourceLabel: row.sourceLabel,
        visits,
        arrivals,
        clicks: row.clicks,
        pageViews: row.pageViews,
        signups: row.signups,
        conversionRate,
        topSources: topSources.length
          ? topSources
          : row.sourceLabel
            ? [{ label: row.sourceLabel, count: visits || arrivals || row.signups }]
            : [],
        arrivalKeys: undefined,
        visitKeys: undefined,
        sourceKeysByLabel: undefined
      };
    })
    .filter((row) => row.visits || row.arrivals || row.signups)
    .sort((left, right) => {
      const leftDirect = left.sourceLabel === "Direct / Unknown" ? 1 : 0;
      const rightDirect = right.sourceLabel === "Direct / Unknown" ? 1 : 0;
      return (
        right.visits - left.visits ||
        right.arrivals - left.arrivals ||
        right.signups - left.signups ||
        leftDirect - rightDirect ||
        left.slug.localeCompare(right.slug)
      );
    });
}

async function loadLocalLineSubscriptionReportRows() {
  try {
    const [rows] = await getPool().query(
      `
        SELECT
          snapshot_week_end AS weekEnd,
          row_count AS rowCount,
          active_subscriber_count AS activeCount,
          snap_subscriber_count AS snapCount,
          projected_monthly_revenue AS projectedMonthlyRevenue,
          captured_at AS capturedAt
        FROM local_line_subscription_snapshot_runs
        ORDER BY snapshot_week_end DESC
        LIMIT 5
      `
    );
    return rows;
  } catch (error) {
    if (isMissingTableError(error, "local_line_subscription_snapshot_runs")) return [];
    throw error;
  }
}

function buildDailySignupRows(records = [], limit = 14) {
  const counts = new Map();
  for (const record of records) {
    const date = record.subscribedAt ? new Date(record.subscribedAt) : null;
    if (!date || Number.isNaN(date.getTime())) continue;
    const pdtDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Los_Angeles",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(date);
    counts.set(pdtDate, (counts.get(pdtDate) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((left, right) => right[0].localeCompare(left[0]))
    .slice(0, limit)
    .map(([date, count]) => [date, String(count)]);
}

function buildMarketingReportData({
  campaignRows,
  linkRows,
  sessionRows,
  clickRows,
  subscriberRows,
  leadRows,
  localLineRows,
  generatedAt = new Date()
}) {
  const campaignById = new Map(campaignRows.map((row) => [Number(row.id), row]));
  const campaignBySlug = new Map(campaignRows.map((row) => [String(row.slug || ""), row]));
  const linkById = new Map(linkRows.map((row) => [Number(row.id), row]));
  const linkBySlug = new Map(linkRows.map((row) => [String(row.slug || ""), row]));
  const sessionById = new Map(sessionRows.map((row) => [Number(row.id), row]));
  const sessionByToken = new Map(sessionRows.map((row) => [String(row.sessionToken || ""), row]));
  const context = {
    campaignById,
    campaignBySlug,
    linkById,
    linkBySlug,
    sessionById,
    sessionByToken
  };
  const reportableLeadRows = leadRows.filter(isReportableSubscribeLead);
  const testLeadRows = leadRows.filter((row) => isTestSubscribeSignup(row));
  const conversionRecords = buildMarketingConversionRecords({
    leadRows,
    subscriberRows,
    ...context
  });
  const arrivalStats = buildMarketingArrivalStats({
    linkRows,
    conversionRecords,
    sessionRows,
    clickRows,
    context,
    includeDirectUnknown: true
  });

  return {
    generatedAt,
    cleanupNote: `${testLeadRows.length} internal test submissions were removed from all report totals.`,
    arrivalNote:
      "Visits combine tracked redirect clicks and subscribe-page loads into one deduped session count where the tracking token/session is available. Farm-brand-test rows split by the tracked farm, CSA, or food message focus.",
    directUnknownNote:
      "Direct / Unknown visits count direct subscribe-page sessions captured by the tracker. Older direct signups may not have a visit record, so that row may show N/A for signup rate.",
    linkRows: arrivalStats.map((row) => [
      row.label && row.slug && row.label !== row.slug
        ? `${row.label} - ${row.slug}`
        : row.slug || row.label || row.sourceLabel || "tracked visit",
      row.messageFocus || row.utmContent || "N/A",
      formatReportOptionalCount(row.visits || row.arrivals),
      formatReportOptionalCount(row.signups),
      row.conversionRate === null ? "N/A" : `${row.conversionRate.toFixed(1)}%`
    ]),
    statusRows: countRecordsBy(
      reportableLeadRows,
      (row) => formatSubscribeLeadStatusLabel(row.status),
      { fallback: "New" }
    ),
    planRows: countRecordsBy(reportableLeadRows, (row) => row.selectedPlan, { fallback: "unknown" }),
    dropSiteRows: countRecordsBy(reportableLeadRows, (row) => row.selectedDropSite, {
      fallback: "not selected",
      limit: 12
    }),
    dailyRows: buildDailySignupRows(conversionRecords, 14),
    localLineRows: localLineRows.map((row) => [
      formatReportDate(row.weekEnd) || "N/A",
      String(row.activeCount || 0),
      String(row.snapCount || 0),
      String(Number(row.activeCount || 0) + Number(row.snapCount || 0)),
      formatReportCurrency(row.projectedMonthlyRevenue)
    ])
  };
}

async function generateMarketingReportPdf(report) {
  const pdfDoc = await PDFDocument.create();
  const fonts = {
    regular: await pdfDoc.embedFont(StandardFonts.Helvetica),
    bold: await pdfDoc.embedFont(StandardFonts.HelveticaBold),
    italic: await pdfDoc.embedFont(StandardFonts.HelveticaOblique)
  };
  const colors = {
    ink: rgb(0.1, 0.12, 0.14),
    muted: rgb(0.36, 0.39, 0.42),
    rule: rgb(0.82, 0.84, 0.86),
    header: rgb(0.05, 0.2, 0.18),
    pale: rgb(0.94, 0.98, 0.96),
    white: rgb(1, 1, 1)
  };
  const pageSize = [612, 792];
  const margin = 54;
  let page = null;
  let pageNumber = 0;
  let y = 0;

  function addPage() {
    page = pdfDoc.addPage(pageSize);
    pageNumber += 1;
    y = 724;
    page.drawText("CSA Store Marketing Link Analytics Report", {
      x: margin,
      y: 754,
      size: 9,
      font: fonts.bold,
      color: colors.muted
    });
    page.drawText(`Page ${pageNumber}`, {
      x: 520,
      y: 28,
      size: 8,
      font: fonts.regular,
      color: colors.muted
    });
    page.drawLine({
      start: { x: margin, y: 740 },
      end: { x: 558, y: 740 },
      thickness: 0.6,
      color: colors.rule
    });
  }

  function ensureSpace(height) {
    if (!page || y - height < 70) addPage();
  }

  function widthOf(text, font, size) {
    return font.widthOfTextAtSize(String(text), size);
  }

  function wrapText(text, maxWidth, font, size) {
    const words = String(text || "").split(/\s+/).filter(Boolean);
    const lines = [];
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (widthOf(candidate, font, size) <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    return lines.length ? lines : [""];
  }

  function drawWrapped(text, options = {}) {
    const {
      x = margin,
      size = 10.5,
      font = fonts.regular,
      color = colors.ink,
      maxWidth = 504,
      lineHeight = size + 4
    } = options;
    const lines = wrapText(text, maxWidth, font, size);
    ensureSpace(lines.length * lineHeight + 4);
    for (const line of lines) {
      page.drawText(line, { x, y, size, font, color });
      y -= lineHeight;
    }
  }

  function h1(text) {
    ensureSpace(44);
    page.drawText(text, { x: margin, y, size: 22, font: fonts.bold, color: colors.header });
    y -= 30;
  }

  function h2(text) {
    ensureSpace(34);
    y -= 4;
    page.drawText(text, { x: margin, y, size: 14, font: fonts.bold, color: colors.header });
    y -= 19;
  }

  function paragraph(text) {
    drawWrapped(text, { size: 10.5, lineHeight: 14.5 });
    y -= 6;
  }

  function bullet(text) {
    ensureSpace(20);
    page.drawText("-", { x: margin + 2, y, size: 10.5, font: fonts.bold, color: colors.header });
    drawWrapped(text, { x: margin + 18, maxWidth: 486, size: 10.5, lineHeight: 14.5 });
    y -= 2;
  }

  function table(headers, rows, widths) {
    const safeRows = rows?.length ? rows : [["No data", ""]];
    const rowHeight = 22;
    const tableWidth = widths.reduce((sum, value) => sum + value, 0);
    ensureSpace(rowHeight * (safeRows.length + 1) + 14);
    page.drawRectangle({
      x: margin,
      y: y - rowHeight + 5,
      width: tableWidth,
      height: rowHeight,
      color: colors.header
    });
    let x = margin + 6;
    headers.forEach((header, index) => {
      page.drawText(header, { x, y: y - 10, size: 8.2, font: fonts.bold, color: colors.white });
      x += widths[index];
    });
    y -= rowHeight;
    safeRows.forEach((row, rowIndex) => {
      const fill = rowIndex % 2 === 0 ? colors.pale : colors.white;
      page.drawRectangle({
        x: margin,
        y: y - rowHeight + 5,
        width: tableWidth,
        height: rowHeight,
        color: fill
      });
      let cellX = margin + 6;
      row.forEach((cell, index) => {
        const lines = wrapText(cell, widths[index] - 12, fonts.regular, 8).slice(0, 2);
        lines.forEach((line, lineIndex) => {
          page.drawText(line, {
            x: cellX,
            y: y - 8 - lineIndex * 9,
            size: 8,
            font: fonts.regular,
            color: colors.ink
          });
        });
        cellX += widths[index];
      });
      y -= rowHeight;
    });
    y -= 10;
  }

  addPage();
  h1("Marketing Link Analytics Report");
  paragraph(`Generated ${formatReportDateTime(report.generatedAt)} from live CSA Store data.`);
  paragraph(
    "This report summarizes live signup/source behavior and explains how marketing links are tracked."
  );

  h2("Executive Summary");
  bullet("Signup totals now come from subscribe form completions, not only the smaller marketing subscriber-event table.");
  bullet("Clicks and subscribe-page views are combined into Visits so each tracked session is counted once where possible.");
  bullet("Paid-source attribution depends on UTMs, click IDs such as fbclid/gclid, tracked redirect slugs, or browser referrer data.");
  paragraph(report.cleanupNote);

  h2("How Links Are Tracked");
  bullet("Tracked CSA Store links use /api/marketing/go/:slug to record the click, create a session, and forward the visitor to the subscribe page.");
  bullet("UTM fields identify source, medium, campaign, content, and term. CSA fields such as csa_track and csa_link connect a click/session to a completed signup.");
  bullet("Direct landing URLs are also tracked now, including URL parameters in hash routes. If there are no UTMs, click IDs, tracked slugs, or referrer, the source remains Direct / Unknown.");

  h2("Tracked Visits");
  table(["Link / source", "Focus", "Visits", "Signups", "Signup rate"], report.linkRows, [195, 80, 80, 65, 84]);
  paragraph(report.arrivalNote);
  paragraph(report.directUnknownNote);

  addPage();
  h2("Signup Breakdown");
  table(["Status", "Signups"], report.statusRows, [220, 90]);
  table(["Plan", "Signups"], report.planRows, [220, 90]);

  h2("Drop-Site Interest");
  table(["Drop site", "Signups"], report.dropSiteRows, [330, 90]);

  h2("Recent Signup Pace");
  table(["Signup date (Pacific)", "Signups"], report.dailyRows, [220, 90]);

  h2("Local Line Subscription Snapshot");
  table(["Week end", "Active", "SNAP", "Total", "Projected monthly"], report.localLineRows, [105, 75, 75, 75, 145]);

  return Buffer.from(await pdfDoc.save());
}

function formatCsvCell(value) {
  const raw = value instanceof Date
    ? value.toISOString()
    : value === null || typeof value === "undefined"
      ? ""
      : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function normalizeContactLabel(value) {
  return String(value || "").trim();
}

function normalizeDropSiteLookupKey(value) {
  return normalizeContactLabel(value).toLowerCase().replace(/\s+/g, " ");
}

function buildDropSiteDayLookup(rows = []) {
  return new Map(
    rows
      .map((row) => [
        normalizeDropSiteLookupKey(row.name),
        normalizeContactLabel(row.dayOfWeek || "")
      ])
      .filter(([name]) => name)
  );
}

function buildStreetAddress(row = {}) {
  return [row.addressLine1, row.addressLine2]
    .map(normalizeContactLabel)
    .filter(Boolean)
    .join(", ");
}

function normalizeCountryForWix(value) {
  const country = normalizeContactLabel(value);
  const normalized = country.toLowerCase().replace(/\./g, "");
  if (
    !country ||
    normalized === "us" ||
    normalized === "usa" ||
    normalized === "united states of america"
  ) {
    return "United States";
  }
  return country;
}

function formatSubscriptionLeadExportDate(value) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

function inferDropCycleLabel(row = {}, dropSiteDayLookup = new Map()) {
  const selectedDropSite = normalizeContactLabel(row.selectedDropSite);
  const siteDay = dropSiteDayLookup.get(normalizeDropSiteLookupKey(selectedDropSite)) || "";
  const haystack = `${siteDay} ${selectedDropSite}`.toLowerCase();
  if (/\b(tue|tues|tuesday|wed|wednesday)\b/.test(haystack)) return "Tuesday Drop List";
  if (/\b(fri|friday|sat|saturday)\b/.test(haystack)) return "Saturday Drop List";
  return "";
}

function buildWixLabels(row = {}, dropSiteDayLookup = new Map()) {
  const labels = ["All Contacts 2"];
  const dropCycleLabel = inferDropCycleLabel(row, dropSiteDayLookup);
  if (dropCycleLabel) {
    labels.push(dropCycleLabel);
  } else {
    const customDropSiteLabel = normalizeContactLabel(row.selectedDropSite);
    if (customDropSiteLabel) labels.push(customDropSiteLabel);
  }
  return [...new Set(labels)].join(";");
}

const WIX_SUBSCRIPTION_LEAD_EXPORT_COLUMNS = [
  { label: "Submitted", value: (row) => formatSubscriptionLeadExportDate(row.submittedAt || row.createdAt) },
  { label: "First Name", value: (row) => row.firstName },
  { label: "Last Name", value: (row) => row.lastName },
  { label: "Email", value: (row) => row.email },
  { label: "Status", value: (row) => formatSubscribeLeadStatusLabel(row.status) },
  { label: "Phone", value: (row) => row.phone },
  { label: "Address", value: (row) => buildStreetAddress(row) },
  { label: "City", value: (row) => row.city },
  { label: "Country", value: (row) => normalizeCountryForWix(row.country) },
  { label: "Company", value: () => "" },
  { label: "custom field 1", value: (row) => row.selectedPlanLabel || row.selectedPlan },
  { label: "custom field 2", value: (row) => row.selectedDropSite },
  { label: "Labels", value: (row, context) => buildWixLabels(row, context.dropSiteDayLookup) },
  { label: "Referral Source", value: (row) => row.referralSource },
  { label: "Notes", value: (row) => row.adminNotes },
  { label: "Customer Notes", value: (row) => row.notes },
  {
    label: "Flags",
    value: (row) => [
      row.hasCurrentSnapEbtCard ? "SNAP/EBT" : "",
      row.isFarmEmployee ? "Employee" : ""
    ].filter(Boolean).join(", ")
  }
];

function buildSubscriptionLeadsCsv(rows = [], context = {}) {
  const header = WIX_SUBSCRIPTION_LEAD_EXPORT_COLUMNS.map((column) => formatCsvCell(column.label));
  const dataRows = rows.map((row) =>
    WIX_SUBSCRIPTION_LEAD_EXPORT_COLUMNS.map((column) =>
      formatCsvCell(column.value(row, context))
    ).join(",")
  );
  return [header.join(","), ...dataRows].join("\r\n") + "\r\n";
}

function slugifyMarketingValue(value, fallback = "campaign") {
  const normalized = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return normalized || fallback;
}

function normalizeMarketingStatus(value, fallback = "active") {
  const normalized = String(value || "").trim().toLowerCase();
  if (["draft", "active", "paused", "archived"].includes(normalized)) return normalized;
  return fallback;
}

function normalizeMarketingMessageFocus(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (["farm", "csa", "food", "event", "mixed"].includes(normalized)) return normalized;
  return null;
}

function buildChannelUsageInstructions(channel, destinationType = "subscribe") {
  const normalizedChannel = String(channel || "").trim().toLowerCase();
  const destinationLabel = destinationType === "subscribe" ? "subscribe page" : "destination";
  if (normalizedChannel === "instagram-organic") {
    return `Use as the temporary bio link for the main account and point the post CTA to the ${destinationLabel}.`;
  }
  if (normalizedChannel === "instagram-paid") {
    return `Use as the direct CTA link for the paid Instagram campaign to the ${destinationLabel}.`;
  }
  if (normalizedChannel === "facebook") {
    return `Use directly in the Facebook post or ad as the landing link for the ${destinationLabel}.`;
  }
  if (normalizedChannel === "google") {
    return `Use as the Google Ads landing URL for the ${destinationLabel}.`;
  }
  if (normalizedChannel === "youtube") {
    return `Use in the YouTube description and pinned comment linking to the ${destinationLabel}.`;
  }
  return `Use as the tracked destination link for the ${destinationLabel}.`;
}

function getPublicSubscribeBaseUrl(req) {
  const configuredBase =
    process.env.PUBLIC_SUBSCRIBE_URL ||
    process.env.SUBSCRIBE_APP_BASE_URL ||
    process.env.FRONTEND_BASE_URL;
  if (configuredBase) {
    return String(configuredBase).replace(/\/$/, "");
  }
  return `${req.protocol}://${req.get("host") || ""}`;
}

function deriveHostFromUrl(value) {
  if (!value) return null;
  try {
    return String(new URL(String(value)).host || "").trim() || null;
  } catch (_error) {
    return null;
  }
}

function abbreviateRepeatDays(availability = {}) {
  const flags = [
    ["repeat_on_monday", "Mon"],
    ["repeat_on_tuesday", "Tue"],
    ["repeat_on_wednesday", "Wed"],
    ["repeat_on_thursday", "Thu"],
    ["repeat_on_friday", "Fri"],
    ["repeat_on_saturday", "Sat"],
    ["repeat_on_sunday", "Sun"]
  ];
  return flags
    .filter(([key]) => Boolean(availability?.[key]))
    .map(([, label]) => label);
}

function deriveDropSiteDayLabel(availability = {}) {
  if (!availability || typeof availability !== "object") return null;
  if (availability.type === "repeat") {
    const repeatDays = abbreviateRepeatDays(availability);
    if (repeatDays.length === 7) return "Daily";
    if (repeatDays.join(",") === "Mon,Tue,Wed,Thu,Fri") return "Weekdays";
    if (repeatDays.join(",") === "Sat,Sun") return "Weekends";
    if (repeatDays.length > 3) return "Multi-day";
    if (repeatDays.length) return repeatDays.join("/");
    if (Array.isArray(availability.repeat_on_dates) && availability.repeat_on_dates.length) {
      return "Dates";
    }
    if (availability.repeat_frequency_unit === "monthly_by_weekday_occurrence") {
      return "Monthly";
    }
    return "Repeat";
  }
  if (availability.type === "custom") return "Custom";
  if (availability.type === "flexible") return "Flexible";
  return null;
}

function deriveDropSiteTimeRange(availability = {}) {
  const timeSlots = Array.isArray(availability?.time_slots) ? availability.time_slots : [];
  if (!timeSlots.length) {
    return { openTime: null, closeTime: null };
  }

  const starts = timeSlots.map((slot) => String(slot?.start || "").trim()).filter(Boolean).sort();
  const ends = timeSlots.map((slot) => String(slot?.end || "").trim()).filter(Boolean).sort();

  return {
    openTime: starts[0] || null,
    closeTime: ends[ends.length - 1] || null
  };
}

function stringifyJson(value) {
  if (value === null || typeof value === "undefined") return null;
  try {
    return JSON.stringify(value);
  } catch (_error) {
    return null;
  }
}

function toDateOrNull(value) {
  if (!value) return null;
  if (typeof value === "string") {
    const dateOnlyMatch = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnlyMatch) {
      const year = Number(dateOnlyMatch[1]);
      const monthIndex = Number(dateOnlyMatch[2]) - 1;
      const day = Number(dateOnlyMatch[3]);
      const localDate = new Date(year, monthIndex, day);
      return Number.isNaN(localDate.getTime()) ? null : localDate;
    }
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatOrderCustomerName(customer = {}) {
  const fullName = [customer?.first_name, customer?.last_name]
    .map((value) => String(value || "").trim())
    .filter(Boolean)
    .join(" ");
  return (
    fullName ||
    toNullableString(customer?.name) ||
    toNullableString(customer?.business_name) ||
    toNullableString(customer?.email) ||
    null
  );
}

async function getLocalLineSyncCursorRow(connection, syncKey) {
  const [rows] = await connection.query(
    `
      SELECT
        sync_key AS syncKey,
        cursor_value AS cursorValue,
        synced_through_at AS syncedThroughAt,
        last_started_at AS lastStartedAt,
        last_finished_at AS lastFinishedAt,
        last_status AS lastStatus,
        last_message AS lastMessage,
        summary_json AS summaryJson,
        created_at AS createdAt,
        updated_at AS updatedAt
      FROM local_line_sync_cursors
      WHERE sync_key = ?
      LIMIT 1
    `,
    [syncKey]
  );
  return rows[0] || null;
}

async function upsertLocalLineSyncCursor(connection, syncKey, values = {}) {
  const now = new Date();
  await connection.query(
    `
      INSERT INTO local_line_sync_cursors (
        sync_key,
        cursor_value,
        synced_through_at,
        last_started_at,
        last_finished_at,
        last_status,
        last_message,
        summary_json,
        created_at,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        cursor_value = VALUES(cursor_value),
        synced_through_at = VALUES(synced_through_at),
        last_started_at = VALUES(last_started_at),
        last_finished_at = VALUES(last_finished_at),
        last_status = VALUES(last_status),
        last_message = VALUES(last_message),
        summary_json = VALUES(summary_json),
        updated_at = VALUES(updated_at)
    `,
    [
      syncKey,
      values.cursorValue ?? null,
      values.syncedThroughAt ?? null,
      values.lastStartedAt ?? null,
      values.lastFinishedAt ?? null,
      values.lastStatus ?? null,
      values.lastMessage ?? null,
      values.summaryJson ?? null,
      values.createdAt ?? now,
      values.updatedAt ?? now
    ]
  );
}

async function backfillLocalLineOrderFulfillmentFields(connection) {
  const [result] = await connection.query(
    `
      UPDATE local_line_orders
      SET
        fulfillment_strategy_id = COALESCE(
          fulfillment_strategy_id,
          CAST(NULLIF(NULLIF(TRIM(JSON_UNQUOTE(JSON_EXTRACT(raw_json, '$.fulfillment.fulfillment_strategy'))), ''), 'null') AS UNSIGNED)
        ),
        fulfillment_strategy_name = COALESCE(
          NULLIF(TRIM(fulfillment_strategy_name), ''),
          NULLIF(NULLIF(TRIM(JSON_UNQUOTE(JSON_EXTRACT(raw_json, '$.fulfillment.fulfillment_strategy_name'))), ''), 'null')
        ),
        fulfillment_type = COALESCE(
          NULLIF(TRIM(fulfillment_type), ''),
          NULLIF(NULLIF(TRIM(JSON_UNQUOTE(JSON_EXTRACT(raw_json, '$.fulfillment.type_display'))), ''), 'null'),
          NULLIF(NULLIF(TRIM(JSON_UNQUOTE(JSON_EXTRACT(raw_json, '$.fulfillment.fulfillment_strategy_type'))), ''), 'null')
        ),
        fulfillment_status = COALESCE(
          NULLIF(TRIM(fulfillment_status), ''),
          NULLIF(NULLIF(TRIM(JSON_UNQUOTE(JSON_EXTRACT(raw_json, '$.fulfillment.status'))), ''), 'null')
        ),
        fulfillment_date = COALESCE(
          fulfillment_date,
          STR_TO_DATE(NULLIF(NULLIF(TRIM(JSON_UNQUOTE(JSON_EXTRACT(raw_json, '$.fulfillment.fulfillment_date'))), ''), 'null'), '%Y-%m-%d')
        ),
        pickup_start_time = COALESCE(
          NULLIF(TRIM(pickup_start_time), ''),
          NULLIF(NULLIF(TRIM(JSON_UNQUOTE(JSON_EXTRACT(raw_json, '$.fulfillment.pickup_start_time'))), ''), 'null')
        ),
        pickup_end_time = COALESCE(
          NULLIF(TRIM(pickup_end_time), ''),
          NULLIF(NULLIF(TRIM(JSON_UNQUOTE(JSON_EXTRACT(raw_json, '$.fulfillment.pickup_end_time'))), ''), 'null')
        ),
        updated_at = ?
      WHERE raw_json IS NOT NULL
        AND (
          fulfillment_strategy_id IS NULL OR
          fulfillment_strategy_name IS NULL OR TRIM(fulfillment_strategy_name) = '' OR
          fulfillment_type IS NULL OR TRIM(fulfillment_type) = '' OR
          fulfillment_status IS NULL OR TRIM(fulfillment_status) = '' OR
          fulfillment_date IS NULL OR
          pickup_start_time IS NULL OR
          pickup_end_time IS NULL
        )
    `,
    [new Date()]
  );
  return Number(result?.affectedRows || 0);
}

function getOrderCycleSql(alias = "o") {
  return {
    cycleType: `CASE WHEN DAYOFWEEK(${alias}.created_at_remote) IN (1, 6, 7) THEN 'tuesday' ELSE 'fridaySaturday' END`,
    cycleLabel: `CASE WHEN DAYOFWEEK(${alias}.created_at_remote) IN (1, 6, 7) THEN 'Tuesday Drops' ELSE 'Friday/Saturday Drops' END`,
    cycleStartDate: `CASE
      WHEN DAYOFWEEK(${alias}.created_at_remote) = 6 THEN DATE(${alias}.created_at_remote)
      WHEN DAYOFWEEK(${alias}.created_at_remote) = 7 THEN DATE_SUB(DATE(${alias}.created_at_remote), INTERVAL 1 DAY)
      WHEN DAYOFWEEK(${alias}.created_at_remote) = 1 THEN DATE_SUB(DATE(${alias}.created_at_remote), INTERVAL 2 DAY)
      ELSE DATE_SUB(DATE(${alias}.created_at_remote), INTERVAL DAYOFWEEK(${alias}.created_at_remote) - 2 DAY)
    END`
  };
}

function startOfDay(date) {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function addDays(date, days) {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + days);
  return copy;
}

function startOfWeek(date) {
  const current = startOfDay(date);
  const day = current.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  return addDays(current, diff);
}

function getCurrentAndLastOrderCycle(referenceDate = new Date()) {
  const current = startOfDay(referenceDate);
  const day = current.getDay();
  const mondayOffset = day === 0 ? -6 : 1 - day;
  const monday = addDays(current, mondayOffset);
  const friday = addDays(monday, 4);
  const weekendCycle = day === 5 || day === 6 || day === 0;

  if (weekendCycle) {
    return {
      current: {
        type: "tuesday",
        label: "Tuesday Drops",
        startDate: friday
      },
      last: {
        type: "fridaySaturday",
        label: "Friday/Saturday Drops",
        startDate: monday
      }
    };
  }

  return {
    current: {
      type: "fridaySaturday",
      label: "Friday/Saturday Drops",
      startDate: monday
    },
    last: {
      type: "tuesday",
      label: "Tuesday Drops",
      startDate: addDays(monday, -3)
    }
  };
}

function formatMonthKey(value) {
  const date = toDateOrNull(value);
  if (!date) return "";
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  return `${year}-${month}`;
}

function getDefaultDropSitePerformanceMonth(monthKeys = [], referenceDate = new Date()) {
  const availableMonths = monthKeys.filter(Boolean);
  if (!availableMonths.length) return "";

  const today = toDateOrNull(referenceDate) || new Date();
  const currentMonthKey = formatMonthKey(today);
  const priorMonthDate = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const priorMonthKey = formatMonthKey(priorMonthDate);

  if (today.getDate() >= 25 && availableMonths.includes(currentMonthKey)) {
    return currentMonthKey;
  }

  if (availableMonths.includes(priorMonthKey)) {
    return priorMonthKey;
  }

  if (availableMonths.includes(currentMonthKey)) {
    return currentMonthKey;
  }

  return availableMonths[0] || "";
}

function formatDateKey(value) {
  const date = toDateOrNull(value);
  if (!date) return "";
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseJsonValue(value, fallback = null) {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch (_error) {
    return fallback;
  }
}

function getJsonTrimmedStringSql(orderAlias = "o", jsonPath = "$") {
  return `NULLIF(NULLIF(TRIM(JSON_UNQUOTE(JSON_EXTRACT(${orderAlias}.raw_json, '${jsonPath}'))), ''), 'null')`;
}

function getFulfillmentStrategyIdSql(orderAlias = "o") {
  return `COALESCE(${orderAlias}.fulfillment_strategy_id, CAST(${getJsonTrimmedStringSql(orderAlias, "$.fulfillment.fulfillment_strategy")} AS UNSIGNED))`;
}

function getFulfillmentTypeSql(orderAlias = "o") {
  return `COALESCE(NULLIF(TRIM(${orderAlias}.fulfillment_type), ''), ${getJsonTrimmedStringSql(orderAlias, "$.fulfillment.type_display")}, ${getJsonTrimmedStringSql(orderAlias, "$.fulfillment.fulfillment_strategy_type")}, 'Unknown')`;
}

function getFulfillmentStatusSql(orderAlias = "o") {
  return `COALESCE(NULLIF(TRIM(${orderAlias}.fulfillment_status), ''), ${getJsonTrimmedStringSql(orderAlias, "$.fulfillment.status")}, 'Unknown')`;
}

function getFulfillmentDateSql(orderAlias = "o") {
  return `COALESCE(${orderAlias}.fulfillment_date, STR_TO_DATE(${getJsonTrimmedStringSql(orderAlias, "$.fulfillment.fulfillment_date")}, '%Y-%m-%d'))`;
}

function getPickupTimeSql(orderAlias = "o", fieldName) {
  return `COALESCE(NULLIF(TRIM(${orderAlias}.${fieldName}), ''), ${getJsonTrimmedStringSql(orderAlias, `$.fulfillment.${fieldName}`)})`;
}

function getFulfillmentSiteNameSql(orderAlias = "o", dropSiteAlias = "ds") {
  return `COALESCE(NULLIF(TRIM(${orderAlias}.fulfillment_strategy_name), ''), ${getJsonTrimmedStringSql(orderAlias, "$.fulfillment.fulfillment_strategy_name")}, NULLIF(TRIM(${dropSiteAlias}.name), ''), 'Unassigned')`;
}

function isMembershipPurchaseDropSite(site = {}) {
  const name = String(site?.name || "").trim().toLowerCase();
  if (name.includes("membership purchase")) return true;

  const raw = parseJsonValue(site?.rawJson || site?.raw_json, {});
  const formattedAddress = String(
    raw?.address?.formatted_address ||
    raw?.address?.street_address ||
    site?.address ||
    ""
  ).trim().toLowerCase();
  const instructions = String(
    raw?.availability?.instructions ||
    site?.instructions ||
    ""
  ).trim().toLowerCase();

  return (
    formattedAddress.includes("online delivery") &&
    instructions.includes("subscribing to a full farm csa membership")
  );
}

function getMembershipPurchaseOrderSql(orderAlias = "o", dropSiteAlias = "ds") {
  const fulfillmentSiteSql = getFulfillmentSiteNameSql(orderAlias, dropSiteAlias);
  return (
    "(" +
      `LOWER(${fulfillmentSiteSql}) LIKE '%membership purchase%' ` +
      "OR EXISTS (" +
        "SELECT 1 " +
        "FROM local_line_order_entries membership_entries " +
        `WHERE membership_entries.local_line_order_id = ${orderAlias}.local_line_order_id ` +
        "AND LOWER(COALESCE(membership_entries.category_name, '')) = 'membership'" +
      ")" +
    ")"
  );
}

function buildVendorEntryMatchSql({
  orderAlias = "o",
  entryAlias = "e",
  vendorName = "",
  vendorId = null
} = {}) {
  const clauses = [`COALESCE(${entryAlias}.vendor_name, '') = ?`];
  if (Number.isFinite(Number(vendorId)) && Number(vendorId) > 0) {
    clauses.push(
      `EXISTS (
        SELECT 1
        FROM local_line_product_meta llpm_vendor
        JOIN products vendor_products_by_id
          ON vendor_products_by_id.id = llpm_vendor.product_id
        WHERE llpm_vendor.local_line_product_id = ${entryAlias}.product_id
          AND vendor_products_by_id.vendor_id = ?
      )`
    );
    clauses.push(
      `EXISTS (
        SELECT 1
        FROM products vendor_products_by_name
        WHERE vendor_products_by_name.name = ${entryAlias}.product_name
          AND vendor_products_by_name.vendor_id = ?
      )`
    );
  }
  return `(${clauses.join(" OR ")})`;
}

function buildVendorReportingMatchSql({
  entryAlias = "r",
  vendorName = "",
  vendorId = null
} = {}) {
  const clauses = [`LOWER(TRIM(COALESCE(${entryAlias}.vendor_name, ''))) = LOWER(TRIM(?))`];
  if (Number.isFinite(Number(vendorId)) && Number(vendorId) > 0) {
    clauses.push(`${entryAlias}.vendor_id = ?`);
    clauses.push(
      `EXISTS (
        SELECT 1
        FROM local_line_product_meta llpm_vendor
        JOIN products vendor_products_by_id
          ON vendor_products_by_id.id = llpm_vendor.product_id
        WHERE llpm_vendor.local_line_product_id = ${entryAlias}.product_id
          AND vendor_products_by_id.vendor_id = ?
      )`
    );
    clauses.push(
      `EXISTS (
        SELECT 1
        FROM products vendor_products_by_name
        WHERE vendor_products_by_name.name = ${entryAlias}.product_name
          AND vendor_products_by_name.vendor_id = ?
      )`
    );
  }
  return `(${clauses.join(" OR ")})`;
}

function buildVendorMatchParams(vendorName = "", vendorId = null, idUseCount = 3) {
  const params = [vendorName];
  if (Number.isFinite(Number(vendorId)) && Number(vendorId) > 0) {
    for (let index = 0; index < idUseCount; index += 1) {
      params.push(Number(vendorId));
    }
  }
  return params;
}

async function syncVendorNamesFromLocalLineCache(connection = getPool()) {
  let vendorRows = [];
  try {
    [vendorRows] = await connection.query(
      `
        SELECT
          e.vendor_id AS vendorId,
          e.vendor_name AS vendorName,
          COUNT(*) AS rowCount,
          MAX(COALESCE(o.fulfillment_date, o.created_at_remote, e.updated_at, e.last_synced_at, e.created_at)) AS lastSeenAt
        FROM local_line_order_entries e
        LEFT JOIN local_line_orders o
          ON o.local_line_order_id = e.local_line_order_id
        WHERE e.vendor_id IS NOT NULL
          AND e.vendor_id > 0
          AND e.vendor_name IS NOT NULL
          AND TRIM(e.vendor_name) <> ''
        GROUP BY e.vendor_id, e.vendor_name
      `
    );
  } catch (error) {
    if (!isMissingTableError(error, "local_line_order_entries")) {
      throw error;
    }
  }

  const vendorById = new Map();
  vendorRows.forEach((row) => {
    const vendorId = Number(row.vendorId);
    const vendorName = String(row.vendorName || "").trim();
    if (!Number.isFinite(vendorId) || vendorId <= 0 || !vendorName) return;
    const current = vendorById.get(vendorId);
    const rowSeen = toTimestamp(row.lastSeenAt);
    const currentSeen = toTimestamp(current?.lastSeenAt);
    const rowCount = Number(row.rowCount || 0);
    const currentCount = Number(current?.rowCount || 0);
    if (!current || rowSeen > currentSeen || (rowSeen === currentSeen && rowCount > currentCount)) {
      vendorById.set(vendorId, {
        vendorId,
        vendorName,
        rowCount,
        lastSeenAt: row.lastSeenAt
      });
    }
  });

  let vendorsInserted = 0;
  let vendorsRenamed = 0;
  for (const vendor of vendorById.values()) {
    const [existingRows] = await connection.query(
      "SELECT id, name FROM vendors WHERE id = ? LIMIT 1",
      [vendor.vendorId]
    );
    const existing = existingRows[0] || null;
    if (!existing) {
      await connection.query(
        "INSERT INTO vendors (id, name) VALUES (?, ?)",
        [vendor.vendorId, vendor.vendorName]
      );
      vendorsInserted += 1;
    } else if (String(existing.name || "").trim() !== vendor.vendorName) {
      await connection.query(
        "UPDATE vendors SET name = ? WHERE id = ?",
        [vendor.vendorName, vendor.vendorId]
      );
      vendorsRenamed += 1;
    }
  }

  let productsUpdated = 0;
  try {
    const [productResult] = await connection.query(
      `
        UPDATE products p
        JOIN local_line_product_meta llpm
          ON llpm.product_id = p.id
        JOIN vendors v
          ON LOWER(TRIM(v.name)) = LOWER(TRIM(llpm.vendor_name))
        SET
          p.vendor_id = v.id,
          p.updated_at = NOW()
        WHERE llpm.vendor_name IS NOT NULL
          AND TRIM(llpm.vendor_name) <> ''
          AND (p.vendor_id IS NULL OR p.vendor_id <> v.id)
      `
    );
    productsUpdated = Number(productResult?.affectedRows || 0);
  } catch (error) {
    if (!isMissingTableError(error, "local_line_product_meta")) {
      throw error;
    }
  }

  return {
    vendorsSeen: vendorById.size,
    vendorsInserted,
    vendorsRenamed,
    productsUpdated
  };
}

function stripHtmlToText(value) {
  return String(value || "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/p>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeHostContactName(value) {
  const cleaned = String(value || "")
    .replace(/^[,;:.\s]+|[,;:.\s]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;

  const lowered = cleaned.toLowerCase();
  if (
    lowered.includes("dropsite") ||
    lowered.includes("host info") ||
    lowered.includes("call ") ||
    lowered.includes("text ") ||
    lowered.includes("reach out") ||
    lowered.includes("csa manager at")
  ) {
    return null;
  }

  return cleaned;
}

function normalizeHostContactEmail(value) {
  const cleaned = String(value || "")
    .replace(/^[,;:.\s<]+|[,;:.\s>]+$/g, "")
    .trim()
    .toLowerCase();
  if (!cleaned) return null;
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleaned)) return null;
  return cleaned;
}

function buildDropSiteContactText(site = {}) {
  const raw = parseJsonValue(site?.rawJson || site?.raw_json, {});
  const snippets = [
    raw?.availability?.instructions,
    raw?.description,
    raw?.short_description,
    raw?.pickup_instructions,
    raw?.notes,
    raw?.host_description,
    raw?.location_description,
    raw?.address?.description,
    site?.instructions
  ]
    .map((value) => stripHtmlToText(value))
    .filter(Boolean);

  return snippets.join(" ");
}

function extractDropSiteHostContact(site = {}) {
  const instructionText = buildDropSiteContactText(site);
  if (!instructionText) return null;

  const phonePattern = String.raw`(?:\+?1[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4})`;
  const emailPattern = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
  const emailMatches = Array.from(instructionText.matchAll(emailPattern));
  const parsedEmails = emailMatches
    .map((match) => normalizeHostContactEmail(match[0]))
    .filter(Boolean);
  const genericEmail = parsedEmails.find((email) => email === "fullfarmcsa@deckfamilyfarm.com") || null;
  const hostEmail = parsedEmails.find((email) => email !== "fullfarmcsa@deckfamilyfarm.com") || null;
  const patterns = [
    new RegExp(String.raw`hosts?\s+info\s+is:\s*([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){0,2})\s*[,;]?\s*(${phonePattern})`, "i"),
    new RegExp(String.raw`reach out to (?:your )?host,\s*([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){0,2})\s*,?\s*at\s*(${phonePattern})`, "i"),
    new RegExp(String.raw`reach out to (?:the )?host(?: and csa manager)?\s+([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){0,2})\s+at\s+(${phonePattern})`, "i"),
    new RegExp(String.raw`call or text\s+([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){0,2})\s*(${phonePattern})`, "i"),
    new RegExp(String.raw`text\s+([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){0,2})\s+at\s+(${phonePattern})`, "i"),
    new RegExp(String.raw`host(?: and csa manager)?\s+([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){0,2})\s+at\s+(${phonePattern})`, "i")
  ];

  for (const pattern of patterns) {
    const match = instructionText.match(pattern);
    if (!match) continue;
    const contactName = normalizeHostContactName(match[1]);
    const phone = String(match[2] || "").trim();
    if (!phone) continue;
    if (!contactName) {
      return {
        name: null,
        phone,
        email: hostEmail || genericEmail || null,
        indicator: "phone",
        source: "instructions"
      };
    }
    return {
      name: contactName,
      phone,
      email: hostEmail || genericEmail || null,
      indicator: "phone",
      source: "instructions"
    };
  }

  const fallbackPhoneMatch = instructionText.match(new RegExp(phonePattern, "i"));
  if (fallbackPhoneMatch?.[0]) {
    return {
      name: null,
      phone: String(fallbackPhoneMatch[0]).trim(),
      email: hostEmail || genericEmail || null,
      indicator: "phone",
      source: "instructions"
    };
  }

  if (hostEmail) {
    return {
      name: null,
      phone: null,
      email: hostEmail,
      indicator: "email",
      source: "instructions"
    };
  }

  if (genericEmail) {
    return {
      name: null,
      phone: null,
      email: genericEmail,
      indicator: "generic",
      source: "instructions"
    };
  }

  return {
    name: null,
    phone: null,
    email: null,
    indicator: "none",
    source: "instructions"
  };
}

function parseMonthKey(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  if (!Number.isFinite(year) || !Number.isFinite(monthIndex) || monthIndex < 0 || monthIndex > 11) {
    return null;
  }
  return {
    year,
    monthIndex,
    key: `${year}-${String(monthIndex + 1).padStart(2, "0")}`,
    start: new Date(year, monthIndex, 1),
    end: new Date(year, monthIndex + 1, 1)
  };
}

function isDateInMonth(date, monthInfo) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime()) || !monthInfo) return false;
  return date >= monthInfo.start && date < monthInfo.end;
}

function isDateInRange(date, rangeStart, rangeEnd) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return false;
  return date >= rangeStart && date < rangeEnd;
}

function countAvailableDatesInMonth(availability = {}, monthInfo) {
  const dates = Array.isArray(availability?.available_dates) ? availability.available_dates : [];
  const matchingDates = new Set();
  for (const item of dates) {
    const parsed = toDateOrNull(item?.available_date);
    if (isDateInMonth(parsed, monthInfo)) {
      matchingDates.add(formatDateKey(parsed));
    }
  }
  return matchingDates.size;
}

function countCustomDatesInMonth(availability = {}, monthInfo) {
  const dates = Array.isArray(availability?.custom_dates) ? availability.custom_dates : [];
  const matchingDates = new Set();
  for (const item of dates) {
    const parsed = toDateOrNull(item?.available_date || item?.date || item);
    if (isDateInMonth(parsed, monthInfo)) {
      matchingDates.add(formatDateKey(parsed));
    }
  }
  return matchingDates.size;
}

function getAvailabilityWeekdayNumbers(availability = {}) {
  const pairs = [
    ["repeat_on_sunday", 0],
    ["repeat_on_monday", 1],
    ["repeat_on_tuesday", 2],
    ["repeat_on_wednesday", 3],
    ["repeat_on_thursday", 4],
    ["repeat_on_friday", 5],
    ["repeat_on_saturday", 6]
  ];
  return pairs.filter(([key]) => Boolean(availability?.[key])).map(([, value]) => value);
}

function getWeekdayNumbersFromDayLabel(value) {
  const normalized = String(value || "").toLowerCase();
  const matches = [];
  const pairs = [
    ["sun", 0],
    ["mon", 1],
    ["tue", 2],
    ["wed", 3],
    ["thu", 4],
    ["fri", 5],
    ["sat", 6]
  ];
  for (const [token, weekday] of pairs) {
    if (normalized.includes(token)) {
      matches.push(weekday);
    }
  }
  return [...new Set(matches)];
}

function countWeekdayOccurrencesInMonth(monthInfo, weekdayNumbers = [], repeatStartDate = null) {
  if (!monthInfo || !weekdayNumbers.length) return 0;
  const allowedWeekdays = new Set(weekdayNumbers);
  const startDate = toDateOrNull(repeatStartDate);
  let count = 0;

  for (let day = 1; day <= 31; day += 1) {
    const current = new Date(monthInfo.year, monthInfo.monthIndex, day);
    if (current.getMonth() !== monthInfo.monthIndex) break;
    if (startDate && current < startDate) continue;
    if (allowedWeekdays.has(current.getDay())) {
      count += 1;
    }
  }

  return count;
}

function countMonthlyDateOccurrences(monthInfo, repeatOnDates = [], repeatStartDate = null) {
  if (!monthInfo || !Array.isArray(repeatOnDates) || !repeatOnDates.length) return 0;
  const startDate = toDateOrNull(repeatStartDate);
  let count = 0;

  for (const dateValue of repeatOnDates) {
    const day = Number(dateValue);
    if (!Number.isFinite(day) || day < 1 || day > 31) continue;
    const current = new Date(monthInfo.year, monthInfo.monthIndex, day);
    if (current.getMonth() !== monthInfo.monthIndex) continue;
    if (startDate && current < startDate) continue;
    count += 1;
  }

  return count;
}

function countAvailableDatesInRange(availability = {}, rangeStart, rangeEnd) {
  const dates = Array.isArray(availability?.available_dates) ? availability.available_dates : [];
  const matchingDates = new Set();
  for (const item of dates) {
    const parsed = toDateOrNull(item?.available_date);
    if (isDateInRange(parsed, rangeStart, rangeEnd)) {
      matchingDates.add(formatDateKey(parsed));
    }
  }
  return matchingDates.size;
}

function countCustomDatesInRange(availability = {}, rangeStart, rangeEnd) {
  const dates = Array.isArray(availability?.custom_dates) ? availability.custom_dates : [];
  const matchingDates = new Set();
  for (const item of dates) {
    const parsed = toDateOrNull(item?.available_date || item?.date || item);
    if (isDateInRange(parsed, rangeStart, rangeEnd)) {
      matchingDates.add(formatDateKey(parsed));
    }
  }
  return matchingDates.size;
}

function countWeekdayOccurrencesInRange(rangeStart, rangeEnd, weekdayNumbers = [], repeatStartDate = null) {
  if (!weekdayNumbers.length) return 0;
  const allowedWeekdays = new Set(weekdayNumbers);
  const startDate = toDateOrNull(repeatStartDate);
  let count = 0;
  for (let current = new Date(rangeStart); current < rangeEnd; current = addDays(current, 1)) {
    if (startDate && current < startDate) continue;
    if (allowedWeekdays.has(current.getDay())) {
      count += 1;
    }
  }
  return count;
}

function countMonthlyDateOccurrencesInRange(rangeStart, rangeEnd, repeatOnDates = [], repeatStartDate = null) {
  if (!Array.isArray(repeatOnDates) || !repeatOnDates.length) return 0;
  const validDays = new Set(
    repeatOnDates
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value) && value >= 1 && value <= 31)
  );
  if (!validDays.size) return 0;
  const startDate = toDateOrNull(repeatStartDate);
  let count = 0;
  for (let current = new Date(rangeStart); current < rangeEnd; current = addDays(current, 1)) {
    if (startDate && current < startDate) continue;
    if (validDays.has(current.getDate())) {
      count += 1;
    }
  }
  return count;
}

function getCustomDateKeysInRange(availability = {}, rangeStart, rangeEnd) {
  const dates = Array.isArray(availability?.custom_dates) ? availability.custom_dates : [];
  return [...new Set(
    dates
      .map((item) => toDateOrNull(item?.available_date || item?.date || item))
      .filter((value) => isDateInRange(value, rangeStart, rangeEnd))
      .map((value) => formatDateKey(value))
      .filter(Boolean)
  )].sort();
}

function getMonthlyDateKeysInRange(rangeStart, rangeEnd, repeatOnDates = [], repeatStartDate = null) {
  if (!Array.isArray(repeatOnDates) || !repeatOnDates.length) return [];
  const validDays = new Set(
    repeatOnDates
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value) && value >= 1 && value <= 31)
  );
  if (!validDays.size) return [];
  const startDate = toDateOrNull(repeatStartDate);
  const keys = [];
  for (let current = new Date(rangeStart); current < rangeEnd; current = addDays(current, 1)) {
    if (startDate && current < startDate) continue;
    if (validDays.has(current.getDate())) {
      keys.push(formatDateKey(current));
    }
  }
  return [...new Set(keys)].sort();
}

function getWeekdayDateKeysInRange(rangeStart, rangeEnd, weekdayNumbers = [], repeatStartDate = null) {
  if (!Array.isArray(weekdayNumbers) || !weekdayNumbers.length) return [];
  const allowedWeekdays = new Set(weekdayNumbers);
  const startDate = toDateOrNull(repeatStartDate);
  const keys = [];
  for (let current = new Date(rangeStart); current < rangeEnd; current = addDays(current, 1)) {
    if (startDate && current < startDate) continue;
    if (allowedWeekdays.has(current.getDay())) {
      keys.push(formatDateKey(current));
    }
  }
  return [...new Set(keys)].sort();
}

function getAvailableDateKeysInRange(availability = {}, rangeStart, rangeEnd) {
  const dates = Array.isArray(availability?.available_dates) ? availability.available_dates : [];
  return [...new Set(
    dates
      .map((item) => toDateOrNull(item?.available_date))
      .filter((value) => isDateInRange(value, rangeStart, rangeEnd))
      .map((value) => formatDateKey(value))
      .filter(Boolean)
  )].sort();
}

function getDropSiteScheduledDateKeysForRange(site = {}, rangeStart, rangeEnd, fallbackOrderDates = []) {
  const availability =
    parseJsonValue(site?.availabilityJson || site?.availability_json, null) ||
    parseJsonValue(site?.rawJson || site?.raw_json, {})?.availability ||
    {};

  const customDateKeys = getCustomDateKeysInRange(availability, rangeStart, rangeEnd);
  if (customDateKeys.length) return customDateKeys;

  const repeatOnDates = Array.isArray(availability?.repeat_on_dates) ? availability.repeat_on_dates : [];
  const repeatStartDate = availability?.repeat_start_date || null;
  const monthlyDateKeys = getMonthlyDateKeysInRange(
    rangeStart,
    rangeEnd,
    repeatOnDates,
    repeatStartDate
  );
  if (monthlyDateKeys.length) return monthlyDateKeys;

  const weekdayNumbers = getAvailabilityWeekdayNumbers(availability);
  const weekdayDateKeys = getWeekdayDateKeysInRange(rangeStart, rangeEnd, weekdayNumbers, repeatStartDate);
  if (weekdayDateKeys.length) return weekdayDateKeys;

  const availableDateKeys = getAvailableDateKeysInRange(availability, rangeStart, rangeEnd);
  if (availableDateKeys.length) return availableDateKeys;

  const labelWeekdays = getWeekdayNumbersFromDayLabel(site?.dayOfWeek);
  const labelWeekdayDateKeys = getWeekdayDateKeysInRange(rangeStart, rangeEnd, labelWeekdays);
  if (labelWeekdayDateKeys.length) return labelWeekdayDateKeys;

  return [...new Set(
    (fallbackOrderDates || [])
      .filter((value) => isDateInRange(value, rangeStart, rangeEnd))
      .map((value) => formatDateKey(value))
      .filter(Boolean)
  )].sort();
}

function getDropSiteScheduledDropCountForRange(site = {}, rangeStart, rangeEnd, fallbackOrderDates = []) {
  return getDropSiteScheduledDateKeysForRange(
    site,
    rangeStart,
    rangeEnd,
    fallbackOrderDates
  ).length;
}

function getDropSiteScheduledDropCount(site = {}, monthKey, fallbackOrderDates = []) {
  const monthInfo = parseMonthKey(monthKey);
  if (!monthInfo) return 0;
  return getDropSiteScheduledDropCountForRange(
    site,
    monthInfo.start,
    monthInfo.end,
    fallbackOrderDates
  );
}

function getDropSitePerformanceTier(averageWeeklyOrders) {
  const numeric = Number(averageWeeklyOrders) || 0;
  if (numeric > 5) return "good";
  if (numeric >= 4) return "warn";
  return "bad";
}

function normalizeDraftPackage(payload = {}, fallbackName = "ea") {
  const price = Number(payload.price);
  return {
    name: String(payload.name || fallbackName).trim() || fallbackName,
    price: Number.isFinite(price) ? Number(price.toFixed(2)) : NaN,
    packageCode: toNullableString(payload.packageCode),
    unit: toNullableString(payload.unit),
    numOfItems: toOptionalInteger(payload.numOfItems, 1) || 1,
    visible: payload.visible === false || payload.visible === 0 || payload.visible === "0" ? 0 : 1,
    trackInventory:
      payload.trackInventory === true || payload.trackInventory === 1 || payload.trackInventory === "1"
        ? 1
        : 0,
    inventory: toOptionalInteger(payload.inventory, 0) || 0,
    trackType: toNullableString(payload.trackType) || "package",
    chargeType: toNullableString(payload.chargeType) || "package"
  };
}

async function getNextManualId(connection, tableName) {
  const [rows] = await connection.query(
    `SELECT COALESCE(MAX(id), 0) + 1 AS nextId FROM ${tableName}`
  );
  return Number(rows?.[0]?.nextId || 1);
}

async function upsertLocalOnlyProductMeta(db, productId, productRow = {}) {
  const now = new Date();
  const existingRows = await db
    .select()
    .from(localLineProductMeta)
    .where(eq(localLineProductMeta.productId, productId))
    .catch(() => []);

  const payload = {
    localLineProductId: 0,
    status: "local-only",
    visible: typeof productRow.visible === "undefined" ? null : Number(productRow.visible) ? 1 : 0,
    trackInventory:
      typeof productRow.trackInventory === "undefined"
        ? null
        : Number(productRow.trackInventory)
          ? 1
          : 0,
    inventoryType: "package",
    productInventory: toOptionalInteger(productRow.inventory, 0),
    packageCodesEnabled: 0,
    rawJson: null,
    updatedAt: now,
    lastSyncedAt: null
  };

  if (existingRows.length) {
    await db
      .update(localLineProductMeta)
      .set(payload)
      .where(eq(localLineProductMeta.productId, productId));
    return;
  }

  await db.insert(localLineProductMeta).values({
    productId,
    createdAt: now,
    ...payload
  });
}

async function createLocalProductRecord(connection, payload) {
  const vendor = await validateVendorAssignment(connection, payload.vendorId);
  requireProductPricingUnit(payload, isSourcePricingVendor(vendor));
  const now = new Date();
  const productId = await getNextManualId(connection, "products");
  const normalizedPackages = (Array.isArray(payload.packages) ? payload.packages : [])
    .map((pkg, index) => normalizeDraftPackage(pkg, index === 0 ? "ea" : `Package ${index + 1}`))
    .filter((pkg) => Number.isFinite(pkg.price));

  if (!normalizedPackages.length) {
    throw new Error("At least one package with a valid price is required");
  }

  const productRecord = {
    id: productId,
    ...productBasketFlags(payload, vendor.name),
    name: String(payload.name || "").trim(),
    description: payload.description || "",
    visible: payload.visible ? 1 : 0,
    trackInventory: payload.trackInventory ? 1 : 0,
    inventory: toOptionalInteger(payload.inventory, 0) || 0,
    categoryId: toOptionalInteger(payload.categoryId, null),
    vendorId: Number(vendor.id),
    thumbnailUrl: toNullableString(payload.thumbnailUrl),
    createdAt: now,
    updatedAt: now,
    isDeleted: 0
  };

  if (!productRecord.name) {
    throw new Error("Product name is required");
  }

  await connection.query(
    `
      INSERT INTO products (
        id, name, description, visible, track_inventory, inventory,
        category_id, vendor_id, thumbnail_url, created_at, updated_at, is_deleted, exclude_from_snap, exclude_from_guest
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    [
      productRecord.id,
      productRecord.name,
      productRecord.description,
      productRecord.visible,
      productRecord.trackInventory,
      productRecord.inventory,
      productRecord.categoryId,
      productRecord.vendorId,
      productRecord.thumbnailUrl,
      productRecord.createdAt,
      productRecord.updatedAt,
      productRecord.isDeleted, Number(productRecord.excludeFromSnap), Number(productRecord.excludeFromGuest)
    ]
  );

  let nextPackageId = await getNextManualId(connection, "packages");
  const createdPackages = [];
  for (const draftPackage of normalizedPackages) {
    const packageRecord = {
      id: nextPackageId,
      productId,
      name: draftPackage.name,
      price: draftPackage.price,
      packageCode: draftPackage.packageCode,
      unit: draftPackage.unit,
      numOfItems: draftPackage.numOfItems,
      trackType: draftPackage.trackType,
      chargeType: draftPackage.chargeType,
      visible: draftPackage.visible,
      trackInventory: draftPackage.trackInventory,
      inventory: draftPackage.inventory
    };
    createdPackages.push(packageRecord);
    nextPackageId += 1;
  }

  for (const pkg of createdPackages) {
    await connection.query(
      `
        INSERT INTO packages (
          id, product_id, name, price, package_code, unit, num_of_items,
          track_type, charge_type, visible, track_inventory, inventory
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        pkg.id,
        pkg.productId,
        pkg.name,
        pkg.price,
        pkg.packageCode,
        pkg.unit,
        pkg.numOfItems,
        pkg.trackType,
        pkg.chargeType,
        pkg.visible,
        pkg.trackInventory,
        pkg.inventory
      ]
    );
  }

  await connection.query(
    `
      INSERT INTO product_sales (product_id, on_sale, sale_discount, updated_at)
      VALUES (?, ?, ?, ?)
    `,
    [
      productId,
      payload.onSale ? 1 : 0,
      typeof payload.saleDiscount === "number" ? payload.saleDiscount : 0,
      now
    ]
  );

  return {
    productId,
    productRecord,
    packages: createdPackages
  };
}

function normalizePricingUnitOfMeasure(value) {
  return String(value || "each").trim().toLowerCase() === "lbs" ? "lbs" : "each";
}

function getPricingProfileField(profile, camelKey, snakeKey) {
  if (Object.prototype.hasOwnProperty.call(profile || {}, camelKey)) {
    return profile[camelKey];
  }
  return profile?.[snakeKey];
}

function formatPackageWeight(value) {
  const numeric = toNumber(value);
  return numeric === null ? null : numeric.toFixed(2);
}

function buildSourceWeightPackageName(pricingProfile = {}) {
  const unitOfMeasure = normalizePricingUnitOfMeasure(
    getPricingProfileField(pricingProfile, "unitOfMeasure", "unit_of_measure")
  );
  if (unitOfMeasure !== "lbs") return null;

  const minWeight = toNumber(getPricingProfileField(pricingProfile, "minWeight", "min_weight"));
  const maxWeight = toNumber(getPricingProfileField(pricingProfile, "maxWeight", "max_weight"));
  const avgWeightOverride = toNumber(
    getPricingProfileField(pricingProfile, "avgWeightOverride", "avg_weight_override")
  );

  if (minWeight !== null && maxWeight !== null) {
    if (minWeight === maxWeight) return `${formatPackageWeight(minWeight)} lbs`;
    return `${formatPackageWeight(minWeight)} - ${formatPackageWeight(maxWeight)} lbs`;
  }
  if (avgWeightOverride !== null) return `${formatPackageWeight(avgWeightOverride)} lbs`;
  if (minWeight !== null) return `${formatPackageWeight(minWeight)} lbs`;
  if (maxWeight !== null) return `${formatPackageWeight(maxWeight)} lbs`;
  return null;
}

const GENERATED_WEIGHT_PACKAGE_NAME_PATTERN =
  /^\s*\d+(?:\.\d+)?(?:\s*(?:-|to)\s*\d+(?:\.\d+)?)?\s*(?:lb|lbs|pound|pounds)\s*$/i;

function shouldReplaceGeneratedWeightPackageName(currentName, nextName) {
  const current = String(currentName || "").trim();
  const next = String(nextName || "").trim();
  if (!next || current === next) return false;
  return !current || GENERATED_WEIGHT_PACKAGE_NAME_PATTERN.test(current);
}

async function syncGeneratedWeightPackageNames(connection, productId, pricingProfile = {}, options = {}) {
  if (!isSourcePricingVendor(options.vendor)) return 0;

  const nextName = buildSourceWeightPackageName(pricingProfile);
  if (!nextName) return 0;

  const [packageRows] = await connection.query(
    "SELECT id, name FROM packages WHERE product_id = ?",
    [productId]
  );
  let updated = 0;

  for (const packageRow of packageRows) {
    if (!shouldReplaceGeneratedWeightPackageName(packageRow.name, nextName)) continue;
    await connection.query(
      "UPDATE packages SET name = ? WHERE id = ?",
      [nextName, packageRow.id]
    );
    await connection.query(
      "UPDATE local_line_price_list_entries SET package_name = ? WHERE package_id = ?",
      [nextName, packageRow.id]
    );
    updated += 1;
  }

  return updated;
}

async function syncGeneratedWeightPackageNamesDb(db, productId, pricingProfile = {}, options = {}) {
  if (!isSourcePricingVendor(options.vendor)) return 0;

  const nextName = buildSourceWeightPackageName(pricingProfile);
  if (!nextName) return 0;

  const packageRows = await db.select().from(packages).where(eq(packages.productId, productId));
  let updated = 0;

  for (const packageRow of packageRows) {
    if (!shouldReplaceGeneratedWeightPackageName(packageRow.name, nextName)) continue;
    await db
      .update(packages)
      .set({ name: nextName })
      .where(eq(packages.id, packageRow.id));
    await db
      .update(localLinePriceListEntries)
      .set({ packageName: nextName })
      .where(eq(localLinePriceListEntries.packageId, packageRow.id));
    updated += 1;
  }

  return updated;
}

function normalizePricingProfileInput(payload = {}) {
  return {
    unitOfMeasure:
      typeof payload.unitOfMeasure === "undefined"
        ? undefined
        : normalizePricingUnitOfMeasure(payload.unitOfMeasure),
    sourceUnitPrice:
      typeof payload.sourceUnitPrice === "undefined"
        ? undefined
        : (payload.sourceUnitPrice === null ? null : Number(payload.sourceUnitPrice)),
    minWeight:
      typeof payload.minWeight === "undefined"
        ? undefined
        : (payload.minWeight === null ? null : Number(payload.minWeight)),
    maxWeight:
      typeof payload.maxWeight === "undefined"
        ? undefined
        : (payload.maxWeight === null ? null : Number(payload.maxWeight)),
    avgWeightOverride:
      typeof payload.avgWeightOverride === "undefined"
        ? undefined
        : (payload.avgWeightOverride === null ? null : Number(payload.avgWeightOverride)),
    sourceMultiplier:
      typeof payload.sourceMultiplier === "undefined"
        ? undefined
        : (payload.sourceMultiplier === null ? null : Number(payload.sourceMultiplier))
  };
}

function validateSourcePricingProfile(pricingProfile) {
  const sourceUnitPrice = toNumber(pricingProfile.sourceUnitPrice);
  if (sourceUnitPrice === null || sourceUnitPrice <= 0) {
    throw new Error("DFF source price is required for source-pricing vendors.");
  }
}

async function upsertProductPricingProfileRecord(connection, productId, payload = {}, options = {}) {
  const now = new Date();
  const normalized = normalizePricingProfileInput(payload);
  const vendorSourceMultiplier =
    isSourcePricingVendor(options.vendor)
      ? normalizeVendorSourceMultiplierInput(options.vendor?.sourceMultiplier)
      : null;
  const forceNoMarkup = isNoMarkupProduct(options.product);
  const [existingRows] = await connection.query(
    "SELECT * FROM product_pricing_profiles WHERE product_id = ? LIMIT 1",
    [productId]
  );
  const existing = existingRows[0] || null;

  const record = {
    unit_of_measure: normalized.unitOfMeasure ?? existing?.unit_of_measure ?? "each",
    source_unit_price:
      typeof normalized.sourceUnitPrice === "undefined"
        ? (existing?.source_unit_price ?? null)
        : normalized.sourceUnitPrice,
    min_weight:
      typeof normalized.minWeight === "undefined"
        ? (existing?.min_weight ?? null)
        : normalized.minWeight,
    max_weight:
      typeof normalized.maxWeight === "undefined"
        ? (existing?.max_weight ?? null)
        : normalized.maxWeight,
    avg_weight_override:
      typeof normalized.avgWeightOverride === "undefined"
        ? (existing?.avg_weight_override ?? null)
        : normalized.avgWeightOverride,
    source_multiplier:
      forceNoMarkup
        ? 1
        : (
            vendorSourceMultiplier !== null
              ? vendorSourceMultiplier
              : (
                  typeof normalized.sourceMultiplier === "undefined" ||
                  normalized.sourceMultiplier === null ||
                  !Number.isFinite(Number(normalized.sourceMultiplier))
                    ? (existing?.source_multiplier ?? 0.5412)
                    : normalized.sourceMultiplier
                )
          ),
    price_changed_at: now,
    remote_sync_status: "pending",
    remote_sync_message: "Local source pricing updated. Apply to remote store pending.",
    remote_synced_at: null,
    updated_at: now
  };

  if (existing) {
    await connection.query(
      `
        UPDATE product_pricing_profiles
        SET unit_of_measure = ?, source_unit_price = ?, min_weight = ?, max_weight = ?,
            avg_weight_override = ?, source_multiplier = ?, price_changed_at = ?,
            remote_sync_status = ?, remote_sync_message = ?, remote_synced_at = ?, updated_at = ?
        WHERE product_id = ?
      `,
      [
        record.unit_of_measure,
        record.source_unit_price,
        record.min_weight,
        record.max_weight,
        record.avg_weight_override,
        record.source_multiplier,
        record.price_changed_at,
        record.remote_sync_status,
        record.remote_sync_message,
        record.remote_synced_at,
        record.updated_at,
        productId
      ]
    );
    await syncGeneratedWeightPackageNames(connection, productId, record, options);
    return;
  }

  await connection.query(
    `
      INSERT INTO product_pricing_profiles (
        product_id, unit_of_measure, source_unit_price, min_weight, max_weight,
        avg_weight_override, source_multiplier, on_sale, sale_discount, price_changed_at,
        remote_sync_status, remote_sync_message, remote_synced_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    [
      productId,
      record.unit_of_measure,
      record.source_unit_price,
      record.min_weight,
      record.max_weight,
      record.avg_weight_override,
      record.source_multiplier,
      0,
      0,
      record.price_changed_at,
      record.remote_sync_status,
      record.remote_sync_message,
      record.remote_synced_at,
      now,
      now
    ]
  );
  await syncGeneratedWeightPackageNames(connection, productId, record, options);
}

async function markProductRemoteSyncPending(connection, productId, message) {
  const now = new Date();
  const remoteSyncMessage =
    String(message || "").trim() || "Local changes updated. Apply to remote store pending.";
  const [existingRows] = await connection.query(
    "SELECT product_id FROM product_pricing_profiles WHERE product_id = ? LIMIT 1",
    [productId]
  );

  if (existingRows[0]) {
    await connection.query(
      `
        UPDATE product_pricing_profiles
        SET remote_sync_status = ?, remote_sync_message = ?, remote_synced_at = ?, updated_at = ?
        WHERE product_id = ?
      `,
      ["pending", remoteSyncMessage, null, now, productId]
    );
    return;
  }

  await connection.query(
    `
      INSERT INTO product_pricing_profiles (
        product_id, unit_of_measure, source_unit_price, min_weight, max_weight,
        avg_weight_override, source_multiplier, on_sale, sale_discount,
        remote_sync_status, remote_sync_message, remote_synced_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        remote_sync_status = VALUES(remote_sync_status),
        remote_sync_message = VALUES(remote_sync_message),
        remote_synced_at = VALUES(remote_synced_at),
        updated_at = VALUES(updated_at)
    `,
    [
      productId,
      "each",
      null,
      null,
      null,
      null,
      0.5412,
      0,
      0,
      "pending",
      remoteSyncMessage,
      null,
      now,
      now
    ]
  );
}

async function duplicateLocalProductRecord(connection, sourceProductId, { forPricing = false, user } = {}) {
  const [productRows] = await connection.query(
    "SELECT * FROM products WHERE id = ? LIMIT 1",
    [sourceProductId]
  );
  const sourceProduct = productRows[0];
  if (!sourceProduct) {
    throw new Error("Product not found");
  }
  const sourceVendor = await validateVendorAssignment(connection, sourceProduct.vendor_id);

  const [packageRows] = await connection.query(
    "SELECT * FROM packages WHERE product_id = ? ORDER BY id",
    [sourceProductId]
  );
  const [saleRows] = await connection.query(
    "SELECT * FROM product_sales WHERE product_id = ? LIMIT 1",
    [sourceProductId]
  );
  const [profileRows] = await connection.query(
    "SELECT * FROM product_pricing_profiles WHERE product_id = ? LIMIT 1",
    [sourceProductId]
  );
  const [vendorRows] = sourceProduct.vendor_id
    ? await connection.query(
        `
          SELECT
            member_markup AS memberMarkup,
            price_list_markup AS priceListMarkup,
            source_multiplier AS sourceMultiplier
          FROM vendors
          WHERE id = ? LIMIT 1
        `,
        [sourceProduct.vendor_id]
      )
    : [[]];
  const [imageRows] = await connection.query(
    "SELECT url, url_hash FROM product_images WHERE product_id = ? ORDER BY id",
    [sourceProductId]
  );
  const [mediaRows] = await connection.query(
    `
      SELECT source_url, remote_url, storage_key, public_url, thumbnail_url, sort_order,
             is_primary, alt_text, content_hash, width, height, mime_type
      FROM product_media
      WHERE product_id = ?
      ORDER BY sort_order, id
    `,
    [sourceProductId]
  );
  const [tagRows] = await connection.query(
    "SELECT tag_id AS tagId FROM product_tags WHERE product_id = ?",
    [sourceProductId]
  );
  const created = await createLocalProductRecord(connection, {
    pricingProfile: { unitOfMeasure: profileRows[0]?.unit_of_measure || (isSourcePricingVendor(sourceVendor) ? null : 'each') },
    excludeFromSnap: Boolean(sourceProduct.exclude_from_snap),
    excludeFromGuest: Boolean(sourceProduct.exclude_from_guest),
    name: `${sourceProduct.name} Copy`,
    description: sourceProduct.description || "",
    visible: forPricing ? false : Boolean(sourceProduct.visible),
    trackInventory: Boolean(sourceProduct.track_inventory),
    inventory: forPricing ? 0 : Number(sourceProduct.inventory || 0),
    categoryId: sourceProduct.category_id,
    vendorId: sourceProduct.vendor_id,
    thumbnailUrl: sourceProduct.thumbnail_url,
    onSale: forPricing ? false : Boolean(saleRows[0]?.on_sale),
    saleDiscount: forPricing ? 0 :
      saleRows[0]?.sale_discount === null || typeof saleRows[0]?.sale_discount === "undefined"
        ? 0
        : Number(saleRows[0].sale_discount),
    packages: packageRows.map((pkg) => ({
      name: pkg.name,
      price: Number(pkg.price),
      packageCode: forPricing ? "" : pkg.package_code,
      unit: pkg.unit,
      numOfItems: pkg.num_of_items,
      visible: forPricing ? false : pkg.visible,
      trackInventory: pkg.track_inventory,
      inventory: forPricing ? 0 : pkg.inventory,
      trackType: pkg.track_type,
      chargeType: pkg.charge_type
    }))
  });

  const now = new Date();
  const profile = profileRows[0] || null;
  const vendor = vendorRows[0] || null;
  const forceNoMarkup = isNoMarkupProduct({ name: created.productRecord.name });
  const defaultCsaMarkup = forceNoMarkup
    ? 0
    : (
        Number.isFinite(Number(vendor?.priceListMarkup))
          ? Number(vendor.priceListMarkup)
          : Number.isFinite(Number(vendor?.memberMarkup))
            ? Number(vendor.memberMarkup)
          : (Number.isFinite(Number(profile?.member_markup)) ? Number(profile.member_markup) : 0.4)
      );
  const defaultSaleDiscount =
    profile?.sale_discount === null || typeof profile?.sale_discount === "undefined"
      ? (
          saleRows[0]?.sale_discount === null || typeof saleRows[0]?.sale_discount === "undefined"
            ? 0
            : Number(saleRows[0].sale_discount)
        )
      : Number(profile.sale_discount);

  await connection.query(
    `
      INSERT INTO product_pricing_profiles (
        product_id, unit_of_measure, source_unit_price, min_weight, max_weight,
        avg_weight_override, source_multiplier, guest_markup, member_markup,
        herd_share_markup, snap_markup, on_sale, sale_discount,
        price_changed_at, remote_sync_status, remote_sync_message, remote_synced_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    [
      created.productId,
      profile?.unit_of_measure || "each",
      profile?.source_unit_price ?? null,
      profile?.min_weight ?? null,
      profile?.max_weight ?? null,
      profile?.avg_weight_override ?? null,
      forceNoMarkup
        ? 1
        : Number.isFinite(Number(vendor?.sourceMultiplier))
          ? Number(vendor.sourceMultiplier)
          : (Number.isFinite(Number(profile?.source_multiplier)) ? Number(profile.source_multiplier) : 0.5412),
      defaultCsaMarkup,
      defaultCsaMarkup,
      defaultCsaMarkup,
      defaultCsaMarkup,
      forPricing ? 0 : profile ? profile.on_sale : (saleRows[0]?.on_sale ? 1 : 0),
      forPricing ? 0 : defaultSaleDiscount,
      now,
      "pending",
      "Duplicate created with default CSA markup applied to all price lists. Apply to remote store pending.",
      null,
      now,
      now
    ]
  );

  for (const row of imageRows) {
    await connection.query(
      "INSERT INTO product_images (product_id, url, url_hash) VALUES (?, ?, ?)",
      [created.productId, row.url, row.url_hash]
    );
  }

  for (const row of mediaRows) {
    await connection.query(
      `
        INSERT INTO product_media (
          product_id, source, source_media_id, source_url, remote_url, storage_key,
          public_url, thumbnail_url, sort_order, is_primary, alt_text, content_hash,
          width, height, mime_type, created_at, updated_at, last_synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        created.productId,
        "local-copy",
        null,
        row.source_url,
        row.remote_url,
        row.storage_key,
        row.public_url,
        row.thumbnail_url,
        row.sort_order,
        row.is_primary,
        row.alt_text,
        row.content_hash,
        row.width,
        row.height,
        row.mime_type,
        now,
        now,
        null
      ]
    );
  }

  for (const row of tagRows) {
    await connection.query(
      "INSERT INTO product_tags (product_id, tag_id) VALUES (?, ?)",
      [created.productId, row.tagId]
    );
  }

  if (forPricing) await copyEnterprisePricing(connection, sourceProductId, created, packageRows, user);
  return created;
}

async function loadProductDeleteContext(connection, productId) {
  const [productRows] = await connection.query(
    "SELECT id FROM products WHERE id = ? FOR UPDATE",
    [productId]
  );
  if (!productRows[0]) {
    throw new Error("Product not found");
  }

  const [productMetaRows] = await connection.query(
    "SELECT local_line_product_id AS localLineProductId FROM local_line_product_meta WHERE product_id = ? FOR UPDATE",
    [productId]
  ).catch((error) => {
    if (isMissingTableError(error, "local_line_product_meta")) return [[]];
    throw error;
  });
  return {
    productId,
    localLineProductId: Number(productMetaRows?.[0]?.localLineProductId || 0)
  };
}

async function deleteProductRecord(connection, productId) {
  const [packageRows] = await connection.query(
    "SELECT id FROM packages WHERE product_id = ?",
    [productId]
  );
  const packageIds = packageRows
    .map((row) => Number(row.id))
    .filter((value) => Number.isFinite(value));

  if (packageIds.length) {
    const placeholders = packageIds.map(() => "?").join(", ");
    await connection.query(
      `DELETE FROM package_price_list_memberships WHERE package_id IN (${placeholders})`,
      packageIds
    );
  }

  await connection.query("DELETE FROM product_price_list_memberships WHERE product_id = ?", [productId]);
  await connection.query("DELETE FROM product_pricing_profiles WHERE product_id = ?", [productId]);
  await connection.query("DELETE FROM product_sales WHERE product_id = ?", [productId]);
  await connection.query("DELETE FROM product_images WHERE product_id = ?", [productId]);
  await connection.query("DELETE FROM product_tags WHERE product_id = ?", [productId]);
  await connection.query("DELETE FROM reviews WHERE product_id = ?", [productId]);
  await connection.query("DELETE FROM packages WHERE product_id = ?", [productId]);

  await connection.query("DELETE FROM local_line_price_list_entries WHERE product_id = ?", [productId]).catch((error) => {
    if (isMissingTableError(error, "local_line_price_list_entries")) return;
    throw error;
  });
  await connection.query("DELETE FROM local_line_package_meta WHERE product_id = ?", [productId]).catch((error) => {
    if (isMissingTableError(error, "local_line_package_meta")) return;
    throw error;
  });
  await connection.query("DELETE FROM local_line_sync_issues WHERE product_id = ?", [productId]).catch((error) => {
    if (isMissingTableError(error, "local_line_sync_issues")) return;
    throw error;
  });
  await connection.query("DELETE FROM product_media WHERE product_id = ?", [productId]).catch((error) => {
    if (isMissingTableError(error, "product_media")) return;
    throw error;
  });
  await connection.query("DELETE FROM local_line_product_meta WHERE product_id = ?", [productId]).catch((error) => {
    if (isMissingTableError(error, "local_line_product_meta")) return;
    throw error;
  });
  await connection.query("DELETE FROM products WHERE id = ?", [productId]);
}

async function loadAdminRoleKeysForUser(userId) {
  if (!Number.isFinite(Number(userId))) return [];
  await ensureAdminAccessSchema();
  const [rows] = await getPool().query(
    `
      SELECT r.role_key AS roleKey
      FROM admin_user_roles ur
      JOIN admin_roles r ON r.id = ur.role_id
      WHERE ur.user_id = ?
      ORDER BY r.role_key
    `,
    [Number(userId)]
  );
  return rows.map((row) => row.roleKey).filter(Boolean);
}

async function replaceAdminRolesForUser(userId, roleKeys) {
  const normalized = normalizeAdminRoleKeys(roleKeys);
  const pool = getPool();
  await ensureAdminAccessSchema();
  await pool.query("DELETE FROM admin_user_roles WHERE user_id = ?", [userId]);
  if (!normalized.length) return normalized;
  await pool.query(
    `
      INSERT INTO admin_user_roles (user_id, role_id, created_at)
      SELECT ?, id, ?
      FROM admin_roles
      WHERE role_key IN (?)
    `,
    [userId, new Date(), normalized]
  );
  return normalized;
}

async function countOtherActiveFullAdmins(userId) {
  await ensureAdminAccessSchema();
  const [rows] = await getPool().query(
    `
      SELECT COUNT(*) AS count
      FROM users u
      JOIN admin_user_roles ur ON ur.user_id = u.id
      JOIN admin_roles r ON r.id = ur.role_id
      WHERE r.role_key = 'admin'
        AND COALESCE(u.active, 1) = 1
        AND u.id <> ?
    `,
    [Number(userId) || 0]
  );
  return Number(rows[0]?.count || 0);
}

async function assertAdminRoleChangeSafe(userId, active, roleKeys) {
  const normalized = normalizeAdminRoleKeys(roleKeys);
  if (active && normalized.includes("admin")) return;
  const otherAdmins = await countOtherActiveFullAdmins(userId);
  if (otherAdmins <= 0) {
    const error = new Error("At least one active full admin user is required.");
    error.status = 400;
    throw error;
  }
}

async function authenticateLocalAdminWithPassword(username, password) {
  const db = getDb();
  const rows = await db.select().from(users).where(eq(users.username, username));
  if (!rows.length) {
    const error = new Error("Invalid credentials");
    error.status = 401;
    throw error;
  }
  if (rows[0].active === 0) {
    const error = new Error("User is inactive");
    error.status = 403;
    throw error;
  }

  const valid = await bcrypt.compare(password, rows[0].passwordHash);
  if (!valid) {
    const error = new Error("Invalid credentials");
    error.status = 401;
    throw error;
  }

  return rows[0];
}

router.post("/login", async (req, res) => {
  try {
    const username = String(req.body?.username || "").trim();
    const { password } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ error: "Missing credentials" });
    }

    await ensureAdminAccessSchema().catch((error) => {
      console.warn("Admin access schema bootstrap skipped for /admin/login:", error.message);
    });
    const user = shouldUseTimesheetsAdminAuth()
      ? (await authenticateLocalAdminWithTimesheets(username, password)).user
      : await authenticateLocalAdminWithPassword(username, password);

    const adminRoles = await loadAdminRoleKeysForUser(Number(user.id));
    const hasLegacyAdminRole = user.role === "administrator" || user.role === "admin";
    if (!hasLegacyAdminRole && !adminRoles.length) {
      return res.status(403).json({ error: "Admin access required" });
    }

    const token = issueAdminToken(user, adminRoles);

    if (req.staffPreviewSignIn) req.staffPreviewSignIn(user.id, res);
    return res.json({
      token,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        name: user.name || "",
        role: user.role,
        adminRoles
      }
    });
  } catch (error) {
    if (error.status && error.status < 500) {
      return res.status(error.status).json({ error: error.message || "Invalid credentials" });
    }
    console.error("Admin login failed:", error.message);
    return res.status(error.status || 500).json({ error: error.message || "Server login error" });
  }
});

router.get("/me", requireAdminSession, async (req, res) => {
  const db = getDb();
  await ensureAdminAccessSchema();
  const userId = Number(req.admin?.userId || req.admin?.adminId);
  const rows = await db.select().from(users).where(eq(users.id, userId));
  if (!rows.length) {
    return res.status(404).json({ error: "User not found" });
  }
  res.json({
    user: {
      id: rows[0].id,
      username: rows[0].username,
      email: rows[0].email,
      name: rows[0].name || "",
      role: rows[0].role,
      active: rows[0].active !== 0,
      adminRoles: await loadAdminRoleKeysForUser(Number(rows[0].id))
    }
  });
});

router.get("/admin-users", requireAdminPermission("user_admin"), async (_req, res) => {
  await ensureAdminAccessSchema();
  const [userRows] = await getPool().query(
    `
      SELECT
        u.id,
        u.username,
        u.email,
        u.name,
        u.role,
        COALESCE(u.active, 1) AS active,
        u.timesheets_user_id AS timesheetsUserId,
        u.timesheets_employee_id AS timesheetsEmployeeId,
        u.created_at AS createdAt,
        u.updated_at AS updatedAt,
        GROUP_CONCAT(r.role_key ORDER BY r.role_key SEPARATOR ',') AS adminRoleKeys
      FROM users u
      JOIN admin_user_roles ur ON ur.user_id = u.id
      JOIN admin_roles r ON r.id = ur.role_id
      GROUP BY u.id
      ORDER BY u.username
    `
  );

  res.json({
    roles: ADMIN_ROLE_DEFINITIONS,
    users: userRows.map((row) => ({
      id: row.id,
      username: row.username,
      email: row.email,
      name: row.name || "",
      role: row.role,
      active: Boolean(row.active),
      timesheetsUserId: row.timesheetsUserId || "",
      timesheetsEmployeeId: row.timesheetsEmployeeId || "",
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      adminRoles: String(row.adminRoleKeys || "")
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean)
    }))
  });
});

router.get("/admin-users/timesheets-sync", requireAdminPermission("user_admin"), async (req, res) => {
  try {
    const includeAll = String(req.query?.includeAll || "").trim() === "1";
    const preview = await previewTimesheetsUserSync({ includeAll });
    res.json(preview);
  } catch (error) {
    console.error("Timesheets user sync preview failed:", error.message);
    res.status(error.status || 500).json({
      error: error.message || "Failed to preview Timesheets user sync."
    });
  }
});

router.post("/admin-users/timesheets-sync", requireAdminPermission("user_admin"), async (req, res) => {
  try {
    const includeAll = Boolean(req.body?.includeAll);
    const userIds = Array.isArray(req.body?.userIds) ? req.body.userIds : [];
    const result = req.body?.dryRun === false
      ? await applyTimesheetsUserSync({ includeAll, userIds })
      : await previewTimesheetsUserSync({ includeAll });
    res.json(result);
  } catch (error) {
    console.error("Timesheets user sync apply failed:", error.message);
    res.status(error.status || 500).json({
      error: error.message || "Failed to apply Timesheets user sync."
    });
  }
});

router.get(
  "/subscription-leads",
  requireAdminPermission(["membership_admin", "member_admin"]),
  async (req, res) => {
    try {
      await ensureSubscriberCaptureSchema();
      const statusFilter = normalizeSubscribeLeadStatusFilter(req.query?.status);
      const includeLost =
        statusFilter !== "all" ||
        isTruthyQueryValue(req.query?.includeLost) ||
        isTruthyQueryValue(req.query?.includeInactive);
      const rows = await getDb()
        .select()
        .from(subscribeLeads)
        .orderBy(subscribeLeads.submittedAt, subscribeLeads.createdAt);
      res.json({
        leads: filterSubscribeLeadRows(sortSubscribeLeadRows(rows), {
          includeLost,
          statusFilter
        }).map(serializeSubscribeLead)
      });
    } catch (error) {
      console.error("Subscription leads fetch failed:", error);
      res.status(500).json({ error: "Failed to load subscription leads." });
    }
  }
);

router.get(
  "/subscription-leads/export",
  requireAdminPermission(["membership_admin", "member_admin"]),
  async (req, res) => {
    try {
      await ensureSubscriberCaptureSchema();
      const statusFilter = normalizeSubscribeLeadStatusFilter(req.query?.status);
      const includeLost =
        statusFilter !== "all" ||
        isTruthyQueryValue(req.query?.includeLost) ||
        isTruthyQueryValue(req.query?.includeInactive);
      const db = getDb();
      const rows = await db
        .select()
        .from(subscribeLeads)
        .orderBy(subscribeLeads.submittedAt, subscribeLeads.createdAt);
      let dropSiteRows = [];
      try {
        dropSiteRows = await db.select().from(dropSites);
      } catch (error) {
        if (!isMissingTableError(error, "drop_sites")) throw error;
      }
      const csv = buildSubscriptionLeadsCsv(
        filterSubscribeLeadRows(sortSubscribeLeadRows(rows), {
          includeLost,
          statusFilter
        }).map(serializeSubscribeLead),
        { dropSiteDayLookup: buildDropSiteDayLookup(dropSiteRows) }
      );
      const today = new Date().toISOString().slice(0, 10);
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="wix-subscription-leads-${today}.csv"`
      );
      res.send(csv);
    } catch (error) {
      console.error("Subscription leads export failed:", error);
      res.status(500).json({ error: "Failed to export subscription leads." });
    }
  }
);

router.get(
  "/liability/templates",
  requireAdminPermission("liability_admin"),
  async (_req, res) => {
    try {
      await ensureDefaultLiabilityReleaseTemplates();
      const templates = await listLiabilityReleaseTemplates({ includeArchived: true });
      res.json({ templates });
    } catch (error) {
      console.error("Liability templates fetch failed:", error);
      res.status(500).json({ error: "Failed to load liability release templates." });
    }
  }
);

router.post(
  "/liability/templates",
  requireAdminPermission("liability_admin"),
  async (req, res) => {
    try {
      const template = await upsertLiabilityReleaseTemplate(req.body || {}, {
        userId: req.admin?.userId || req.admin?.adminId || null
      });
      res.json({ ok: true, template });
    } catch (error) {
      console.error("Liability template save failed:", error);
      res.status(error.status || 500).json({
        error: error?.message || "Failed to save liability release template."
      });
    }
  }
);

router.put(
  "/liability/templates/:id",
  requireAdminPermission("liability_admin"),
  async (req, res) => {
    try {
      const template = await upsertLiabilityReleaseTemplate(
        { ...(req.body || {}), id: Number(req.params.id) },
        { userId: req.admin?.userId || req.admin?.adminId || null }
      );
      res.json({ ok: true, template });
    } catch (error) {
      console.error("Liability template update failed:", error);
      res.status(error.status || 500).json({
        error: error?.message || "Failed to update liability release template."
      });
    }
  }
);

router.post(
  "/liability/templates/:id/publish",
  requireAdminPermission("liability_admin"),
  async (req, res) => {
    try {
      const result = await publishLiabilityReleaseTemplate(Number(req.params.id), {
        userId: req.admin?.userId || req.admin?.adminId || null
      });
      res.json({ ok: true, ...result });
    } catch (error) {
      console.error("Liability template publish failed:", error);
      res.status(error.status || 500).json({
        error: error?.message || "Failed to publish liability release template."
      });
    }
  }
);

router.get(
  "/liability/releases",
  requireAdminPermission("liability_admin"),
  async (req, res) => {
    try {
      const releases = await listSignedLiabilityReleases({
        includeHidden: req.query.includeHidden === "1",
        includeSpam: req.query.includeSpam === "1",
        templateSlug: req.query.templateSlug || ""
      });
      res.json({ releases });
    } catch (error) {
      console.error("Liability releases fetch failed:", error);
      res.status(500).json({ error: "Failed to load signed liability releases." });
    }
  }
);

router.put(
  "/liability/releases/:id/status",
  requireAdminPermission("liability_admin"),
  async (req, res) => {
    try {
      const release = await updateLiabilityReleaseSubmissionStatus(Number(req.params.id), req.body || {});
      res.json({ ok: true, release });
    } catch (error) {
      console.error("Liability release status update failed:", error);
      res.status(error.status || 500).json({
        error: error?.message || "Failed to update signed liability release."
      });
    }
  }
);

router.post(
  "/liability/import/validate",
  requireAdminPermission("liability_admin"),
  upload.any(),
  async (req, res) => {
    try {
      const result = await validateLegacyImport(req.files || []);
      res.json({
        ok: result.ok,
        errors: result.errors || [],
        rowCount: result.rows?.length || 0,
        fileCount: result.fileCount || 0,
        rows: (result.rows || []).map((row) => ({
          rowNumber: row.rowNumber,
          templateSlug: row.templateSlug,
          signerName: row.signerName,
          signedAt: row.signedAt,
          pdfFilename: row.pdfFilename,
          signatureUrl: row.signatureUrl,
          errors: row.rowErrors || []
        }))
      });
    } catch (error) {
      console.error("Liability legacy import validation failed:", error);
      res.status(error.status || 500).json({
        error: error?.message || "Failed to validate legacy import.",
        details: error.details || []
      });
    }
  }
);

router.post(
  "/liability/import",
  requireAdminPermission("liability_admin"),
  upload.any(),
  async (req, res) => {
    try {
      const result = await commitLegacyImport(req.files || [], {
        userId: req.admin?.userId || req.admin?.adminId || null
      });
      res.json(result);
    } catch (error) {
      console.error("Liability legacy import failed:", error);
      res.status(error.status || 500).json({
        error: error?.message || "Failed to import legacy releases.",
        details: error.details || []
      });
    }
  }
);

router.put(
  "/subscription-leads/:id",
  requireAdminPermission(["membership_admin", "member_admin"]),
  async (req, res) => {
    try {
      await ensureSubscriberCaptureSchema();
      const leadId = Number(req.params.id);
      if (!Number.isFinite(leadId) || leadId <= 0) {
        return res.status(400).json({ error: "Invalid subscription lead id." });
      }

      const status = normalizeSubscribeLeadStatus(req.body?.status);
      const adminNotes = toNullableString(req.body?.adminNotes);
      const now = new Date();
      const db = getDb();

      const existing = await db.select().from(subscribeLeads).where(eq(subscribeLeads.id, leadId));
      if (!existing.length) {
        return res.status(404).json({ error: "Subscription lead not found." });
      }

      await db
        .update(subscribeLeads)
        .set({
          status,
          adminNotes,
          updatedAt: now
        })
        .where(eq(subscribeLeads.id, leadId));

      const updatedRows = await db.select().from(subscribeLeads).where(eq(subscribeLeads.id, leadId));
      res.json({
        lead: updatedRows.length
          ? {
              ...updatedRows[0],
              status: normalizeSubscribeLeadStatus(updatedRows[0].status)
            }
          : null
      });
    } catch (error) {
      console.error("Subscription lead update failed:", error);
      res.status(500).json({ error: "Failed to update subscription lead." });
    }
  }
);

router.post('/members/:id/localline-verification', requireAdminPermission('member_admin'), async (req,res) => {
  try {
    if (!String(req.body?.evidence || '').trim()) return res.status(400).json({error:'Record evidence of customer ownership.'});
    res.json(await saveVerifiedLocalLineLink({userId:Number(req.params.id),externalCustomerId:String(req.body.externalCustomerId),
      method:'staff_review',actorUserId:req.admin.userId || req.admin.adminId,evidence:{note:req.body.evidence}}));
  } catch(e) { res.status(e.status || 500).json({error:e.message}); }
});
router.post('/members/:id/localline-credit-starting-point', requireAdminPermission('member_admin'), async (req,res) => {
  try { res.json(await approveLocalLineCreditStartingPoint({userId:Number(req.params.id),actorUserId:req.admin.userId || req.admin.adminId,evidence:req.body?.evidence})); }
  catch(e) { res.status(e.status || 500).json({error:e.message}); }
});

router.post('/members/:id/localline-order-refund',requireAdminPermission('member_admin'),async(req,res)=>{
  try {await ensureSubscriptionPortalSchema();res.json(await reconcileMemberLocalLineOrderRefund({userId:Number(req.params.id),orderId:Number(req.body?.orderId),transactionIds:req.body?.transactionIds,dryRun:req.body?.dryRun!==false}));}
  catch(e){res.status(e.status || 500).json({error:e.message});}
});
router.get('/subscription-ops/financial-review',requireAdminPermission('member_admin'),async(req,res)=>{
  try {
    await ensureSubscriptionPortalSchema();
    const [events]=await getPool().query("SELECT event_id,event_type,status,error_message,updated_at FROM member_stripe_inbox WHERE status<>'completed' ORDER BY created_at LIMIT 200");
    const [operations]=await getPool().query("SELECT id,user_id,kind,status,error_message,updated_at FROM member_financial_operations WHERE provider='stripe' AND status<>'completed' ORDER BY created_at LIMIT 200");
    res.json({events,operations,transfers:await listLocalLineEventTransfers()});
  }catch(e){res.status(e.status || 500).json({error:e.message});}
});
router.post('/subscription-ops/reconcile-finances',requireAdminPermission('member_admin'),async(req,res)=>{
  try {res.json(await runMemberFinancialMaintenance());}catch(e){res.status(e.status || 500).json({error:e.message});}
});
router.post('/members/:id/funding-policy',requireAdminPermission('member_admin'),async(req,res)=>{
  try {
    await ensureSubscriptionPortalSchema();
    const creditCents=cents(req.body?.creditCents),feeCents=cents(req.body?.feeCents),effectiveAt=Number(req.body?.effectiveAt),priceId=String(req.body?.priceId || '');
    if(creditCents<=0 || feeCents<0 || feeCents>creditCents || !Number.isSafeInteger(effectiveAt) || effectiveAt<0 || !priceId.startsWith('price_') || !String(req.body?.evidence || '').trim())return res.status(400).json({error:'Record a reviewed credit amount, fee, effective timestamp, Stripe price ID and supporting evidence.'});
    const [[subscription]]=await getPool().query('SELECT stripe_subscription_id FROM member_subscriptions WHERE user_id=?',[req.params.id]);
    if(!subscription?.stripe_subscription_id)return res.status(404).json({error:'Subscription not found.'});
    const policy={creditCents,feeCents,priceId,reviewedBy:req.admin.userId || req.admin.adminId,evidence:req.body.evidence};
    const [result]=await getPool().query(`INSERT IGNORE INTO member_subscription_policies (stripe_subscription_id,effective_at,user_id,provider_mode,policy_json) VALUES (?,?,?,?,?)`,[subscription.stripe_subscription_id,effectiveAt,Number(req.params.id),stripeMode(),JSON.stringify(policy)]);
    if(!result.affectedRows)return res.status(409).json({error:'A policy already exists at that timestamp. Historical policies cannot be overwritten.'});
    res.json({ok:true});
  }catch(e){res.status(e.status || 500).json({error:e.message});}
});

router.post(
  "/subscription-ops/localline-credits-sync",
  requireAdminPermission(["membership_admin", "member_admin"]),
  async (req, res) => {
    try {
      await ensureSubscriptionPortalSchema();
      const dryRun = req.body?.dryRun !== false;
      const userId = req.body?.userId ? Number(req.body.userId) : null;
      const result = await syncMemberLocalLineCredits({ userId, dryRun });
      res.json(result);
    } catch (error) {
      console.error("Subscription Local Line credit sync failed:", error);
      res.status(500).json({ error: error?.message || "Failed to sync member Local Line credits." });
    }
  }
);

router.get(
  "/subscription-ops/localline-credit-status",
  requireAdminPermission(["membership_admin", "member_admin"]),
  async (req, res) => {
    try {
      await ensureSubscriptionPortalSchema();
      await ensureLocalLineSyncSchema();
      const userId = req.query?.userId ? Number(req.query.userId) : null;
      const includeRemote = String(req.query?.includeRemote || "1").trim() !== "0";
      const result = await listMemberLocalLineCreditStatus({ userId, includeRemote });
      res.json(result);
    } catch (error) {
      console.error("Subscription Local Line credit status failed:", error);
      res.status(500).json({ error: error?.message || "Failed to load Local Line credit status." });
    }
  }
);

router.post(
  "/subscription-ops/localline-purchase-sync",
  requireAdminPermission(["membership_admin", "member_admin"]),
  async (req, res) => {
    try {
      await ensureSubscriptionPortalSchema();
      await ensureLocalLineSyncSchema();
      const dryRun = req.body?.dryRun !== false;
      const userId = req.body?.userId ? Number(req.body.userId) : null;
      const result = await syncMemberLocalLinePurchaseDebits({ userId, dryRun });
      res.json(result);
    } catch (error) {
      console.error("Subscription Local Line purchase sync failed:", error);
      res.status(500).json({ error: error?.message || "Failed to sync member Local Line purchase debits." });
    }
  }
);

router.post(
  "/subscription-ops/process-paused-herdshare",
  requireAdminPermission(["membership_admin", "member_admin"]),
  async (req, res) => {
    try {
      await ensureSubscriptionPortalSchema();
      const dryRun = req.body?.dryRun !== false;
      const userId = req.body?.userId ? Number(req.body.userId) : null;
      const result = await processPausedMemberHerdshareBilling({ userId, dryRun });
      res.json(result);
    } catch (error) {
      console.error("Paused herdshare processing failed:", error);
      res.status(500).json({ error: error?.message || "Failed to process paused herdshare billing." });
    }
  }
);

router.get(
  "/marketing/report.pdf",
  requireAdminPermission(["marketing_admin", "campaign_manager", "analytics_viewer"]),
  async (req, res) => {
    try {
      await ensureMarketingSchema();
      await ensureSubscriberCaptureSchema();
      await ensureLocalLineSyncSchema().catch((error) => {
        console.warn("Local Line schema bootstrap skipped for /marketing/report.pdf:", error.message);
      });

      const db = getDb();
      const dateRange = buildMarketingDateRange(req.query || {});
      const [campaignRows, linkRows, sessionRows, clickRows, subscriberRows, leadRows, localLineRows] =
        await Promise.all([
          db.select().from(marketingCampaigns),
          db.select().from(marketingUtmLinks),
          db.select().from(marketingSessions),
          db.select().from(marketingClickEvents),
          db.select().from(marketingSubscriberEvents),
          db.select().from(subscribeLeads),
          loadLocalLineSubscriptionReportRows()
        ]);

      const generatedAt = new Date();
      const report = buildMarketingReportData({
        campaignRows,
        linkRows,
        sessionRows: filterMarketingRowsByDate(sessionRows, getMarketingSessionDate, dateRange),
        clickRows: filterMarketingRowsByDate(clickRows, getMarketingClickDate, dateRange),
        subscriberRows: filterMarketingRowsByDate(subscriberRows, getMarketingSubscriberDate, dateRange),
        leadRows: filterMarketingRowsByDate(leadRows, getSubscribeLeadDate, dateRange),
        localLineRows,
        generatedAt
      });
      const pdfBuffer = await generateMarketingReportPdf(report);
      const filename = `marketing-link-analytics-${formatReportDate(generatedAt)}.pdf`;

      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Length", String(pdfBuffer.length));
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.send(pdfBuffer);
    } catch (error) {
      console.error("Marketing PDF report failed:", error);
      res.status(500).json({ error: "Failed to generate marketing PDF report." });
    }
  }
);

router.get(
  "/marketing/overview",
  requireAdminPermission(["marketing_admin", "campaign_manager", "analytics_viewer"]),
  async (req, res) => {
    try {
      await ensureMarketingSchema();
      await ensureSubscriberCaptureSchema();
      const db = getDb();
      const dateRange = buildMarketingDateRange(req.query || {});
      const [campaignRows, linkRows, sessionRows, clickRows, subscriberRows, leadRows] =
        await Promise.all([
          db.select().from(marketingCampaigns),
          db.select().from(marketingUtmLinks),
          db.select().from(marketingSessions),
          db.select().from(marketingClickEvents),
          db.select().from(marketingSubscriberEvents),
          db.select().from(subscribeLeads)
        ]);

      const campaignById = new Map(campaignRows.map((row) => [Number(row.id), row]));
      const campaignBySlug = new Map(campaignRows.map((row) => [String(row.slug || ""), row]));
      const linkById = new Map(linkRows.map((row) => [Number(row.id), row]));
      const linkBySlug = new Map(linkRows.map((row) => [String(row.slug || ""), row]));
      const sessionById = new Map(sessionRows.map((row) => [Number(row.id), row]));
      const sessionByToken = new Map(sessionRows.map((row) => [String(row.sessionToken || ""), row]));
      const leadById = new Map(leadRows.map((row) => [Number(row.id), row]));
      const filteredSessionRows = filterMarketingRowsByDate(sessionRows, getMarketingSessionDate, dateRange);
      const filteredClickRows = filterMarketingRowsByDate(clickRows, getMarketingClickDate, dateRange);
      const filteredLeadRows = filterMarketingRowsByDate(leadRows, getSubscribeLeadDate, dateRange);
      const filteredSubscriberRows = filterMarketingRowsByDate(
        subscriberRows,
        getMarketingSubscriberDate,
        dateRange
      );
      const reportableLeadRows = filteredLeadRows.filter(isReportableSubscribeLead);
      const reportableSubscriberRows = filteredSubscriberRows.filter((row) => {
        const linkedLead = leadById.get(Number(row.subscribeLeadId)) || null;
        if (linkedLead) return isReportableSubscribeLead(linkedLead);
        return !isTestSubscribeSignup(row);
      });
      const conversionRecords = buildMarketingConversionRecords({
        leadRows,
        subscriberRows,
        campaignById,
        campaignBySlug,
        linkById,
        linkBySlug,
        sessionById,
        sessionByToken
      }).filter((row) => isWithinMarketingDateRange(getMarketingConversionDate(row), dateRange));

      const recentSubscriberEvents = conversionRecords.slice(0, 25);
      const clickEventRows = filteredClickRows.filter(
        (row) => String(row.eventType || "click").toLowerCase() === "click"
      );
      const pageViewRows = filteredClickRows.filter(
        (row) => String(row.eventType || "").toLowerCase() === "page_view"
      );
      const attributedLeadCount = conversionRecords.filter(
        (row) =>
          row.linkId ||
          row.campaignId ||
          row.utmSource ||
          row.utmMedium ||
          row.utmCampaign ||
          row.referrerHost ||
          row.sourceLabel !== "Direct / Unknown"
      ).length;

      const clickCountsByLinkId = new Map();
      const arrivalCountsByLinkId = new Map();
      const signupCountsByLinkId = new Map();
      const sourcesByLinkId = new Map();
      const sourceStatsByLabel = new Map();
      const ensureSourceStat = (label) => {
        const key = label || "Direct / Unknown";
        if (!sourceStatsByLabel.has(key)) {
          sourceStatsByLabel.set(key, {
            sourceLabel: key,
            signups: 0,
            visits: 0,
            pageViews: 0,
            clicks: 0,
            arrivals: 0
          });
        }
        return sourceStatsByLabel.get(key);
      };
      const addLinkArrival = (linkId) => {
        if (!Number.isFinite(linkId) || linkId <= 0) return;
        arrivalCountsByLinkId.set(linkId, (arrivalCountsByLinkId.get(linkId) || 0) + 1);
      };
      const addLinkSource = (linkId, label) => {
        if (!Number.isFinite(linkId) || linkId <= 0) return;
        const sourceLabel = label || "Direct / Unknown";
        const sourceMap = sourcesByLinkId.get(linkId) || new Map();
        sourceMap.set(sourceLabel, (sourceMap.get(sourceLabel) || 0) + 1);
        sourcesByLinkId.set(linkId, sourceMap);
      };

      for (const click of clickEventRows) {
        if (String(click.eventType || "click").toLowerCase() !== "click") continue;
        const linkId = Number(click.utmLinkId);
        if (Number.isFinite(linkId) && linkId > 0) {
          clickCountsByLinkId.set(linkId, (clickCountsByLinkId.get(linkId) || 0) + 1);
          if (!click.sessionId) addLinkArrival(linkId);
        }
        const attribution = resolveMarketingRecordAttribution(click, {
          campaignById,
          campaignBySlug,
          linkById,
          linkBySlug,
          sessionById,
          sessionByToken
        });
        ensureSourceStat(attribution.source.label).clicks += 1;
        addLinkSource(linkId, attribution.source.label);
      }

      for (const session of filteredSessionRows) {
        const attribution = resolveMarketingRecordAttribution(session, {
          campaignById,
          campaignBySlug,
          linkById,
          linkBySlug,
          sessionById,
          sessionByToken
        });
        const stat = ensureSourceStat(attribution.source.label);
        stat.visits += 1;
        stat.arrivals += 1;
        const linkId = Number(attribution.link?.id);
        if (Number.isFinite(linkId) && linkId > 0) addLinkArrival(linkId);
      }

      for (const pageView of pageViewRows) {
        const attribution = resolveMarketingRecordAttribution(pageView, {
          campaignById,
          campaignBySlug,
          linkById,
          linkBySlug,
          sessionById,
          sessionByToken
        });
        ensureSourceStat(attribution.source.label).pageViews += 1;
        if (!pageView.sessionId) {
          ensureSourceStat(attribution.source.label).arrivals += 1;
          const linkId = Number(attribution.link?.id);
          if (Number.isFinite(linkId) && linkId > 0) addLinkArrival(linkId);
        }
      }

      for (const conversion of conversionRecords) {
        ensureSourceStat(conversion.sourceLabel).signups += 1;
        const linkId = Number(conversion.linkId);
        if (!Number.isFinite(linkId) || linkId <= 0) continue;
        signupCountsByLinkId.set(linkId, (signupCountsByLinkId.get(linkId) || 0) + 1);
        addLinkSource(linkId, conversion.sourceLabel);
      }

      const sourceStats = [...sourceStatsByLabel.values()]
        .map((row) => ({
          ...row,
          conversionRate: formatMarketingRate(row.signups, row.arrivals)
        }))
        .sort((left, right) => right.signups - left.signups || right.arrivals - left.arrivals || left.sourceLabel.localeCompare(right.sourceLabel));
      const linkStats = buildMarketingArrivalStats({
        linkRows,
        conversionRecords,
        sessionRows: filteredSessionRows,
        clickRows: filteredClickRows,
        context: {
          campaignById,
          campaignBySlug,
          linkById,
          linkBySlug,
          sessionById,
          sessionByToken
        },
        includeDirectUnknown: true
      }).map((row) => ({
        linkId: row.key || row.linkId,
        slug: row.slug,
        label: row.label,
        campaignId: null,
        utmContent: row.utmContent,
        messageFocus: row.messageFocus,
        visits: row.visits,
        arrivals: row.arrivals,
        clicks: row.clicks,
        pageViews: row.pageViews,
        subscribers: row.signups,
        signups: row.signups,
        conversionRate: row.conversionRate,
        topSources: row.topSources
      }));
      const trackedArrivalTotal = linkStats.reduce(
        (sum, row) => sum + Number(row.arrivals || 0),
        0
      );
      const trackedVisitTotal = linkStats.reduce(
        (sum, row) => sum + Number(row.visits || 0),
        0
      );

      res.json({
        dateRange: serializeMarketingDateRange(dateRange),
        summary: {
          campaigns: campaignRows.length,
          trackedLinks: linkRows.length,
          sessions: filteredSessionRows.length,
          visits: trackedVisitTotal || filteredSessionRows.length,
          trackedVisits: trackedVisitTotal || filteredSessionRows.length,
          arrivals: trackedArrivalTotal || filteredSessionRows.length,
          pageViews: pageViewRows.length,
          clickEvents: clickEventRows.length,
          subscriberEvents: reportableSubscriberRows.length,
          signups: conversionRecords.length,
          subscriptionLeads: reportableLeadRows.length,
          attributedSubscriptionLeads: attributedLeadCount
        },
        recentSubscriberEvents,
        linkStats,
        sourceStats
      });
    } catch (error) {
      console.error("Marketing overview fetch failed:", error);
      res.status(500).json({ error: "Failed to load marketing overview." });
    }
  }
);

router.get(
  "/marketing/activity",
  requireAdminPermission(["marketing_admin", "campaign_manager", "analytics_viewer"]),
  async (req, res) => {
    try {
      await ensureMarketingSchema();
      await ensureSubscriberCaptureSchema();
      const db = getDb();
      const dateRange = buildMarketingDateRange(req.query || {});
      const [campaignRows, linkRows, sessionRows, clickRows, subscriberRows, leadRows] = await Promise.all([
        db.select().from(marketingCampaigns),
        db.select().from(marketingUtmLinks),
        db.select().from(marketingSessions),
        db.select().from(marketingClickEvents),
        db.select().from(marketingSubscriberEvents),
        db.select().from(subscribeLeads)
      ]);

      const campaignById = new Map(campaignRows.map((row) => [Number(row.id), row]));
      const campaignBySlug = new Map(campaignRows.map((row) => [String(row.slug || ""), row]));
      const linkById = new Map(linkRows.map((row) => [Number(row.id), row]));
      const linkBySlug = new Map(linkRows.map((row) => [String(row.slug || ""), row]));
      const sessionById = new Map(sessionRows.map((row) => [Number(row.id), row]));
      const sessionByToken = new Map(sessionRows.map((row) => [String(row.sessionToken || ""), row]));

      const recentClicks = clickRows
        .filter((row) => isWithinMarketingDateRange(getMarketingClickDate(row), dateRange))
        .slice()
        .sort((left, right) => {
          const leftTime = toTimestamp(left.occurredAt || left.createdAt);
          const rightTime = toTimestamp(right.occurredAt || right.createdAt);
          return rightTime - leftTime || Number(right.id || 0) - Number(left.id || 0);
        })
        .slice(0, 100)
        .map((click) => {
          const attribution = resolveMarketingRecordAttribution(click, {
            campaignById,
            campaignBySlug,
            linkById,
            linkBySlug,
            sessionById,
            sessionByToken
          });
          return {
            id: click.id,
            occurredAt: click.occurredAt || click.createdAt,
            eventType: click.eventType,
            campaignSlug: attribution.campaign?.slug || null,
            campaignName: attribution.campaign?.name || null,
            linkSlug: attribution.link?.slug || null,
            linkLabel: attribution.link?.label || null,
            sourceHost:
              attribution.source.label || deriveHostFromUrl(click.referrerUrl) || click.sourceHost || null,
            sourceDetail: attribution.source.detail || null,
            referrerUrl: click.referrerUrl || null,
            pageUrl: click.pageUrl || null,
            destinationUrl: click.destinationUrl || null,
            utmSource: click.utmSource || null,
            utmMedium: click.utmMedium || null,
            utmCampaign: click.utmCampaign || null,
            utmContent: click.utmContent || null,
            messageFocus: click.messageFocus || null
          };
        });

      const recentConversions = buildMarketingConversionRecords({
        leadRows,
        subscriberRows,
        campaignById,
        campaignBySlug,
        linkById,
        linkBySlug,
        sessionById,
        sessionByToken
      })
        .filter((record) => isWithinMarketingDateRange(getMarketingConversionDate(record), dateRange))
        .slice(0, 100)
        .map((record) => {
          return {
            id: record.id,
            subscribedAt: record.subscribedAt,
            campaignSlug: record.campaignSlug,
            campaignName: record.campaignName,
            linkSlug: record.linkSlug,
            linkLabel: record.linkLabel,
            email: record.email,
            firstName: record.firstName,
            lastName: record.lastName,
            city: record.city,
            postalCode: record.postalCode,
            selectedDropSite: record.selectedDropSite,
            sourceHost: record.sourceLabel,
            sourceDetail: record.sourceDetail || record.referrerHost || null,
            referrerUrl: record.referrerUrl || null,
            utmSource: record.utmSource,
            utmMedium: record.utmMedium,
            utmCampaign: record.utmCampaign,
            utmContent: record.utmContent,
            messageFocus: record.messageFocus,
            matchMethod: record.matchMethod,
            subscribeLeadId: record.subscribeLeadId,
            leadStatus: record.leadStatus,
            sourceRecordType: record.sourceRecordType
          };
        });

      res.json({
        dateRange: serializeMarketingDateRange(dateRange),
        clicks: recentClicks,
        conversions: recentConversions
      });
    } catch (error) {
      console.error("Marketing activity fetch failed:", error);
      res.status(500).json({ error: "Failed to load marketing activity." });
    }
  }
);

router.get(
  "/marketing/campaigns",
  requireAdminPermission(["marketing_admin", "campaign_manager", "analytics_viewer"]),
  async (_req, res) => {
    try {
      await ensureMarketingSchema();
      const rows = await getDb().select().from(marketingCampaigns);
      res.json({
        campaigns: rows
          .slice()
          .sort((left, right) => {
            const leftTime = toTimestamp(left.updatedAt || left.createdAt);
            const rightTime = toTimestamp(right.updatedAt || right.createdAt);
            return rightTime - leftTime || Number(right.id || 0) - Number(left.id || 0);
          })
      });
    } catch (error) {
      console.error("Marketing campaigns fetch failed:", error);
      res.status(500).json({ error: "Failed to load marketing campaigns." });
    }
  }
);

router.post(
  "/marketing/campaigns",
  requireAdminPermission(["marketing_admin", "campaign_manager"]),
  async (req, res) => {
    try {
      await ensureMarketingSchema();
      const payload = req.body || {};
      const name = toNullableString(payload.name);
      if (!name) {
        return res.status(400).json({ error: "Campaign name is required." });
      }

      const now = new Date();
      const slug = slugifyMarketingValue(payload.slug || name, "campaign");
      const result = await getDb().insert(marketingCampaigns).values({
        slug,
        name,
        status: normalizeMarketingStatus(payload.status, "active"),
        platform: toNullableString(payload.platform),
        channel: toNullableString(payload.channel),
        messageFocus: normalizeMarketingMessageFocus(payload.messageFocus),
        targetCity: toNullableString(payload.targetCity),
        targetZip: toNullableString(payload.targetZip),
        targetLocationLabel: toNullableString(payload.targetLocationLabel),
        targetDropSiteId: toOptionalInteger(payload.targetDropSiteId),
        destinationType: toNullableString(payload.destinationType),
        destinationUrl: toNullableString(payload.destinationUrl),
        budgetAmount: toNumber(payload.budgetAmount),
        notes: toNullableString(payload.notes),
        createdAt: now,
        updatedAt: now
      });
      const campaignId = Number(result[0]?.insertId);
      const rows = await getDb()
        .select()
        .from(marketingCampaigns)
        .where(eq(marketingCampaigns.id, campaignId));
      res.json({ campaign: rows[0] || null });
    } catch (error) {
      console.error("Marketing campaign create failed:", error);
      res.status(500).json({ error: "Failed to create marketing campaign." });
    }
  }
);

router.put(
  "/marketing/campaigns/:id",
  requireAdminPermission(["marketing_admin", "campaign_manager"]),
  async (req, res) => {
    try {
      await ensureMarketingSchema();
      const campaignId = Number(req.params.id);
      if (!Number.isFinite(campaignId) || campaignId <= 0) {
        return res.status(400).json({ error: "Invalid campaign id." });
      }

      const payload = req.body || {};
      const existingRows = await getDb()
        .select()
        .from(marketingCampaigns)
        .where(eq(marketingCampaigns.id, campaignId));
      if (!existingRows.length) {
        return res.status(404).json({ error: "Campaign not found." });
      }

      const existing = existingRows[0];
      const name = toNullableString(payload.name) || existing.name;
      await getDb()
        .update(marketingCampaigns)
        .set({
          slug: slugifyMarketingValue(payload.slug || name, "campaign"),
          name,
          status: normalizeMarketingStatus(payload.status, existing.status || "active"),
          platform: payload.platform !== undefined ? toNullableString(payload.platform) : existing.platform,
          channel: payload.channel !== undefined ? toNullableString(payload.channel) : existing.channel,
          messageFocus:
            payload.messageFocus !== undefined
              ? normalizeMarketingMessageFocus(payload.messageFocus)
              : existing.messageFocus,
          targetCity:
            payload.targetCity !== undefined ? toNullableString(payload.targetCity) : existing.targetCity,
          targetZip:
            payload.targetZip !== undefined ? toNullableString(payload.targetZip) : existing.targetZip,
          targetLocationLabel:
            payload.targetLocationLabel !== undefined
              ? toNullableString(payload.targetLocationLabel)
              : existing.targetLocationLabel,
          targetDropSiteId:
            payload.targetDropSiteId !== undefined
              ? toOptionalInteger(payload.targetDropSiteId)
              : existing.targetDropSiteId,
          destinationType:
            payload.destinationType !== undefined
              ? toNullableString(payload.destinationType)
              : existing.destinationType,
          destinationUrl:
            payload.destinationUrl !== undefined
              ? toNullableString(payload.destinationUrl)
              : existing.destinationUrl,
          budgetAmount:
            payload.budgetAmount !== undefined ? toNumber(payload.budgetAmount) : existing.budgetAmount,
          notes: payload.notes !== undefined ? toNullableString(payload.notes) : existing.notes,
          updatedAt: new Date()
        })
        .where(eq(marketingCampaigns.id, campaignId));

      const updatedRows = await getDb()
        .select()
        .from(marketingCampaigns)
        .where(eq(marketingCampaigns.id, campaignId));
      res.json({ campaign: updatedRows[0] || null });
    } catch (error) {
      console.error("Marketing campaign update failed:", error);
      res.status(500).json({ error: "Failed to update marketing campaign." });
    }
  }
);

router.get(
  "/marketing/utm-links",
  requireAdminPermission(["marketing_admin", "campaign_manager", "analytics_viewer"]),
  async (req, res) => {
    try {
      await ensureMarketingSchema();
      const baseUrl = getPublicSubscribeBaseUrl(req);
      const rows = await getDb().select().from(marketingUtmLinks);
      res.json({
        links: rows
          .slice()
          .sort((left, right) => {
            const leftTime = toTimestamp(left.updatedAt || left.createdAt);
            const rightTime = toTimestamp(right.updatedAt || right.createdAt);
            return rightTime - leftTime || Number(right.id || 0) - Number(left.id || 0);
          })
          .map((row) => ({
            ...row,
            trackedUrl: `${baseUrl}/api/marketing/go/${row.slug}`
          }))
      });
    } catch (error) {
      console.error("Marketing UTM links fetch failed:", error);
      res.status(500).json({ error: "Failed to load marketing tracked links." });
    }
  }
);

router.post(
  "/marketing/utm-links",
  requireAdminPermission(["marketing_admin", "campaign_manager"]),
  async (req, res) => {
    try {
      await ensureMarketingSchema();
      const payload = req.body || {};
      const label = toNullableString(payload.label);
      if (!label) {
        return res.status(400).json({ error: "Tracked link label is required." });
      }

      const campaignId = toOptionalInteger(payload.campaignId);
      const campaignRows = campaignId
        ? await getDb().select().from(marketingCampaigns).where(eq(marketingCampaigns.id, campaignId))
        : [];
      const campaign = campaignRows[0] || null;
      const now = new Date();
      const slug = slugifyMarketingValue(payload.slug || label, "tracked-link");
      const destinationType = toNullableString(payload.destinationType) || "subscribe";
      const destinationUrl =
        toNullableString(payload.destinationUrl) ||
        campaign?.destinationUrl ||
        process.env.PUBLIC_SUBSCRIBE_URL ||
        "https://subscribe.deckfamilyfarm.com/";
      const channel = toNullableString(payload.channel);
      const usageInstructions =
        toNullableString(payload.usageInstructions) ||
        buildChannelUsageInstructions(channel, destinationType);
      const result = await getDb().insert(marketingUtmLinks).values({
        campaignId,
        contentPostId: toOptionalInteger(payload.contentPostId),
        slug,
        label,
        isActive: payload.isActive === false || payload.isActive === 0 || payload.isActive === "0" ? 0 : 1,
        destinationType,
        destinationUrl,
        channel,
        usageInstructions,
        utmSource: toNullableString(payload.utmSource),
        utmMedium: toNullableString(payload.utmMedium),
        utmCampaign: toNullableString(payload.utmCampaign) || campaign?.slug || null,
        utmContent: toNullableString(payload.utmContent),
        utmTerm: toNullableString(payload.utmTerm),
        trackToken: crypto.randomBytes(12).toString("hex"),
        messageFocus:
          normalizeMarketingMessageFocus(payload.messageFocus) || campaign?.messageFocus || null,
        targetCity: toNullableString(payload.targetCity) || campaign?.targetCity || null,
        targetZip: toNullableString(payload.targetZip) || campaign?.targetZip || null,
        targetLocationLabel:
          toNullableString(payload.targetLocationLabel) || campaign?.targetLocationLabel || null,
        targetDropSiteId: toOptionalInteger(payload.targetDropSiteId) || campaign?.targetDropSiteId || null,
        createdAt: now,
        updatedAt: now
      });
      const linkId = Number(result[0]?.insertId);
      const rows = await getDb().select().from(marketingUtmLinks).where(eq(marketingUtmLinks.id, linkId));
      const baseUrl = getPublicSubscribeBaseUrl(req);
      res.json({
        link: rows[0]
          ? {
              ...rows[0],
              trackedUrl: `${baseUrl}/api/marketing/go/${rows[0].slug}`
            }
          : null
      });
    } catch (error) {
      console.error("Marketing UTM link create failed:", error);
      res.status(500).json({ error: "Failed to create marketing tracked link." });
    }
  }
);

router.put(
  "/marketing/utm-links/:id",
  requireAdminPermission(["marketing_admin", "campaign_manager"]),
  async (req, res) => {
    try {
      await ensureMarketingSchema();
      const linkId = Number(req.params.id);
      if (!Number.isFinite(linkId) || linkId <= 0) {
        return res.status(400).json({ error: "Invalid tracked link id." });
      }

      const existingRows = await getDb().select().from(marketingUtmLinks).where(eq(marketingUtmLinks.id, linkId));
      if (!existingRows.length) {
        return res.status(404).json({ error: "Tracked link not found." });
      }

      const existing = existingRows[0];
      const payload = req.body || {};
      const nextChannel =
        payload.channel !== undefined ? toNullableString(payload.channel) : existing.channel;
      const nextDestinationType =
        payload.destinationType !== undefined
          ? toNullableString(payload.destinationType)
          : existing.destinationType;

      await getDb()
        .update(marketingUtmLinks)
        .set({
          campaignId:
            payload.campaignId !== undefined ? toOptionalInteger(payload.campaignId) : existing.campaignId,
          contentPostId:
            payload.contentPostId !== undefined
              ? toOptionalInteger(payload.contentPostId)
              : existing.contentPostId,
          slug: slugifyMarketingValue(payload.slug || existing.slug, "tracked-link"),
          label: toNullableString(payload.label) || existing.label,
          isActive:
            payload.isActive !== undefined
              ? (payload.isActive === false || payload.isActive === 0 || payload.isActive === "0" ? 0 : 1)
              : existing.isActive,
          destinationType: nextDestinationType,
          destinationUrl:
            payload.destinationUrl !== undefined
              ? toNullableString(payload.destinationUrl)
              : existing.destinationUrl,
          channel: nextChannel,
          usageInstructions:
            payload.usageInstructions !== undefined
              ? toNullableString(payload.usageInstructions)
              : (existing.usageInstructions || buildChannelUsageInstructions(nextChannel, nextDestinationType)),
          utmSource:
            payload.utmSource !== undefined ? toNullableString(payload.utmSource) : existing.utmSource,
          utmMedium:
            payload.utmMedium !== undefined ? toNullableString(payload.utmMedium) : existing.utmMedium,
          utmCampaign:
            payload.utmCampaign !== undefined ? toNullableString(payload.utmCampaign) : existing.utmCampaign,
          utmContent:
            payload.utmContent !== undefined ? toNullableString(payload.utmContent) : existing.utmContent,
          utmTerm: payload.utmTerm !== undefined ? toNullableString(payload.utmTerm) : existing.utmTerm,
          messageFocus:
            payload.messageFocus !== undefined
              ? normalizeMarketingMessageFocus(payload.messageFocus)
              : existing.messageFocus,
          targetCity:
            payload.targetCity !== undefined ? toNullableString(payload.targetCity) : existing.targetCity,
          targetZip:
            payload.targetZip !== undefined ? toNullableString(payload.targetZip) : existing.targetZip,
          targetLocationLabel:
            payload.targetLocationLabel !== undefined
              ? toNullableString(payload.targetLocationLabel)
              : existing.targetLocationLabel,
          targetDropSiteId:
            payload.targetDropSiteId !== undefined
              ? toOptionalInteger(payload.targetDropSiteId)
              : existing.targetDropSiteId,
          updatedAt: new Date()
        })
        .where(eq(marketingUtmLinks.id, linkId));

      const updatedRows = await getDb().select().from(marketingUtmLinks).where(eq(marketingUtmLinks.id, linkId));
      const baseUrl = getPublicSubscribeBaseUrl(req);
      res.json({
        link: updatedRows[0]
          ? {
              ...updatedRows[0],
              trackedUrl: `${baseUrl}/api/marketing/go/${updatedRows[0].slug}`
            }
          : null
      });
    } catch (error) {
      console.error("Marketing UTM link update failed:", error);
      res.status(500).json({ error: "Failed to update marketing tracked link." });
    }
  }
);

router.get(
  "/site-content",
  requireAdminPermission(CONTENT_EDITOR_ROLES),
  async (_req, res) => {
    try {
      await ensureSiteContentSchema();
      const rows = await getDb().select().from(siteContentBlocks);
      const content = rows
        .map(serializeSiteContentBlock)
        .sort((left, right) => {
          if (left.page !== right.page) return left.page.localeCompare(right.page);
          if (left.sortOrder !== right.sortOrder) return left.sortOrder - right.sortOrder;
          if (left.section !== right.section) return left.section.localeCompare(right.section);
          return left.field.localeCompare(right.field);
        });
      res.json({ content });
    } catch (error) {
      console.error("Failed to load site content:", error);
      res.status(500).json({ error: "Failed to load site content." });
    }
  }
);

router.put(
  "/site-content/:id",
  requireAdminPermission(CONTENT_EDITOR_ROLES),
  async (req, res) => {
    try {
      await ensureSiteContentSchema();
      const blockId = Number(req.params.id);
      if (!Number.isFinite(blockId)) {
        return res.status(400).json({ error: "Invalid content block id." });
      }

      const payload = req.body || {};
      if (!Object.prototype.hasOwnProperty.call(payload, "value")) {
        return res.status(400).json({ error: "Content value is required." });
      }

      const value = String(payload.value ?? "");
      if (value.length > 20000) {
        return res.status(400).json({ error: "Content value is too long." });
      }

      const db = getDb();
      const existingRows = await db
        .select()
        .from(siteContentBlocks)
        .where(eq(siteContentBlocks.id, blockId));
      if (!existingRows.length) {
        return res.status(404).json({ error: "Content block not found." });
      }

      const now = new Date();
      await db
        .update(siteContentBlocks)
        .set({
          value,
          updatedByUserId: Number(req.admin?.userId || req.admin?.adminId) || null,
          updatedAt: now
        })
        .where(eq(siteContentBlocks.id, blockId));

      const updatedRows = await db
        .select()
        .from(siteContentBlocks)
        .where(eq(siteContentBlocks.id, blockId));
      res.json({ contentBlock: serializeSiteContentBlock(updatedRows[0]) });
    } catch (error) {
      console.error("Failed to update site content:", error);
      res.status(500).json({ error: "Failed to update site content." });
    }
  }
);

router.post("/admin-users", requireAdminPermission("user_admin"), async (req, res) => {
  const db = getDb();
  await ensureAdminAccessSchema();
  const payload = req.body || {};
  const username = String(payload.username || "").trim();
  const email = String(payload.email || "").trim().toLowerCase() || null;
  const adminRoles = normalizeAdminRoleKeys(payload.adminRoles);

  if (!username || !adminRoles.length) {
    return res.status(400).json({ error: "Username and at least one role are required." });
  }
  if (email && !isEmailAddress(email)) {
    return res.status(400).json({ error: "Password reset email must be a valid email address." });
  }

  const existing = await db.select().from(users).where(eq(users.username, username));
  if (existing.length) {
    return res.status(409).json({ error: "A user with this username already exists." });
  }

  const now = new Date();
  const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 10);
  const active = toActiveFlag(payload.active);
  const name = String(payload.name || "").trim() || null;
  const result = await db.insert(users).values({
    username,
    email,
    passwordHash,
    name,
    role: adminRoles.includes("admin") ? "admin" : "member",
    active,
    timesheetsUserId: payload.timesheetsUserId || null,
    timesheetsEmployeeId: payload.timesheetsEmployeeId || null,
    createdAt: now,
    updatedAt: now
  });

  const userId = Number(result[0]?.insertId);
  await replaceAdminRolesForUser(userId, adminRoles);

  let resetResult = { emailSent: false, emailReason: "User is inactive." };
  if (shouldUseTimesheetsAdminAuth()) {
    resetResult = {
      emailSent: false,
      emailReason: "Link this CSA user to a Timesheets login before they can sign in."
    };
  } else if (active && !isEmailAddress(email)) {
    resetResult = { emailSent: false, emailReason: "Password reset email is not set." };
  } else if (active) {
    resetResult = await sendPasswordResetForUser(
      { id: userId, username, email, name },
      {
        req,
        requestedByUserId: Number(req.admin?.userId || req.admin?.adminId) || null,
        requestedByAdmin: true
      }
    );
  }

  res.json({ ok: true, userId, ...resetResult });
});

router.post(
  "/admin-users/:id/reset-password",
  requireAdminPermission("user_admin"),
  async (req, res) => {
    await ensureAdminAccessSchema();
    const userId = Number(req.params.id);
    if (!Number.isFinite(userId)) {
      return res.status(400).json({ error: "Invalid user id." });
    }
    if (shouldUseTimesheetsAdminAuth()) {
      return res.status(400).json({
        error: "CSA admin passwords are managed by Timesheets. Send resets from Timesheets."
      });
    }

    const [rows] = await getPool().query(
      `
        SELECT id, username, email, name, COALESCE(active, 1) AS active
        FROM users
        WHERE id = ?
        LIMIT 1
      `,
      [userId]
    );
    const user = rows[0];
    if (!user) {
      return res.status(404).json({ error: "User not found." });
    }
    if (!isEmailAddress(user.email)) {
      return res.status(400).json({
        error: "This user does not have a deliverable password reset email. Save a real reset email first."
      });
    }
    if (Number(user.active) === 0) {
      return res.status(400).json({ error: "Inactive users cannot receive password reset email." });
    }

    const resetResult = await sendPasswordResetForUser(user, {
      req,
      requestedByUserId: Number(req.admin?.userId || req.admin?.adminId) || null,
      requestedByAdmin: true
    });

    res.json({ ok: true, ...resetResult });
  }
);

router.put("/admin-users/:id", requireAdminPermission("user_admin"), async (req, res) => {
  const db = getDb();
  await ensureAdminAccessSchema();
  const userId = Number(req.params.id);
  if (!Number.isFinite(userId)) {
    return res.status(400).json({ error: "Invalid user id." });
  }

  const payload = req.body || {};
  const active = toActiveFlag(payload.active);
  const adminRoles = normalizeAdminRoleKeys(payload.adminRoles);
  if (!adminRoles.length) {
    return res.status(400).json({ error: "At least one role is required." });
  }

  try {
    await assertAdminRoleChangeSafe(userId, Boolean(active), adminRoles);
  } catch (error) {
    return res.status(error.status || 500).json({ error: error.message });
  }

  const updatePayload = {
    username: payload.username ? String(payload.username).trim() : undefined,
    email:
      payload.email === undefined
        ? undefined
        : String(payload.email || "").trim().toLowerCase() || null,
    name: payload.name === undefined ? undefined : String(payload.name || "").trim() || null,
    role: adminRoles.includes("admin") ? "admin" : "member",
    active,
    timesheetsUserId:
      payload.timesheetsUserId === undefined ? undefined : payload.timesheetsUserId || null,
    timesheetsEmployeeId:
      payload.timesheetsEmployeeId === undefined ? undefined : payload.timesheetsEmployeeId || null,
    updatedAt: new Date()
  };

  if (!updatePayload.username) {
    return res.status(400).json({ error: "Username is required." });
  }
  if (updatePayload.email && !isEmailAddress(updatePayload.email)) {
    return res.status(400).json({ error: "Password reset email must be a valid email address." });
  }

  const duplicateUsername = await db
    .select()
    .from(users)
    .where(eq(users.username, updatePayload.username));
  if (duplicateUsername.some((row) => Number(row.id) !== userId)) {
    return res.status(409).json({ error: "A user with this username already exists." });
  }

  if (payload.password) {
    updatePayload.passwordHash = await bcrypt.hash(String(payload.password), 10);
  }

  await db.update(users).set(updatePayload).where(eq(users.id, userId));
  await replaceAdminRolesForUser(userId, adminRoles);
  res.json({ ok: true });
});

router.get("/products", requireAdmin, async (_req, res) => {
  const db = getDb();
  const productRows = await db.select().from(products);
  const productIds = productRows.map((row) => row.id);
  const vendorIds = [...new Set(
    productRows
      .map((row) => Number(row.vendorId))
      .filter((value) => Number.isFinite(value))
  )];

  await ensureLocalLineSyncSchema().catch((error) => {
    console.warn("Local Line schema bootstrap skipped for /admin/products:", error.message);
  });

  const imageRows = productIds.length
    ? await db.select().from(productImages).where(inArray(productImages.productId, productIds))
    : [];
  let mediaRows = [];
  let productMetaRows = [];
  let syncIssueRows = [];
  let packageMetaRows = [];
  if (productIds.length) {
    try {
      mediaRows = await db.select().from(productMedia).where(inArray(productMedia.productId, productIds));
    } catch (error) {
      if (!isMissingTableError(error, "product_media")) throw error;
    }
    try {
      productMetaRows = await db
        .select()
        .from(localLineProductMeta)
        .where(inArray(localLineProductMeta.productId, productIds));
    } catch (error) {
      if (!isMissingTableError(error, "local_line_product_meta")) throw error;
    }
    try {
      syncIssueRows = await db
        .select()
        .from(localLineSyncIssues)
        .where(inArray(localLineSyncIssues.productId, productIds));
    } catch (error) {
      if (!isMissingTableError(error, "local_line_sync_issues")) throw error;
    }
    try {
      packageMetaRows = await db
        .select()
        .from(localLinePackageMeta)
        .where(inArray(localLinePackageMeta.productId, productIds));
    } catch (error) {
      if (!isMissingTableError(error, "local_line_package_meta")) throw error;
    }
  }

  const packageRows = productIds.length
    ? await db.select().from(packages).where(inArray(packages.productId, productIds))
    : [];
  const pricingProfileRows = productIds.length
    ? await db
        .select()
        .from(productPricingProfiles)
        .where(inArray(productPricingProfiles.productId, productIds))
    : [];

  const saleRows = productIds.length
    ? await db.select().from(productSales).where(inArray(productSales.productId, productIds))
    : [];
  const vendorRows = vendorIds.length
    ? await db.select().from(vendors).where(inArray(vendors.id, vendorIds))
    : [];

  const imagesByProduct = imageRows.reduce((acc, row) => {
    if (!acc[row.productId]) acc[row.productId] = [];
    acc[row.productId].push(row.url);
    return acc;
  }, {});

  const normalizeUrl = (url) => (url ? url.split("?")[0] : url);
  const isThumbnailUrl = (url) => /(?:^|\/)[^/]+\.thumbnail\.(jpg|jpeg|png|webp)$/i.test(url || "");
  const baseKeyForUrl = (url) => {
    try {
      const normalized = normalizeUrl(url);
      if (!normalized) return url;
      const parsed = new URL(normalized);
      const file = parsed.pathname.split("/").pop() || normalized;
      return file
        .replace(/\.thumbnail\.(jpg|jpeg|png|webp)$/i, "")
        .replace(/\.(jpg|jpeg|png|webp)$/i, "");
    } catch (err) {
      const file = (normalizeUrl(url) || "").split("/").pop() || url;
      return file
        .replace(/\.thumbnail\.(jpg|jpeg|png|webp)$/i, "")
        .replace(/\.(jpg|jpeg|png|webp)$/i, "");
    }
  };

  const imageObjectsByProduct = {};
  for (const productId of Object.keys(imagesByProduct)) {
    const groups = new Map();
    const urls = imagesByProduct[productId];
    urls.forEach((url) => {
      const key = baseKeyForUrl(url);
      if (!groups.has(key)) {
        groups.set(key, { url: null, thumbnailUrl: null });
      }
      const entry = groups.get(key);
      if (isThumbnailUrl(url)) {
        entry.thumbnailUrl = entry.thumbnailUrl || url;
      } else {
        entry.url = entry.url || url;
      }
    });

    imageObjectsByProduct[productId] = [...groups.values()]
      .map((entry) => ({
        url: entry.url || entry.thumbnailUrl,
        thumbnailUrl: entry.thumbnailUrl || entry.url
      }))
      .filter((entry) => entry.url);
  }

  const mediaObjectsByProduct = mediaRows
    .slice()
    .sort((left, right) => {
      const primaryDelta = Number(right.isPrimary || 0) - Number(left.isPrimary || 0);
      if (primaryDelta !== 0) return primaryDelta;
      return Number(left.sortOrder || 0) - Number(right.sortOrder || 0);
    })
    .reduce((acc, row) => {
      if (!acc[row.productId]) acc[row.productId] = [];
      const url = row.publicUrl || row.remoteUrl || row.sourceUrl;
      if (!url) return acc;
      acc[row.productId].push({
        url,
        thumbnailUrl: row.thumbnailUrl || url
      });
      return acc;
    }, {});

  const packagesByProduct = packageRows.reduce((acc, row) => {
    if (!acc[row.productId]) acc[row.productId] = [];
    acc[row.productId].push(row);
    return acc;
  }, {});
  const packageMetaByProduct = packageMetaRows.reduce((acc, row) => {
    if (!acc[row.productId]) acc[row.productId] = [];
    acc[row.productId].push(row);
    return acc;
  }, {});
  const productMetaByProduct = productMetaRows.reduce((acc, row) => {
    acc[row.productId] = row;
    return acc;
  }, {});
  const pricingProfileByProduct = pricingProfileRows.reduce((acc, row) => {
    acc[row.productId] = row;
    return acc;
  }, {});
  const syncIssueCountsByProduct = syncIssueRows.reduce((acc, row) => {
    acc[row.productId] = (acc[row.productId] || 0) + 1;
    return acc;
  }, {});

  const salesByProduct = saleRows.reduce((acc, row) => {
    acc[row.productId] = {
      onSale: Boolean(row.onSale),
      saleDiscount: row.saleDiscount !== null ? Number(row.saleDiscount) : null
    };
    return acc;
  }, {});
  const vendorById = vendorRows.reduce((acc, row) => {
    acc[Number(row.id)] = row;
    return acc;
  }, {});

  res.json({
    products: productRows.map((row) => {
      const productPackages = packagesByProduct[row.id] || [];
      const saleRow = salesByProduct[row.id] || null;
      return {
        ...row,
        ...farmInventorySnapshot(row),
        images:
          imageObjectsByProduct[row.id] ||
          mediaObjectsByProduct[row.id] ||
          (imagesByProduct[row.id] || []).map((url) => ({ url, thumbnailUrl: url })),
        localLineMeta: productMetaByProduct[row.id] || null,
        pricingProfile: resolveAdminProductPricingProfile({
          product: row,
          packageRows: productPackages,
          packageMetaRows: packageMetaByProduct[row.id] || [],
          pricingProfile: pricingProfileByProduct[row.id] || null,
          saleRow,
          vendor: vendorById[Number(row.vendorId)] || null
        }),
        localLineSyncIssueCount: syncIssueCountsByProduct[row.id] || 0,
        packages: productPackages,
        onSale: saleRow?.onSale ?? false,
        saleDiscount: saleRow?.saleDiscount ?? null
      };
    })
  });
});

router.get("/inventory-products", requireAdminPermission("inventory_admin"), async (_req, res) => {
  const db = getDb();
  const categoryRows = await db.select().from(categories);
  const membershipCategoryIds = new Set(
    categoryRows
      .filter((category) => isMembershipCategoryName(category.name))
      .map((category) => Number(category.id))
  );
  const productRows = (await db
    .select({
      id: products.id,
      name: products.name,
      visible: products.visible,
      trackInventory: products.trackInventory,
      inventory: products.inventory,
      stockOnFarm: products.stockOnFarm,
      stockOnFarmLbs: products.stockOnFarmLbs,
      farmStockRevision: products.farmStockRevision,
      categoryId: products.categoryId,
      vendorId: products.vendorId
    })
    .from(products))
    .filter((product) => !membershipCategoryIds.has(Number(product.categoryId)));
  const productIds = productRows.map((row) => row.id);
  const [packageRows, saleRows] = productIds.length
    ? await Promise.all([
        db
          .select({
            id: packages.id,
            productId: packages.productId,
            name: packages.name,
            price: packages.price
          })
          .from(packages)
          .where(inArray(packages.productId, productIds)),
        db
          .select({
            productId: productSales.productId,
            onSale: productSales.onSale,
            saleDiscount: productSales.saleDiscount
          })
          .from(productSales)
          .where(inArray(productSales.productId, productIds))
      ])
    : [[], []];

  const packagesByProduct = packageRows.reduce((acc, row) => {
    if (!acc[row.productId]) acc[row.productId] = [];
    acc[row.productId].push(row);
    return acc;
  }, {});
  const salesByProduct = saleRows.reduce((acc, row) => {
    acc[row.productId] = {
      onSale: Boolean(row.onSale),
      saleDiscount: row.saleDiscount !== null ? Number(row.saleDiscount) : null
    };
    return acc;
  }, {});

  res.json({
    products: productRows.map((row) => ({
      ...row,
      ...farmInventorySnapshot(row),
      packages: packagesByProduct[row.id] || [],
      onSale: salesByProduct[row.id]?.onSale ?? false,
      saleDiscount: salesByProduct[row.id]?.saleDiscount ?? null
    }))
  });
});

router.get("/products/:id", requireAdmin, async (req, res) => {
  const db = getDb();
  const productId = Number(req.params.id);
  if (!Number.isFinite(productId)) {
    return res.status(400).json({ error: "Invalid product id" });
  }

  const productRows = await db.select().from(products).where(eq(products.id, productId));
  const product = productRows[0] || null;
  if (!product) {
    return res.status(404).json({ error: "Product not found" });
  }

  await ensureLocalLineSyncSchema().catch((error) => {
    console.warn("Local Line schema bootstrap skipped for /admin/products/:id GET:", error.message);
  });

  const imageRows = await db.select().from(productImages).where(eq(productImages.productId, productId));
  let mediaRows = [];
  let productMetaRows = [];
  let syncIssueRows = [];
  try {
    mediaRows = await db.select().from(productMedia).where(eq(productMedia.productId, productId));
  } catch (error) {
    if (!isMissingTableError(error, "product_media")) throw error;
  }
  try {
    productMetaRows = await db
      .select()
      .from(localLineProductMeta)
      .where(eq(localLineProductMeta.productId, productId));
  } catch (error) {
    if (!isMissingTableError(error, "local_line_product_meta")) throw error;
  }
  try {
    syncIssueRows = await db
      .select()
      .from(localLineSyncIssues)
      .where(eq(localLineSyncIssues.productId, productId));
  } catch (error) {
    if (!isMissingTableError(error, "local_line_sync_issues")) throw error;
  }

  const [packageRows, pricingProfileRows, saleRows, vendorRows] = await Promise.all([
    db.select().from(packages).where(eq(packages.productId, productId)),
    db.select().from(productPricingProfiles).where(eq(productPricingProfiles.productId, productId)),
    db.select().from(productSales).where(eq(productSales.productId, productId)),
    Number.isFinite(Number(product.vendorId))
      ? db.select().from(vendors).where(eq(vendors.id, product.vendorId))
      : Promise.resolve([])
  ]);
  let packageMetaRows = [];
  try {
    packageMetaRows = await db
      .select()
      .from(localLinePackageMeta)
      .where(eq(localLinePackageMeta.productId, productId));
  } catch (error) {
    if (!isMissingTableError(error, "local_line_package_meta")) throw error;
  }

  const imagesByProduct = imageRows.reduce((acc, row) => {
    if (!acc[row.productId]) acc[row.productId] = [];
    acc[row.productId].push(row.url);
    return acc;
  }, {});

  const normalizeUrl = (url) => (url ? url.split("?")[0] : url);
  const isThumbnailUrl = (url) => /(?:^|\/)[^/]+\.thumbnail\.(jpg|jpeg|png|webp)$/i.test(url || "");
  const baseKeyForUrl = (url) => {
    try {
      const normalized = normalizeUrl(url);
      if (!normalized) return url;
      const parsed = new URL(normalized);
      const file = parsed.pathname.split("/").pop() || normalized;
      return file
        .replace(/\.thumbnail\.(jpg|jpeg|png|webp)$/i, "")
        .replace(/\.(jpg|jpeg|png|webp)$/i, "");
    } catch (err) {
      const file = (normalizeUrl(url) || "").split("/").pop() || url;
      return file
        .replace(/\.thumbnail\.(jpg|jpeg|png|webp)$/i, "")
        .replace(/\.(jpg|jpeg|png|webp)$/i, "");
    }
  };

  const imageObjectsByProduct = {};
  for (const groupedProductId of Object.keys(imagesByProduct)) {
    const groups = new Map();
    const urls = imagesByProduct[groupedProductId];
    urls.forEach((url) => {
      const key = baseKeyForUrl(url);
      if (!groups.has(key)) {
        groups.set(key, { url: null, thumbnailUrl: null });
      }
      const entry = groups.get(key);
      if (isThumbnailUrl(url)) {
        entry.thumbnailUrl = entry.thumbnailUrl || url;
      } else {
        entry.url = entry.url || url;
      }
    });

    imageObjectsByProduct[groupedProductId] = [...groups.values()]
      .map((entry) => ({
        url: entry.url || entry.thumbnailUrl,
        thumbnailUrl: entry.thumbnailUrl || entry.url
      }))
      .filter((entry) => entry.url);
  }

  const mediaObjectsByProduct = mediaRows
    .slice()
    .sort((left, right) => {
      const primaryDelta = Number(right.isPrimary || 0) - Number(left.isPrimary || 0);
      if (primaryDelta !== 0) return primaryDelta;
      return Number(left.sortOrder || 0) - Number(right.sortOrder || 0);
    })
    .reduce((acc, row) => {
      if (!acc[row.productId]) acc[row.productId] = [];
      const url = row.publicUrl || row.remoteUrl || row.sourceUrl;
      if (!url) return acc;
      acc[row.productId].push({
        url,
        thumbnailUrl: row.thumbnailUrl || url
      });
      return acc;
    }, {});

  const packagesByProduct = packageRows.reduce((acc, row) => {
    if (!acc[row.productId]) acc[row.productId] = [];
    acc[row.productId].push(row);
    return acc;
  }, {});
  const productMetaByProduct = productMetaRows.reduce((acc, row) => {
    acc[row.productId] = row;
    return acc;
  }, {});
  const pricingProfileByProduct = pricingProfileRows.reduce((acc, row) => {
    acc[row.productId] = row;
    return acc;
  }, {});
  const syncIssueCountsByProduct = syncIssueRows.reduce((acc, row) => {
    acc[row.productId] = (acc[row.productId] || 0) + 1;
    return acc;
  }, {});
  const salesByProduct = saleRows.reduce((acc, row) => {
    acc[row.productId] = {
      onSale: Boolean(row.onSale),
      saleDiscount: row.saleDiscount !== null ? Number(row.saleDiscount) : null
    };
    return acc;
  }, {});
  const resolvedPricingProfile = resolveAdminProductPricingProfile({
    product,
    packageRows: packagesByProduct[product.id] || [],
    packageMetaRows,
    pricingProfile: pricingProfileByProduct[product.id] || null,
    saleRow: salesByProduct[product.id] || null,
    vendor: vendorRows[0] || null
  });

  return res.json({
    product: {
      ...product,
      ...farmInventorySnapshot(product),
      images:
        imageObjectsByProduct[product.id] ||
        mediaObjectsByProduct[product.id] ||
        (imagesByProduct[product.id] || []).map((url) => ({ url, thumbnailUrl: url })),
      localLineMeta: productMetaByProduct[product.id] || null,
      pricingProfile: resolvedPricingProfile,
      localLineSyncIssueCount: syncIssueCountsByProduct[product.id] || 0,
      packages: packagesByProduct[product.id] || [],
      onSale: salesByProduct[product.id]?.onSale ?? false,
      saleDiscount: salesByProduct[product.id]?.saleDiscount ?? null
    }
  });
});

router.get("/local-pricelist-products", requireAdmin, async (req, res) => {
  const db = getDb();
  const pool = getPool();
  await ensureLocalLineSyncSchema().catch((error) => {
    console.warn("Local Line schema bootstrap skipped for /admin/local-pricelist-products:", error.message);
  });

  const [vendorRows, categoryRows] = await Promise.all([
    db.select().from(vendors),
    db.select().from(categories)
  ]);

  const localVendorIds = vendorRows
    .filter((vendor) => isSourcePricingVendor(vendor))
    .map((vendor) => Number(vendor.id))
    .filter((value) => Number.isFinite(value));

  if (!localVendorIds.length) {
    return res.json({
      categories: [],
      products: [],
      pagination: {
        page: 1,
        pageSize: PRICELIST_DEFAULT_PAGE_SIZE,
        totalRows: 0,
        totalPages: 1
      }
    });
  }

  const search = String(req.query?.search || "").trim().toLowerCase();
  const categoryId = toOptionalInteger(req.query?.categoryId, null);
  const vendorId = toOptionalInteger(req.query?.vendorId, null);
  const visibility = String(req.query?.visibility || "visible").trim();
  const saleFilter = String(req.query?.sale || "all").trim();
  const requestedPageSize = parsePositiveInteger(req.query?.pageSize, PRICELIST_DEFAULT_PAGE_SIZE);
  const pageSize = Math.min(PRICELIST_MAX_PAGE_SIZE, Math.max(1, requestedPageSize));
  const requestedPage = parsePositiveInteger(req.query?.page, 1);
  const whereClauses = ["p.vendor_id IN (?)"];
  const whereParams = [localVendorIds];

  if (search) {
    whereClauses.push("LOWER(TRIM(p.name)) LIKE ?");
    whereParams.push(`%${search}%`);
  }
  if (Number.isFinite(categoryId)) {
    whereClauses.push("p.category_id = ?");
    whereParams.push(categoryId);
  }
  if (Number.isFinite(vendorId)) {
    whereClauses.push("p.vendor_id = ?");
    whereParams.push(vendorId);
  }
  if (visibility === "visible") {
    whereClauses.push("COALESCE(p.visible, 0) = 1");
  } else if (visibility === "hidden") {
    whereClauses.push("COALESCE(p.visible, 0) = 0");
  }
  if (saleFilter === "onSale") {
    whereClauses.push(PRODUCT_ON_SALE_SQL);
  } else if (saleFilter === "notOnSale") {
    whereClauses.push(`NOT ${PRODUCT_ON_SALE_SQL}`);
  }

  const whereSql = `WHERE ${whereClauses.join(" AND ")}`;
  const [categoryOptionRows] = await pool.query(
    `
      SELECT DISTINCT c.id, c.name
      FROM categories c
      JOIN products p ON p.category_id = c.id
      WHERE p.vendor_id IN (?)
      ORDER BY c.name ASC
    `,
    [localVendorIds]
  );

  const [[countRow]] = await pool.query(
    `
      SELECT COUNT(*) AS total
      FROM products p
      LEFT JOIN product_sales ps ON ps.product_id = p.id
      ${whereSql}
    `,
    whereParams
  );
  const totalRows = Number(countRow?.total || 0);
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;
  const [pagedProductRows] = await pool.query(
    `
      SELECT
        p.id,
        p.name,
        p.description,
        p.visible,
        p.track_inventory AS trackInventory,
        p.inventory,
        p.stock_on_farm AS stockOnFarm,
        p.stock_on_farm_lbs AS stockOnFarmLbs,
        p.farm_stock_revision AS farmStockRevision,
        p.category_id AS categoryId,
        p.vendor_id AS vendorId,
        p.thumbnail_url AS thumbnailUrl,
        p.created_at AS createdAt,
        p.updated_at AS updatedAt,
        p.is_deleted AS isDeleted,
        COALESCE(ps.on_sale, 0) AS onSale,
        ps.sale_discount AS saleDiscount,
        c.name AS categoryName,
        v.name AS vendorName
      FROM products p
      LEFT JOIN product_sales ps ON ps.product_id = p.id
      LEFT JOIN categories c ON c.id = p.category_id
      LEFT JOIN vendors v ON v.id = p.vendor_id
      ${whereSql}
      ORDER BY p.name ASC
      LIMIT ? OFFSET ?
    `,
    [...whereParams, pageSize, offset]
  );
  const pagedProductIds = pagedProductRows
    .map((row) => Number(row.id))
    .filter((value) => Number.isFinite(value));

  const [packageRows, pricingProfileRows] = pagedProductIds.length
    ? await Promise.all([
        db.select().from(packages).where(inArray(packages.productId, pagedProductIds)),
        db.select().from(productPricingProfiles).where(inArray(productPricingProfiles.productId, pagedProductIds))
      ])
    : [[], []];

  let productMetaRows = [];
  let packageMetaRows = [];
  if (pagedProductIds.length) {
    try {
      productMetaRows = await db
        .select()
        .from(localLineProductMeta)
        .where(inArray(localLineProductMeta.productId, pagedProductIds));
    } catch (error) {
      if (!isMissingTableError(error, "local_line_product_meta")) throw error;
    }
    try {
      packageMetaRows = await db
        .select()
        .from(localLinePackageMeta)
        .where(inArray(localLinePackageMeta.productId, pagedProductIds));
    } catch (error) {
      if (!isMissingTableError(error, "local_line_package_meta")) throw error;
    }
  }

  const categoryMap = new Map(categoryRows.map((row) => [Number(row.id), row.name]));
  const vendorMap = new Map(vendorRows.map((row) => [Number(row.id), row]));
  const availableCategories = categoryOptionRows.map((row) => ({
    id: Number(row.id),
    name: row.name
  }));
  const packagesByProduct = packageRows.reduce((acc, row) => {
    const productId = Number(row.productId);
    if (!acc[productId]) acc[productId] = [];
    acc[productId].push(row);
    return acc;
  }, {});
  const pricingProfileByProduct = pricingProfileRows.reduce((acc, row) => {
    acc[Number(row.productId)] = row;
    return acc;
  }, {});
  const productMetaByProduct = productMetaRows.reduce((acc, row) => {
    acc[Number(row.productId)] = row;
    return acc;
  }, {});
  const packageMetaByProduct = packageMetaRows.reduce((acc, row) => {
    const productId = Number(row.productId);
    if (!acc[productId]) acc[productId] = [];
    acc[productId].push(row);
    return acc;
  }, {});

  const imageRows = pagedProductIds.length
    ? await db.select().from(productImages).where(inArray(productImages.productId, pagedProductIds))
    : [];
  let mediaRows = [];
  if (pagedProductIds.length) {
    try {
      mediaRows = await db.select().from(productMedia).where(inArray(productMedia.productId, pagedProductIds));
    } catch (error) {
      if (!isMissingTableError(error, "product_media")) throw error;
    }
  }

  const imagesByProduct = imageRows.reduce((acc, row) => {
    if (!acc[row.productId]) acc[row.productId] = [];
    acc[row.productId].push(row.url);
    return acc;
  }, {});

  const normalizeUrl = (url) => (url ? url.split("?")[0] : url);
  const isThumbnailUrl = (url) => /(?:^|\/)[^/]+\.thumbnail\.(jpg|jpeg|png|webp)$/i.test(url || "");
  const baseKeyForUrl = (url) => {
    try {
      const normalized = normalizeUrl(url);
      if (!normalized) return url;
      const parsed = new URL(normalized);
      const file = parsed.pathname.split("/").pop() || normalized;
      return file
        .replace(/\.thumbnail\.(jpg|jpeg|png|webp)$/i, "")
        .replace(/\.(jpg|jpeg|png|webp)$/i, "");
    } catch (_error) {
      const file = (normalizeUrl(url) || "").split("/").pop() || url;
      return file
        .replace(/\.thumbnail\.(jpg|jpeg|png|webp)$/i, "")
        .replace(/\.(jpg|jpeg|png|webp)$/i, "");
    }
  };

  const imageObjectsByProduct = {};
  for (const productId of Object.keys(imagesByProduct)) {
    const groups = new Map();
    const urls = imagesByProduct[productId];
    urls.forEach((url) => {
      const key = baseKeyForUrl(url);
      if (!groups.has(key)) {
        groups.set(key, { url: null, thumbnailUrl: null });
      }
      const entry = groups.get(key);
      if (isThumbnailUrl(url)) {
        entry.thumbnailUrl = entry.thumbnailUrl || url;
      } else {
        entry.url = entry.url || url;
      }
    });

    imageObjectsByProduct[productId] = [...groups.values()]
      .map((entry) => ({
        url: entry.url || entry.thumbnailUrl,
        thumbnailUrl: entry.thumbnailUrl || entry.url
      }))
      .filter((entry) => entry.url);
  }

  const mediaObjectsByProduct = mediaRows
    .slice()
    .sort((left, right) => {
      const primaryDelta = Number(right.isPrimary || 0) - Number(left.isPrimary || 0);
      if (primaryDelta !== 0) return primaryDelta;
      return Number(left.sortOrder || 0) - Number(right.sortOrder || 0);
    })
    .reduce((acc, row) => {
      if (!acc[row.productId]) acc[row.productId] = [];
      const url = row.publicUrl || row.remoteUrl || row.sourceUrl;
      if (!url) return acc;
      acc[row.productId].push({
        url,
        thumbnailUrl: row.thumbnailUrl || url
      });
      return acc;
    }, {});

  return res.json({
    categories: availableCategories,
    products: pagedProductRows.map((product) => {
      const productId = Number(product.id);
      const productPackages = packagesByProduct[productId] || [];
      const saleRow = {
        onSale: Boolean(product.onSale),
        saleDiscount:
          product.saleDiscount === null || typeof product.saleDiscount === "undefined"
            ? null
            : Number(product.saleDiscount)
      };
      return {
        ...product,
        ...farmInventorySnapshot(product),
        categoryName: product.categoryName || categoryMap.get(Number(product.categoryId)) || "Uncategorized",
        packages: productPackages,
        pricingProfile: resolveAdminProductPricingProfile({
          product,
          packageRows: productPackages,
          packageMetaRows: packageMetaByProduct[productId] || [],
          pricingProfile: pricingProfileByProduct[productId] || null,
          saleRow,
          vendor: vendorMap.get(Number(product.vendorId)) || null
        }),
        localLineMeta: productMetaByProduct[productId] || null,
        onSale: saleRow.onSale,
        saleDiscount: saleRow.saleDiscount,
        images:
          imageObjectsByProduct[product.id] ||
          mediaObjectsByProduct[product.id] ||
          (imagesByProduct[product.id] || []).map((url) => ({ url, thumbnailUrl: url }))
      };
    }),
    pagination: {
      page,
      pageSize,
      totalRows,
      totalPages
    }
  });
});

router.get("/localline/products/:id", requireAdmin, async (req, res) => {
  const db = getDb();
  const productId = Number(req.params.id);
  if (!Number.isFinite(productId)) {
    return res.status(400).json({ error: "Invalid product id" });
  }

  await ensureLocalLineSyncSchema().catch((error) => {
    console.warn("Local Line schema bootstrap skipped for /admin/localline/products/:id:", error.message);
  });

  try {
    const [productMetaRows, packageMetaRows, priceListEntryRows, syncIssueRows, mediaRows, localPackageRows] =
      await Promise.all([
        db.select().from(localLineProductMeta).where(eq(localLineProductMeta.productId, productId)),
        db
          .select()
          .from(localLinePackageMeta)
          .where(eq(localLinePackageMeta.productId, productId)),
        db
          .select()
          .from(localLinePriceListEntries)
          .where(eq(localLinePriceListEntries.productId, productId)),
        db
          .select()
          .from(localLineSyncIssues)
          .where(eq(localLineSyncIssues.productId, productId)),
        db.select().from(productMedia).where(eq(productMedia.productId, productId)),
        db.select().from(packages).where(eq(packages.productId, productId))
      ]);
    const localPackageNameById = new Map(
      localPackageRows.map((row) => [Number(row.id), row.name]).filter(([id, name]) => Number.isFinite(id) && name)
    );

    res.json({
      productId,
      productMeta: productMetaRows[0] || null,
      packageMeta: packageMetaRows,
      priceListEntries: priceListEntryRows
        .slice()
        .sort((left, right) => {
          const priceListDelta = Number(left.priceListId || 0) - Number(right.priceListId || 0);
          if (priceListDelta !== 0) return priceListDelta;
          return Number(left.packageId || 0) - Number(right.packageId || 0);
        })
        .map((entry) => ({
          ...entry,
          packageName: localPackageNameById.get(Number(entry.packageId)) || entry.packageName
        })),
      syncIssues: syncIssueRows
        .slice()
        .sort((left, right) => new Date(right.createdAt || 0) - new Date(left.createdAt || 0)),
      media: mediaRows
        .slice()
        .sort((left, right) => {
          const primaryDelta = Number(right.isPrimary || 0) - Number(left.isPrimary || 0);
          if (primaryDelta !== 0) return primaryDelta;
          return Number(left.sortOrder || 0) - Number(right.sortOrder || 0);
        })
    });
  } catch (error) {
    if (
      isMissingTableError(error, "local_line_product_meta") ||
      isMissingTableError(error, "local_line_package_meta") ||
      isMissingTableError(error, "local_line_price_list_entries") ||
      isMissingTableError(error, "local_line_sync_issues") ||
      isMissingTableError(error, "product_media")
    ) {
      return res.json({
        productId,
        productMeta: null,
        packageMeta: [],
        priceListEntries: [],
        syncIssues: [],
        media: []
      });
    }
    throw error;
  }
});

router.put("/localline/products/:id/price-list-entries", requireAdminPermission("pricing_admin"), async (req, res) => {
  const db = getDb();
  const productId = Number(req.params.id);
  const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];

  if (!Number.isFinite(productId)) {
    return res.status(400).json({ error: "Invalid product id" });
  }

  if (!entries.length) {
    return res.json({ ok: true, updated: 0 });
  }

  try { await validateSavedProductVendor(getPool(), productId); }
  catch (error) { return res.status(error.status || 500).json({ error: error.message }); }

  const updatedAt = new Date();
  let updated = 0;

  for (const entry of entries) {
    const entryId = Number(entry.id);
    if (!Number.isFinite(entryId)) continue;

    const payload = {
      visible:
        typeof entry.visible === "boolean" || entry.visible === null
          ? (entry.visible === null ? null : (entry.visible ? 1 : 0))
          : undefined,
      onSale:
        typeof entry.onSale === "boolean" || entry.onSale === null
          ? (entry.onSale === null ? null : (entry.onSale ? 1 : 0))
          : undefined,
      onSaleToggle:
        typeof entry.onSaleToggle === "boolean" || entry.onSaleToggle === null
          ? (entry.onSaleToggle === null ? null : (entry.onSaleToggle ? 1 : 0))
          : undefined,
      finalPriceCache:
        entry.finalPriceCache === null || typeof entry.finalPriceCache === "undefined"
          ? undefined
          : entry.finalPriceCache,
      strikethroughDisplayValue:
        entry.strikethroughDisplayValue === null ||
        typeof entry.strikethroughDisplayValue === "undefined"
          ? undefined
          : entry.strikethroughDisplayValue,
      maxUnitsPerOrder:
        entry.maxUnitsPerOrder === null || typeof entry.maxUnitsPerOrder === "undefined"
          ? undefined
          : entry.maxUnitsPerOrder,
      updatedAt,
      lastSyncedAt: updatedAt
    };

    Object.keys(payload).forEach((key) => {
      if (typeof payload[key] === "undefined") {
        delete payload[key];
      }
    });

    if (!Object.keys(payload).length) continue;

    await db
      .update(localLinePriceListEntries)
      .set(payload)
      .where(and(eq(localLinePriceListEntries.id, entryId), eq(localLinePriceListEntries.productId, productId)));

    const packageId = Number(entry.packageId);
    const priceListId = Number(entry.priceListId);
    if (Number.isFinite(packageId) && Number.isFinite(priceListId)) {
      await db
        .update(packagePriceListMemberships)
        .set({
          onSale: payload.onSale ?? undefined,
          onSaleToggle: payload.onSaleToggle ?? undefined,
          finalPriceCache: payload.finalPriceCache ?? undefined,
          strikethroughDisplayValue: payload.strikethroughDisplayValue ?? undefined,
          maxUnitsPerOrder: payload.maxUnitsPerOrder ?? undefined,
          updatedAt,
          lastSyncedAt: updatedAt
        })
        .where(
          and(
            eq(packagePriceListMemberships.packageId, packageId),
            eq(packagePriceListMemberships.priceListId, priceListId)
          )
        );
    }

    updated += 1;
  }

  return res.json({ ok: true, updated });
});

const PRICELIST_DEFAULT_PAGE_SIZE = 50;
const PRICELIST_MAX_PAGE_SIZE = 200;
const PRICELIST_SQL_SORT_MAP = Object.freeze({
  product: "p.name",
  sourceUnitPrice: "pp.source_unit_price",
  unit: "pp.unit_of_measure",
  category: "c.name",
  vendor: "v.name",
  minWeight: "pp.min_weight",
  maxWeight: "pp.max_weight",
  avgWeightOverride: "pp.avg_weight_override",
  sourceMultiplier: "pp.source_multiplier",
  guestMarkup: "pp.guest_markup",
  memberMarkup: "pp.member_markup",
  herdShareMarkup: "pp.herd_share_markup",
  snapMarkup: "pp.snap_markup",
  onSale: "pp.on_sale",
  saleDiscount: "pp.sale_discount",
  status: "COALESCE(pp.remote_sync_status, 'not-applied')",
  lastRemote: "pp.remote_synced_at"
});
const PRICELIST_COMPUTED_SORT_KEYS = new Set([
  "pricingRule",
  "basePrice",
  "guestPrice",
  "memberPrice",
  "herdSharePrice",
  "snapPrice",
  "packages"
]);

function parsePositiveInteger(value, fallback) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return fallback;
  return Math.floor(numeric);
}

function normalizePricelistSortKey(value) {
  const key = String(value || "product").trim();
  if (Object.prototype.hasOwnProperty.call(PRICELIST_SQL_SORT_MAP, key)) {
    return key;
  }
  return PRICELIST_COMPUTED_SORT_KEYS.has(key) ? key : "product";
}

function normalizePricelistSortDirection(value) {
  return String(value || "").trim().toLowerCase() === "desc" ? "desc" : "asc";
}

function buildPendingPricelistClauses(clauses = [], statusFilter = "all") {
  return statusFilter === "needsApply"
    ? [...clauses]
    : [...clauses, PRICELIST_PENDING_REMOTE_APPLY_SQL];
}

function compareNullableNumbers(left, right) {
  if (left === null && right === null) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return left - right;
}

function compareNullableStrings(left, right) {
  const leftValue = String(left || "").trim();
  const rightValue = String(right || "").trim();
  if (!leftValue && !rightValue) return 0;
  if (!leftValue) return 1;
  if (!rightValue) return -1;
  return leftValue.localeCompare(rightValue, undefined, { sensitivity: "base", numeric: true });
}

function getPricelistSortValue(row, columnKey) {
  switch (columnKey) {
    case "product":
      return row.name || "";
    case "sourceUnitPrice":
      return toNumber(row.sourceUnitPrice);
    case "unit":
      return row.unitOfMeasure || "";
    case "category":
      return row.categoryName || "";
    case "vendor":
      return row.vendorName || "";
    case "pricingRule":
      return row.pricingRuleLabel || "";
    case "minWeight":
      return toNumber(row.minWeight);
    case "maxWeight":
      return toNumber(row.maxWeight);
    case "avgWeightOverride":
      return toNumber(row.avgWeightOverride);
    case "sourceMultiplier":
      return toNumber(row.sourceMultiplier);
    case "basePrice":
      return toNumber(row.basePrice);
    case "guestMarkup":
      return toNumber(row.guestMarkup);
    case "guestPrice":
      return toNumber(row.guestPrice);
    case "memberMarkup":
      return toNumber(row.memberMarkup);
    case "memberPrice":
      return toNumber(row.memberPrice);
    case "herdShareMarkup":
      return toNumber(row.herdShareMarkup);
    case "herdSharePrice":
      return toNumber(row.herdSharePrice);
    case "snapMarkup":
      return toNumber(row.snapMarkup);
    case "snapPrice":
      return toNumber(row.snapPrice);
    case "saleDiscount":
      return toNumber(row.saleDiscount);
    case "onSale":
      return row.onSale ? 1 : 0;
    case "packages":
      return row.packageSummary || "";
    case "status":
      return row.remoteSyncStatus || "";
    case "lastRemote":
      return row.remoteSyncedAt ? new Date(row.remoteSyncedAt).getTime() : null;
    default:
      return null;
  }
}

function comparePricelistRows(left, right, columnKey, direction) {
  const leftValue = getPricelistSortValue(left, columnKey);
  const rightValue = getPricelistSortValue(right, columnKey);
  const multiplier = direction === "desc" ? -1 : 1;

  if (
    typeof leftValue === "number" ||
    typeof rightValue === "number" ||
    leftValue === null ||
    rightValue === null
  ) {
    return compareNullableNumbers(
      typeof leftValue === "number" ? leftValue : null,
      typeof rightValue === "number" ? rightValue : null
    ) * multiplier;
  }

  return compareNullableStrings(leftValue, rightValue) * multiplier;
}

function hasPendingRemoteApply(pricingProfile, resolvedProfile = null) {
  if (!pricingProfile) return false;
  const storedSourceMultiplier = toNumber(pricingProfile.sourceMultiplier);
  const resolvedSourceMultiplier = toNumber(resolvedProfile?.sourceMultiplier);
  const hasNoMarkupProfileDrift =
    Boolean(resolvedProfile?.usesNoMarkupPricing) &&
    storedSourceMultiplier !== null &&
    resolvedSourceMultiplier !== null &&
    Math.abs(storedSourceMultiplier - resolvedSourceMultiplier) > 0.0001;
  return (
    hasNoMarkupProfileDrift ||
    ["pending", "failed"].includes(String(pricingProfile.remoteSyncStatus || "")) ||
    toTimestamp(pricingProfile.updatedAt) > toTimestamp(pricingProfile.remoteSyncedAt)
  );
}

function hasRecentPriceOrSaleChange(pricingProfile, saleRow, windowDays = 1) {
  const cutoff = Date.now() - windowDays * 24 * 60 * 60 * 1000;
  const pricingUpdatedAt = toTimestamp(pricingProfile?.updatedAt);
  const saleUpdatedAt = toTimestamp(saleRow?.updatedAt);
  return pricingUpdatedAt >= cutoff || saleUpdatedAt >= cutoff;
}

function normalizeSaleFlag(value) {
  return Number(value || 0) ? 1 : 0;
}

function normalizeSaleDiscountComparable(value) {
  if (value === null || typeof value === "undefined" || value === "") return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return Number(numeric.toFixed(4));
}

function saleValuesMatch(left = {}, right = {}) {
  return (
    normalizeSaleFlag(left.onSale) === normalizeSaleFlag(right.onSale) &&
    normalizeSaleDiscountComparable(left.saleDiscount) ===
      normalizeSaleDiscountComparable(right.saleDiscount)
  );
}

async function fetchPricelistSupportingRows(db, productRows) {
  const productIds = [...new Set(
    productRows
      .map((row) => Number(row.id))
      .filter((value) => Number.isFinite(value))
  )];
  const vendorIds = [...new Set(
    productRows
      .map((row) => Number(row.vendorId))
      .filter((value) => Number.isFinite(value))
  )];

  if (!productIds.length) {
    return {
      packageRows: [],
      profileRows: [],
      saleRows: [],
      packageMetaRows: [],
      productMetaRows: [],
      vendorRows: []
    };
  }

  const [packageRows, profileRows, saleRows, vendorRows] = await Promise.all([
    db.select().from(packages).where(inArray(packages.productId, productIds)),
    db.select().from(productPricingProfiles).where(inArray(productPricingProfiles.productId, productIds)),
    db.select().from(productSales).where(inArray(productSales.productId, productIds)),
    vendorIds.length
      ? db.select().from(vendors).where(inArray(vendors.id, vendorIds))
      : Promise.resolve([])
  ]);

  let packageMetaRows = [];
  let productMetaRows = [];
  try {
    packageMetaRows = await db
      .select()
      .from(localLinePackageMeta)
      .where(inArray(localLinePackageMeta.productId, productIds));
  } catch (error) {
    if (!isMissingTableError(error, "local_line_package_meta")) throw error;
  }
  try {
    productMetaRows = await db
      .select()
      .from(localLineProductMeta)
      .where(inArray(localLineProductMeta.productId, productIds));
  } catch (error) {
    if (!isMissingTableError(error, "local_line_product_meta")) throw error;
  }

  return {
    packageRows,
    profileRows,
    saleRows,
    packageMetaRows,
    productMetaRows,
    vendorRows
  };
}

function buildPricelistRows(productRows, supportingRows) {
  const vendorMap = new Map(
    (supportingRows.vendorRows || []).map((row) => [Number(row.id), row])
  );
  const packagesByProductId = (supportingRows.packageRows || []).reduce((acc, row) => {
    const list = acc.get(Number(row.productId)) || [];
    list.push(row);
    acc.set(Number(row.productId), list);
    return acc;
  }, new Map());
  const packageMetaByPackageId = new Map(
    (supportingRows.packageMetaRows || []).map((row) => [Number(row.packageId), row])
  );
  const productMetaByProductId = new Map(
    (supportingRows.productMetaRows || []).map((row) => [Number(row.productId), row])
  );
  const profileByProductId = new Map(
    (supportingRows.profileRows || []).map((row) => [Number(row.productId), row])
  );
  const saleByProductId = new Map(
    (supportingRows.saleRows || []).map((row) => [Number(row.productId), row])
  );

  return productRows.map((product) => {
    const productId = Number(product.id);
    const pricingProfile = profileByProductId.get(productId) || null;
    const saleRow = saleByProductId.get(productId) || null;
    const vendor = vendorMap.get(Number(product.vendorId)) || null;
    const productMeta = productMetaByProductId.get(productId) || null;
    const visibleSource =
      product.visible === null || typeof product.visible === "undefined"
        ? productMeta?.visible
        : product.visible;
    const trackInventorySource =
      product.trackInventory === null || typeof product.trackInventory === "undefined"
        ? productMeta?.trackInventory
        : product.trackInventory;
    const inventorySource =
      product.inventory === null || typeof product.inventory === "undefined"
        ? productMeta?.productInventory
        : product.inventory;
    const mergedProfile = pricingProfile
      ? {
          ...pricingProfile,
          onSale: saleRow?.onSale ?? pricingProfile.onSale ?? 0,
          saleDiscount: saleRow?.saleDiscount ?? pricingProfile.saleDiscount ?? 0
        }
      : {
          productId,
          onSale: saleRow?.onSale ?? 0,
          saleDiscount: saleRow?.saleDiscount ?? 0
        };
    const snapshot = computeProductPricingSnapshot({
      product,
      packages: packagesByProductId.get(productId) || [],
      packageMetaByPackageId,
      vendor,
      profile: mergedProfile
    });
    const usesSourcePricing = isSourcePricingVendor(vendor);
    const basePricePackage =
      snapshot.basePrice !== null
        ? snapshot.packageRows.find((row) => row.basePrice !== null && Number(row.basePrice) === Number(snapshot.basePrice))
        : null;
    const basePriceUnitPackage = basePricePackage || snapshot.packageRows[0] || null;

    return {
      productId,
      name: product.name,
      description: product.description || "",
      thumbnailUrl: product.thumbnailUrl || null,
      packageRecords: packagesByProductId.get(productId) || [],
      categoryId: product.categoryId,
      categoryName: product.categoryName || "Uncategorized",
      vendorId: product.vendorId,
      vendorName: product.vendorName || vendor?.name || "N/A",
      visible: toBooleanFlag(visibleSource, true),
      trackInventory: toBooleanFlag(trackInventorySource, false),
      inventory: toInventoryValue(inventorySource, 0),
      inventoryType: productMeta?.inventoryType || 'product',
      packageInventory: (packagesByProductId.get(productId)||[]).map(pkg=>({packageId:Number(pkg.id),remoteId:Number(packageMetaByPackageId.get(Number(pkg.id))?.localLinePackageId||0),name:pkg.name,inventory:pkg.inventory==null?null:Number(pkg.inventory)})),
      ...farmInventorySnapshot(product),
      usesSourcePricing,
      usesNoMarkupPricing: snapshot.profile.usesNoMarkupPricing,
      pricingRule: snapshot.profile.pricingRule,
      pricingRuleLabel: snapshot.profile.usesNoMarkupPricing ? "Deposit / no markup" : "Standard",
      packageCount: snapshot.packageRows.length,
      packages: snapshot.packageRows,
      packageSummary: snapshot.packageRows
        .map((row) => {
          const details = [];
          if (snapshot.profile.unitOfMeasure === "lbs" && row.averageWeight !== null) {
            details.push(`${row.averageWeight} lb avg`);
          }
          if (row.quantity > 1) details.push(`${row.quantity} ea`);
          return `${row.name || `Package ${row.id}`}${details.length ? ` (${details.join(" · ")})` : ""}`;
        })
        .join(", "),
      unitOfMeasure: usesSourcePricing ? snapshot.profile.unitOfMeasure : null,
      sourceUnitPrice: usesSourcePricing ? snapshot.profile.sourceUnitPrice : null,
      minWeight: usesSourcePricing ? snapshot.profile.minWeight : null,
      maxWeight: usesSourcePricing ? snapshot.profile.maxWeight : null,
      avgWeightOverride: usesSourcePricing ? snapshot.profile.avgWeightOverride : null,
      sourceMultiplier: usesSourcePricing ? snapshot.profile.sourceMultiplier : null,
      localLineProductId: Number(productMeta?.localLineProductId || 0),
      markupOverride: snapshot.profile.markupOverride,
      customerPriceOverrides: snapshot.profile.customerPriceOverrides,
      customerPriceLists: getPriceListDefinitions(snapshot.profile).map(({id,key,name}) => ({id,key,name})),
      vendorPriceListMarkup: toNumber(vendor?.priceListMarkup),
      guestMarkup: snapshot.profile.guestMarkup,
      memberMarkup: snapshot.profile.memberMarkup,
      herdShareMarkup: snapshot.profile.herdShareMarkup,
      snapMarkup: snapshot.profile.snapMarkup,
      onSale: Boolean(snapshot.profile.onSale),
      saleDiscount: snapshot.profile.saleDiscount,
      basePrice: snapshot.basePrice,
      basePriceUnit: basePriceUnitPackage?.chargeUnit || snapshot.profile.unitOfMeasure || null,
      basePricePackageName: basePriceUnitPackage?.name || null,
      guestPrice: snapshot.guestPrice,
      memberPrice: snapshot.memberPrice,
      herdSharePrice: snapshot.herdSharePrice,
      snapPrice: snapshot.snapPrice,
      remoteSyncStatus: mergedProfile?.remoteSyncStatus || "not-applied",
      remoteSyncMessage: mergedProfile?.remoteSyncMessage || "",
      remoteSyncedAt: mergedProfile?.remoteSyncedAt || null,
      updatedAt: mergedProfile?.updatedAt || product.pricingUpdatedAt || null,
      saleUpdatedAt: saleRow?.updatedAt || null,
      hasRecentPriceOrSaleChange: hasRecentPriceOrSaleChange(mergedProfile, saleRow),
      hasPendingRemoteApply: !(Number(productMeta?.localLineProductId) > 0) || hasPendingRemoteApply(mergedProfile, snapshot.profile)
    };
  });
}

router.get("/pricelist", requireAdmin, async (req, res) => {
  const db = getDb();
  const pool = getPool();
  await ensureLocalLineSyncSchema().catch((error) => {
    console.warn("Local Line schema bootstrap skipped for /admin/pricelist:", error.message);
  });
  await ensureAdminPricelistIndexes().catch((error) => {
    console.warn("Pricelist index bootstrap skipped for /admin/pricelist:", error.message);
  });

  const search = String(req.query?.search || "").trim();
  const categoryId = toOptionalInteger(req.query?.categoryId, null);
  const vendorId = toOptionalInteger(req.query?.vendorId, null);
  const saleFilter = String(req.query?.sale || "all").trim();
  const statusFilter = String(req.query?.status || "all").trim();
  const requestedPageSize = parsePositiveInteger(req.query?.pageSize, PRICELIST_DEFAULT_PAGE_SIZE);
  const pageSize = Math.min(PRICELIST_MAX_PAGE_SIZE, Math.max(1, requestedPageSize));
  const requestedPage = parsePositiveInteger(req.query?.page, 1);
  const sortKey = normalizePricelistSortKey(req.query?.sortKey);
  const sortDirection = normalizePricelistSortDirection(req.query?.sortDirection);
  const sqlSortExpression = PRICELIST_SQL_SORT_MAP[sortKey] || null;

  const categoryRows = await db.select().from(categories);
  const membershipCategoryIds = categoryRows
    .filter((row) => isMembershipCategoryName(row.name))
    .map((row) => Number(row.id))
    .filter((value) => Number.isFinite(value));

  const { clauses, whereSql, params } = buildPricelistWhereClause({
    search,
    categoryId,
    vendorId,
    saleFilter,
    statusFilter,
    visibility: String(req.query?.visibility || "all"),
    stockOnFarm: String(req.query?.stockOnFarm || "all"),
    pricingType: String(req.query?.pricingType || "all"),
    vendorGroup: String(req.query?.vendorGroup || ""),
    membershipCategoryIds
  });

  const baseFromSql = `
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN vendors v ON v.id = p.vendor_id
    LEFT JOIN product_pricing_profiles pp ON pp.product_id = p.id
    LEFT JOIN product_sales ps ON ps.product_id = p.id
  `;
  const selectSql = `
    SELECT
      p.id,
      p.name,
      p.description,
      p.visible,
      p.track_inventory AS trackInventory,
      p.inventory,
      p.stock_on_farm AS stockOnFarm,
      p.stock_on_farm_lbs AS stockOnFarmLbs,
      p.farm_stock_revision AS farmStockRevision,
      p.category_id AS categoryId,
      p.vendor_id AS vendorId,
      p.thumbnail_url AS thumbnailUrl,
      p.created_at AS createdAt,
      p.updated_at AS updatedAt,
      p.is_deleted AS isDeleted,
      c.name AS categoryName,
      v.name AS vendorName,
      pp.remote_sync_status AS remoteSyncStatus,
      pp.remote_sync_message AS remoteSyncMessage,
      pp.remote_synced_at AS remoteSyncedAt,
      pp.updated_at AS pricingUpdatedAt
    ${baseFromSql}
    ${whereSql}
  `;

  const countSql = `
    SELECT COUNT(*) AS total
    ${baseFromSql}
    ${whereSql}
  `;
  const [[countRow]] = await pool.query(countSql, params);
  const totalRows = Number(countRow?.total || 0);
  const filteredPendingCountClauses = buildPendingPricelistClauses(clauses, statusFilter);
  const filteredPendingCountWhereSql = filteredPendingCountClauses.length
    ? `WHERE ${filteredPendingCountClauses.join(" AND ")}`
    : "";
  const filteredPendingCountParams = [...params];
  const filteredPendingCountSql = `
    SELECT COUNT(*) AS total
    ${baseFromSql}
    ${filteredPendingCountWhereSql}
  `;
  const [[filteredPendingCountRow]] = await pool.query(filteredPendingCountSql, filteredPendingCountParams);
  const filteredPendingRemoteApplyRows = Number(filteredPendingCountRow?.total || 0);
  const {
    clauses: allProductPendingClauses,
    params: allProductPendingParams
  } = buildPricelistWhereClause({
    search: "",
    categoryId: null,
    vendorId: null,
    saleFilter: "all",
    statusFilter: "all",
    membershipCategoryIds
  });
  const pendingCountClauses = buildPendingPricelistClauses(allProductPendingClauses, "all");
  const pendingCountWhereSql = pendingCountClauses.length
    ? `WHERE ${pendingCountClauses.join(" AND ")}`
    : "";
  const pendingCountParams = [...allProductPendingParams];
  const pendingCountSql = `
    SELECT COUNT(*) AS total
    ${baseFromSql}
    ${pendingCountWhereSql}
  `;
  const [[pendingCountRow]] = await pool.query(pendingCountSql, pendingCountParams);
  const pendingRemoteApplyRows = Number(pendingCountRow?.total || 0);
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const page = Math.min(requestedPage, totalPages);

  let rows = [];
  let sortMode = "server";

  if (sqlSortExpression) {
    const directionSql = sortDirection === "desc" ? "DESC" : "ASC";
    const offset = (page - 1) * pageSize;
    const [pageProductRows] = await pool.query(
      `
        ${selectSql}
        ORDER BY ${sqlSortExpression} ${directionSql}, p.name ASC
        LIMIT ? OFFSET ?
      `,
      [...params, pageSize, offset]
    );
    const supportingRows = await fetchPricelistSupportingRows(db, pageProductRows);
    rows = buildPricelistRows(pageProductRows, supportingRows);
  } else {
    sortMode = "computed";
    const [matchingProductRows] = await pool.query(
      `
        ${selectSql}
        ORDER BY p.name ASC
      `,
      params
    );
    const supportingRows = await fetchPricelistSupportingRows(db, matchingProductRows);
    const computedRows = buildPricelistRows(matchingProductRows, supportingRows);
    computedRows.sort((left, right) => {
      const sortDelta = comparePricelistRows(left, right, sortKey, sortDirection);
      if (sortDelta !== 0) return sortDelta;
      return String(left.name || "").localeCompare(String(right.name || ""), undefined, {
        sensitivity: "base",
        numeric: true
      });
    });
    const offset = (page - 1) * pageSize;
    rows = computedRows.slice(offset, offset + pageSize);
  }

  res.json({
    rows,
    pagination: {
      page,
      pageSize,
      totalRows,
      totalPages
    },
    summary: {
      pendingRemoteApplyRows,
      filteredPendingRemoteApplyRows
    },
    sort: {
      key: sortKey,
      direction: sortDirection,
      mode: sortMode
    }
  });
});

router.get("/pricelist/pending-remote", requireAdmin, async (req, res) => {
  const db = getDb();
  const pool = getPool();
  await ensureLocalLineSyncSchema().catch((error) => {
    console.warn("Local Line schema bootstrap skipped for /admin/pricelist/pending-remote:", error.message);
  });
  await ensureAdminPricelistIndexes().catch((error) => {
    console.warn("Pricelist index bootstrap skipped for /admin/pricelist/pending-remote:", error.message);
  });

  const search = String(req.query?.search || "").trim();
  const categoryId = toOptionalInteger(req.query?.categoryId, null);
  const vendorId = toOptionalInteger(req.query?.vendorId, null);
  const saleFilter = String(req.query?.sale || "all").trim();
  const statusFilter = String(req.query?.status || "all").trim();

  const categoryRows = await db.select().from(categories);
  const membershipCategoryIds = categoryRows
    .filter((row) => isMembershipCategoryName(row.name))
    .map((row) => Number(row.id))
    .filter((value) => Number.isFinite(value));

  const { clauses, params } = buildPricelistWhereClause({
    search,
    categoryId,
    vendorId,
    saleFilter,
    statusFilter,
    visibility: String(req.query?.visibility || "all"),
    stockOnFarm: String(req.query?.stockOnFarm || "all"),
    pricingType: String(req.query?.pricingType || "all"),
    vendorGroup: String(req.query?.vendorGroup || ""),
    membershipCategoryIds
  });
  const pendingClauses = buildPendingPricelistClauses(clauses, statusFilter);
  const pendingWhereSql = pendingClauses.length
    ? `WHERE ${pendingClauses.join(" AND ")}`
    : "";

  const [matchingProductRows] = await pool.query(
    `
      SELECT
        p.id,
        p.name,
        p.description,
        p.visible,
        p.track_inventory AS trackInventory,
        p.inventory,
        p.stock_on_farm AS stockOnFarm,
        p.stock_on_farm_lbs AS stockOnFarmLbs,
        p.farm_stock_revision AS farmStockRevision,
        p.category_id AS categoryId,
        p.vendor_id AS vendorId,
        p.thumbnail_url AS thumbnailUrl,
        p.created_at AS createdAt,
        p.updated_at AS updatedAt,
        p.is_deleted AS isDeleted,
        c.name AS categoryName,
        v.name AS vendorName,
        pp.remote_sync_status AS remoteSyncStatus,
        pp.remote_sync_message AS remoteSyncMessage,
        pp.remote_synced_at AS remoteSyncedAt,
        pp.updated_at AS pricingUpdatedAt
      FROM products p
      LEFT JOIN categories c ON c.id = p.category_id
      LEFT JOIN vendors v ON v.id = p.vendor_id
      LEFT JOIN product_pricing_profiles pp ON pp.product_id = p.id
      LEFT JOIN product_sales ps ON ps.product_id = p.id
      ${pendingWhereSql}
      ORDER BY p.name ASC
    `,
    params
  );

  const supportingRows = await fetchPricelistSupportingRows(db, matchingProductRows);
  const rows = buildPricelistRows(matchingProductRows, supportingRows);

  res.json({
    productIds: rows.map((row) => row.productId),
    rows,
    totalRows: rows.length
  });
});

router.post("/pricelist/bulk-save", requireAdminPermission("pricing_admin"), async (req, res) => {
  const db = getDb();
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  try { await assertLegacyPricingPublicationAllowed(rows.map(row => row?.productId)); }
  catch (error) { return res.status(error.status || 409).json({ error: error.message }); }
  const now = new Date();
  const savedProductIds = [];

  // Validate the whole batch before writing any pricing rows.
  try {
    for (const row of rows) {
      await validateSavedProductVendor(getPool(), row?.productId);
      const [profile] = await db.select().from(productPricingProfiles).where(eq(productPricingProfiles.productId, Number(row?.productId)));
      if (Boolean(row.onSale) !== Boolean(profile?.onSale) || Number(row.saleDiscount || 0) !== Number(profile?.saleDiscount || 0)) assertProductWideSaleAllowed(profile, {onSale:row.onSale,saleDiscount:row.saleDiscount});
    }
  } catch (error) { return res.status(error.status || 500).json({ error: error.message }); }

  for (const row of rows) {
    const productId = Number(row?.productId);
    if (!Number.isFinite(productId)) {
      continue;
    }

    const productRows = await db.select().from(products).where(eq(products.id, productId));
    const product = productRows[0] || null;
    const vendorRows = product?.vendorId
      ? await db.select().from(vendors).where(eq(vendors.id, product.vendorId))
      : [];
    const vendor = vendorRows[0] || null;
    const forceNoMarkup = isNoMarkupProduct(productRows[0] || { id: productId });
    const vendorPriceListMarkup = normalizeVendorMarkupInput(vendor?.priceListMarkup);
    const vendorSourceMultiplier = normalizeVendorSourceMultiplierInput(vendor?.sourceMultiplier);

    const existing = await db.select().from(productPricingProfiles).where(eq(productPricingProfiles.productId, productId));
    const markupOverride = !forceNoMarkup && !isSourcePricingVendor(vendor)
      ? toNumber(existing[0]?.markupOverride) : null;

    const payload = {
      unitOfMeasure: String(row.unitOfMeasure || "each").toLowerCase() === "lbs" ? "lbs" : "each",
      sourceUnitPrice: toDbDecimal(row.sourceUnitPrice),
      minWeight: toDbDecimal(row.minWeight),
      maxWeight: toDbDecimal(row.maxWeight),
      avgWeightOverride: toDbDecimal(row.avgWeightOverride),
      sourceMultiplier:
        forceNoMarkup
          ? 1
          : (
              isSourcePricingVendor(vendor) && vendorSourceMultiplier !== null
                ? vendorSourceMultiplier
                : toDbDecimal(row.sourceMultiplier)
            ),
      guestMarkup: forceNoMarkup ? 0 : (markupOverride ?? vendorPriceListMarkup ?? toDbDecimal(row.guestMarkup)),
      memberMarkup: forceNoMarkup ? 0 : (markupOverride ?? vendorPriceListMarkup ?? toDbDecimal(row.memberMarkup)),
      herdShareMarkup: forceNoMarkup ? 0 : (markupOverride ?? vendorPriceListMarkup ?? toDbDecimal(row.herdShareMarkup)),
      snapMarkup: forceNoMarkup ? 0 : (markupOverride ?? vendorPriceListMarkup ?? toDbDecimal(row.snapMarkup)),
      onSale: row.onSale ? 1 : 0,
      saleDiscount: toDbDecimal(row.saleDiscount),
      priceChangedAt: now,
      remoteSyncStatus: "pending",
      remoteSyncMessage: "Local pricing updated. Apply to remote store pending.",
      updatedAt: now
    };

    if (existing.length) {
      await db
        .update(productPricingProfiles)
        .set(payload)
        .where(eq(productPricingProfiles.productId, productId));
    } else {
      await db.insert(productPricingProfiles).values({
        productId,
        ...payload,
        createdAt: now
      });
    }

    await syncGeneratedWeightPackageNamesDb(db, productId, payload, { vendor });

    savedProductIds.push(productId);
  }

  res.json({ ok: true, saved: savedProductIds.length, productIds: savedProductIds });
});

router.post("/pricelist/apply-remote", requireAdminPermission("localline_push"), async (req, res) => {
  const db = getDb();
  const productIds = [...new Set(
    (Array.isArray(req.body?.productIds) ? req.body.productIds : [])
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value))
  )];
  try { await assertLegacyPricingPublicationAllowed(productIds); }
  catch (error) { return res.status(error.status || 409).json({ error: error.message }); }

  const results = [];
  for (const productId of productIds) {
    const now = new Date();
    try {
      const productRows = await db.select().from(products).where(eq(products.id, productId));

      if (!productRows.length) {
        results.push({ productId, ok: false, message: "Product not found." });
        continue;
      }

      const product = productRows[0];
      await validateVendorAssignment(getPool(), product.vendorId);
      const [packageRows, vendorRows, profileRows, saleRows] = await Promise.all([
        db.select().from(packages).where(eq(packages.productId, productId)),
        product.vendorId
          ? db.select().from(vendors).where(eq(vendors.id, product.vendorId))
          : Promise.resolve([]),
        db
          .select()
          .from(productPricingProfiles)
          .where(eq(productPricingProfiles.productId, productId)),
        db.select().from(productSales).where(eq(productSales.productId, productId))
      ]);

      let packageMetaRows = [];
      try {
        packageMetaRows = await db
          .select()
          .from(localLinePackageMeta)
          .where(eq(localLinePackageMeta.productId, productId));
      } catch (error) {
        if (!isMissingTableError(error, "local_line_package_meta")) throw error;
      }

      const snapshot = computeProductPricingSnapshot({
        product,
        packages: packageRows,
        packageMetaByPackageId: new Map(
          packageMetaRows.map((row) => [Number(row.packageId), row])
        ),
        vendor: vendorRows[0] || null,
        profile: profileRows[0]
          ? {
              ...profileRows[0],
              onSale: saleRows[0]?.onSale ?? profileRows[0].onSale ?? 0,
              saleDiscount: saleRows[0]?.saleDiscount ?? profileRows[0].saleDiscount ?? 0
            }
          : {
              productId,
              onSale: saleRows[0]?.onSale ?? 0,
              saleDiscount: saleRows[0]?.saleDiscount ?? 0
            }
      });

      if (!Number.isFinite(Number(snapshot.profile.sourceUnitPrice))) {
        results.push({
          productId,
          ok: false,
          message: "Source unit price is required before remote apply."
        });
        continue;
      }

      const pricedPackages = snapshot.packageRows.filter((row) => Number.isFinite(Number(row.basePrice)));
      if (!pricedPackages.length) {
        results.push({
          productId,
          ok: false,
          message: "No package prices could be derived for this product."
        });
        continue;
      }

      const packageNameUpdates = await syncGeneratedWeightPackageNamesDb(db, productId, snapshot.profile, {
        vendor: vendorRows[0] || null
      });

      for (const packageRow of pricedPackages) {
        await db
          .update(packages)
          .set({ price: packageRow.basePrice })
          .where(eq(packages.id, packageRow.id));
      }

      const salePayload = {
        productId,
        onSale: snapshot.profile.onSale ? 1 : 0,
        saleDiscount: snapshot.profile.saleDiscount,
        updatedAt: now
      };
      const saleChanged = !saleRows.length || !saleValuesMatch(saleRows[0], salePayload);
      if (saleChanged && saleRows.length) {
        await db
          .update(productSales)
          .set(salePayload)
          .where(eq(productSales.productId, productId));
      } else if (saleChanged) {
        await db.insert(productSales).values(salePayload);
      }

      const profilePayload = {
        unitOfMeasure: snapshot.profile.unitOfMeasure,
        sourceUnitPrice: snapshot.profile.sourceUnitPrice,
        minWeight: snapshot.profile.minWeight,
        maxWeight: snapshot.profile.maxWeight,
        avgWeightOverride: snapshot.profile.avgWeightOverride,
        sourceMultiplier: snapshot.profile.sourceMultiplier,
        guestMarkup: snapshot.profile.guestMarkup,
        memberMarkup: snapshot.profile.memberMarkup,
        herdShareMarkup: snapshot.profile.herdShareMarkup,
        snapMarkup: snapshot.profile.snapMarkup,
        onSale: snapshot.profile.onSale ? 1 : 0,
        saleDiscount: snapshot.profile.saleDiscount,
        priceChangedAt: profileRows[0]?.priceChangedAt || profileRows[0]?.updatedAt || now,
        remoteSyncStatus: "pending",
        remoteSyncMessage: "Local pricing saved. Local Line push is in progress.",
        updatedAt: profileRows[0]?.updatedAt || now
      };
      if (profileRows.length) {
        await db
          .update(productPricingProfiles)
          .set(profilePayload)
          .where(eq(productPricingProfiles.productId, productId));
      } else {
        await db.insert(productPricingProfiles).values({
          productId,
          ...profilePayload,
          createdAt: now
        });
      }

      const remoteResult = await createLocalLineProductFromStoreProduct(db, productId);
      const message = remoteResult.alreadyLinked
        ? `Updated Local Line product ${remoteResult.localLineProductId}.`
        : `Created Local Line product ${remoteResult.localLineProductId}.`;
      await db
        .update(productPricingProfiles)
        .set({
          remoteSyncStatus: "applied",
          remoteSyncMessage: message,
          remoteSyncedAt: new Date()
        })
        .where(eq(productPricingProfiles.productId, productId));

      results.push({
        productId,
        ok: true,
        localLineProductId: remoteResult.localLineProductId,
        alreadyLinked: remoteResult.alreadyLinked,
        packageUpdates: pricedPackages.length,
        packageNameUpdates,
        remoteInventoryUpdate: remoteResult.inventoryOk,
        remotePriceUpdate: remoteResult.priceOk,
        remoteImageUpdate: remoteResult.imagesOk,
        message
      });
    } catch (error) {
      await db
        .update(productPricingProfiles)
        .set({
          remoteSyncStatus: "failed",
          remoteSyncMessage: error?.message || "Remote apply failed.",
          updatedAt: new Date()
        })
        .where(eq(productPricingProfiles.productId, productId));
      results.push({
        productId,
        ok: false,
        message: error?.message || "Remote apply failed."
      });
    }
  }

  res.json({ results });
});

router.get("/google-drive/status", requireAdminPermission(["pricing_admin", "localline_pull", "localline_push"]), async (_req, res) => {
  try {
    const publications = await getGoogleDrivePublishStatus();
    const dashboardJob = await getLatestPersistedLocalLineJobRun("dashboard", "pull");
    const pricelistSummary = publications.pricelist?.summary;
    const pricelistSpreadsheetId = pricelistSummary?.spreadsheetId ||
      pricelistSummary?.spreadsheetSummary?.match(/^([A-Za-z0-9_-]+) \(tab:/)?.[1] ||
      process.env.GOOGLE_SHEETS_SPREADSHEET_ID;
    const dashboardSpreadsheetId = DASHBOARD_SHEET_ID;
    const spreadsheetUrl = (id) => id
      ? `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit`
      : null;
    res.set("Cache-Control", "no-store");
    res.json({
      ...publications,
      dashboardJob,
      links: {
        pricelist: spreadsheetUrl(pricelistSpreadsheetId),
        dashboard: spreadsheetUrl(dashboardSpreadsheetId)
      }
    });
  } catch (error) {
    res.status(500).json({ error: error?.message || "Unable to load Google Drive publish status." });
  }
});

router.post("/pricelist/export-google", requireAdminPermission("pricing_admin"), async (_req, res) => {
  try {
    const summary = await exportMasterPricelist({
      nodeEnv: process.env.NODE_ENV || "production",
      vendorNameMatcher: isGooglePricelistVendorName
    });

    res.json({
      ok: true,
      rowCount: summary.rowCount,
      highlightedRowCount: summary.highlightedRowCount || 0,
      spreadsheetSummary: summary.spreadsheetSummary,
      vendorNames: summary.vendorNames
    });
  } catch (error) {
    res.status(500).json({
      ok: false,
      error: error?.message || "Google pricelist export failed."
    });
  }
});

router.post("/pricelist/cleanup-recent-change-false-positives", requireAdminPermission("pricing_admin"), async (_req, res) => {
  const db = getDb();

  try {
    const [saleRows, profileRows] = await Promise.all([
      db.select().from(productSales),
      db.select().from(productPricingProfiles)
    ]);
    const profileByProductId = new Map(
      profileRows.map((row) => [Number(row.productId), row])
    );

    let cleaned = 0;
    const cleanedProductIds = [];

    for (const saleRow of saleRows) {
      const productId = Number(saleRow.productId);
      const profileRow = profileByProductId.get(productId);
      if (!profileRow) continue;
      if (!saleValuesMatch(saleRow, profileRow)) continue;
      if (toTimestamp(saleRow.updatedAt) <= toTimestamp(profileRow.updatedAt)) continue;

      await db
        .update(productSales)
        .set({
          updatedAt: profileRow.updatedAt
        })
        .where(eq(productSales.productId, productId));

      cleaned += 1;
      cleanedProductIds.push(productId);
    }

    return res.json({
      ok: true,
      cleaned,
      productIds: cleanedProductIds
    });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      error: error?.message || "Unable to clean recent-change false positives."
    });
  }
});

router.get("/pricelist/scheduled-batches", requireAdminPermission("pricing_admin"), async (req, res) => {
  try {
    await ensureScheduledPricelistSchema();
    const limit = parsePositiveInteger(req.query?.limit, 25);
    const batches = await listScheduledPricelistBatches({ limit });
    return res.json({ batches });
  } catch (error) {
    return res.status(500).json({
      error: error?.message || "Unable to load scheduled pricelist releases."
    });
  }
});

router.post("/pricelist/scheduled-batches", requireAdminPermission("pricing_admin"), async (req, res) => {
  try {
    const batch = await createScheduledPricelistBatch({
      name: req.body?.name,
      scheduledAt: req.body?.scheduledAt,
      timezone: req.body?.timezone,
      rows: Array.isArray(req.body?.rows) ? req.body.rows : [],
      createdByUserId: req.admin?.userId || req.admin?.adminId || null
    });
    return res.json({ ok: true, batch });
  } catch (error) {
    return res.status(400).json({
      error: error?.message || "Unable to schedule pricelist release."
    });
  }
});

router.get("/pricelist/scheduled-batches/:id", requireAdminPermission("pricing_admin"), async (req, res) => {
  try {
    const batch = await getScheduledPricelistBatch(req.params.id);
    if (!batch) {
      return res.status(404).json({ error: "Scheduled pricelist release not found." });
    }
    return res.json({ batch });
  } catch (error) {
    return res.status(400).json({
      error: error?.message || "Unable to load scheduled pricelist release."
    });
  }
});

router.post("/pricelist/scheduled-batches/:id/cancel", requireAdminPermission("pricing_admin"), async (req, res) => {
  try {
    const batch = await cancelScheduledPricelistBatch(req.params.id);
    return res.json({ ok: true, batch });
  } catch (error) {
    return res.status(400).json({
      error: error?.message || "Unable to cancel scheduled pricelist release."
    });
  }
});

router.post("/pricelist/scheduled-batches/:id/run-now", requireAdminPermission("localline_push"), async (req, res) => {
  try {
    const batch = await runScheduledPricelistBatch(req.params.id, { allowFuture: true });
    return res.json({ ok: true, batch });
  } catch (error) {
    return res.status(400).json({
      error: error?.message || "Unable to run scheduled pricelist release."
    });
  }
});

router.post("/pricelist/scheduled-batches/:id/retry", requireAdminPermission("localline_push"), async (req, res) => {
  try {
    const batch = await retryScheduledPricelistBatch(req.params.id);
    return res.json({ ok: true, batch });
  } catch (error) {
    return res.status(400).json({
      error: error?.message || "Unable to retry scheduled pricelist release."
    });
  }
});

router.get("/categories", requireAdmin, async (_req, res) => {
  const db = getDb();
  const rows = await db.select().from(categories);
  res.json({ categories: rows });
});

router.get("/vendors", requireAdmin, async (_req, res) => {
  const db = getDb();
  const rows = await db.select().from(vendors);
  res.json({ vendors: rows });
});

router.get("/vendors/:id/analytics", requireAdminPermission("admin"), async (req, res) => {
  await ensureLocalLineSyncSchema().catch((error) => {
    console.warn("Local Line schema bootstrap skipped for /admin/vendors/:id/analytics:", error.message);
  });

  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ error: "Invalid vendor id." });
  }

  const pool = getPool();
  const [vendorRows] = await pool.query(
    `
      SELECT
        id,
        name,
        price_list_markup AS priceListMarkup,
        source_multiplier AS sourceMultiplier,
        guest_markup AS guestMarkup,
        member_markup AS memberMarkup
      FROM vendors
      WHERE id = ?
      LIMIT 1
    `,
    [id]
  );
  const vendor = vendorRows[0] || null;
  if (!vendor) {
    return res.status(404).json({ error: "Vendor not found." });
  }

  const monthKeys = buildRecentMonthKeys(new Date(), 12);
  let analytics = null;
  try {
    analytics = await buildVendorAnalyticsFromReportingCache(pool, vendor, monthKeys);
  } catch (error) {
    if (!isMissingTableError(error, "local_line_order_reporting_entries")) {
      throw error;
    }
  }

  if (!analytics) {
    try {
      analytics = await buildVendorAnalyticsFromOrderEntries(pool, vendor, monthKeys);
    } catch (error) {
      if (!isMissingTableError(error, "local_line_orders") && !isMissingTableError(error, "local_line_order_entries")) {
        throw error;
      }
      analytics = {
        source: "none",
        monthlySales: buildEmptyVendorMonthlySales(monthKeys),
        topProductsByMonth: buildVendorTopProductsByMonth(monthKeys, [])
      };
    }
  }

  return res.json({
    vendor,
    analytics: {
      monthCount: monthKeys.length,
      ...analytics
    }
  });
});

router.post("/vendors/sync-names", requireAdminPermission("admin"), async (_req, res) => {
  await ensureLocalLineSyncSchema().catch((error) => {
    console.warn("Local Line schema bootstrap skipped for /admin/vendors/sync-names:", error.message);
  });

  const summary = await syncVendorNamesFromLocalLineCache();
  return res.json({
    ok: true,
    summary
  });
});

const LOCAL_LINE_FULFILLMENT_JOB_PHASES = [
  { key: "fetch", label: "Fetch Fulfillments" },
  { key: "store", label: "Store Fulfillments" },
  { key: "finalize", label: "Finalize" }
];

const LOCAL_LINE_ORDER_JOB_PHASES = [
  { key: "fetch", label: "Fetch Orders" },
  { key: "store", label: "Store Orders" },
  { key: "reporting", label: "Build Reporting Cache" },
  { key: "subscriptions", label: "Capture Subscribers" },
  { key: "finalize", label: "Finalize" }
];

const LOCAL_LINE_SUBSCRIPTION_JOB_PHASES = [
  { key: "fetch", label: "Fetch Subscribers" },
  { key: "store", label: "Store Subscribers" },
  { key: "finalize", label: "Finalize" }
];

const LOCAL_LINE_SUBSCRIPTION_HISTORY_JOB_PHASES = [
  { key: "fetch", label: "Read Snapshot Files" },
  { key: "store", label: "Store Snapshot History" },
  { key: "finalize", label: "Finalize" }
];

const LOCAL_LINE_DASHBOARD_JOB_PHASES = [
  { key: "prepare", label: "Prepare Dashboard" },
  { key: "compute", label: "Compute Metrics" },
  { key: "publish", label: "Publish Dashboard" },
  { key: "finalize", label: "Finalize" }
];

function formatYmd(date) {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatMonthKeyFromDate(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function startOfUtcMonth(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

function endOfUtcMonth(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
}

function addUtcMonths(date, delta) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + delta, 1));
}

function buildMonthlyRanges(startDate, endDate = new Date()) {
  const ranges = [];
  let cursor = startOfUtcMonth(startDate);
  const endMonth = startOfUtcMonth(endDate);
  while (cursor <= endMonth) {
    const monthStart = startOfUtcMonth(cursor);
    const monthEnd = endOfUtcMonth(cursor);
    ranges.push({
      monthKey: formatMonthKeyFromDate(monthStart),
      startDate: monthStart,
      endDate: monthEnd,
      startStr: formatYmd(monthStart),
      endStr: formatYmd(monthEnd)
    });
    cursor = addUtcMonths(cursor, 1);
  }
  return ranges;
}

function buildMonthlyRangesFromMonthKeys(monthKeys = []) {
  return Array.from(new Set((Array.isArray(monthKeys) ? monthKeys : []).filter(Boolean)))
    .sort()
    .map((monthKey) => {
      const match = String(monthKey).match(/^(\d{4})-(\d{2})$/);
      if (!match) return null;
      const monthStart = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
      const monthEnd = endOfUtcMonth(monthStart);
      return {
        monthKey,
        startDate: monthStart,
        endDate: monthEnd,
        startStr: formatYmd(monthStart),
        endStr: formatYmd(monthEnd)
      };
    })
    .filter(Boolean);
}

function parseLooseDateString(value) {
  if (!value) return null;
  if (typeof value === "number" && Number.isFinite(value)) {
    const parsedCode = xlsx.SSF.parse_date_code(value);
    if (parsedCode?.y && parsedCode?.m && parsedCode?.d) {
      return new Date(Date.UTC(parsedCode.y, parsedCode.m - 1, parsedCode.d));
    }
  }
  const numericString = String(value).trim();
  if (/^\d+(\.\d+)?$/.test(numericString)) {
    const parsedCode = xlsx.SSF.parse_date_code(Number(numericString));
    if (parsedCode?.y && parsedCode?.m && parsedCode?.d) {
      return new Date(Date.UTC(parsedCode.y, parsedCode.m - 1, parsedCode.d));
    }
  }
  const direct = new Date(value);
  if (!Number.isNaN(direct.getTime())) return direct;
  const ymdMatch = String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymdMatch) {
    return new Date(Date.UTC(Number(ymdMatch[1]), Number(ymdMatch[2]) - 1, Number(ymdMatch[3])));
  }
  const mdYMatch = String(value).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (mdYMatch) {
    return new Date(Date.UTC(Number(mdYMatch[3]), Number(mdYMatch[1]) - 1, Number(mdYMatch[2])));
  }
  return null;
}

function getUtcWeekStartKey(date) {
  const monday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = (monday.getUTCDay() + 6) % 7;
  monday.setUTCDate(monday.getUTCDate() - day);
  return formatYmd(monday);
}

function getTrimmedRowValue(row, candidates = []) {
  for (const candidate of candidates) {
    const value = row?.[candidate];
    if (value === null || typeof value === "undefined") continue;
    const trimmed = String(value).trim();
    if (trimmed) return trimmed;
  }
  return "";
}

function normalizePackageId(value) {
  if (value === null || typeof value === "undefined") return "";
  const numeric = Number(value);
  if (Number.isFinite(numeric)) {
    return String(Math.trunc(numeric));
  }
  return String(value).trim();
}

function computeEffectiveReportingQuantity(row = {}) {
  let quantity = Number(row?.Quantity);
  if (!Number.isFinite(quantity)) quantity = 0;
  quantity = Math.round(quantity);

  let numItems = Number(row?.["# of Items"]);
  if (!Number.isFinite(numItems)) numItems = 0;
  numItems = Math.round(numItems);

  if (numItems > 1 && quantity === 1) {
    quantity = numItems;
  }

  return quantity;
}

function parseCurrencyCell(value) {
  const numeric = Number(String(value ?? "").replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(numeric) ? numeric : 0;
}

function parseOptionalIntegerCell(value) {
  const numeric = Number(String(value ?? "").trim());
  return Number.isFinite(numeric) ? Math.trunc(numeric) : null;
}

function parseOrdersExportRows(csvText) {
  const workbook = xlsx.read(csvText, { type: "string" });
  const firstSheetName = workbook.SheetNames?.[0];
  if (!firstSheetName) return [];
  const worksheet = workbook.Sheets[firstSheetName];
  return xlsx.utils.sheet_to_json(worksheet, { defval: "" });
}

function buildPackagePriceMapFromWorkbookBuffer(buffer) {
  const workbook = xlsx.read(buffer, { type: "buffer" });
  const worksheet =
    workbook.Sheets["Packages and pricing"] ||
    workbook.Sheets[workbook.SheetNames?.[1]] ||
    workbook.Sheets[workbook.SheetNames?.[0]];
  if (!worksheet) {
    throw new Error('Could not find "Packages and pricing" worksheet');
  }
  const rows = xlsx.utils.sheet_to_json(worksheet, { defval: "" });
  const map = new Map();
  rows.forEach((row) => {
    const packageId = normalizePackageId(row?.["Package ID"] || row?.PackageID || row?.package_id);
    const packagePrice = parseCurrencyCell(row?.["Package Price"] || row?.PackagePrice || row?.package_price);
    if (!packageId || !Number.isFinite(packagePrice) || packagePrice <= 0) return;
    map.set(packageId, packagePrice);
  });
  return map;
}

async function fetchWithLocalLineRetry(url, options, label) {
  const attempts = Math.max(
    1,
    Number.parseInt(process.env.LOCALLINE_FETCH_RETRY_ATTEMPTS || "2", 10) || 2
  );
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fetch(url, options);
    } catch (error) {
      lastError = error;
      if (attempt >= attempts) break;
    }
  }
  throw new Error(`${label} request failed: ${lastError?.message || "fetch failed"}`);
}

async function requestLocalLineExport(url, accessToken) {
  const response = await fetchWithLocalLineRetry(url, {
    headers: { Authorization: `Bearer ${accessToken}` }
  }, "Local Line export request");
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Local Line export request failed: ${response.status} ${body}`);
  }
  const payload = await response.json();
  const exportId = Number(payload?.id);
  if (!Number.isFinite(exportId)) {
    throw new Error("Local Line export request did not return an export id");
  }
  return exportId;
}

async function pollLocalLineExportFilePath(exportId, accessToken) {
  const baseUrl = getLocalLineBaseUrl();
  const timeoutMs = 90_000;
  const pollIntervalMs = 5_000;
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    const response = await fetchWithLocalLineRetry(
      `${baseUrl}export/${exportId}/`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      `Local Line export ${exportId}`
    );
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Local Line export poll failed: ${response.status} ${body}`);
    }
    const payload = await response.json();
    if (payload?.status === "COMPLETE" && payload?.file_path) {
      return String(payload.file_path);
    }
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }

  throw new Error(`Local Line export ${exportId} did not complete in time`);
}

async function downloadTextFile(url) {
  const response = await fetchWithLocalLineRetry(url, {}, "Local Line text download");
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Local Line text download failed: ${response.status} ${body}`);
  }
  return response.text();
}

async function downloadBinaryFile(url, accessToken) {
  const response = await fetchWithLocalLineRetry(url, {
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined
  }, "Local Line binary download");
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Local Line binary download failed: ${response.status} ${body}`);
  }
  const arrayBuffer = await response.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

function buildOrdersExportUrl(startStr, endStr) {
  const baseUrl = getLocalLineBaseUrl();
  const params = new URLSearchParams({
    file_type: "orders_list_view",
    send_to_email: "false",
    destination_email: "fullfarmcsa@deckfamilyfarm.com",
    direct: "true",
    fulfillment_date_start: startStr,
    fulfillment_date_end: endStr
  });
  return `${baseUrl}orders/export/?${params.toString()}`;
}

async function syncLocalLineOrderReportingCache({
  connection,
  reportProgress = () => {},
  startDate = new Date("2026-01-01T00:00:00.000Z"),
  monthKeys = null
} = {}) {
  const ranges = Array.isArray(monthKeys) && monthKeys.length
    ? buildMonthlyRangesFromMonthKeys(monthKeys)
    : buildMonthlyRanges(startDate, new Date());
  if (!ranges.length) {
    reportProgress({
      phaseKey: "reporting",
      phaseLabel: "Build Reporting Cache",
      status: "completed",
      percent: 100,
      current: 0,
      total: 0,
      message: "No reporting months needed refresh"
    });
    return {
      monthsSynced: 0,
      reportingRows: 0,
      refreshedMonths: []
    };
  }
  const accessToken = await getLocalLineAccessToken();
  const productWorkbookBuffer = await downloadBinaryFile(
    `${getLocalLineBaseUrl()}products/export/?direct=true`,
    accessToken
  );
  const packagePriceMap = buildPackagePriceMapFromWorkbookBuffer(productWorkbookBuffer);
  let totalRows = 0;

  reportProgress({
    phaseKey: "reporting",
    phaseLabel: "Build Reporting Cache",
    status: "running",
    percent: 0,
    current: 0,
    total: ranges.length,
    message: `Syncing ${ranges.length} vendor reporting month${ranges.length === 1 ? "" : "s"}`
  });

  for (let index = 0; index < ranges.length; index += 1) {
    const range = ranges[index];
    const exportId = await requestLocalLineExport(
      buildOrdersExportUrl(range.startStr, range.endStr),
      accessToken
    );
    const filePath = await pollLocalLineExportFilePath(exportId, accessToken);
    const csvText = await downloadTextFile(filePath);
    const rows = parseOrdersExportRows(csvText);
    const now = new Date();

    const preparedRows = rows
      .map((row) => {
        const fulfillmentDateText = getTrimmedRowValue(row, [
          "Fulfillment Date",
          "Delivery Date",
          "Pickup Date",
          "Delivery/Pickup Date",
          "Order Fulfillment Date",
          "Date"
        ]);
        const fulfillmentDate = parseLooseDateString(fulfillmentDateText);
        const normalizedFulfillmentDate = fulfillmentDate ? formatYmd(fulfillmentDate) : range.startStr;
        const quantity = computeEffectiveReportingQuantity(row);
        const packageId = normalizePackageId(
          getTrimmedRowValue(row, ["Package ID", "Package Id", "package_id"])
        );
        const retailAmount = parseCurrencyCell(
          getTrimmedRowValue(row, ["Product Subtotal", "Line Subtotal", "Subtotal", "Line Item Total", "Amount"])
        );
        const purchaseUnitPrice = packageId ? Number(packagePriceMap.get(packageId) || 0) : 0;
        const purchaseTotal = Number((purchaseUnitPrice * quantity).toFixed(2));
        return [
          range.monthKey,
          normalizedFulfillmentDate,
          fulfillmentDate ? getUtcWeekStartKey(fulfillmentDate) : null,
          parseOptionalIntegerCell(getTrimmedRowValue(row, ["Order", "Order ID", "Order Id"])),
          getTrimmedRowValue(row, ["Customer", "Customer Name"]),
          getTrimmedRowValue(row, ["Price List"]),
          getTrimmedRowValue(row, ["Order Status", "Status"]),
          getTrimmedRowValue(row, ["Payment Status"]),
          getTrimmedRowValue(row, ["Fulfillment Name"]),
          getTrimmedRowValue(row, ["Fulfillment Address"]),
          parseOptionalIntegerCell(getTrimmedRowValue(row, ["Vendor ID", "Vendor Id", "vendor_id"])),
          getTrimmedRowValue(row, ["Vendor"]),
          getTrimmedRowValue(row, ["Category"]),
          parseOptionalIntegerCell(getTrimmedRowValue(row, ["Product ID", "Product Id", "product_id"])),
          getTrimmedRowValue(row, ["Product", "Product Name", "Item", "Item Name"]),
          packageId || null,
          getTrimmedRowValue(row, ["Package", "Package Name"]),
          quantity,
          retailAmount,
          purchaseUnitPrice,
          purchaseTotal,
          stringifyJson(row),
          now,
          now,
          now
        ];
      })
      .filter((values) => Boolean(values[14]) || Boolean(values[11]));

    await connection.beginTransaction();
    await connection.query(
      `
        INSERT INTO local_line_order_reporting_months (
          month_key, status, row_count, message, synced_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          status = VALUES(status),
          row_count = VALUES(row_count),
          message = VALUES(message),
          synced_at = VALUES(synced_at),
          updated_at = VALUES(updated_at)
      `,
      [range.monthKey, "running", 0, `Refreshing ${range.monthKey}`, now, now, now]
    );
    await connection.query(
      "DELETE FROM local_line_order_reporting_entries WHERE fulfillment_month = ?",
      [range.monthKey]
    );

    const chunkSize = 250;
    for (let startIndex = 0; startIndex < preparedRows.length; startIndex += chunkSize) {
      const chunk = preparedRows.slice(startIndex, startIndex + chunkSize);
      if (!chunk.length) continue;
      const valuesSql = chunk.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(", ");
      const flattened = chunk.flat();
      await connection.query(
        `
          INSERT INTO local_line_order_reporting_entries (
            fulfillment_month,
            fulfillment_date,
            week_start,
            local_line_order_id,
            customer_name,
            price_list_name,
            order_status,
            payment_status,
            fulfillment_name,
            fulfillment_address,
            vendor_id,
            vendor_name,
            category_name,
            product_id,
            product_name,
            package_id,
            package_name,
            quantity,
            retail_amount,
            purchase_unit_price,
            purchase_total,
            raw_json,
            created_at,
            updated_at,
            last_synced_at
          ) VALUES ${valuesSql}
        `,
        flattened
      );
    }

    await connection.query(
      `
        INSERT INTO local_line_order_reporting_months (
          month_key, status, row_count, message, synced_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          status = VALUES(status),
          row_count = VALUES(row_count),
          message = VALUES(message),
          synced_at = VALUES(synced_at),
          updated_at = VALUES(updated_at)
      `,
      [
        range.monthKey,
        "completed",
        preparedRows.length,
        `Stored ${preparedRows.length} reporting rows`,
        now,
        now,
        now
      ]
    );
    await connection.commit();

    totalRows += preparedRows.length;
    reportProgress({
      phaseKey: "reporting",
      phaseLabel: "Build Reporting Cache",
      status: "running",
      percent: Math.round(((index + 1) / ranges.length) * 100),
      current: index + 1,
      total: ranges.length,
      message: `Reporting cache refreshed for ${range.monthKey} (${preparedRows.length} rows)`
    });
  }

  reportProgress({
    phaseKey: "reporting",
    phaseLabel: "Build Reporting Cache",
    status: "completed",
    percent: 100,
    current: ranges.length,
    total: ranges.length,
    message: `Stored ${totalRows} reporting rows`
  });

  return {
    monthsSynced: ranges.length,
    reportingRows: totalRows,
    refreshedMonths: ranges.map((range) => range.monthKey)
  };
}

async function backfillLocalLineOrderDatesFromReportingCache(connection, monthKeys = []) {
  const normalizedMonthKeys = Array.from(new Set((Array.isArray(monthKeys) ? monthKeys : []).filter(Boolean)));
  if (!normalizedMonthKeys.length) {
    return { updatedOrders: 0 };
  }

  const placeholders = normalizedMonthKeys.map(() => "?").join(", ");
  const [result] = await connection.query(
    `
      UPDATE local_line_orders o
      JOIN (
        SELECT
          local_line_order_id,
          MIN(fulfillment_date) AS reporting_fulfillment_date
        FROM local_line_order_reporting_entries
        WHERE fulfillment_month IN (${placeholders})
          AND fulfillment_date IS NOT NULL
          AND TRIM(fulfillment_date) <> ''
        GROUP BY local_line_order_id
      ) r
        ON r.local_line_order_id = o.local_line_order_id
      SET
        o.fulfillment_date = STR_TO_DATE(r.reporting_fulfillment_date, '%Y-%m-%d'),
        o.updated_at = NOW(),
        o.last_synced_at = NOW()
      WHERE
        o.fulfillment_date IS NULL
        OR DATE_FORMAT(o.fulfillment_date, '%Y-%m-%d') <> r.reporting_fulfillment_date
    `,
    normalizedMonthKeys
  );

  return {
    updatedOrders: Number(result?.affectedRows || 0)
  };
}

async function syncLocalLineFulfillmentStrategiesToStore({ reportProgress = () => {} } = {}) {
  const strategies = await fetchAllLocalLineFulfillmentStrategies();
  const now = new Date();
  const pool = getPool();
  const connection = await pool.getConnection();

  try {
    reportProgress({
      phaseKey: "fetch",
      phaseLabel: "Fetch Fulfillments",
      status: "completed",
      percent: 100,
      current: strategies.length,
      total: strategies.length,
      message: `Fetched ${strategies.length} fulfillment strategies`
    });
    reportProgress({
      phaseKey: "store",
      phaseLabel: "Store Fulfillments",
      status: "running",
      percent: 0,
      current: 0,
      total: strategies.length,
      message: "Writing Local Line fulfillments to store"
    });

    await connection.beginTransaction();
    await upsertLocalLineSyncCursor(connection, "fulfillments", {
      lastStartedAt: now,
      lastStatus: "running",
      lastMessage: "Syncing fulfillment strategies",
      updatedAt: now
    });

    let stored = 0;
    const syncedIds = [];

    for (const strategy of strategies) {
      const strategyId = Number(strategy?.id);
      if (!Number.isFinite(strategyId)) continue;

      const availability = strategy?.availability || {};
      const address = strategy?.address || {};
      const timeRange = deriveDropSiteTimeRange(availability);
      const name = toNullableString(strategy?.name) || `Fulfillment ${strategyId}`;
      const addressText =
        toNullableString(address?.formatted_address) ||
        toNullableString(address?.street_address) ||
        null;

      await connection.query(
        `
          INSERT INTO drop_sites (
            name,
            address,
            day_of_week,
            open_time,
            close_time,
            active,
            source,
            local_line_fulfillment_strategy_id,
            type,
            fulfillment_type,
            timezone,
            latitude,
            longitude,
            instructions,
            address_json,
            availability_json,
            price_lists_json,
            raw_json,
            created_at,
            updated_at,
            last_synced_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE
            name = VALUES(name),
            address = VALUES(address),
            day_of_week = VALUES(day_of_week),
            open_time = VALUES(open_time),
            close_time = VALUES(close_time),
            active = VALUES(active),
            source = VALUES(source),
            type = VALUES(type),
            fulfillment_type = VALUES(fulfillment_type),
            timezone = VALUES(timezone),
            latitude = VALUES(latitude),
            longitude = VALUES(longitude),
            instructions = VALUES(instructions),
            address_json = VALUES(address_json),
            availability_json = VALUES(availability_json),
            price_lists_json = VALUES(price_lists_json),
            raw_json = VALUES(raw_json),
            updated_at = VALUES(updated_at),
            last_synced_at = VALUES(last_synced_at)
        `,
        [
          name,
          addressText,
          deriveDropSiteDayLabel(availability),
          timeRange.openTime,
          timeRange.closeTime,
          strategy?.active ? 1 : 0,
          "localline",
          strategyId,
          toNullableString(strategy?.type),
          toNullableString(strategy?.fulfillment_type),
          toNullableString(availability?.timezone),
          toDbDecimal(address?.latitude),
          toDbDecimal(address?.longitude),
          toNullableString(availability?.instructions),
          stringifyJson(address),
          stringifyJson(availability),
          stringifyJson(strategy?.price_lists || []),
          stringifyJson(strategy),
          now,
          now,
          now
        ]
      );

      syncedIds.push(strategyId);
      stored += 1;
      reportProgress({
        phaseKey: "store",
        phaseLabel: "Store Fulfillments",
        status: "running",
        percent: strategies.length ? Math.round((stored / strategies.length) * 100) : 100,
        current: stored,
        total: strategies.length,
        message: `Stored ${stored} of ${strategies.length} fulfillment strategies`
      });
    }

    let deactivated = 0;
    if (syncedIds.length) {
      const [result] = await connection.query(
        `
          UPDATE drop_sites
          SET active = 0, updated_at = ?, last_synced_at = ?
          WHERE source = 'localline'
            AND local_line_fulfillment_strategy_id IS NOT NULL
            AND local_line_fulfillment_strategy_id NOT IN (?)
        `,
        [now, now, syncedIds]
      );
      deactivated = Number(result?.affectedRows || 0);
    } else {
      const [result] = await connection.query(
        `
          UPDATE drop_sites
          SET active = 0, updated_at = ?, last_synced_at = ?
          WHERE source = 'localline'
            AND local_line_fulfillment_strategy_id IS NOT NULL
        `,
        [now, now]
      );
      deactivated = Number(result?.affectedRows || 0);
    }

    const summary = {
      fetched: strategies.length,
      stored,
      deactivated
    };

    await upsertLocalLineSyncCursor(connection, "fulfillments", {
      cursorValue: syncedIds.length ? String(Math.max(...syncedIds)) : null,
      syncedThroughAt: now,
      lastStartedAt: now,
      lastFinishedAt: now,
      lastStatus: "completed",
      lastMessage: `Stored ${stored} fulfillment strategies`,
      summaryJson: stringifyJson(summary),
      updatedAt: now
    });

    await connection.commit();
    reportProgress({
      phaseKey: "store",
      phaseLabel: "Store Fulfillments",
      status: "completed",
      percent: 100,
      current: stored,
      total: strategies.length,
      message: `Stored ${stored} fulfillment strategies`
    });
    reportProgress({
      phaseKey: "finalize",
      phaseLabel: "Finalize",
      status: "completed",
      percent: 100,
      message: "Fulfillment sync complete"
    });
    return summary;
  } catch (error) {
    await connection.rollback();
    await upsertLocalLineSyncCursor(connection, "fulfillments", {
      lastStartedAt: now,
      lastFinishedAt: new Date(),
      lastStatus: "failed",
      lastMessage: error?.message || "Fulfillment sync failed",
      updatedAt: new Date()
    }).catch(() => {});
    throw error;
  } finally {
    connection.release();
  }
}

async function syncLocalLineOrdersToStore({ reportProgress = () => {}, cutoffDate } = {}) {
  const effectiveCutoffDate = toDateOrNull(cutoffDate) || new Date("2026-01-01T00:00:00.000Z");
  const pool = getPool();
  const connection = await pool.getConnection();
  const startedAt = new Date();

  try {
    await connection.beginTransaction();
    const existingCursor = await getLocalLineSyncCursorRow(connection, "orders");
    await upsertLocalLineSyncCursor(connection, "orders", {
      cursorValue: existingCursor?.cursorValue || null,
      syncedThroughAt: existingCursor?.syncedThroughAt || null,
      lastStartedAt: startedAt,
      lastFinishedAt: existingCursor?.lastFinishedAt || null,
      lastStatus: "running",
      lastMessage: "Syncing orders",
      summaryJson: existingCursor?.summaryJson || null,
      createdAt: existingCursor?.createdAt || startedAt,
      updatedAt: startedAt
    });
    const backfilledOrderRows = await backfillLocalLineOrderFulfillmentFields(connection);
    await connection.commit();

    let page = 1;
    let totalFetched = 0;
    let stored = 0;
    let newestOrderId = Number(existingCursor?.cursorValue || 0);
    let newestCreatedAt = toDateOrNull(existingCursor?.syncedThroughAt);
    let reachedCursor = false;
    let reachedCutoff = false;
    let totalAvailable = null;
    const touchedReportingMonths = new Set();
    const incrementalSync = Number(existingCursor?.cursorValue || 0) > 0;
    const syncLabel = incrementalSync
      ? `Fetching new orders since ${String(existingCursor?.syncedThroughAt || "").slice(0, 10) || "last sync"}`
      : `Fetching orders since ${effectiveCutoffDate.toISOString().slice(0, 10)}`;

    reportProgress({
      phaseKey: "fetch",
      phaseLabel: "Fetch Orders",
      status: "running",
      percent: 0,
      current: 0,
      total: null,
      message: syncLabel
    });

    while (!reachedCursor && !reachedCutoff) {
      const payload = await fetchLocalLineOrdersPage({ page, pageSize: 100, ordering: "-id" });
      const orders = Array.isArray(payload?.results) ? payload.results : [];
      totalAvailable = Number(payload?.count || totalAvailable || 0);

      if (!orders.length) {
        break;
      }

      reportProgress({
        phaseKey: "fetch",
        phaseLabel: "Fetch Orders",
        status: "running",
        percent: incrementalSync
          ? null
          : (totalAvailable ? Math.min(95, Math.round((totalFetched / totalAvailable) * 100)) : 0),
        current: totalFetched,
        total: incrementalSync ? null : totalAvailable,
        message: incrementalSync ? `Scanned ${totalFetched} new orders` : `Fetched page ${page}`
      });

      await connection.beginTransaction();
      let scannedThisPage = 0;
      const totalOrdersThisPage = orders.length;

      for (const order of orders) {
        const remoteOrderId = Number(order?.id);
        if (!Number.isFinite(remoteOrderId)) continue;

        const createdAtRemote = toDateOrNull(order?.created_at);
        if (createdAtRemote && createdAtRemote < effectiveCutoffDate) {
          reachedCutoff = true;
          break;
        }
        if (Number(existingCursor?.cursorValue || 0) > 0 && remoteOrderId <= Number(existingCursor.cursorValue)) {
          reachedCursor = true;
          break;
        }

        totalFetched += 1;
        const customer = order?.customer || {};
        const fulfillment = order?.fulfillment || {};
        const payment = order?.payment || {};
        const paymentStrategyFees = Array.isArray(payment?.order_payment_strategy?.fees)
          ? payment.order_payment_strategy.fees
          : null;
        const orderEntries = Array.isArray(order?.order_entries) ? order.order_entries : [];
        const now = new Date();
        const fulfillmentDate = toDateOrNull(fulfillment?.fulfillment_date);
        const reportingMonthDate = fulfillmentDate || createdAtRemote || now;
        touchedReportingMonths.add(formatMonthKeyFromDate(reportingMonthDate));

        await connection.query(
          `
            INSERT INTO local_line_orders (
              local_line_order_id,
              status,
              price_list_id,
              price_list_name,
              customer_id,
              customer_name,
              created_at_remote,
              updated_at_remote,
              opened_at_remote,
              fulfillment_strategy_id,
              fulfillment_strategy_name,
              fulfillment_type,
              fulfillment_status,
              fulfillment_date,
              pickup_start_time,
              pickup_end_time,
              payment_status,
              payment_store_credit_amount,
              payment_strategy_amount,
              payment_strategy_name,
              payment_strategy_type,
              payment_fees,
              payment_tax,
              payment_strategy_fees_json,
              subtotal,
              tax,
              total,
              discount,
              product_count,
              raw_json,
              created_at,
              updated_at,
              last_synced_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE
              status = VALUES(status),
              price_list_id = VALUES(price_list_id),
              price_list_name = VALUES(price_list_name),
              customer_id = VALUES(customer_id),
              customer_name = VALUES(customer_name),
              created_at_remote = VALUES(created_at_remote),
              updated_at_remote = VALUES(updated_at_remote),
              opened_at_remote = VALUES(opened_at_remote),
              fulfillment_strategy_id = VALUES(fulfillment_strategy_id),
              fulfillment_strategy_name = VALUES(fulfillment_strategy_name),
              fulfillment_type = VALUES(fulfillment_type),
              fulfillment_status = VALUES(fulfillment_status),
              fulfillment_date = VALUES(fulfillment_date),
              pickup_start_time = VALUES(pickup_start_time),
              pickup_end_time = VALUES(pickup_end_time),
              payment_status = VALUES(payment_status),
              payment_store_credit_amount = VALUES(payment_store_credit_amount),
              payment_strategy_amount = VALUES(payment_strategy_amount),
              payment_strategy_name = VALUES(payment_strategy_name),
              payment_strategy_type = VALUES(payment_strategy_type),
              payment_fees = VALUES(payment_fees),
              payment_tax = VALUES(payment_tax),
              payment_strategy_fees_json = VALUES(payment_strategy_fees_json),
              subtotal = VALUES(subtotal),
              tax = VALUES(tax),
              total = VALUES(total),
              discount = VALUES(discount),
              product_count = VALUES(product_count),
              raw_json = VALUES(raw_json),
              updated_at = VALUES(updated_at),
              last_synced_at = VALUES(last_synced_at)
          `,
          [
            remoteOrderId,
            toNullableString(order?.status),
            toOptionalInteger(order?.price_list, null),
            toNullableString(order?.price_list_name),
            toOptionalInteger(order?.customer_id, null),
            formatOrderCustomerName(customer),
            createdAtRemote,
            toDateOrNull(order?.updated_at),
            toDateOrNull(order?.opened_at),
            toOptionalInteger(fulfillment?.fulfillment_strategy, null),
            toNullableString(fulfillment?.fulfillment_strategy_name),
            toNullableString(
              fulfillment?.type_display ||
              fulfillment?.fulfillment_strategy_type ||
              fulfillment?.type ||
              fulfillment?.fulfillment_type
            ),
            toNullableString(fulfillment?.status),
            fulfillmentDate,
            toNullableString(fulfillment?.pickup_start_time),
            toNullableString(fulfillment?.pickup_end_time),
            toNullableString(payment?.status),
            toDbDecimal(payment?.store_credit_amount),
            toDbDecimal(payment?.payment_strategy_amount),
            toNullableString(payment?.payment_strategy_name),
            toNullableString(payment?.payment_strategy_type),
            toDbDecimal(order?.payment_fees),
            toDbDecimal(order?.payment_tax),
            stringifyJson(paymentStrategyFees),
            toDbDecimal(order?.subtotal),
            toDbDecimal(order?.tax),
            toDbDecimal(order?.total),
            toDbDecimal(order?.discount),
            toOptionalInteger(order?.product_count, null),
            stringifyJson(order),
            now,
            now,
            now
          ]
        );

        await connection.query(
          "DELETE FROM local_line_order_entries WHERE local_line_order_id = ?",
          [remoteOrderId]
        );

        for (const entry of orderEntries) {
          const remoteEntryId = Number(entry?.id);
          if (!Number.isFinite(remoteEntryId)) continue;

          await connection.query(
            `
              INSERT INTO local_line_order_entries (
                local_line_order_entry_id,
                local_line_order_id,
                product_id,
                product_name,
                package_name,
                vendor_id,
                vendor_name,
                category_name,
                unit_quantity,
                inventory_quantity,
                price,
                total_price,
                price_per_unit,
                charge_type,
                track_type,
                pack_weight,
                raw_json,
                created_at,
                updated_at,
                last_synced_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON DUPLICATE KEY UPDATE
                local_line_order_id = VALUES(local_line_order_id),
                product_id = VALUES(product_id),
                product_name = VALUES(product_name),
                package_name = VALUES(package_name),
                vendor_id = VALUES(vendor_id),
                vendor_name = VALUES(vendor_name),
                category_name = VALUES(category_name),
                unit_quantity = VALUES(unit_quantity),
                inventory_quantity = VALUES(inventory_quantity),
                price = VALUES(price),
                total_price = VALUES(total_price),
                price_per_unit = VALUES(price_per_unit),
                charge_type = VALUES(charge_type),
                track_type = VALUES(track_type),
                pack_weight = VALUES(pack_weight),
                raw_json = VALUES(raw_json),
                updated_at = VALUES(updated_at),
                last_synced_at = VALUES(last_synced_at)
            `,
            [
              remoteEntryId,
              remoteOrderId,
              toOptionalInteger(entry?.product, null),
              toNullableString(entry?.product_name || entry?.custom_entry_product_name),
              toNullableString(entry?.package_name),
              toOptionalInteger(entry?.vendor_id, null),
              toNullableString(entry?.vendor_name),
              toNullableString(entry?.category),
              toDbDecimal(entry?.unit_quantity),
              toDbDecimal(entry?.inventory_quantity),
              toDbDecimal(entry?.price),
              toDbDecimal(entry?.total_price),
              toNullableString(entry?.price_per_unit),
              toNullableString(entry?.charge_type),
              toNullableString(entry?.track_type),
              toDbDecimal(entry?.pack_weight),
              stringifyJson(entry),
              now,
              now,
              now
            ]
          );
        }

        stored += 1;
        scannedThisPage += 1;
        if (remoteOrderId > newestOrderId) {
          newestOrderId = remoteOrderId;
        }
        if (createdAtRemote && (!newestCreatedAt || createdAtRemote > newestCreatedAt)) {
          newestCreatedAt = createdAtRemote;
        }

        if (scannedThisPage === totalOrdersThisPage || scannedThisPage % 25 === 0) {
          reportProgress({
            phaseKey: "fetch",
            phaseLabel: "Fetch Orders",
            status: "running",
            percent: incrementalSync
              ? null
              : (totalAvailable ? Math.min(95, Math.round((totalFetched / totalAvailable) * 100)) : 0),
            current: totalFetched,
            total: incrementalSync ? null : totalAvailable,
            message: incrementalSync
              ? `Scanned ${totalFetched} new orders (${scannedThisPage}/${totalOrdersThisPage} on current page)`
              : `Fetched page ${page} (${scannedThisPage}/${totalOrdersThisPage} processed)`
          });
        }
      }

      await connection.commit();

      reportProgress({
        phaseKey: "store",
        phaseLabel: "Store Orders",
        status: "running",
        percent: incrementalSync
          ? null
          : (totalAvailable ? Math.min(95, Math.round((totalFetched / totalAvailable) * 100)) : 0),
        current: stored,
        total: incrementalSync ? null : totalAvailable,
        message: `Stored ${stored} orders`
      });

      if (reachedCursor || reachedCutoff || !payload?.next) {
        break;
      }

      page += 1;
    }

    await connection.beginTransaction();
    const finishedAt = new Date();
    const summary = {
      cutoffDate: effectiveCutoffDate.toISOString(),
      fetched: totalFetched,
      stored,
      backfilledOrderRows,
      newestOrderId: newestOrderId || null,
      newestCreatedAt: newestCreatedAt ? newestCreatedAt.toISOString() : null,
      reachedCursor,
      reachedCutoff
    };
    await upsertLocalLineSyncCursor(connection, "orders", {
      cursorValue: newestOrderId ? String(newestOrderId) : existingCursor?.cursorValue || null,
      syncedThroughAt: newestCreatedAt || existingCursor?.syncedThroughAt || null,
      lastStartedAt: startedAt,
      lastFinishedAt: finishedAt,
      lastStatus: "completed",
      lastMessage: `Stored ${stored} orders`,
      summaryJson: stringifyJson(summary),
      createdAt: existingCursor?.createdAt || startedAt,
      updatedAt: finishedAt
    });
    await connection.commit();

    const reportingMonthKeys = incrementalSync
      ? Array.from(
          new Set([
            ...Array.from(touchedReportingMonths),
            formatMonthKeyFromDate(new Date()),
            formatMonthKeyFromDate(addUtcMonths(new Date(), -1))
          ])
        )
      : null;

    const reportingSummary = await syncLocalLineOrderReportingCache({
      connection,
      reportProgress,
      startDate: effectiveCutoffDate,
      monthKeys: reportingMonthKeys
    });
    const orderDateBackfillSummary = await backfillLocalLineOrderDatesFromReportingCache(
      connection,
      reportingSummary?.refreshedMonths || reportingMonthKeys || []
    );
    const subscriptionSummary = await syncLocalLineSubscriberSnapshotCache({
      reportProgress,
      phase: {
        fetchKey: "subscriptions",
        storeKey: "subscriptions",
        finalizeKey: "subscriptions",
        fetchLabel: "Capture Subscribers",
        storeLabel: "Capture Subscribers",
        finalizeLabel: "Capture Subscribers"
      }
    });

    reportProgress({
      phaseKey: "fetch",
      phaseLabel: "Fetch Orders",
      status: "completed",
      percent: 100,
      current: totalFetched,
      total: incrementalSync ? null : totalAvailable,
      message: `Fetched ${totalFetched} new orders`
    });
    reportProgress({
      phaseKey: "store",
      phaseLabel: "Store Orders",
      status: "completed",
      percent: 100,
      current: stored,
      total: incrementalSync ? null : totalAvailable,
      message: `Stored ${stored} orders`
    });
    reportProgress({
      phaseKey: "finalize",
      phaseLabel: "Finalize",
      status: "completed",
      percent: 100,
      message: "Order sync complete"
    });
    return {
      ...summary,
      reportingSummary,
      orderDateBackfillSummary,
      subscriptionSummary
    };
  } catch (error) {
    await connection.rollback().catch(() => {});
    await upsertLocalLineSyncCursor(connection, "orders", {
      lastStartedAt: startedAt,
      lastFinishedAt: new Date(),
      lastStatus: "failed",
      lastMessage: error?.message || "Order sync failed",
      updatedAt: new Date()
    }).catch(() => {});
    throw error;
  } finally {
    connection.release();
  }
}

router.get("/drop-sites", requireAdmin, async (_req, res) => {
  await ensureLocalLineSyncSchema().catch((error) => {
    console.warn("Local Line schema bootstrap skipped for /admin/drop-sites:", error.message);
  });
  try {
    const payload = await buildDropSitePerformancePayload({
      pool: getPool(),
      requestedMonth: String(_req.query?.month || "").trim(),
      includeHostContact: true,
      publicOnly: false,
      allowTrend: true
    });
    res.json(payload);
  } catch (error) {
    console.error("Drop-site performance load failed:", error);
    res.status(500).json({ error: error?.message || "Unable to load drop-site performance." });
  }
});

router.get("/square/status", requireAdminPermission(["square_pull", "square_push", "pricing_admin"]), async (_req, res) => {
  try {
    await ensureSquareSyncSchema();
    return res.json(await getSquareStatus());
  } catch (error) {
    console.error("Square status load failed:", error);
    return res.status(500).json({ error: error?.message || "Unable to load Square status." });
  }
});

router.post("/square/cache-sync", requireAdminPermission("square_pull"), async (req, res) => {
  try {
    await ensureSquareSyncSchema();
    const result = await syncSquareCatalogCache({ userId: req.admin?.userId || req.admin?.adminId || null });
    return res.json(result);
  } catch (error) {
    console.error("Square catalog sync failed:", error);
    return res.status(400).json({ error: error?.message || "Unable to refresh Square catalog." });
  }
});

router.get("/square/matches", requireAdminPermission(["square_pull", "square_push", "pricing_admin"]), async (_req, res) => {
  try {
    await ensureSquareSyncSchema();
    const includeAllProducts =
      _req.query?.includeAllProducts === "1" ||
      String(_req.query?.includeAllProducts || "").toLowerCase() === "true";
    return res.json(await buildSquareMatchReview({ includeAllProducts }));
  } catch (error) {
    console.error("Square match review failed:", error);
    return res.status(500).json({ error: error?.message || "Unable to load Square matches." });
  }
});

router.post("/square/products/preview", requireAdminPermission("square_push"), requireAdminPermission("square_pull"), async (req, res) => {
  try {
    return res.json(await previewSquareProductCreation(Number(req.body?.productId), req.admin?.userId || req.admin?.adminId || null));
  } catch (error) {
    return res.status(error.status || 400).json({ error: error.message || "Unable to preview Square creation." });
  }
});

router.post("/square/products/:id/create", requireAdminPermission("square_push"), requireAdminPermission("square_pull"), async (req, res) => {
  try {
    return res.json(await applySquareProductCreation(req.params.id, req.admin?.userId || req.admin?.adminId || null));
  } catch (error) {
    return res.status(error.status || 400).json({ error: error.message || "Unable to finish Square creation. Retry the same request." });
  }
});

router.post("/square/matches/approve", requireAdminPermission("square_pull"), async (req, res) => {
  try {
    await ensureSquareSyncSchema();
    const result = await approveSquareVariationLink({
      productId: Number(req.body?.productId),
      packageId: Number(req.body?.packageId),
      squareItemId: String(req.body?.squareItemId || ""),
      squareVariationId: String(req.body?.squareVariationId || ""),
      matchScore: req.body?.matchScore,
      userId: req.admin?.userId || req.admin?.adminId || null
    });
    return res.json(result);
  } catch (error) {
    console.error("Square match approval failed:", error);
    return res.status(400).json({ error: error?.message || "Unable to approve Square match." });
  }
});

router.post("/square/matches/unlink", requireAdminPermission("square_pull"), async (req, res) => {
  try {
    await ensureSquareSyncSchema();
    const result = await unlinkSquareVariation({
      packageId: Number(req.body?.packageId) || null,
      squareVariationId: req.body?.squareVariationId ? String(req.body.squareVariationId) : null,
      unlinkShared: req.body?.unlinkShared === true
    });
    return res.json(result);
  } catch (error) {
    console.error("Square match unlink failed:", error);
    return res.status(400).json({ error: error?.message || "Unable to unlink Square match." });
  }
});

router.post("/square/audit-prices", requireAdminPermission(["square_pull", "square_push", "pricing_admin"]), async (req, res) => {
  try {
    await ensureSquareSyncSchema();
    const result = await auditSquarePrices({
      packageIds: Array.isArray(req.body?.packageIds) ? req.body.packageIds : [],
      includeAllProducts: Boolean(req.body?.includeAllProducts),
      userId: req.admin?.userId || req.admin?.adminId || null
    });
    return res.json(result);
  } catch (error) {
    console.error("Square price audit failed:", error);
    return res.status(400).json({ error: error?.message || "Unable to audit Square prices." });
  }
});

router.post("/square/apply-prices", requireAdminPermission("square_push"), async (req, res) => {
  try {
    if (req.body?.includeAllProducts || !Array.isArray(req.body?.packageIds) || !req.body.packageIds.length) await assertNoMigratedLegacySquarePublication();
    else if (Array.isArray(req.body?.packageIds) && req.body.packageIds.length) {
      const [candidateRows] = await getPool().query("SELECT DISTINCT product_id AS productId FROM packages WHERE id IN (?)", [req.body.packageIds]);
      await assertLegacyPricingPublicationAllowed(candidateRows.map(row => row.productId));
    }
    await ensureSquareSyncSchema();
    const result = await applySquarePrices({
      packageIds: Array.isArray(req.body?.packageIds) ? req.body.packageIds : [],
      includeAllProducts: Boolean(req.body?.includeAllProducts),
      userId: req.admin?.userId || req.admin?.adminId || null
    });
    return res.json(result);
  } catch (error) {
    console.error("Square price apply failed:", error);
    return res.status(400).json({ error: error?.message || "Unable to apply Square prices." });
  }
});

router.get("/localline/pull-jobs", requireAdmin, async (_req, res) => {
  return res.json({ jobs: await getLatestLocalLinePullJobs() });
});

router.get("/localline/pull-jobs/:jobId", requireAdmin, async (req, res) => {
  const job = await getLocalLinePullJob(req.params.jobId);
  if (!job) {
    return res.status(404).json({ error: "Local Line pull job not found" });
  }
  return res.json({ job });
});

router.get("/localline/pull-jobs/latest/:datasetKey", requireAdmin, async (req, res) => {
  const job = await getLatestLocalLinePullJob(req.params.datasetKey);
  if (!job) {
    return res.status(404).json({ error: "No Local Line pull job found for this dataset" });
  }
  return res.json({ job });
});

router.get("/localline/status", requireAdmin, async (_req, res) => {
  await ensureLocalLineSyncSchema().catch((error) => {
    console.warn("Local Line schema bootstrap skipped for /admin/localline/status:", error.message);
  });

  const db = getDb();
  const pool = getPool();
  const [productSummaryRows] = await pool.query(
    `
      SELECT
        COUNT(*) AS cachedProducts,
        MAX(last_synced_at) AS lastSyncedAt
      FROM local_line_product_meta
    `
  );
  const [syncIssueRows] = await pool.query(
    `
      SELECT COUNT(*) AS syncIssues
      FROM local_line_sync_issues
      WHERE resolved_at IS NULL
    `
  );
  const [dropSiteSummaryRows] = await pool.query(
    `
      SELECT
        COUNT(*) AS totalRows,
        SUM(CASE WHEN active = 1 THEN 1 ELSE 0 END) AS activeRows,
        MAX(last_synced_at) AS lastSyncedAt
      FROM drop_sites
      WHERE source = 'localline'
    `
  );
  const [orderSummaryRows] = await pool.query(
    `
      SELECT
        COUNT(*) AS totalRows,
        MAX(created_at_remote) AS latestCreatedAt,
        MAX(updated_at_remote) AS latestUpdatedAt,
        MAX(last_synced_at) AS lastSyncedAt
      FROM local_line_orders
    `
  );
  const [subscriptionSummaryRows] = await pool.query(
    `
      SELECT
        COUNT(*) AS totalWeeks,
        MAX(snapshot_week_end) AS latestWeekEnd,
        MAX(captured_at) AS lastCapturedAt
      FROM local_line_subscription_snapshot_runs
    `
  );
  const [recentOrders] = await pool.query(
    `
      SELECT
        local_line_order_id AS localLineOrderId,
        created_at_remote AS createdAtRemote,
        updated_at_remote AS updatedAtRemote,
        status,
        price_list_name AS priceListName,
        customer_name AS customerName,
        total,
        product_count AS productCount
      FROM local_line_orders
      ORDER BY created_at_remote DESC, local_line_order_id DESC
      LIMIT 10
    `
  );
  const cursorRows = await db.select().from(localLineSyncCursors);
  const cursorByKey = Object.fromEntries(
    cursorRows.map((row) => [
      row.syncKey,
      {
        cursorValue: row.cursorValue,
        syncedThroughAt: row.syncedThroughAt,
        lastStartedAt: row.lastStartedAt,
        lastFinishedAt: row.lastFinishedAt,
        lastStatus: row.lastStatus,
        lastMessage: row.lastMessage,
        summaryJson: row.summaryJson
      }
    ])
  );

  const [
    latestProductsJob,
    latestFulfillmentsJob,
    latestOrdersJob,
    latestSubscriptionsJob,
    latestSubscriptionsHistoryJob,
    latestDashboardJob,
    latestAutomationJob
  ] = await Promise.all([
    getLatestLocalLineFullSyncJob(),
    getLatestLocalLinePullJob("fulfillments"),
    getLatestLocalLinePullJob("orders"),
    getLatestLocalLinePullJob("subscriptions"),
    getLatestLocalLinePullJob("subscriptions-history"),
    getLatestLocalLinePullJob("dashboard"),
    getLatestPersistedLocalLineJobRun("automation", "pipeline")
  ]);

  return res.json({
    products: {
      cachedProducts: Number(productSummaryRows?.[0]?.cachedProducts || 0),
      lastSyncedAt: productSummaryRows?.[0]?.lastSyncedAt || null,
      syncIssues: Number(syncIssueRows?.[0]?.syncIssues || 0),
      latestJob: latestProductsJob
    },
    fulfillments: {
      totalRows: Number(dropSiteSummaryRows?.[0]?.totalRows || 0),
      activeRows: Number(dropSiteSummaryRows?.[0]?.activeRows || 0),
      lastSyncedAt: dropSiteSummaryRows?.[0]?.lastSyncedAt || null,
      cursor: cursorByKey.fulfillments || null,
      latestJob: latestFulfillmentsJob
    },
    orders: {
      totalRows: Number(orderSummaryRows?.[0]?.totalRows || 0),
      latestCreatedAt: orderSummaryRows?.[0]?.latestCreatedAt || null,
      latestUpdatedAt: orderSummaryRows?.[0]?.latestUpdatedAt || null,
      lastSyncedAt: orderSummaryRows?.[0]?.lastSyncedAt || null,
      cursor: cursorByKey.orders || null,
      latestJob: latestOrdersJob,
      recentOrders
    },
    subscriptions: {
      totalWeeks: Number(subscriptionSummaryRows?.[0]?.totalWeeks || 0),
      latestWeekEnd: subscriptionSummaryRows?.[0]?.latestWeekEnd || null,
      lastCapturedAt: subscriptionSummaryRows?.[0]?.lastCapturedAt || null,
      cursor: cursorByKey.subscriptions || null,
      latestJob: latestSubscriptionsJob,
      historyImportCursor: cursorByKey["subscriptions-history"] || null,
      latestHistoryJob: latestSubscriptionsHistoryJob
    },
    dashboard: {
      cursor: cursorByKey.dashboard || null,
      latestJob: latestDashboardJob
    },
    automation: {
      latestJob: latestAutomationJob
    }
  });
});

function normalizeLookupKey(value) {
  return String(value || "").trim().toLowerCase();
}

function formatUtcDateKey(date) {
  return new Date(Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate()
  )).toISOString().slice(0, 10);
}

function formatUtcMonthKey(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function getUtcWeekStart(date) {
  const start = new Date(Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate()
  ));
  const day = start.getUTCDay();
  const offset = day === 0 ? -6 : 1 - day;
  start.setUTCDate(start.getUTCDate() + offset);
  return start;
}

function buildRecentMonthKeys(latestDate, count = 6) {
  const keys = [];
  const cursor = new Date(Date.UTC(latestDate.getUTCFullYear(), latestDate.getUTCMonth(), 1));
  for (let index = 0; index < count; index += 1) {
    const monthDate = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() - index, 1));
    keys.push(formatUtcMonthKey(monthDate));
  }
  return keys.reverse();
}

function buildRecentWeekKeys(latestDate, count = 12) {
  const keys = [];
  const latestWeekStart = getUtcWeekStart(latestDate);
  for (let index = 0; index < count; index += 1) {
    const weekStart = new Date(Date.UTC(
      latestWeekStart.getUTCFullYear(),
      latestWeekStart.getUTCMonth(),
      latestWeekStart.getUTCDate() - index * 7
    ));
    keys.push(formatUtcDateKey(weekStart));
  }
  return keys.reverse();
}

function buildEmptyVendorMonthlySales(monthKeys = []) {
  return monthKeys.map((month) => ({
    month,
    orderCount: 0,
    lineCount: 0,
    unitCount: 0,
    retailAmount: 0
  }));
}

function buildVendorMonthlySales(monthKeys = [], rows = []) {
  const rowsByMonth = new Map(
    rows.map((row) => [
      String(row.month || ""),
      {
        month: String(row.month || ""),
        orderCount: Number(row.orderCount || 0),
        lineCount: Number(row.lineCount || 0),
        unitCount: Number(Number(toNumber(row.unitCount) || 0).toFixed(3)),
        retailAmount: Number(Number(toNumber(row.retailAmount) || 0).toFixed(2))
      }
    ])
  );

  return monthKeys.map((month) => rowsByMonth.get(month) || {
    month,
    orderCount: 0,
    lineCount: 0,
    unitCount: 0,
    retailAmount: 0
  });
}

function buildVendorTopProductsByMonth(monthKeys = [], rows = []) {
  const groupedRows = new Map();
  rows.forEach((row) => {
    const month = String(row.month || "");
    if (!month) return;
    const productRows = groupedRows.get(month) || [];
    const unitCount = Number(toNumber(row.unitCount) || 0);
    const retailAmount = Number(toNumber(row.retailAmount) || 0);
    productRows.push({
      productName: row.productName || "Unknown product",
      orderCount: Number(row.orderCount || 0),
      lineCount: Number(row.lineCount || 0),
      unitCount: Number(unitCount.toFixed(3)),
      retailAmount: Number(retailAmount.toFixed(2))
    });
    groupedRows.set(month, productRows);
  });

  return monthKeys.map((month) => ({
    month,
    products: (groupedRows.get(month) || [])
      .sort((left, right) => (
        Number(right.retailAmount || 0) - Number(left.retailAmount || 0) ||
        Number(right.unitCount || 0) - Number(left.unitCount || 0) ||
        String(left.productName || "").localeCompare(String(right.productName || ""))
      ))
      .slice(0, 10)
  }));
}

async function buildVendorAnalyticsFromReportingCache(pool, vendor, monthKeys = []) {
  const vendorId = Number(vendor?.id);
  const vendorName = String(vendor?.name || "").trim();
  const monthPlaceholders = monthKeys.map(() => "?").join(", ");
  const directVendorWhereSql = Number.isFinite(vendorId) && vendorId > 0
    ? "(LOWER(TRIM(COALESCE(r.vendor_name, ''))) = LOWER(TRIM(?)) OR r.vendor_id = ?)"
    : "LOWER(TRIM(COALESCE(r.vendor_name, ''))) = LOWER(TRIM(?))";
  const directVendorParams = Number.isFinite(vendorId) && vendorId > 0
    ? [vendorName, vendorId]
    : [vendorName];
  const fallbackVendorWhereSql = buildVendorReportingMatchSql({
    entryAlias: "r",
    vendorName,
    vendorId
  });
  const fallbackVendorParams = buildVendorMatchParams(vendorName, vendorId, 3);
  const buildProductOrderWhereSql = (vendorWhereSql) => `
    ${vendorWhereSql}
    AND r.fulfillment_month IN (${monthPlaceholders})
    AND NOT (
      LOWER(COALESCE(r.category_name, '')) = 'membership'
      OR LOWER(COALESCE(r.fulfillment_name, '')) LIKE '%membership purchase%'
    )
  `;

  const [[cacheRow]] = await pool.query(
    `
      SELECT COUNT(*) AS rowCount
      FROM local_line_order_reporting_entries
    `
  );
  const hasReportingRows = Number(cacheRow?.rowCount || 0) > 0;
  if (!hasReportingRows) {
    return null;
  }

  const directProductOrderWhereSql = buildProductOrderWhereSql(directVendorWhereSql);
  const [[directRow]] = await pool.query(
    `
      SELECT COUNT(*) AS rowCount
      FROM local_line_order_reporting_entries r
      WHERE ${directProductOrderWhereSql}
    `,
    [...directVendorParams, ...monthKeys]
  );
  const useDirectMatch = Number(directRow?.rowCount || 0) > 0;
  const productOrderWhereSql = useDirectMatch
    ? directProductOrderWhereSql
    : buildProductOrderWhereSql(fallbackVendorWhereSql);
  const params = [
    ...(useDirectMatch ? directVendorParams : fallbackVendorParams),
    ...monthKeys
  ];

  const [monthlyRows] = await pool.query(
    `
      SELECT
        r.fulfillment_month AS month,
        COUNT(DISTINCT r.local_line_order_id) AS orderCount,
        COUNT(*) AS lineCount,
        COALESCE(SUM(r.quantity), 0) AS unitCount,
        COALESCE(SUM(r.retail_amount), 0) AS retailAmount
      FROM local_line_order_reporting_entries r
      WHERE ${productOrderWhereSql}
      GROUP BY r.fulfillment_month
      ORDER BY r.fulfillment_month ASC
    `,
    params
  );

  const [productRows] = await pool.query(
    `
      SELECT
        r.fulfillment_month AS month,
        COALESCE(r.product_name, 'Unknown product') AS productName,
        COUNT(DISTINCT r.local_line_order_id) AS orderCount,
        COUNT(*) AS lineCount,
        COALESCE(SUM(r.quantity), 0) AS unitCount,
        COALESCE(SUM(r.retail_amount), 0) AS retailAmount
      FROM local_line_order_reporting_entries r
      WHERE ${productOrderWhereSql}
      GROUP BY r.fulfillment_month, COALESCE(r.product_name, 'Unknown product')
    `,
    params
  );

  return {
    source: useDirectMatch ? "reporting" : "reporting-fallback",
    monthlySales: buildVendorMonthlySales(monthKeys, monthlyRows),
    topProductsByMonth: buildVendorTopProductsByMonth(monthKeys, productRows)
  };
}

async function buildVendorAnalyticsFromOrderEntries(pool, vendor, monthKeys = []) {
  const vendorId = Number(vendor?.id);
  const vendorName = String(vendor?.name || "").trim();
  const monthPlaceholders = monthKeys.map(() => "?").join(", ");
  const monthSql = "DATE_FORMAT(COALESCE(o.fulfillment_date, o.created_at_remote), '%Y-%m')";
  const directVendorWhereSql = Number.isFinite(vendorId) && vendorId > 0
    ? "(COALESCE(e.vendor_name, '') = ? OR e.vendor_id = ?)"
    : "COALESCE(e.vendor_name, '') = ?";
  const directVendorParams = Number.isFinite(vendorId) && vendorId > 0
    ? [vendorName, vendorId]
    : [vendorName];
  const fallbackVendorWhereSql = buildVendorEntryMatchSql({
    orderAlias: "o",
    entryAlias: "e",
    vendorName,
    vendorId
  });
  const fallbackVendorParams = buildVendorMatchParams(vendorName, vendorId, 2);
  const buildProductOrderWhereSql = (vendorWhereSql) => `
    ${vendorWhereSql}
    AND ${monthSql} IN (${monthPlaceholders})
    AND LOWER(COALESCE(e.category_name, '')) <> 'membership'
  `;
  const directProductOrderWhereSql = buildProductOrderWhereSql(directVendorWhereSql);
  const [[directRow]] = await pool.query(
    `
      SELECT COUNT(*) AS rowCount
      FROM local_line_orders o
      INNER JOIN local_line_order_entries e
        ON e.local_line_order_id = o.local_line_order_id
      WHERE ${directProductOrderWhereSql}
    `,
    [...directVendorParams, ...monthKeys]
  );
  const useDirectMatch = Number(directRow?.rowCount || 0) > 0;
  const productOrderWhereSql = useDirectMatch
    ? directProductOrderWhereSql
    : buildProductOrderWhereSql(fallbackVendorWhereSql);
  const params = [
    ...(useDirectMatch ? directVendorParams : fallbackVendorParams),
    ...monthKeys
  ];

  const [monthlyRows] = await pool.query(
    `
      SELECT
        ${monthSql} AS month,
        COUNT(DISTINCT o.local_line_order_id) AS orderCount,
        COUNT(*) AS lineCount,
        COALESCE(SUM(CASE WHEN COALESCE(e.unit_quantity, 0) > 0 THEN e.unit_quantity ELSE 1 END), 0) AS unitCount,
        COALESCE(SUM(
          CASE
            WHEN e.total_price IS NOT NULL THEN e.total_price
            WHEN e.price IS NOT NULL THEN e.price * (CASE WHEN COALESCE(e.unit_quantity, 0) > 0 THEN e.unit_quantity ELSE 1 END)
            ELSE 0
          END
        ), 0) AS retailAmount
      FROM local_line_orders o
      INNER JOIN local_line_order_entries e
        ON e.local_line_order_id = o.local_line_order_id
      WHERE ${productOrderWhereSql}
      GROUP BY ${monthSql}
      ORDER BY ${monthSql} ASC
    `,
    params
  );

  const [productRows] = await pool.query(
    `
      SELECT
        ${monthSql} AS month,
        COALESCE(e.product_name, 'Unknown product') AS productName,
        COUNT(DISTINCT o.local_line_order_id) AS orderCount,
        COUNT(*) AS lineCount,
        COALESCE(SUM(CASE WHEN COALESCE(e.unit_quantity, 0) > 0 THEN e.unit_quantity ELSE 1 END), 0) AS unitCount,
        COALESCE(SUM(
          CASE
            WHEN e.total_price IS NOT NULL THEN e.total_price
            WHEN e.price IS NOT NULL THEN e.price * (CASE WHEN COALESCE(e.unit_quantity, 0) > 0 THEN e.unit_quantity ELSE 1 END)
            ELSE 0
          END
        ), 0) AS retailAmount
      FROM local_line_orders o
      INNER JOIN local_line_order_entries e
        ON e.local_line_order_id = o.local_line_order_id
      WHERE ${productOrderWhereSql}
      GROUP BY ${monthSql}, COALESCE(e.product_name, 'Unknown product')
    `,
    params
  );

  return {
    source: "orders",
    monthlySales: buildVendorMonthlySales(monthKeys, monthlyRows),
    topProductsByMonth: buildVendorTopProductsByMonth(monthKeys, productRows)
  };
}

function createAggregateBucket(label) {
  return {
    label,
    orderIds: new Set(),
    lineCount: 0,
    unitCount: 0,
    vendorBaseAmount: 0,
    retailAmount: 0
  };
}

function finalizeAggregateBucket(bucket) {
  const vendorBaseAmount = Number(bucket.vendorBaseAmount.toFixed(2));
  const retailAmount = Number(bucket.retailAmount.toFixed(2));
  return {
    label: bucket.label,
    orderCount: bucket.orderIds.size,
    lineCount: bucket.lineCount,
    unitCount: Number(bucket.unitCount.toFixed(3)),
    vendorBaseAmount,
    retailAmount,
    averageMarkup:
      vendorBaseAmount > 0
        ? Number(((retailAmount / vendorBaseAmount) - 1).toFixed(4))
        : null
  };
}

function chooseSnapshotBasePrice(snapshot, packageName = "") {
  const packageRows = Array.isArray(snapshot?.packageRows) ? snapshot.packageRows : [];
  if (!packageRows.length) return null;

  const normalizedPackageName = normalizeLookupKey(packageName);
  if (normalizedPackageName) {
    const exactMatch = packageRows.find(
      (row) => normalizeLookupKey(row?.name) === normalizedPackageName
    );
    if (Number.isFinite(Number(exactMatch?.basePrice))) {
      return Number(exactMatch.basePrice);
    }
  }

  if (packageRows.length === 1 && Number.isFinite(Number(packageRows[0]?.basePrice))) {
    return Number(packageRows[0].basePrice);
  }

  const validBasePrices = packageRows
    .map((row) => Number(row?.basePrice))
    .filter((value) => Number.isFinite(value));
  return validBasePrices.length ? Math.min(...validBasePrices) : null;
}

async function buildFilteredOrderMetrics({
  pool,
  whereSql,
  whereParams,
  vendor = "",
  vendorId = null,
  category = ""
}) {
  const entryWhereClauses = [];
  const entryWhereParams = [];
  if (vendor) {
    entryWhereClauses.push(
      buildVendorEntryMatchSql({
        orderAlias: "o",
        entryAlias: "e",
        vendorName: vendor,
        vendorId
      })
    );
    entryWhereParams.push(vendor);
    if (Number.isFinite(Number(vendorId)) && Number(vendorId) > 0) {
      entryWhereParams.push(Number(vendorId), Number(vendorId));
    }
  }
  if (category) {
    entryWhereClauses.push("COALESCE(e.category_name, '') = ?");
    entryWhereParams.push(category);
  }
  const entryWhereSql = entryWhereClauses.length
    ? `${whereSql ? "AND" : "WHERE"} ${entryWhereClauses.join(" AND ")}`
    : "";

  const [entryRows] = await pool.query(
    `
      SELECT
        o.local_line_order_id AS localLineOrderId,
        o.created_at_remote AS createdAtRemote,
        e.product_id AS remoteProductId,
        e.product_name AS productName,
        e.package_name AS packageName,
        e.vendor_name AS vendorName,
        e.category_name AS categoryName,
        e.unit_quantity AS unitQuantity,
        e.price AS price,
        e.total_price AS totalPrice
      FROM local_line_orders o
      LEFT JOIN drop_sites ds
        ON ds.local_line_fulfillment_strategy_id = ${getFulfillmentStrategyIdSql("o")}
      INNER JOIN local_line_order_entries e
        ON e.local_line_order_id = o.local_line_order_id
      ${whereSql}
      ${entryWhereSql}
      ORDER BY o.created_at_remote DESC, o.local_line_order_id DESC, e.local_line_order_entry_id ASC
    `,
    [...whereParams, ...entryWhereParams]
  );

  if (!entryRows.length) {
    return {
      overview: {
        vendorBaseAmount: 0,
        retailAmount: 0,
        averageMarkup: null,
        lineCount: 0,
        unitCount: 0
      },
      monthlyTrend: [],
      weeklyTrend: [],
      topProducts: []
    };
  }

  const db = getDb();
  const remoteProductIds = [...new Set(
    entryRows
      .map((row) => Number(row.remoteProductId))
      .filter((value) => Number.isFinite(value) && value > 0)
  )];

  const productMetaRows = remoteProductIds.length
    ? await db
        .select()
        .from(localLineProductMeta)
        .where(inArray(localLineProductMeta.localLineProductId, remoteProductIds))
        .catch(() => [])
    : [];

  const localProductIdByRemoteProductId = new Map(
    productMetaRows.map((row) => [Number(row.localLineProductId), Number(row.productId)])
  );

  const localProductIds = [...new Set(
    productMetaRows
      .map((row) => Number(row.productId))
      .filter((value) => Number.isFinite(value) && value > 0)
  )];

  const [
    productRows,
    packageRows,
    profileRows,
    vendorRows,
    packageMetaRows
  ] = await Promise.all([
    localProductIds.length
      ? db.select().from(products).where(inArray(products.id, localProductIds))
      : Promise.resolve([]),
    localProductIds.length
      ? db.select().from(packages).where(inArray(packages.productId, localProductIds))
      : Promise.resolve([]),
    localProductIds.length
      ? db.select().from(productPricingProfiles).where(inArray(productPricingProfiles.productId, localProductIds))
      : Promise.resolve([]),
    localProductIds.length
      ? db.select().from(vendors)
      : Promise.resolve([]),
    localProductIds.length
      ? db.select().from(localLinePackageMeta).where(inArray(localLinePackageMeta.productId, localProductIds)).catch(() => [])
      : Promise.resolve([])
  ]);

  const productById = new Map(productRows.map((row) => [Number(row.id), row]));
  const profileByProductId = new Map(profileRows.map((row) => [Number(row.productId), row]));
  const vendorById = new Map(vendorRows.map((row) => [Number(row.id), row]));
  const packagesByProductId = new Map();
  packageRows.forEach((row) => {
    const productId = Number(row.productId);
    const list = packagesByProductId.get(productId) || [];
    list.push(row);
    packagesByProductId.set(productId, list);
  });
  const packageMetaByProductId = new Map();
  packageMetaRows.forEach((row) => {
    const productId = Number(row.productId);
    const nextMap = packageMetaByProductId.get(productId) || new Map();
    nextMap.set(Number(row.packageId), row);
    packageMetaByProductId.set(productId, nextMap);
  });

  const snapshotByLocalProductId = new Map();
  localProductIds.forEach((productId) => {
    const product = productById.get(productId);
    if (!product) return;
    snapshotByLocalProductId.set(
      productId,
      computeProductPricingSnapshot({
        product,
        packages: packagesByProductId.get(productId) || [],
        packageMetaByPackageId: packageMetaByProductId.get(productId) || new Map(),
        vendor: vendorById.get(Number(product.vendorId)) || null,
        profile: profileByProductId.get(productId) || null
      })
    );
  });

  const monthlyBuckets = new Map();
  const weeklyBuckets = new Map();
  const topProductBuckets = new Map();
  let latestCreatedAt = null;
  let vendorBaseAmountTotal = 0;
  let retailAmountTotal = 0;
  let lineCountTotal = 0;
  let unitCountTotal = 0;

  entryRows.forEach((row) => {
    const createdAt = row.createdAtRemote ? new Date(row.createdAtRemote) : null;
    if (!createdAt || Number.isNaN(createdAt.getTime())) return;
    if (!latestCreatedAt || createdAt > latestCreatedAt) {
      latestCreatedAt = createdAt;
    }

    const orderId = Number(row.localLineOrderId);
    const units = (() => {
      const parsed = toNumber(row.unitQuantity);
      return parsed !== null && parsed > 0 ? parsed : 1;
    })();
    const retailAmount = (() => {
      const lineTotal = toNumber(row.totalPrice);
      if (lineTotal !== null) return lineTotal;
      const unitPrice = toNumber(row.price);
      return unitPrice !== null ? Number((unitPrice * units).toFixed(2)) : 0;
    })();

    const localProductId = localProductIdByRemoteProductId.get(Number(row.remoteProductId));
    const snapshot = Number.isFinite(localProductId)
      ? snapshotByLocalProductId.get(Number(localProductId))
      : null;
    const basePrice = snapshot ? chooseSnapshotBasePrice(snapshot, row.packageName) : null;
    const vendorBaseAmount = Number.isFinite(basePrice)
      ? Number((Number(basePrice) * units).toFixed(2))
      : null;

    const monthKey = formatUtcMonthKey(createdAt);
    const weekKey = formatUtcDateKey(getUtcWeekStart(createdAt));
    if (!monthlyBuckets.has(monthKey)) monthlyBuckets.set(monthKey, createAggregateBucket(monthKey));
    if (!weeklyBuckets.has(weekKey)) weeklyBuckets.set(weekKey, createAggregateBucket(weekKey));

    const productKey = localProductId || row.remoteProductId || row.productName || `entry-${row.packageName || "unknown"}`;
    if (!topProductBuckets.has(productKey)) {
      topProductBuckets.set(productKey, {
        ...createAggregateBucket(`${row.productName || "Unknown product"}|${row.vendorName || ""}`),
        productName: row.productName || "Unknown product",
        vendorName: row.vendorName || "",
        packageName: row.packageName || ""
      });
    }

    [monthlyBuckets.get(monthKey), weeklyBuckets.get(weekKey), topProductBuckets.get(productKey)].forEach((bucket) => {
      bucket.orderIds.add(orderId);
      bucket.lineCount += 1;
      bucket.unitCount += units;
      bucket.retailAmount += retailAmount;
      if (vendorBaseAmount !== null) {
        bucket.vendorBaseAmount += vendorBaseAmount;
      }
    });

    lineCountTotal += 1;
    unitCountTotal += units;
    retailAmountTotal += retailAmount;
    if (vendorBaseAmount !== null) {
      vendorBaseAmountTotal += vendorBaseAmount;
    }
  });

  if (!latestCreatedAt) {
    latestCreatedAt = new Date();
  }

  const monthlyTrend = buildRecentMonthKeys(latestCreatedAt, 6).map((monthKey) => {
    const bucket = monthlyBuckets.get(monthKey) || createAggregateBucket(monthKey);
    return {
      month: monthKey,
      ...finalizeAggregateBucket(bucket)
    };
  });

  const weeklyTrend = buildRecentWeekKeys(latestCreatedAt, 12).map((weekKey) => {
    const bucket = weeklyBuckets.get(weekKey) || createAggregateBucket(weekKey);
    return {
      weekStart: weekKey,
      ...finalizeAggregateBucket(bucket)
    };
  });

  const topProducts = [...topProductBuckets.values()]
    .map((bucket) => {
      const finalized = finalizeAggregateBucket(bucket);
      return {
        productName: bucket.productName,
        vendorName: bucket.vendorName,
        packageName: bucket.packageName,
        ...finalized
      };
    })
    .sort((left, right) => (
      Number(right.retailAmount || 0) - Number(left.retailAmount || 0) ||
      String(left.productName || "").localeCompare(String(right.productName || ""))
    ))
    .slice(0, 15);

  return {
    overview: {
      vendorBaseAmount: Number(vendorBaseAmountTotal.toFixed(2)),
      retailAmount: Number(retailAmountTotal.toFixed(2)),
      averageMarkup:
        vendorBaseAmountTotal > 0
          ? Number(((retailAmountTotal / vendorBaseAmountTotal) - 1).toFixed(4))
          : null,
      lineCount: lineCountTotal,
      unitCount: Number(unitCountTotal.toFixed(3))
    },
    monthlyTrend,
    weeklyTrend,
    topProducts
  };
}

async function buildExportReportingMetrics({
  pool,
  search = "",
  fulfillmentSite = "",
  vendor = "",
  category = "",
  status = "",
  paymentStatus = "",
  month = "",
  cycle = "",
  orderType = "product"
}) {
  const whereClauses = [];
  const whereParams = [];

  if (search) {
    const like = `%${search}%`;
    whereClauses.push(
      "(" +
        "CAST(local_line_order_id AS CHAR) LIKE ? " +
        "OR COALESCE(customer_name, '') LIKE ? " +
        "OR COALESCE(fulfillment_name, '') LIKE ? " +
        "OR COALESCE(price_list_name, '') LIKE ? " +
        "OR COALESCE(product_name, '') LIKE ?" +
      ")"
    );
    whereParams.push(like, like, like, like, like);
  }
  if (fulfillmentSite) {
    whereClauses.push("COALESCE(fulfillment_name, '') = ?");
    whereParams.push(fulfillmentSite);
  }
  if (vendor) {
    whereClauses.push("COALESCE(vendor_name, '') = ?");
    whereParams.push(vendor);
  }
  if (category) {
    whereClauses.push("COALESCE(category_name, '') = ?");
    whereParams.push(category);
  }
  if (status) {
    whereClauses.push("order_status = ?");
    whereParams.push(status);
  }
  if (paymentStatus) {
    whereClauses.push("payment_status = ?");
    whereParams.push(paymentStatus);
  }
  if (month) {
    whereClauses.push("COALESCE(fulfillment_month, '') = ?");
    whereParams.push(month);
  }
  if (cycle === "tuesday") {
    whereClauses.push("DAYOFWEEK(STR_TO_DATE(fulfillment_date, '%Y-%m-%d')) = 3");
  } else if (cycle === "fridaySaturday") {
    whereClauses.push("DAYOFWEEK(STR_TO_DATE(fulfillment_date, '%Y-%m-%d')) IN (6, 7)");
  }
  if (orderType === "membership") {
    whereClauses.push(
      "(LOWER(COALESCE(category_name, '')) = 'membership' OR LOWER(COALESCE(fulfillment_name, '')) LIKE '%membership purchase%')"
    );
  } else if (orderType !== "all") {
    whereClauses.push(
      "NOT (LOWER(COALESCE(category_name, '')) = 'membership' OR LOWER(COALESCE(fulfillment_name, '')) LIKE '%membership purchase%')"
    );
  }

  const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(" AND ")}` : "";
  const [[summaryRow]] = await pool.query(
    `
      SELECT
        MAX(fulfillment_date) AS latestFulfillmentDate,
        COUNT(DISTINCT local_line_order_id) AS orderCount,
        COUNT(*) AS lineCount,
        COALESCE(SUM(quantity), 0) AS unitCount,
        COALESCE(SUM(purchase_total), 0) AS vendorBaseAmount,
        COALESCE(SUM(retail_amount), 0) AS retailAmount
      FROM local_line_order_reporting_entries
      ${whereSql}
    `,
    whereParams
  );

  if (!Number(summaryRow?.lineCount || 0)) {
    return {
      overview: {
        vendorBaseAmount: 0,
        retailAmount: 0,
        averageMarkup: null,
        lineCount: 0,
        unitCount: 0
      },
      monthlyTrend: [],
      weeklyTrend: [],
      topProducts: []
    };
  }

  const latestDate = parseLooseDateString(summaryRow.latestFulfillmentDate) || new Date();
  const monthKeys = buildRecentMonthKeys(latestDate, 6);
  const weekKeys = buildRecentWeekKeys(latestDate, 12);
  const monthPlaceholders = monthKeys.map(() => "?").join(", ");
  const weekPlaceholders = weekKeys.map(() => "?").join(", ");

  const [monthlyRows] = await pool.query(
    `
      SELECT
        fulfillment_month AS monthKey,
        COUNT(DISTINCT local_line_order_id) AS orderCount,
        COUNT(*) AS lineCount,
        COALESCE(SUM(quantity), 0) AS unitCount,
        COALESCE(SUM(purchase_total), 0) AS vendorBaseAmount,
        COALESCE(SUM(retail_amount), 0) AS retailAmount
      FROM local_line_order_reporting_entries
      ${whereSql}${whereSql ? " AND" : " WHERE"} fulfillment_month IN (${monthPlaceholders})
      GROUP BY fulfillment_month
    `,
    [...whereParams, ...monthKeys]
  );

  const [weeklyRows] = await pool.query(
    `
      SELECT
        week_start AS weekKey,
        COUNT(DISTINCT local_line_order_id) AS orderCount,
        COUNT(*) AS lineCount,
        COALESCE(SUM(quantity), 0) AS unitCount,
        COALESCE(SUM(purchase_total), 0) AS vendorBaseAmount,
        COALESCE(SUM(retail_amount), 0) AS retailAmount
      FROM local_line_order_reporting_entries
      ${whereSql}${whereSql ? " AND" : " WHERE"} week_start IN (${weekPlaceholders})
      GROUP BY week_start
    `,
    [...whereParams, ...weekKeys]
  );

  const [topProductRows] = await pool.query(
    `
      SELECT
        COALESCE(product_name, 'Unknown product') AS productName,
        COALESCE(vendor_name, '') AS vendorName,
        MAX(COALESCE(package_name, '')) AS packageName,
        COUNT(DISTINCT local_line_order_id) AS orderCount,
        COUNT(*) AS lineCount,
        COALESCE(SUM(quantity), 0) AS unitCount,
        COALESCE(SUM(purchase_total), 0) AS vendorBaseAmount,
        COALESCE(SUM(retail_amount), 0) AS retailAmount
      FROM local_line_order_reporting_entries
      ${whereSql}
      GROUP BY COALESCE(vendor_name, ''), COALESCE(product_name, 'Unknown product')
      ORDER BY retailAmount DESC, productName ASC
      LIMIT 15
    `,
    whereParams
  );

  const monthlyBuckets = new Map(
    monthlyRows.map((row) => [
      String(row.monthKey || ""),
      {
        orderCount: Number(row.orderCount || 0),
        lineCount: Number(row.lineCount || 0),
        unitCount: Number(toNumber(row.unitCount) || 0),
        vendorBaseAmount: Number(toNumber(row.vendorBaseAmount) || 0),
        retailAmount: Number(toNumber(row.retailAmount) || 0)
      }
    ])
  );

  const weeklyBuckets = new Map(
    weeklyRows.map((row) => [
      String(row.weekKey || ""),
      {
        orderCount: Number(row.orderCount || 0),
        lineCount: Number(row.lineCount || 0),
        unitCount: Number(toNumber(row.unitCount) || 0),
        vendorBaseAmount: Number(toNumber(row.vendorBaseAmount) || 0),
        retailAmount: Number(toNumber(row.retailAmount) || 0)
      }
    ])
  );

  const monthlyTrend = monthKeys.map((monthKey) => {
    const bucket = monthlyBuckets.get(monthKey) || {
      orderCount: 0,
      lineCount: 0,
      unitCount: 0,
      vendorBaseAmount: 0,
      retailAmount: 0
    };
    return {
      month: monthKey,
      orderCount: bucket.orderCount,
      lineCount: bucket.lineCount,
      unitCount: Number(bucket.unitCount.toFixed(3)),
      vendorBaseAmount: Number(bucket.vendorBaseAmount.toFixed(2)),
      retailAmount: Number(bucket.retailAmount.toFixed(2)),
      averageMarkup:
        bucket.vendorBaseAmount > 0
          ? Number(((bucket.retailAmount / bucket.vendorBaseAmount) - 1).toFixed(4))
          : null
    };
  });

  const weeklyTrend = weekKeys.map((weekKey) => {
    const bucket = weeklyBuckets.get(weekKey) || {
      orderCount: 0,
      lineCount: 0,
      unitCount: 0,
      vendorBaseAmount: 0,
      retailAmount: 0
    };
    return {
      weekStart: weekKey,
      orderCount: bucket.orderCount,
      lineCount: bucket.lineCount,
      unitCount: Number(bucket.unitCount.toFixed(3)),
      vendorBaseAmount: Number(bucket.vendorBaseAmount.toFixed(2)),
      retailAmount: Number(bucket.retailAmount.toFixed(2)),
      averageMarkup:
        bucket.vendorBaseAmount > 0
          ? Number(((bucket.retailAmount / bucket.vendorBaseAmount) - 1).toFixed(4))
          : null
    };
  });

  const topProducts = topProductRows.map((row) => {
    const vendorBaseAmount = Number(toNumber(row.vendorBaseAmount) || 0);
    const retailAmount = Number(toNumber(row.retailAmount) || 0);
    return {
      productName: row.productName || "Unknown product",
      vendorName: row.vendorName || "",
      packageName: row.packageName || "",
      orderCount: Number(row.orderCount || 0),
      lineCount: Number(row.lineCount || 0),
      unitCount: Number(Number(toNumber(row.unitCount) || 0).toFixed(3)),
      vendorBaseAmount: Number(vendorBaseAmount.toFixed(2)),
      retailAmount: Number(retailAmount.toFixed(2)),
      averageMarkup:
        vendorBaseAmount > 0
          ? Number(((retailAmount / vendorBaseAmount) - 1).toFixed(4))
          : null
    };
  });

  const vendorBaseAmountTotal = Number(toNumber(summaryRow.vendorBaseAmount) || 0);
  const retailAmountTotal = Number(toNumber(summaryRow.retailAmount) || 0);

  return {
    overview: {
      vendorBaseAmount: Number(vendorBaseAmountTotal.toFixed(2)),
      retailAmount: Number(retailAmountTotal.toFixed(2)),
      averageMarkup:
        vendorBaseAmountTotal > 0
          ? Number(((retailAmountTotal / vendorBaseAmountTotal) - 1).toFixed(4))
          : null,
      lineCount: Number(summaryRow.lineCount || 0),
      unitCount: Number(Number(toNumber(summaryRow.unitCount) || 0).toFixed(3)),
      orderCount: Number(summaryRow.orderCount || 0)
    },
    monthlyTrend,
    weeklyTrend,
    topProducts
  };
}

function buildOrdersStatusClause(status = "", orderAlias = "o") {
  if (!status) return null;
  if (status === "OPEN") {
    return `(${orderAlias}.status = 'OPEN' OR ${orderAlias}.status = 'DRAFT')`;
  }
  return `${orderAlias}.status = ?`;
}

function buildOrdersPaymentStatusClause(paymentStatus = "", orderAlias = "o") {
  if (!paymentStatus) return null;
  if (paymentStatus === "PAID") {
    return `(
      ${orderAlias}.payment_status = 'PAID'
      OR (
        ${orderAlias}.status = 'DRAFT'
        AND (${orderAlias}.payment_status IS NULL OR TRIM(${orderAlias}.payment_status) = '')
      )
    )`;
  }
  return `${orderAlias}.payment_status = ?`;
}

router.get("/orders", requireAdminPermission(ORDER_VIEW_ROLES), async (req, res) => {
  await ensureLocalLineSyncSchema().catch((error) => {
    console.warn("Local Line schema bootstrap skipped for /admin/orders:", error.message);
  });

  const pool = getPool();
  const search = String(req.query?.search || "").trim();
  const fulfillmentSite = String(req.query?.fulfillmentSite || "").trim();
  const vendor = String(req.query?.vendor || "").trim();
  const category = String(req.query?.category || "").trim();
  const status = String(req.query?.status || "").trim();
  const paymentStatus = String(req.query?.paymentStatus || "").trim();
  const month = String(req.query?.month || "").trim();
  const cycle = String(req.query?.cycle || "").trim();
  const orderType = String(req.query?.orderType || "product").trim();
  const requestedPageSize = parsePositiveInteger(req.query?.pageSize, PRICELIST_DEFAULT_PAGE_SIZE);
  const pageSize = Math.min(PRICELIST_MAX_PAGE_SIZE, Math.max(1, requestedPageSize));
  const requestedPage = parsePositiveInteger(req.query?.page, 1);
  const cycleSql = getOrderCycleSql("o");
  const fulfillmentStrategyIdSql = getFulfillmentStrategyIdSql("o");
  const fulfillmentTypeSql = getFulfillmentTypeSql("o");
  const fulfillmentStatusSql = getFulfillmentStatusSql("o");
  const fulfillmentDateSql = getFulfillmentDateSql("o");
  const pickupStartTimeSql = getPickupTimeSql("o", "pickup_start_time");
  const pickupEndTimeSql = getPickupTimeSql("o", "pickup_end_time");
  const fulfillmentSiteSql = getFulfillmentSiteNameSql("o", "ds");
  const membershipPurchaseOrderSql = getMembershipPurchaseOrderSql("o", "ds");
  let vendorId = null;
  if (vendor) {
    const [vendorLookupRows] = await pool.query(
      `
        SELECT id
        FROM vendors
        WHERE name = ?
        LIMIT 1
      `,
      [vendor]
    );
    vendorId = Number(vendorLookupRows?.[0]?.id);
    if (!Number.isFinite(vendorId) || vendorId <= 0) {
      vendorId = null;
    }
  }
  const whereClauses = [];
  const whereParams = [];
  const reportingOrderClauses = [];
  const reportingOrderParams = [];

  if (search) {
    whereClauses.push(
      "(" +
        "CAST(o.local_line_order_id AS CHAR) LIKE ? " +
        "OR COALESCE(o.customer_name, '') LIKE ? " +
        `OR ${fulfillmentSiteSql} LIKE ? ` +
        "OR COALESCE(o.price_list_name, '') LIKE ?" +
      ")"
    );
    const searchLike = `%${search}%`;
    whereParams.push(searchLike, searchLike, searchLike, searchLike);
  }
  if (fulfillmentSite) {
    reportingOrderClauses.push("COALESCE(r.fulfillment_name, '') = ?");
    reportingOrderParams.push(fulfillmentSite);
  }
  if (vendor) {
    if (Number.isFinite(vendorId) && vendorId > 0) {
      reportingOrderClauses.push("(COALESCE(r.vendor_name, '') = ? OR r.vendor_id = ?)");
      reportingOrderParams.push(vendor, vendorId);
    } else {
      reportingOrderClauses.push("COALESCE(r.vendor_name, '') = ?");
      reportingOrderParams.push(vendor);
    }
  }
  if (category) {
    reportingOrderClauses.push("COALESCE(r.category_name, '') = ?");
    reportingOrderParams.push(category);
  }
  if (status) {
    reportingOrderClauses.push("r.order_status = ?");
    reportingOrderParams.push(status);
  }
  if (paymentStatus) {
    reportingOrderClauses.push("r.payment_status = ?");
    reportingOrderParams.push(paymentStatus);
  }
  if (month) {
    reportingOrderClauses.push("COALESCE(r.fulfillment_month, '') = ?");
    reportingOrderParams.push(month);
  }
  if (cycle === "tuesday") {
    reportingOrderClauses.push("DAYOFWEEK(STR_TO_DATE(r.fulfillment_date, '%Y-%m-%d')) = 3");
  } else if (cycle === "fridaySaturday") {
    reportingOrderClauses.push("DAYOFWEEK(STR_TO_DATE(r.fulfillment_date, '%Y-%m-%d')) IN (6, 7)");
  }
  if (orderType === "membership") {
    reportingOrderClauses.push(
      "(LOWER(COALESCE(r.category_name, '')) = 'membership' OR LOWER(COALESCE(r.fulfillment_name, '')) LIKE '%membership purchase%')"
    );
  } else if (orderType !== "all") {
    reportingOrderClauses.push(
      "NOT (LOWER(COALESCE(r.category_name, '')) = 'membership' OR LOWER(COALESCE(r.fulfillment_name, '')) LIKE '%membership purchase%')"
    );
  }

  const reportingOrderWhereSql = reportingOrderClauses.length
    ? `WHERE ${reportingOrderClauses.join(" AND ")}`
    : "";
  const matchingReportingOrdersSql = reportingOrderClauses.length
    ? `
        SELECT DISTINCT r.local_line_order_id
        FROM local_line_order_reporting_entries r
        ${reportingOrderWhereSql}
      `
    : "";

  if (reportingOrderClauses.length) {
    whereClauses.push("o.local_line_order_id IN (" + matchingReportingOrdersSql + ")");
    whereParams.push(...reportingOrderParams);
  } else {
    if (fulfillmentSite) {
      whereClauses.push(`${fulfillmentSiteSql} = ?`);
      whereParams.push(fulfillmentSite);
    }
    if (vendor) {
      whereClauses.push(
        `EXISTS (
          SELECT 1
          FROM local_line_order_entries e
          WHERE e.local_line_order_id = o.local_line_order_id
            AND ${buildVendorEntryMatchSql({
              orderAlias: "o",
              entryAlias: "e",
              vendorName: vendor,
              vendorId
            })}
        )`
      );
      whereParams.push(vendor);
      if (Number.isFinite(vendorId) && vendorId > 0) {
        whereParams.push(vendorId, vendorId);
      }
    }
    if (category) {
      whereClauses.push(
        `EXISTS (
          SELECT 1
          FROM local_line_order_entries e
          WHERE e.local_line_order_id = o.local_line_order_id
            AND COALESCE(e.category_name, '') = ?
        )`
      );
      whereParams.push(category);
    }
    if (status) {
      whereClauses.push(buildOrdersStatusClause(status, "o"));
      if (status !== "OPEN") {
        whereParams.push(status);
      }
    }
    if (paymentStatus) {
      whereClauses.push(buildOrdersPaymentStatusClause(paymentStatus, "o"));
      if (paymentStatus !== "PAID") {
        whereParams.push(paymentStatus);
      }
    }
    if (month) {
      whereClauses.push(`DATE_FORMAT(${fulfillmentDateSql}, '%Y-%m') = ?`);
      whereParams.push(month);
    }
    if (cycle === "tuesday" || cycle === "fridaySaturday") {
      whereClauses.push(`${cycleSql.cycleType} = ?`);
      whereParams.push(cycle);
    }
    if (orderType === "membership") {
      whereClauses.push(membershipPurchaseOrderSql);
    } else if (orderType !== "all") {
      whereClauses.push(`NOT ${membershipPurchaseOrderSql}`);
    }
  }

  const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(" AND ")}` : "";
  const countSql = reportingOrderClauses.length
    ? `
        SELECT COUNT(*) AS totalRows
        FROM (${matchingReportingOrdersSql}) matched
      `
    : `
        SELECT COUNT(*) AS totalRows
        FROM local_line_orders o
        LEFT JOIN drop_sites ds
          ON ds.local_line_fulfillment_strategy_id = ${fulfillmentStrategyIdSql}
        ${whereSql}
      `;
  const [[countRow]] = await pool.query(
    countSql,
    reportingOrderClauses.length ? reportingOrderParams : whereParams
  );
  const totalRows = Number(countRow?.totalRows || 0);
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;

  const orderRowsSql = reportingOrderClauses.length
    ? `
        SELECT
          o.local_line_order_id AS localLineOrderId,
          o.created_at_remote AS createdAtRemote,
          o.updated_at_remote AS updatedAtRemote,
          o.opened_at_remote AS openedAtRemote,
          ${fulfillmentStrategyIdSql} AS fulfillmentStrategyId,
          ${fulfillmentSiteSql} AS fulfillmentStrategyName,
          ${fulfillmentTypeSql} AS fulfillmentType,
          ${fulfillmentStatusSql} AS fulfillmentStatus,
          ${fulfillmentDateSql} AS fulfillmentDate,
          ${pickupStartTimeSql} AS pickupStartTime,
          ${pickupEndTimeSql} AS pickupEndTime,
          o.customer_name AS customerName,
          o.status,
          o.payment_status AS paymentStatus,
          o.price_list_name AS priceListName,
          o.total,
          o.subtotal,
          o.tax,
          o.discount,
          o.product_count AS productCount,
          ${cycleSql.cycleType} AS cycleType,
          ${cycleSql.cycleLabel} AS cycleLabel,
          ${cycleSql.cycleStartDate} AS cycleStartDate
        FROM (${matchingReportingOrdersSql}) matched
        JOIN local_line_orders o
          ON o.local_line_order_id = matched.local_line_order_id
        LEFT JOIN drop_sites ds
          ON ds.local_line_fulfillment_strategy_id = ${fulfillmentStrategyIdSql}
        ORDER BY o.created_at_remote DESC, o.local_line_order_id DESC
        LIMIT ? OFFSET ?
      `
    : `
        SELECT
          o.local_line_order_id AS localLineOrderId,
          o.created_at_remote AS createdAtRemote,
          o.updated_at_remote AS updatedAtRemote,
          o.opened_at_remote AS openedAtRemote,
          ${fulfillmentStrategyIdSql} AS fulfillmentStrategyId,
          ${fulfillmentSiteSql} AS fulfillmentStrategyName,
          ${fulfillmentTypeSql} AS fulfillmentType,
          ${fulfillmentStatusSql} AS fulfillmentStatus,
          ${fulfillmentDateSql} AS fulfillmentDate,
          ${pickupStartTimeSql} AS pickupStartTime,
          ${pickupEndTimeSql} AS pickupEndTime,
          o.customer_name AS customerName,
          o.status,
          o.payment_status AS paymentStatus,
          o.price_list_name AS priceListName,
          o.total,
          o.subtotal,
          o.tax,
          o.discount,
          o.product_count AS productCount,
          ${cycleSql.cycleType} AS cycleType,
          ${cycleSql.cycleLabel} AS cycleLabel,
          ${cycleSql.cycleStartDate} AS cycleStartDate
        FROM local_line_orders o
        LEFT JOIN drop_sites ds
          ON ds.local_line_fulfillment_strategy_id = ${fulfillmentStrategyIdSql}
        ${whereSql}
        ORDER BY o.created_at_remote DESC, o.local_line_order_id DESC
        LIMIT ? OFFSET ?
      `;
  const [orderRows] = await pool.query(
    orderRowsSql,
    reportingOrderClauses.length
      ? [...reportingOrderParams, pageSize, offset]
      : [...whereParams, pageSize, offset]
  );

  const [siteRows] = await pool.query(
    `
      SELECT
        ${fulfillmentSiteSql} AS value,
        COUNT(*) AS orderCount
      FROM local_line_orders o
      LEFT JOIN drop_sites ds
        ON ds.local_line_fulfillment_strategy_id = ${fulfillmentStrategyIdSql}
      WHERE ${fulfillmentSiteSql} <> 'Unassigned'
      GROUP BY ${fulfillmentSiteSql}
      ORDER BY orderCount DESC, value ASC
    `
  );
  const [statusRows] = await pool.query(
    `
      SELECT DISTINCT status AS value
      FROM local_line_orders
      WHERE status IS NOT NULL
        AND TRIM(status) <> ''
      ORDER BY status ASC
    `
  );
  const [paymentStatusRows] = await pool.query(
    `
      SELECT DISTINCT payment_status AS value
      FROM local_line_orders
      WHERE payment_status IS NOT NULL
        AND TRIM(payment_status) <> ''
      ORDER BY payment_status ASC
    `
  );
  const [monthRows] = await pool.query(
    `
      SELECT DISTINCT DATE_FORMAT(${fulfillmentDateSql}, '%Y-%m') AS value
      FROM local_line_orders o
      LEFT JOIN drop_sites ds
        ON ds.local_line_fulfillment_strategy_id = ${fulfillmentStrategyIdSql}
      WHERE ${fulfillmentDateSql} IS NOT NULL
      ORDER BY value DESC
    `
  );
  const [vendorRows] = await pool.query(
    `
      SELECT DISTINCT vendor_name AS value
      FROM local_line_order_entries
      WHERE vendor_name IS NOT NULL
        AND TRIM(vendor_name) <> ''
      ORDER BY vendor_name ASC
    `
  );
  const [categoryRows] = await pool.query(
    `
      SELECT DISTINCT category_name AS value
      FROM local_line_order_entries
      WHERE category_name IS NOT NULL
        AND TRIM(category_name) <> ''
      ORDER BY category_name ASC
    `
  );

  const summarySql = reportingOrderClauses.length
    ? `
        SELECT
          COUNT(*) AS orderCount,
          COUNT(DISTINCT COALESCE(o.customer_id, 0), COALESCE(o.customer_name, '')) AS customerCount,
          COALESCE(SUM(o.total), 0) AS revenue,
          COALESCE(AVG(o.total), 0) AS averageOrderValue
        FROM (${matchingReportingOrdersSql}) matched
        JOIN local_line_orders o
          ON o.local_line_order_id = matched.local_line_order_id
      `
    : `
        SELECT
          COUNT(*) AS orderCount,
          COUNT(DISTINCT COALESCE(customer_id, 0), COALESCE(customer_name, '')) AS customerCount,
          COALESCE(SUM(total), 0) AS revenue,
          COALESCE(AVG(total), 0) AS averageOrderValue
        FROM local_line_orders o
        LEFT JOIN drop_sites ds
          ON ds.local_line_fulfillment_strategy_id = ${fulfillmentStrategyIdSql}
        ${whereSql}
      `;
  const [[summaryRow]] = await pool.query(
    summarySql,
    reportingOrderClauses.length ? reportingOrderParams : whereParams
  );

  let performanceMetrics;
  try {
    performanceMetrics = await buildExportReportingMetrics({
      pool,
      search,
      fulfillmentSite,
      vendor,
      category,
      status,
      paymentStatus,
      month,
      cycle,
      orderType
    });
  } catch (error) {
    if (!isMissingTableError(error, "local_line_order_reporting_entries")) {
      throw error;
    }
    performanceMetrics = await buildFilteredOrderMetrics({
      pool,
      whereSql,
      whereParams,
      vendor,
      vendorId,
      category
    });
  }

  const metricsMonth =
    month ||
    monthRows.map((row) => row.value).find(Boolean) ||
    "";

  return res.json({
    orders: orderRows,
    pagination: {
      page,
      pageSize,
      totalRows,
      totalPages
    },
    filters: {
      fulfillmentSites: siteRows.map((row) => row.value).filter(Boolean),
      vendors: vendorRows.map((row) => row.value).filter(Boolean),
      categories: categoryRows.map((row) => row.value).filter(Boolean),
      statuses: statusRows.map((row) => row.value).filter(Boolean),
      paymentStatuses: paymentStatusRows.map((row) => row.value).filter(Boolean),
      months: monthRows.map((row) => row.value).filter(Boolean),
      orderType
    },
    metrics: {
      overview: {
        orderCount: Number(summaryRow?.orderCount || 0),
        customerCount: Number(summaryRow?.customerCount || 0),
        revenue: Number(summaryRow?.revenue || 0),
        averageOrderValue: Number(summaryRow?.averageOrderValue || 0),
        vendorBaseAmount: Number(performanceMetrics.overview?.vendorBaseAmount || 0),
        retailAmount: Number(performanceMetrics.overview?.retailAmount || 0),
        averageMarkup: performanceMetrics.overview?.averageMarkup ?? null,
        lineCount: Number(performanceMetrics.overview?.lineCount || 0),
        unitCount: Number(performanceMetrics.overview?.unitCount || 0)
      },
      metricsMonth,
      monthlyTrend: performanceMetrics.monthlyTrend || [],
      weeklyTrend: performanceMetrics.weeklyTrend || [],
      topProducts: performanceMetrics.topProducts || []
    }
  });
});

router.get("/orders/:id", requireAdminPermission(ORDER_VIEW_ROLES), async (req, res) => {
  await ensureLocalLineSyncSchema().catch((error) => {
    console.warn("Local Line schema bootstrap skipped for /admin/orders/:id:", error.message);
  });

  const orderId = Number(req.params.id);
  if (!Number.isFinite(orderId)) {
    return res.status(400).json({ error: "Invalid order id" });
  }

  const pool = getPool();
  const [orderRows] = await pool.query(
    `
      SELECT
        o.*,
        ${getFulfillmentStrategyIdSql("o")} AS normalized_fulfillment_strategy_id,
        ${getFulfillmentTypeSql("o")} AS normalized_fulfillment_type,
        ${getFulfillmentStatusSql("o")} AS normalized_fulfillment_status,
        ${getFulfillmentDateSql("o")} AS normalized_fulfillment_date,
        ${getPickupTimeSql("o", "pickup_start_time")} AS normalized_pickup_start_time,
        ${getPickupTimeSql("o", "pickup_end_time")} AS normalized_pickup_end_time,
        ${getFulfillmentSiteNameSql("o", "ds")} AS normalized_fulfillment_strategy_name
      FROM local_line_orders
      o LEFT JOIN drop_sites ds
        ON ds.local_line_fulfillment_strategy_id = ${getFulfillmentStrategyIdSql("o")}
      WHERE local_line_order_id = ?
      LIMIT 1
    `,
    [orderId]
  );
  const order = orderRows[0] || null;
  if (!order) {
    return res.status(404).json({ error: "Order not found" });
  }

  const [entryRows] = await pool.query(
    `
      SELECT
        local_line_order_entry_id AS localLineOrderEntryId,
        product_id AS productId,
        product_name AS productName,
        package_name AS packageName,
        vendor_id AS vendorId,
        vendor_name AS vendorName,
        category_name AS categoryName,
        unit_quantity AS unitQuantity,
        inventory_quantity AS inventoryQuantity,
        price,
        total_price AS totalPrice,
        price_per_unit AS pricePerUnit,
        charge_type AS chargeType,
        track_type AS trackType,
        pack_weight AS packWeight,
        raw_json AS rawJson
      FROM local_line_order_entries
      WHERE local_line_order_id = ?
      ORDER BY vendor_name ASC, product_name ASC, local_line_order_entry_id ASC
    `,
    [orderId]
  );

  return res.json({
    order: {
      localLineOrderId: order.local_line_order_id,
      status: order.status,
      priceListId: order.price_list_id,
      priceListName: order.price_list_name,
      customerId: order.customer_id,
      customerName: order.customer_name,
      createdAtRemote: order.created_at_remote,
      updatedAtRemote: order.updated_at_remote,
      openedAtRemote: order.opened_at_remote,
      fulfillmentStrategyId: order.normalized_fulfillment_strategy_id,
      fulfillmentStrategyName: order.normalized_fulfillment_strategy_name,
      fulfillmentType: order.normalized_fulfillment_type,
      fulfillmentStatus: order.normalized_fulfillment_status,
      fulfillmentDate: order.normalized_fulfillment_date,
      pickupStartTime: order.normalized_pickup_start_time,
      pickupEndTime: order.normalized_pickup_end_time,
      paymentStatus: order.payment_status,
      subtotal: order.subtotal,
      tax: order.tax,
      total: order.total,
      discount: order.discount,
      productCount: order.product_count,
      rawJson: order.raw_json || null,
      lastSyncedAt: order.last_synced_at || null
    },
    entries: entryRows
  });
});

router.post("/localline/fulfillment-sync", requireAdminPermission(["dropsite_admin", "localline_pull"]), async (_req, res) => {
  if (!isLocalLineEnabled()) {
    return res.status(400).json({ error: "Local Line is not configured" });
  }

  await ensureLocalLineSyncSchema().catch((error) => {
    console.warn("Local Line schema bootstrap skipped for /admin/localline/fulfillment-sync:", error.message);
  });

    const result = await startLocalLinePullJob({
      datasetKey: "fulfillments",
    datasetLabel: "Local Line fulfillment sync",
    phases: LOCAL_LINE_FULFILLMENT_JOB_PHASES,
    run: ({ reportProgress }) => runLocalLineFulfillmentSync({ reportProgress })
  });

  return res.status(result.alreadyRunning ? 200 : 202).json(result);
});

router.post("/localline/orders-sync", requireAdminPermission("localline_pull"), async (req, res) => {
  if (!isLocalLineEnabled()) {
    return res.status(400).json({ error: "Local Line is not configured" });
  }

  await ensureLocalLineSyncSchema().catch((error) => {
    console.warn("Local Line schema bootstrap skipped for /admin/localline/orders-sync:", error.message);
  });

  const cutoffDate =
    toDateOrNull(req.body?.cutoffDate) || new Date("2026-01-01T00:00:00.000Z");

    const result = await startLocalLinePullJob({
      datasetKey: "orders",
    datasetLabel: "Local Line order sync",
    phases: LOCAL_LINE_ORDER_JOB_PHASES,
    run: ({ reportProgress }) =>
      runLocalLineOrdersSync({
        reportProgress,
        cutoffDate
      })
  });

  return res.status(result.alreadyRunning ? 200 : 202).json(result);
});

router.post("/localline/subscriptions-sync", requireAdminPermission("localline_pull"), async (_req, res) => {
  if (!isLocalLineEnabled()) {
    return res.status(400).json({ error: "Local Line is not configured" });
  }

  await ensureLocalLineSyncSchema().catch((error) => {
    console.warn("Local Line schema bootstrap skipped for /admin/localline/subscriptions-sync:", error.message);
  });

    const result = await startLocalLinePullJob({
      datasetKey: "subscriptions",
    datasetLabel: "Local Line subscriber sync",
    phases: LOCAL_LINE_SUBSCRIPTION_JOB_PHASES,
    run: ({ reportProgress }) => syncLocalLineSubscriberSnapshotCache({ reportProgress })
  });

  return res.status(result.alreadyRunning ? 200 : 202).json(result);
});

router.post("/localline/subscriptions-import-history", requireAdminPermission("localline_pull"), async (_req, res) => {
  await ensureLocalLineSyncSchema().catch((error) => {
    console.warn("Local Line schema bootstrap skipped for /admin/localline/subscriptions-import-history:", error.message);
  });

    const result = await startLocalLinePullJob({
      datasetKey: "subscriptions-history",
    datasetLabel: "Local Line subscriber history import",
    phases: LOCAL_LINE_SUBSCRIPTION_HISTORY_JOB_PHASES,
    run: ({ reportProgress }) => importLocalLineSubscriberHistory({ reportProgress })
  });

  return res.status(result.alreadyRunning ? 200 : 202).json(result);
});

router.post("/localline/push-dashboard", requireAdminPermission("localline_pull"), async (_req, res) => {
  await ensureLocalLineSyncSchema().catch((error) => {
    console.warn("Local Line schema bootstrap skipped for /admin/localline/push-dashboard:", error.message);
  });

    const result = await startLocalLinePullJob({
      datasetKey: "dashboard",
    datasetLabel: "Local Line dashboard publish",
    phases: LOCAL_LINE_DASHBOARD_JOB_PHASES,
    run: ({ reportProgress }) => publishLocalLineDashboard({ reportProgress })
  });

  return res.status(result.alreadyRunning ? 200 : 202).json(result);
});

router.get("/reviews", requireAdmin, async (_req, res) => {
  const db = getDb();
  const rows = await db.select().from(reviews);
  const userIds = [...new Set(rows.map((row) => row.userId).filter(Boolean))];
  const userRows = userIds.length
    ? await db.select().from(users).where(inArray(users.id, userIds))
    : [];
  const userMap = new Map(userRows.map((row) => [row.id, row.email]));

  res.json({
    reviews: rows.map((row) => ({
      ...row,
      userEmail: row.userId ? userMap.get(row.userId) || null : null
    }))
  });
});

router.get("/recipes", requireAdmin, async (_req, res) => {
  const db = getDb();
  const rows = await db.select().from(recipes);
  res.json({ recipes: rows });
});

router.post("/localline/audit", requireAdminPermission("localline_pull"), async (req, res) => {
  try {
    const limit = Number(req.body?.limit);
    const concurrency = Number(req.body?.concurrency);
    const includeInactive = Boolean(req.body?.includeInactive);
    const includePricelist = Boolean(req.body?.includePricelist);

    const { summary } = await runLocalLineAudit({
      killdeerEnvPath: includePricelist ? process.env.LOCALLINE_AUDIT_KILLDEER_ENV || undefined : undefined,
      includeInactive,
      skipPricelist: !includePricelist,
      limit: Number.isFinite(limit) ? limit : 20,
      concurrency: Number.isFinite(concurrency) ? concurrency : 5
    });

    res.json(summary);
  } catch (error) {
    console.error("LocalLine sync failed:", error);
    res.status(500).json({
      error: "Local Line sync failed",
      detail: error?.message || "Unknown error"
    });
  }
});

router.post("/localline/apply", requireAdminPermission("localline_pull"), async (req, res) => {
  try {
    const limit = Number(req.body?.limit);
    const concurrency = Number(req.body?.concurrency);
    const includeInactive = Boolean(req.body?.includeInactive);
    const selectedFixKeys = Array.isArray(req.body?.fixKeys)
      ? req.body.fixKeys
      : req.body?.fixKey
        ? [req.body.fixKey]
        : [];

    const { summary } = await runLocalLineAudit({
      killdeerEnvPath: process.env.LOCALLINE_AUDIT_KILLDEER_ENV || undefined,
      includeInactive,
      write: true,
      selectedFixKeys,
      limit: Number.isFinite(limit) ? limit : 20,
      concurrency: Number.isFinite(concurrency) ? concurrency : 5
    });

    res.json(summary);
  } catch (error) {
    console.error("LocalLine apply failed:", error);
    res.status(500).json({
      error: "Local Line apply failed",
      detail: error?.message || "Unknown error"
    });
  }
});

async function handleLocalLineFullSync(req, res) {
  try {
    await ensureLocalLineSyncSchema();
    const limit = Number(req.body?.limit);
    const concurrency = Number(req.body?.concurrency);
    const includePricelist = Boolean(req.body?.includePricelist);
    const forceFull = Boolean(req.body?.forceFull);

    const result = await startLocalLineFullSyncJob({
      killdeerEnvPath: includePricelist ? process.env.LOCALLINE_AUDIT_KILLDEER_ENV || undefined : undefined,
      skipPricelist: !includePricelist,
      forceFull,
      limit: Number.isFinite(limit) ? limit : null,
      concurrency: Number.isFinite(concurrency) ? concurrency : 6
    });

    res.status(result.alreadyRunning ? 200 : 202).json(result);
  } catch (error) {
    console.error("LocalLine full sync failed:", error);
    res.status(500).json({
      error: "Local Line full sync failed",
      detail: error?.message || "Unknown error"
    });
  }
}

router.post("/localline/full-sync", requireAdminPermission("localline_pull"), handleLocalLineFullSync);
router.post("/localline/cache-sync", requireAdminPermission("localline_pull"), handleLocalLineFullSync);
router.post("/localline/products-sync", requireAdminPermission("localline_pull"), handleLocalLineFullSync);
router.get("/localline/full-sync", requireAdmin, async (_req, res) => {
  const job = await getLatestLocalLineFullSyncJob();
  if (!job) {
    return res.status(404).json({ error: "No Local Line full sync job found" });
  }
  return res.json({ job });
});
router.get("/localline/full-sync/:jobId", requireAdmin, async (req, res) => {
  const job = await getLocalLineFullSyncJob(req.params.jobId);
  if (!job) {
    return res.status(404).json({ error: "Local Line full sync job not found" });
  }
  return res.json({ job });
});

router.post("/categories", requireAdminPermission("admin"), async (req, res) => {
  const db = getDb();
  const payload = req.body || {};
  await db.insert(categories).values({ name: payload.name });
  res.json({ ok: true });
});

router.post("/vendors", requireAdminPermission("admin"), async (req, res) => {
  const payload = req.body || {};
  const name = String(payload.name || "").trim();
  if (!name) {
    return res.status(400).json({ error: "Vendor name is required." });
  }

  const priceListMarkup = normalizeVendorMarkupInput(payload.priceListMarkup);
  const sourceMultiplier = normalizeVendorSourceMultiplierInput(payload.sourceMultiplier);
  const db = getDb();

  await db.insert(vendors).values({
    name,
    priceListMarkup: priceListMarkup ?? undefined,
    sourceMultiplier: sourceMultiplier ?? undefined,
    guestMarkup: priceListMarkup ?? undefined,
    memberMarkup: priceListMarkup ?? undefined
  });
  res.json({ ok: true });
});

router.put("/vendors/:id", requireAdminPermission("admin"), async (req, res) => {
  const id = Number(req.params.id);
  const payload = req.body || {};
  if (!Number.isFinite(id)) {
    return res.status(400).json({ error: "Invalid vendor id." });
  }

  const pool = getPool();
  const connection = await pool.getConnection();

  try {
    const [existingRows] = await connection.query(
      `
        SELECT
          id,
          name,
          price_list_markup AS priceListMarkup,
          source_multiplier AS sourceMultiplier,
          guest_markup AS guestMarkup,
          member_markup AS memberMarkup
        FROM vendors
        WHERE id = ?
        LIMIT 1
      `,
      [id]
    );
    const existing = existingRows[0] || null;
    if (!existing) {
      return res.status(404).json({ error: "Vendor not found." });
    }

    const nextName = String(payload.name ?? existing.name ?? "").trim();
    if (!nextName) {
      return res.status(400).json({ error: "Vendor name is required." });
    }

    const nextPriceListMarkup =
      typeof payload.priceListMarkup === "undefined"
        ? normalizeVendorMarkupInput(existing.priceListMarkup)
        : normalizeVendorMarkupInput(payload.priceListMarkup);
    const nextSourceMultiplier =
      typeof payload.sourceMultiplier === "undefined"
        ? normalizeVendorSourceMultiplierInput(existing.sourceMultiplier)
        : normalizeVendorSourceMultiplierInput(payload.sourceMultiplier);

    await connection.beginTransaction();
    await connection.query(
      `
        UPDATE vendors
        SET name = ?,
            price_list_markup = ?,
            source_multiplier = ?,
            guest_markup = ?,
            member_markup = ?
        WHERE id = ?
      `,
      [
        nextName,
        nextPriceListMarkup,
        nextSourceMultiplier,
        nextPriceListMarkup,
        nextPriceListMarkup,
        id
      ]
    );

    const syncedProfiles = await syncVendorPricingDefaultsForProducts(
      connection,
      { id, name: nextName },
      {
        priceListMarkup: nextPriceListMarkup,
        sourceMultiplier: nextSourceMultiplier
      }
    );

    await connection.commit();
    res.json({ ok: true, syncedProfiles });
  } catch (error) {
    await connection.rollback();
    res.status(500).json({ error: error?.message || "Unable to update vendor." });
  } finally {
    connection.release();
  }
});

router.post("/drop-sites", requireAdminPermission("dropsite_admin"), async (req, res) => {
  const db = getDb();
  const payload = req.body || {};
  await db.insert(dropSites).values({
    name: payload.name,
    address: payload.address,
    dayOfWeek: payload.dayOfWeek,
    openTime: payload.openTime,
    closeTime: payload.closeTime,
    active: payload.active ?? 1,
    createdAt: new Date(),
    updatedAt: new Date()
  });
  res.json({ ok: true });
});

router.put("/drop-sites/:id", requireAdminPermission("dropsite_admin"), async (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const payload = req.body || {};
  await db
    .update(dropSites)
    .set({
      name: payload.name ?? undefined,
      address: payload.address ?? undefined,
      dayOfWeek: payload.dayOfWeek ?? undefined,
      openTime: payload.openTime ?? undefined,
      closeTime: payload.closeTime ?? undefined,
      active: payload.active ?? undefined,
      updatedAt: new Date()
    })
    .where(eq(dropSites.id, id));
  res.json({ ok: true });
});

router.put("/reviews/:id", requireAdminPermission("member_admin"), async (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const payload = req.body || {};
  await db
    .update(reviews)
    .set({
      rating: payload.rating ?? undefined,
      title: payload.title ?? undefined,
      body: payload.body ?? undefined,
      status: payload.status ?? undefined,
      updatedAt: new Date()
    })
    .where(eq(reviews.id, id));
  res.json({ ok: true });
});

router.post("/products", requireAdminPermission(["inventory_admin", "pricing_admin", "pricing_editor", "membership_admin", "local_pricelist_admin"]), async (req, res) => {
  const pool = getPool();
  const payload = req.body || {};
  const connection = await pool.getConnection();

  try {
    await ensureLocalLineSyncSchema().catch((error) => {
      console.warn("Local Line schema bootstrap skipped for /admin/products POST:", error.message);
    });

    await connection.beginTransaction();
    const created = await createLocalProductRecord(connection, payload);
    if (Number.isFinite(Number(created.productRecord.vendorId))) {
      const [vendorRows] = await connection.query(
        "SELECT name FROM vendors WHERE id = ? LIMIT 1",
        [created.productRecord.vendorId]
      );
      const vendor = vendorRows[0] || null;
      if (isSourcePricingVendor(vendor)) {
        const pricingProfile = normalizePricingProfileInput(payload.pricingProfile || payload);
        validateSourcePricingProfile(pricingProfile);
        await upsertProductPricingProfileRecord(connection, created.productId, pricingProfile, {
          product: created.productRecord,
          vendor: vendorRows[0] || null
        });
      } else {
        await connection.query("INSERT INTO product_pricing_profiles (product_id,unit_of_measure,created_at,updated_at) VALUES (?,'each',UTC_TIMESTAMP(),UTC_TIMESTAMP())", [created.productId]);
      }
    }
    await connection.commit();

    const db = getDb();
    await upsertLocalOnlyProductMeta(db, created.productId, created.productRecord);

    res.json({
      ok: true,
      productId: created.productId
    });
  } catch (error) {
    await connection.rollback();
    res.status(400).json({ error: error?.message || "Unable to create product" });
  } finally {
    connection.release();
  }
});

router.post("/products/:id/duplicate", requireAdminPermission(["inventory_admin", "pricing_admin", "pricing_editor", "membership_admin", "local_pricelist_admin"]), async (req, res) => {
  const pool = getPool();
  const db = getDb();
  const sourceProductId = Number(req.params.id);
  if (!Number.isFinite(sourceProductId)) {
    return res.status(400).json({ error: "Invalid product id" });
  }

  const connection = await pool.getConnection();

  try {
    await ensureLocalLineSyncSchema().catch((error) => {
      console.warn("Local Line schema bootstrap skipped for /admin/products/:id/duplicate:", error.message);
    });

    if (req.body?.forPricing === true) await ensureEnterprisePricingSchema();
    await connection.beginTransaction();
    const created = await duplicateLocalProductRecord(connection, sourceProductId, { forPricing: req.body?.forPricing === true, user: req.admin });
    await connection.commit();

    await upsertLocalOnlyProductMeta(db, created.productId, created.productRecord);

    res.json({
      ok: true,
      productId: created.productId
    });
  } catch (error) {
    await connection.rollback();
    const status = error?.message === "Product not found" ? 404 : 400;
    res.status(status).json({ error: error?.message || "Unable to duplicate product" });
  } finally {
    connection.release();
  }
});

router.delete("/products/:id", requireAdminPermission(PRODUCT_DELETE_ROLES), async (req, res) => {
  const productId = Number(req.params.id);
  if (!Number.isSafeInteger(productId) || productId <= 0) {
    return res.status(400).json({ error: "Invalid product id" });
  }
  // Older callers omit this parameter. The Pricing editor sends the target shown
  // in its confirmation, using zero for an unlinked product.
  const expectedLink = req.query?.expectedLocalLineProductId;
  if (expectedLink !== undefined && (typeof expectedLink !== "string" ||
    !/^\d+$/.test(expectedLink) || !Number.isSafeInteger(Number(expectedLink)))) {
    return res.status(400).json({ error: "Invalid confirmed Local Line product id." });
  }

  try {
    await ensureLocalLineSyncSchema().catch((error) => {
      console.warn("Local Line schema bootstrap skipped for /admin/products/:id DELETE:", error.message);
    });

    const result = await withSyncLock("csa-store:scheduled-pricelist-releases", async connection => {
      let remoteConfirmed = false;
      await connection.beginTransaction();
      try {
        const { localLineProductId } = await loadProductDeleteContext(connection, productId);
        if (expectedLink !== undefined && Number(expectedLink) !== localLineProductId) {
          throw Object.assign(new Error("The Local Line link changed. Review the product and confirm deletion again."), { status: 409 });
        }
        if (localLineProductId > 0 && !hasAdminPermission(req.admin?.adminRoles || [], "localline_push")) {
          throw Object.assign(new Error("Deleting a Local Line-linked product requires Local Line Push permission."), { status: 403 });
        }
        // Check the local cleanup while it can still be rolled back, before
        // permanently changing a linked listing.
        await deleteProductRecord(connection, productId);
        if (localLineProductId > 0) {
          await deleteLocalLineProductById(localLineProductId);
          remoteConfirmed = true;
        }
        await connection.commit();
        return { ok: true, productId, remoteDeleted: remoteConfirmed, localLineProductId: localLineProductId || null };
      } catch (error) {
        await connection.rollback().catch(() => {});
        if (remoteConfirmed) {
          throw Object.assign(new Error("Local Line deletion was confirmed, but local cleanup could not be confirmed. Refresh the product list and retry if the product is still listed.", { cause: error }), { status: 500 });
        }
        throw error;
      }
    });
    return res.json(result);
  } catch (error) {
    const status = error.status || (error?.message === "Product not found" ? 404 : 400);
    return res.status(status).json({ error: error?.message || "Unable to delete product" });
  }
});

router.put("/products/:id", requireAdminPermission(["inventory_admin", "pricing_admin", "pricing_editor", "membership_admin", "local_pricelist_admin"]), async (req, res) => {
  const db = getDb();
  const pool = getPool();
  const id = Number(req.params.id);
  const updates = req.body || {};
  const existingRows = await db.select().from(products).where(eq(products.id, id));
  const existing = existingRows[0] || null;

  if (!existing) {
    return res.status(404).json({ error: "Product not found" });
  }

  let vendor;
  try { vendor = await validateVendorAssignment(pool, Object.hasOwn(updates, "vendorId") ? updates.vendorId : existing.vendorId); }
  catch (error) { return res.status(error.status || 500).json({ error: error.message }); }

  let basketFlags;
  try { basketFlags = productBasketFlags(updates, vendor.name, existing); }
  catch(error) { return res.status(error.status || 400).json({error:error.message}); }
  const savingBasketFlags = BASKET_FLAG_KEYS.some(k => Object.hasOwn(updates,k));
  const changingBasketFlags = BASKET_FLAG_KEYS.some(k => Boolean(existing[k]) !== basketFlags[k]);
  if (changingBasketFlags && (!updates.expectedBasketEligibility || BASKET_FLAG_KEYS.some(k => updates.expectedBasketEligibility[k] !== Boolean(existing[k])))) {
    return res.status(409).json({error:'Basket exclusions changed. Refresh the product before saving.'});
  }
  const nextName = updates.name ?? existing.name ?? null;
  const nextDescription = updates.description ?? existing.description ?? null;
  const nextVisible = updates.visible ?? existing.visible ?? null;
  const nextTrackInventory = updates.trackInventory ?? existing.trackInventory ?? null;
  const nextInventory = updates.inventory ?? existing.inventory ?? null;

  const [basketSave] = await db
    .update(products)
    .set({
      ...Object.fromEntries(BASKET_FLAG_KEYS.filter(k => Object.hasOwn(updates, k)).map(k=>[k,Number(basketFlags[k])])),
      name: updates.name ?? undefined,
      description: updates.description ?? undefined,
      visible: updates.visible ?? undefined,
      trackInventory: updates.trackInventory ?? undefined,
      inventory: updates.inventory ?? undefined,
      categoryId: updates.categoryId,
      vendorId: Object.hasOwn(updates, "vendorId") ? Number(vendor.id) : undefined,
      thumbnailUrl: updates.thumbnailUrl ?? undefined
    })
    .where(savingBasketFlags ? and(eq(products.id, id), eq(products.excludeFromGuest, Number(existing.excludeFromGuest)), eq(products.excludeFromSnap, Number(existing.excludeFromSnap))) : eq(products.id, id));
  if (savingBasketFlags && !basketSave.affectedRows) return res.status(409).json({error:"Basket exclusions changed. Refresh the product before saving."});

  const remoteRelevantChanged = changingBasketFlags ||
    String(nextName ?? "") !== String(existing.name ?? "") ||
    String(nextDescription ?? "") !== String(existing.description ?? "") ||
    Number(nextVisible ?? 0) !== Number(existing.visible ?? 0) ||
    Number(nextTrackInventory ?? 0) !== Number(existing.trackInventory ?? 0) ||
    Number(nextInventory ?? 0) !== Number(existing.inventory ?? 0) ||
    (updates.vendorId !== undefined && Number(updates.vendorId) !== Number(existing.vendorId)) ||
    (updates.categoryId !== undefined && Number(updates.categoryId) !== Number(existing.categoryId));

  if (remoteRelevantChanged) {
    await markProductRemoteSyncPending(
      pool,
      id,
      "Local product details updated. Apply to remote store pending."
    );
  }

  res.json({ ok: true });
});

router.put("/products/:id/package-names", requireAdminPermission(["pricing_admin", "pricing_editor", "local_pricelist_admin"]), async (req, res) => {
  const productId = Number(req.params.id);
  const changes = req.body?.packages;
  if (!Number.isSafeInteger(productId) || productId <= 0 || !Array.isArray(changes) || !changes.length) {
    return res.status(400).json({ error: "A product and at least one package name are required." });
  }
  const names = new Map();
  for (const change of changes) {
    const { packageId, name: rawName, expectedName } = change ?? {};
    if (!Number.isSafeInteger(packageId) || packageId <= 0 || names.has(packageId) ||
      (expectedName !== null && typeof expectedName !== "string")) {
      return res.status(400).json({ error: "Each package needs a unique ID and its original name." });
    }
    const name = typeof rawName === "string" ? rawName.trim() : "";
    if (!name || [...name].length > 255) {
      return res.status(400).json({ error: "Enter a package name of 1 to 255 characters." });
    }
    names.set(packageId, { name, expectedName });
  }

  let connection;
  try {
    connection = await getPool().getConnection();
    await connection.beginTransaction();
    const [[product]] = await connection.query("SELECT vendor_id AS vendorId, is_deleted AS isDeleted FROM products WHERE id = ? FOR UPDATE", [productId]);
    if (!product || product.isDeleted) throw Object.assign(new Error("Product not found."), { status: 404 });
    await validateVendorAssignment(connection, product.vendorId);
    const [currentPackages] = await connection.query(
      "SELECT id, name FROM packages WHERE product_id = ? AND id IN (?) ORDER BY id FOR UPDATE", [productId, [...names.keys()]]
    );
    if (currentPackages.length !== names.size) throw Object.assign(new Error("A package is no longer on this product. Reopen the product and try again."), { status: 409 });
    const saved = [];
    for (const current of currentPackages) {
      const { name, expectedName } = names.get(current.id);
      if (current.name !== name) {
        if (current.name !== expectedName) throw Object.assign(new Error("A package name changed since you opened this product. Reopen it to review the current names."), { status: 409 });
        await connection.query("UPDATE packages SET name = ? WHERE id = ? AND product_id = ?", [name, current.id, productId]);
      }
      saved.push({ packageId: current.id, name });
    }
    await connection.commit();
    return res.json({ packages: saved });
  } catch (error) {
    await connection?.rollback().catch(() => {});
    return res.status(error.status || 500).json({ error: error.message });
  } finally {
    connection?.release();
  }
});

router.put('/products/:id/customer-prices', requireAdminPermission(['pricing_admin', 'local_pricelist_admin']), async (req, res) => {
  try {
    await assertLegacyPricingPublicationAllowed([Number(req.params.id)]);
    await ensureProductPricingSchema();
    return res.json(await saveCustomerPriceOverrides(getPool(), Number(req.params.id), req.body?.customerPriceOverrides));
  } catch (error) {
    return res.status(error.status || 500).json({ error: error.message || 'Unable to save customer prices.' });
  }
});

router.put("/products/:id/markup", requireAdminPermission(["pricing_admin", "local_pricelist_admin"]), async (req, res) => {
  try {
    await assertLegacyPricingPublicationAllowed([Number(req.params.id)]);
    await ensureProductPricingSchema();
    return res.json(await saveProductMarkupOverride(getPool(), Number(req.params.id), req.body?.markupOverride));
  } catch (error) {
    return res.status(error.status || 500).json({ error: error.message || "Unable to save product markup." });
  }
});

router.put("/products/:id/pricing-profile", requireAdminPermission(["pricing_admin", "local_pricelist_admin"]), async (req, res) => {
  const pool = getPool();
  const productId = Number(req.params.id);
  if (!Number.isFinite(productId)) {
    return res.status(400).json({ error: "Invalid product id" });
  }
  try { await assertLegacyPricingPublicationAllowed([productId]); }
  catch (error) { return res.status(error.status || 409).json({ error: error.message }); }

  const connection = await pool.getConnection();
  try {
    const [productRows] = await connection.query(
      "SELECT id, name, vendor_id AS vendorId FROM products WHERE id = ? LIMIT 1",
      [productId]
    );
    const product = productRows[0];
    if (!product) {
      return res.status(404).json({ error: "Product not found" });
    }

    const vendor = await validateVendorAssignment(connection, product.vendorId);
    if (!isSourcePricingVendor(vendor)) {
      return res.json({ ok: true, skipped: true });
    }

    const pricingProfile = normalizePricingProfileInput(req.body || {});
    validateSourcePricingProfile(pricingProfile);
    await upsertProductPricingProfileRecord(connection, productId, pricingProfile, {
      product,
      vendor
    });
    return res.json({ ok: true });
  } catch (error) {
    return res.status(400).json({ error: error?.message || "Unable to update pricing profile" });
  } finally {
    connection.release();
  }
});

router.post("/products/:id/push-to-localline", requireAdminPermission("localline_push"), async (req, res) => {
  const db = getDb();
  const productId = Number(req.params.id);
  if (!Number.isFinite(productId)) {
    return res.status(400).json({ error: "Invalid product id" });
  }
  try { await assertLegacyPricingPublicationAllowed([productId]); }
  catch (error) { return res.status(error.status || 409).json({ error: error.message }); }

  await ensureLocalLineSyncSchema().catch((error) => {
    console.warn("Local Line schema bootstrap skipped for /admin/products/:id/push-to-localline:", error.message);
  });

  try {
    const result = await createLocalLineProductFromStoreProduct(db, productId);
    const message = result.alreadyLinked
      ? `Updated Local Line product ${result.localLineProductId}.`
      : `Created Local Line product ${result.localLineProductId}.`;
    const syncValues = { remoteSyncStatus: "applied", remoteSyncMessage: message, remoteSyncedAt: new Date() };
    await db.insert(productPricingProfiles).values({ productId, ...syncValues })
      .onDuplicateKeyUpdate({ set: syncValues });
    return res.json({
      ok: true,
      alreadyLinked: Boolean(result.alreadyLinked),
      localLineProductId: result.localLineProductId,
      message
    });
  } catch (error) {
    const syncValues = { remoteSyncStatus: "failed", remoteSyncMessage: error?.message || "Unable to push product to Local Line" };
    await db.insert(productPricingProfiles).values({ productId, ...syncValues })
      .onDuplicateKeyUpdate({ set: syncValues }).catch((statusError) => {
      console.error("Unable to record Local Line push failure:", statusError.message);
    });
    return res.status(400).json({ error: error?.message || "Unable to push product to Local Line" });
  }
});

router.post("/products/bulk-update", requireAdminPermission(["inventory_admin", "pricing_admin", "membership_admin", "local_pricelist_admin"]), async (req, res) => {
  const db = getDb();
  const updates = Array.isArray(req.body?.updates) ? req.body.updates : [];
  const syncPricingProfileSale = Boolean(req.body?.syncPricingProfileSale);
  // This endpoint is a local editor, never a publication authority.
  if (req.body?.applyRemote === true || updates.some(update => Object.hasOwn(update.changes || {}, 'forcePriceSync'))) {
    return res.status(400).json({ error: 'Save locally, then review and publish through Product Sync. Use Inventory for Full Farm stock changes.' });
  }
  const queueRemoteSync = Boolean(req.body?.queueRemoteSync);
  const results = [];

  for (const update of updates) {
    const productId = Number(update.productId);
    const changes = update.changes || {};
    if (!Number.isFinite(productId)) {
      results.push({ productId, databaseUpdate: false, localLineUpdate: null, localLinePriceUpdate: null });
      continue;
    }

    try {
      await validateSavedProductVendor(getPool(), productId);
      if (Object.hasOwn(changes, 'onSale') || Object.hasOwn(changes, 'saleDiscount')) {
        const [profile] = await db.select().from(productPricingProfiles).where(eq(productPricingProfiles.productId, productId));
        assertProductWideSaleAllowed(profile, changes);
      }
      await db
        .update(products)
        .set({
          visible: changes.visible ?? undefined,
          trackInventory: changes.trackInventory ?? undefined,
          inventory: changes.inventory ?? undefined,
          updatedAt: new Date()
        })
        .where(eq(products.id, productId));

      const existingSale = await db
        .select()
        .from(productSales)
        .where(eq(productSales.productId, productId));

      const salePayload = {
        productId,
        onSale: changes.onSale ?? existingSale[0]?.onSale ?? 0,
        saleDiscount: Object.hasOwn(changes, 'saleDiscount') ? changes.saleDiscount : existingSale[0]?.saleDiscount ?? null,
        updatedAt: new Date()
      };

      const existingOnSale = existingSale.length ? Number(existingSale[0].onSale || 0) : 0;
      const nextOnSale = Number(salePayload.onSale || 0);
      const existingSaleDiscount =
        existingSale.length && existingSale[0].saleDiscount !== null && typeof existingSale[0].saleDiscount !== "undefined"
          ? Number(existingSale[0].saleDiscount)
          : null;
      const nextSaleDiscount =
        salePayload.saleDiscount === null || typeof salePayload.saleDiscount === "undefined"
          ? null
          : Number(salePayload.saleDiscount);
      const saleChanged =
        !existingSale.length ||
        existingOnSale !== nextOnSale ||
        (
          existingSaleDiscount === null || nextSaleDiscount === null
            ? existingSaleDiscount !== nextSaleDiscount
            : Number(existingSaleDiscount.toFixed(4)) !== Number(nextSaleDiscount.toFixed(4))
        );

      if (saleChanged && existingSale.length) {
        await db
          .update(productSales)
          .set(salePayload)
          .where(eq(productSales.productId, productId));
      } else if (saleChanged) {
        await db.insert(productSales).values(salePayload);
      }

      const localInventoryChanged =
        typeof changes.visible !== "undefined" ||
        typeof changes.trackInventory !== "undefined" ||
        typeof changes.inventory !== "undefined";
      const shouldQueueRemoteSync = queueRemoteSync && (localInventoryChanged || saleChanged);

      if (syncPricingProfileSale || shouldQueueRemoteSync) {
        const existingProfile = await db
          .select()
          .from(productPricingProfiles)
          .where(eq(productPricingProfiles.productId, productId));
        const existingProfileRow = existingProfile[0] || null;
        const existingProfileOnSale =
          existingProfileRow &&
          existingProfileRow.onSale !== null &&
          typeof existingProfileRow.onSale !== "undefined"
            ? Number(existingProfileRow.onSale || 0)
            : null;
        const existingProfileSaleDiscount =
          existingProfileRow &&
          existingProfileRow.saleDiscount !== null &&
          typeof existingProfileRow.saleDiscount !== "undefined"
            ? Number(existingProfileRow.saleDiscount)
            : null;
        const profileSaleChanged =
          syncPricingProfileSale &&
          (
            !existingProfileRow ||
            existingProfileOnSale !== nextOnSale ||
            (
              existingProfileSaleDiscount === null || nextSaleDiscount === null
                ? existingProfileSaleDiscount !== nextSaleDiscount
                : Number(existingProfileSaleDiscount.toFixed(4)) !== Number(nextSaleDiscount.toFixed(4))
            )
          );
        const shouldMarkSaleRemoteSyncPending =
          syncPricingProfileSale && (saleChanged || profileSaleChanged);

        const profileUpdatePayload = {
          remoteSyncStatus: shouldQueueRemoteSync ? "pending" : undefined,
          remoteSyncMessage: shouldQueueRemoteSync
            ? "Local changes updated. Apply to remote store pending."
            : undefined,
          updatedAt: shouldQueueRemoteSync || saleChanged || profileSaleChanged ? new Date() : undefined
        };

        if (shouldMarkSaleRemoteSyncPending) {
          profileUpdatePayload.onSale = nextOnSale;
          profileUpdatePayload.saleDiscount = nextSaleDiscount;
          profileUpdatePayload.priceChangedAt = new Date();
          if (!shouldQueueRemoteSync) {
            profileUpdatePayload.remoteSyncStatus = "pending";
            profileUpdatePayload.remoteSyncMessage = "Local sale updated. Apply to remote store pending.";
            profileUpdatePayload.updatedAt = new Date();
          }
        }

        const profileValues = Object.fromEntries(
          Object.entries(profileUpdatePayload).filter(([, value]) => typeof value !== "undefined")
        );

        if (existingProfile.length && Object.keys(profileValues).length) {
          await db
            .update(productPricingProfiles)
            .set(profileValues)
            .where(eq(productPricingProfiles.productId, productId));
        } else if (!existingProfile.length && Object.keys(profileValues).length) {
          await db.insert(productPricingProfiles).values({
            productId,
            ...profileValues,
            createdAt: profileValues.updatedAt || new Date()
          });
        }
      }

      let localLineUpdate = null;
      let localLinePriceUpdate = null;


      results.push({
        productId,
        databaseUpdate: true,
        localLineUpdate,
        localLinePriceUpdate
      });
    } catch (err) {
      console.error("Bulk update error:", err);
      results.push({
        productId,
        databaseUpdate: false,
        localLineUpdate: null,
        localLinePriceUpdate: null,
        message: err.message
      });
    }
  }

  res.json({ results });
});

router.put("/packages/:id", requireAdminPermission(["pricing_admin", "membership_admin", "local_pricelist_admin"]), async (req, res) => {
  const db = getDb();
  const pool = getPool();
  const id = Number(req.params.id);
  const updates = req.body || {};
  const existingRows = await db.select().from(packages).where(eq(packages.id, id));
  const existing = existingRows[0] || null;

  if (!existing) {
    return res.status(404).json({ error: "Package not found" });
  }
  if (["price", "unit", "numOfItems"].some(field => Object.hasOwn(updates, field))) {
    try { await assertLegacyPricingPublicationAllowed([Number(existing.productId)]); }
    catch (error) { return res.status(error.status || 409).json({ error: error.message }); }
  }

  try { await validateSavedProductVendor(pool, existing.productId); }
  catch (error) { return res.status(error.status || 500).json({ error: error.message }); }

  const nextName = updates.name ?? existing.name ?? null;
  const nextPrice = updates.price ?? existing.price ?? null;
  const nextPackageCode = updates.packageCode ?? existing.packageCode ?? null;
  const nextUnit = updates.unit ?? existing.unit ?? null;
  const nextNumOfItems = updates.numOfItems ?? existing.numOfItems ?? null;
  const nextTrackType = updates.trackType ?? existing.trackType ?? null;
  const nextChargeType = updates.chargeType ?? existing.chargeType ?? null;
  const nextInventory = updates.inventory ?? existing.inventory ?? null;
  const nextVisible = updates.visible ?? existing.visible ?? null;
  const nextTrackInventory = updates.trackInventory ?? existing.trackInventory ?? null;

  await db
    .update(packages)
    .set({
      name: updates.name ?? undefined,
      price: updates.price ?? undefined,
      packageCode: updates.packageCode ?? undefined,
      unit: updates.unit ?? undefined,
      numOfItems: updates.numOfItems ?? undefined,
      trackType: updates.trackType ?? undefined,
      chargeType: updates.chargeType ?? undefined,
      inventory: updates.inventory ?? undefined,
      visible: updates.visible ?? undefined,
      trackInventory: updates.trackInventory ?? undefined
    })
    .where(eq(packages.id, id));

  const remoteRelevantChanged =
    String(nextName ?? "") !== String(existing.name ?? "") ||
    Number(nextPrice ?? 0) !== Number(existing.price ?? 0) ||
    String(nextPackageCode ?? "") !== String(existing.packageCode ?? "") ||
    String(nextUnit ?? "") !== String(existing.unit ?? "") ||
    Number(nextNumOfItems ?? 0) !== Number(existing.numOfItems ?? 0) ||
    String(nextTrackType ?? "") !== String(existing.trackType ?? "") ||
    String(nextChargeType ?? "") !== String(existing.chargeType ?? "") ||
    Number(nextInventory ?? 0) !== Number(existing.inventory ?? 0) ||
    Number(nextVisible ?? 0) !== Number(existing.visible ?? 0) ||
    Number(nextTrackInventory ?? 0) !== Number(existing.trackInventory ?? 0);

  if (remoteRelevantChanged) {
    await markProductRemoteSyncPending(
      pool,
      Number(existing.productId),
      "Local package details updated. Apply to remote store pending."
    );
  }

  res.json({ ok: true });
});

router.post("/products/:id/images", requireAdminPermission(["inventory_admin", "pricing_admin", "pricing_editor", "local_pricelist_admin"]), upload.single("image"), async (req, res) => {
  const db = getDb();
  const productId = Number(req.params.id);
  if (!req.file) {
    return res.status(400).json({ error: "Missing image file" });
  }

  try { await validateSavedProductVendor(getPool(), productId); }
  catch (error) { return res.status(error.status || 500).json({ error: error.message }); }

  if (!hasSpacesUploadConfig()) {
    return res.status(500).json({
      error: "Spaces not configured",
      detail: "Set DO_SPACES_BUCKET, DO_SPACES_ENDPOINT, DO_SPACES_KEY, and DO_SPACES_SECRET."
    });
  }

  try {
    await ensureLocalLineSyncSchema().catch((error) => {
      console.warn("Local Line schema bootstrap skipped for /admin/products/:id/images:", error.message);
    });

    // Finish decoding both images before uploading anything to Spaces.
    const { buffer, metadata, thumbnailBuffer, normalized } = await prepareProductImageUpload(req.file.buffer);
    const ext = req.file.originalname.split(".").pop() || "jpg";
    const safeExt = normalized ? "jpg" : ext.toLowerCase();
    const mimeType = normalized ? "image/jpeg" : req.file.mimetype || "image/jpeg";
    const baseName = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const key = `products/${productId}/${baseName}.${safeExt}`;
    const thumbKey = `products/${productId}/${baseName}.thumbnail.jpg`;
    const contentHash = crypto.createHash("sha256").update(buffer).digest("hex");

    await getSpacesClient().send(
      new PutObjectCommand({
        Bucket: process.env.DO_SPACES_BUCKET,
        Key: key,
        Body: buffer,
        ACL: "public-read",
        ContentType: mimeType,
        CacheControl: "public, max-age=31536000, immutable"
      })
    );

    await getSpacesClient().send(
      new PutObjectCommand({
        Bucket: process.env.DO_SPACES_BUCKET,
        Key: thumbKey,
        Body: thumbnailBuffer,
        ACL: "public-read",
        ContentType: "image/jpeg",
        CacheControl: "public, max-age=31536000, immutable"
      })
    );

    const url = buildPublicUrl(key);
    const thumbnailUrl = buildPublicUrl(thumbKey);
    const urlHash = url.length ? String(url).slice(-64) : String(Date.now());
    const thumbHash = thumbnailUrl.length ? String(thumbnailUrl).slice(-64) : String(Date.now() + 1);
    const existingMediaRows = await db
      .select()
      .from(productMedia)
      .where(eq(productMedia.productId, productId))
      .catch((error) => {
        if (isMissingTableError(error, "product_media")) return [];
        throw error;
      });
    const nextSortOrder = existingMediaRows.length
      ? Math.max(...existingMediaRows.map((row) => Number(row.sortOrder) || 0)) + 1
      : 0;
    const now = new Date();
    const isPrimaryImage = nextSortOrder === 0;

    await db.insert(productImages).values([
      { productId, url, urlHash },
      { productId, url: thumbnailUrl, urlHash: thumbHash }
    ]);
    await db.insert(productMedia).values({
      productId,
      source: "local-upload",
      sourceMediaId: null,
      sourceUrl: url,
      remoteUrl: url,
      storageKey: key,
      publicUrl: url,
      thumbnailUrl,
      sortOrder: nextSortOrder,
      isPrimary: isPrimaryImage ? 1 : 0,
      altText: null,
      contentHash,
      width: metadata.width || null,
      height: metadata.height || null,
      mimeType,
      fetchedAt: now,
      createdAt: now,
      updatedAt: now,
      lastSyncedAt: null
    }).catch((error) => {
      if (isMissingTableError(error, "product_media")) return null;
      throw error;
    });

    if (isPrimaryImage) {
      await db
        .update(products)
        .set({
          thumbnailUrl,
          updatedAt: now
        })
        .where(eq(products.id, productId));
    }

    await markProductRemoteSyncPending(
      getPool(),
      productId,
      "Local images updated. Apply to remote store pending."
    );

    res.json({ ok: true, url, thumbnailUrl });
  } catch (error) {
    console.error("Product image upload failed:", error);
    res.status(error.status || 500).json({
      error: "Image upload failed",
      detail: error?.message || "Unable to upload image to Spaces."
    });
  }
});

router.post("/products/:id/images/delete", requireAdminPermission(["inventory_admin", "pricing_admin", "pricing_editor", "local_pricelist_admin"]), async (req, res) => {
  const db = getDb();
  const productId = Number(req.params.id);
  const url = toNullableString(req.body?.url);
  const thumbnailUrl = toNullableString(req.body?.thumbnailUrl);

  if (!Number.isFinite(productId)) {
    return res.status(400).json({ error: "Invalid product id" });
  }

  if (!url && !thumbnailUrl) {
    return res.status(400).json({ error: "Image URL is required" });
  }

  try { await validateSavedProductVendor(getPool(), productId); }
  catch (error) { return res.status(error.status || 500).json({ error: error.message }); }

  await ensureLocalLineSyncSchema().catch((error) => {
    console.warn("Local Line schema bootstrap skipped for /admin/products/:id/images/delete:", error.message);
  });

  try {
    const candidateUrls = [...new Set([url, thumbnailUrl].filter(Boolean))];
    const existingImageRows = await db
      .select()
      .from(productImages)
      .where(eq(productImages.productId, productId));
    const existingMediaRows = await db
      .select()
      .from(productMedia)
      .where(eq(productMedia.productId, productId))
      .catch((error) => {
        if (isMissingTableError(error, "product_media")) return [];
        throw error;
      });

    const matchingMediaRows = existingMediaRows.filter((row) =>
      candidateUrls.some((candidateUrl) =>
        [
          row.publicUrl,
          row.thumbnailUrl,
          row.remoteUrl,
          row.sourceUrl
        ].includes(candidateUrl)
      )
    );
    const matchingMediaIds = matchingMediaRows
      .map((row) => Number(row.id))
      .filter((value) => Number.isFinite(value));
    const urlsToDelete = new Set(candidateUrls);
    matchingMediaRows.forEach((row) => {
      [row.publicUrl, row.thumbnailUrl].filter(Boolean).forEach((value) => urlsToDelete.add(value));
    });

    const matchingImageUrls = existingImageRows
      .map((row) => row.url)
      .filter((rowUrl) => urlsToDelete.has(rowUrl));

    if (matchingMediaIds.length) {
      await db.delete(productMedia).where(inArray(productMedia.id, matchingMediaIds));
    }

    if (matchingImageUrls.length) {
      await db
        .delete(productImages)
        .where(and(eq(productImages.productId, productId), inArray(productImages.url, matchingImageUrls)));
    }

    if (!matchingMediaIds.length && !matchingImageUrls.length) {
      return res.status(404).json({ error: "Image not found" });
    }

    if (hasSpacesUploadConfig()) {
      const keysToDelete = new Set();
      matchingMediaRows.forEach((row) => {
        if (row.storageKey) keysToDelete.add(row.storageKey);
        const thumbKey = extractSpacesKeyFromPublicUrl(row.thumbnailUrl);
        if (thumbKey) keysToDelete.add(thumbKey);
      });
      candidateUrls.forEach((candidateUrl) => {
        const derivedKey = extractSpacesKeyFromPublicUrl(candidateUrl);
        if (derivedKey) keysToDelete.add(derivedKey);
      });

      await Promise.all(
        [...keysToDelete].map((key) =>
          getSpacesClient()
            .send(
              new DeleteObjectCommand({
                Bucket: process.env.DO_SPACES_BUCKET,
                Key: key
              })
            )
            .catch((error) => {
              console.warn(`Image asset delete skipped for ${key}:`, error.message);
            })
        )
      );
    }

    const remainingMediaRows = await db
      .select()
      .from(productMedia)
      .where(eq(productMedia.productId, productId))
      .catch((error) => {
        if (isMissingTableError(error, "product_media")) return [];
        throw error;
      });
    const now = new Date();
    let nextThumbnailUrl = null;

    if (remainingMediaRows.length) {
      const sortedMediaRows = remainingMediaRows
        .slice()
        .sort((left, right) => {
          const primaryDelta = Number(right.isPrimary || 0) - Number(left.isPrimary || 0);
          if (primaryDelta !== 0) return primaryDelta;
          return Number(left.sortOrder || 0) - Number(right.sortOrder || 0);
        });
      const primaryRow = sortedMediaRows[0];
      await db
        .update(productMedia)
        .set({ isPrimary: 0 })
        .where(eq(productMedia.productId, productId));
      await db
        .update(productMedia)
        .set({ isPrimary: 1, updatedAt: now })
        .where(eq(productMedia.id, primaryRow.id));
      nextThumbnailUrl =
        primaryRow.thumbnailUrl ||
        primaryRow.publicUrl ||
        primaryRow.remoteUrl ||
        primaryRow.sourceUrl ||
        null;
    } else {
      const remainingImageRows = await db
        .select()
        .from(productImages)
        .where(eq(productImages.productId, productId));
      nextThumbnailUrl =
        remainingImageRows.find((row) => /(?:^|\/)[^/]+\.thumbnail\.(jpg|jpeg|png|webp)$/i.test(row.url || ""))?.url ||
        remainingImageRows[0]?.url ||
        null;
    }

    await db
      .update(products)
      .set({
        thumbnailUrl: nextThumbnailUrl,
        updatedAt: now
      })
      .where(eq(products.id, productId));

    await markProductRemoteSyncPending(
      getPool(),
      productId,
      "Local images updated. Apply to remote store pending."
    );

    return res.json({ ok: true });
  } catch (error) {
    console.error("Product image delete failed:", error);
    return res.status(500).json({
      error: "Image delete failed",
      detail: error?.message || "Unable to delete product image."
    });
  }
});

router.post("/recipes", requireAdminPermission("admin"), async (req, res) => {
  const db = getDb();
  const payload = req.body || {};
  await db.insert(recipes).values({
    title: payload.title,
    note: payload.note,
    imageUrl: payload.imageUrl,
    ingredientsJson: JSON.stringify(payload.ingredients || []),
    stepsJson: JSON.stringify(payload.steps || []),
    published: payload.published ?? 1,
    createdAt: new Date(),
    updatedAt: new Date()
  });

  res.json({ ok: true });
});

router.put("/recipes/:id", requireAdminPermission("admin"), async (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const payload = req.body || {};
  await db
    .update(recipes)
    .set({
      title: payload.title ?? undefined,
      note: payload.note ?? undefined,
      imageUrl: payload.imageUrl ?? undefined,
      ingredientsJson: payload.ingredients ? JSON.stringify(payload.ingredients) : undefined,
      stepsJson: payload.steps ? JSON.stringify(payload.steps) : undefined,
      published: payload.published ?? undefined,
      updatedAt: new Date()
    })
    .where(eq(recipes.id, id));

  res.json({ ok: true });
});

export default router;
