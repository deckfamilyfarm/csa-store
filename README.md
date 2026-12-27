# CSA Storefront Template

This repo holds the design and template work for the Full Farm CSA storefront, plus a small API that
serves the catalog from the `store` database.

Design source
- The core plan and requirements live in `design/design.md`.
- Issues and motivation are in `design/whatswrong.md`.

Template location
- The Vite-based template is in `design/template/vite-app`.

API location
- The API lives in `apps/api` (Express + Drizzle + MySQL).
- Local Line schema additions for the store DB are in `apps/api/sql/localline_sync.sql`.

Turkey preorders
- `store.deckfamilyfarm.com` and the local root show the original landing page with **Coming Soon, Full Farm Version 2 store**. **Store → Storefront** controls public product visibility and provides a staff preview.
- `turkeys.deckfamilyfarm.com` (locally `/turkeys`) has a turkey preorder storefront with independent stock, guest Stripe checkout, and **Store → Turkey Preorders** administration.
- The sale starts as a draft with checkout disabled. See [configuration, launch, maintenance, and tests](docs/turkey-preorders.md).

Merchandise
- `merchandise.deckfamilyfarm.com` (locally `/merchandise`) opens the branded merchandise shop. Subscribe, Dropsites, Turkeys and Merchandise share the same menu, including **Shop → Merchandise**.
- See [merchandise hostname and nginx setup](docs/merchandise.md#dedicated-hostname-and-nginx) for the server configuration and certificate steps.

How To Edit The Site Directly
- This site is not edited through Wix or a visual CMS. It is edited directly in this repo using normal files.
- The current subscribe page is a React page. If you want to change wording, images, layout, or styling, you edit the files below and rebuild the frontend.

Files to edit
- Main subscribe page content and layout:
  - `design/template/vite-app/src/components/SubscribePage.jsx`
- Subscribe page styling:
  - `design/template/vite-app/src/styles.css`
- Partner/vendor content for `Meet Our Partners`:
  - `design/template/vite-app/src/data/subscribePartners.js`
- Local subscribe-page images:
  - `design/template/vite-app/public/images/`
- Local partner/vendor images:
  - `design/template/vite-app/public/images/partners/`
- Public API endpoints used by the subscribe page:
  - `apps/api/routes/catalog.js`

What to edit where
- Header/menu links:
  - update `buildSubscribeNavLinks` in `design/template/vite-app/src/components/subscribeNavigation.js`
- Plan cards and plan dropdown labels:
  - update `SUBSCRIBE_PLANS` in `SubscribePage.jsx`
- Hero text, herdshare text, FAQ text, section headings, and other written copy:
  - update the JSX text in `SubscribePage.jsx`
- Partner descriptions and partner images:
  - update `subscribePartners.js`
  - update image files in `public/images/partners/` if needed
- Static page images such as the logo, map, dairy photos, and other local assets:
  - replace or add files in `public/images/`
  - then update the matching `src="/images/..."` reference in `SubscribePage.jsx`
- Colors, spacing, typography, card layout, and responsive behavior:
  - update `styles.css`

Local testing
- For pricing refactors, use the [local-only MySQL workflow](docs/local-pricing-refactor.md).
- For the full production clone, price comparisons, and repeatable production migration, use [the pricing migration guide](docs/pricing-migration.md). `npm run db:local:clone` creates and selects a fresh isolated clone; restart `npm run dev` afterward.
- The new enterprise pricing model, approval flow, migration rules, and sale pilot gate are in [enterprise pricing](docs/enterprise-pricing.md).
- Start the app with `npm run dev` after its local database setup.
- Open the subscribe page locally:
  - `http://localhost:5176/?experience=subscribe`
- Production subscribe host:
  - `https://subscribe.deckfamilyfarm.com/`

### Full Farm CSA email signup

The site uses the **Full Farm CSA email signup** form under **Marketing → Forms** in Brevo. It requires email and explicit opt-in and uses **Double confirmation email** to add people to **Full Farm Confirmed Subscribers** after they confirm. [Brevo signup form setup](https://help.brevo.com/hc/en-us/articles/208771869-Create-a-sign-up-form-in-Brevo)

To replace the form, use the new form’s **Share** step to set both public Vite build variables in `design/template/vite-app/.env.local` for local previews or in the production frontend build environment.

| Variable | Value |
| --- | --- |
| `VITE_BREVO_SIGNUP_EMBED_URL` | HTTPS URL from the generated iframe’s `src` |
| `VITE_BREVO_SIGNUP_FORM_URL` | HTTPS direct link to the same form |

Set either variable to an empty string to hide the signup section and footer link for that build. The URLs are public and are shipped in the frontend bundle. The form requires no API key. After rebuilding, open the signup section from the footer and test both the embed and the hosted link on a phone and desktop. Use a test address to verify it joins the selected Brevo list only after confirming its email.

The CSA membership application also offers an unchecked mailing-list opt-in. To enable its confirmation emails, set `BREVO_API_KEY`, `BREVO_NEWSLETTER_LIST_ID=109`, and `BREVO_NEWSLETTER_DOI_TEMPLATE_ID` in the API environment. Use the ID of an active Brevo double opt-in template with a confirmation link that uses `{{ params.DOIurl }}`. On deployment, submit a test application with the box checked and verify in Brevo that the address joins Full Farm Confirmed Subscribers after confirmation. Submit another with the box unchecked and verify it receives only the application follow-up.

The application is saved before contacting Brevo. If Brevo is unavailable, the confirmation page offers the hosted signup form when configured. The lead’s `newsletter_signup_status` records the outcome of the signup request. A confirmation request records Brevo’s acceptance of the request, with final list membership tracked in Brevo.

Temporary portal toggles
- By default, the subscribe page is in lightweight lead-capture mode: it gathers contact, address, plan, pickup/delivery, notes, and the signed agreement, then logs the lead without public portal onboarding.
- Subscription request emails go to the submitted email address, include a `What you submitted` detail section, use `SUBSCRIBE_LEAD_FROM` if set, and always Bcc `fullfarmcsa@deckfamilyfarm.com` plus any `SUBSCRIBE_LEAD_NOTIFY_TO_BCC`, `SUBSCRIBE_LEAD_NOTIFY_TO`, or `SUBSCRIBE_NOTIFY_TO` values.
- To restore the public member portal link and full subscribe-to-portal onboarding, set all three flags to `true`:
  - `VITE_MEMBER_PORTAL_LINK_ENABLED=true`
  - `VITE_SUBSCRIBE_PORTAL_ONBOARDING_ENABLED=true`
  - `SUBSCRIBE_PORTAL_ONBOARDING_ENABLED=true`

Typical editing workflow
1. Open the file that controls the content you want to change.
2. Make the content or style update.
3. Run:
   - `npm --prefix design/template/vite-app run build`
4. If the build succeeds, restart or redeploy the app so the new frontend bundle is served.

Practical examples
- Change the welcome text:
  - edit `SubscribePage.jsx`
- Change a vendor description:
  - edit `subscribePartners.js`
- Replace a vendor image:
  - replace the file in `public/images/partners/`
- Change colors or spacing:
  - edit `styles.css`

Admin panel
- `https://admin.deckfamilyfarm.com/` opens the staff admin login directly. Local previews use `http://localhost:5176/admin` or `?experience=admin`; existing `/#/admin` links still work.
- Staff sign in with the existing admin credentials and see the sections allowed by their assigned CSA roles, including Products/Inventory and Membership/Subscriptions. **Sign out** clears the session and returns to the same admin login.
- Point the admin hostname at the same app/upstream as Subscribe and Dropsites, including `/api` and static assets. The server must have an HTTPS certificate covering `admin.deckfamilyfarm.com`; redirect HTTP to HTTPS. Rebuild the frontend on the server to activate the hostname routing.
- Backend admin access is local to this app. Full admins can use the admin `Users` section to add backend users and assign one or more roles: `admin`, `user_admin`, `inventory_admin`, `pricing_admin`, `localline_pull`, `localline_push`, `square_pull`, `square_push`, `dropsite_admin`, `membership_admin`, and `member_admin`.
- When `TIMESHEETS_API_URL` is configured, Timesheets authenticates staff credentials; CSA Store's local role assignments remain the permission authority.
- Admin login uses a unique `username`. Password reset email is stored separately and can be shared by multiple users, for example `deckfamilyfarm@gmail.com`.
- Admin user setup and recovery use password reset emails. Creating a backend user sends a one-time setup link to that user's reset email instead of requiring an admin-entered password; existing users can be sent reset links from the `Users` screen or from login forgot-password by username.
- Signed-in admins can also change their own password directly in the `Users` screen with `Change My Password`, which requires their current password and does not send email.
- Password email delivery uses `SMTP_HOST`/`SMTP_PORT`/`SMTP_USER`/`SMTP_PASS`, Gmail-style `EMAIL_USER`/`EMAIL_PASS`, or the local `MAIL_USER`/`MAIL_ACCESS` pair. Set `PUBLIC_APP_BASE_URL` or `FRONTEND_BASE_URL` so emailed links point to the storefront host.
- Square Online price sync uses CSA Store as the source of truth, matches existing Square variations by reviewed name candidates, and pushes the CSA Store price for Square. Formula-priced products use Vendor's Retail Price directly without FFCSA factor, package weight/quantity, or customer markup; standard products use the local package price. Configure `SQUARE_ACCESS_TOKEN`, `SQUARE_ENVIRONMENT`, `SQUARE_LOCATION_ID`, optional `SQUARE_API_VERSION`, and `SQUARE_CURRENCY`.
- Square audits compare selling units as well as dollar prices. Formula products require an explicit `lbs` or `each` pricing unit; standard prices are per package. Product Sync previews and approves missing pound units or a reviewed pound-to-each correction, then verifies the live unit definition and result. Inventory tracking/conversions and unknown/custom units require separate review. Older price approvals must be audited again. Create in Square freezes the unit alongside the price and reuses an existing pound unit with decimal precision. New local products require an explicit Pricing unit selection in the form and API; duplication of formula products with missing units is blocked.
- Read-only unit report: `node --env-file=.env apps/api/scripts/reportSquarePricingUnits.js --live --out=reports/square-units/current`. Omit `--live` for a preliminary cache report. The report covers all approved active, non-Membership product/package links; it does not guess matches for unlinked products.

Run locally (dev)
1) `npm install`
2) `npm run db:local:up`
3) `npm run db:local:init`
4) `npm run dev`

The dev server defaults to port 5176.

Run the API (dev)
1) `cd apps/api`
2) `npm install`
3) From the repository root, run `npm run db:local:up` and `npm run db:local:init`
4) `npm run dev`

Run online (preview/prod)
1) `cd design/template/vite-app`
2) `npm install`
3) `npm run build`
4) `npm run preview -- --host 0.0.0.0 --port 5176`

PM2 helpers
- `start.sh` builds the frontend and runs one PM2 process named `store` on port 5176.
- `restart.sh` rebuilds and recreates that PM2 process.

QuickBooks integration authentication and running
- Purpose: the dashboard uses QuickBooks Online as the accounting source of truth for QBO revenue, COGS, expenses, gross profit, and net-profit rows. Local Line still provides store/order operational data, but QBO is used where the report needs actual accounting totals.
- Why this is in this repository: the CSA Store dashboard publisher already combines Local Line, member-bank, subscriber, and weekly operating metrics. Keeping the QuickBooks integration here lets one publish flow build the complete dashboard instead of manually joining QBO numbers from a separate reporting project.
- The Intuit/QuickBooks user account controlling this API integration is `creamycowllc@gmail.com`.
- Current production QBO entity: `BUSINESS_B` / Full Farm CSA. The configured QBO company realm is `9130350050724666`.
- If dashboard publish or `npm run check:qbo` fails with `invalid_grant`, the saved QBO refresh token is expired/stale/revoked and the app must be reauthorized.
- Reauthorization does not require a browser on the machine running the command. The script prints an Intuit authorization URL; open that URL in any browser, approve access to the correct QuickBooks company, then paste the returned callback URL, query string, or authorization code back into the terminal.
- The redirect URI must already be registered on the Intuit Developer app. The OAuth Playground redirect currently used for manual reauth is:
  - `https://developer.intuit.com/v2/OAuth2Playground/RedirectUrl`

Running the QuickBooks integration:
- Test the currently saved token and fetch the default P&L:
  - `npm run check:qbo`
- Publish the automated dashboard with the QBO-backed rows:
  - `npm run publish:dashboard`
- If QBO auth is broken, reauthorize first, then rerun the dashboard publish command.

Interactive local or server flow:
1. SSH to the server if needed, then `cd` into this repo.
2. Make sure the server has the current code containing `qbo:reauthorize`.
3. Run:
   - `npm run qbo:reauthorize -- --redirect-uri=https://developer.intuit.com/v2/OAuth2Playground/RedirectUrl`
4. Copy the printed `https://appcenter.intuit.com/connect/oauth2?...` URL into your browser.
5. Sign in to Intuit/QuickBooks and select/approve the Full Farm CSA company.
6. Paste the full redirected callback URL or just the authorization code back into the same terminal prompt.
7. The script exchanges the code, saves the new refresh token, runs a QBO connection test, and then prompts to reauthorize again, test again, or quit.

Useful one-off commands:
- Print a URL and exit without the interactive prompt:
  - `npm run qbo:reauthorize -- --redirect-uri=https://developer.intuit.com/v2/OAuth2Playground/RedirectUrl --print-url-only`
- Exchange a code directly:
  - `npm run qbo:reauthorize -- --code=PASTE_CODE_HERE --realm-id=9130350050724666`
- Test the currently saved token without pulling a full P&L report:
  - `npm run qbo:reauthorize -- --test --skip-report`

Token storage notes
- The script writes the new refresh token to `QBO_TOKEN_STORE`, defaulting to `.qbo/qbo-refresh.json`.
- When CSA Store and accounting-reports use the same Intuit app/company, configure both server applications to use the same absolute `QBO_TOKEN_STORE` path. Their shared file-lock and access-cache protocol serializes token refresh and reauthorization; never copy an older per-application token over that store. Tokens are written atomically with owner-only permissions, and corrupt stores or persistence failures stop the request.
- QBO env values are loaded from this repo only: `.env`, then `apps/api/.env` if present. The dashboard publisher no longer reads `../accounting-reports/.env`.
- Do not commit token files. They are local/server secrets.
- Keep token refresh on the server. Other machines should use accounting-reports' configured server reader. Independent token stores on different machines cannot share the filesystem lock and can become stale after Intuit rotates credentials.

Store pricelist sync
- Preview the store master pricelist export with `npm run export:master-pricelist:preview`.
- Run the store master pricelist export with `npm run export:master-pricelist`.
- The Google master pricelist export (Admin, CLI, and cron) includes only Deck Family Farm, Hyland, and Creamy Cow. Each export replaces the `prices` and `simple prices` contents, removing rows from other vendors. Other pricelist tools keep their own vendor scope.
- The export wrapper loads this repo's `.env` by default and uses this app's configured store database. It does not call into a sibling Killdeer checkout.
- Scheduled master-pricelist exports run Thursday and Friday at 4 AM Pacific. Replace the old 5 AM entry with [`scripts/master-pricelist.cron`](scripts/master-pricelist.cron); the wrapper's `--scheduled` mode handles daylight-saving changes. See [setup instructions](docs/localline-automation.md#master-pricelist-thursday-and-friday-at-4-am-pacific).
- Dry-run the store sync with `npm run sync:killdeer-pricelist`.
- Apply the sync only when ready with `npm run sync:killdeer-pricelist -- --write`.

Legacy products workspace
- Open **Store → Pricing** for enterprise costs, retail and wholesale prices, package calculations, and sales. Open **Store → Review & Publish** to approve and synchronize enterprise pricing. The older product grid remains under **Administration → Legacy Pricing** and shares filters, selections, paging, and drafts with **Store → Inventory** for unmigrated products. Membership levels remain separate.
- Use inline controls for formula inputs, stock, visibility, sales, and single-package prices. **Details** shares those edits and manages descriptions, images, and multiple packages.
- **Save Local Changes** saves to CSA Store and retains failed fields for retry. **Review & Push** lets you select products and review whether each creates or updates a Local Line record. Results retain errors and Local Line IDs.
- **Schedule Changes** supports stock, tracking, visibility, and sales. Save formula/package/Details changes first, then use **Schedule Pending Pushes**. Scheduled releases apply local values and push at the selected time.
- Column preferences are saved per view; old pricelist preferences carry into Pricing. Existing role keys and assignments are unchanged. Scheduling requires Pricing Admin. Inventory Admin can use **Save Inventory Changes** to publish Full Farm Stock, Full Farm Track Inventory, and Full Farm Visible; other product editors also need Local Line Push. The same button independently saves **Stock on Farm** and **On-farm inventory (lbs)** locally (any product-editing role). Enter total pounds currently on the farm, regardless of selling unit; positive pounds set Yes, zero sets No, and blank means weight unknown. Clicking No sets zero pounds; clicking Yes preserves a positive count or leaves the weight unknown. Clearing pounds preserves the status. Existing weights start blank. Concurrent edits require review before retry; sales deductions are not yet enabled. Stock on Farm records physical availability anywhere in a farm freezer/fridge: True means some stock exists, False means none exists, and Not checked means staff have not reviewed it. Existing, new, imported, and duplicated products start Not checked. This flag never syncs to Local Line or Square, and never changes Full Farm inventory, storefront visibility, or turkey preorder inventory. Partial saves retain only failed edits for retry. All other Local Line publishing requires Local Line Push.
- Focused regression checks: `node --test design/template/vite-app/src/components/productWorkspace.test.js apps/api/lib/productWorkspaceFilters.test.js apps/api/lib/scheduledPricelistReleases.test.js apps/api/localLine.test.js apps/api/lib/productImageUpload.test.js` (Node 22.13+ for the in-memory SQLite filter fixtures).

Local Line sync
- Intended workflow: Local Line can be pulled into this app for review, and locally approved/priced changes can be pushed back to Local Line. Pull and push are explicit admin actions, not silent background source-of-truth swaps.
- The Local Line API target is Backoffice v2: `LL_BASEURL` defaults to `https://localline.ca/api/backoffice/v2/`, auth posts to `/token/`, product export reads `/products/export/`, product detail reads `/products/{id}/?expand=packages,product_price_list_entries`, and product writes PATCH `/products/{id}/`.
- Dry-run the Local Line catalog and pricelist audit with `npm run audit:localline-sync`.
- In the admin UI, use the **Store → Local Line** section to review remote data and supported local-store changes.
- In the admin UI, use `Local Line Full Sync` to apply the csa-store catalog updates and then populate the Local Line price-list/media/image data in one pass.
- After the audit finishes, each actionable suggested fix in the admin audit panel gets its own `Apply` button. There is no global apply while the audit is still running.
- The audit downloads the full Local Line products export, compares it to local `products` and `packages`, then fetches live Local Line details for the current pricelist-mapped products.
- The audit writes a full JSON report to `tmp/localline-audit-report.json` by default and prints a summary plus sample mismatches.
- Apply the actionable local-store catalog updates from the CLI with `npm run sync:localline-store`.
- Apply a specific fix bucket from the CLI with `npm run sync:localline-store -- --fixes=create-store-products` or `--fixes=sync-store-catalog-fields`.
- Use `--limit=50` to print more sample rows and `--concurrency=8` to raise Local Line fetch parallelism.
- Use `--include-inactive` if you want to include inactive local pricelist rows in the live comparison.
- Add `--write` when running `apps/api/scripts/auditLocalLineSync.js` directly.
- The apply path writes actionable csa-store fixes only: create missing local products, create missing local packages, and update local product/package fields. Pricelist drift, dead Local Line mappings, and price-list override warnings are still reported but not written.
- Formula-pricing vendors are local-authoritative: vendor names containing `deck family farm`, `hyland`, or `creamy cow` compute pricing from local source price, weight/quantity, multiplier, and markups. Do not back-capture Local Line price changes for those vendors as formula inputs without a separate explicit approval/schema path.
- Deposit products are no-markup exceptions: product names containing `deposit` are classified as `Deposit / no markup` in the admin pricelist and use `0%` guest/member/herd-share/SNAP markup, even when the vendor is Deck Family Farm.
- Membership category products are membership levels, not pricelist or inventory rows. The admin pricelist and inventory sections exclude the `Membership` category; manage those product/package records from the admin `Membership` section.
- The Local Line push logic now preserves the live adjustment type when price-list entries already exist, so dollar (`adjustment_type=1`), percentage (`adjustment_type=2`), and set-price (`adjustment_type=3`) rows can be updated without being coerced into percentage adjustments.
- The audit still surfaces fixed-adjustment rows explicitly so you can review where Local Line pricing behavior differs from the current pricelist assumptions.
- Populate the new Local Line cache tables in csa-store with `npm run sync:localline-cache`.
- The audit/full-sync scripts use this repo's `.env` by default and must not depend on a sibling Killdeer checkout or its `node_modules`.
- Preview the cache sync first with `npm run sync:localline-cache -- --limit=25`.
- Write the cache tables with `npm run sync:localline-cache -- --write`.
- Run the combined catalog + Local Line data/image sync with `npm run sync:localline-full`.
- Cached Local Line product media is stored in csa-store `product_media`.
- When cache sync runs in write mode and Spaces is configured, Local Line product images are also mirrored into local storage and written into `product_images`.
- Admin/catalog responses use mirrored `product_images` first and fall back to cached `product_media` URLs when needed.
