import dotenv from "dotenv";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import express from "express";
import cors from "cors";
import {
  ensureFarmStockSchema,
  ensureProductBasketSchema,
  ensureLiabilityReleaseSchema,
  ensureLocalLineSyncSchema,
  ensureSquareSyncSchema,
  ensureSubscriptionPortalSchema,
  initDb
} from "./db.js";
import catalogRoutes from "./routes/catalog.js";
import adminRoutes from "./routes/admin.js";
import liabilityRoutes from "./routes/liability.js";
import authRoutes from "./routes/auth.js";
import memberRoutes, { stripeWebhookHandler } from "./routes/member.js";
import { storefrontRouter, storefrontAdminRouter, storefrontStripeWebhook } from "./routes/storefront.js";
import { assertFinancialSchema } from './lib/memberFinancialSchema.js';
import { getPool } from './db.js';
import { merchandiseRouter, merchandiseAdminRouter, merchandiseStripeWebhook, merchandisePrintifyWebhook } from './routes/merchandise.js';
import { createNewsletterRouters } from './routes/newsletter.js';
import { createFarmEventRouters } from './routes/farmEvents.js';
import { createFarmContactRouter } from './routes/farmContact.js';
import { farmLegacyRoutes } from './lib/farmLegacyRoutes.js';
import { farmDiscoveryPages } from './lib/farmDiscoveryPages.js';
import { createStaffPreview } from './lib/staffPreview.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
if (process.env.FARM_STAFF_PREVIEW_REQUIRED === 'true' && !process.env.FARM_STAFF_PREVIEW_ORIGIN) {
  throw new Error('Set the HTTPS origin before starting the staff preview.');
}
const staffPreview = process.env.FARM_STAFF_PREVIEW_ORIGIN ? createStaffPreview(process.env) : null;
if (!staffPreview && process.env.CSA_LOCAL_ONLY !== "true") {
  dotenv.config({ path: path.resolve(__dirname, "../../.env") });
}
const legacyDashboardEnvPath =
  process.env.LOCALLINE_DASHBOARD_ENV_PATH ||
  "/Users/jdeck/code/ffcsa_scripts/localline/.env";

try {
  if (!staffPreview && process.env.CSA_LOCAL_ONLY !== "true" && legacyDashboardEnvPath && fs.existsSync(legacyDashboardEnvPath)) {
    dotenv.config({ path: legacyDashboardEnvPath, override: false });
  }
} catch (error) {
  console.warn("Legacy Local Line dashboard env load skipped:", error?.message || error);
}

const app = express();
const serveFrontend = process.env.STORE_SERVE_FRONTEND === "true";
const port = Number(process.env.PORT || (serveFrontend ? 5176 : 5177));

app.set("etag", false);
if (staffPreview) app.use(staffPreview.router);
else app.use(cors());
app.post("/api/member/stripe/webhook", express.raw({ type: "application/json" }), stripeWebhookHandler);
app.post("/api/storefront/stripe/webhook", express.raw({ type: "application/json", limit: "2mb" }), storefrontStripeWebhook);
app.post('/api/merchandise/stripe/webhook', express.raw({type:'application/json',limit:'2mb'}), merchandiseStripeWebhook);
app.post('/api/merchandise/printify/webhook', express.raw({type:'application/json',limit:'2mb'}), merchandisePrintifyWebhook);
app.use(express.json({ limit: "2mb" }));
app.use("/api", (_req, res, next) => {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.set("Pragma", "no-cache");
  res.set("Expires", "0");
  next();
});

initDb();
// Product reads include this local-only column. Finish migration before serving requests.
await ensureFarmStockSchema();
await ensureProductBasketSchema();
ensureLocalLineSyncSchema().catch((err) => {
  console.error("Local Line schema bootstrap failed:", err.message);
});
ensureSubscriptionPortalSchema().catch((err) => {
  console.error("Member financial readiness check failed:", err.message);
});
ensureLiabilityReleaseSchema().catch((err) => {
  console.error("Liability release schema bootstrap failed:", err.message);
});
ensureSquareSyncSchema().catch((err) => {
  console.error("Square schema bootstrap failed:", err.message);
});

if (process.env.AUTO_SEED_ADMIN === "true") {
  import('./scripts/seedAdmin.js').then(({ ensureSeedAdmin }) => ensureSeedAdmin()).catch((err) => {
    console.error("Admin seed failed:", err.message);
  });
}

if (process.env.AUTO_SEED_USER === "true") {
  import('./scripts/seedUser.js').then(({ ensureSeedUser }) => ensureSeedUser()).catch((err) => {
    console.error("User seed failed:", err.message);
  });
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});
app.get('/api/ready', async (_req,res) => {
  try { await assertFinancialSchema(getPool()); res.json({ok:true,memberFinances:'ready'}); }
  catch(e) {res.status(503).json({ok:false,memberFinances:'migration_required',error:e.message});}
});

app.use("/api", catalogRoutes);
app.use("/api/liability", liabilityRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/member", memberRoutes);
app.use("/api/storefront", storefrontRouter);
app.use("/api/admin/storefront", storefrontAdminRouter);
app.use('/api/merchandise', merchandiseRouter);
app.use('/api/admin/merchandise', merchandiseAdminRouter);
const newsletterRouters = createNewsletterRouters();
app.use('/api/newsletter', newsletterRouters.publicRouter);
app.use('/api/admin/newsletter', newsletterRouters.adminRouter);
const farmEventRouters = createFarmEventRouters();
app.use('/api/events', farmEventRouters.publicRouter);
app.use('/api/admin/events', farmEventRouters.adminRouter);
app.use('/api/farm/contact', createFarmContactRouter());
app.use("/api/admin", adminRoutes);

if (serveFrontend) {
  const distDir = path.resolve(__dirname, "../../design/template/vite-app/dist");

  app.use(farmLegacyRoutes);
  app.use(farmDiscoveryPages(new URL('../../design/template/vite-app/dist/', import.meta.url)));
  app.use(express.static(distDir, { index: "index.html" }));
  app.use((req, res, next) => {
    if (req.path.startsWith("/api") || (req.method !== "GET" && req.method !== "HEAD")) {
      next();
      return;
    }

    res.sendFile(path.join(distDir, "index.html"));
  });
}

const onListening = () => {
  console.log(`API listening on :${port}`);
  if (serveFrontend) {
    console.log("Serving built frontend from design/template/vite-app/dist");
  }
};

if (process.env.CSA_LOCAL_ONLY === "true") {
  app.listen(port, "127.0.0.1", onListening);
} else if (process.env.API_BIND_HOST) {
  app.listen(port, process.env.API_BIND_HOST, onListening);
} else {
  app.listen(port, onListening);
}
