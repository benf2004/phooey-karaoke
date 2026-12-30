import { useMemo, useState } from 'react'
import { ArrowDown, ArrowLeft, ArrowUp, ChevronRight, Plus, Star, Trash2, X } from 'lucide-react'
import type { AdminBook, Book, Collection } from '../shared/catalog'
import { categories, moveBy, sections } from './songbook'
import { ShelfArt } from './ShelfArt'

interface Props {
  data: AdminBook
  change: (book: Book) => void
  openImport: (id?: string) => void
}

function Move({
  name,
  index,
  count,
  by,
}: {
  name: string
  index: number
  count: number
  by: (step: number) => void
}) {
  return (
    <>
      <button
        className="icon-btn"
        type="button"
        aria-label={'Move ' + name + ' up'}
        disabled={index === 0}
        onClick={() => by(-1)}
      >
        <ArrowUp size={18} />
      </button>
      <button
        className="icon-btn"
        type="button"
        aria-label={'Move ' + name + ' down'}
        disabled={index === count - 1}
        onClick={() => by(1)}
      >
        <ArrowDown size={18} />
      </button>
    </>
  )
}

export function LibraryLists({ data, change, openImport }: Props) {
  const { book, sources } = data
  const [selected, setSelected] = useState('')
  const [filter, setFilter] = useState('')
  const index = useMemo(() => new Map(book.videos.map((v) => [v.id, v])), [book.videos])
  const list = book.lists.find((l) => l.id === selected)
  function update(next: Partial<Collection>) {
    change({ ...book, lists: book.lists.map((item) => (item.id === selected ? { ...item, ...next } : item)) })
  }
  function create(section: Collection['section']) {
    const id = crypto.randomUUID()
    change({ ...book, lists: [...book.lists, { id, name: 'New playlist', section, ids: [] }] })
    setFilter('')
    setSelected(id)
  }
  function remove() {
    if (!list || !confirm('Remove “' + list.name + '” from the draft? Its songs will stay in the songbook.'))
      return
    change({ ...book, lists: book.lists.filter((l) => l.id !== list.id) })
    setSelected('')
  }
  // Keep the section and featured groups stable. Reorder only the two
  // selected rows without moving an unrelated category between them.
  function reorder(items: Collection[], i: number, step: number) {
    const a = book.lists.indexOf(items[i]),
      b = book.lists.indexOf(items[i + step])
    if (a < 0 || b < 0) return
    const lists = book.lists.slice()
    ;[lists[a], lists[b]] = [lists[b], lists[a]]
    change({ ...book, lists })
  }
  if (!list)
    return (
      <>
        <div className="sb-line">
          <p className="muted">Empty playlists stay hidden. Featured playlists appear first.</p>
          <button className="btn primary" type="button" onClick={() => openImport()}>
            Import playlist
          </button>
        </div>
        {categories.map((section, i) => (
          <section key={section}>
            <div className="lib-section">
              <h3>{sections[section]}</h3>
              <button
                className="sb-text"
                type="button"
                onClick={() => create(section)}
                aria-label={'New playlist in ' + sections[section]}
              >
                <Plus size={17} /> New playlist
              </button>
            </div>
            {[true, false].map((featured) => {
              const items = book.lists.filter((l) => l.section === section && !!l.featured === featured)
              return items.map((entry, j) => (
                <div key={entry.id} className="lib-row">
                  <button
                    className="lib-open"
                    type="button"
                    onClick={() => {
                      setSelected(entry.id)
                      setFilter('')
                    }}
                  >
                    <ShelfArt index={i + j} />
                    <span>
                      <strong>
                        {entry.name}
                        {featured && <Star size={15} aria-label="Featured" fill="currentColor" />}
                      </strong>
                      <small>{entry.ids.length === 1 ? '1 song' : entry.ids.length + ' songs'}</small>
                    </span>
                    <ChevronRight size={17} />
                  </button>
                  <Move
                    name={entry.name}
                    index={j}
                    count={items.length}
                    by={(step) => reorder(items, j, step)}
                  />
                </div>
              ))
            })}
          </section>
        ))}
      </>
    )
  const linked = sources.some((s) => s.listId === list.id)
  const included = new Set(list.ids)
  const candidates = book.videos.filter(
    (v) =>
      !included.has(v.id) &&
      [v.title, v.artist, v.channel].join(' ').toLowerCase().includes(filter.trim().toLowerCase()),
  )
  return (
    <>
      <button type="button" className="sb-text" onClick={() => setSelected('')}>
        <ArrowLeft size={17} /> All playlists
      </button>
      <div className="lib-grid">
        <label className="lib-field">
          Playlist name
          <input
            className="field"
            required
            maxLength={160}
            value={list.name}
            onChange={(e) => update({ name: e.target.value })}
          />
        </label>
        <label className="lib-field">
          Section
          <select
            className="field"
            value={list.section}
            onChange={(e) => update({ section: e.target.value as Collection['section'] })}
          >
            {categories.map((category) => (
              <option key={category} value={category}>
                {sections[category]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="lib-field">
        Description
        <input
          className="field"
          maxLength={500}
          value={list.description || ''}
          onChange={(e) => update({ description: e.target.value })}
        />
      </label>
      <label className="lib-check">
        <input
          type="checkbox"
          checked={!!list.featured}
          onChange={(e) => update({ featured: e.target.checked })}
        />{' '}
        Feature in {sections[list.section]}
      </label>
      <div className="lib-section">
        <h3>Playlist order</h3>
        <button className="sb-text" type="button" onClick={() => openImport(list.id)}>
          {linked ? 'Manage imports' : 'Import from YouTube'}
        </button>
      </div>
      {!list.ids.length && <p className="muted">Add a song to show this playlist to singers.</p>}
      {list.ids.map((id, i) => {
        const video = index.get(id)
        const title = video?.title || 'Unavailable'
        return (
          <div className="lib-row" key={id}>
            <span>
              <strong>{title}</strong>
              <small>{video?.artist || video?.channel}</small>
            </span>
            <Move
              name={title}
              index={i}
              count={list.ids.length}
              by={(step) => update({ ids: moveBy(list.ids, i, step) })}
            />
            <button
              type="button"
              className="icon-btn"
              aria-label={'Remove ' + title + ' from this playlist'}
              onClick={() => update({ ids: list.ids.filter((x) => x !== id) })}
            >
              <X size={18} />
            </button>
          </div>
        )
      })}
      <h3>Add from the songbook</h3>
      <input
        className="field"
        type="search"
        aria-label="Find a song in the draft"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder="Filter songs"
      />
      {!candidates.length && (
        <p className="muted">
          {book.videos.length
            ? 'No other matching versions.'
            : 'Add songs in Songs or import a playlist from YouTube.'}
        </p>
      )}
      {candidates.slice(0, 25).map((video) => (
        <button
          className="lib-row lib-open"
          type="button"
          key={video.id}
          onClick={() => update({ ids: [...list.ids, video.id] })}
        >
          <span>
            <strong>{video.title}</strong>
            <small>{video.artist || video.channel}</small>
          </span>
          <Plus size={19} />
        </button>
      ))}
      {candidates.length > 25 && (
        <p className="muted">Showing 25 of {candidates.length} versions. Filter to narrow the list.</p>
      )}
      <div className="lib-footer">
        {linked ? (
          <span className="muted">Unlink the source before removing this playlist.</span>
        ) : (
          <button type="button" className="sb-text sb-delete" onClick={remove}>
            <Trash2 size={17} /> Remove playlist
          </button>
        )}
        <button type="button" className="btn" onClick={() => setSelected('')}>
          Done
        </button>
      </div>
    </>
  )
}
