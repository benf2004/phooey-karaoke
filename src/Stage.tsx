import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { UsersRound, Music2 } from 'lucide-react'
import type { Room } from '../shared/types'
import type { Send } from './useRoom'
import { Logo } from './common'
import { YouTube } from './Player'
import { api } from './api'
import type { Book } from '../shared/catalog'
import './stage.css'

export const invite = (code: string) => location.origin + '/join/' + code
export function QR({ value }: { value: string }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    let alive = true
    QRCode.toDataURL(value, { margin: 3, width: 700, color: { dark: '#171934' } }).then((url) => {
      if (alive) setUrl(url)
    })
    return () => {
      alive = false
    }
  }, [value])
  return url ? <img className="qr" src={url} alt="Scan this QR code with your phone" /> : null
}

function Invitation({ room }: { room: Room }) {
  const [picks, setPicks] = useState<string[]>([])
  useEffect(() => {
    api<Book>('catalog?room=' + room.code)
      .then((book) => {
        const ids = book.lists.find((list) => list.featured)?.ids
        setPicks(
          book.videos
            .filter((v) => v.available !== false && (!ids || ids.includes(v.id)))
            .slice(0, 3)
            .map((v) => v.title),
        )
      })
      .catch(() => {})
  }, [room.code])
  return (
    <>
      {room.solo ? (
        <div className="solo-intro">
          <h2>
            Ready to sing
            <img src="/mic.svg" alt="!" />
          </h2>
        </div>
      ) : (
        <div className="invite">
          <div>
            <h2>{room.name}</h2>
            <div className="invite-code">{room.code}</div>
            <strong>{location.host}</strong>
          </div>
          <figure>
            <QR value={invite(room.code)} />
            <figcaption>Scan to join</figcaption>
          </figure>
        </div>
      )}
      <div className="suggestions">
        {picks.length > 0 ? (
          <>
            <Music2 aria-label="Try singing" /> {picks.join('  ·  ')}
          </>
        ) : room.solo ? (
          ''
        ) : (
          <span className="guest-count" title="Guests connected">
            <UsersRound aria-hidden="true" />
            {guestCount(room)}
          </span>
        )}
      </div>
    </>
  )
}

function guestCount(room: Room) {
  const n = room.people.filter((p) => p.guest && p.online).length
  return n === 1 ? '1 guest' : n + ' guests'
}

function Intro({ room }: { room: Room }) {
  const { video, name } = room.current!
  const [seconds, setSeconds] = useState(5)
  useEffect(() => {
    if (!room.deadline) return
    const then = Date.now() + room.deadline - room.serverTime
    const tick = () => setSeconds(Math.max(1, Math.ceil((then - Date.now()) / 1000)))
    tick()
    const interval = setInterval(tick, 200)
    return () => clearInterval(interval)
  }, [room.deadline, room.serverTime])
  const size = Math.min(15.35, Math.max(4, 104 / Array.from(name).length))
  return (
    <>
      <div className="call" aria-live="polite">
        <div className="intro">{room.phase === 'failed' ? 'Choose another version,' : 'You’re up,'}</div>
        <div className="line">
          <span dir="auto" className="person" style={{ fontSize: size + 'cqi' }}>
            {name}
          </span>
          <img className="wand" src="/mic.svg" alt="!" />
        </div>
        <div className="music">
          <span className="track">{video.available === undefined ? 'YouTube request' : video.title}</span>
          {video.artist && <span className="who">{video.artist}</span>}
        </div>
      </div>
      {!room.solo && (
        <div className="stage-code">
          Room <b>{room.code}</b>
        </div>
      )}
      <div className="timer">
        {room.phase === 'intro'
          ? 'Starting in ' + seconds
          : room.phase === 'held'
            ? 'On hold'
            : 'Video unavailable'}
      </div>
      {room.queue[0] && (
        <div className="credits">
          Up next <b dir="auto">{room.queue[0].name}</b>
        </div>
      )}
    </>
  )
}
export function Stage({ room, online, send }: { room: Room; online: boolean; send: Send }) {
  const { phase, turn, attempt, deadline, display } = room
  useEffect(() => {
    if (!display || !online || phase !== 'intro' || !deadline) return
    let alive = true
    let timer = setTimeout(due, Math.max(0, deadline - room.serverTime) + 35)
    function due() {
      send({ type: 'due', turn, attempt, deadline }).catch(() => {
        if (alive) timer = setTimeout(due, 600)
      })
    }
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [online, display, phase, turn, attempt, deadline, room.serverTime, send])
  if (!display)
    return (
      <div className="standby stack">
        <h2>{room.stageOnline ? 'Stage open in another tab' : 'Your stage is offline'}</h2>
        <button
          className="btn primary"
          onClick={() => send({ type: 'takeover' }).catch((e) => alert(e.message))}
        >
          Use this screen
        </button>
      </div>
    )
  return (
    <div className="stage">
      {room.current && ['paused', 'playing', 'blocked', 'loading'].includes(phase) ? (
        <YouTube key={turn + '-' + attempt} room={room} send={send} online={online} />
      ) : (
        <section className="screen">
          <Logo dark />
          {room.current ? <Intro key={turn} room={room} /> : <Invitation room={room} />}
        </section>
      )}
    </div>
  )
}
