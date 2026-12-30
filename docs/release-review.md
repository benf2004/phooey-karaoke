# Phooey! Karaoke release review

### [P1] Use a supported redirect mode for YouTube — worker/youtube.ts:100

The deployed Workers runtime rejected `redirect: 'error'` before sending any request. Live search returned HTTP 502 and video checks and playlist imports used the same failing path. The fix uses manual redirects, rejects non-success responses and never forwards the API key to a redirect target.

### [P1] Recover unacknowledged playback events after a disconnect — src/Player.tsx:69

The player remembered only an end event. A failure before readiness, a blocked start, or a song that started and ended offline could leave the room stuck loading. The stage now sends pending transitions in order for the active attempt and discards them when that attempt ends.

### [P1] Keep new drafts when a video check finishes late — src/LibrarySongs.tsx:112

A check started before a reload could apply its result to an old copy of the entire songbook, replacing the refreshed draft. The editor now checks that the request still belongs to the active draft before applying a result or displaying an error.

### [P2] Return hosts and remotes to their controls — src/main.tsx:54

Opening an invitation again sent every existing member to the guest view. The server now returns a destination based on membership for both lookup and join. The original host can reopen the stage, and a paired device returns to its controls.

### [P2] Acknowledge playback that has already started — src/Player.tsx:130

If the embedded player was already playing, a second play command could produce no state change. The timeout also did nothing in this state. The stage now recognizes a running player and reports it immediately.

### [P2] Separate search limits for singers sharing Wi-Fi — worker/rooms.ts:51

Catalog reads, favorites and searches shared a single 60-request allowance per minute for the whole venue. The limiter now includes the authenticated member ID. Join limits and site-wide YouTube budgets still apply.

### [P2] Keep pending guest requests private — worker/engine.ts:290

A duplicate warning disclosed whether another guest had submitted a particular video for private review. Guest checks now consider only the current song, the visible queue and that guest's pending requests. Hosts retain visibility across the room.

### [P2] Expire replacement requests when playback retries — worker/engine.ts:269

Matching the turn alone allowed a proposed replacement to survive a retry and block a new proposal. Requests now identify both the turn and the attempt. Starting a new attempt clears stale proposals, and late player events cannot reverse a failure.

### [P2] Allow a failed song to be replaced with a full queue — worker/engine.ts:274

The 250-entry waiting limit also rejected changes to the current song. A replacement can now reuse the singer's current turn without consuming a waiting slot.

### [P2] Preserve each imported playlist's order — worker/playlists.ts:201

When two sources shared a video, adding songs in the combined review list's order could reorder the second destination. Acceptance now walks each source's snapshot in its own order and stores shared recordings once.

### [P2] Apply import decisions only to reviewed sources — worker/songbook.ts:135

A playlist linked or changed during a save could pick up an acceptance or dismissal for a matching video. The transaction now checks the source snapshot and destination, writes only reviewed pairs and rejects conflicting edits without changing the draft.

### [P2] Refresh draft tags and aliases after reload — src/LibrarySongs.tsx:22

The editor retained a local copy of label text across draft reloads. Editing that stale text could overwrite the refreshed labels. The editor now retains input formatting only while editing the current values.

### [P3] Use the new title when replacing an unavailable recording — src/LibrarySongs.tsx:262

An unavailable recording's placeholder could become the published title of its playable replacement. The editor now uses the fresh title for placeholders and preserves deliberate edits.

### [P3] Keep the displayed queue limit in sync — src/Controls.tsx:249

A second host changing the limit or a delayed acknowledgement after blur could leave an outdated number in settings. The input now follows the room's confirmed value outside an active edit.

## Assessment

All 14 findings were fixed. File locations refer to the [reviewed revision](https://github.com/benf2004/phooey-karaoke/tree/050bdfd), compared with the merge base `91d7006`. The redirect failure surfaced during the first production check and was reproduced in the local Workers runtime. The [verification log](verification.md) records the corrected live run.

The release passed both TypeScript checks, 43 automated tests, the client build, Worker dry runs and three local smoke suites. Live verification covered access controls, room updates, YouTube metadata, reference resolution and caching. Player tests used a simulated player. Real audio, physical TV and phone handoff, scheduled playlist imports and sustained event load remain unverified.
