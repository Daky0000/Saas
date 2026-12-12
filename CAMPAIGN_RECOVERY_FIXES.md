# Campaign recovery, credits, and content views

## Findings and corrections

The production campaign had twelve saved drafts: three completed text posts and nine media posts whose image submissions returned HTTP 403, `Tool permission blocked`. Those explicit rejections were incorrectly recorded as uncertain delivery. Resuming therefore encountered the same blocked generation records.

Generation now distinguishes rejected submissions from genuinely uncertain tasks. A confirmed rejection releases its reservation and can retry after the provider configuration is corrected. A timeout or an accepted task with an unknown outcome retains its hold. Permission failures stop the remaining batch, preserve saved copy, and display the actual provider error rather than a generic attention message. Campaign media uses the direct REST submission path with saved brand/style/character references, avoiding a second generation path before a fallback. Only explicit model or parameter rejections can select another model.

The campaign's original spending approval is persisted. Resume keeps that approval instead of requiring the same checkbox again. Completed drafts, copy, and media remain reusable. Progress includes completed posts in the current batch, not only fully completed batches.

The administrator's grants existed in the live generation wallet, while the balance and history endpoints selected the payment sandbox wallet for administrators. Both now show the live generation wallet by default; an administrator must explicitly request `?mode=test` to inspect the sandbox. The grant limit is 100,000,000 whole credits, with accurate validation and no success response when the database is unavailable. Successful UI grants refresh the balance badge.

The owner explicitly approved adding 3,000,000 credits. An idempotent production ledger adjustment brought total administrative grants to 4,010,000. Separately, nine media reservations totaling 171 credits were released after all 27 logged model submission attempts were verified as HTTP 403 rejections. No copy charges were reversed. These operations have audit records and did not generate or publish content.

## Content views and navigation

Posts now opens a visual content library, with separate Images, Carousels, Reels & video, Text only, and WordPress views. Views preserve the intended format when media generation is incomplete. Previews show images, carousel slide navigation, video playback controls, and saved captions. Missing media is marked explicitly. The existing list, calendar, category, tag, and editing tools remain available. Format views can be bookmarked using `/posts?format=images`, `carousels`, `videos`, `text`, or `wordpress`.

Browse all tools now has approximately three lines of spacing above it, a prominent border, a tinted background, and a distinct button style.

## Validation and remaining provider setup

Local API regression tests pass with zero failures. New checks cover permission-failure classification, safe reservation recovery, saved campaign approval, administrator wallet visibility in payment test mode, large grants, format separation, and missing media. The application-database E2E additionally exercises a forbidden image submission followed by a successful resume without another spending confirmation, duplicate drafts, or duplicate copy charges. Browser checks cover format galleries, carousel/video previews, saved spending approval, and the separated tools menu.

The configured Magnific key passes a read-only API check, but generation requests were denied. Image/video tool permissions must be enabled for that key before real media generation can succeed. A code change cannot grant a third-party key permissions. No unverified generation outcome is automatically refunded or replayed.
