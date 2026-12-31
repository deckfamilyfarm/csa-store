# Farm website discoverability and cutover

The homepage, Full Farm signup, Delivery & Pickup guide, and five city pages serve buying and fulfillment details in the initial HTML. The city pages also link to the live address checker and guest catalog. Their Organization and Service data describes the farm and its fulfillment areas. Product availability and prices come from the guest catalog.

## Fulfillment review

- [Full Farm pickup and delivery](https://subscribe.deckfamilyfarm.com/#locations) and the [public fulfillment schedule](https://subscribe.deckfamilyfarm.com/api/drop-sites) were checked on December 30, 2026. The delivery routes serve eligible Corvallis addresses on Saturday and eligible Eugene, Springfield and Junction City addresses on Tuesday. Portland and Salem have pickup options. The individual city pages include the regular Pacific-time cutoffs and refer customers to checkout for the dated schedule.
- Update [the buying and delivery content](../../design/template/vite-app/src/farmBuying.js) when Local Line changes a route, delivery fee, regular deadline or pickup location. Keep pickup host contact and access details in the fulfillment instructions.

## Before switching the farm domain

1. Review the [Wix URL map](url-map.json). The 240 mapped paths include 209 redirects, 15 retained URLs, 3 retired URLs and 13 author profiles awaiting a destination. The redirect tests cover query parameters, including a campaign link landing on a page with its own query parameters. Check off the author paths after the farm chooses destinations or retires them.
2. Move the three newest Wix tour listings into the production event editor and confirm that the original slugs, dates, descriptions, covers and registration paths work. Verify the eight previously migrated event details and the newsletter archive after cutover.

   - [Early Spring Tour 2027, April 3](https://www.deckfamilyfarm.com/event-details/early-spring-tour-2027)
   - [Spring Tour, May 15](https://www.deckfamilyfarm.com/event-details/spring-tour-1)
   - [Early Summer Tour, June 26](https://www.deckfamilyfarm.com/event-details/early-summer-tour-2)

3. Verify access to the [Search Console domain property](https://search.google.com/search-console). The audit account could not see the farm property. Establish ownership or request access before cutover. Save the current indexed pages, referring search queries and top landing pages while Wix is serving them.
4. After cutover, submit `https://www.deckfamilyfarm.com/sitemap.xml` and inspect the canonical homepage, delivery guide, each city page and representative old redirects. Inspect the signup host separately and submit its sitemap if that host is switched to this build. Inspect a legacy post through to its live newsletter entry. Verify that the public robots file allows Googlebot and OAI-SearchBot, that public pages lack `noindex`, and that the preview still requires its share session and serves `noindex`.

## Measurement

- The GA4 property showed 2,251 sessions from December 3–30, 2026, including 1,012 Organic Search sessions and 37 attributed to ChatGPT. The acquisition report showed zero key events for the period. These are browser sessions. Count bot and API requests separately in HTTP logs, and verify OpenAI crawler traffic against its published IP ranges where classification matters. [GA4 acquisition report](https://analytics.google.com/analytics/web/#/a5333851p390633672/reports/explorer?r=lifecycle-traffic-acquisition-v2) · [OpenAI crawler documentation](https://developers.openai.com/api/docs/bots)
- The release candidate sends `shop_click` and `join_full_farm_click` from the farm buying pages on their public hosts. `shop_click` also covers the shared Shop menu and signup’s guest-shop link. These are handoff clicks. Verify them in Tag Assistant or GA4 DebugView after the candidate is on the public hosts. The staff preview does not send these events.
- Compare the Google tag and client/session continuity on the farm website, public signup, and Local Line storefront. Check the `_gl` linker where needed and look for self-referrals in GA4. Local Line’s standard integration only tracks page views. Treat completed memberships and purchases as unverified until a real, authorized conversion signal is observed. If approved, use confirmed membership activations and paid Local Line orders as the event sources and deduplicate by their corresponding IDs. A submitted signup inquiry is a lead. [Google cross-domain measurement](https://support.google.com/analytics/answer/10071811?hl=en) · [Local Line analytics](https://support.localline.ca/kb/suppliers/storefront/analytics-and-tracking)
