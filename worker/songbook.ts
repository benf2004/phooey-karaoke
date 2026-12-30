import type { Env } from './env'
import type { Video } from '../shared/types'
import type { Book, Collection } from '../shared/catalog'
import { CatalogError, check, stored, unavailable, validId } from './youtube'

interface EditionRow {
  rev: number
  data: string
}
export async function edition(env: Env, target: 'draft' | 'live' | number): Promise<Book> {
  const query = env.DB.prepare(
    `SELECT rev,data FROM editions WHERE ${
      target === 'draft' ? '1' : target === 'live' ? 'published=1' : 'published=1 AND rev=?'
    } ORDER BY rev DESC LIMIT 1`,
  )
  const row = await (typeof target === 'number' ? query.bind(target) : query).first<EditionRow>()
  if (!row) throw new CatalogError('That songbook revision was not found.', 404)
  return { ...JSON.parse(row.data), rev: row.rev }
}

const idPattern = /^[\w-]{1,100}$/
function label(value: unknown, max = 160): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    throw new CatalogError('Check the names, titles and tags in this draft.')
  return value.trim()
}
function tags(values?: string[]) {
  if (values === undefined) return
  if (!Array.isArray(values) || values.length > 50) throw new CatalogError('Check song aliases and tags.')
  return [...new Set(values.map((v) => label(v)))]
}
function identifier(value: unknown) {
  if (typeof value !== 'string' || !idPattern.test(value))
    throw new CatalogError('Use a valid song or playlist ID.')
  return value
}

export function hydrate(editorial: Video, metadata: Video | undefined, published: boolean): Video {
  const info = metadata?.available === undefined ? unavailable(editorial.id) : metadata
  return {
    ...info,
    ...editorial,
    title: editorial.title || info.title,
    youtubeTitle:
      info.available && editorial.title && editorial.title !== info.title ? info.title : undefined,
    ref: metadata?.ref,
    published: published && info.available,
  }
}

// The client controls editorial content only. Discard every claimed availability,
// published flag and provider field, and preserve metadata titles by reference.
async function sanitize(env: Env, book: Book, publish: boolean) {
  if (
    !Array.isArray(book?.videos) ||
    !Array.isArray(book.lists) ||
    book.videos.length > 5000 ||
    book.lists.length > 500
  )
    throw new CatalogError('Check the size and format of this songbook.')
  const ids = new Set<string>()
  for (const video of book.videos) {
    if (!validId(video?.id)) throw new CatalogError('Check the video link.')
    if (ids.has(video.id))
      throw new CatalogError('This version is already in the songbook. Add it to another list instead.')
    ids.add(video.id)
  }
  const known = await stored(env, [...ids])
  const videos = book.videos.map((v) => {
    const info = known.get(v.id)
    if (publish && !info?.available)
      throw new CatalogError('Check or remove unavailable videos before publishing.', 422)
    const title = label(v.title, 300)
    return {
      id: v.id,
      title: title === info?.title ? '' : title,
      artist: v.artist ? label(v.artist) : undefined,
      aliases: tags(v.aliases),
      tags: tags(v.tags),
      songId: identifier(v.songId || v.id),
    }
  })
  const unique = new Set<string>()
  const lists: Collection[] = book.lists.map((list) => {
    if (
      !list ||
      unique.has(list.id) ||
      !['party', 'genres', 'decades'].includes(list.section) ||
      !Array.isArray(list.ids) ||
      list.ids.some((id: string) => !ids.has(id))
    )
      throw new CatalogError('Check for duplicate playlists or missing songs.')
    unique.add(list.id)
    return {
      id: identifier(list.id),
      name: label(list.name),
      description: list.description ? label(list.description, 500) : undefined,
      featured: !!list.featured,
      section: list.section,
      ids: [...new Set(list.ids)],
    }
  })
  return { videos, lists }
}
export const conflict = () =>
  new CatalogError(
    'A newer draft was saved. Keep your edits and compare the latest version before retrying.',
    409,
  )

export interface ReviewedSource {
  source: string
  list: string
  last: number | null
  snapshot: string
  ids: string[]
}

// Review decisions are conditional on the same change ID as the draft and
// execute within its D1 transaction. A stale tab cannot dismiss another edit.
export async function writeEdition(
  env: Env,
  book: Book,
  publish: boolean,
  decision?: { selections: ReviewedSource[]; choice: 'accept' | 'dismiss' },
) {
  if (!Number.isSafeInteger(book?.rev) || book.rev < 0) throw conflict()
  const data = JSON.stringify(await sanitize(env, book, publish))
  if (new TextEncoder().encode(data).length > 1_500_000)
    throw new CatalogError('This draft is too large to save.', 413)
  const token = crypto.randomUUID()
  // Compare the reviewed sources inside the same statement as the revision
  // check. A newly linked source is deliberately excluded from the decision.
  const reviewed = JSON.stringify(decision?.selections.map(({ ids, ...source }) => source) ?? [])
  const writes = [
    env.DB.prepare(
      `INSERT INTO editions (rev,change_id,published,data,created)
    SELECT ?,?,?,?,? WHERE (SELECT max(rev) FROM editions)=?
    AND NOT EXISTS (
      SELECT 1 FROM json_each(?) r LEFT JOIN playlist_sources s ON s.id=json_extract(r.value,'$.source')
      WHERE s.id IS NULL OR s.list_id<>json_extract(r.value,'$.list')
        OR s.last_ms IS NOT json_extract(r.value,'$.last')
        OR s.snapshot<>json_extract(r.value,'$.snapshot')
    )`,
    ).bind(book.rev + 1, token, Number(publish), data, Date.now(), book.rev, reviewed),
  ]
  if (decision) {
    writes.push(
      env.DB.prepare(
        `INSERT INTO playlist_decisions(source,video,choice)
      SELECT r.key, v.value, ? FROM json_each(?) r, json_each(r.value) v
      WHERE EXISTS (SELECT 1 FROM editions WHERE change_id=?)`,
      ).bind(
        decision.choice,
        JSON.stringify(Object.fromEntries(decision.selections.map(({ source, ids }) => [source, ids]))),
        token,
      ),
    )
  }
  const [saved] = await env.DB.batch(writes)
  if (!saved.meta.changes) {
    if (decision)
      throw new CatalogError('The draft or playlist changed. Reload the draft and review again.', 409)
    throw conflict()
  }
}

export async function readBook(env: Env, target: 'draft' | 'live' | number) {
  const book = await edition(env, target)
  const metadata = await stored(
    env,
    book.videos.map((v) => v.id),
  )
  book.videos = book.videos.map((v) => hydrate(v, metadata.get(v.id), target !== 'draft'))
  if (target === 'live') {
    book.videos = book.videos.filter((v) => v.available)
    const ids = new Set(book.videos.map((v) => v.id))
    book.lists = book.lists
      .map((list) => ({ ...list, ids: list.ids.filter((id) => ids.has(id)) }))
      .filter((list) => list.ids.length)
  }
  return book
}

export async function labelVersions(env: Env, videos: Video[]) {
  const live = await edition(env, 'live')
  const byId = new Map(live.videos.map((v) => [v.id, v]))
  return videos.map((v) => {
    const match = byId.get(v.id)
    return { ...v, songId: match?.songId, published: !!(match && v.available) }
  })
}

// Resolve at request time. The client never supplies the catalog membership,
// displayed version, or song identity used for moderation and reporting.
export async function lookup(env: Env, id: string): Promise<Video | null> {
  if (!validId(id)) return null
  const [video] = await check(env, [id])
  if (video.available === false) return null
  const live = await edition(env, 'live')
  const match = live.videos.find((v) => v.id === id)
  return match && video.available ? hydrate(match, video, true) : { ...video, published: false }
}
