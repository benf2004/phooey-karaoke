import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  ChevronDown,
  ExternalLink,
  ListMusic,
  MicVocal,
  Monitor,
  MonitorOff,
  Pencil,
  Power,
  RefreshCw,
  UserMinus,
  Users,
} from 'lucide-react'
import type { Usage } from '../shared/catalog'
import type { Lobby, Person } from '../shared/types'
import { api } from './api'
import './admin.css'

type Guest = Person & { waiting: number }
type Inspection = { people: Guest[]; stageOnline: boolean }
type Props = {
  tab: 'overview' | 'lobbies'
  editSong: (videoId: string) => void
  openLobbies?: () => void
}
const count = (n: number, noun: string) => n.toLocaleString() + ' ' + noun + (n === 1 ? '' : 's')
const message = (error: unknown) =>
  error instanceof Error ? error.message : 'Could not load the latest information.'
const clock = (date: number) => new Date(date).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
function activity(time: number) {
  const minutes = Math.floor((Date.now() - time) / 60_000)
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return minutes + ' min ago'
  return Math.floor(minutes / 60) + ' hr ago'
}

// Keep the last good result during refresh, but never display results from a
// previous range or room. Ignore obsolete responses and pause polling in hidden tabs.
function useReport<T>(path: string, interval: number, retainLayout = false) {
  const [report, setReport] = useState<{ path: string; data?: T; error?: string; busy?: boolean }>({ path })
  const generation = useRef(0)
  const refresh = useCallback(async () => {
    const request = ++generation.current
    setReport((old) => ({
      path,
      busy: !retainLayout || old.path !== path,
      data: retainLayout || old.path === path ? old.data : undefined,
    }))
    try {
      const data = await api<T>('admin/' + path)
      if (request === generation.current) setReport({ path, data })
    } catch (error) {
      if (request === generation.current) setReport((old) => ({ ...old, busy: false, error: message(error) }))
    }
  }, [path, retainLayout])
  useEffect(() => {
    void refresh()
    const poll = () => {
      if (!document.hidden) void refresh()
    }
    const timer = window.setInterval(poll, interval)
    document.addEventListener('visibilitychange', poll)
    return () => {
      ++generation.current
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', poll)
    }
  }, [refresh, interval])
  const changed = report.path !== path
  return { ...(retainLayout || !changed ? report : { path, busy: true }), changed, refresh }
}

function Waiting({ error, retry }: { error?: string; retry: () => void }) {
  if (error)
    return (
      <div role="alert" className="ops-line">
        <p className="error">{error}</p>
        <button className="btn" onClick={retry}>
          Try again
        </button>
      </div>
    )
  return (
    <div className="ops-loading" role="status" aria-label="Loading">
      <span />
      <span />
    </div>
  )
}

function Reports({ editSong }: Pick<Props, 'editSong'>) {
  const [days, setDays] = useState('7')
  const { data, error, refresh, changed, busy } = useReport<Usage>('usage?days=' + days, 60_000, true)
  if (!data) return <Waiting error={error} retry={refresh} />
  const remaining = Math.max(0, data.limit - data.searches)
  const used = data.videoChecks + data.playlistChecks
  return (
    <>
      {error && <Waiting error={error} retry={refresh} />}
      <div className="ops-columns">
        <section aria-labelledby="ops-youtube">
          <h2 id="ops-youtube">YouTube today</h2>
          <p className="ops-note">Phooey!’s estimate · Updated {clock(data.updated)}</p>
          <div className="ops-line">
            <strong>Live searches</strong>
            <span>
              {data.searches.toLocaleString()} of {data.limit.toLocaleString()}
            </span>
          </div>
          <progress
            className="ops-progress"
            aria-label="YouTube searches used"
            value={Math.min(data.limit, data.searches)}
            max={Math.max(1, data.limit)}
          />
          <p className="ops-note">
            {!data.configured
              ? 'Add a YouTube API key to enable live search and video checks.'
              : (remaining
                  ? remaining.toLocaleString() + (remaining === 1 ? ' search left. ' : ' searches left. ')
                  : 'Search limit reached. ') +
                'Resets at midnight Pacific (' +
                clock(data.resetAt) +
                ' local).'}
          </p>
          <dl className="ops-totals">
            <div>
              <dt>Songbook reads</dt>
              <dd>{data.catalogReads.toLocaleString()}</dd>
            </div>
            <div>
              <dt>Cached searches</dt>
              <dd>{data.cacheHits.toLocaleString()}</dd>
            </div>
            <div>
              <dt>Video checks</dt>
              <dd>{data.videoChecks.toLocaleString()}</dd>
            </div>
            <div>
              <dt>Playlist checks</dt>
              <dd>{data.playlistChecks.toLocaleString()}</dd>
            </div>
            <div>
              <dt>Failed YouTube calls</dt>
              <dd className={data.failures ? 'error' : ''}>{data.failures.toLocaleString()}</dd>
            </div>
          </dl>
          <p className="ops-note">
            Video and playlist checks used {used.toLocaleString()} of {data.generalLimit.toLocaleString()}{' '}
            general API units.
          </p>
          <a
            className="ops-link"
            href="https://console.cloud.google.com/apis/api/youtube.googleapis.com/quotas"
            target="_blank"
            rel="noopener noreferrer"
          >
            Check Google Cloud quotas <ExternalLink size={15} />
          </a>
        </section>
        <section aria-labelledby="ops-popular">
          <div className="ops-line">
            <h2 id="ops-popular">Popular songs</h2>
            <select
              className="field"
              value={days}
              aria-label="Request history"
              onChange={(event) => setDays(event.target.value)}
            >
              <option value="1">Today</option>
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
            </select>
          </div>
          <p className="ops-note">Requests on Phooey! · Pacific time</p>
          {changed || busy || error ? (
            error ? null : (
              <Waiting retry={refresh} />
            )
          ) : (
            <>
              {data.popular.length ? (
                <ol className="ops-ranking">
                  {data.popular.map((song, index) => (
                    <li key={song.id + index}>
                      <span className="muted">{index + 1}</span>
                      <strong>{song.title}</strong>
                      <span aria-label={count(song.count, 'request')}>{song.count.toLocaleString()}</span>
                      {!song.archived && (
                        <button
                          className="icon-btn"
                          onClick={() => editSong(song.id)}
                          aria-label={'Edit ' + song.title}
                          title="Edit song"
                        >
                          <Pencil size={17} />
                        </button>
                      )}
                    </li>
                  ))}
                </ol>
              ) : (
                <div className="ops-placeholder">
                  <ListMusic size={27} aria-hidden />
                  <p>
                    Accepted songbook requests will appear here. Choose a song to feature it in Party picks.
                  </p>
                </div>
              )}
              <p className="ops-note">{count(data.outside, 'request')} outside the songbook</p>
            </>
          )}
        </section>
      </div>
    </>
  )
}

function roomPath(room: Lobby, guest?: Guest) {
  return (
    'rooms/' +
    encodeURIComponent(room.code) +
    (guest ? '/guests/' + encodeURIComponent(guest.id) : '') +
    '?id=' +
    encodeURIComponent(room.id)
  )
}

function Inspect({
  room,
  refresh,
  onAction,
}: {
  room: Lobby
  refresh: () => void
  onAction: (notice: string) => void
}) {
  const details = useReport<Inspection>(roomPath(room), 20_000)
  const confirm = useRef<HTMLDialogElement>(null)
  const [target, setTarget] = useState<Guest | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  function ask(guest: Guest | null) {
    setError('')
    setTarget(guest)
    confirm.current?.showModal()
  }
  async function remove() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (target) {
        const latest = await api<Inspection>('admin/' + roomPath(room))
        const guest = latest.people.find((p) => p.id === target.id)
        if (!guest) throw new Error('This guest has already left. Refresh the lobby.')
        if (guest.waiting !== target.waiting || guest.name !== target.name) {
          setTarget(guest)
          setError('The guest details changed. Check the updated count before continuing.')
          return
        }
      }
      await api('admin/' + roomPath(room, target || undefined), undefined, 'DELETE')
      confirm.current?.close()
      if (target) void details.refresh()
      onAction(target ? target.name + ' was removed from ' + room.name + '.' : room.name + ' was closed.')
      refresh()
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="ops-inspect">
      {(!details.data || details.error) && <Waiting error={details.error} retry={details.refresh} />}
      {details.data && (
        <>
          <div className="ops-line">
            <strong>{count(details.data.people.length, 'guest')}</strong>
            <span className="ops-stage">
              {details.data.stageOnline ? <Monitor size={17} /> : <MonitorOff size={17} />}
              {details.data.stageOnline ? 'Stage connected' : 'Stage disconnected'}
            </span>
          </div>
          <ul className="ops-guests">
            {details.data.people.map((guest) => (
              <li key={guest.id}>
                <div>
                  <strong>{guest.name}</strong>
                  <small>
                    {guest.online ? 'Online' : 'Offline'} · {guest.waiting} waiting
                    {guest.restricted ? ' · Requests paused' : ''}
                  </small>
                </div>
                <button
                  className="ops-link ops-warn"
                  aria-label={'Remove ' + guest.name}
                  onClick={() => ask(guest)}
                  disabled={!!details.error || busy}
                >
                  <UserMinus size={17} /> Remove
                </button>
              </li>
            ))}
          </ul>
          <div className="ops-line">
            <button className="ops-link" onClick={details.refresh} disabled={details.busy || busy}>
              <RefreshCw size={16} /> Refresh guests
            </button>
            <button className="btn danger" onClick={() => ask(null)} disabled={!!details.error || busy}>
              <Power size={17} /> Close lobby
            </button>
          </div>
        </>
      )}
      <dialog
        ref={confirm}
        className="ops-confirm"
        aria-labelledby="ops-confirm-title"
        aria-describedby="ops-confirm-effect"
        onCancel={(event) => {
          if (busy) event.preventDefault()
        }}
      >
        <h2 id="ops-confirm-title">
          {target ? 'Remove ' + target.name + ' from ' + room.name + '?' : 'Close ' + room.name + '?'}
        </h2>
        <p id="ops-confirm-effect">
          {target
            ? 'This ends their access to ' +
              room.code +
              ' and removes ' +
              count(target.waiting, 'waiting request') +
              '. If they’re singing now, the queue will advance.'
            : 'This stops playback, clears the queue and disconnects everyone in ' +
              room.code +
              '. The invitation will stop working.'}
        </p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="ops-line">
          <button className="btn" autoFocus onClick={() => confirm.current?.close()} disabled={busy}>
            Cancel
          </button>
          <button className="btn danger" disabled={busy} onClick={remove}>
            {busy ? 'Working…' : target ? 'Remove guest' : 'Close lobby'}
          </button>
        </div>
      </dialog>
    </div>
  )
}

function LobbyList({ overview, openLobbies }: { overview: boolean; openLobbies?: () => void }) {
  const { data, busy, error, refresh } = useReport<{ rooms: Lobby[] }>('rooms', 30_000)
  const [expanded, setExpanded] = useState('')
  const [notice, setNotice] = useState('')
  const rooms = data?.rooms || []
  const preview = overview && !!openLobbies
  const visible = preview ? rooms.slice(0, 3) : rooms
  return (
    <section aria-labelledby="ops-lobbies">
      <div className="ops-line">
        <h2 id="ops-lobbies">Active lobbies{data && <span className="ops-amount">{rooms.length}</span>}</h2>
        {preview ? (
          <button className="ops-link" onClick={openLobbies}>
            View lobbies <ArrowRight size={17} />
          </button>
        ) : (
          <button className="ops-link" onClick={refresh} disabled={busy}>
            <RefreshCw size={16} /> Refresh
          </button>
        )}
      </div>
      {notice && (
        <p className="ops-note" role="status">
          {notice}
        </p>
      )}
      {(!data || error) && <Waiting error={error} retry={refresh} />}
      {data && !visible.length && (
        <div className="ops-placeholder">
          <MicVocal size={26} aria-hidden />
          <p>No parties are running. New lobbies will appear here when a host starts a party.</p>
        </div>
      )}
      {visible.map((room) => {
        const open = expanded === room.id
        return (
          <div key={room.id} className="ops-lobby">
            <button
              className="ops-room"
              aria-expanded={open}
              onClick={() => setExpanded(open ? '' : room.id)}
            >
              <span className="ops-title">
                <strong>{room.name}</strong>
                <small>{room.code}</small>
              </span>
              <span className="ops-stage">
                {room.stageOnline ? <Monitor size={17} /> : <MonitorOff size={17} />}
                {room.stageOnline ? 'Connected' : 'Disconnected'}
              </span>
              <span className="ops-stage">
                <Users size={17} />
                {count(room.count, 'guest')} · {room.queued} waiting
              </span>
              <time
                dateTime={new Date(room.updated).toISOString()}
                title={'Last active ' + new Date(room.updated).toLocaleString()}
              >
                {activity(room.updated)}
              </time>
              <ChevronDown className="ops-chevron" size={20} />
            </button>
            {open && <Inspect room={room} refresh={refresh} onAction={setNotice} />}
          </div>
        )
      })}
    </section>
  )
}

export function AdminPanel({ tab, editSong, openLobbies }: Props) {
  return (
    <div className="ops-panel">
      <LobbyList overview={tab === 'overview'} openLobbies={openLobbies} />
      {tab === 'overview' && <Reports editSong={editSong} />}
    </div>
  )
}
