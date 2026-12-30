import { useEffect, useState } from 'react'
import {
  Music2,
  ListMusic,
  Heart,
  Settings,
  Maximize2,
  MonitorUp,
  QrCode,
  Copy,
  Mic2,
  ChevronDown,
} from 'lucide-react'
import type { Video, Action } from '../shared/types'
import { Logo, Status, Dialog, IconButton } from './common'
import { useRoom } from './useRoom'
import { Stage, QR, invite } from './Stage'
import { Songs } from './Songs'
import { Lineup, Options, Playback } from './Controls'
import './party.css'

const tabs = [
  ['songs', 'Songs', Music2],
  ['queue', 'Queue', ListMusic],
  ['favorites', 'Favorites', Heart],
] as const
type Tab = (typeof tabs)[number][0]

export default function Party({ code, page }: { code: string; page: string }) {
  const stageOnly = page === 'stage'
  const display = stageOnly || page === 'host' || page === 'sing'
  const { room, send, online, closed, pair, setPair, delay } = useRoom(code, display)
  const [tab, setTab] = useState<Tab>('songs')
  const [modal, show] = useState<'settings' | 'share' | 'pair' | 'singer'>()
  const [feedback, notify] = useState('')
  const [who, setWho] = useState('')
  const [query, setQuery] = useState('')
  const [newName, nameSinger] = useState('')
  useEffect(() => {
    if (!feedback) return
    const timeout = setTimeout(() => notify(''), 4000)
    return () => clearTimeout(timeout)
  }, [feedback])
  useEffect(() => {
    if (room) document.title = room.name + ' · phooey! karaoke'
  }, [room?.name])
  useEffect(() => {
    if (room && !who) {
      try {
        setWho(sessionStorage.getItem('singer:' + room.id) || room.me.id)
      } catch {
        setWho(room.me.id)
      }
    }
  }, [room?.id])
  function run(action: Action) {
    send(action).catch((e) => notify(e.message))
  }
  if (closed)
    return (
      <Status>
        <h2>{closed}</h2>
      </Status>
    )
  if (!room)
    return (
      <Status>
        <p role="status">{delay ? 'Trying to reconnect…' : 'Opening the party…'}</p>
        {delay && (
          <a className="btn primary" href={'/join/' + code}>
            Join again
          </a>
        )}
      </Status>
    )
  const host = room.host
  if (stageOnly && !room.original)
    return (
      <Status>
        <p>Open the stage on the original host device.</p>
      </Status>
    )
  const stage = display && room.original
  const mine = room.current?.singer === room.me.id
  const replacement = room.phase === 'failed' && (host || mine)
  const position = room.queue.findIndex((s) => s.singer === room.me.id)
  const singer = room.people.find((p) => p.id === who)
  const label = singer?.name || (who.startsWith('name:') ? who.slice(5) : room.me.name)
  function choose(value: string) {
    setWho(value)
    try {
      sessionStorage.setItem('singer:' + room!.id, value)
    } catch {}
    nameSinger('')
    show(undefined)
  }
  async function request(video: Video, play?: boolean) {
    const cmd: Action = replacement
      ? { type: 'replace', videoId: video.id, turn: room!.turn, attempt: room!.attempt }
      : {
          type: 'request',
          videoId: video.id,
          play,
          ...(host ? (who.startsWith('name:') ? { name: label } : { singer: singer?.id }) : {}),
        }
    try {
      await send(cmd)
    } catch (error) {
      if ((error as Error).message !== 'Already in the queue.') throw error
      if (!confirm('This version is already in the queue. Add it again?')) return
      await send({ ...cmd, allowDuplicate: true })
    }
    notify(
      replacement
        ? 'Replacement sent.'
        : host
          ? play
            ? 'Starting your song.'
            : 'Added for ' + label + '.'
          : 'Request sent.',
    )
    setQuery('')
  }
  const close = () => show(undefined)
  const share = invite(code)
  const activePair = location.origin + '/pair/' + code + '#' + pair
  const endPair = () => {
    run({ type: 'cancelPair' })
    setPair('')
    close()
  }
  const fullscreen = () => {
    const el = document.querySelector('.stage-host') as HTMLElement
    if (document.fullscreenElement) document.exitFullscreen()
    else if (el?.requestFullscreen)
      el.requestFullscreen().catch(() => notify('Use your browser’s fullscreen command.'))
    else notify('Use your browser’s fullscreen command.')
  }
  const stageElement = (
    <div className="stage-host">
      <Stage room={room} online={online} send={send} />
    </div>
  )
  if (stageOnly)
    return (
      <main className="display-only">
        {stageElement}
        {!online && <p role="status">Reconnecting…</p>}
        {room.display && !room.current && (
          <IconButton icon={Maximize2} label="Full screen" onClick={fullscreen} />
        )}
      </main>
    )
  return (
    <div className={'party' + (stage ? ' with-stage' : '')}>
      <header className="bar">
        <a href="/" aria-label="Phooey! Karaoke home">
          <Logo label={false} />
        </a>
        {!stage && (
          <strong className="room-name" title={room.name}>
            {room.name}
          </strong>
        )}
        <div className="row session-actions">
          {host && !replacement && (
            <button
              className="singer-btn"
              title="Change singer"
              aria-label={'Singing as ' + label + '. Change singer'}
              onClick={() => show('singer')}
            >
              <Mic2 size={18} aria-hidden="true" />
              <b dir="auto">{label}</b>
              <ChevronDown size={16} aria-hidden="true" />
            </button>
          )}
          {host && !room.solo && (
            <button className="btn room-code" title="Share invitation" onClick={() => show('share')}>
              <QrCode size={19} aria-hidden="true" />
              {code}
            </button>
          )}
          {!host && (
            <span className="guest-name" title={room.me.name}>
              <Mic2 size={17} aria-hidden="true" />
              <b dir="auto">{room.me.name}</b>
            </span>
          )}
          {host && <IconButton icon={Settings} label="Settings" size={22} onClick={() => show('settings')} />}
        </div>
      </header>
      {!online && (
        <p role="status" className="notice">
          Reconnecting to the party…
        </p>
      )}
      <main className="party-grid">
        {stage && (
          <section className="stage-area">
            {stageElement}
            <div className="stage-tools">
              <Playback room={room} run={run} />
              {room.display && (
                <div className="row">
                  {!room.solo && (
                    <a
                      className="icon-btn"
                      href={'/stage/' + code}
                      target="_blank"
                      rel="noopener"
                      aria-label="Open stage in a new tab"
                      title="Open stage in a new tab"
                    >
                      <MonitorUp size={20} />
                    </a>
                  )}
                  <IconButton icon={Maximize2} label="Full screen" onClick={fullscreen} />
                </div>
              )}
            </div>
          </section>
        )}
        <section className="control-panel">
          {!stage && host && (
            <div className="party-caption">
              <Playback room={room} run={run} />
              {!room.stageOnline && <p className="error">Reconnect the stage to control playback.</p>}
            </div>
          )}
          {room.notice && (
            <div role="status" className="notice">
              {room.notice}
            </div>
          )}
          {replacement && (
            <button
              className="notice"
              onClick={() => {
                setTab('songs')
                setQuery(room.current!.video.title)
              }}
            >
              This video didn’t play. Choose another version to keep the turn.
            </button>
          )}
          {!host && (
            <div aria-live="polite">
              {mine ? (
                <div className="cue">
                  <Mic2 /> You’re up, {room.me.name}!
                </div>
              ) : position >= 0 ? (
                <button className="notice" onClick={() => setTab('queue')}>
                  {position === 0 ? 'You’re next.' : 'You’re #' + (position + 1) + ' in the queue.'}
                </button>
              ) : null}
              {!!room.pending.length && tab !== 'queue' && (
                <button className="notice" onClick={() => setTab('queue')}>
                  Waiting for host approval ({room.pending.length})
                </button>
              )}
            </div>
          )}
          <nav className="tabs" aria-label="Party">
            {tabs.map(([key, name, Icon]) => (
              <button key={key} aria-current={tab === key ? 'page' : undefined} onClick={() => setTab(key)}>
                <Icon size={20} />
                {name}
                {key === 'queue' && host && room.pending.length > 0 && (
                  <span className="badge">{room.pending.length}</span>
                )}
              </button>
            ))}
          </nav>
          <div className="panel-body">
            {tab === 'queue' ? (
              <Lineup room={room} run={run} />
            ) : (
              <Songs
                room={room}
                tab={tab}
                onRequest={request}
                onQueue={() => setTab('queue')}
                suggestedQuery={query}
              />
            )}
          </div>
        </section>
      </main>
      {modal === 'settings' && host && (
        <Options
          room={room}
          run={run}
          close={close}
          pair={() => {
            setPair('')
            run({ type: 'pair' })
            show('pair')
          }}
        />
      )}
      {modal === 'singer' && (
        <Dialog title="Who’s singing?" close={close}>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault()
              if (newName.trim()) choose('name:' + newName.trim())
            }}
          >
            <input
              className="field"
              aria-label="New singer"
              placeholder="New singer"
              maxLength={32}
              required
              value={newName}
              onChange={(e) => nameSinger(e.target.value)}
            />
            <button className="btn primary">Choose</button>
          </form>
          {room.people.map((p) => (
            <button className="btn" key={p.id} onClick={() => choose(p.id)}>
              {p.name}
              {p.id === room.me.id ? ' (you)' : ''}
            </button>
          ))}
        </Dialog>
      )}
      {modal === 'share' && (
        <Dialog title={'Join ' + code} close={close}>
          <QR value={share} />
          <p>{share}</p>
          <button
            className="btn primary"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(share)
                close()
                notify('Invite copied.')
              } catch {
                prompt('Copy party link', share)
              }
            }}
          >
            <Copy size={18} /> Copy invitation
          </button>
        </Dialog>
      )}
      {modal === 'pair' && (
        <Dialog title="Pair host phone" close={endPair}>
          {room.pairRequest ? (
            <>
              <p>Did you just scan this code? Confirm only your own phone.</p>
              <button
                className="btn primary"
                onClick={() =>
                  send({ type: 'confirmPair', id: room.pairRequest })
                    .then(close)
                    .catch((e) => alert(e.message))
                }
              >
                Confirm host phone
              </button>
              <button className="btn" onClick={endPair}>
                Cancel pairing
              </button>
            </>
          ) : (
            <>
              <p>Keep this code private. Scan with your own phone within five minutes, then confirm here.</p>
              {pair && <QR value={activePair} />}
              <button
                className="btn"
                onClick={() => {
                  setPair('')
                  run({ type: 'pair' })
                }}
              >
                Get a new code
              </button>
            </>
          )}
        </Dialog>
      )}
      <div className="toast" role="status">
        {feedback}
      </div>
    </div>
  )
}
