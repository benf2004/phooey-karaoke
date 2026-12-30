# Release checks

## Production

[Phooey! Karaoke](https://karaoke.phooey.foo) runs on the production Worker with D1 migrations 0001 and 0002 applied. The [release review](release-review.md) records the defects and fixes.

- Both TypeScript checks, 43 tests, Vite and local and production Worker dry runs passed. Local room, browser and songbook smoke suites passed. They used synthetic videos.
- The first production build returned HTTP 502 on search. A local Workers probe reproduced the unsupported redirect setting. The same metadata request succeeded directly against the YouTube Data API. Version `eb573fef-6926-44a6-bb60-3e9bef43b08e` fixed the request and passed the live checks below.
- The HTTPS homepage loaded. Anonymous room creation, administration and search were denied. Separate host and administrator credentials worked. The host credential alone could not access administration.
- Opening an invitation as the original host returned to the stage. A guest joined in a separate mobile-sized browser and saw the host lock requests and end the party. The administrator could see the active lobby. Both disposable rooms were closed.
- A non-musical search returned 10 available video records. The repeat query used the cache. A saved reference resolved to the same video. Usage counters recorded the search, video check and cache hit. No media was played or downloaded and no catalog items were published.

## Preview rehearsal

The private staging Worker uses a dedicated D1 database and a separate room namespace. No production resources were changed. The app starts without a seeded songbook. Real YouTube API credentials were unavailable during this rehearsal.

| Area | Evidence | Result |
| --- | --- | --- |
| Build | Both TypeScript projects, 35 automated tests, Vite and Wrangler dry run | Passed |
| Room authority | Local Wrangler, separate cookie jars and WebSockets. Includes membership, replay, takeover, removed guests, stale room ID and simultaneous end and skip | Passed |
| Request rules | All four modes, published and outside versions, lock, cap, pending requests, fair rotation, request order and replacements | Passed with synthetic videos |
| Search | Title, artist, aliases, alternate keys, conflicting titles, pagination, caching, in-flight deduplication and Pacific reset | Passed with a mock provider |
| Catalog | Real SQLite statements, version conflicts, publication, restore, interrupted 120-entry import, deduplication and scheduled refresh | Passed with a mock provider |
| Browser | Chromium desktop and simulated phone contexts. Host key persistence, private phone pairing, favorites across refresh, approvals and stage control | Passed |
| Player | Synthetic player. Queue during playback, pause and resume intro, start now, automatic start, failed video replacement and empty queue | Passed in simulation |
| Interface | Inspected 1440 × 900 and 390 × 844 layouts, dark and light surfaces, reduced motion and the stage handoff. Impeccable reported no findings in changed files | Passed |
| Cloudflare access | Requests without the preview password denied for app routes, assets, API and WebSocket path | Passed |
| Staging room | Two isolated browser contexts joined a disposable lobby, saw a live lock update, confirmed closure, opened admin and read D1 | Passed |
| Static assets | Three transient 503 responses during the first browser run. Direct checks and the final authenticated browser rehearsal succeeded | Passed on repeat |
| Live playback, search and playlist imports | No YouTube key or live media used | Unverified |
| Physical phone and TV, cross-browser autoplay and extended load | Browser emulation only | Unverified |
| Deployment rollback drill | Catalog restore is covered by tests. A deployed Worker rollback and a previous client reconnect drill remain open | Unverified |

The initial local browser test matched a hidden preview link. The assertion now targets the visible attribution. The updated run passed.

## Deployment log

1. Created the isolated staging database and applied migrations 0001 and 0002.
2. Deployed the protected initial version `03bf598c-1ce4-4b4e-ad46-6570024e14c2`. Verified stage membership, guest connection and admin access.
3. Updated the preview to `4daa8405-b895-4eb5-a1a0-7ae27007a90f` with shared search reservations and a keyless fallback. Retested access, assets and lobby lifecycle. Both test lobbies were closed.
4. Updated the private preview to `e90dca7f-98cf-4ec9-b591-3cdca16d8755` with the simplified layouts and SVG controls. Unauthenticated requests to the home page and new record illustration returned 401. Signed-in checks covered the home page, help menu, privacy link and responsive artwork. Local checks covered ten home viewport sizes from 320 to 1920 pixels wide, party settings, the phone preview and the existing browser flows.

Leave automatic staging sync off until a key and a test source are configured. Production runs its own hourly checks for linked sources.

## Live release checklist

- Verify the account’s YouTube quotas before increasing any limits. Confirm that typing makes no outbound search and a good songbook match suppresses a live search. Exhaust a deliberately low staging allowance and check the fallback.
- Run the [30-query scorecard](search-scorecard.csv) on the same day with the same playback region in Phooey! and PiKaraoke. For each query record the rank of the first playable, appropriate karaoke version among the first five results, or mark a miss. Target at least 27 successes and at least PiKaraoke’s score.
- Use authorized test media with the real embedded player. Try Chrome, Safari, iOS and Android. Confirm player visibility, blocked autoplay recovery, audible output only on the stage, lyrics at TV distance and a clean handoff after an actual end event.
- Disconnect during the intro and midway through playback. Reconnect, check the held turn and test manual resume. Pair a phone, revoke it and verify control is lost. Check a rotated host key on a second browser.
- Import an approved public playlist, publish reviewed versions, enable a scheduled check and confirm it changes only the review list. Check usage counters and restore a previous revision.
- Rehearse the expected number of guests and a sustained party. Keep an older tab open across a compatible staging deployment, verify reconnection, then rehearse the Worker rollback separately from D1 recovery.
