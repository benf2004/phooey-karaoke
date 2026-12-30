import { useMemo, useState } from 'react'
import { ArrowLeft, ExternalLink, ListPlus, Pause, Play, RefreshCw, Unlink } from 'lucide-react'
import type { AdminBook } from '../shared/catalog'
import { VideoRow } from './SongPicker'
import { sections } from './songbook'

export type Send = (
  endpoint: 'sources' | 'review' | 'catalog',
  body: unknown,
  status: string,
) => Promise<boolean>
type Props = { data: AdminBook; listId: string; send: Send; back: () => void; dirty: boolean }

function time(value: number | null) {
  return value
    ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : 'Never'
}

export function LibraryImports({ data, listId, send, back, dirty }: Props) {
  const { book, sources, review } = data
  const [target, setTarget] = useState(listId || book.lists[0]?.id || '')
  const [url, setUrl] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const [show, setShow] = useState(20)
  const labels = useMemo(() => new Map(book.lists.map((l) => [l.id, l.name])), [book.lists])
  const destination = useMemo(
    () => new Map(sources.map((s) => [s.id, labels.get(s.listId)])),
    [sources, labels],
  )
  const available = review.filter((item) => item.video.available)
  const selected = review.filter((item) => picked.includes(item.video.id))
  const invalid = selected.some((item) => !item.video.available)
  async function link() {
    if (
      await send(
        'sources',
        { action: 'add', url: url.trim(), listId: target },
        'Source linked. Check its status and review the songs below.',
      )
    )
      setUrl('')
  }
  async function reviewAction(action: 'accept' | 'dismiss') {
    if (action === 'dismiss' && !confirm('Dismiss these versions from future checks of these sources?'))
      return
    if (
      await send(
        'review',
        { ids: selected.map((item) => item.video.id), action, rev: book.rev },
        action === 'dismiss'
          ? 'Selection dismissed.'
          : 'Selection added to the draft. Check titles and tags in Songs before publishing.',
      )
    )
      setPicked([])
  }
  return (
    <>
      <button className="sb-text" type="button" onClick={back}>
        <ArrowLeft size={17} /> All playlists
      </button>
      <h3>Import from YouTube</h3>
      {dirty && <p className="sb-notice">Save the draft to continue with imports.</p>}
      {!book.lists.length && <p className="sb-notice">Create and save the destination playlist first.</p>}
      <fieldset disabled={dirty} className="lib-plain">
        {!!book.lists.length && (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void link()
            }}
          >
            <div className="lib-grid">
              <label className="lib-field">
                Public playlist link
                <input
                  className="field"
                  type="url"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  required
                  placeholder="https://www.youtube.com/playlist…"
                />
              </label>
              <label className="lib-field">
                Add reviewed songs to
                <select className="field" value={target} onChange={(e) => setTarget(e.target.value)} required>
                  {book.lists.map((list) => (
                    <option key={list.id} value={list.id}>
                      {list.name} · {sections[list.section]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="lib-tools">
              <button className="btn primary" type="submit">
                <ListPlus size={18} /> Link and check
              </button>
              <small className="muted">New songs wait for review. Publishing is a separate step.</small>
            </div>
          </form>
        )}
        {!!sources.length && <h3>Linked playlists</h3>}
        {sources.map((source) => (
          <section className="lib-source" key={source.id}>
            <strong>{labels.get(source.listId) || 'Missing destination'}</strong>
            <a
              className="sb-text"
              href={'https://www.youtube.com/playlist?list=' + encodeURIComponent(source.id)}
              target="_blank"
              rel="noreferrer"
            >
              YouTube · {source.id} <ExternalLink size={15} />
            </a>
            <p>
              {source.total} videos · {source.duplicates} duplicates · {source.removed} removed from YouTube
              playlist
            </p>
            <p className="muted">
              Last success {time(source.last)} ·{' '}
              {source.paused ? 'Paused' : 'Next check ' + time(source.next)}
            </p>
            {source.error && (
              <p role="alert" className="error">
                {source.error}
              </p>
            )}
            <div className="lib-tools">
              <button
                type="button"
                className="sb-text"
                disabled={source.running}
                onClick={() => send('sources', { action: 'check', id: source.id }, 'Source status updated.')}
              >
                <RefreshCw size={16} />
                {source.running ? 'Checking…' : 'Check now'}
              </button>
              <button
                type="button"
                className="sb-text"
                onClick={() =>
                  send(
                    'sources',
                    { action: source.paused ? 'resume' : 'pause', id: source.id },
                    source.paused ? 'Scheduled checks resumed.' : 'Scheduled checks paused.',
                  )
                }
              >
                {source.paused ? <Play size={16} /> : <Pause size={16} />}
                {source.paused ? 'Resume' : 'Pause'}
              </button>
              <button
                type="button"
                className="sb-text sb-delete"
                onClick={() => {
                  if (
                    confirm(
                      'Unlink this source? Songs already in the draft and published playlists will stay.',
                    )
                  )
                    void send('sources', { action: 'unlink', id: source.id }, 'Source unlinked.')
                }}
              >
                <Unlink size={16} /> Unlink
              </button>
            </div>
          </section>
        ))}
        <h3>Review imports</h3>
        {!review.length ? (
          <p className="muted">No new versions to review.</p>
        ) : (
          <>
            <p>
              {review.filter((item) => !item.known).length} new · {review.filter((item) => item.known).length}{' '}
              already in draft · {review.length - available.length} unavailable
            </p>
            <div className="lib-tools">
              <button
                type="button"
                className="sb-text"
                onClick={() => setPicked(picked.length ? [] : available.map((item) => item.video.id))}
              >
                {picked.length ? 'Clear selection' : 'Select all available'}
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={!selected.length || invalid}
                onClick={() => reviewAction('accept')}
              >
                Add {selected.length || ''} to draft
              </button>
              <button
                type="button"
                className="btn"
                disabled={!selected.length}
                onClick={() => reviewAction('dismiss')}
              >
                Dismiss
              </button>
            </div>
            {invalid && <p className="muted">Unavailable versions can only be dismissed.</p>}
            <div className="sb-results">
              {review.slice(0, show).map((item) => (
                <div key={item.video.id}>
                  <VideoRow video={item.video}>
                    <label className="lib-check">
                      <input
                        type="checkbox"
                        aria-label={'Select ' + item.video.title}
                        checked={picked.includes(item.video.id)}
                        onChange={(e) =>
                          setPicked(
                            e.target.checked
                              ? [...picked, item.video.id]
                              : picked.filter((id) => id !== item.video.id),
                          )
                        }
                      />
                      {item.known ? 'Link existing entry' : 'Select'} ·{' '}
                      {item.sources.map((id) => destination.get(id) || id).join(', ')}
                    </label>
                  </VideoRow>
                </div>
              ))}
            </div>
            {review.length > show && (
              <button className="sb-text" type="button" onClick={() => setShow(show + 20)}>
                Show more imports
              </button>
            )}
          </>
        )}
      </fieldset>
    </>
  )
}
