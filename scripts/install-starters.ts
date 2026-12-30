import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import type { AdminBook, Book, SearchResult } from '../shared/catalog'

const origin = 'https://karaoke.phooey.foo'

// Compare the editorial order and membership, ignoring volatile provider fields.
function contents(book: Book) {
  return {
    songs: book.videos.map(({ id, title, artist, tags }) => [id, title, artist, tags]),
    playlists: book.lists.map(({ id, name, section, ids }) => [id, name, section, ids]),
  }
}

export async function installStarters(book: Book, key: string, publish = false) {
  let cookie = ''
  async function api<T>(path: string, data?: object): Promise<T> {
    const response = await fetch(origin + '/api/' + path, {
      method: data ? 'POST' : 'GET',
      redirect: 'error',
      headers: { origin, 'Content-Type': 'application/json', ...(cookie && { cookie }) },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(30_000),
    })
    if (response.status === 409) throw new Error('The songbook changed. Check the draft before continuing.')
    if (!response.ok) throw new Error(`${path} returned HTTP ${response.status}.`)
    if (path === 'access/admin') {
      cookie = response.headers.get('set-cookie')?.split(';')[0] || ''
      if (!cookie.startsWith('pk_admin=')) throw new Error('Missing administrator session.')
    }
    return response.json()
  }

  await api('access/admin', { key })
  const { book: current, publishedRev, sources } = await api<AdminBook>('admin/catalog')
  if (current.rev !== 0 || publishedRev !== 0 || current.lists.length || current.videos.length || sources.length)
    return 'Skipped. The production songbook has already been edited.'

  const ids = book.videos.map((video) => video.id)
  if (!ids.length || !book.lists.length) throw new Error('The starter songbook is empty.')
  const missing: string[] = []
  for (let start = 0; start < ids.length; start += 50) {
    const batch = ids.slice(start, start + 50)
    const { videos } = await api<SearchResult>('admin/videos', { ids: batch })
    const available = new Set(videos.filter((video) => video.available === true).map((video) => video.id))
    missing.push(...batch.filter((id) => !available.has(id)))
  }
  if (missing.length) throw new Error('Unavailable or unverified videos: ' + missing.join(', '))

  const summary = `${book.lists.length} playlists and ${ids.length} songs`
  if (!publish) return `Verified ${summary}. Use --publish to install on ${origin}.`

  // Pin the initial revision even if another admin saves during verification.
  const saved = await api<AdminBook>('admin/catalog', {
    action: 'publish',
    book: { ...book, rev: current.rev },
  })
  const live = await api<Book>('catalog')
  if (saved.publishedRev !== 1 || live.rev !== 1 || !isDeepStrictEqual(contents(live), contents(book)))
    throw new Error('Live songbook differs from the starter revision. Inspect publication history.')
  return `Published and verified ${summary} on ${origin}.`
}

async function main() {
  const args = process.argv.slice(2)
  if (args.length && (args.length !== 1 || args[0] !== '--publish'))
    throw new Error('Usage: npm run songbook:install [-- --publish]')
  let key: string
  try {
    key = JSON.parse(readFileSync('.dev.vars.production.json', 'utf8')).ADMIN_KEY.trim()
    if (!key) throw new Error()
  } catch {
    throw new Error('Set ADMIN_KEY in .dev.vars.production.json.')
  }
  const { starterBook } = await import('./starters')
  console.log(await installStarters(starterBook(), key, args[0] === '--publish'))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
