# Connected staff preview

The normal CSA Store build serves the farm website, product catalog, events, CSA subscription, newsletter, merchandise, turkey and admin pages from one App Platform service. The connected preview verifies staff sign-in before serving pages or API responses. Staff keep their existing CSA Store roles. Saves can change real records in `store`; use the preview to review layouts, browse existing records, and make deliberate staff edits. The template keeps checkout, new member billing, and credit transfers disabled. Install no scheduled jobs or mail credentials for this review.

## Deployment settings

- Use the existing `ffcsa` cluster and the `store` schema. Configure `STORE_DB_HOST`, `STORE_DB_PORT`, `STORE_DB_USER`, `STORE_DB_PASSWORD`, and `STORE_DB_TLS_CA` as runtime values. Use the cluster CA and a dedicated runtime account with the grants needed by the deployed workflows. Keep branch files and the build environment free of secrets.
- Provide separate random runtime values for `JWT_SECRET` and `FARM_STAFF_PREVIEW_SECRET`. Use a preview-specific `JWT_SECRET` to keep preview sessions separate from production. Set `TIMESHEETS_API_URL` to the existing HTTPS Timesheets API. Set `FARM_STAFF_PREVIEW_UNTIL` to the review deadline in UTC. The preview refuses access after that deadline.
- Check the production schema for events, newsletters, merchandise and member finances before switching the app. Apply any needed migration through its explicit command after review. Existing inventory, financial receipts, payment webhooks and scheduled tasks stay on the current production services during the preview.
- Check the preview from an unauthenticated browser, then use an existing active CSA staff account. Verify the normal admin permissions, catalog and event reads, and subscription and store pages. Confirm that checkout and billing cannot start. Any changes saved by authorized staff affect `store`.

## Test domains

One hostname is sufficient for the whole review. For `test.deckfamilyfarm.com`, use `/`, `/?experience=store`, `/events`, `/subscribe`, `/newsletter` and `/admin`. Optional aliases include `test-store.deckfamilyfarm.com`, `test-subscribe.deckfamilyfarm.com`, `test.subscriptions.deckfamilyfarm.com` and `test-admin.deckfamilyfarm.com`.

Alternatively, use `preview.willamettevalleypastures.com` as the sole test hostname. The existing root of that domain already has an address record. Keep it in place and add the `preview` record separately.

Add each selected hostname individually under **App Platform → Networking → Domains**. Add the CNAME value shown by DigitalOcean at the current DNS provider and wait for HTTPS to activate. Add each origin to `FARM_STAFF_PREVIEW_ORIGIN` as a comma-separated HTTPS list. Include the main review hostname in both `FARM_PREVIEW_HOST` and `VITE_FARM_PREVIEW_HOST` to serve the farm homepage and apply its URL map. Sessions are scoped to the hostname, so the path-based links on one hostname avoid repeated login prompts. Existing public DNS records and mail settings are independent of these new records.

At the end of the review, restore the synthetic app spec and remove the connected runtime secrets. Remove the database login and test DNS records after confirming they are dedicated to this preview.

## Read-only site review

For a review without store writes, build with `VITE_FARM_STAFF_VIEW_ONLY=true` and run `node apps/api/farmReadOnlyPreview.js`. It uses the current CSA staff sign-in and reads published content from the existing site APIs. The event reader needs only `SELECT` on `slug` and `published` in `store.farm_events`, with verified TLS. To show covers, deploy the preview code first, then install `preview-event-covers.sql` with an authorized database account. The view exposes covers attached to published events, and unpublishing an event removes access to covers referenced only by that event. The next event request picks up the grant. The `/admin` link opens the live admin site with its own sign-in.

For password-free review, generate a 32-byte random key encoded as base64url and set `FARM_STAFF_PREVIEW_SHARE_SHA256` to the hex SHA-256 digest of that encoded key. Give reviewers `https://<preview-host>/_staff-preview/share#<key>`. The key stays in the fragment until exchanged for a read-only browser session. Remove or change the digest to revoke the link and its sessions. The review deadline applies to the link and any session it opens.
