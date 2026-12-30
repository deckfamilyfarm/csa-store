# Deck Family Farm Newsletter and Blog

## Local review

Use the isolated CSA Store database and the existing local development server. The [newsletter homepage](http://127.0.0.1:5176/newsletter/) opens the latest published issue. Browse earlier issues in the [Newsletter Archive](http://127.0.0.1:5176/newsletter/archive) or go to [Blog Entries](http://127.0.0.1:5176/newsletter/blog). Sign in at [Blog & Newsletter admin](http://127.0.0.1:5176/admin?section=newsletter). Through **Admin → Users**, assign **Blog/Newsletter Editor** to a CSA user. Editors can save and preview drafts, publish blog posts, and change the title, summary, or visibility of a sent issue.

```sh
npm --prefix apps/api run migrate:newsletter -- --local --check
npm --prefix apps/api run migrate:newsletter -- --local --apply
npm --prefix apps/api run import:newsletter-wix -- --local --apply
npm run dev
```

The newsroom tables require the explicit migration. The Wix import reads the published [farm blog archive](https://www.deckfamilyfarm.com/farm-blog-archive) and downloads article content and full-size images into the selected database. Each source URL imports once. The JSON report lists failed posts and media that needs attention. Save the report outside version control. Review reported media and the newest, oldest, and topic-filtered posts before cutover.

To review legacy inline photos in the local archive, run `npm --prefix apps/api run import:newsletter-wix -- --local --repair-body-photos --check`. Use `--apply` in place of `--check` to replace low-resolution images when the published article's text, links, and photo order match its Wix source. Posts with unpublished edits stay available for editorial review.

To recover legacy photo galleries that show up as empty bullets, run the same command with `--repair-galleries` in place of `--repair-body-photos`. The repair compares the published lists with their Wix source, downloads the missing gallery photos, and removes empty list items.

The **Newsletter** tab opens the latest issue and links to the archive. **Read full issue** in the archive opens a permanent issue link. The signup banner on the newsletter and blog pages opens the hosted Brevo form and uses `VITE_BREVO_SIGNUP_FORM_URL` when configured. To load real issues into the isolated database, make `BREVO_API_KEY` and `BREVO_NEWSLETTER_LIST_ID` available in the command's environment and run `npm --prefix apps/api run sync:newsletter-brevo -- --local --apply`. Each issue must pass the same list and send checks as production.

### Farm media from the Wix archive

The local preview automatically uses `tmp/wix-archive/published-images/farm-site` when it exists. Set `NEWSLETTER_FARM_MEDIA_DIR` to an absolute path to use a different folder. Keep legacy shop images and private Wix exports outside the picker directory.

```sh
NEWSLETTER_FARM_MEDIA_DIR="$PWD/tmp/wix-archive/published-images/farm-site" npm run dev
```

In **Blog & Newsletter**, choose **Farm image** for the body or **Choose from farm media** for the cover. Search by filename, select an image, and preview the draft. An image must fit the existing editor limits, including the 12 MB upload limit. The picker copies the selected image into the existing editorial image store and only makes it public through normal newsletter publication. Keep the original files in the archive.

If the archive moves to DigitalOcean Spaces, use a separate private farm-media Space and sync a reviewed image folder to the application server for the picker. Give the archive its own access credentials and keep private records in restricted backup storage.

## Server deployment

From the existing server checkout, install the locked dependencies, migrate the newsletter tables, import the Wix archive, then rebuild and restart the shared PM2 process. Use the same Node installation as the running store.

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

For an archive that was imported before these fixes, review the gallery and inline photo repairs from the server checkout. Each command reports which posts are ready for repair. Replace `--check` with `--apply` to write the reviewed changes. Run the gallery repair first so the inline photo check can compare the complete photo sequence.

```sh
npm --prefix apps/api run import:newsletter-wix -- --repair-galleries --check
npm --prefix apps/api run import:newsletter-wix -- --repair-body-photos --check
```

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
