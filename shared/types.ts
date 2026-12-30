export interface Video {
  id: string // exact YouTube video ID
  title: string
  youtubeTitle?: string
  artist?: string
  channel?: string
  duration?: number // seconds
  thumbnail?: string
  available?: boolean
  published?: boolean
  ref?: string // opaque browser favorite reference
  aliases?: string[]
  tags?: string[]
  songId?: string
}
export type Mode = 'open' | 'review' | 'approve' | 'book'
export interface Settings {
  mode: Mode
  locked: boolean
  cap: number
  fair: boolean
  auto: boolean
}
export interface Entry {
  replacement?: boolean
  id: string
  singer: string
  name: string
  video: Video
}
export interface Person {
  guest?: boolean
  id: string
  name: string
  online: boolean
  restricted?: boolean
}
export interface Room {
  original?: boolean
  paired?: boolean
  position?: number
  id: string
  code: string
  solo: boolean
  name: string
  rev: number
  me: Person
  host: boolean
  display: boolean
  stageOnline: boolean
  people: Person[]
  settings: Settings
  queue: Entry[]
  pending: Entry[]
  current: Entry | null
  phase: 'idle' | 'intro' | 'held' | 'loading' | 'blocked' | 'playing' | 'paused' | 'failed'
  turn: number
  attempt: number
  deadline: number | null
  remaining: number
  serverTime: number
  volume: number
  muted: boolean
  pairRequest?: string
  notice?: string
}
export type Action = { type: string; [key: string]: unknown }
export interface Lobby {
  stageOnline?: boolean
  id: string
  code: string
  name: string
  count: number
  queued: number
  updated: number
}
