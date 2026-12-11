# Foley Idea Studio — planning-only release candidate

Prepared December 10, 2026. This candidate is for review in a feature branch and draft pull request, not for merging or publishing. The live Vercel website remains separate.

## Visitor experience

Three guided starting paths help visitors shape a new idea, refine a pasted plan, or improve an existing app. Focused questions lead to an editable first-release brief. Visitors can copy or download Markdown without an account or email address. Working inputs remain in page memory; refreshing or leaving clears them. No external Studio analytics collector is installed.

The contact link opens the existing, separate inquiry form. It does not transfer answers or attach the brief. The production film, captions, wordmark, coin/favicon assets, contact page and inquiry sending code are unchanged.

## Repository and host facts

The candidate is based on production repository `tfoley44/thecollective`, branch `main`, commit `e45c4a726579c191568968e64480187c441fb96a`. Reviewed Studio runtime source comes from separate Development commit `70b567c8fedcc11ee60eb0d1af78f80be8ec1ef4`; Development history, private documents, environment files, vaults, database migrations and live-data fixture scripts are not imported.

The December 10 read-only inspection verified Vercel project `thecollective`, Next.js, Node.js 24.x, a READY production deployment of `e45c4a7`, and the root-domain alias binding to that deployment. Both root and `www` domains were verified; `www` redirects with 308 to `https://thefoleycollective.com/`.

`NEXT_PUBLIC_SITE_URL`, `INQUIRY_FROM_EMAIL` and `RESEND_API_KEY` were present in Production and Preview. Their values were not decrypted. Presence is not verification of sender validity, the configured origin value, or inbox delivery. The four Studio activation switches were absent, and the reviewed source defaults them off.

## Non-publishing branch guard

`vercel.json` contains this branch-specific rule:

```json
{
  "git": {
    "deploymentEnabled": {
      "feature/planning-only-idea-studio": false
    }
  }
}
```

Vercel documents this setting as preventing commits on the named branch from triggering deployments. Unspecified branches retain their existing behavior. The rule does not disable `main`, does not change Vercel project settings or DNS, and does not prevent a separately requested manual deployment. Opening a draft PR is not release approval. Do not merge, enable auto-merge, manually deploy, or create a Preview deployment without separate authorization. Do not rename this branch without updating the rule first.

Reference: https://vercel.com/docs/project-configuration/git-configuration

## Future release configuration — not applied by this PR

Before any separately approved Preview or release, verify settings in that environment. Preserve existing inquiry configuration. Never copy Development secrets or enter dummy credentials.

| Variable                         | Limited-release setting                                                                       |
| -------------------------------- | --------------------------------------------------------------------------------------------- |
| `STUDIO_AI_ENABLED`              | `false`                                                                                       |
| `STUDIO_STORAGE_ENABLED`         | `false`                                                                                       |
| `STUDIO_NOTIFICATIONS_ENABLED`   | `false`                                                                                       |
| `STUDIO_PROVIDER_EVENTS_ENABLED` | `false`                                                                                       |
| `NEXT_PUBLIC_SITE_URL`           | Verify `https://thefoleycollective.com` for Production, without a path or trailing slash      |
| `RESEND_API_KEY`                 | Preserve the existing server-only sending key                                                 |
| `INQUIRY_FROM_EMAIL`             | Preserve the existing sender on the verified sending domain                                   |
| `INQUIRY_ALLOWED_ORIGINS`        | Preserve only approved additional origins; do not add arbitrary Preview origins to Production |

No new Studio credentials or migrations are needed for local guided planning. Keep the Next.js server build and `.next` output. Do not configure the separate Manus production path merely to clear its earlier missing-secret error.

## Inactive retained code and limitations

Reviewed AI, encrypted-review, notification, provider-event and staff modules are retained to avoid rewriting reviewed component dependencies. Their inclusion does not activate, provision, or certify those services. No Studio credentials exist in the inspected Vercel project. New AI planning, review ingestion, notification dispatch and provider-event handling require their explicit switches and valid credentials.

The four switches are **not a universal backend shutdown**. Staff authentication/review operations and existing consent confirmation/withdrawal use their own credential and authorization checks. Complete Studio credentials can make those paths operational even with ingestion switches off. Do not add such credentials as part of this release. A noindexed staff login shell and consent action pages can render without credentials; their protected data operations remain unavailable.

Database schemas, lifecycle execution, encrypted review activation, retention/key-custody approval, recovery validation, notification scheduling, provider registration, marketing and new film work remain deferred. This PR does not claim the complete backend is production-ready.

## Validation and next approval boundary

Run the included formatter, TypeScript checks, mocked suites, normal Next.js build and Vercel manifest verifier using Node.js 24 and an environment containing no Studio/Resend credentials. Set the four flags false and the public canonical origin explicitly for the local build. Local HTTP checks must not send a real inquiry, call AI or mutate a database.

Included regressions cover the planner, browser-safe components, local interactions, mocked backend/provider handling and staff UI interactions. Development-only lifecycle/recovery/readiness, SQL, live-roundtrip and operations suites are deliberately excluded; their earlier results do not certify this branch.

Before publication, separately authorize and validate a Vercel Preview, inspect the actual environment flags and public metadata, exercise all three guided paths and copy/download, confirm unavailable AI/review controls stay hidden, and check the preserved film/favicon/inquiry experience. Only after explicit publication approval should this PR be merged or deployed. Inbox delivery needs a separately authorized live inquiry test; mocked acceptance is not inbox proof. Retain the current production deployment for rollback.

## Verification record — December 10, 2026

The integrated candidate passed frozen dependency installation, formatting, TypeScript, all **209 included mocked tests**, the normal Next.js production build and the Vercel manifest verifier on **Node.js 24.24.0**. Tests reported zero failures, skips or cancellations. Existing package resolutions remained unchanged; the lockfile additions support only the three Studio dependencies.

A temporary loopback-only production server passed raw HTTP checks for the homepage, Studio, contact and privacy pages, canonical metadata, unavailable AI controls/no Studio email input, preserved favicon/coin/captions, route manifest, sitemap, robots, staff noindex, protected staff endpoints, legacy 410 and ordinary 404. With no Studio credentials, protected staff data endpoints correctly returned private/no-store **503 unavailable**, not saved data. The existing inquiry endpoint was checked with GET only (405); no inquiry was sent. The temporary server was stopped afterward.

Gitleaks scanned the staged candidate diff with redacted diagnostics and reported no leaks. This is a bounded diff scan, not a guarantee about all historical repository content. These results do not constitute Vercel Preview validation, sender/inbox proof, live Auth/MFA validation or backend production certification. No remote environment settings or DNS were changed.
