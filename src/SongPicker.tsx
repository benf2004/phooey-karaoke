import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronRight, CirclePlay, ExternalLink, Search, X } from 'lucide-react'
import type { Video } from '../shared/types'
import type { Book, Collection, SearchResult } from '../shared/catalog'
import { api } from './api'
import { categories, duration, matchSongs, parseVideoLink, populatedLists, sections } from './songbook'
import { ShelfArt } from './ShelfArt'
import './songbook.css'

type Draw = (video: Video) => ReactNode
const message = (err: unknown) =>
  err instanceof Error ? err.message : 'Check your connection and try again.'

export function VideoRow({
  video,
  children,
  preview = true,
}: {
  video: Video
  children?: ReactNode
  preview?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [show, setShow] = useState(false)
  const details = [video.artist, video.channel, duration(video.duration)].filter(Boolean)
  useEffect(() => {
    if (!preview && dialog.current?.open) dialog.current.close()
  }, [preview])
  const youtube = 'https://www.youtube.com/watch?v=' + encodeURIComponent(video.id)
  return (
    <article className="sb-result">
      <div className="sb-media">
        {video.thumbnail && (
          <a href={youtube} target="_blank" rel="noreferrer" tabIndex={-1} aria-hidden="true">
            <img loading="lazy" src={video.thumbnail} alt="" />
          </a>
        )}
        <div>
          <strong>{video.title || 'Unavailable video'}</strong>
          {video.youtubeTitle && video.youtubeTitle !== video.title && <small>{video.youtubeTitle}</small>}
          {video.available === undefined && <small>Details unavailable · {video.id}</small>}
          {!!details.length && <small>{details.join(' · ')}</small>}
          {!!video.id && (
            <a className="sb-attribution" href={youtube} target="_blank" rel="noreferrer">
              YouTube <ExternalLink size={12} />
            </a>
          )}
        </div>
      </div>
      <div className="sb-actions">
        {video.available === false ? (
          <span className="error">Unavailable</span>
        ) : (
          preview && (
            <button
              type="button"
              className="sb-text"
              onClick={() => {
                setShow(true)
                dialog.current?.showModal()
              }}
            >
              <CirclePlay size={19} /> Preview
            </button>
          )
        )}
        {children}
      </div>
      <dialog className="sb-preview" ref={dialog} aria-label="Video preview" onClose={() => setShow(false)}>
        <div className="sb-line">
          <strong>{video.title}</strong>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close preview"
            onClick={() => dialog.current?.close()}
          >
            <X />
          </button>
        </div>
        {show && preview && (
          <iframe
            title={'Preview ' + video.title}
            allow="encrypted-media; picture-in-picture; fullscreen"
            referrerPolicy="strict-origin-when-cross-origin"
            src={'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(video.id) + '?playsinline=1'}
          />
        )}
        <small>
          Preview on this device ·{' '}
          <a href={youtube} target="_blank" rel="noreferrer">
            Watch on YouTube
          </a>
        </small>
      </dialog>
    </article>
  )
}

export function Browser({ book, draw }: { book: Book; draw: Draw }) {
  const lists = useMemo(() => populatedLists(book), [book])
  const [section, setSection] = useState<Collection['section']>('party')
  const [open, setOpen] = useState('')
  const active = lists.some((l) => l.section === section)
    ? section
    : categories.find((s) => lists.some((l) => l.section === s))
  if (!active)
    return (
      <div className="sb-empty">
        <ShelfArt index={1} />
        <div>
          <b>Pick the first song</b>
          <p>Search YouTube or paste a video link. Featured playlists will appear here.</p>
        </div>
      </div>
    )
  return (
    <>
      <div className="sb-tabs" role="group" aria-label="Browse songs by">
        {categories.map(
          (s) =>
            lists.some((l) => l.section === s) && (
              <button
                type="button"
                key={s}
                aria-pressed={active === s}
                onClick={() => {
                  setSection(s)
                  setOpen('')
                }}
              >
                {sections[s]}
              </button>
            ),
        )}
      </div>
      <div className="sb-shelf">
        {lists
          .filter((l) => l.section === active)
          .map((list, index) => (
            <div key={list.id}>
              <button
                type="button"
                className="sb-list"
                aria-expanded={open === list.id}
                onClick={() => setOpen(open === list.id ? '' : list.id)}
              >
                <ShelfArt index={index + categories.indexOf(active)} />
                <span>
                  <b>{list.name}</b>
                  <small>
                    {list.description ||
                      (list.videos.length === 1 ? '1 song' : list.videos.length + ' songs')}
                  </small>
                </span>
                <ChevronRight size={19} />
              </button>
              {open === list.id && <Rows videos={list.videos} draw={draw} />}
            </div>
          ))}
      </div>
    </>
  )
}

function Rows({ videos, draw }: { videos: Video[]; draw: Draw }) {
  return (
    <div className="sb-results">
      {videos.map((video) => (
        <div key={video.id}>{draw(video)}</div>
      ))}
    </div>
  )
}

type SearchProps = {
  book?: Book
  room?: string
  draw: Draw
  children?: ReactNode
  suggestedQuery?: string
}

export function SongSearch({ book, room, draw, children, suggestedQuery = '' }: SearchProps) {
  const [input, setInput] = useState(suggestedQuery)
  const [karaoke, setKaraoke] = useState(true)
  const [result, setResult] = useState<SearchResult>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [exact, setExact] = useState(false)
  const [visible, setVisible] = useState(10)
  const seq = useRef(0)
  const field = useRef<HTMLInputElement>(null)
  const query = input.trim()
  const id = parseVideoLink(query)
  const matches = useMemo(() => matchSongs(book?.videos || [], query), [book, query])
  function reset() {
    seq.current++
    setBusy(false)
    setError('')
    setResult(undefined)
    setExact(false)
    setVisible(10)
  }
  useEffect(() => {
    reset()
    setInput(suggestedQuery)
  }, [suggestedQuery])
  async function submit(force = false, page?: string) {
    if (busy) return
    if (!query) {
      field.current?.focus()
      return
    }
    if (!id && !force && matches.clear) {
      reset()
      setExact(true)
      return
    }
    if (!id && /^(https?:\/\/|(?:www\.)?(?:youtube\.com|youtu\.be)\/)/i.test(query)) {
      setError('Paste a YouTube video link, or search by song or artist.')
      return
    }
    const current = ++seq.current
    setBusy(true)
    setError('')
    setExact(false)
    if (!page) setResult(undefined)
    try {
      const path = id ? 'videos' : 'search'
      const response = await api<SearchResult>(
        room ? path + '?room=' + encodeURIComponent(room) : 'admin/' + path,
        id ? { ids: [id] } : { q: query, karaoke, page },
      )
      if (current !== seq.current) return
      const previous = page ? result?.videos || [] : []
      const videos = [...previous, ...response.videos.filter((v) => !previous.some((p) => p.id === v.id))]
      setResult({ ...response, videos })
    } catch (err) {
      if (current === seq.current) setError(message(err))
    } finally {
      if (current === seq.current) setBusy(false)
    }
  }
  return (
    <>
      <form
        role="search"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <div className="sb-query">
          <input
            ref={field}
            type="search"
            aria-label="Song, artist or YouTube link"
            placeholder="Song, artist or YouTube link"
            autoComplete="off"
            maxLength={400}
            value={input}
            onChange={(event) => {
              reset()
              setInput(event.target.value)
            }}
          />
          {!!input && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setInput('')
                reset()
                field.current?.focus()
              }}
            >
              <X size={18} />
            </button>
          )}
          <button type="submit" aria-label={id ? 'Check video' : 'Search'} disabled={busy}>
            <Search size={21} />
          </button>
        </div>
        {query && (
          <div className="sb-line sb-options">
            {!id && (
              <label>
                <input
                  type="checkbox"
                  checked={karaoke}
                  onChange={(event) => {
                    setKaraoke(event.target.checked)
                    reset()
                  }}
                />{' '}
                Karaoke
              </label>
            )}
            <button type="button" className="sb-text" disabled={busy} onClick={() => submit(true)}>
              {id ? 'Check YouTube link' : 'Search YouTube'} <ChevronRight size={16} />
            </button>
          </div>
        )}
      </form>
      <div role="status" className="sb-status">
        {busy ? 'Checking YouTube…' : error || (exact ? 'Found in the songbook.' : '')}
      </div>
      {error && !id && query && !/^https?:/i.test(query) && (
        <p className="muted">
          <a
            className="sb-text"
            target="_blank"
            rel="noreferrer"
            href={
              'https://www.youtube.com/results?search_query=' +
              encodeURIComponent(query + (karaoke && !/\bkaraoke\b/i.test(query) ? ' karaoke' : ''))
            }
          >
            Search on YouTube <ExternalLink size={16} />
          </a>{' '}
          and paste the video link here.
        </p>
      )}
      {!query ? (
        children
      ) : (
        <>
          {!id && !!matches.videos.length && (
            <>
              <h3 className="sb-heading">Songbook</h3>
              <Rows videos={matches.videos.slice(0, visible)} draw={draw} />
              {matches.videos.length > visible && (
                <button className="sb-text" onClick={() => setVisible(visible + 10)}>
                  More songbook matches
                </button>
              )}
            </>
          )}
          {result && (
            <>
              <h3 className="sb-heading">YouTube</h3>
              {result.videos.length ? (
                <Rows videos={result.videos} draw={draw} />
              ) : (
                <p role="status">
                  {id
                    ? 'That video is unavailable. Try another link.'
                    : 'No YouTube matches. Try a different spelling or turn off Karaoke.'}
                </p>
              )}
              {result.next && (
                <button
                  type="button"
                  className="sb-text"
                  disabled={busy}
                  onClick={() => submit(true, result.next)}
                >
                  More from YouTube
                </button>
              )}
            </>
          )}
          {!id && !result && !busy && !error && !matches.videos.length && book && (
            <p className="muted">No songbook matches yet. Press Search to check YouTube.</p>
          )}
        </>
      )}
    </>
  )
}
