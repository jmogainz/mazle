# Mazle app measurement

Implemented on `feat/full-funnel-analytics` from `42fa78b`. Local verification used synthetic data. No deployment, push, Meta account access, ad changes or live Meta delivery test.

## Reading the dashboard

Open `/admin/analytics` with the existing Basic credentials. The date selector covers New York visit days. The funnel also accepts exact source, campaign, creative, mode and puzzle date filters. The existing daily charts and lifetime summary remain unfiltered by these additional controls. Historical daily plays continue to count there. There is no inferred event backfill.

- **Outcomes** compares landers, views, starts, first moves, solves, exhausted games, successful shares and conversion rates. Use distinct `utm_content` values for the three ads, the same `utm_campaign` for their campaign and consistent `utm_source` and `utm_medium`. Example local URL suffix is `/?utm_source=meta&utm_medium=paid_social&utm_campaign=launch&utm_content=creative_a`. Use stable non-personal slugs.
- **Behavior** covers median landing-to-start, start-to-first-move and solve times, slow solves, attempts per start and per finish, completed-attempt moves, losses, green hints, help, lessons and sharing methods. The summary shows means and solve p25/p50/p90. Expand the optional paths to see overlapping help, loss and hint cohorts, mode totals, archive/seed use, the next observed action after a daily result and top available countries.
- **Audience** shows distinct visitors and daily starters, new and returning visitors, D1/D7 rates with eligible counts and Meta permission coverage. Compare by creative, campaign, source, visit day, device or a 12-hex-character SHA-256 prefix of a consented click ID. High-cardinality groups are limited to the top 100 by landing visits. Day rows appear when there is activity.
- **Measurement** shows landing, timing and country coverage, configuration flags, and grouped event counts by browser and CAPI status and safe error category. A queued browser call can remain unresolved if the page closes. Dispatched means a call to the loaded library. CAPI sent requires an API acknowledgment. Neither proves deduplication or ad attribution.

A visit is a visitor and tab session on a NY day. The client rotates after 30 minutes without a measured event or a fresh tagged navigation. The reporting query uses the first landing's latest tagged touch for the visit, falling back to the earliest observed event. Direct revisits retain the last tagged touch for 90 days. Untagged traffic without a stored touch is grouped as direct, including untagged referrals. A click without a source groups under facebook when available.

Main stage counts are visits reaching each stage. Each step's rate is the share of the preceding stage that also reached the next stage. Drop-off is the preceding count minus that overlap. Optional paths also use overlap within a visit, without imposing a strict sequence. Comparison start rate uses landing visits. Solve and share rates use started visits. A resumed solve or share can appear without a corresponding start. Tries/start uses attempt starts in visits with a daily start divided by daily runs started there. For multiple modes in one visit, the combined timing metrics take the earliest duration per metric and tries/finish uses the highest terminal attempt number. Filter by mode to isolate runs.

A player in the event dashboard is a distinct browser visitor with a daily start. New means first observed event day, returning means seen on an earlier NY day. A visitor can appear in both over a range. D1/D7 count any event by that visitor on the exact follow-up day, even outside the selected campaign or date range. Only complete follow-up days qualify. The legacy retention series still uses its own daily-play history. Cleared storage, cross-device play, blocked requests, sparse cohorts, anonymous public submissions and visits spanning midnight limit precision. There is no ad spend, impression, acquisition cost or view-through feed in the app.

## Implementation and schema

- `migrations/000012_analytics_events.sql` adds the analytics_events up/down SQL as a forward-only migration so databases already at 000010 (including production) can apply it without replaying 000010. Production was observed at schema version 000010; apply pending 000011 and 000012 in order before enabling collection. `ensureDbSchema()` checks the migration marker only. The admin API returns the old summary with a null funnel if event reporting fails.
- `analytics_events` uses UUID `event_id` as primary key, server `received_at`, generated NY `visit_date`, `puzzle_date`, bounded client ordering time `client_ms`, UUID `visitor_id`, `session_id`, nullable cookie `player_id` and authenticated `user_id`, `mode` (classic/trail), `scope` (site/daily/archive/practice), `event_name`, `path`, canonical `page_url`, referrer origin, device, header country, JSONB `first_touch`, `latest_touch`, `properties`, `meta_allowed`, `pixel_status`, `capi_status` and `capi_error`. Indexes cover visit/mode/event, visitor/day and latest source/campaign/content/day. No new writes to the legacy summary.
- `src/app/api/analytics/event/route.ts` and `src/lib/server/measurement.ts` validate and claim each POST before CAPI. PATCH resolves queued Pixel status. A late grant can promote the same landing UUID once for the same visitor/session. Earlier gameplay is never replayed to Meta. The client retries transport/5xx once with the same ID. CAPI retries network/timeout/5xx once with the same payload, with 1.5 seconds per attempt. Delivery runs in the request after insert, never awaited by gameplay. A process interruption can leave pending rows. No durable replay queue retains IPs or cookies.
- `src/lib/measurement/events.ts`, `attribution.ts`, `client.ts` and `pixel.ts` in that directory define the taxonomy, allowlists, persistence, transport and Pixel queue. Local keys are `mazle_visitor`, `mazle_touch` and tab key `mazle_session`, with in-memory fallback. Touches contain timestamps and optional utm_source, utm_medium, utm_campaign, utm_content, utm_term and permitted fbclid. Only approved path shapes, referrer origins and bounded tag values survive. Do not place personal data in campaign labels. First-party events continue if Meta is blocked. IP, raw user agent and Meta cookies are transient for CAPI. External ID is SHA-256 of the visitor UUID. No raw emails, names, arbitrary URL queries, puzzle seeds, move paths or request bodies are logged by this pipeline.
- `src/app/layout.tsx`, `src/components/Measurement.tsx` and `src/utils/consent.ts` mount the public-page observer alongside Vercel Analytics. `src/lib/server/meta.ts` builds and sends the server payload. `src/middleware.ts` moved from the root because the original production build registered no middleware and served unauthenticated admin requests. `mazle.Dockerfile` now gets it via the existing src copy.
- Game hooks live in `src/lib/measurement/useGameMeasurement.ts`, `src/lib/measurement/useLessonMeasurement.ts`, `src/components/MazleHome.tsx`, `src/game/GameScene.ts`, `src/components/ArchiveView.tsx`, `src/components/HelpModal.tsx` and `src/components/ShareCard.tsx`; `src/app/page.tsx` and `src/app/play/[date]/play-client.tsx` are thin MazleHome wrappers. `next.config.mjs` excludes measurement-only lesson lines from the first-visit hash, confirmed unchanged at `j20n78`.
- Reporting uses `src/lib/server/funnel.ts`, `src/lib/measurement/report.ts`, `src/app/api/admin/analytics/route.ts`, `src/app/admin/analytics/page.tsx`, `src/app/admin/analytics/Funnel.tsx` and `src/app/admin/analytics/analytics.module.css`. GET `/api/admin/analytics` adds `funnel` to the existing response. Parameters are `days` or `start` and `end`, plus `source`, `campaign`, `utm_content`, `mode` and `puzzle` (YYYY-MM-DD).

## Event contract

| Internal | Actual trigger | Meta |
| --- | --- | --- |
| page_view | First public document hydration, once per load | PageView |
| game_loaded / daily_view | Board ready callback / scored daily board also past identity loading | — |
| help_open / help_dismiss | Help visibility changes, including the first visit | — |
| lesson_start / lesson_hint / lesson_solve | First valid lesson move, explicit hint, arrival at lesson goal | — |
| start_puzzle | Phaser accepts Begin and starts the daily timer | StartPuzzle |
| first_move | First accepted position change of a run, elapsed game ms since start. Bumps and restores do not count | FirstMove |
| attempt_start / attempt_end | Initial Begin or first accepted move of a retry / loss or winning attempt with move count | — |
| life_lost | Actual decrement, moves, lives left, penalty ms and whether the board resets | LifeLost |
| hint_used | Visible green tiles on a nonfinal reset. Measures exposure, including repeated hints | HintUsed |
| solve / puzzle_failed | Fresh game completion with total moves, attempts and game time including penalties / exhaustion | Solve / PuzzleFailed |
| share_requested / share | Share button pressed / successful native share or clipboard copy | Share on success |
| practice_start / practice_solve / practice_failed | Unscored seed or archive run begins / wins / exhausts lives | — |
| archive_open / archive_select | Archive or recent menu opens / date selected, including a locked date | — |
| result_open / stats_open / leaderboard_open | Home result view requested / stats or leaderboard modal opened | — |

Only daily scope maps gameplay to Meta. Trail has no lives or exhaustion. Other than PageView, mapped events use trackCustom. Events include elapsed ms since page measurement began. Move volume is aggregated at attempt end, so unfinished attempts have no final move total. The next-action panel only covers instrumented actions in the same visit. It cannot distinguish closing a tab from no further tracked action.

## Configuration and owner verification

| Setting | Use |
| --- | --- |
| DB_URL, ADMIN_SECRET | Migrated PostgreSQL and existing admin Basic credentials |
| NEXT_PUBLIC_META_PIXEL_ID, META_PIXEL_ID | Set both to `1869835130880360` for Mazle Website when enabling it. Public variables are build-time. Mismatched IDs disable CAPI |
| META_CONVERSIONS_API_TOKEN | Server secret only. Without this or server ID, eligible events record not_configured |
| META_CAPI_TEST_EVENT_CODE | Optional server-side Test Events code. Remove after verification |
| META_GRAPH_API_VERSION | Optional server version, defaults to v23.0 |
| NEXT_PUBLIC_ENV, NEXT_PUBLIC_CMP_ENABLED, NEXT_PUBLIC_CMP_SCRIPT_SRC | Existing environment and CMP settings. Production defaults to gating. Configure the CMP before launch |
| NEXT_PUBLIC_META_TCF_VENDOR_ID | Use the consent provider's verified vendor key. In gated regions the implementation requires vendor consent and purposes 1 and 7. Missing vendor or unresolved CMP blocks Meta |

The existing geo gate permits non-applicable regions and explicitly disabled CMP configurations. The ad-slot fail-open timeout grants no Meta permission. Confirm the actual vendor mapping and purpose policy with the CMP owner. The server relies on the browser's permission flag. A denial or revocation blocks subsequent sends. Consent coverage includes non-gated visits. The event store has no automatic deletion policy. Set retention and access policy before launch.

For an authorized test, configure the server token and test code privately with matching Pixel IDs in a controlled environment. Open Events Manager Test Events for Mazle Website. Use a fresh tagged landing, grant consent, start, make a valid move and solve. Check browser and server event names, identical event IDs and deduplication. Check that the deployed cross-origin policy allows the script and requests. Repeat with rejection, verifying only first-party events appear. Compare grouped delivery in admin and remove the test code. **Live Meta receipt and deduplication remain unverified.**

## Local validation

- Exported `UNIQUE_RUNNER_ID=$(whoami)` before `make up ENV=dev-test ENABLE_CLOUDFLARED_FOR_DEV=0`. Missing `devops-toolkit/bootstrap.mk` and included toolkit files prevented Make from starting. Used `npm ci --no-audit --no-fund` and direct tooling. Copied ignored WASM bindings from the local `mazle-daily-font-wasm-build:latest` image with a network-disabled, auto-removed Docker container. No Rust generator rebuild or production environment.
- `node_modules/.bin/tsc --noEmit` passed. `npm run lint` passed with 33 warnings in existing code and generated WASM declarations, zero errors. `npm run build` passed using dev-test public settings, enabled CMP, dummy IDs and an empty CAPI token.
- Created an isolated loopback PostgreSQL cluster with `initdb` and `pg_ctl` on port 58547. Created the schema_version marker and piped the up sections of 000001–000012 in order through `psql -X -v ON_ERROR_STOP=1`. All applied. `ANALYTICS_TEST_DB_URL=postgres://127.0.0.1:58547/postgres node_modules/.bin/tsx --test tests/analytics.test.ts` passed 9/9, including temporary-table route concurrency, grant promotion, mocked CAPI, hashing, ID parity, redaction, missing token, storage failure, retry, request guards and known D1/D7 cohorts. Without the explicit local URL the database test skips. No full suite run.
- `node_modules/.bin/next start -H 127.0.0.1 -p 35671` with temporary admin credentials. Checked with curl and Python JSON parsing. Both admin routes returned 401 without credentials. Authenticated GET returned 30 daily rows and the funnel. Chrome/Playwright used a cached deterministic ten-move board and mocked archive response, TCF and Pixel with external browser traffic blocked. Redis was unavailable, so guest profile calls used the app's failure path. No real account, native share sheet, paid entitlement, live ad or generator was exercised.
- First three synthetic creatives produced three landers, three starts, three first moves, two solves, one exhaustion, four lost lives, three hint exposures and one copy. Verified help reopen/dismiss, a blocked move, a 30,000 ms reset with five green tiles, win on life two, Trail solve, archive solve/share, four-move lesson and hint, resume without duplicate start, consent rejection and withdrawal. Blocked Pixel script yielded one landing row marked failed with CAPI not_configured. Checked desktop and 390px dashboard, filters, clear, empty state, presets, day/source/campaign/creative/click comparisons and delivery details. Temporary browser, database and server stopped. No secrets or test data committed.
