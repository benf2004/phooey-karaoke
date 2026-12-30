import type { Env } from './env'
import type { Video } from '../shared/types'
import type { SearchResult } from '../shared/catalog'

export const DAY = 86_400_000
export const validId = (id: unknown): id is string => typeof id === 'string' && /^[\w-]{11}$/.test(id)
export class CatalogError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message)
  }
}
const pacific = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
export const day = (time = Date.now()) => pacific.format(time)
export function midnight(now = Date.now()) {
  // The offset can change on a DST boundary. Test the two possible local midnights.
  const tomorrow = Date.parse(day(now)) + DAY
  return [7, 8].map((hour) => tomorrow + hour * 3_600_000).find((t) => day(t) !== day(now))!
}
function allowance(value: string | undefined, fallback: number) {
  return value && /^\d{1,8}$/.test(value) ? Number(value) : fallback
}
export const searchLimit = (env: Env) => allowance(env.SEARCH_LIMIT, 100)
export const generalLimit = (env: Env) => allowance(env.GENERAL_LIMIT, 10_000)
type Metric = 'searches' | 'videoChecks' | 'playlistChecks' | 'failures' | 'cacheHits' | 'catalogReads'
export async function count(env: Env, field: Metric, scheduled = false) {
  // Reserve the call before fetching. A conditional SQL update also handles two
  // Workers racing for the last available call. Cache hits use neither budget.
  const limit = generalLimit(env)
  const remaining = scheduled ? Math.floor(limit * 0.9) : limit
  const [filter, ceiling] =
    field === 'searches'
      ? ['searches', searchLimit(env)]
      : field === 'videoChecks' || field === 'playlistChecks'
        ? ['videoChecks + playlistChecks', remaining]
        : ['0', 1]
  const result = await env.DB.prepare(
    `INSERT INTO daily_usage(day, updated, ${field})
    SELECT ?, ?, 1 WHERE ? > 0
    ON CONFLICT(day) DO UPDATE SET ${field}=${field}+1, updated=excluded.updated
    WHERE ${filter} < ?`,
  )
    .bind(day(), Date.now(), ceiling, ceiling)
    .run()
  if (!result.meta.changes)
    throw new CatalogError(
      field === 'searches'
        ? 'Today’s YouTube search limit is reached. Try the songbook, favorites or a video link.'
        : 'YouTube checks have reached the daily allowance. Try again after midnight Pacific.',
      429,
    )
}

interface YouTubeItem {
  id: string | { videoId: string }
  snippet?: {
    title: string
    channelTitle: string
    liveBroadcastContent?: string
    thumbnails?: { medium?: { url: string }; default?: { url: string } }
  }
  contentDetails?: {
    duration?: string
    videoId?: string
    regionRestriction?: { allowed?: string[]; blocked?: string[] }
    contentRating?: { ytRating?: string }
  }
  status?: { embeddable: boolean; privacyStatus: string; uploadStatus?: string }
}
interface Page {
  items: YouTubeItem[]
  nextPageToken?: string
}
const region = (env: Env) => (env.REGION || 'US').toUpperCase()

export async function youtube(
  env: Env,
  endpoint: 'videos' | 'playlistItems' | 'search',
  params: Record<string, string>,
  scheduled = false,
): Promise<Page> {
  if (!env.YOUTUBE_API_KEY)
    throw new CatalogError('YouTube is not configured. Try a video link or the songbook.', 503)
  await count(
    env,
    endpoint === 'search' ? 'searches' : endpoint === 'videos' ? 'videoChecks' : 'playlistChecks',
    scheduled,
  )
  try {
    const url = 'https://www.googleapis.com/youtube/v3/' + endpoint + '?' + new URLSearchParams(params)
    const response = await fetch(url, {
      headers: { 'X-Goog-Api-Key': env.YOUTUBE_API_KEY },
      // Workers supports manual redirects at our compatibility date. Reject
      // 3xx below so the API key is never forwarded to a different origin.
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as {
        error?: { errors?: { reason?: string }[] }
      } | null
      if (
        response.status === 429 ||
        /quota|rateLimit|dailyLimit/i.test(body?.error?.errors?.[0]?.reason || '')
      )
        throw new CatalogError('YouTube reached its limit. Try the songbook while it resets.', 429)
      if (endpoint === 'playlistItems' && [400, 403, 404].includes(response.status))
        throw new CatalogError('Could not read this playlist. Check the public link and try again.', 422)
      throw new Error()
    }
    const result = (await response.json()) as Page
    if (!Array.isArray(result.items)) throw new Error()
    return result
  } catch (error) {
    await count(env, 'failures')
    if (error instanceof CatalogError) throw error
    throw new CatalogError('YouTube did not respond. Please try again.', 502)
  }
}

function videoInfo(item: YouTubeItem, country: string): Video | undefined {
  const { id, snippet, status, contentDetails: details } = item
  if (!validId(id)) return
  const blocked = details?.regionRestriction
  const length = /^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(details?.duration || '')
  const duration = length
    ? (+length[1] || 0) * 86400 + (+length[2] || 0) * 3600 + (+length[3] || 0) * 60 + (+length[4] || 0)
    : undefined
  const available =
    !!snippet?.title &&
    status?.embeddable === true &&
    ['public', 'unlisted'].includes(status.privacyStatus) &&
    (!status.uploadStatus || status.uploadStatus === 'processed') &&
    !blocked?.blocked?.includes(country) &&
    (!blocked?.allowed || blocked.allowed.includes(country)) &&
    details?.contentRating?.ytRating !== 'ytAgeRestricted' &&
    (!snippet.liveBroadcastContent || snippet.liveBroadcastContent === 'none')
  if (!available) return
  return {
    id,
    available,
    title: snippet.title,
    channel: snippet.channelTitle,
    duration,
    thumbnail: snippet.thumbnails?.medium?.url || snippet.thumbnails?.default?.url,
  }
}
export const unavailable = (id: string): Video => ({ id, title: 'Unavailable video', available: false })

export async function stored(env: Env, ids: string[], lifetime = 30 * DAY): Promise<Map<string, Video>> {
  if (!ids.length) return new Map()
  const rows = await env.DB.prepare(
    `SELECT v.id, v.ref, d.data FROM video_refs v
    LEFT JOIN video_data d ON d.id=v.id AND d.checked > ?
    WHERE v.id IN (SELECT value FROM json_each(?))`,
  )
    .bind(Date.now() - lifetime, JSON.stringify(ids))
    .all<{ id: string; ref: string; data: string | null }>()
  return new Map(
    rows.results.map(({ id, ref, data }) => [
      id,
      { ...(data ? JSON.parse(data) : { id, title: 'Unverified YouTube video' }), ref },
    ]),
  )
}

// One metadata request per batch. No audio, video, or thumbnail files pass through this Worker.
export async function check(env: Env, ids: string[], fresh = false, scheduled = false): Promise<Video[]> {
  if (!ids.length) return []
  if (!ids.every(validId)) throw new CatalogError('Check the YouTube video link.')
  const known = await stored(env, ids, env.YOUTUBE_API_KEY ? DAY : 30 * DAY)
  const needed = [...new Set(ids)].filter((id) => fresh || known.get(id)?.available === undefined)
  if (needed.length) {
    const refs = env.DB.prepare('INSERT OR IGNORE INTO video_refs(id) SELECT value FROM json_each(?)').bind(
      JSON.stringify(needed),
    )
    if (!env.YOUTUBE_API_KEY) {
      await refs.run()
    } else {
      const videos: Video[] = []
      for (let i = 0; i < needed.length; i += 50) {
        const batch = needed.slice(i, i + 50)
        const { items } = await youtube(
          env,
          'videos',
          {
            id: batch.join(','),
            part: 'snippet,status,contentDetails',
            fields:
              'items(id,snippet(title,channelTitle,thumbnails,liveBroadcastContent),status(embeddable,privacyStatus,uploadStatus),contentDetails(duration,regionRestriction,contentRating))',
          },
          scheduled,
        )
        const results = new Map(items.map((item) => [item.id, videoInfo(item, region(env))]))
        for (const id of batch) videos.push(results.get(id) ?? unavailable(id))
      }
      await env.DB.batch([
        refs,
        env.DB.prepare(
          `INSERT INTO video_data(id,checked,data)
        SELECT json_extract(value,'$.id'), ?, value FROM json_each(?) WHERE 1
        ON CONFLICT(id) DO UPDATE SET checked=excluded.checked, data=excluded.data`,
        ).bind(Date.now(), JSON.stringify(videos)),
      ])
    }
    for (const [id, video] of await stored(env, needed)) known.set(id, video)
  }
  return ids.map((id) => known.get(id) ?? unavailable(id))
}

export async function search(env: Env, q: string, karaoke = true, page?: string): Promise<SearchResult> {
  if (
    typeof q !== 'string' ||
    !q.trim() ||
    q.length > 160 ||
    (page !== undefined && (typeof page !== 'string' || page.length > 1024))
  )
    throw new CatalogError('Enter a song title or artist.')
  let query = q.trim().replace(/\s+/g, ' ')
  if (karaoke && !/\bkaraoke\b/i.test(query)) query += ' karaoke'
  const params = {
    part: 'snippet',
    type: 'video',
    q: query,
    maxResults: '10',
    videoEmbeddable: 'true',
    videoSyndicated: 'true',
    regionCode: region(env),
    relevanceLanguage: env.LANGUAGE || 'en',
    fields: 'items(id/videoId),nextPageToken',
    ...(page ? { pageToken: page } : {}),
  }
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(params)))
  const digest = Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, '0')).join('')
  // A conditional write coordinates Workers in different isolates. An empty
  // ID list string with a lease token in page means the result is in flight.
  // A completed empty search is stored as the JSON string "[]".
  const read = () =>
    env.DB.prepare('SELECT ids, page FROM search_cache WHERE digest=? AND expires>?')
      .bind(digest, Date.now())
      .first<{ ids: string; page: string | null }>()
  const lease = crypto.randomUUID()
  let hit = await read()
  if (!hit) {
    const now = Date.now()
    const claimed = await env.DB.prepare(
      `INSERT INTO search_cache(digest,expires,ids,page) VALUES(?,?,'',?)
      ON CONFLICT(digest) DO UPDATE SET expires=excluded.expires, ids='', page=excluded.page
      WHERE expires<=?`,
    )
      .bind(digest, now + 30_000, lease, now)
      .run()
    if (!claimed.meta.changes) hit = await read()
    if (!claimed.meta.changes && !hit) throw new CatalogError('Search interrupted. Please try again.', 503)
  }
  if (hit) {
    for (let n = 0; n < 13 && hit && !hit.ids; n++) {
      await new Promise((done) => setTimeout(done, Math.min(2000, 150 * 2 ** n)))
      hit = await read()
    }
    if (!hit?.ids) throw new CatalogError('This search could not finish. Please try again.', 503)
    await count(env, 'cacheHits')
    const videos = await check(env, JSON.parse(hit.ids))
    return { videos: videos.filter((v) => v.available), next: hit.page || undefined, cached: true }
  }
  try {
    const result = await youtube(env, 'search', params)
    const ids = result.items
      .map((item) => (typeof item.id === 'object' ? item.id.videoId : null))
      .filter(validId)
    const next = result.nextPageToken
    const videos = await check(env, ids)
    await env.DB.prepare(
      "UPDATE search_cache SET expires=?, ids=?, page=? WHERE digest=? AND ids='' AND page=?",
    )
      .bind(Date.now() + 900_000, JSON.stringify(ids), next ?? null, digest, lease)
      .run()
    return { videos: videos.filter((v) => v.available), next, cached: false }
  } catch (error) {
    await env.DB.prepare("DELETE FROM search_cache WHERE digest=? AND ids='' AND page=?")
      .bind(digest, lease)
      .run()
    throw error
  }
}
