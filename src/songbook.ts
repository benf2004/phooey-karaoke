import type { Video } from '../shared/types'
import type { Book, Collection } from '../shared/catalog'

export const sections = { party: 'Party picks', genres: 'Genres', decades: 'Decades' } as const
export const categories = Object.keys(sections) as Collection['section'][]

export function parseVideoLink(term: string) {
  try {
    const url = new URL(term.includes('://') ? term : 'https://' + term)
    const host = url.hostname.replace(/^(www|m|music)\./, '')
    if (!['https:', 'http:'].includes(url.protocol)) return
    const [, route, video] = url.pathname.split('/')
    const id =
      host === 'youtu.be'
        ? route
        : ['youtube.com', 'youtube-nocookie.com'].includes(host)
          ? route === 'watch'
            ? url.searchParams.get('v')
            : ['embed', 'shorts', 'live'].includes(route)
              ? video
              : null
          : null
    return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : undefined
  } catch {
    return
  }
}

export function duration(seconds?: number) {
  if (!seconds || seconds < 0) return ''
  const minutes = Math.floor(seconds / 60)
  const sec = String(Math.floor(seconds % 60)).padStart(2, '0')
  return minutes < 60
    ? minutes + ':' + sec
    : Math.floor(minutes / 60) + ':' + String(minutes % 60).padStart(2, '0') + ':' + sec
}

function normalize(term: string) {
  return term
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

// A good suggestion can still be ambiguous. Only suppress live search if the
// entire query names one playable song and all requested details are known.
export function matchSongs(videos: Video[], term: string) {
  const normalized = normalize(term)
  const q = normalized.replaceAll(' ', '')
  const exact = new Set<string>()
  const words = normalized.split(' ')
  const hits: { video: Video; rank: number }[] = []
  if (q)
    for (const video of videos) {
      if (video.available === false) continue
      const titles = [video.title, ...(video.aliases || [])].map(normalize)
      const artist = normalize(video.artist || '')
      const tags = (video.tags || []).map(normalize)
      const fields = [...titles, artist, ...tags]
      const compact = fields.map((text) => text.replaceAll(' ', ''))
      const full = titles.some((title) =>
        [title, title + artist, artist + title].some((pair) => {
          const key = pair.replaceAll(' ', '')
          return key === q || tags.some((tag) => key + tag.replaceAll(' ', '') === q)
        }),
      )
      if (full) exact.add(video.songId || video.id)
      const prefix = compact.some((field) => field.startsWith(q))
      if (
        full ||
        prefix ||
        compact.some((f) => f.includes(q)) ||
        words.every((w) => fields.some((f) => f.includes(w)))
      ) {
        hits.push({ video, rank: full ? 0 : prefix ? 1 : 2 })
      }
    }
  return { clear: exact.size === 1, videos: hits.sort((a, b) => a.rank - b.rank).map((hit) => hit.video) }
}

export function populatedLists(book: Book) {
  const map = new Map(
    book.videos.filter((video) => video.available !== false).map((video) => [video.id, video]),
  )
  return book.lists
    .map((list) => ({ ...list, videos: list.ids.flatMap((id) => map.get(id) || []) }))
    .filter((list) => list.videos.length)
    .sort((a, b) => Number(!!b.featured) - Number(!!a.featured))
}

export function moveBy<T>(items: T[], from: number, offset: number) {
  const to = from + offset
  if (from < 0 || from >= items.length || to < 0 || to >= items.length) return items
  const next = items.slice()
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}
