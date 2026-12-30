import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { catalog, lookup, recordAccepted, sync } from '../worker/catalog'
import { DAY, day, midnight } from '../worker/youtube'
import type { Env } from '../worker/env'
import type { AdminBook, Book, SearchResult, Usage } from '../shared/catalog'
import { starterBook } from '../scripts/starters'
import { recordings } from '../scripts/starter-data'
import { matchSongs, populatedLists } from '../src/songbook'

const id = (number: number) => 'test_' + String(number).padStart(6, '0')
const source = 'PLsynthetic001'
const second = 'PLsynthetic002'
const list = (name: string) => ({ id: name, name, section: 'party' as const, ids: [] as string[] })

// The shim runs the real migrations, statement bindings, SQLite JSON functions
// and transactions without connecting to D1, Google, or any media endpoint.
function fixture(t: TestContext) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(readFileSync('migrations/0001_catalog.sql', 'utf8'))
  function prepare(query: string) {
    const stmt = db.prepare(query)
    let params: SQLInputValue[] = []
    return {
      bind(...values: SQLInputValue[]) {
        params = values
        return this
      },
      run() {
        return { meta: stmt.run(...params) }
      },
      first() {
        return stmt.get(...params) || null
      },
      all() {
        return { results: stmt.all(...params) }
      },
    }
  }
  function batch(writes: ReturnType<typeof prepare>[]) {
    db.exec('BEGIN')
    try {
      const results = writes.map((w) => w.run())
      db.exec('COMMIT')
      return results
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  const env: Env = {
    DB: { prepare, batch } as unknown as D1Database,
    YOUTUBE_API_KEY: 'synthetic-credential',
    SYNC_ENABLED: 'true',
  } as Env
  const fake = {
    calls: [] as URL[],
    playlists: new Map<string, string[]>(),
    failPage: -1,
    unavailable: new Set<string>(),
    hidden: new Set<string>(),
    failSearch: false,
    redirectSearch: false,
    delaySearch: false,
  }
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input)
    assert.equal(url.origin, 'https://www.googleapis.com')
    assert.equal(init.redirect, 'manual')
    assert.equal(new Headers(init.headers).get('X-Goog-Api-Key'), env.YOUTUBE_API_KEY)
    assert.equal(url.href.includes(env.YOUTUBE_API_KEY!), false)
    fake.calls.push(url)
    const params = url.searchParams
    if (url.pathname.endsWith('/search')) {
      if (fake.delaySearch) await new Promise((resolve) => setTimeout(resolve, 40))
      if (fake.failSearch) return new Response(null, { status: 503 })
      if (fake.redirectSearch) return Response.redirect('https://example.invalid/', 302)
      return Response.json({
        items: [3, 1, 2].map((n) => ({ id: { videoId: id(n) } })),
        nextPageToken: 'more',
      })
    }
    if (url.pathname.endsWith('/playlistItems')) {
      const start = Number(params.get('pageToken')) || 0
      if (start === fake.failPage) return new Response(null, { status: 500 })
      const playlist = fake.playlists.get(params.get('playlistId')!)
      if (!playlist) return new Response(null, { status: 403 })
      const items = playlist.slice(start, start + 50).map((videoId) => ({
        id: 'item_' + videoId,
        contentDetails: { videoId },
      }))
      return Response.json({
        items,
        nextPageToken: start + 50 < playlist.length ? String(start + 50) : undefined,
      })
    }
    assert.ok(url.pathname.endsWith('/videos'))
    const ids = params.get('id')!.split(',')
    assert.ok(ids.length <= 50)
    return Response.json({
      items: ids
        .filter((v) => !fake.hidden.has(v))
        .map((v) => ({
          id: v,
          snippet: { title: 'Version ' + v, channelTitle: 'Synthetic channel' },
          status: { privacyStatus: 'public', embeddable: !fake.unavailable.has(v) },
          contentDetails: { duration: 'PT3M04S', regionRestriction: { allowed: ['US'] } },
        })),
    })
  })
  async function api<R = AdminBook>(path: string, body?: unknown, status = 200): Promise<R> {
    const response = await catalog(
      new Request(
        'https://example.invalid/api/' + path,
        body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) },
      ),
      env,
    )
    const data = await response.json()
    assert.equal(response.status, status, JSON.stringify(data).slice(0, 300))
    assert.match(response.headers.get('Cache-Control')!, /no-store/)
    return data as R
  }
  return { db, env, fake, api }
}

test('the starter catalog publishes, shares versions between playlists and restores without live searches', async (t) => {
  const { api, fake } = fixture(t)
  const book = starterBook()
  const ids = book.videos.map((video) => video.id)
  assert.equal(new Set(ids).size, Object.keys(recordings).length)
  assert.equal(new Set(book.lists.map((list) => list.id)).size, book.lists.length)
  for (let i = 0; i < ids.length; i += 50) {
    await api('admin/videos', { ids: ids.slice(i, i + 50) })
  }
  await api('admin/catalog', { action: 'publish', book })
  const live = await api<Book>('catalog')
  const lists = populatedLists(live)
  assert.deepEqual(lists.map((l) => l.ids), book.lists.map((l) => l.ids))
  assert.deepEqual(
    lists.filter((l) => l.section === 'decades').map((l) => l.name),
    ['2020s', '2010s', '2000s', '1990s', '1980s', '1970s', '1960s', '1950s'],
  )
  for (const list of lists) {
    assert.ok(list.videos.length >= 12, list.name)
    assert.equal(new Set(list.ids).size, list.ids.length)
    assert.ok(list.videos.every((v) => v.published && v.ref && v.tags?.includes(list.name)))
  }
  const duet = matchSongs(live.videos, 'Shallow')
  const broadway = lists.find((list) => list.id === 'phooey-broadway-favorites')!
  const showTunes = lists.find((list) => list.id === 'phooey-show-tunes')!
  assert.equal(broadway.videos.length, 24)
  assert.ok(broadway.ids.every((id) => !showTunes.ids.includes(id)))
  assert.deepEqual(matchSongs(live.videos, 'Broadway Favorites').videos.map((v) => v.id), broadway.ids)
  assert.ok(duet.clear)
  assert.equal(duet.videos.length, 1)
  for (const query of ['duets', 'movie night', '2010s']) {
    assert.ok(matchSongs(live.videos, query).videos.includes(duet.videos[0]))
  }
  assert.ok(matchSongs(live.videos, '80s').videos.some((v) => v.title === 'Africa'))
  assert.ok(fake.calls.every((url) => url.pathname.endsWith('/videos')))
  await api('admin/catalog', { action: 'rollback', rev: live.rev, target: 0 })
  assert.deepEqual((await api<Book>('catalog')).lists, [])
})

test('catalog without a key preserves an exact pasted ID and anonymous favorites', async (t) => {
  const { env, api, fake } = fixture(t)
  delete env.YOUTUBE_API_KEY
  assert.deepEqual(await api('catalog'), { rev: 0, videos: [], lists: [] })
  const [video] = (await api<SearchResult>('videos', { ids: [id(1)] })).videos
  assert.equal(video.published, false)
  assert.equal(video.available, undefined)
  assert.match(video.ref!, /^[a-f0-9]{32}$/)
  assert.deepEqual((await api<SearchResult>('videos', { refs: [video.ref] })).videos, [video])
  assert.equal((await lookup(env, id(1)))?.published, false)
  assert.equal(await lookup(env, 'bad-id'), null)
  await api('search', { q: 'Example' }, 503)
  await api('videos', { ids: ['not-a-video-id'] }, 400)
  await api('videos', { ids: [id(1)], refs: [video.ref] }, 400)
  await api(
    'admin/catalog',
    { action: 'publish', book: { rev: 0, videos: [{ ...video, available: true }], lists: [] } },
    422,
  )
  assert.equal(fake.calls.length, 0)
})

test('filtered search preserves order, batches verification and meters misses and extra pages', async (t) => {
  const { env, api, fake, db } = fixture(t)
  env.SEARCH_LIMIT = '2'
  fake.unavailable.add(id(1))
  const result = await api<SearchResult>('search', { q: 'Sample artist' })
  assert.deepEqual(
    result.videos.map((v) => v.id),
    [id(3), id(2)],
  )
  assert.equal(result.videos[0].duration, 184)
  assert.equal(fake.calls[0].searchParams.get('q'), 'Sample artist karaoke')
  assert.equal(fake.calls[0].searchParams.get('videoEmbeddable'), 'true')
  assert.equal(fake.calls[0].searchParams.get('videoSyndicated'), 'true')
  const hit = await api<SearchResult>('admin/search', { q: 'Sample artist' })
  assert.equal(hit.cached, true)
  assert.equal(fake.calls.length, 2)
  await api('search', { q: 'Sample artist', page: result.next })
  await api('search', { q: 'Another title' }, 429)
  await api('catalog')
  const usage = await api<Usage>('admin/usage')
  assert.deepEqual([usage.searches, usage.cacheHits, usage.videoChecks, usage.catalogReads], [2, 1, 1, 1])
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM search_cache').all()).includes('Sample artist'))
  await api('videos', { ids: [id(8)] })
  assert.equal((await api<Usage>('admin/usage')).videoChecks, 2)
})

test('simultaneous searches share one reservation and recover expired leases', async (t) => {
  const { api, fake, db } = fixture(t)
  fake.delaySearch = true
  const find = () => api<SearchResult>('search', { q: 'Together' })
  const batch = await Promise.all([find(), find(), find()])
  assert.equal(batch.filter((r) => r.cached).length, 2)
  assert.deepEqual(batch[0].videos, batch[1].videos)
  assert.equal(fake.calls.length, 2)
  db.exec("UPDATE search_cache SET ids='', page='abandoned', expires=0")
  await find()
  assert.equal(fake.calls.filter((url) => url.pathname.endsWith('/search')).length, 2)
})

test('a failed search is counted, a zero budget blocks even the first request', async (t) => {
  const { env, api, fake } = fixture(t)
  env.SEARCH_LIMIT = '0'
  await api('search', { q: 'example' }, 429)
  assert.equal(fake.calls.length, 0)
  env.SEARCH_LIMIT = '5'
  fake.failSearch = true
  await api('search', { q: 'example', karaoke: false }, 502)
  assert.equal(fake.calls[0].searchParams.get('q'), 'example')
  const usage = await api<Usage>('admin/usage')
  assert.deepEqual([usage.searches, usage.failures], [1, 1])
})

test('a provider redirect fails closed and releases the search reservation', async (t) => {
  const { api, fake } = fixture(t)
  fake.redirectSearch = true
  await api('search', { q: 'Redirect' }, 502)
  assert.equal(fake.calls.length, 1)
  fake.redirectSearch = false
  const result = await api<SearchResult>('search', { q: 'Redirect' })
  assert.equal(result.cached, false)
  assert.equal(result.videos.length, 3)
})

test('the Pacific reset handles both daylight-saving transitions', () => {
  for (const [utc, expected] of [
    ['2026-03-08T08:01:00Z', '2026-03-09T07:00:00Z'],
    ['2026-11-01T07:01:00Z', '2026-11-02T08:00:00Z'],
  ]) {
    const now = Date.parse(utc)
    assert.equal(midnight(now), Date.parse(expected))
    assert.notEqual(day(now), day(midnight(now)))
  }
})

test('publishing, stale draft conflicts, exact membership, rollback and idempotent popularity', async (t) => {
  const { api, env, db } = fixture(t)
  const { videos } = await api<SearchResult>('admin/videos', { ids: [id(1), id(2), id(3)] })
  const book: Book = {
    rev: 0,
    videos: videos.slice(0, 2).map((v) => ({ ...v, title: 'First song', songId: 'song', artist: 'Artist' })),
    lists: ['party', 'genres', 'decades'].map((section, i) => ({
      ...list('list' + i),
      section,
      ids: [id(1)],
    })) as Book['lists'],
  }
  const saved = await api('admin/catalog', { action: 'save', book })
  assert.equal((await api<Book>('catalog')).videos.length, 0)
  await api('admin/catalog', { action: 'save', book }, 409)
  const published = await api('admin/catalog', { action: 'publish', book: saved.book })
  assert.equal(published.publishedRev, 2)
  const live = await api<Book>('catalog')
  assert.equal(live.lists.length, 3)
  assert.equal(live.videos[0].title, 'First song')
  assert.equal(live.videos[0].youtubeTitle, 'Version ' + id(1))
  assert.equal(live.videos[0].published, true)
  const inside = (await lookup(env, id(1)))!
  const other = (await lookup(env, id(2)))!
  const outside = (await lookup(env, id(3)))!
  assert.equal(inside.published, true)
  assert.equal(outside.published, false)
  assert.equal((await api<SearchResult>('videos', { refs: [inside.ref] })).videos[0].published, true)
  await recordAccepted(env, 'one', inside)
  await recordAccepted(env, 'one', inside)
  await recordAccepted(env, 'two', other)
  await recordAccepted(env, 'three', outside)
  await recordAccepted(env, 'four', inside, Date.now() - 8 * DAY)
  const report = await api<Usage>('admin/usage?days=7')
  assert.equal(report.popular.length, 1)
  assert.equal(report.popular[0].count, 2)
  assert.equal(report.popular[0].id, id(1))
  assert.equal(report.configured, true)
  assert.equal(report.generalLimit, 10000)
  assert.equal(report.outside, 1)
  const reset = await api('admin/catalog', {
    action: 'publish',
    book: { rev: 2, videos: [], lists: [list('empty')] },
  })
  assert.deepEqual((await api<Book>('catalog')).lists, [])
  assert.equal((await lookup(env, id(1)))!.published, false)
  await api('admin/catalog', { action: 'rollback', rev: reset.book.rev, target: 2 })
  assert.equal((await lookup(env, id(1)))!.published, true)
  assert.ok(!JSON.stringify(db.prepare('SELECT data FROM editions').all()).includes('Synthetic channel'))
})

test('full playlist scans stage 120 items, survive a failed final page, preserve order and deduplicate reviews', async (t) => {
  const { api, env, fake, db } = fixture(t)
  const original = Array.from({ length: 120 }, (_, i) => id(i))
  fake.playlists.set(source, original)
  fake.playlists.set(second, [id(35), id(34), id(35)])
  await api('admin/catalog', {
    action: 'save',
    book: { rev: 0, videos: [], lists: [list('pop'), list('dance')] },
  })
  let admin = await api('admin/sources', {
    action: 'add',
    url: 'https://www.youtube.com/playlist?list=' + source,
    listId: 'pop',
  })
  assert.equal(admin.review.length, 120)
  assert.equal(fake.calls.length, 6)
  admin = await api('admin/sources', { action: 'add', url: second, listId: 'dance' })
  assert.equal(admin.review.length, 120)
  assert.equal(admin.review[34].sources.length, 2)
  assert.equal(admin.sources[1].duplicates, 1)
  admin = await api('admin/review', { action: 'accept', rev: admin.book.rev, ids: original.slice(0, 100) })
  assert.deepEqual(admin.book.lists[1].ids, [id(35), id(34)])
  assert.equal(admin.book.videos.length, 100)
  assert.equal((await api<Book>('catalog')).videos.length, 0)
  admin = await api('admin/review', { action: 'dismiss', rev: admin.book.rev, ids: original.slice(100) })
  admin = await api('admin/catalog', { action: 'publish', book: admin.book })
  assert.equal(admin.review.length, 0)
  const last = admin.sources[0].last
  const changed = original.slice(1)
  changed.unshift(changed.pop()!)
  changed.splice(60, 0, id(120), id(121))
  fake.playlists.set(source, changed)
  fake.failPage = 100
  const refresh = () => api('admin/sources', { action: 'check', id: source })
  admin = await refresh()
  assert.ok(admin.sources[0].error)
  assert.equal(admin.sources[0].last, last)
  assert.equal(admin.sources[0].total, 120)
  assert.equal(admin.review.length, 0)
  fake.failPage = -1
  admin = await refresh()
  assert.equal(admin.sources[0].removed, 1)
  assert.equal(admin.sources[0].total, 121)
  assert.deepEqual(
    admin.review.map((c) => c.video.id),
    [id(120), id(121)],
  )
  assert.equal((await refresh()).review.length, 2)
  assert.deepEqual((await api<Book>('catalog')).lists[0].ids, original.slice(0, 100))
  assert.equal((await api<Usage>('admin/usage')).searches, 0)
  fake.unavailable.add(id(120))
  fake.hidden.add(id(121))
  await refresh()
  await api('admin/review', { action: 'accept', rev: admin.book.rev, ids: [id(120)] }, 422)
  db.exec('UPDATE playlist_sources SET next_ms=0')
  await api('admin/sources', { action: 'pause', id: second })
  await sync(env)
  const final = await api('admin/catalog')
  assert.equal(final.sources[1].next, 0)
  assert.ok(final.sources[0].next > Date.now())
  const unlinked = await api('admin/sources', { action: 'unlink', id: source })
  assert.equal(unlinked.sources.length, 1)
  assert.equal(unlinked.book.videos.length, 100)
})

async function concurrentReview(t: TestContext, update: (db: DatabaseSync) => void) {
  const { api, db, env, fake } = fixture(t)
  fake.playlists.set(source, [id(1)])
  await api('admin/catalog', {
    action: 'save',
    book: { rev: 0, videos: [], lists: [list('pop'), list('rock')] },
  })
  const before = await api('admin/sources', { action: 'add', url: source, listId: 'pop' })
  // Interleave the external change after the review read, just before the D1 transaction.
  const batch = env.DB.batch.bind(env.DB)
  t.mock.method(
    env.DB,
    'batch',
    (writes: D1PreparedStatement[]) => {
      update(db)
      return batch(writes)
    },
    { times: 1 },
  )
  return { api, db, before }
}

test('a source linked while saving stays available for separate review', async (t) => {
  const { api, before } = await concurrentReview(t, (db) => {
    db.prepare(
      `INSERT INTO playlist_sources(id,list_id,next_ms,snapshot)
      SELECT ?, 'rock', next_ms, snapshot FROM playlist_sources WHERE id=?`,
    ).run(second, source)
  })
  const after = await api('admin/review', { action: 'dismiss', rev: before.book.rev, ids: [id(1)] })
  assert.deepEqual(
    after.review.map((c) => c.sources),
    [[second]],
  )
  assert.equal(after.review[0].video.id, id(1))
})

for (const [change, update] of [
  ['rescan', "UPDATE playlist_sources SET snapshot='[]'"],
  ['destination change', "UPDATE playlist_sources SET list_id='rock'"],
  ['unlink', 'DELETE FROM playlist_sources'],
]) {
  test('review leaves the draft and decisions untouched on a concurrent ' + change, async (t) => {
    const { api, db, before } = await concurrentReview(t, (connection) => connection.exec(update))
    await api('admin/review', { action: 'accept', rev: before.book.rev, ids: [id(1)] }, 409)
    assert.deepEqual((await api('admin/catalog')).book, before.book)
    assert.deepEqual(db.prepare('SELECT * FROM playlist_decisions').all(), [])
  })
}

test('metadata expiration and disabled sync do not mutate editorial rows', async (t) => {
  const { api, env, db, fake } = fixture(t)
  const { videos } = await api<SearchResult>('admin/videos', { ids: [id(1)] })
  await api('admin/catalog', { action: 'publish', book: { rev: 0, videos, lists: [] } })
  db.exec('UPDATE video_data SET checked=0')
  env.SYNC_ENABLED = 'false'
  await sync(env)
  assert.equal((await api<Book>('catalog')).videos.length, 0)
  assert.equal(fake.calls.length, 1)
  env.SYNC_ENABLED = 'true'
  await sync(env)
  assert.equal((await api<Book>('catalog')).videos.length, 1)
  assert.equal(fake.calls.length, 2)
  assert.ok(!JSON.stringify(db.prepare('SELECT data FROM editions').all()).includes('Version test_'))
})

test('manual admin verification immediately hides a blocked version without retargeting a favorite', async (t) => {
  const { api, env, fake } = fixture(t)
  const { videos } = await api<SearchResult>('admin/videos', { ids: [id(1)] })
  const { ref } = videos[0]
  await api('admin/catalog', {
    action: 'publish',
    book: { rev: 0, videos, lists: [{ ...list('pop'), ids: [id(1)] }] },
  })
  fake.unavailable.add(id(1))
  const checked = await api<SearchResult>('admin/videos', { ids: [id(1)] })
  assert.equal(checked.videos[0].available, false)
  assert.equal((await api<Book>('catalog')).lists.length, 0)
  const favorite = (await api<SearchResult>('videos', { refs: [ref] })).videos[0]
  assert.equal(favorite.id, id(1))
  assert.equal(favorite.ref, ref)
  assert.equal(favorite.available, false)
  assert.equal(await lookup(env, id(1)), null)
})

test('scheduled scans preserve reserved quota and reject overlapping work', async (t) => {
  const { env, api, db, fake } = fixture(t)
  fake.playlists.set(source, [id(1)])
  await api('admin/catalog', { action: 'save', book: { rev: 0, videos: [], lists: [list('pop')] } })
  await api('admin/sources', { action: 'add', url: source, listId: 'pop' })
  db.exec('UPDATE playlist_sources SET next_ms=0, until_ms=9999999999999')
  await api('admin/sources', { action: 'check', id: source }, 409)
  db.exec('UPDATE playlist_sources SET until_ms=0')
  env.GENERAL_LIMIT = '3'
  await sync(env)
  const { sources } = await api('admin/catalog')
  assert.match(sources[0].error!, /allowance/)
  assert.equal(sources[0].total, 1)
  assert.equal(fake.calls.length, 2)
  await api('videos', { ids: [id(2)] })
  assert.equal(fake.calls.length, 3)
  await api('videos', { ids: [id(3)] }, 429)
})
