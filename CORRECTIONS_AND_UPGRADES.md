# Corrections, improvements, and upgrade status

Date: 11 December 2026, Africa/Accra.

## Delivery status

The corrections are implemented locally on `audit/production-corrections-2026-12-11`, based on production's reported revision `0e7bcd91d998222999ddf0d8fdcffdba8780f640`. Newer production features were preserved. Nothing has been deployed, charged, refunded, emailed, called, or published during this work.

This document distinguishes implemented corrections from features that still need provider integration, configuration, or production acceptance. It is not a claim that every third-party service is now live.

## Implemented corrections

| Audit finding | Correction |
| --- | --- |
| Unauthenticated Hubtel payment callbacks | Retired the unused Hubtel checkout, callback, and transaction lookup with HTTP 410. These paths cannot alter payment records. SMS and OTP remain available. |
| Client-priced Hubtel payments and missing transaction ownership | Removed the unsafe legacy payment flow rather than maintaining a second, incomplete checkout provider. Administrative historical payment records remain available. |
| Growth and Scale monthly allowances | Credit accounting reads `credits_per_month`; legacy names map to Growth 2,000 and Scale 6,000. Wallets track the allowance already granted, preventing repeated upgrade grants. |
| Upgrade allowance timing | A verified paid upgrade immediately adds the allowance difference. Purchased credits and existing usage are preserved. Ordinary downgrades take effect on the monthly reset; verified reversals reduce unspent allowance. |
| Plan refunds and disputes | Plan reversals no longer enter credit-lot refund logic. New purchases record subscription provenance and a previous-subscription snapshot. Refunds restore a valid previous period or revoke only the matching current purchase. Later purchases and manual grants are preserved. |
| Historical/partial plan reversals | Historical purchases without reliable provenance and partial plan refunds create review incidents instead of guessing which entitlement to remove. Multiple processed partial refunds totaling a full payment are recognized as a full refund. |
| Refund initiation | Added an administrator-only Paystack refund endpoint, reason validation, stable provider refund references, a refund feature flag, and a payment-screen confirmation form. A request is not presented as completed settlement. |
| Credits spent after provider work | Added durable credit reservations, transactional settlement, idempotent completion, and release after definite failures. Shared paid text calls, structured agent proposals, Nova manual generation, and Nova media workflows use holds before vendor work. |
| Ambiguous generation failures | Submitted operations with uncertain outcomes retain their hold for reconciliation. Unsubmitted expired holds are safely recovered. Administrators can inspect and resolve uncertain submissions with an audited reason. |
| Fake generation success | Removed manual SVG-poster and stock-video substitutions. Nova workflow videos also fail clearly when no provider is configured. Production agent execution no longer quietly returns canned proposals after provider failure. Development fallback proposals carry a demo marker. |
| Unsupported connector synchronization | Added a capability endpoint. Unsupported creation and activation return HTTP 501; existing jobs remain readable/deletable. The dashboard disables execution and explains that saved jobs do not synchronize data. |
| Silent sales simulation | Only the explicit `simulator` setting selects simulation. Unknown provider values fail. The conservative disabled-by-default policy remains. |
| Agent scheduling | Added durable per-slot executions, atomic claims, UTC schedule calculation, catch-up for the latest missed slot, heartbeat records, visible failed/unknown runs, and minute-level polling. Interrupted submitted work is not blindly repeated. |
| False proposal creation counts | Failed proposal inserts propagate rather than incrementing a successful creation count. |
| Publishing and team limits | Added shared publication admission and atomic team-seat checks. Main distribution paths and staged Instagram publishing check capacity before the remote publish. Team admission serializes on the organization owner's account across owned organizations. |
| Subscription metrics | Expired prepaid subscriptions no longer contribute to active-plan metrics. Cancellation records the request timestamp. |
| Administrative plan assignment | Plan selection and duration are validated; subscription and user updates are transactional. New grants receive finite periods and clear stale purchase provenance. |
| Stale assistant context | Credit context reads usable `credits - reserved_credits`; plan context excludes expired subscriptions. |
| Misleading readiness signals | Admin overview separates live checkout configuration from verified settlement. New live non-USD checkout requires an explicit conversion rate. Verification and refund processing remain available even when new checkout is blocked. |
| Hidden worker failures | Timer execution records start, completion, failure, and local overlap state. Credit/agent operation monitoring also exposes durable unresolved records. |
| Social login configuration failures | Database errors return HTTP 503 instead of masquerading as a successfully configured empty provider list. |
| Production test credits | The million-credit development grant cannot run under `NODE_ENV=production`, even if its development flag is accidentally enabled. |
| Pricing drift | Public pricing exposes configured monthly credits. Administrative plan inputs reject negative prices, invalid discounts, and malformed limits. Newly created named plans receive appropriate allowance defaults. |

The public production plan descriptions were checked before setting fallback limits: Starter has 60 social posts and one team seat; Growth has 250 and five; Scale has unlimited social posts and fifteen. Explicit plan-table limits take precedence. The shared social-account quotas now match Starter's three and Growth's ten advertised integrations; Scale's social-account cap is effectively unlimited. Other connector types remain distinct capabilities.

## Operational endpoints

- `GET /api/admin/overview`: process worker status and payment readiness, without secrets.
- `GET /api/admin/credits/monitoring`: unresolved generation holds, failed agent runs, payment/refund incidents.
- `POST /api/admin/credits/reservations/:id/resolve`: administrator reconciliation of an uncertain or stale provider submission. Requires `delivered`, `actualCredits`, and a reason. Confirm delivery at the provider before using it.
- `POST /api/admin/paystack/orders/:reference/refund`: full refund request with an audited reason. Requires the refund feature flag for the payment mode.
- `GET /api/connectors/sync/capabilities`: explicit current generic-sync availability.

Refund handling uses provider-confirmed statuses. The distinction between a queued refund and a processed refund follows the [Paystack refund guide](https://paystack.com/docs/payments/refunds/) and [refund API](https://paystack.com/docs/api/refund/). Refund webhooks are processed through the durable event inbox; the browser is not the source of truth.

## Database and deployment requirements

The existing payment/credit migration entry points create the new reservation, scheduled-execution, publication-usage, and subscription-provenance structures. Existing publishing logs seed monthly quota usage. Existing wallets receive an allowance baseline without rewriting purchased-credit lots.

Payment migrations serialize across replicas using a PostgreSQL advisory lock. Successful migration records `2026.12.11-audit-corrections-v1`, which can be checked after deployment through the health response.

Run the normal build and migrations before serving this revision. Use an isolated PostgreSQL environment first, take the normal production backup, and compare the final release against the actual deployed SHA. Do not deploy the older October checkout.

Do not roll back to code that cannot reconcile new submitted holds while those holds are outstanding. Drain or reconcile uncertain generations and agent executions before reverting worker code. Schema changes are additive; this change does not delete production payment history.

## Validation

The latest completed regression run before final delivery passed 426 tests with zero failures. Ten tests were skipped: nine PostgreSQL integration groups and the FFmpeg media test. New tests cover retired callback safety, configured credit allowances, unknown sales providers, explicit currency conversion, quota failure before remote work, worker overlap/failure reporting, refund provenance/replay behavior, and visible scheduled-agent failures. An additional PostgreSQL test covers concurrent holds, settlement replay, uncertainty, release, and immediate upgrades.

Production web/API builds and TypeScript checks are run through the normal build command. Generated build identity and schema fingerprints are not evidence that uncommitted local changes have been deployed. Local logs are `audit-corrections-tests.log` and `audit-corrections-build.log`.

PostgreSQL integration tests require an isolated `TEST_DATABASE_URL`. No suitable local database was configured; Docker's daemon was unavailable. The financial migration and concurrency tests must pass in CI or staging before release. FFmpeg must be installed to run the video-joining integration test.

## Remaining upgrades and acceptance work

### Generic connector adapters

Generic connector sync is still unavailable. The correction prevents false capability claims; it does not fabricate adapters. Each advertised provider needs authenticated fetching, field mapping, tenant scoping, pagination, rate-limit handling, incremental cursors, deletion/conflict policy, and retry-safe writes. Enable a provider only after a real sandbox synchronization and a replay test.

### Unified entitlements

Monthly credits now use the plan table, while some other quotas still use tier defaults. Move remaining account, automation, webhook, schedule, and seat entitlements to explicit plan fields. Native blog publication and every alternative import/publication path should join a single quota policy before advertising one universal post count. Validate whether the product counts a cross-post once or once per destination; the remote publishing guard counts each destination attempt, retains uncertain attempts, and releases definitive failures.

### Provider and production acceptance

Verify the actual production Paystack live mode, credentials, enabled state, currency conversion, webhook destination, successful checkout, exactly-once invoice/entitlement grant, refund, and replay. Live mode is not enabled automatically by this change.

Complete an authorized OAuth and publication test per offered social platform. Verify scopes, app review, redirect URLs, token refresh, accessible media, final remote post IDs, and analytics freshness. Replace obsolete saved callback hostnames in provider consoles and encrypted production settings after checking the intended deployment. Local environment files do not prove which production values are used.

Verify Gmail refresh/sync, WordPress application credentials, actual campaign delivery/unsubscribe/signed engagement events, SMTP where selected, and Vapi phone-number/consent/webhook behavior. Social publishing integrations and social login providers have separate configuration.

### Financial operations

Review historical refunds and partial refunds manually where purchase provenance is missing or ambiguous. Dispute resolution requires a verified operator/provider outcome; this change does not automatically infer that a resolved dispute was won. New generation holds also need operator reconciliation when a timeout leaves delivery uncertain.

Extend the common reservation contract to remaining independent provider endpoints and research SDK calls before claiming that every provider operation uses one accounting engine. Do not remove their existing accounting until replacement coverage verifies price limits, success, timeout, replay, and recovery.

### Observability and performance

Worker telemetry in admin overview is process-local and resets on restart. Persist worker heartbeats across replicas, alert on queue age and stale executions, and move long-running work to dedicated workers as workload grows. Some existing workers internally catch errors; inspect their durable job status as well as the timer result.

The large editor/admin bundle warning remains. Split editor-only dependencies and load them when the relevant tool opens, then measure real browser navigation and editing performance. Browser acceptance should cover pricing, checkout return, refund confirmation, scheduling, connector availability, media editing, export, and reload.

### Release gate

Do not claim that all integrations are live until the provider-specific acceptance evidence exists. Release only after the isolated PostgreSQL checks, schema review, and staging walkthrough pass. External charges, refunds, calls, email delivery, and social publication require an explicitly authorized production acceptance action.
## Campaign and memory upgrades — December 12, 2026

Campaign Studio (`/campaign-studio`) creates a reviewable credit estimate, then generates drafts in durable batches of 12. Campaigns support 1–90 days, 1–240 posts per day, a daily total shared across platforms or repeated per platform, and up to 10,000 posts per campaign. Larger requests must be split into campaigns. Planning supports eight platform families and normalizes each requested format to the destination platform. Thirty days at 12 posts per day creates 360 posts on one platform, or 1,080 posts across three platforms when the per-platform option is selected. Native platform rules, subscription publication quotas, provider rate limits, and available credits still apply.

Campaign progress survives restarts through persisted batches, fixed post IDs, saved copy/media checkpoints, database leases, and idempotent credit events. Start and resume require explicit spending confirmation. Pause and cancel stop subsequent batches while preserving drafts; an active batch may finish. Missing media prevents scheduling and pauses campaign advancement. A confirmed provider result is stored before settlement and reused on recovery. Uncertain provider delivery retains its reservation and requires reconciliation rather than an automatic paid replay. Provider-library outages fall back to direct references when supported.

Preference memory is editable and deletable from Memory → Preferences and chat settings, with scopes for all, text, image, and video tasks. Shared context reads current personalization on every task rather than relying on a process cache. Business memory compilation excludes dedicated image-reference categories. Visual references, uploaded images, products, locations, and named characters are available in Memory → Images. Character sheets can be generated through the existing priced image tool with `save_as_character`; saved character names can be selected for campaign visuals and multi-scene videos. Identity consistency depends on the selected provider and model; generated content still needs review.

The campaign planner reads recent titles and openings to reduce repeated angles across batches. Copy generation uses business facts, audience context, custom instructions, growth strategy, and preference memory. Image-only style examples are excluded from general writing context. Deleting an image example removes its linked preference, clears its summary, and rebuilds the active provider kit. This removes it from future local generation context; it is not a guarantee of provider-side archival erasure.

Paystack now supports the timestamped `Paystack-Signature` header using per-mode signing secrets, a 300-second replay window, raw-body validation, and overlapping rotation signatures. Legacy `x-paystack-signature` remains supported when the timestamped header is absent. Configure the signing secret in Payment Management or `PAYSTACK_TEST_SIGNING_SECRET` / `PAYSTACK_LIVE_SIGNING_SECRET` when migrating. Source: https://paystack.com/docs/payments/webhooks/.

Local regression validation currently passes 434 tests with zero failures; 12 PostgreSQL/FFmpeg checks require CI. The web/API production build completes, with the existing large admin-bundle warning. GitHub CI now also runs on audit branches to validate the isolated PostgreSQL migration, payment, reservation, campaign, and real FFmpeg paths before production promotion. Deployment and provider acceptance results are recorded separately below when observed.
### Release validation

GitHub Actions run [48945041099](https://github.com/Daky0000/Saas/actions/runs/48945041099) passed for commit `a426f4dc`: 488 tests, 486 passed, zero failed, two skipped. The isolated PostgreSQL generation recovery and campaign pause/checkpoint tests passed, along with the real FFmpeg video join test. Production web/API builds and secret scanning also passed. A mocked-API Playwright walkthrough passed campaign estimates, explicit spending confirmation, pause/resume, memory edit/delete, visual-memory access, mobile overflow, and browser-error checks. Re-run it with `node scripts/smoke-campaign-memory.mjs` while the Vite preview runs on port 4173. This browser check does not prove live provider delivery.

### Production verification — December 12, 2026, 07:16 UTC

Production at https://marketing.dakyx.com runs commit `1376eb3e41f449b62e6d02edcd356efb4e71fb5e`, deployed successfully by Railway deployment `f16154a3-6d34-4503-bb20-1260e9812585`. The health endpoint returns HTTP 200 and database ready. Campaign Studio returns HTTP 200. Campaign, preference, and visual-memory APIs return HTTP 401 without authentication. The audit-corrections migration marker and campaign, generation-step, and credit-reservation tables are present. The public health migration marker remains the existing Autopilot marker; the new migration marker was checked directly in PostgreSQL.

[Final code CI](https://github.com/Daky0000/Saas/actions/runs/48945581598) passed production builds, 486 regression tests, and a separate 14-test application-database run with zero failures. The separate run verifies agent coordination and a complete 24-post campaign, including an invalid-copy failure, pause, retry, exact final counts, draft status, and no duplicate charges. Invalid copy now releases its reservation and can be regenerated. Uncertain provider delivery continues to retain its reservation. One older optional mixed-media chat E2E remains skipped; the new campaign E2E runs separately. Browser checks used mocked APIs and did not publish content or spend provider credits.

Production payment configuration is **not live**: Paystack is disabled, mode is `test`, and neither test nor live keys are configured in the database or environment. A currency conversion rate is also absent. The owner must add approved live keys through Admin → Payments, configure explicit currency conversion where required, set the webhook to `https://marketing.dakyx.com/api/payments/paystack/webhook`, and complete an authorized payment/refund acceptance check. No credentials, payment mode, or merchant settings were fabricated or switched by this release.

Production has a saved Magnific key and enabled NVIDIA/partner-proxy configuration. Presence is not proof of provider validity or available balance; no paid generation was performed during this audit. The configured paid Anthropic model is `claude-opus-4-8`; validate the paid-provider model and credentials before relying on that fallback. Free-model proxy availability also needs a real authorized generation before a commercial-readiness claim.

The social-token monitor ran after deployment and reported one renewal. Some stored connections remain flagged: LinkedIn and Pinterest for token expiry, Threads for an undecryptable stored token, and TikTok/X for a missing refresh token. Review the flagged account in Integrations; reconnect where renewal cannot complete. Gmail/Google Calendar also have expired access-token records but possess refresh credentials and use their own renewal paths, so expiry alone does not establish failure. Other connections marked connected are not a substitute for platform-specific publishing and analytics acceptance.

Generic connector adapters and the other provider acceptance work listed above remain outstanding. This deployment does not establish that every advertised integration is live or that conversion results are guaranteed.



