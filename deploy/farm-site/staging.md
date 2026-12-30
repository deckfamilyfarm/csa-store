# Deck Family Farm staging on App Platform

The staging service is a separate read-only entry point for the farm website. Reviewers can browse the farm pages, eight synthetic event fixtures, and a sample catalog and orders. The production CSAs, store checkout, newsletter signup, contact forms, liability forms and admin workflows are unavailable in this build.

## Isolation

- Create the app with the configuration in `staging.app.yaml` and use its generated hostname. Leave custom domains and DNS alone.
- Use the existing `ffcsa` MySQL cluster in NYC3 and the `test_store` database. The username is fixed as `dff_staging_reader`. Grant SELECT on `staging_identity`, `staging_fixtures` and `farm_events` individually. The process refuses to start if its grants differ or the synthetic database marker is missing.
- Configure `FARM_STAGING_DB_HOST`, `FARM_STAGING_DB_PORT`, `FARM_STAGING_DB_CA`, `FARM_STAGING_DB_PASSWORD` and `FARM_STAGING_PREVIEW_PASSWORD` as runtime values. Use encrypted secrets for the passwords. Copy the CA from the cluster’s **Download CA certificate** option. The preview username is `preview`.
- If the cluster already has a trusted-sources allowlist, add only this App Platform application. Keep the existing entries. Leave the database component unattached so it cannot inject a database admin URL.
- The run command uses a separate server that does not load production modules or a shared env file. The build uses a separate frontend entry point without the production checkout or Brevo components. Keep all provider credentials and scheduled jobs out of the app.
- Health checks use `/api/health`. All other routes require preview authentication. Run `node scripts/check-farm-staging.mjs https://<app-host>` with the preview password in the environment. The check covers synthetic records, blocked writes and provider endpoints, and the reviewed URL map. Off-site production redirects appear as a response header instead of navigating out of staging.

For password-free sharing of the synthetic site, set the app's runtime `FARM_STAGING_PUBLIC_REVIEW` to `true`. The entire preview can then be opened by anyone with the URL. The `noindex` header, synthetic database checks, and write blocks still apply. Run `node scripts/check-farm-staging.mjs https://<app-host> --public-review` with no credentials. Remove the setting to restore preview authentication.

## Scheduled jobs on App Platform

In the app, choose **Add components → Create resources from source code**. Select the job’s branch, set its **Run Command**, then set **Job Trigger → On a schedule**. For a daily 7 a.m. Pacific run, use `0 7 * * *` with the `America/Los_Angeles` time zone. The app spec supports both fields directly:

```yaml
jobs:
  - name: example-maintenance
    kind: SCHEDULED
    schedule:
      cron: "0 7 * * *"
      time_zone: America/Los_Angeles
```

This fragment needs a source, run command and any job-specific settings. View results under **Activity → Jobs**. The platform’s shortest schedule is 15 minutes. Leave jobs out of the isolated staging spec. A job that sends email, charges cards, or mutates live data belongs in a separately reviewed production rollout.
