import { useCallback, useEffect, useRef, useState } from 'react'
import type { Room, Action } from '../shared/types'
import { api, ApiError } from './api'

export type Send = (action: Action) => Promise<void>
export type Run = (action: Action) => void
export function uid() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, '0')).join(
    '',
  )
}
function tabId() {
  try {
    const tab = sessionStorage.getItem('pk:tab') || uid()
    sessionStorage.setItem('pk:tab', tab)
    return tab
  } catch {
    return uid()
  }
}
type Pending = { finish: (error?: string) => void }
export function useRoom(code: string, display: boolean) {
  const [room, setRoom] = useState<Room>()
  const [online, setOnline] = useState(false)
  const [closed, setClosed] = useState('')
  const [pair, setPair] = useState('')
  const [delay, setDelay] = useState(false)
  const socket = useRef<WebSocket | null>(null)
  const pending = useRef(new Map<string, Pending>())
  const send = useCallback<Send>(async (action) => {
    const ws = socket.current
    if (ws?.readyState !== WebSocket.OPEN) throw Error('Reconnecting. Please try again in a moment.')
    const requestId = String(action.requestId || uid())
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => finish('Still waiting for confirmation. Check the queue before trying again.'),
        20000,
      )
      function finish(error?: string) {
        clearTimeout(timer)
        pending.current.delete(requestId)
        if (error) reject(Error(error))
        else resolve()
      }
      pending.current.set(requestId, { finish })
      ws.send(JSON.stringify({ ...action, requestId }))
    })
  }, [])
  useEffect(() => {
    let stopped = false,
      attempt = 0,
      retry: ReturnType<typeof setTimeout>
    const tab = tabId()
    const url = new URL('/ws/' + code, location.href)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    url.searchParams.set('tab', tab)
    if (display) url.searchParams.set('display', 'true')
    function connect() {
      if (stopped) return
      const ws = new WebSocket(url)
      socket.current = ws
      const timeout = setTimeout(() => ws.close(), 12000)
      ws.onmessage = ({ data }) => {
        if (stopped || socket.current !== ws) return
        const message = JSON.parse(data)
        if (message.type === 'state') {
          clearTimeout(timeout)
          setOnline(true)
          setDelay(false)
          setRoom(message.room)
          attempt = 0
        } else if (message.type === 'closed') {
          stopped = true
          setClosed(message.error || 'The party has ended.')
          ws.close()
        } else if (message.type === 'pair') setPair(message.token)
        else if (message.requestId) pending.current.get(message.requestId)?.finish(message.error)
      }
      ws.onclose = async (event) => {
        clearTimeout(timeout)
        if (socket.current !== ws) return
        setOnline(false)
        for (const job of pending.current.values())
          job.finish('Disconnected. Check your queue after reconnecting.')
        if (stopped) return
        if (event.code === 4001) {
          setClosed(event.reason || 'The party ended.')
          return
        }
        attempt++
        if (attempt > 1) {
          setDelay(true)
          try {
            const { joined } = await api('rooms/' + code)
            if (!joined) {
              setClosed('Please join this party again.')
              return
            }
          } catch (error) {
            if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
              setClosed(error.message)
              return
            }
          }
        }
        if (stopped || socket.current !== ws) return
        retry = setTimeout(connect, Math.min(8000, 400 * 2 ** attempt))
      }
    }
    connect()
    const restore = () => {
      if (socket.current?.readyState === WebSocket.CLOSED) {
        clearTimeout(retry)
        connect()
      }
    }
    window.addEventListener('online', restore)
    window.addEventListener('pageshow', restore)
    return () => {
      stopped = true
      clearTimeout(retry)
      window.removeEventListener('online', restore)
      window.removeEventListener('pageshow', restore)
      socket.current?.close()
    }
  }, [code, display])
  return { room, online, closed, pair, setPair, delay, send }
}
