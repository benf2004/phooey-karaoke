import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Check, ChevronRight, ListPlus, Plus, RefreshCw, Trash2 } from 'lucide-react'
import type { Book, Collection, SearchResult } from '../shared/catalog'
import type { Video } from '../shared/types'
import { api } from './api'
import { SongSearch, VideoRow } from './SongPicker'
import { duration, sections } from './songbook'

type Edit = { book: Book; change: (book: Book) => void }
type Props = Edit & { focusVideoId?: string }
const song = (v: Video) => v.songId || v.id

function titleFor(video: Video, fresh: Video) {
  const placeholder =
    !video.available && ['Unavailable video', 'Unverified YouTube video'].includes(video.title)
  return placeholder || !video.title.trim() ? fresh.title : video.title
}

function Labels({
  label,
  values,
  update,
}: {
  label: string
  values?: string[]
  update: (values: string[]) => void
}) {
  // Preserve the user's spacing and trailing comma only for their current edit.
  // A reload supplies a different array, even when the saved revision is unchanged.
  const [edit, setEdit] = useState<{ text: string; values: string[] }>()
  return (
    <label className="lib-field">
      {label}
      <input
        className="field"
        value={edit && edit.values === values ? edit.text : (values || []).join(', ')}
        placeholder="Separate with commas"
        onChange={(event) => {
          const text = event.target.value
          const parsed = text
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
          setEdit({ text, values: parsed })
          update(parsed)
        }}
      />
    </label>
  )
}

function VideoEditor({
  video,
  book,
  change,
  back,
  replace,
}: Edit & { video: Video; back: () => void; replace: () => void }) {
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')
  // A video check may outlive the editor or the snapshot that started it.
  const activeBook = useRef<Book | null>(null)
  useLayoutEffect(() => {
    activeBook.current = book
    return () => {
      activeBook.current = null
    }
  }, [book])
  const others = book.videos.filter((v) => v.id !== video.id)
  const first = new Map<string, Video>()
  for (const item of book.videos) if (!first.has(song(item))) first.set(song(item), item)
  const linked = others.some((v) => song(v) === song(video))
  const preferred = first.get(song(video))?.id === video.id
  function patch(next: Partial<Video>) {
    change({ ...book, videos: book.videos.map((v) => (v.id === video.id ? { ...v, ...next } : v)) })
  }
  function toggleList(id: string) {
    change({
      ...book,
      lists: book.lists.map((list) =>
        list.id === id
          ? {
              ...list,
              ids: list.ids.includes(video.id)
                ? list.ids.filter((item) => item !== video.id)
                : [...list.ids, video.id],
            }
          : list,
      ),
    })
  }
  function recommend() {
    const list: Collection = {
      id: 'staff-picks',
      name: 'Recommended',
      section: 'party',
      featured: true,
      ids: [video.id],
    }
    change({ ...book, lists: [list, ...book.lists] })
  }
  function remove() {
    if (
      !confirm(
        'Remove this version from the draft and all its playlists? Existing requests and favorites will stay as they are.',
      )
    )
      return
    change({
      ...book,
      videos: others,
      lists: book.lists.map((list) => ({ ...list, ids: list.ids.filter((id) => id !== video.id) })),
    })
    back()
  }
  async function check() {
    setChecking(true)
    setError('')
    try {
      const { videos } = await api<SearchResult>('admin/videos', { ids: [video.id] })
      if (activeBook.current !== book) return
      const [fresh] = videos
      if (!fresh?.available)
        setError(
          fresh?.available === false
            ? 'This video is unavailable. Choose a replacement.'
            : 'Connect YouTube to verify this video before publishing.',
        )
      patch({
        ...(fresh?.available && { title: titleFor(video, fresh) }),
        available: fresh?.available,
        channel: fresh?.channel,
        duration: fresh?.duration,
        thumbnail: fresh?.thumbnail,
      })
    } catch (err) {
      if (activeBook.current === book) setError((err as Error).message)
    } finally {
      setChecking(false)
    }
  }
  return (
    <fieldset className="lib-plain" disabled={checking}>
      <button type="button" className="sb-text" onClick={back}>
        <ArrowLeft size={17} /> All songs
      </button>
      <VideoRow video={video}>
        <button type="button" className="sb-text" onClick={check}>
          <RefreshCw size={16} />
          {checking ? 'Checking…' : 'Check video'}
        </button>
        <button type="button" className="sb-text" onClick={replace}>
          Replace video
        </button>
      </VideoRow>
      {!video.available && <p className="error">Verify or replace this version before publishing.</p>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="lib-grid">
        <label className="lib-field">
          Song title
          <input
            className="field"
            maxLength={300}
            required
            value={video.title}
            onChange={(e) => patch({ title: e.target.value })}
          />
        </label>
        <label className="lib-field">
          Artist
          <input
            className="field"
            maxLength={160}
            value={video.artist || ''}
            onChange={(e) => patch({ artist: e.target.value })}
          />
        </label>
        <Labels label="Alternate titles" values={video.aliases} update={(aliases) => patch({ aliases })} />
        <Labels label="Tags" values={video.tags} update={(tags) => patch({ tags })} />
      </div>
      <h3>Versions</h3>
      <label className="lib-field">
        Song this version belongs to
        <select
          className="field"
          value={song(video)}
          onChange={(e) => patch({ songId: e.target.value || crypto.randomUUID() })}
        >
          {linked && <option value="">Separate song</option>}
          {[...first].map(([id, v]) => (
            <option key={id} value={id}>
              {v.title}
              {v.artist ? ' · ' + v.artist : ''}
            </option>
          ))}
        </select>
      </label>
      {linked &&
        (preferred ? (
          <p className="muted">This version appears first in songbook searches.</p>
        ) : (
          <button
            type="button"
            className="sb-text"
            onClick={() => change({ ...book, videos: [video, ...others] })}
          >
            Make preferred version
          </button>
        ))}
      <h3>Playlists and categories</h3>
      <div className="lib-options">
        {book.lists.map((list) => (
          <label key={list.id} className="lib-check">
            <input
              type="checkbox"
              checked={list.ids.includes(video.id)}
              onChange={() => toggleList(list.id)}
            />
            {list.name} · {sections[list.section]}
          </label>
        ))}
      </div>
      {!book.lists.some((l) => l.id === 'staff-picks') && (
        <button type="button" className="sb-text" onClick={recommend}>
          <ListPlus size={17} /> Feature in Party picks
        </button>
      )}
      <div className="lib-footer">
        <button type="button" className="sb-text sb-delete" onClick={remove}>
          <Trash2 size={16} /> Remove version
        </button>
        <button className="btn" type="button" onClick={back}>
          <Check size={17} /> Done
        </button>
      </div>
    </fieldset>
  )
}

export function LibrarySongs({ book, change, focusVideoId }: Props) {
  const [selected, setSelected] = useState(focusVideoId)
  const [adding, setAdding] = useState(false)
  const [filter, setFilter] = useState('')
  const [issues, setIssues] = useState(false)
  const [limit, setLimit] = useState(40)
  const selectedVideo = book.videos.find((v) => v.id === selected)
  const index = useMemo(() => new Map(book.videos.map((v) => [v.id, v])), [book.videos])
  const missing = book.videos.filter((v) => !v.available).length
  const filtered = book.videos.filter(
    (v) =>
      (!issues || !v.available) &&
      [v.title, v.artist, v.channel, v.id, ...(v.tags || [])]
        .join(' ')
        .toLowerCase()
        .includes(filter.trim().toLowerCase()),
  )
  useEffect(() => {
    setSelected(focusVideoId)
    setAdding(false)
  }, [focusVideoId])
  function open(id?: string) {
    setSelected(id)
    setAdding(false)
  }
  function add(video: Video) {
    if (selectedVideo) {
      if (
        !confirm(
          'Replace this recording everywhere in the draft? Current requests and saved favorites will keep their original video.',
        )
      )
        return
      const replacement: Video = {
        ...video,
        songId: song(selectedVideo),
        title: titleFor(selectedVideo, video),
        artist: selectedVideo.artist,
        tags: selectedVideo.tags,
        aliases: selectedVideo.aliases,
      }
      change({
        ...book,
        videos: book.videos.map((v) => (v.id === selectedVideo.id ? replacement : v)),
        lists: book.lists.map((l) => ({
          ...l,
          ids: l.ids.map((id) => (id === selectedVideo.id ? video.id : id)),
        })),
      })
    } else change({ ...book, videos: [...book.videos, { ...video, songId: video.id }] })
    open(video.id)
  }
  if (adding)
    return (
      <>
        <button className="sb-text" type="button" onClick={() => setAdding(false)}>
          <ArrowLeft size={18} /> Back
        </button>
        <h3>{selectedVideo ? 'Replace “' + selectedVideo.title + '”' : 'Add a version'}</h3>
        <SongSearch
          draw={(video) => (
            <VideoRow video={video}>
              {index.has(video.id) ? (
                <>
                  <span className="muted">Already in this draft</span>
                  <button type="button" className="btn" onClick={() => open(video.id)}>
                    Edit playlists
                  </button>
                </>
              ) : (
                video.available !== false && (
                  <button type="button" className="btn primary" onClick={() => add(video)}>
                    {selectedVideo ? 'Use replacement' : 'Add to draft'}
                  </button>
                )
              )}
            </VideoRow>
          )}
        />
      </>
    )
  if (selectedVideo)
    return (
      <VideoEditor
        key={selectedVideo.id}
        video={selectedVideo}
        book={book}
        change={change}
        back={() => open()}
        replace={() => setAdding(true)}
      />
    )
  return (
    <>
      <div className="lib-tools">
        <input
          className="field"
          type="search"
          aria-label="Filter draft songs"
          value={filter}
          placeholder="Filter draft songs"
          onChange={(e) => {
            setFilter(e.target.value)
            setLimit(40)
          }}
        />
        <button type="button" className="btn primary" onClick={() => setAdding(true)}>
          <Plus size={18} /> Add song
        </button>
      </div>
      {(!!missing || issues) && (
        <label className="lib-check">
          <input type="checkbox" checked={issues} onChange={(e) => setIssues(e.target.checked)} /> Needs
          attention ({missing})
        </label>
      )}
      {selected && !selectedVideo && <p role="status">This version is no longer in the draft.</p>}
      {!filtered.length && (
        <p className="muted">
          {book.videos.length
            ? 'No matching versions.'
            : 'Add a song by search or link, or import a public playlist under Playlists.'}
        </p>
      )}
      {filtered.slice(0, limit).map((video) => (
        <button className="lib-row lib-open" type="button" key={video.id} onClick={() => open(video.id)}>
          <span>
            <strong>{video.title}</strong>
            <small>
              {[video.artist, video.channel, duration(video.duration)].filter(Boolean).join(' · ')}
            </small>
          </span>
          {!video.available && <span className="error">Check video</span>}
          <ChevronRight size={18} />
        </button>
      ))}
      {filtered.length > limit && (
        <button className="sb-text" type="button" onClick={() => setLimit(limit + 40)}>
          Show more songs
        </button>
      )}
    </>
  )
}
