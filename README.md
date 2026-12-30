# phooey! karaoke

Run a private karaoke night from a laptop, invite singers with a QR code and pair a phone to run the show. **Sing here** keeps the player and queue on one screen. Guests need only a room code and a display name.

## Run locally

Use Node 24 and npm. The lockfile pins the Worker toolchain.

```sh
npm ci
npm run dev
```

Open [the local app](http://127.0.0.1:8787). The first run creates random local keys in `.dev.vars`, builds the client, applies local migrations and starts Wrangler. Run `npm run build` after client edits. Restart Wrangler after changing secrets. A phone cannot reach a laptop through its loopback address. Use the private HTTPS preview for multi-device checks.

| Value | Purpose |
| --- | --- |
| `HOST_KEY` | Start parties and standalone sessions. This browser remembers access for 90 days. Choose **Forget host access** in the start dialog to sign out. |
| `ADMIN_KEY` | Access [site administration](http://127.0.0.1:8787/admin) for up to 12 hours. This is separate from party controls. |
| `SESSION_SECRET` | Signs access cookies. Keep it private. Rotation invalidates both types of remembered access. |
| `YOUTUBE_API_KEY` | Server-side [YouTube Data API v3 key](https://developers.google.com/youtube/v3/getting-started) used for search, video checks and playlist imports. Restrict the key to the YouTube Data API. |
| `STAGING_KEY` | Additional password for the entire staging site. Browser username is `preview`. |

Keep keys in the ignored local files or Cloudflare secrets. Never place them in client code, room links, build variables prefixed with `VITE_`, or screenshots. A host key authorizes creation. Each room has its own membership cookies. Changing a shared key does not end active parties. A site administrator can close a lobby to revoke its memberships.

## Try a night

1. Open **Start a party** on the host computer. Name the party and singer. The room opens in invitation mode.
2. If using an extended display, choose **Open stage in a new tab**, move that tab to the TV, then select **Use this screen** and **Full screen**. Only the active stage plays. Keep the host controls private when pairing.
3. Guests scan the invitation or enter the six-character code. For a remote, open **Settings → Pair host phone** privately. Scan within five minutes and confirm the phone on the original computer. The public QR code only grants guest access.
4. Type to search the published songbook. Submit to search YouTube if the match is unclear. **Search YouTube** forces a live query. Paste a video link to request a specific version. The heart saves a browser-local reference. The site stores no list of a guest’s favorites.
5. The queue starts with fair rotation, Open requests and two waiting songs per guest. Review only outside versions, review all requests, or restrict guests to published versions. Locks and per-guest restrictions operate separately. Select your singer name in the header to add songs for someone sharing the device.
6. A five-second introduction announces the singer. Pause the countdown, start now or disable automatic starts. A blocked player needs a tap on the stage. A failed video can be replaced without surrendering the turn. If the stage disconnects during the countdown, reconnect it and resume.
7. Use **Settings → End party** to close the room. Favorites persist in the same browser. Standalone sessions have no guest invitation, pairing or public lobby listing.

### Search and curation

When the Data API key is absent, the app accepts exact YouTube links for unverified requests. A text search offers a link to YouTube so a singer can find and paste a version. The player uses the [official iframe API](https://developers.google.com/youtube/iframe_api_reference). Video files and lyrics never pass through the Worker.

The starter songbook has 357 recordings across 32 playlists. Party picks include Broadway Favorites, duets, beginner songs, show tunes and slow dances. Genres range from disco and funk to K-pop, and Decades span the 1950s through the 2020s. Each list has its own running order. A recording shared by several lists uses the same favorite reference. Search also recognizes starter playlist names and tags such as `80s`, `beginner` and `Broadway`. Production can include additional collections curated separately from these defaults.

In **Site administration → Songs**, add a version by link or search, check it, edit the title and artist and group alternate versions. Under **Playlists**, create lists in Party picks, Genres or Decades, order songs and feature selections. Publish after preview. Unverified or unavailable versions block publication. Saved drafts and incoming playlist updates stay private.

To import a public YouTube playlist, save a destination list first, then choose **Import playlist**. Review the new versions, accept selected ones into the draft and publish separately. Pausing or unlinking a source preserves the catalog. Restore an earlier publication from **Published history**. A stale draft produces a conflict and a comparison view.

### Installing the starter playlists

Fresh local databases and staging start empty. The one-time [installer](scripts/install-starters.ts) targets **karaoke.phooey.foo** using the admin key in the ignored production secrets file. It skips an edited songbook and leaves subsequent curation to the dashboard. Normal deploys never republish the defaults.

```sh
# Check an empty production catalog and refresh availability in batches of 50
npm run songbook:install
# Publish one revision and verify the live catalog
npm run songbook:install -- --publish
```

The [starter data](scripts/starter-data.ts) holds editorial labels, playlist membership and YouTube IDs. The installer checks metadata through the Worker. It stops if a recording is unavailable or the draft changes during verification. The regular sync checks aging video metadata without changing playlist order. To undo the first publication, restore revision 0 from **Published history**.

### How the service works

- React and TypeScript render the clients. Vite emits static assets served by the same Cloudflare Worker as `/api` and `/ws`.
- A SQLite-backed Durable Object owns each session. It validates commands and roles, deduplicates request IDs and rejects old turn and playback attempt IDs. It sends role-specific snapshots on connection and state changes. Lobby and popularity updates retry separately.
- D1 stores immutable songbook revisions, sanitized editorial data, source snapshots, transient YouTube metadata, opaque video references, a lobby index and usage summaries. Search coalescing and the 15-minute query cache use a digest of the full search parameters. Live calls are reserved against daily limits before dispatch.
- `HOST_ACCESS=key` is the default. Set it to `open` in an environment to let anyone start a session there. This leaves site administration protected. `REGION` and `LANGUAGE` default to US and English. Check the project's [actual API quotas](https://console.cloud.google.com/apis/api/youtube.googleapis.com/quotas) before adjusting `SEARCH_LIMIT` and `GENERAL_LIMIT`.
- The hourly cron cleans expired provider data. With `SYNC_ENABLED=true` and a key, each run also checks one due source and up to 50 aging versions. Successful scans are due again in 24 hours. Allow capacity for retries. The scheduler reserves 10% of the general budget for interactive use. Review Worker subrequest and CPU limits before large imports.

## Test

```sh
npm run check
npm run smoke:library
# In a second terminal while npm run dev is running, with YOUTUBE_API_KEY blank
npm run smoke
npm run smoke:ui
```

The check runs both TypeScript projects, unit and SQLite tests, a client build and a Worker dry run. The local smoke scripts create disposable rooms and use synthetic IDs. They leave aggregate test counts in the local database. The browser suite uses Playwright Chromium or local Chrome, blocks external requests and simulates player events. Install Chromium with `npx playwright install chromium` if needed. Run `KARAOKE_SCREENSHOTS=1 npm run smoke:ui` to capture six screens in `test-results/`. See [verification and remaining release checks](docs/verification.md).

## Staging and release

[Private preview](https://phooey-karaoke-staging.aipromptgenius.workers.dev) · [Preview administration](https://phooey-karaoke-staging.aipromptgenius.workers.dev/admin)

The preview uses the username `preview` and the `STAGING_KEY` from `.dev.vars.staging.json`. That ignored file also holds the independent preview host and admin keys. Share only the preview password with invited testers. Keep the file itself private. The staging Worker checks access before serving any assets, API responses or WebSocket connections.

For an existing deployment, use the existing staging credentials. Running `npm run init:staging` in a new checkout generates a new set for a fresh deployment. Deploying newly generated credentials rotates existing access. To enable live search, add `YOUTUBE_API_KEY` to that JSON file and redeploy. To rehearse scheduled checks, explicitly enable `SYNC_ENABLED` for staging in `wrangler.jsonc`. The preview starts with sync disabled.

```sh
npx wrangler whoami
npx wrangler d1 migrations apply DB --remote -e staging
npm run deploy:staging
```

[Production](https://karaoke.phooey.foo) · [Site administration](https://karaoke.phooey.foo/admin) · [Release review](docs/release-review.md)

The production Worker uses a [custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/), its own D1 database and separate room storage. Its `workers.dev` URL is disabled. Anyone can load the site. Starting a session requires the host key. Scheduled playlist checks are enabled for linked sources.

Before updating production, verify the account and record a D1 [recovery point](https://developers.cloudflare.com/d1/reference/time-travel/) for existing data. Apply any pending migrations before deploying.

```sh
npx wrangler whoami
npx wrangler d1 migrations apply DB --remote -e production
npm run deploy
```

Normal deploys retain the existing [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/). To provision or deliberately rotate credentials, use `npm run check && npx wrangler deploy -e production --secrets-file .dev.vars.production.json` with a private, ignored JSON file containing `HOST_KEY`, `ADMIN_KEY`, `SESSION_SECRET` and `YOUTUBE_API_KEY`. Share only the appropriate access key with each operator.

Keep prior Worker and database changes compatible until the new build is verified. A [Worker rollback](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/) changes code separately from data. Restore a songbook revision through the dashboard for editorial mistakes. Restrict initial use to private nights and review the [YouTube developer policies](https://developers.google.com/youtube/terms/developer-policies) before broadening access.
