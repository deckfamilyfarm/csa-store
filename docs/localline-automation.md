# Local Line Automation

After the enterprise-pricing cutover, legacy catalog audit/cache imports automatically run review-only. They cannot overwrite the locally managed catalog, photos or sale settings. Use explicit Product Sync incoming reviews for catalog repairs. Order/customer imports remain separate. Scheduled legacy price releases also refuse migrated products before applying local changes.

CSA Store can run a cron-safe Local Line automation pipeline from the deployed server. The script records an aggregate `automation` job in `local_line_job_runs`, starts the same tracked child jobs used by the Admin UI, and uses a MySQL lock so overlapping cron runs exit instead of running twice.

## Commands

From `/home/jdeck/code/csa-store` on the server:

```bash
node --env-file=.env apps/api/scripts/runLocalLineAutomation.js --mode=pull
node --env-file=.env apps/api/scripts/runLocalLineAutomation.js --mode=dashboard
node --env-file=.env apps/api/scripts/runLocalLineAutomation.js --mode=full
node --env-file=.env apps/api/scripts/runLocalLineAutomation.js --mode=scheduled
```

Modes:

- `pull`: products/cache, fulfillments/drop sites, full order history within the configured cutoff, reporting cache, subscriber snapshot, and the pack-day team scorecard.
- `dashboard`: publish the Google dashboard if the latest product, fulfillment, order, and subscriber pulls completed recently.
- `full`: run `pull`, then publish the dashboard.
- `scheduled`: capture subscriber history independently, then pull products, fulfillments, and order revisions, refresh the scorecard, and publish the latest completed dashboard week when it is due.

## Cron Entries

Replace the two previous Local Line automation entries with one daily entry. The server crontab uses UTC. The run starts at 3:40 AM Pacific daylight time and 2:40 AM Pacific standard time. The dashboard normally publishes on Monday after the source pulls complete. If a run fails, the next successful daily run checks the publication receipt and catches up. The same MySQL lock covers the pull and publish. A scorecard failure is recorded without invalidating the source pull.

```cron
# **************************************** #
# CSA Store Local Line Automation
# **************************************** #

# Daily Local Line refresh followed by the dashboard when a completed week is due
40 10 * * * cd /home/jdeck/code/csa-store && /usr/bin/node --env-file=.env apps/api/scripts/runLocalLineAutomation.js --mode=scheduled >> /home/jdeck/code/csa-store/tmp/localline-automation.log 2>&1
```

The scheduled order pull reads newest order revisions first, including edits to older orders. The first scheduled run checks the preceding 30 days of revisions. Subsequent runs resume from the last completed checkpoint with a three-day overlap. Interrupted imports keep their checkpoint and the reporting months affected by committed changes. Reporting exports refresh authentication as needed during long runs. For a full reconciliation, use `--mode=pull`.

## Master pricelist: Thursday and Friday at 4 AM Pacific

The CSA Store exporter publishes the configured Google master pricelist from this application's local database. It uses the same export as Admin and `npm run export:master-pricelist`, including the existing Deck Family Farm, Hyland, and Creamy Cow scope. It does not invoke the old Killdeer exporter or publish catalog prices to Local Line or Square.

After deploying the updated code, use `crontab -e` on the server to **replace** the existing 5 AM `exportMasterPricelist.js` entry with the entry in [`scripts/master-pricelist.cron`](../scripts/master-pricelist.cron):

```cron
# 4:00 AM Pacific every Thursday and Friday, including daylight-saving changes
0 11,12 * * 4,5 cd /home/jdeck/code/csa-store && /usr/bin/node --env-file=.env scripts/runStoreExportMasterPricelist.js --scheduled >> /home/jdeck/.pm2/logs/csa-store-pricelist-export.log 2>&1
```

The server's cron runs in UTC. The wrapper checks `America/Los_Angeles` and invokes `apps/api/scripts/exportMasterPricelist.js` only during 04:00 on Thursday or Friday, skipping the alternate UTC hour. Keep the old Killdeer export line commented out and leave the hourly scheduled-pricelist-release job in place; that is a separate publication workflow. The existing Google credentials and spreadsheet configuration in this repository's `.env` are reused.

Manual export and preview commands continue to work at any time. Check the schedule without publishing using `node --test scripts/runStoreExportMasterPricelist.test.js`, and inspect `/home/jdeck/.pm2/logs/csa-store-pricelist-export.log` after scheduled runs.

## Tracking

Order and order-entry snapshots use `LONGTEXT` so complete provider responses over 64 KB can be preserved. Upgrade existing columns explicitly with `npm --prefix apps/api run migrate:member-finances -- --order-snapshots-only --check`, review the two-column plan, then run the same command with `--apply`. This scoped migration only widens operational snapshot storage; it does not migrate member-finance tables. Order reads and pulls do not run this DDL. Rerun the tracked order pull after migration, then publish the dashboard after it completes.

- Admin > Local Line shows the latest automation job plus child job details.
- CLI logs go to `tmp/localline-automation.log` when run through cron.
- Dataset cursors remain in `local_line_sync_cursors`.
- Job history remains in `local_line_job_runs`.

Useful server checks:

```bash
tail -n 100 /home/jdeck/code/csa-store/tmp/localline-automation.log
```

```sql
SELECT dataset_key, job_type, status, started_at, finished_at
FROM local_line_job_runs
ORDER BY id DESC
LIMIT 10;
```

## Environment

The dashboard publisher accepts `GOOGLE_SERVICE_ACCOUNT_JSON` or `GOOGLE_APPLICATION_CREDENTIALS` for service-account auth. It publishes `auto-weekly-summary`, `auto-monthly-summary`, and `auto-employee-credits` to the FFCSA dashboard spreadsheet (`1ZQc0HYI150kKa6aiJ_bA4RLLhfJCL83QPeIPfEG0xXI`) by default. The editable `auto-gp-per-member` forecast tab is preserved during publishes. The weekly and monthly tabs freeze rows 1–2 and columns A–B. `DASHBOARD_SHEET_ID` overrides the output spreadsheet. The source weekly layout and `Credits` tab remain in the previous workbook (`1plDSzQo8PZqQbCAt9Xb1BRd-cdJmkpoGwSmCFQvolUc`); `DASHBOARD_SOURCE_SHEET_ID` overrides that input workbook, and `DASHBOARD_SOURCE_GID` selects its weekly source tab. The legacy `GOOGLE_SHEETS_ID` is accepted only as a source-workbook override.

The daily scorecard shows every cycle in the last two calendar months, newest first. Tuesday uses Monday–Tuesday Packout, Dairy and Frozen Packing, Delivery, and Pick Ups task hours divided by Tuesday paid retail orders; Saturday uses Thursday–Saturday task hours divided by Friday and Saturday orders. Delivery is a driving proxy, not vehicle-only time. One shared target is the 25th percentile of combined packing, delivery, and vendor pickup minutes per order across all completed cycles since February 2026; a completed cycle needs all three task groups recorded. The publish uses the previous completed Pacific calendar day and rechecks history so late Timesheets entries can correct a prior score. Run `npm --prefix apps/api run publish:pack-day` for a standalone refresh, or `node --env-file=.env apps/api/scripts/publishPackDayTeamView.js --dry-run` at the repository root to check the calculations without a Google write.

The weekly Dashboard adds **Pack / Delivery / Pickup (min/order)** immediately below **Num Orders**. It divides Monday–Sunday FFCSA labor minutes (Packout + Dairy and Frozen Packing + Delivery + Pick Ups, after breaks) by the same week's Dashboard order count. Wage rates do not enter the calculation. Live sheet formulas reference the Num Orders row, and each publish refreshes the labor numerator. Quarter and Total formulas use summed minutes / summed orders across publishable weeks with all three labor groups recorded; missing labor or zero-order weeks remain blank and are excluded from those summaries. Values display one decimal, and the Source cell note explains the coverage rule. This calendar-week measure includes the Dashboard's full order scope; the email still uses its Tuesday/weekend cycles.

## Pack-day efficiency email

The report includes `jdeck88@gmail.com` and `fullfarm@deckfamilyfarm.com` in the To field. `PACK_DAY_EFFICIENCY_EMAIL_TO` can override recipients for manual sends. It uses the same paid-order and Timesheets calculations as `auto-pack-day-team`, and uses the DAILY ORDER REPORT format with Orders and a consolidated Time per Order section. Fulfilled orders name the full weekday and date. Daily Average uses all operating cycles from January 1 of the report year through the report date, including the first partial week and the reported cycle; it does not use the 30-day labor window. It includes vendor pickup labor in total minutes/order and the shared target, and compares packing, delivery, pickup, and total minutes/order against their respective averages. The highlighted target comparison shows the difference between total labor minutes per order and the shared target. Missing labor in any category is pending rather than zero. Time averages use the previous 30 operating cycles strictly before the report date, even when that extends beyond the two-month spreadsheet display: each category’s minutes/order is that category’s total labor minutes divided by total orders. The total time average uses all three categories. The email names the averaging dates and explains this calculation. Each Tuesday and Friday/Saturday cycle counts as one operating day. Missing historical labor holds the affected average instead of silently skipping that day. Short histories disclose the available day count. Email uses the existing SMTP/Gmail configuration.

Install the line in [`scripts/pack-day-efficiency-email.cron`](../scripts/pack-day-efficiency-email.cron) in the server's UTC crontab. It runs at 17:00 and 18:00 UTC on Wednesday and Sunday; `--scheduled` sends only when the local Pacific time is 10:00 AM, covering both daylight and standard time. This is after the daily 3:40 AM Pacific order pull. Cron output goes to `tmp/pack-day-efficiency-email.log`.

Preview the Tuesday report without sending mail:

```bash
node --env-file=.env apps/api/scripts/emailPackDayEfficiency.js --dry-run --cycle-date=2026-10-13
```

To send a sample with a distinct subject and a Message-ID based on the sample content (revised samples for the same date have different IDs), add `--sample` and omit `--dry-run`. To restrict a sample to yourself, set `PACK_DAY_EFFICIENCY_EMAIL_TO` explicitly.

For an intentional manual send, omit `--dry-run` and supply the cycle date. The scheduled command uses `--scheduled` and always selects the previous Pacific day.

Both summaries put subscriber counts, order averages, and sales versus the same-year average under GIVENS. Regular subscribers are active subscription plans excluding employee tiers; SNAP price-list members are counted separately. The subscription export does not name the membership tier, so employee subscriptions are identified by the current $100, $150, and $250 monthly plan amounts. Monthly order averages are weighted by order count, and monthly sales are compared with the average published month in the same year. The forecast tab has editable projected counts beside the current counts; its base GP and exit assumptions are below the main table.

Optional automation tuning:

- `LOCAL_LINE_AUTOMATION_ORDER_CUTOFF`, default `2026-01-01T00:00:00.000Z`.
- `LOCAL_LINE_AUTOMATION_JOB_TIMEOUT_MS`, default 3 hours.
- `LOCAL_LINE_AUTOMATION_DASHBOARD_MAX_PULL_AGE_HOURS`, default 26 hours.
- `LOCAL_LINE_JOB_STALE_SECONDS`, default 1800 seconds before an old queued/running job is marked stale.
- `LL_ORDER_FETCH_TIMEOUT_MS`, default 60000 ms (15–120 second bounds) for slow Local Line order reads. Other request timeouts are unchanged. Explicit operational recoveries can use the API's opened, fulfillment and payment date filters and retain that scope in their job receipt.

### Dashboard supplier costs and KPI summary

The weekly dashboard begins with Total Subscribers, Net Profit, and Pack / Delivery / Pickup (min/order). These are the existing metrics moved above Givens; all formulas use label-based references, including weighted labor minutes per order. Monthly layout and manually maintained inputs are preserved.

Dashboard vendor costs use saved order `package_unit_price` and `quantity_to_charge`, not the current product export. `dashboardVendorCosts.js` shares the historical pricing resolver and reviewed private correction ledger with `../ffcsa_scripts/localline/order_pricing.js`. Deploy that reporting repository and its private ledger alongside CSA Store; `DASHBOARD_ORDER_PRICING_MODULE` can override the module path. Missing pricing rules block publishing rather than silently omitting corrections.

Order-cache refreshes reconcile export retail totals with saved order details before calculating supplier costs. Missing/stale details are refreshed read-only from Local Line. Verified pricing snapshots are stored under `_dashboardVendorCost` in each reporting row's JSON; the underlying Local Line order and local order snapshot are unchanged. Dashboard publication also repairs older reporting rows transactionally and rejects concurrent cache changes. Custom charges without catalog product IDs retain their previous recorded cost and appear as `customRowsRetained` in the publication receipt. Membership rows remain outside vendor COGS.

Regression checks: `node --test apps/api/lib/dashboardPublisher.test.js apps/api/lib/dashboardVendorCosts.test.js apps/api/lib/dashboardFulfillmentEfficiency.test.js`.
