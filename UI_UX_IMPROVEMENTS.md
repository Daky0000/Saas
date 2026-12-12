# Simpler workspace and guided help

The everyday menu now puts Home, Posts & calendar, Campaigns, Brand & memory, Channels, and Results together. Start here is always available. Browse all tools reveals the existing workspace tools; search also finds tools outside the everyday menu. The user's menu preference is remembered in this browser. Disabled navigation settings continue to apply.

The quick start guide at `/guide` explains four tasks: save company facts, connect a channel, plan a campaign, and review posts before scheduling. It includes searchable short tours. Completing onboarding opens this guide instead of immediately launching another overlay. Per-page tour offers no longer appear automatically; users can start tours from the guide or the relevant page.

Campaign creation now uses three steps: Brief, Posting plan, and Review. A beginner starts with one daily post. Presets include a week, thirty days, and a high-volume plan. Channel choices and post types use labeled controls. Character names, start date, and timezone remain under Advanced settings. The live summary distinguishes a total shared across channels from a total on each channel. The estimate requires separate spending approval. Creating an estimate moves focus to its controls. Cancelling remaining batches requires a second explicit action and explains what happens to saved drafts.

The six-step workspace tour follows the same task order. It uses visible controls after page navigation, supports Escape and keyboard navigation, traps keyboard focus inside the system-tour dialog, restores focus on exit, and fits narrow screens. Short memory tours let users open the Preferences and Images tabs themselves. Tour progress merging preserves newer progress when an older device response arrives and ignores responses for a different signed-in user.

The dashboard's setup checklist focuses on company facts, a connected channel, and the first post. Optional design and email work no longer count as required setup. Onboarding step controls have accessible labels.

Local validation passed the web/API production build, 435 API regression tests with zero failures, and the Playwright campaign/memory walkthrough. Thirteen database/media checks require the existing CI environment. The walkthrough checks the new campaign steps, spending confirmation, pause/resume, preference editing/deletion, simple navigation, guide search, cross-page tours, keyboard focus, interactive memory tours, mobile overflow, and browser errors. It intercepts API traffic and does not publish content or spend credits.

Run the browser check with `node scripts/smoke-campaign-memory.mjs` while Vite preview serves the built app on port 4173. Screenshots are written to the ignored `test-results` directory. Provider setup gaps from the previous audit remain documented in `CORRECTIONS_AND_UPGRADES.md`.
