import type { Action, Entry, Person, Room, Settings, Video } from '../shared/types'

export class RoomError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message)
  }
}
export function check(ok: unknown, reason: string, status = 400): asserts ok {
  if (!ok) throw new RoomError(reason, status)
}
export function cleanName(value: unknown, fallback = '', limit = 32) {
  const name =
    typeof value === 'string'
      ? value
          .normalize('NFC')
          .replace(/[\x00-\x1F\x7F\u202A-\u202E\u2066-\u2069]/g, '')
          .trim()
          .replace(/\s+/g, ' ')
      : ''
  check(name.length <= limit, 'Please choose a shorter name.')
  check(name || fallback, 'Please enter a name.')
  return name || fallback
}

export type Role = 'original' | 'remote' | 'guest'
export type Actor = { id: string; role: Role; display: boolean }
export interface Party {
  id: string
  code: string
  name: string
  solo: boolean
  rev: number
  updated: number
  people: Person[]
  settings: Settings
  // waiting is always stored in acceptance order. The projected queue can change.
  waiting: Entry[]
  pending: Entry[]
  line: string[]
  next?: string
  notices: Record<string, string>
  current: Entry | null
  phase: Room['phase']
  deadline: number | null
  remaining: number
  turn: number
  attempt: number
  started: boolean
  volume: number
  muted: boolean
  position: number
}
export function createParty(
  code: string,
  solo: boolean,
  name: unknown,
  hostName: unknown,
  now: number,
): Party {
  return {
    id: crypto.randomUUID(),
    code,
    solo,
    name: cleanName(name, solo ? 'Sing on this device' : 'Karaoke night', 56),
    rev: 1,
    updated: now,
    people: [{ id: crypto.randomUUID(), name: cleanName(hostName, solo ? 'Me' : 'Host'), online: false }],
    settings: { mode: 'open', cap: 2, fair: true, locked: false, auto: true },
    waiting: [],
    pending: [],
    line: [],
    notices: {},
    current: null,
    phase: 'idle',
    deadline: null,
    remaining: 0,
    turn: 0,
    attempt: 0,
    started: false,
    volume: 100,
    muted: false,
    position: 0,
  }
}

export function addPerson(s: Party, value: unknown, guest = true) {
  const name = cleanName(value)
  check(s.people.length < 100, 'This party is full.')
  const person = { id: crypto.randomUUID(), name, online: false, guest }
  s.people.push(person)
  return person
}

// The current singer rejoins at the back only after their performance finishes.
function syncLine(s: Party, rebuild = false) {
  const waiting = new Set(s.waiting.map((e) => e.singer))
  waiting.delete(s.current?.singer ?? '')
  if (!s.settings.fair || rebuild) s.line = []
  s.line = s.line.filter((id) => waiting.delete(id)).concat([...waiting])
}

export function projectedQueue(s: Party): Entry[] {
  const songs = [...s.waiting]
  const pin = songs.findIndex((e) => e.id === s.next)
  if (!s.settings.fair) {
    if (pin > 0) songs.unshift(...songs.splice(pin, 1))
    return songs
  }
  const result: Entry[] = []
  const line = [...s.line]
  if (s.current && songs.some((e) => e.singer === s.current!.singer)) line.push(s.current.singer)
  if (pin >= 0) {
    const [entry] = songs.splice(pin, 1)
    result.push(entry)
    const singer = line.indexOf(entry.singer)
    if (singer >= 0) line.push(...line.splice(singer, 1))
  }
  const groups = new Map<string, Entry[]>()
  for (const song of songs) {
    const group = groups.get(song.singer) ?? []
    group.push(song)
    groups.set(song.singer, group)
  }
  while (line.length) {
    const id = line.shift()!
    const group = groups.get(id)
    if (group?.length) result.push(group.shift()!)
    if (group?.length) line.push(id)
  }
  return result
}

function removeWaiting(s: Party, id: string) {
  if (s.next === id) delete s.next
  s.waiting = s.waiting.filter((e) => e.id !== id)
  syncLine(s)
}

function begin(s: Party) {
  // A pending replacement belongs only to the failed attempt it was requested for.
  s.pending = s.pending.filter((e) => !e.replacement)
  s.phase = 'loading'
  s.deadline = null
  s.remaining = 0
  s.attempt++
  s.started = false
  s.position = 0
}

function announce(s: Party, now: number, online: boolean, play = false) {
  s.turn++
  s.attempt = 0
  s.position = 0
  s.started = false
  s.remaining = 5000
  s.phase = online && s.settings.auto ? 'intro' : 'held'
  s.deadline = s.phase === 'intro' ? now + s.remaining : null
  if (play && online) begin(s)
}

function advance(s: Party, now: number, online: boolean, pass = false, play = false) {
  const old = s.current
  s.current = null
  s.pending = s.pending.filter((e) => !e.replacement)
  syncLine(s)
  const next = projectedQueue(s)[0]
  if (pass && old) {
    check(next, 'There is no other song to pass to.')
    s.waiting.push(old)
  }
  if (next) {
    s.current = next
    removeWaiting(s, next.id)
    announce(s, now, online, play)
  } else {
    s.phase = 'idle'
    s.remaining = s.position = 0
    s.deadline = null
    s.started = false
  }
}

export function freeze(s: Party, now: number) {
  if (s.phase === 'intro' && s.deadline !== null) {
    s.remaining = Math.max(0, s.deadline - now)
    s.deadline = null
    s.phase = 'held'
  }
}

export function removeGuest(s: Party, id: string, now: number, online: boolean) {
  check(
    s.people.some((p) => p.id === id && p.guest),
    'Guest no longer here.',
    404,
  )
  s.people = s.people.filter((p) => p.id !== id)
  delete s.notices[id]
  s.waiting = s.waiting.filter((e) => e.singer !== id)
  s.pending = s.pending.filter((e) => e.singer !== id)
  if (!s.waiting.some((e) => e.id === s.next)) delete s.next
  syncLine(s)
  if (s.current?.singer === id) advance(s, now, online)
}

function settings(s: Party, payload: unknown, now: number) {
  check(payload && typeof payload === 'object', 'Invalid settings.')
  const update = payload as Partial<Settings>
  const next = { ...s.settings }
  if ('mode' in update) {
    check(update.mode && ['open', 'review', 'approve', 'book'].includes(update.mode), 'Invalid request mode.')
    next.mode = update.mode
  }
  if ('cap' in update) {
    check(
      typeof update.cap === 'number' && Number.isInteger(update.cap) && update.cap >= 1 && update.cap <= 99,
      'Choose a limit from 1 to 99.',
    )
    next.cap = update.cap
  }
  for (const key of ['auto', 'fair', 'locked'] as const) {
    if (!(key in update)) continue
    check(typeof update[key] === 'boolean', 'Invalid settings.')
    next[key] = update[key]
  }
  const rebuild = next.fair !== s.settings.fair
  s.settings = next
  if (rebuild) syncLine(s, true)
  if (!next.auto) freeze(s, now)
  if (next.mode === 'book') {
    s.pending = s.pending.filter((e) => {
      if (e.video.published) return true
      s.notices[e.singer] = 'This party now takes songbook requests only. Please choose a songbook version.'
      return false
    })
  }
}

function accept(s: Party, item: Entry, now: number, online: boolean, play = false) {
  if (item.replacement) {
    check(s.phase === 'failed' && s.current?.singer === item.singer, 'This turn has changed.', 409)
    s.pending = s.pending.filter((e) => !e.replacement)
    s.current = { ...item, replacement: undefined }
    announce(s, now, online, play)
  } else {
    s.waiting.push(item)
    syncLine(s)
    if (!s.current) advance(s, now, online, false, play)
  }
  return item
}

// Reject invalid requests before spending metadata quota. Re-run all these
// checks after lookup, since locks, guest access and queue slots can change.
export function checkRequest(s: Party, a: Pick<Actor, 'id' | 'role'>, cmd: Action) {
  const host = a.role !== 'guest'
  const replace = cmd.type === 'replace'
  const mine = s.people.find((p) => p.id === a.id)
  check(mine, 'Session expired.', 403)
  check(
    host || (!cmd.name && (!cmd.singer || cmd.singer === a.id)),
    'You can only request for yourself.',
    403,
  )
  check(host || !mine.restricted, 'The host has paused your requests.', 403)
  check(host || !s.settings.locked, 'Requests are locked.', 409)
  if (replace) {
    check(
      s.current && s.turn === cmd.turn && s.attempt === cmd.attempt && s.phase === 'failed',
      'This turn has changed.',
      409,
    )
    check(host || s.current.singer === a.id, 'Only this singer can replace their song.', 403)
    check(host || !s.pending.some((e) => e.replacement), 'Your replacement is already awaiting review.')
  }
  const waiting = [...s.waiting, ...s.pending]
  check(replace || waiting.length < 250, 'The queue is full.')
  check(
    host || replace || waiting.filter((e) => e.singer === mine.id).length < s.settings.cap,
    'You have reached the waiting song limit.',
    409,
  )
  return { mine, host, replace }
}

function request(s: Party, a: Actor, cmd: Action, now: number, online: boolean, video?: Video) {
  const { mine, host, replace } = checkRequest(s, a, cmd)
  check(
    video && video.id === cmd.videoId && video.available !== false,
    'This version is unavailable. Choose another one.',
  )
  check(host || s.settings.mode !== 'book' || video.published, 'Choose a published songbook version.', 409)
  // Duplicate prompts must not disclose another singer's private pending request.
  const duplicate =
    s.current?.video.id === video.id ||
    s.waiting.some((e) => e.video.id === video.id) ||
    s.pending.some((e) => (host || e.singer === mine.id) && e.video.id === video.id)
  check(cmd.allowDuplicate === true || !duplicate, 'Already in the queue.', 409)
  let person = mine
  if (replace) person = s.people.find((p) => p.id === s.current!.singer)!
  else if (host && cmd.singer) {
    const target = s.people.find((p) => p.id === cmd.singer)
    check(target, 'This singer has left.')
    person = target
  } else if (host && cmd.name) {
    const name = cleanName(cmd.name)
    person = s.people.find((p) => p.name.toLowerCase() === name.toLowerCase()) ?? addPerson(s, name, false)
  }
  // Keep discovery-only fields out of every queue broadcast.
  const { aliases: _aliases, tags: _tags, ...version } = video
  const entry: Entry = { id: crypto.randomUUID(), name: person.name, singer: person.id, video: version }
  if (replace) entry.replacement = true
  delete s.notices[person.id]
  if (!host && (s.settings.mode === 'approve' || (s.settings.mode === 'review' && !video.published))) {
    s.pending.push(entry)
    return
  }
  return accept(s, entry, now, online, host && cmd.play === true)
}

// Runs on a disposable copy. Only successful commands are committed by the room.
export function command(
  s: Party,
  a: Actor,
  cmd: Action,
  now: number,
  online: boolean,
  video?: Video,
): Entry | undefined {
  const host = a.role !== 'guest'
  check(
    s.people.some((p) => p.id === a.id),
    'Session expired.',
    403,
  )
  const waiting = s.waiting.find((e) => e.id === cmd.id)
  const pending = s.pending.find((e) => e.id === cmd.id)
  const item = waiting ?? pending
  if (cmd.type === 'request' || cmd.type === 'replace') return request(s, a, cmd, now, online, video)
  if (cmd.type === 'withdraw') {
    check(item && (host || item.singer === a.id), 'You cannot remove this request.', 403)
    if (waiting) removeWaiting(s, waiting.id)
    else s.pending = s.pending.filter((e) => e !== pending)
    return
  }
  check(host, 'Only the host can do that.', 403)
  switch (cmd.type) {
    case 'settings':
      settings(s, cmd.settings, now)
      return
    case 'approve':
    case 'decline':
      check(pending, 'This request has already been handled.', 409)
      s.pending = s.pending.filter((e) => e !== pending)
      if (cmd.type === 'approve') {
        delete s.notices[pending.singer]
        return accept(s, pending, now, online)
      }
      s.notices[pending.singer] = 'Your request was declined. Try another song.'
      return
    case 'next':
      check(waiting, 'That song is no longer waiting.')
      s.next = waiting.id
      return
    case 'pass':
      check(waiting, 'That song is no longer waiting.')
      removeWaiting(s, waiting.id)
      s.waiting.push(waiting)
      s.line = s.line.filter((id) => id !== waiting.singer)
      syncLine(s)
      return
    case 'restrict': {
      const guest = s.people.find((p) => p.guest && p.id === cmd.id)
      check(guest, 'Guest no longer here.')
      guest.restricted = !guest.restricted
      return
    }
    case 'remove':
      check(typeof cmd.id === 'string', 'Missing guest.')
      removeGuest(s, cmd.id, now, online)
      return
    case 'volume':
      check(online, 'Reconnect the stage.')
      check(
        typeof cmd.volume === 'number' &&
          Number.isInteger(cmd.volume) &&
          cmd.volume >= 0 &&
          cmd.volume <= 100 &&
          typeof cmd.muted === 'boolean',
        'Invalid volume.',
      )
      s.volume = cmd.volume
      s.muted = cmd.muted
      return
  }
  check(s.current && cmd.turn === s.turn && cmd.attempt === s.attempt, 'The turn has changed.', 409)
  check(online, 'Reconnect the stage first.', 409)
  switch (cmd.type) {
    case 'due':
      check(a.display, 'Only the stage can start the timer.', 403)
      check(
        s.phase === 'intro' && s.deadline !== null && cmd.deadline === s.deadline && now >= s.deadline,
        'This countdown is no longer due.',
        409,
      )
      begin(s)
      return
    case 'start':
    case 'resume':
      if (s.phase === 'held' && cmd.type === 'resume' && s.settings.auto && s.remaining > 0) {
        s.phase = 'intro'
        s.deadline = now + s.remaining
      } else if (
        s.phase === 'blocked' ||
        s.phase === 'paused' ||
        (s.phase === 'playing' && a.display && cmd.type === 'resume')
      )
        s.phase = 'loading'
      else {
        check(['intro', 'held', 'failed'].includes(s.phase), 'Playback already started.', 409)
        begin(s)
      }
      return
    case 'pause':
      if (s.phase === 'intro') {
        check(cmd.deadline === undefined || cmd.deadline === s.deadline, 'The countdown has changed.', 409)
        freeze(s, now)
      } else {
        check(s.phase === 'playing', 'The song is not playing.', 409)
        s.phase = 'paused'
      }
      return
    case 'restart':
      check(s.attempt > 0, 'Start this turn first.', 409)
      begin(s)
      return
    case 'passTurn':
    case 'skip':
      advance(s, now, online, cmd.type === 'passTurn')
      return
    case 'player':
      check(a.display, 'Only the active stage can report playback.', 403)
      check(s.attempt > 0 && !['intro', 'held', 'failed'].includes(s.phase), 'Playback has not started.', 409)
      if (cmd.status === 'ended') {
        check(s.started && (s.phase === 'playing' || s.phase === 'paused'), 'Playback has not started.', 409)
        advance(s, now, online)
      } else if (cmd.status === 'position') {
        check(
          s.started && typeof cmd.position === 'number' && Number.isFinite(cmd.position) && cmd.position >= 0,
          'Invalid position.',
        )
        s.position = cmd.position
      } else if (cmd.status === 'playing') {
        check(s.phase !== 'failed', 'Choose another version.')
        s.phase = 'playing'
        s.started = true
      } else if (cmd.status === 'paused') {
        check(s.started && s.phase !== 'failed', 'Playback has not started.')
        s.phase = 'paused'
      } else if (cmd.status === 'blocked' || cmd.status === 'failed') s.phase = cmd.status
      else throw new RoomError('Unknown player state.')
      return
    default:
      throw new RoomError('Unknown room action.')
  }
}
