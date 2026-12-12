# Codebase and production readiness audit

Audit date: 11 December 2026, UTC (Africa/Accra).

## Executive assessment

The production website and its database are online. This does not establish that payments, connected accounts, agents, or every advertised feature work end to end. There are confirmed implementation gaps and billing inconsistencies that prevent an unqualified production-readiness sign-off.

The local checkout is commit `1bbabe0924cb770b808d49d1098881242264f708` (29 October). Production identifies itself as `0e7bcd91d998222999ddf0d8fdcffdba8780f640` (15 November). Both commits exist locally. Production is newer than this checkout. Do not deploy this checkout over production without reviewing the intervening changes.

This audit includes source inspection, tests, compilation, builds, public production GET requests, and selected comparisons with the Git revision reported by production. It does not include an authenticated customer session, access to production configuration tables, a real purchase, a refund, an outbound call, an email delivery, or a social publication. No production data or configuration was changed. No credentials are reproduced here.

## Production observations

Read-only checks around 23:08–23:12 UTC returned:

| Check | Observed result | Meaning |
| --- | --- | --- |
| `https://marketing.dakyx.com/` | HTTP 200, HTML | The frontend is served. |
| `/api/health` on the same host | HTTP 200; database configured and ready | The deployed API can reach PostgreSQL. |
| Health revision | `0e7bcd91d998222999ddf0d8fdcffdba8780f640` | The local checkout is not the deployed revision. |
| Health migration version | `2026.10.29-autopilot-p0` | This is the reported migration marker, not proof that every optional table is correct. |
| `/api/pricing/plans` | HTTP 200; six active plans | Starter: $19 monthly/$190 yearly; Growth: $49/$490; Scale: $99/$990. The API supplies prices; the frontend labels them as dollars. |
| `/api/auth/providers` | HTTP 200, `providers: []` | No social sign-in provider is exposed. This may mean disabled/unconfigured providers or a swallowed query error. |
| `/api/oauth/{platform}/configured` | `true` for Facebook, Instagram, Threads, LinkedIn, Twitter, TikTok, Pinterest, Gmail, Slack | These public flags check configuration presence. They do not validate credentials, app approval, tokens, or successful operations. |
| Zoom configuration flag | `false` | Zoom is not offered as configured by this endpoint. |
| Billing subscription, credit packs, connector overview without authentication | HTTP 401 | These sampled authentication boundaries are enforced. |
| `https://contentflow-api-production.up.railway.app/api/health` and `/` | HTTP 502 | This older hostname fails to respond. Local legacy OAuth configuration still references it. |

The generic `/api/oauth/paystack/configured` flag also returns false. This endpoint uses the OAuth provider registry, while Paystack uses separate payment configuration. **It cannot establish whether Paystack is live or configured.**

## Verification results

| Verification | Result |
| --- | --- |
| API tests, `npm.cmd test` | 251 tests: 246 passed, 0 failed, 5 skipped |
| API TypeScript check | Passed |
| Web TypeScript check | Passed |
| Web production build | Passed; large-chunk warning |
| API production build | Prisma generation, TypeScript, bundle, and static copy completed |

The five skipped tests require PostgreSQL integration support: team coordination; Autopilot migrations/repository/review/calendar; independent credit accounting/recharge/refunds; DakyX linking/grants/events; and Paystack ownership/concurrency/rollback. `TEST_DATABASE_URL` was not supplied for these runs. Passing mocked and source-based tests is not a substitute for these database tests or a live payment.

The web build reports an approximately 784 kB minified AdminCardsManagement chunk, about 241 kB gzip. This is a performance concern, not a build failure. Build output and audit logs are local generated artifacts. Tracked application source was not intentionally changed.

## Findings

### 1. High — Hubtel callbacks can mark transactions successful without provider verification

Evidence: `packages/api/src/server/hubtelRoutes.ts:159`.

The public callback reads the supplied reference and status and updates `payment_transactions`. It does not authenticate the callback or independently verify the transaction with Hubtel before recording success. Anyone who obtains a reference can submit an invented status. A callback can also overwrite a previously successful status with a later failed status.

This route currently updates transaction records; it does not activate a plan or grant credits. Therefore the demonstrated impact is payment-record integrity, not a proven free-plan exploit.

Recommendation: verify the transaction server-side, compare reference, merchant, amount, currency, and final status with a stored order, and enforce idempotent state transitions. Do not trust callback fields as payment evidence.

Deployment comparison: this file is identical at the production-reported Git revision.

### 2. High — Hubtel transactions lack ownership enforcement and checkout does not fulfill purchases

Evidence: `hubtelRoutes.ts:101`, `hubtelRoutes.ts:185`.

Checkout accepts the amount from the client. Its insert does not associate the transaction with the authenticated user. Verification requires a login but looks up and updates records by reference alone and can return the provider response. Another authenticated user with a reference can query that transaction.

No plan ID, pack ID, entitlement grant, or subscription activation is connected to this Hubtel payment flow. A successful Hubtel payment is not an implemented alternative to Paystack plan/credit checkout.

Recommendation: retire this checkout if Hubtel is intended only for messaging. Otherwise implement server-priced orders, explicit ownership, verification, and transactional fulfillment.

Deployment comparison: identical file.

### 3. High — Growth and Scale receive the wrong monthly credit allowance

Evidence: `packages/api/src/server/creditAccounting.ts:9`; `packages/web/src/pages/PublicPricing.tsx:81`; `packages/api/src/db-migrations.ts:506`.

Public pricing maps Growth to 2,000 credits/month and Scale to 6,000. The allowance function uses name fragments for enterprise, agency, and pro, then returns 100 for everything else. Both production plan names, `Growth (Monthly)` and `Scale (Monthly)`, fall into the 100-credit case. Yearly variants have the same issue.

The schema already contains `credits_per_month`, but this allowance function does not read it. A verified plan purchase also does not immediately reconcile an existing wallet to the new allowance; the normal account reset runs at the next calendar-month boundary.

Recommendation: use explicit plan entitlement fields, resolve upgrades and renewal timing, and test purchases and resets for all six active plans.

Deployment comparison: the allowance function has the same mismatch in the production-reported revision, although other parts of that file have changed.

### 4. High — Plan refunds and disputes are not supported by the event fulfillment path

Evidence: `packages/api/src/server/creditJobs.ts:49`; `packages/api/src/server/creditRefunds.ts:29`.

The Paystack inbox dispatches refund and dispute events for any matched order into credit-refund handlers. `applyRefund` explicitly requires `kind === 'credits'`. A plan refund/dispute therefore cannot use this path to revoke the paid plan or reconcile its invoice. Applicable events can retry and ultimately fail while entitlement remains active.

The public pricing FAQ promises a 14-day money-back guarantee, but the implemented administrative refund reservation only accepts completely unused credit purchases. No subscription refund action appears in the inspected billing routes.

Recommendation: implement distinct plan refund/dispute handling and define access after full/partial refunds. Align the guarantee, support procedure, invoice state, and automation.

Deployment comparison: the event and credit-refund files are unchanged between the inspected commits.

### 5. High — Connector synchronization is deliberately unimplemented

Evidence: `packages/api/src/server/connectorSyncRoutes.ts:26`, `:33`, `:114`.

Jobs can be saved, edited, and scheduled, but `processDueConnectorSyncJobs` immediately returns. Manual execution returns HTTP 501. The server calls this no-op every five minutes.

The connector catalog and a connected badge therefore do not establish that CRM, commerce, or other external records are synchronized. This finding concerns the generic connector sync subsystem, not the separate Gmail/social analytics workers.

Recommendation: implement and verify each adapter before advertising synchronization. Expose capability-specific availability and prevent users from treating saved jobs as functioning sync.

Deployment comparison: identical file.

### 6. High — Some paid generation paths spend provider money before securing user credits

Evidence: `packages/api/src/server/novaRoutes.ts:2346`, `:2422`; `packages/api/src/ai-helpers.ts:166`, `:171`, `:181`.

Nova image generation reads a balance, calls the external provider, saves the result, and only then charges credits. Its precheck allows a missing wallet or failed balance query to proceed. Concurrent requests can all pass an earlier balance check; later transactional debits reject insufficient credit only after provider costs have occurred.

The ledger debit itself is transactional and prevents a simple negative-balance write. The gap is reservation before external work, not an absence of debit locking. Similar post-call charging exists in AI usage recording and scheduled agent calls.

Recommendation: reserve the estimated maximum cost before external work; settle actual usage afterward; release on failure. Keep failed debit attempts from producing misleading completed generation records.

Deployment comparison: these Nova patterns also exist in the production-reported revision.

### 7. Medium — Failed image providers can still produce a charged success response

Evidence: `novaRoutes.ts:2406`.

After Magnific, Replicate, and Freepik fail or are absent, the manual Nova image endpoint creates a deterministic SVG poster, marks the generation completed, charges one credit, and returns `success: true` with `fallback: true`. There is no production environment guard around this fallback.

The fallback flag makes the substitution observable in the response, but a successful response is not proof that the requested AI provider ran. A customer can receive a poster rather than the selected image model's output.

Recommendation: require explicit fallback consent, distinguish degraded output in the UI, and avoid charging for unexpected substitutions.

Deployment comparison: this fallback remains in the production-reported revision. Production Autopilot provider code is substantially newer than local Autopilot code; its behavior must be evaluated separately.

### 8. Medium — Sales automation defaults to simulation, and unknown provider values also simulate

Evidence: `packages/api/src/server/sales/types.ts:195`; `packages/api/src/server/sales/salesEngine.ts:65`.

The default call policy disables calls and selects `simulator`. This conservative default is appropriate, but a configured-looking sales UI is not proof of real calls. Provider selection returns the simulator for every value other than exactly `vapi`, including a typo or unexpected stored value.

Vapi code has credential checks and signed/shared-secret webhook validation covered by tests. Actual production Vapi credentials, phone-number setup, enabled policy, consent, and successful calls were not verified.

Recommendation: retain disabled-by-default calls, make simulation explicit, reject unknown providers, and verify real calls only through an explicitly authorized test.

Deployment comparison: policy and engine files are identical.

### 9. Medium — Scheduled agents can miss runs or duplicate work

Evidence: `novaRoutes.ts:1124`; `packages/api/src/server.ts:1068`.

The legacy scheduler selects daily and weekly jobs only when `run_hour` equals the current UTC hour. It is polled hourly relative to process startup. A restart or downtime that crosses the scheduled hour can miss the run. Jobs are selected and executed before `last_scheduled_run_at` is updated, without a database claim, so multiple replicas or overlapping runs can duplicate provider calls and proposals.

The newer `agent_schedules` worker uses `FOR UPDATE SKIP LOCKED` and advances the due time before execution. This is a stronger claim mechanism, but it is a separate scheduling system. Both remain registered.

Recommendation: consolidate scheduling, store due timestamps, claim jobs atomically, add per-run idempotency, and monitor last success rather than only process health.

Deployment comparison: the legacy scheduler still exists in the production-reported revision.

### 10. Medium — Agent proposal creation reports success even when inserts fail

Evidence: `novaRoutes.ts:1083`.

`insertProposals` suppresses insert errors and increments its created count regardless. Subsequent notifications and inbox consumption can claim proposals were created when the database rejected them. This directly weakens agent reliability and troubleshooting.

Recommendation: count only successful inserts, preserve errors with run IDs, and keep proposal writes and message consumption transactionally consistent.

Deployment comparison: this pattern also exists in the production-reported revision.

### 11. Medium — Advertised post and team limits are not visibly enforced in the main write paths

Evidence: `packages/api/src/middleware/planQuotaMiddleware.ts:10`; `packages/api/src/server/billingRoutes.ts:75`; inspected blog, distribution, social, and organization routes.

The shared quota mechanism covers social accounts, automations, agent schedules, outbound webhooks, and approval links. It does not define post counts or team seats. Searches for `post_limit` and `user_limit` outside migrations found billing-display queries, not guards in those main write paths. The public Starter plan advertises 60 posts and one team member; Growth advertises 250 posts.

The local Starter social-account quota is 10 while the live plan copy advertises three connected integrations. These are overlapping but not identical resources and need an explicit product decision.

Recommendation: derive limits from plan data and enforce them centrally on actual publish and membership operations. Confirm intended counting rules and concurrency behavior. This finding is static evidence of missing visible enforcement, not a production quota-bypass test.

### 12. Medium — Admin plan changes can preserve stale subscription dates and partially update billing

Evidence: `billingRoutes.ts:273`.

The administrative plan change updates `users.plan_id` first, then upserts a subscription using separate queries. It neither wraps both writes in a transaction nor resets `current_period_end` on conflict. Assigning a plan to a previously expired subscription can leave the subscription expired under effective-plan checks. A fresh row can have no end date and be treated as indefinite.

Recommendation: require explicit grant duration and source, validate the selected plan, and update billing and user records atomically.

Deployment comparison: identical file.

### 13. Medium — Revenue metrics can count expired prepaid subscriptions as active revenue

Evidence: `billingRoutes.ts:177`; `packages/api/src/server.ts:335`.

The dashboard counts `status='active'` without filtering expired `current_period_end`. The customer subscription endpoint changes the returned object to expired but does not persist that status. As a result, expired prepaid periods can continue contributing to active counts, MRR, and ARR. Cancellation also sets an end-of-period flag, while canceled-count metrics expect a canceled status and timestamp.

Recommendation: calculate active entitlement using both status and dates, distinguish prepaid-period value from collected revenue, and align cancellation reporting.

Deployment comparison: billing metrics code is identical.

### 14. Medium — URL configuration can send OAuth/payment callbacks to obsolete hosts

Evidence: `hubtelRoutes.ts:120`; local `packages/api/backend/.env` redirect host inventory; production HTTP results above.

Hubtel falls back to `https://contentflow-api.onrender.com`, while several legacy local social redirects reference the Railway hostname that returned 502. Hubtel return/cancellation URLs point to `/payments/success` and `/payments/cancel`; the inspected web route definitions do not establish a completed Hubtel purchase flow.

These local values do not prove that production uses the same redirects. The public configured flags check for a nonempty resolved redirect, not whether that redirect is reachable or registered correctly at the provider.

Recommendation: choose the working canonical host, inspect saved production redirects, and match provider-console callbacks exactly. Remove obsolete fallbacks.

### 15. Low — Agent context queries a nonexistent credit column

Evidence: `packages/api/src/platform-helpers.ts:63`; the `user_credits` table definition in `db-migrations.ts:486`.

`getUserSaaSContext` selects `balance`, while this table stores `credits`. The enclosing catch logs the error, so the assistant loses credit context instead of failing the request. Its subscription context query also lacks the expiry condition used by effective entitlements.

Recommendation: use the shared wallet/effective-plan service so assistant context reflects usable credits and current access.

## Payment assessment

### Paystack implementation strengths

- Checkout obtains prices from active server-side plans or versioned credit packs. Arbitrary-amount initiation is retired with HTTP 410.
- Test checkout is restricted to administrators; test fulfillment uses sandbox accounts.
- Key prefixes are checked against mode. Charges are verified against stored reference, mode, amount, currency, customer email, success, transaction ID, and paid timestamp.
- Webhooks use HMAC-SHA512 over captured raw bytes with a timing-safe comparison.
- Orders exist before provider initialization. Fulfillment locks an order and records completion transactionally, supporting replay safety.
- Credit purchases have lots, ledgers, refunds, reconciliation incidents, and spending blocks.
- Saved-card recharge includes consent, pricing/version checks, card expiry checks, monthly limits, and a durable order reference before charging.

### What is not proven live

Neither public health nor public OAuth flags reveal the actual Paystack mode. The default is `test`; a production administrator must explicitly configure live mode and credentials. Local root environment files do not contain Paystack settings, but production may correctly store them in encrypted platform configuration.

The launch-readiness check currently considers any resolvable Paystack configuration sufficient. It does not require live mode, enabled checkout, successful provider authentication, a correct FX rate, or a completed webhook. A green readiness indicator therefore cannot certify live payments.

Prices are multiplied by a configurable FX rate; the default is 1 with GHS as the payment currency. This is an implementation risk to verify against intended USD prices, not a claim about the current exchange rate or actual production setting.

Plans are prepaid periods. They do not automatically debit a card for subscription renewal. Reusable-card automatic recharge is a separate credit-pack feature and is disabled unless the appropriate environment feature flag is explicitly true. Refund features also require explicit flags.

Webhook fulfillment runs on a five-minute worker interval, while the returning customer can trigger verification immediately. Payment completion after a webhook may therefore lag until the next worker run.

## Integration and feature inventory

| Area | Source assessment | Production evidence still needed |
| --- | --- | --- |
| Email/password authentication | Implemented, with password reset, verification, revocation checks, and global session guard | Registration, real verification/reset email, logout-all-devices in an authenticated session |
| Social sign-in | Implemented separately from social publishing connections | Production exposes no sign-in providers |
| Facebook, Instagram, LinkedIn, X, Threads, Pinterest, TikTok publishing | Real platform-specific publish paths, token policies, refresh logic, and integration logs exist | Approved app scopes, connected account, valid token, media accessibility, final remote post ID/status |
| TikTok | Real initialization paths exist; a returned publish ID is not itself proof of final public visibility | Approved posting access and final provider status; domain verification for URL-based media |
| Social analytics | Platform routes and a six-hour auto-sync worker exist | Fresh provider results and timestamps for each account |
| Gmail | Inbox, contacts, messages, attachments, summaries, CRM sync, and auto-sync paths exist | Authorized scope, valid refresh token, successful actual sync |
| WordPress | Connection and publishing paths exist | Reachable site and working application credentials |
| Generic connector hub | Registry/preferences exist | Adapter implementation is missing for generic sync |
| CRM, leads, forms, surveys | Database-backed routes, tenancy/ownership controls, and triggers exist | Authenticated CRUD/import/export and actual form submissions |
| Campaign email | Durable worker, tracking, engagement events, and Resend configuration paths exist | Verified sender/domain, delivery, signed events, unsubscribe, bounce handling |
| SMTP | Unified platform mailer supports SMTP and Resend | SMTP connectivity; campaign support must be checked separately because campaign workers use Resend configuration |
| Sales calling | Vapi and simulator providers exist; policy/consent gates exist | Explicit Vapi selection, credentials, phone number, consent, real call and webhook |
| AI team | Proposals, memory, team messages, director strategy, handoffs, research, and schedules exist | Valid provider/model access, balances, saved artifacts, successful scheduled runs |
| Autopilot | Significant implementation exists, including budget services, approvals and publishing adapters | Audit the newer deployed provider bridge; run authenticated lifecycle and PostgreSQL tests |
| Client review links/outbound webhooks | Expiry/decision logic, signed delivery, retries, and database claims exist | Actual review lifecycle and receiver delivery |
| Media/cards/design tools | Editors, uploads, validation, templates, and export code exist | Browser tests for image/video upload, editing, saving, export, and reload |
| MCP and creative providers | Configuration and execution adapters exist | Provider-specific authentication, reachable servers, supported tools/models, actual output |

Configured, connected, available, healthy, and operational are different states. Catalog entries and credentials alone should not be shown as successful execution.

## Architecture and operational observations

The deployed entry point is `packages/api/src/server.ts`, bundled for a combined Express/React Docker deployment. The repository also contains a separate legacy `packages/api/backend` tree, root static assets, and older deployment copies. These increase the chance of changing an inactive implementation or reading the wrong environment file.

Background work largely runs from timers inside the API process. Several durable queues correctly use row claims and leases; others, notably the legacy agent scheduler, do not. A healthy API does not guarantee that every worker is progressing. Track last start, last success, duration, queue age, retry count, and failure state for each worker.

Positive security controls include a global database-backed session revocation guard, administrator status checks, single-use OAuth state and PKCE handling, integration secret encryption, SSRF defenses, input schemas, media validation, signed webhooks, and tested ownership restrictions. These controls reduce risk but do not eliminate the specific findings above.

Demo inbox seeding is gated behind `ALLOW_DEMO_DATA=true` and a non-production environment. Production configuration rejects missing database settings and short security secrets. Local development uses an in-memory SQL shim with sample data; local screenshots are therefore not evidence of live external activity.

Local `.env` and `.env.local` enable test-user credit grants. This is not evidence that production does so. Keep this flag off in production; existing startup code only warns when it is on. The inspected secret-bearing local environment files are not tracked by Git; historical secret exposure was not exhaustively audited.

## Recommended order

1. Fix Hubtel verification and ownership, or disable its unused payment endpoints while retaining messaging.
2. Unify plan entitlements with the actual Growth/Scale allowances and paid upgrade behavior.
3. Add subscription refund/dispute reconciliation and correct invoice/access state.
4. Reserve credits before paid provider calls and eliminate false generation/proposal successes.
5. Make unsupported connector sync and simulator mode explicit in product behavior.
6. Consolidate agent scheduling and add worker-level health visibility.
7. Enforce advertised publishing/seat limits and correct admin plan changes and metrics.
8. Compare the newer production revision before implementing fixes; preserve its existing improvements.
9. Run all PostgreSQL tests against an isolated test database and add coverage for these findings.
10. Complete an authenticated production acceptance pass before declaring payments and integrations fully live.

## Production acceptance evidence required

- Inspect Paystack live mode, enabled state, live credentials, FX rate, callback host, and configured webhook in an authenticated admin session. Do not expose secrets in logs or reports.
- Use an explicitly authorized purchase to verify checkout, the provider transaction, exactly one invoice, exactly one plan/credit grant, browser return, delayed webhook, and replay behavior. Confirm real-money scope before any charge.
- Verify refund/dispute behavior after implementing subscription handling. Run destructive or financial scenarios in a provider sandbox or isolated environment first.
- For every offered social platform, verify OAuth, connected account, allowed scopes, token refresh, one approved publication, its final remote status, and analytics freshness. Publishing requires explicit authorization.
- Verify one authorized campaign delivery, unsubscribe, signed engagement event, Gmail sync, and Vapi call where those features are intended to be live.
- Verify a manual and scheduled agent run from prompt through persisted artifact, notification, credit settlement, and failure recovery.
- Verify connector sync only after real adapters exist.

No payment was taken, message sent, call placed, content published, or production record changed during this audit.
