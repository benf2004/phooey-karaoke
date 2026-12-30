import { useEffect, useRef, useState } from 'react'
import { History, RefreshCw, Save, Smartphone, Upload, X } from 'lucide-react'
import { IconButton } from './common'
import type { AdminBook, Book } from '../shared/catalog'
import { api } from './api'
import { Browser, SongSearch, VideoRow } from './SongPicker'
import { LibraryImports, type Send } from './LibraryImports'
import { LibrarySongs } from './LibrarySongs'
import { LibraryLists } from './LibraryLists'
import './library.css'

interface Props {
  tab: 'songs' | 'playlists'
  focusVideoId?: string
  onDirtyChange?: (dirty: boolean) => void
}

function Revision({ book }: { book: Book }) {
  return (
    <section>
      <h3>Revision {book.rev}</h3>
      {book.videos.map((video) => (
        <p key={video.id}>
          <strong>{video.title}</strong> · {video.artist} · {video.id}
          <small>{[...(video.tags || []), ...(video.aliases || [])].join(', ')}</small>
        </p>
      ))}
      {book.lists.map((list) => (
        <p key={list.id}>
          <strong>{list.name}</strong> · {list.section} {list.featured ? '· Featured' : ''}
          <small>
            {list.description} {list.ids.join(', ')}
          </small>
        </p>
      ))}
    </section>
  )
}

function PhonePreview({ book, close }: { book: Book; close: () => void }) {
  const modal = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    modal.current?.showModal()
  }, [])
  return (
    <dialog className="lib-phone" aria-label="Preview songbook on a phone" ref={modal} onClose={close}>
      <div className="sb-line">
        <strong>Phone preview</strong>
        <button
          type="button"
          className="icon-btn"
          aria-label="Close preview"
          onClick={() => modal.current?.close()}
        >
          <X />
        </button>
      </div>
      <section className="songbook">
        <SongSearch book={book} draw={(video) => <VideoRow video={video} />}>
          <Browser book={book} draw={(video) => <VideoRow video={video} />} />
        </SongSearch>
      </section>
    </dialog>
  )
}

export function LibraryEditor({ tab, focusVideoId, onDirtyChange }: Props) {
  const [data, setData] = useState<AdminBook>()
  const [dirty, setDirty] = useState(false)
  const [loading, setLoading] = useState(true)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [preview, setPreview] = useState(false)
  const [importId, setImportId] = useState<string>()
  const [newer, setNewer] = useState<Book>()
  const feedback = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let stale = false
    setLoading(true)
    setError('')
    setStatus('')
    api<AdminBook>('admin/catalog')
      .then((next) => {
        if (!stale) {
          setData(next)
          setDirty(false)
          setNewer(undefined)
        }
      })
      .catch((err) => {
        if (!stale) setError(err.message)
      })
      .finally(() => {
        if (!stale) setLoading(false)
      })
    return () => {
      stale = true
    }
  }, [reload])
  useEffect(() => {
    setImportId(undefined)
  }, [tab])
  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])
  useEffect(() => {
    if (!dirty) return
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  function refresh() {
    if (!dirty || confirm('Discard your unsaved changes and load the latest draft?')) setReload((r) => r + 1)
  }
  function change(book: Book) {
    if (!data) return
    setData({ ...data, book })
    setDirty(true)
    setStatus('')
    setError('')
  }
  const send: Send = async (endpoint, body, success) => {
    if (loading) return false
    setLoading(true)
    setStatus('')
    setError('')
    try {
      const next = await api<AdminBook>('admin/' + endpoint, body)
      setData(next)
      setDirty(false)
      setNewer(undefined)
      setStatus(success)
      return true
    } catch (err) {
      const message = (err as Error).message
      setError(message)
      if (message.includes('newer draft')) {
        try {
          setNewer((await api<AdminBook>('admin/catalog')).book)
        } catch {
          setError(message + ' Open the dashboard in another tab to compare.')
        }
      }
      return false
    } finally {
      setLoading(false)
      requestAnimationFrame(() => feedback.current?.scrollIntoView({ block: 'nearest' }))
    }
  }
  if (!data)
    return (
      <div className="lib-editor">
        {loading ? (
          <p role="status">Opening the songbook…</p>
        ) : (
          <p role="alert">
            {error}{' '}
            <button type="button" className="sb-text" onClick={refresh}>
              Try again
            </button>
          </p>
        )}
      </div>
    )
  const { book, publishedRev, history } = data
  const invalid = book.videos.some((v) => !v.title.trim()) || book.lists.some((l) => !l.name.trim())
  const unavailable = book.videos.filter((v) => !v.available).length
  function save(publish = false) {
    if (
      publish &&
      !confirm('Publish all draft changes? Singers will see the new songbook when they next browse.')
    )
      return
    void send(
      'catalog',
      { action: publish ? 'publish' : 'save', book },
      publish ? 'Songbook published.' : 'Draft saved. Singers still see the published version.',
    )
  }
  function rollback(target: number) {
    if (
      confirm(
        'Restore revision ' + target + ' as the published songbook? This also replaces the current draft.',
      )
    )
      void send('catalog', { action: 'rollback', target, rev: book.rev }, 'Published version restored.')
  }
  return (
    <div className="lib-editor songbook">
      <div className="lib-workbar">
        {(dirty || book.rev > 0) && (
          <div>
            <strong>
              {dirty
                ? 'Unsaved changes'
                : book.rev === publishedRev
                  ? 'Published revision ' + publishedRev
                  : 'Saved draft'}
            </strong>
            {book.rev !== publishedRev && (
              <small>
                Draft {book.rev} · {publishedRev ? 'Published ' + publishedRev : 'Unpublished'}
              </small>
            )}
          </div>
        )}
        <div className="lib-tools">
          <IconButton icon={RefreshCw} label="Reload draft" onClick={refresh} disabled={loading} />
          <IconButton
            icon={Smartphone}
            label="Preview on phone"
            onClick={() => setPreview(true)}
            disabled={loading}
          />
          <button
            className="btn"
            type="button"
            disabled={loading || !dirty || invalid}
            onClick={() => save()}
          >
            <Save size={17} /> Save draft
          </button>
          <button
            className="btn primary"
            type="button"
            disabled={loading || invalid || !!unavailable || (!dirty && book.rev === publishedRev)}
            onClick={() => save(true)}
          >
            <Upload size={17} /> Publish
          </button>
        </div>
      </div>
      <div ref={feedback}>
        <div role="status" className="sb-status">
          {loading ? 'Updating songbook…' : status}
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {invalid && <p className="error">Give each song and playlist a name before saving.</p>}
        {!!unavailable && (
          <p className="muted">
            Check or replace {unavailable} {unavailable === 1 ? 'video' : 'videos'} in Songs before
            publishing.
          </p>
        )}
        {newer && (
          <details open>
            <summary>Compare your changes with the newer draft</summary>
            <p>
              Keep this tab open while you apply your changes in{' '}
              <a href="/admin" target="_blank" rel="noreferrer">
                a new dashboard tab
              </a>
              .
            </p>
            <div className="lib-compare">
              <Revision book={book} />
              <Revision book={newer} />
            </div>
            <button type="button" className="sb-text" onClick={refresh}>
              Load the newer draft
            </button>
          </details>
        )}
      </div>
      <fieldset disabled={loading} className="lib-plain">
        {tab === 'songs' ? (
          <LibrarySongs book={book} change={change} focusVideoId={focusVideoId} />
        ) : importId !== undefined ? (
          <LibraryImports
            data={data}
            listId={importId}
            send={send}
            back={() => setImportId(undefined)}
            dirty={dirty}
          />
        ) : (
          <>
            {!!data.review.length && (
              <button type="button" className="sb-text" onClick={() => setImportId('')}>
                Review imports ({data.review.length})
              </button>
            )}
            <LibraryLists data={data} change={change} openImport={(id) => setImportId(id || '')} />
          </>
        )}
        {history.length > 1 && (
          <details className="lib-footer">
            <summary>
              <History size={16} /> Published history
            </summary>
            {history
              .filter((rev) => rev !== publishedRev)
              .map((rev) => (
                <div key={rev}>
                  <button
                    className="sb-text sb-delete"
                    type="button"
                    disabled={dirty}
                    onClick={() => rollback(rev)}
                  >
                    Restore revision {rev}
                  </button>
                </div>
              ))}
          </details>
        )}
      </fieldset>
      {preview && <PhonePreview book={book} close={() => setPreview(false)} />}
    </div>
  )
}
