import { useEffect, useRef, useState } from 'react'
import type { Room } from '../shared/types'
import type { Send } from './useRoom'

interface Player {
  playVideo(): void
  pauseVideo(): void
  getCurrentTime(): number
  getPlayerState(): number
  setVolume(volume: number): void
  mute(): void
  unMute(): void
  destroy(): void
}
type Provider = { Player: new (node: Element, options: Record<string, unknown>) => Player }
declare global {
  interface Window {
    YT?: Provider
    onYouTubeIframeAPIReady?: () => void
  }
}
let api: Promise<Provider> | undefined
function load() {
  if (window.YT?.Player) return Promise.resolve(window.YT)
  return (api ??= new Promise<Provider>((resolve, reject) => {
    const script = document.createElement('script')
    const timer = setTimeout(fail, 18000)
    function fail() {
      clearTimeout(timer)
      api = undefined
      script.remove()
      reject(Error('Player unavailable'))
    }
    window.onYouTubeIframeAPIReady = () => {
      clearTimeout(timer)
      resolve(window.YT!)
    }
    script.src = 'https://www.youtube.com/iframe_api'
    script.onerror = fail
    document.head.appendChild(script)
  }))
}

function volume(p: Player, r: Room) {
  p.setVolume(r.volume)
  if (r.muted) p.mute()
  else p.unMute()
}

// Mounted only for the active display and keyed by (turn, attempt). A new
// attempt gets a new player so a late callback cannot finish its successor.
export function YouTube({ room, send, online }: { room: Room; send: Send; online: boolean }) {
  const node = useRef<HTMLDivElement>(null)
  const player = useRef<Player | undefined>(undefined)
  const latest = useRef(room)
  const [waiting, setWaiting] = useState(room.phase === 'playing')
  const [loaded, setLoaded] = useState(false)
  const wasOffline = useRef(false)
  const missedEnd = useRef(false)
  latest.current = room
  const { turn, attempt } = room
  useEffect(() => {
    let alive = true,
      instance: Player | undefined
    let timer: ReturnType<typeof setTimeout>
    const report = (status: string, position?: number) => {
      if (!alive) return
      send({ type: 'player', turn, attempt, status, position }).catch(() => {
        if (status === 'ended' && alive) missedEnd.current = true
      })
    }
    const wrapper = node.current!
    const inner = document.createElement('div')
    wrapper.replaceChildren(inner)
    load()
      .then((YT) => {
        if (!alive) return
        timer = setTimeout(() => report('failed'), 20000)
        instance = new YT.Player(inner, {
          width: '100%',
          height: '100%',
          host: 'https://www.youtube-nocookie.com',
          videoId: room.current!.video.id,
          playerVars: {
            origin: location.origin,
            playsinline: 1,
            controls: 1,
            autoplay: 0,
            start: Math.floor(room.position || 0),
          },
          events: {
            onReady: ({ target }: { target: Player }) => {
              clearTimeout(timer)
              if (!alive) return
              player.current = target
              volume(target, latest.current)
              setLoaded(true)
            },
            onStateChange: ({ data }: { data: number }) => {
              if (!alive) return
              if (data === 1) {
                setWaiting(false)
                report('playing')
              } else if (data === 2 && latest.current.phase === 'playing') report('paused')
              else if (data === 0) report('ended')
            },
            onAutoplayBlocked: () => report('blocked'),
            onError: () => report('failed'),
          },
        })
      })
      .catch(() => report('failed'))
    const progress = setInterval(() => {
      const p = player.current
      if (p && p.getPlayerState() === 1) report('position', p.getCurrentTime())
    }, 15000)
    return () => {
      alive = false
      clearInterval(progress)
      clearTimeout(timer)
      player.current = undefined
      instance?.destroy()
    }
  }, [attempt, turn, send])
  useEffect(() => {
    const p = player.current
    if (!loaded || !p) return
    if (room.phase === 'paused') p.pauseVideo()
    if (room.phase === 'loading') {
      p.playVideo()
      const timer = setTimeout(() => {
        if (p.getPlayerState() !== 1)
          send({ type: 'player', turn, attempt, status: 'blocked' }).catch(() => {})
      }, 13000)
      return () => clearTimeout(timer)
    }
  }, [room.phase, loaded, turn, attempt, send])
  useEffect(() => {
    if (player.current) volume(player.current, room)
  }, [room.volume, room.muted])
  useEffect(() => {
    if (!online) {
      wasOffline.current = true
      return
    }
    if (wasOffline.current && player.current) {
      wasOffline.current = false
      const state = player.current.getPlayerState()
      const status =
        missedEnd.current || state === 0 ? 'ended' : state === 1 ? 'playing' : state === 2 ? 'paused' : null
      if (status)
        send({ type: 'player', turn, attempt, status })
          .then(() => {
            missedEnd.current = false
          })
          .catch(() => {})
    }
  }, [online, send, attempt, turn])
  return (
    <div className="video-wrap">
      <div className="player" ref={node} />
      {(room.phase === 'blocked' || waiting) && (
        <button disabled={!loaded} className="btn primary" onClick={() => player.current?.playVideo()}>
          {waiting ? 'Resume here' : 'Tap to play on this screen'}
        </button>
      )}
    </div>
  )
}
