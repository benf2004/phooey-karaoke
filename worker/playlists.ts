import type { Env } from './env'
import type { AdminBook, Book, Candidate, Source } from '../shared/catalog'
import { CatalogError, DAY, check, stored, unavailable, validId, youtube } from './youtube'
import { conflict, edition, readBook, writeEdition, type ReviewedSource } from './songbook'

type Item = { item: string; video: string }
type Row = {
  id: string
  list_id: string
  paused: number
  last_ms: number | null
  next_ms: number
  error: string | null
  snapshot: string
  removed: number
  duplicates: number
  until_ms: number
}

function playlistId(input: string) {
  let id = input
  if (typeof input === 'string' && input.includes('://')) {
    let url: URL
    try {
      url = new URL(input)
    } catch {
      throw new CatalogError('Check the playlist link.')
    }
    if (url.protocol !== 'https:' || !/^(?:(?:www|music|m)\.)?youtube\.com$/.test(url.hostname))
      throw new CatalogError('Use a public YouTube playlist link.')
    id = url.searchParams.get('list') || ''
  }
  if (typeof id !== 'string' || !/^[\w-]{10,100}$/.test(id)) throw new CatalogError('Check the playlist ID.')
  return id
}

async function snapshot(env: Env, id: string, scheduled: boolean) {
  const seen = new Set<string>()
  const items: Item[] = []
  let token: string | undefined
  do {
    if (seen.size >= 100 || (token && seen.has(token)))
      throw new CatalogError('Could not finish this playlist. Check its size and try again.')
    seen.add(token || '')
    const page = await youtube(
      env,
      'playlistItems',
      {
        part: 'contentDetails',
        fields: 'items(id,contentDetails/videoId),nextPageToken',
        playlistId: id,
        maxResults: '50',
        ...(token ? { pageToken: token } : {}),
      },
      scheduled,
    )
    for (const item of page.items) {
      if (typeof item.id !== 'string' || !validId(item.contentDetails?.videoId))
        throw new CatalogError('An incomplete playlist page arrived. Try again.', 502)
      items.push({ item: item.id, video: item.contentDetails.videoId })
    }
    token = page.nextPageToken
  } while (token)
  const ids = [...new Set(items.map((i) => i.video))]
  await check(env, ids, true, scheduled)
  return { items, duplicates: items.length - ids.length }
}

async function scan(env: Env, id: string, scheduled: boolean) {
  const start = Date.now()
  const lease = crypto.randomUUID()
  const row = await env.DB.prepare(
    `UPDATE playlist_sources SET lease=?, until_ms=?
    WHERE id=? AND until_ms<=? AND (?=0 OR (paused=0 AND next_ms<=?)) RETURNING snapshot`,
  )
    .bind(lease, start + 10 * 60_000, id, start, Number(scheduled), start)
    .first<{ snapshot: string }>()
  if (!row) throw new CatalogError('This source is being checked or was unlinked.', 409)
  try {
    const previous: Item[] = JSON.parse(row.snapshot)
    const { items, duplicates } = await snapshot(env, id, scheduled)
    const current = new Set(items.map((i) => i.item))
    const removed = previous.filter((i) => !current.has(i.item)).length
    const now = Date.now()
    const saved = await env.DB.prepare(
      `UPDATE playlist_sources SET snapshot=?, removed=?, duplicates=?,
      last_ms=?, next_ms=?, error=NULL, lease=NULL, until_ms=0 WHERE id=? AND lease=?`,
    )
      .bind(JSON.stringify(items), removed, duplicates, now, now + DAY, id, lease)
      .run()
    if (!saved.meta.changes) throw new CatalogError('This source changed during its check.', 409)
  } catch (error) {
    const reason = error instanceof CatalogError ? error.message : 'Check failed. Try again.'
    await env.DB.prepare(
      `UPDATE playlist_sources SET error=?, next_ms=?, lease=NULL, until_ms=0
      WHERE id=? AND lease=?`,
    )
      .bind(reason, Date.now() + 3_600_000, id, lease)
      .run()
    if (!(error instanceof CatalogError)) throw error
    // A readable source row with its prior snapshot and retry action is useful
    // even when YouTube rejects the first check.
  }
}

export async function sourceAction(
  env: Env,
  input: { action: string; url: string; listId: string; id: string },
) {
  const { action, listId } = input
  const id = playlistId(action === 'add' ? input.url : input.id)
  if (action === 'add') {
    const draft = await edition(env, 'draft')
    if (!draft.lists.some((l) => l.id === listId))
      throw new CatalogError('Save a destination playlist first.')
    const created = await env.DB.prepare(
      'INSERT OR IGNORE INTO playlist_sources(id,list_id,next_ms) VALUES(?,?,?)',
    )
      .bind(id, listId, Date.now())
      .run()
    if (!created.meta.changes) throw new CatalogError('This source is already linked. Use Check now.', 409)
    await scan(env, id, false)
  } else if (action === 'check') await scan(env, id, false)
  else if (action === 'unlink') await env.DB.prepare('DELETE FROM playlist_sources WHERE id=?').bind(id).run()
  else if (action === 'pause' || action === 'resume') {
    await env.DB.prepare('UPDATE playlist_sources SET paused=? WHERE id=?')
      .bind(Number(action === 'pause'), id)
      .run()
  } else throw new CatalogError('Unknown playlist action.')
}

async function reviewList(env: Env, book: Book, selected?: Set<string>) {
  const linked = await env.DB.prepare('SELECT * FROM playlist_sources ORDER BY rowid').all<Row>()
  const choices = await env.DB.prepare('SELECT source,video FROM playlist_decisions').all<{
    source: string
    video: string
  }>()
  const decided = new Set(choices.results.map((d) => d.source + ':' + d.video))
  const pending = new Map<string, Set<string>>()
  const selections: ReviewedSource[] = []
  const sources: Source[] = linked.results.map((row) => {
    const items: Item[] = JSON.parse(row.snapshot)
    const ids = new Set<string>()
    for (const { video } of items) {
      if (decided.has(row.id + ':' + video)) continue
      if (!pending.has(video)) pending.set(video, new Set())
      pending.get(video)!.add(row.id)
      // Candidates are grouped globally, but their order belongs to each source.
      if (selected?.has(video)) ids.add(video)
    }
    if (ids.size)
      selections.push({
        source: row.id,
        list: row.list_id,
        last: row.last_ms,
        snapshot: row.snapshot,
        ids: [...ids],
      })
    return {
      id: row.id,
      listId: row.list_id,
      paused: !!row.paused,
      last: row.last_ms,
      next: row.next_ms,
      error: row.error || undefined,
      total: items.length,
      removed: row.removed,
      duplicates: row.duplicates,
      running: row.until_ms > Date.now(),
    }
  })
  const existing = new Set(book.videos.map((v) => v.id))
  const info = await stored(env, [...pending.keys()])
  const review: Candidate[] = [...pending].map(([id, from]) => ({
    video: info.get(id) || unavailable(id),
    sources: [...from],
    known: existing.has(id),
  }))
  return { sources, review, selections }
}

export async function adminBook(env: Env): Promise<AdminBook> {
  const book = await readBook(env, 'draft')
  const versions = await env.DB.prepare(
    'SELECT rev FROM editions WHERE published=1 ORDER BY rev DESC LIMIT 20',
  ).all<{ rev: number }>()
  const history = versions.results.map((row) => row.rev)
  const { sources, review } = await reviewList(env, book)
  return { book, publishedRev: history[0], history, sources, review }
}

export async function review(env: Env, input: { ids: string[]; action: 'accept' | 'dismiss'; rev: number }) {
  const { ids, action, rev } = input
  if (!Array.isArray(ids) || !ids.length || !ids.every(validId) || !['accept', 'dismiss'].includes(action))
    throw new CatalogError('Select videos and choose a review action.')
  const book = await readBook(env, 'draft')
  if (book.rev !== rev) throw conflict()
  const selected = new Set(ids)
  const { review, selections } = await reviewList(env, book, selected)
  const candidates = review.filter((c) => selected.has(c.video.id))
  if (candidates.length !== selected.size)
    throw new CatalogError('These items changed. Refresh the review list.', 409)
  if (action === 'accept') {
    for (const { video, known } of candidates) {
      if (!video.available) throw new CatalogError('Select only available versions.', 422)
      if (!known) book.videos.push({ ...video, songId: video.id })
    }
    const targets = new Map(book.lists.map((list) => [list.id, list]))
    for (const selection of selections) {
      const list = targets.get(selection.list)
      if (!list)
        throw new CatalogError('The destination playlist was removed. Restore it or unlink its source.', 409)
      list.ids = [...new Set([...list.ids, ...selection.ids])]
    }
  }
  await writeEdition(env, book, false, { selections, choice: action })
}

export async function sync(env: Env) {
  const now = Date.now()
  await env.DB.batch([
    env.DB.prepare('DELETE FROM search_cache WHERE expires<=?').bind(now),
    env.DB.prepare('DELETE FROM video_data WHERE checked<=?').bind(now - 29 * DAY),
  ])
  if (env.SYNC_ENABLED !== 'true' || !env.YOUTUBE_API_KEY) return
  // Bound each invocation. Stagger scans by taking one due source per tick.
  const source = await env.DB.prepare(
    `SELECT id FROM playlist_sources
    WHERE paused=0 AND next_ms<=? AND until_ms<=? ORDER BY next_ms LIMIT 1`,
  )
    .bind(now, now)
    .first<{ id: string }>()
  if (source) await scan(env, source.id, true)
  const due = await env.DB.prepare(
    `WITH refs AS (
    SELECT json_extract(value,'$.id') id FROM
      (SELECT data FROM editions ORDER BY rev DESC LIMIT 1), json_each(data,'$.videos')
    UNION SELECT json_extract(value,'$.id') FROM
      (SELECT data FROM editions WHERE published=1 ORDER BY rev DESC LIMIT 1), json_each(data,'$.videos')
    UNION SELECT json_extract(value,'$.video') FROM playlist_sources, json_each(snapshot)
  ) SELECT refs.id FROM refs LEFT JOIN video_data USING(id)
    WHERE checked IS NULL OR checked<=? ORDER BY checked LIMIT 50`,
  )
    .bind(now - 7 * DAY)
    .all<{ id: string }>()
  if (due.results.length)
    await check(
      env,
      due.results.map((v) => v.id),
      true,
      true,
    )
}
