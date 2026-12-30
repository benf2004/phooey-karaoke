import type { Env } from './env'
import type { Video } from '../shared/types'
import type { Book, Usage } from '../shared/catalog'
import {
  CatalogError,
  DAY,
  check,
  count,
  day,
  generalLimit,
  midnight,
  search,
  searchLimit,
  unavailable,
  validId,
} from './youtube'
import { labelVersions, readBook, writeEdition } from './songbook'
import { adminBook, review, sourceAction } from './playlists'

export { lookup } from './songbook'
export { sync } from './playlists'

// The room's outbox can safely retry this write. Use the actual acceptance date
// and song identity from that event even when delivery crosses a new publication.
export async function recordAccepted(
  env: Env,
  requestId: string,
  video: Video,
  acceptedAt = Date.now(),
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO accepted_requests(request_id,day,song_id,video_id) VALUES(?,?,?,?)
    ON CONFLICT(request_id) DO NOTHING`,
  )
    .bind(
      requestId,
      day(acceptedAt),
      video.published ? video.songId || video.id : null,
      video.published ? video.id : null,
    )
    .run()
}

type Counters = Pick<
  Usage,
  'searches' | 'failures' | 'cacheHits' | 'videoChecks' | 'playlistChecks' | 'catalogReads' | 'updated'
>
async function usage(env: Env, period: string | null): Promise<Usage> {
  const days = Math.min(365, Math.max(1, Math.floor(Number(period) || 7)))
  const today = day()
  const start = new Date(Date.parse(today) - (days - 1) * DAY).toISOString().slice(0, 10)
  const daily = await env.DB.prepare('SELECT * FROM daily_usage WHERE day=?').bind(today).first<Counters>()
  const totals = await env.DB.prepare(
    `SELECT song_id, max(video_id) AS video_id, count(*) AS n FROM accepted_requests
    WHERE day>=? AND day<=? GROUP BY song_id ORDER BY n DESC,song_id`,
  )
    .bind(start, today)
    .all<{ song_id: string | null; video_id: string; n: number }>()
  const book = await readBook(env, 'live')
  const preferred = new Map<string, Video>()
  for (const video of book.videos) {
    const key = video.songId || video.id
    if (!preferred.has(key)) preferred.set(key, video)
  }
  const popular: Usage['popular'] = []
  let outside = 0
  for (const row of totals.results) {
    if (row.song_id === null) outside = row.n
    else if (popular.length < 20) {
      const video = preferred.get(row.song_id)
      popular.push({
        id: video?.id || row.video_id,
        title: video?.title || 'Archived song',
        count: row.n,
        archived: !video,
      })
    }
  }
  return {
    configured: !!env.YOUTUBE_API_KEY,
    generalLimit: generalLimit(env),
    searches: daily?.searches || 0,
    failures: daily?.failures || 0,
    cacheHits: daily?.cacheHits || 0,
    videoChecks: daily?.videoChecks || 0,
    playlistChecks: daily?.playlistChecks || 0,
    catalogReads: daily?.catalogReads || 0,
    updated: daily?.updated || Date.now(),
    limit: searchLimit(env),
    resetAt: midnight(),
    popular,
    outside,
  }
}

async function videos(env: Env, data: { ids?: string[]; refs?: string[] }, refresh: boolean) {
  const { ids, refs } = data
  if (Array.isArray(ids) && ids.length <= 50 && ids.every(validId) && refs === undefined)
    return { videos: await labelVersions(env, await check(env, ids, refresh)) }
  if (
    !Array.isArray(refs) ||
    refs.length > 500 ||
    ids !== undefined ||
    !refs.every((ref) => typeof ref === 'string' && /^[a-f0-9]{32}$/.test(ref))
  )
    throw new CatalogError('Check the video IDs or saved references.')
  const rows = await env.DB.prepare(
    'SELECT id,ref FROM video_refs WHERE ref IN (SELECT value FROM json_each(?))',
  )
    .bind(JSON.stringify(refs))
    .all<{ id: string; ref: string }>()
  const byRef = new Map(
    (
      await check(
        env,
        rows.results.map((r) => r.id),
      )
    ).map((v) => [v.ref, v]),
  )
  const matched = refs.map((ref) => byRef.get(ref) || { ...unavailable(''), ref })
  return { videos: await labelVersions(env, matched) }
}

// The outer Worker checks the admin cookie or active room membership before
// dispatching. Admin-only operations are matched by their exact prefixed path.
async function handle(req: Request, env: Env) {
  const url = new URL(req.url)
  const path = url.pathname
  if (req.method === 'GET') {
    if (path === '/api/catalog') {
      await count(env, 'catalogReads')
      return readBook(env, 'live')
    }
    if (path === '/api/admin/catalog') return adminBook(env)
    if (path === '/api/admin/usage') return usage(env, url.searchParams.get('days'))
  }
  if (req.method !== 'POST') throw new CatalogError('Unknown catalog endpoint.', 404)
  const maxBytes = path === '/api/admin/catalog' ? 4_000_000 : 100_000
  if (Number(req.headers.get('Content-Length')) > maxBytes)
    throw new CatalogError('The request is too large.', 413)
  const data = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw new CatalogError('Expected a JSON object.')
  switch (path) {
    case '/api/search':
    case '/api/admin/search': {
      const result = await search(
        env,
        data.q as string,
        data.karaoke !== false,
        data.page as string | undefined,
      )
      result.videos = await labelVersions(env, result.videos)
      return result
    }
    case '/api/videos':
    case '/api/admin/videos':
      return videos(env, data, path === '/api/admin/videos')
    case '/api/admin/catalog':
      if (data.action === 'save' || data.action === 'publish') {
        await writeEdition(env, data.book as Book, data.action === 'publish')
      } else if (data.action === 'rollback' && Number.isSafeInteger(data.target)) {
        const target = await readBook(env, Number(data.target))
        await writeEdition(env, { ...target, rev: data.rev as number }, true)
      } else throw new CatalogError('Choose a valid songbook action.')
      break
    case '/api/admin/sources':
      await sourceAction(env, data as Parameters<typeof sourceAction>[1])
      break
    case '/api/admin/review':
      await review(env, data as Parameters<typeof review>[1])
      break
    default:
      throw new CatalogError('Unknown catalog endpoint.', 404)
  }
  return adminBook(env)
}

export async function catalog(req: Request, env: Env): Promise<Response> {
  const headers = { 'Cache-Control': 'private, no-store' }
  try {
    return Response.json(await handle(req, env), { headers })
  } catch (error) {
    if (error instanceof CatalogError)
      return Response.json({ error: error.message }, { status: error.status, headers })
    return Response.json(
      { error: 'The songbook is temporarily unavailable. Try again.' },
      { status: 503, headers },
    )
  }
}
