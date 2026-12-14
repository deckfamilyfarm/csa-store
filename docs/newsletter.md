# Deck Family Farm Newsletter and Blog

## Local review

Use the isolated CSA Store database and the existing local development server. The archive is at [localhost:5176/newsletter](http://127.0.0.1:5176/newsletter/), and the blog is at [localhost:5176/newsletter/blog](http://127.0.0.1:5176/newsletter/blog). Sign in at [Blog & Newsletter admin](http://127.0.0.1:5176/admin?section=newsletter). Through **Admin → Users**, assign **Blog/Newsletter Editor** to a CSA user. Editors can save and preview drafts, publish blog posts, and change the title, summary, or visibility of a sent issue.

```sh
npm --prefix apps/api run migrate:newsletter -- --local --check
npm --prefix apps/api run migrate:newsletter -- --local --apply
npm --prefix apps/api run import:newsletter-wix -- --local --apply
npm run dev
```

The newsroom tables require the explicit migration. The Wix import downloads the published article bodies and supported images into the selected database. Each source URL imports once. The JSON report lists failed posts and media that needs attention. Save the report outside version control. Review reported media and the newest, oldest, and topic-filtered posts before cutover.

The local site's **Newsletter** menu opens the archive. **Read full issue** opens the complete saved issue. To load real issues into the isolated database, make `BREVO_API_KEY` and `BREVO_NEWSLETTER_LIST_ID` available in the command's environment and run `npm --prefix apps/api run sync:newsletter-brevo -- --local --apply`. Each issue must pass the same list and send checks as production.

## Server deployment

On December 14, 2026, `newsletter.deckfamilyfarm.com` and `store.deckfamilyfarm.com` both resolved to `146.190.123.155`. The newsletter hostname answered over HTTPS and its `/api/health` returned `{"ok":true}`. The newsletter endpoint returned HTTP 404 on the deployed build. The existing hostname, certificate, and proxy are ready for the application deploy.

From the existing server checkout, install the locked dependencies, migrate the newsletter tables, import the Wix archive while the old URLs still work, then rebuild and restart the shared PM2 process. Use the same Node installation as the running store.

```sh
cd /home/jdeck/code/csa-store
git pull --ff-only origin main
npm ci
npm --prefix apps/api ci
npm --prefix design/template/vite-app ci
npm --prefix apps/api run migrate:newsletter -- --check
npm --prefix apps/api run migrate:newsletter -- --apply
npm --prefix apps/api run import:newsletter-wix -- --apply
npm --prefix design/template/vite-app run build
pm2 restart store
curl -fsS https://newsletter.deckfamilyfarm.com/api/health
curl -fsS https://newsletter.deckfamilyfarm.com/api/newsletter/entries/blog
curl -fsS https://newsletter.deckfamilyfarm.com/api/newsletter/entries/issue
```

An empty issue list is expected until the first Brevo import. Open the hostname in a browser and follow a Blog Entries link to verify the frontend and deep links.

If you move the app to a new server, point the newsletter DNS record to the same host as the store and add its nginx virtual host. Proxy all paths to the existing CSA Store upstream at `http://127.0.0.1:5176` and pass `proxy_set_header Host $host;`. The frontend selects the newsletter site by hostname. Use the [existing merchandise nginx configuration](../deploy/nginx/merchandise.deckfamilyfarm.com.conf) as the template for a new HTTP site, changing the `server_name`. Validate and reload with `sudo nginx -t && sudo systemctl reload nginx`, then issue HTTPS with `sudo certbot --nginx -d newsletter.deckfamilyfarm.com --redirect` if the certificate is missing.

## Brevo and Wix cutover

1. Set `BREVO_API_KEY` and `BREVO_NEWSLETTER_LIST_ID=109` in the server's environment or its workspace `.env`. List 109 is **Full Farm Confirmed Subscribers**. A campaign needs a sent date and a positive send count for that list. The sync uses campaign IDs to preserve editorial edits and hidden issues on every run. The December 12 issue in the local preview was a one-time inclusion from the Tuesday and Saturday drop segments. [Brevo campaign reports](https://developers.brevo.com/reference/get-email-campaign)
2. Check eligible historical issues with `npm --prefix apps/api run sync:newsletter-brevo -- --check`. Run the same command with `--apply` to publish eligible issues. Then install a job every 15 minutes using your usual scheduler log. Review failed imports and unverified sends in the JSON report. Existing public issues stay in the database if Brevo is unavailable.

   ```cron
   */15 * * * * cd /home/jdeck/code/csa-store && npm --prefix apps/api run sync:newsletter-brevo -- --apply
   ```

3. In Wix, update the site's Newsletter menu and use the URL Redirect Manager to send `/blog` to `https://newsletter.deckfamilyfarm.com/`. Free the old Wix path if Wix reports a conflict with the published listing. For each imported post, map the original `/post/<slug>` to the same path on the newsletter host. Verify the app serves each target before changing the Wix URLs. Keep the Wix content available until spot checks of the archive, old post URLs, and imported media pass. [Wix URL Redirect Manager](https://support.wix.com/en/article/setting-up-a-301-redirect-for-a-page-on-your-site)

## Verification

```sh
python3 scripts/test-stabilization.py --docker
npm --prefix design/template/vite-app run build
```

The newsletter integration test uses disposable MySQL and a mocked Brevo API. It covers the editor permission, anonymous draft and image access, version conflicts, repeat imports, and automatic publication from verified sends.
