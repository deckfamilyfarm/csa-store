# Vite React Template

This folder contains a minimal Vite + React scaffold with separate guest and member routes.

Routes
- /farm previews the Deck Family Farm homepage locally. The same homepage is selected for the root of the public www hostname when that host is routed to this app.
- /guest shows the plan-first flow.
- /member shows the pantry-first flow plus account settings.
- /page/* routes show individual sections (home, plan-chooser, pantry, csa-plans, seasonal, products, herdshare, delivery, product, recipes, account).

Files
- src/components: modular sections you can reorder in Storefront.jsx.
- src/data.js: content and stock image URLs (Unsplash).
- src/styles.css: shared theme and layout styles.

Run
1) npm install
2) npm run dev

The farm homepage can be previewed at http://localhost:5176/farm with the frontend alone. The local Wix homepage photos are served from `tmp/wix-archive/farm-home`.

To open the local Our Farm pages and Events, run `node scripts/build-farm-site-copy.mjs /path/to/wix-archive` from the repository root after installing the root and API dependencies. Vite serves the generated content from `tmp/wix-archive/site-preview`. The source archive stays outside the public output. The local Newsletter API provides the imported articles at their mapped routes. Archived event pages have no RSVP actions.

### DigitalOcean farm site preview

The production build includes the sanitized public page content in `src/generated` and uses content-addressed photos in the dedicated `dff-website-media` Space. It builds without the local Wix archive. Set `VITE_FARM_MEDIA_BASE_URL` at build time to use the HTTPS Space origin or a different CDN URL. The default is the Space CDN. Events still read their published content and covers from the Events API.

To review a media update, run `node scripts/prepare-farm-site-release.mjs` from the repository root with the generated archive and the five homepage photos available locally. It generates only the selected public pages and five homepage photo references. Use `tmp/wix-archive/public-website-media-manifest.json` to review photo provenance, SHA-256 keys, type and byte length. The matching upload payload is in `tmp/wix-archive/public-website-media`. The preparation step makes no network requests. In Spaces, keep file listing restricted, verify each manifest entry and use a key scoped to the website bucket. Publish only the listed photo objects. Leave raw exports and customer records in their restricted locations.

For App Platform, build from the repo root with `npm ci --prefix apps/api --omit=dev`, `npm ci --prefix design/template/vite-app --include=dev`, and `npm --prefix design/template/vite-app run build`. Start with root `npm start`, bind to `0.0.0.0` on the platform's `PORT`, and health-check `/api/health`. Pass the exact staging hostname as both build-time `VITE_FARM_PREVIEW_HOST` and runtime `FARM_PREVIEW_HOST`. Restrict staging access, connect it to a separate test database, and omit live provider credentials and scheduled jobs.

`deploy/farm-site/url-map.json` records all reviewed URL resolutions and the author profiles still awaiting a decision. Run `node scripts/check-farm-site-urls.mjs https://your-preview-host` against a seeded staging deployment. The check verifies HTTP statuses and redirect destinations without following external redirects. Verify external target availability and the page rendering separately before switching DNS.

### Events editor

In Admin, open **Membership → Events**. The **Events Editor** role is available under **Administration → Users**. Events start as drafts. Publish puts the saved content on the public Events page. Saving changes as a draft leaves the last published version visible. The public URL stays the same when the title changes. Times are entered and displayed in Pacific time. For a recurring event, add a separate event for each date.

`farm_events` stores drafts and published versions. Cover images live in `farm_event_images`. Run `npm --prefix apps/api run migrate:events -- --local --check`, then use `--apply` in place of `--check` to create the tables. For a connected database, omit `--local` and use the configured repository `.env` or pass `--env-file=/absolute/path/to/.env`.

After building the archive preview, run `npm --prefix apps/api run import:events-wix -- --local --check` to review the public event import and replace `--check` with `--apply` to import it. Use `--connected` in place of `--local` to explicitly target the configured connected database. Imports keep the original Wix event URLs and skip existing slugs. The archive is a read-only fallback in local dev if the Events tables are unavailable. RSVP exports remain in restricted storage.
