import { useEffect, useMemo, useState } from 'react'
import { Check, Heart, ListPlus, Play, Trash2 } from 'lucide-react'
import type { Room, Video } from '../shared/types'
import type { Book, SearchResult } from '../shared/catalog'
import { api } from './api'
import { Browser, SongSearch, VideoRow } from './SongPicker'
import { matchSongs } from './songbook'

interface Props {
  room: Room
  tab: 'songs' | 'favorites'
  onRequest: (video: Video, play?: boolean) => Promise<void>
  onQueue: () => void
  suggestedQuery?: string
}

const favoriteKey = 'phooey:karaoke:favorites'
const empty: Book = { videos: [], lists: [], rev: 0 }

function readFavorites(): string[] {
  try {
    const data = JSON.parse(localStorage.getItem(favoriteKey) || '[]')
    return Array.isArray(data)
      ? data.filter((ref) => typeof ref === 'string' && /^[a-f0-9]{32}$/.test(ref))
      : []
  } catch {
    return []
  }
}

function useFavorites() {
  const [refs, setRefs] = useState(readFavorites)
  const [notice, setNotice] = useState('')
  useEffect(() => {
    function update(event: StorageEvent) {
      if (!event.key || event.key === favoriteKey) {
        setRefs(readFavorites())
        setNotice('')
      }
    }
    window.addEventListener('storage', update)
    return () => window.removeEventListener('storage', update)
  }, [])
  function toggle(ref?: string) {
    try {
      const current = readFavorites()
      const removing = ref && current.includes(ref)
      const updated = !ref ? [] : removing ? current.filter((r) => r !== ref) : [ref, ...current]
      if (updated.length) localStorage.setItem(favoriteKey, JSON.stringify(updated))
      else localStorage.removeItem(favoriteKey)
      setRefs(updated)
      setNotice(!ref ? 'Favorites cleared.' : removing ? 'Removed from Favorites.' : 'Saved in this browser.')
    } catch {
      setNotice('Couldn’t update Favorites. Allow this browser to store site data and try again.')
    }
  }
  return { refs, notice, toggle }
}

function FavoriteList({
  room,
  refs,
  draw,
  clear,
}: {
  room: string
  refs: string[]
  draw: (video: Video) => React.ReactNode
  clear: () => void
}) {
  const [items, setItems] = useState<Video[]>([])
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let stale = false
    const fresh = new Map<string, Video>()
    async function load() {
      setError('')
      for (let offset = 0; offset < refs.length; offset += 50) {
        const { videos } = await api<SearchResult>('videos?room=' + encodeURIComponent(room), {
          refs: refs.slice(offset, offset + 50),
        })
        if (stale) return
        for (const video of videos) if (video.ref) fresh.set(video.ref, video)
      }
      if (!stale)
        setItems(
          refs.map(
            (ref) => fresh.get(ref) || { ref, id: '', title: 'Unavailable favorite', available: false },
          ),
        )
    }
    load().catch((err) => {
      if (!stale) setError(err.message)
    })
    return () => {
      stale = true
    }
  }, [refs, retry, room])
  return (
    <>
      <div className="sb-line">
        <h2>Favorites</h2>
        {!!refs.length && (
          <button className="sb-text sb-delete" type="button" onClick={clear}>
            <Trash2 size={17} /> Clear all
          </button>
        )}
      </div>
      <p className="muted">Saved in this browser. Clearing site data removes your favorites.</p>
      {!refs.length ? (
        <div className="sb-empty">
          <Heart size={30} />
          <p>Tap the heart beside a version to find it here at your next party.</p>
        </div>
      ) : error ? (
        <p role="alert">
          {error}{' '}
          <button type="button" className="sb-text" onClick={() => setRetry((r) => r + 1)}>
            Try again
          </button>
        </p>
      ) : !items.length ? (
        <p role="status">Checking favorites…</p>
      ) : (
        <div className="sb-results">
          {items
            .filter((item) => item.ref && refs.includes(item.ref))
            .map((item) => (
              <div key={item.ref}>{draw(item)}</div>
            ))}
        </div>
      )}
    </>
  )
}

export function Songs({ room, tab, onRequest, onQueue, suggestedQuery }: Props) {
  const [book, setBook] = useState<Book>()
  const [retry, setRetry] = useState(0)
  const [error, setError] = useState('')
  const [sending, setSending] = useState('')
  const [feedback, setFeedback] = useState('')
  const { refs, notice, toggle } = useFavorites()
  function favorite(ref?: string) {
    setFeedback('')
    toggle(ref)
  }
  const catalog = useMemo(
    () => new Map(book?.videos.filter((v) => v.available !== false).map((v) => [v.id, v])),
    [book],
  )
  const waiting = [...room.queue, ...room.pending]
  const replacing = room.phase === 'failed' && (room.host || room.current?.singer === room.me.id)
  const only = !room.host && room.settings.mode === 'book'
  const blocked = room.host
    ? ''
    : room.me.restricted
      ? 'The host has paused your requests.'
      : room.settings.locked
        ? 'The host has locked requests. You can still browse and save favorites.'
        : !replacing &&
            room.settings.cap > 0 &&
            waiting.filter((entry) => entry.singer === room.me.id).length >= room.settings.cap
          ? 'You’ve reached the request limit. Check your queue to make room.'
          : ''
  useEffect(() => {
    let stale = false
    setError('')
    api<Book>('catalog?room=' + encodeURIComponent(room.code))
      .then((data) => {
        if (!stale) setBook(data)
      })
      .catch((err) => {
        if (!stale) setError(err.message)
      })
    return () => {
      stale = true
    }
  }, [room.code, tab, retry])
  async function send(video: Video, play = false) {
    if (sending) return
    setSending(video.id)
    setFeedback('')
    try {
      await onRequest(video, play)
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Couldn’t send that request. Please try again.')
    } finally {
      setSending('')
    }
  }
  function draw(video: Video, alternate = false): React.ReactNode {
    const reference = video.ref
    const saved = !!reference && refs.includes(reference)
    const allowed = catalog.has(video.id) || video.published === true
    const denied = only && !allowed
    const queued = room.queue.some((entry) => entry.video.id === video.id)
    const pending = room.pending.some((entry) => entry.video.id === video.id)
    const current = room.current?.video.id === video.id
    const review =
      !room.host && (room.settings.mode === 'approve' || (room.settings.mode === 'review' && !allowed))
    const play = room.solo && !room.current && !room.queue.length
    const alternative =
      denied &&
      !alternate &&
      book &&
      (book.videos.find((v) => v.available !== false && video.songId && v.songId === video.songId) ||
        matchSongs(book.videos, video.title.replace(/\b(karaoke|instrumental|version|lyrics)\b/gi, ''))
          .videos[0])
    return (
      <>
        <VideoRow video={video} preview={!((room.display || room.solo) && room.current)}>
          {(queued || pending || current) && (
            <button type="button" className="sb-text" onClick={onQueue}>
              <Check size={16} />
              {current ? 'Current song' : pending ? 'Awaiting review' : 'In queue'}
            </button>
          )}
          {reference && (
            <button
              type="button"
              className="icon-btn sb-like"
              aria-label={(saved ? 'Remove from' : 'Save to') + ' favorites — ' + video.title}
              aria-pressed={saved}
              onClick={() => favorite(reference)}
            >
              <Heart size={21} fill={saved ? 'currentColor' : 'none'} />
            </button>
          )}
          {play && !denied && video.available !== false && (
            <button
              type="button"
              className="btn primary"
              onClick={() => send(video, true)}
              disabled={!!sending || !!blocked}
            >
              <Play size={17} /> Play
            </button>
          )}
          {video.available !== false &&
            (denied ? (
              <small>
                {book
                  ? 'Outside the songbook'
                  : error
                    ? 'Reload the songbook to request'
                    : 'Checking songbook…'}
              </small>
            ) : (
              <button
                type="button"
                className={play ? 'btn' : 'btn primary'}
                disabled={!!sending || !!blocked}
                onClick={() => send(video)}
              >
                <ListPlus size={18} />
                {sending === video.id
                  ? 'Sending…'
                  : replacing
                    ? 'Replace song'
                    : review
                      ? 'Request'
                      : 'Add to queue'}
              </button>
            ))}
        </VideoRow>
        {alternative && (
          <details>
            <summary>Try a songbook version</summary>
            {draw(alternative, true)}
          </details>
        )}
      </>
    )
  }
  return (
    <section className="songbook" aria-label={tab === 'favorites' ? 'Favorite versions' : 'Find songs'}>
      {blocked && (
        <div className="sb-notice">
          {blocked}{' '}
          <button className="sb-text" onClick={onQueue}>
            View queue
          </button>
        </div>
      )}
      {only && (
        <p className="sb-notice">
          The host only accepts songbook versions. You can still save others for later.
        </p>
      )}
      {error && (
        <div role="alert" className="sb-notice">
          {error}{' '}
          <button type="button" className="sb-text" onClick={() => setRetry((r) => r + 1)}>
            Reload songbook
          </button>
        </div>
      )}
      <div className="sb-status" role="status">
        {feedback || notice}
      </div>
      {tab === 'favorites' ? (
        <FavoriteList
          refs={refs}
          room={room.code}
          draw={draw}
          clear={() => {
            if (window.confirm('Remove all favorite songs saved in this browser?')) favorite()
          }}
        />
      ) : (
        <>
          <h2 className="sb-title">What’ll you sing?</h2>
          <SongSearch room={room.code} book={book || empty} draw={draw} suggestedQuery={suggestedQuery}>
            {!book && !error ? (
              <p role="status" className="muted">
                Opening the songbook…
              </p>
            ) : (
              <Browser book={book || empty} draw={draw} />
            )}
          </SongSearch>
        </>
      )}
    </section>
  )
}
