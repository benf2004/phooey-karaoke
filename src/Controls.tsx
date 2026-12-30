import { useState } from 'react'
import {
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  Volume2,
  VolumeX,
  Lock,
  LockOpen,
  UserMinus,
  ShieldBan,
  UserCheck,
  Check,
  X,
  Mic2,
  Ellipsis,
  UsersRound,
} from 'lucide-react'
import type { Room, Entry, Settings } from '../shared/types'
import { Dialog } from './common'
import type { Run } from './useRoom'

function songTime(s?: number) {
  return s ? Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') : ''
}
function LockButton({ room, run }: Props) {
  const locked = room.settings.locked
  return (
    <button
      className="btn"
      aria-pressed={locked}
      onClick={() => run({ type: 'settings', settings: { locked: !locked } })}
    >
      {locked ? <Lock size={17} /> : <LockOpen size={17} />}
      {locked ? 'Unlock requests' : 'Lock requests'}
    </button>
  )
}
type Props = { room: Room; run: Run }

export function Playback({ room, run }: { room: Room; run: Run }) {
  const { phase, turn, attempt, deadline } = room
  const action = (type: string) => run({ type, turn, attempt, deadline })
  const pause = phase === 'intro' || phase === 'playing'
  const [level, setLevel] = useState<number>()
  return (
    <div className="transport">
      {room.current && (
        <>
          <button
            className="btn primary"
            disabled={!room.stageOnline || phase === 'loading'}
            onClick={() => action(pause ? 'pause' : phase === 'failed' ? 'restart' : 'resume')}
          >
            {pause ? <Pause size={18} /> : <Play size={18} />}
            {pause
              ? 'Pause'
              : phase === 'failed'
                ? 'Retry'
                : phase === 'loading'
                  ? 'Loading…'
                  : phase === 'held' && !room.settings.auto
                    ? 'Start now'
                    : 'Resume'}
          </button>
          {phase === 'intro' || (phase === 'held' && room.settings.auto) ? (
            <button className="btn" disabled={!room.stageOnline} onClick={() => action('start')}>
              Start now
            </button>
          ) : (
            <button
              className="icon-btn"
              title="Restart"
              aria-label="Restart"
              disabled={!room.stageOnline}
              onClick={() => action('restart')}
            >
              <RotateCcw size={20} />
            </button>
          )}
          <button
            className="icon-btn"
            disabled={!room.stageOnline}
            title="Skip"
            aria-label="Skip"
            onClick={() => action('skip')}
          >
            <SkipForward size={21} />
          </button>
          {!!room.queue.length && (
            <button className="btn" disabled={!room.stageOnline} onClick={() => action('passTurn')}>
              Pass turn
            </button>
          )}
        </>
      )}
      <div className="level">
        <button
          className="icon-btn"
          disabled={!room.stageOnline}
          aria-label={room.muted ? 'Unmute' : 'Mute'}
          onClick={() => run({ type: 'volume', volume: room.volume, muted: !room.muted })}
        >
          {room.muted ? <VolumeX size={20} /> : <Volume2 size={20} />}
        </button>
        <input
          type="range"
          aria-label="Player volume"
          min="0"
          max="100"
          disabled={!room.stageOnline}
          value={level ?? room.volume}
          onChange={(e) => setLevel(+e.target.value)}
          onBlur={() => setLevel(undefined)}
          onKeyUp={(e) => {
            run({ type: 'volume', volume: +e.currentTarget.value, muted: false })
            setLevel(undefined)
          }}
          onPointerUp={(e) => {
            run({ type: 'volume', volume: +e.currentTarget.value, muted: false })
            setLevel(undefined)
          }}
        />
      </div>
    </div>
  )
}

export function Lineup({ room, run }: Props) {
  const [details, setDetails] = useState<Entry>()
  const waiting = room.queue.find((e) => e.id === details?.id)
  function listing(e: Entry, pending: boolean, index: number) {
    const mine = e.singer === room.me.id
    return (
      <li key={e.id} className="request-item">
        {!pending && <span className="order">{index + 1}</span>}
        <div className="request-meta">
          <strong>
            {e.name}
            {mine && ' (you)'}
          </strong>
          <span>
            {e.video.title}
            {e.video.artist && ' · ' + e.video.artist}
          </span>
          <small className="muted">
            {[e.video.channel || e.video.id, songTime(e.video.duration), e.replacement ? 'Replacement' : '']
              .filter(Boolean)
              .join(' · ')}
          </small>
          {pending && room.host && (
            <a
              className="text-link"
              href={'https://www.youtube.com/watch?v=' + e.video.id}
              target="_blank"
              rel="noreferrer"
            >
              Check version on YouTube
            </a>
          )}
        </div>
        {pending && room.host ? (
          <div className="row">
            <button
              className="icon-btn"
              title="Decline"
              aria-label={'Decline ' + e.video.title}
              onClick={() => run({ type: 'decline', id: e.id })}
            >
              <X />
            </button>
            <button
              className="btn primary"
              title="Approve"
              aria-label={'Approve ' + e.video.title}
              onClick={() => run({ type: 'approve', id: e.id })}
            >
              <Check size={19} />
            </button>
          </div>
        ) : room.host ? (
          <button
            className="icon-btn"
            aria-label={'Options for ' + e.video.title}
            onClick={() => setDetails(e)}
          >
            <Ellipsis />
          </button>
        ) : mine ? (
          <button className="btn" onClick={() => run({ type: 'withdraw', id: e.id })}>
            Withdraw
          </button>
        ) : null}
      </li>
    )
  }
  return (
    <section className="stack">
      <div className="row between wrap">
        <h2>Queue</h2>
        {room.host && !room.solo && <LockButton room={room} run={run} />}
      </div>
      {room.pending.length > 0 && (
        <section className="pending">
          <h3>{room.host ? 'To review' : 'Waiting for host approval'}</h3>
          <ul>{room.pending.map((item, index) => listing(item, true, index))}</ul>
        </section>
      )}
      {room.current && (
        <div className="now">
          <Mic2 />
          <div>
            <strong>{room.current.name}</strong>
            <p>{room.current.video.title}</p>
          </div>
        </div>
      )}
      <div className="row between">
        <h3>Up next</h3>
        <span className="muted">{room.settings.fair ? 'Fair rotation' : 'Request order'}</span>
      </div>
      {!room.queue.length ? (
        <p className="empty">No songs waiting. Pick one in Songs.</p>
      ) : (
        <ol>{room.queue.map((item, index) => listing(item, false, index))}</ol>
      )}
      {waiting && (
        <Dialog title={waiting.video.title} close={() => setDetails(undefined)}>
          <p>{waiting.name}</p>
          {(['next', 'pass', 'withdraw'] as const).map((action, index) => (
            <button
              key={action}
              className={'btn ' + (index === 2 ? 'danger' : '')}
              onClick={() => {
                run({ type: action, id: waiting.id })
                setDetails(undefined)
              }}
            >
              {['Play next', 'Pass this turn', 'Remove'][index]}
            </button>
          ))}
        </Dialog>
      )}
    </section>
  )
}

export function Options({ room, run, pair, close }: Props & { pair: () => void; close: () => void }) {
  const { settings } = room
  const [limit, setLimit] = useState(String(settings.cap))
  const guests = room.people.filter((p) => p.guest)
  const change = (settings: Partial<Settings>) => run({ type: 'settings', settings })
  return (
    <Dialog title={room.solo ? 'Session settings' : 'Party settings'} close={close}>
      {!room.solo && (
        <>
          <label>
            Song requests
            <select
              className="field"
              value={settings.mode}
              onChange={(e) => change({ mode: e.target.value as Settings['mode'] })}
            >
              <option value="open">Open</option>
              <option value="review">Review YouTube requests</option>
              <option value="approve">Approve everything</option>
              <option value="book">Songbook only</option>
            </select>
          </label>
          <p className="muted">
            {
              {
                open: 'All requests go straight into the queue.',
                review: 'Only versions outside the songbook need approval.',
                approve: 'Review every guest request in Queue.',
                book: 'Guests can request only published versions.',
              }[settings.mode]
            }
          </p>
          <LockButton room={room} run={run} />
          <label className="row between">
            Waiting songs per singer
            <input
              className="field count"
              type="number"
              min="1"
              max="99"
              value={limit}
              onChange={(e) => {
                setLimit(e.target.value)
                if (e.target.value && e.target.validity.valid) change({ cap: +e.target.value })
              }}
              onBlur={() => setLimit(String(settings.cap))}
            />
          </label>
        </>
      )}
      <label className="option">
        Fair rotation
        <input type="checkbox" checked={settings.fair} onChange={(e) => change({ fair: e.target.checked })} />
      </label>
      <p className="muted">
        {settings.fair ? 'Take turns before someone sings again.' : 'Play songs in request order.'}
      </p>
      <label className="option">
        Start automatically after 5 seconds
        <input type="checkbox" checked={settings.auto} onChange={(e) => change({ auto: e.target.checked })} />
      </label>
      {room.original &&
        !room.solo &&
        (room.paired ? (
          <button className="btn" onClick={() => run({ type: 'revokePair' })}>
            Unpair host phone
          </button>
        ) : (
          <button className="btn" onClick={pair}>
            Pair host phone
          </button>
        ))}
      {guests.length > 0 && (
        <>
          <h3 className="row">
            <UsersRound size={20} />
            Guests ({guests.length})
          </h3>
          {guests.map((p) => (
            <div className="row" key={p.id}>
              <span className="grow">
                {p.name}
                <small className="muted">{p.online ? ' · Online' : ' · Away'}</small>
              </span>
              <button
                className="icon-btn"
                title={p.restricted ? 'Allow requests' : 'Restrict requests'}
                aria-label={(p.restricted ? 'Allow requests from ' : 'Restrict requests from ') + p.name}
                onClick={() => run({ type: 'restrict', id: p.id })}
              >
                {p.restricted ? <UserCheck /> : <ShieldBan />}
              </button>
              <button
                className="icon-btn"
                title="Remove guest"
                aria-label={'Remove ' + p.name}
                onClick={() => {
                  if (confirm('Remove ' + p.name + ' and their requests?')) run({ type: 'remove', id: p.id })
                }}
              >
                <UserMinus />
              </button>
            </div>
          ))}
        </>
      )}
      <button
        className="btn danger"
        onClick={() => {
          if (confirm('End this session and clear the queue for everyone?')) run({ type: 'close' })
        }}
      >
        End {room.solo ? 'session' : 'party'}
      </button>
    </Dialog>
  )
}
