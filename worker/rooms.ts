import type { Action, Entry, Lobby, Room, Video } from '../shared/types'
import type { Env } from './env'
import {
  access,
  body,
  canHost,
  cookie,
  DAY,
  failure,
  isAdmin,
  json,
  setCookie,
  throttle,
  token,
} from './access'
import {
  addPerson,
  check,
  checkRequest,
  command,
  createParty,
  freeze,
  projectedQueue,
  removeGuest,
  RoomError,
  type Party,
  type Role,
} from './engine'
import { lookup, recordAccepted } from './catalog'
import { CatalogError, validId } from './youtube'

export { isAdmin }

const CODE = /^[A-Z2-9]{6}$/
const codeForRoom = () =>
  Array.from(
    crypto.getRandomValues(new Uint8Array(6)),
    (n) => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[n % 31],
  ).join('')
const roomStub = (env: Env, code: string) => env.ROOMS.get(env.ROOMS.idFromName('lobby/' + code))
const roomCookie = (code: string) => 'room_' + code
const PAIR_TIME = 5 * 60_000

export async function canSearch(req: Request, env: Env, code: string) {
  if (await isAdmin(req, env)) return true
  if (!CODE.test(code) || !cookie(req, roomCookie(code))) return false
  const response = await roomStub(env, code).fetch('https://internal/member', {
    headers: { Cookie: req.headers.get('Cookie') || '' },
  })
  if (!response.ok) return false
  // Do not share one small search budget across an entire party on Wi-Fi.
  const { id } = await response.json<{ id: string }>()
  await throttle(req, env, 'search/' + id, 60)
  return true
}

export async function rooms(req: Request, env: Env): Promise<Response | null> {
  const url = new URL(req.url),
    path = url.pathname
  if (!/^\/(?:api\/(?:access|(?:admin\/)?rooms)|ws)(?:\/|$)/.test(path)) return null
  try {
    const ws = path.startsWith('/ws/')
    const origin = req.headers.get('Origin')
    check(
      origin === url.origin || (!ws && !origin && req.method === 'GET'),
      'Cross-site request denied.',
      403,
    )
    if (path.startsWith('/api/access')) return await access(req, env)
    const admin = path.startsWith('/api/admin/')
    if (admin) check(await isAdmin(req, env), 'Administrator access required.', 401)
    if (path === '/api/admin/rooms' && req.method === 'GET') {
      const rows = await env.DB.prepare(
        `SELECT id,code,name,count,queued,updated,stageOnline FROM lobby_index
        WHERE closed=0 AND updated > ? ORDER BY updated DESC LIMIT 500`,
      )
        .bind(Date.now() - DAY)
        .all<Omit<Lobby, 'stageOnline'> & { stageOnline: number }>()
      return json({ rooms: rows.results.map((row) => ({ ...row, stageOnline: !!row.stageOnline })) })
    }
    if (path === '/api/rooms' && req.method === 'POST') {
      check(await canHost(req, env), 'Host access required.', 401)
      await throttle(req, env, 'create', 15, 3600_000)
      const params = await body(req)
      for (let i = 0; i < 5; i++) {
        const code = codeForRoom()
        const result = await roomStub(env, code).fetch(url.origin + '/create', {
          method: 'POST',
          body: JSON.stringify({ ...params, code }),
        })
        if (result.status !== 409) return result
      }
      throw new RoomError('Unable to reserve a code. Please try again.', 503)
    }
    const match =
      /^\/(?:ws|api\/(?:admin\/)?rooms)\/([A-Z2-9]{6})(?:\/(join|pair|guests\/[\da-f-]{36}))?$/.exec(path)
    check(match, 'Check the room code and try again.', 404)
    if (match[2]) {
      check(
        admin ? match[2].startsWith('guests/') : !ws && !match[2].startsWith('guests/'),
        'Unknown room action.',
        404,
      )
    }
    if (ws) {
      check(
        req.headers.get('Upgrade')?.toLowerCase() === 'websocket' && req.method === 'GET',
        'Expected a WebSocket.',
        426,
      )
      check(cookie(req, roomCookie(match[1])), 'Please join again.', 401)
    } else if (!admin && !match[2] && !cookie(req, roomCookie(match[1]))) {
      await throttle(req, env, 'lookup', 120)
    } else if (!admin && req.method === 'POST') {
      await throttle(req, env, 'join', 60)
    }
    return await roomStub(env, match[1]).fetch(req)
  } catch (error) {
    return failure(error)
  }
}

type Member = { id: string; role: Role }
type Session = Party & {
  members: Record<string, Member>
  pairing?: { secret?: string; expires: number; claim?: string; id?: string }
  stage?: { tab: string; connection?: string }
}
type Connection = { key: string; tab: string; id: string; since: number; count: number }
type IndexWrite = Lobby & { revision: number; closed: boolean; stageOnline: boolean }
type Job = { key: string; json: string }
const attachment = (ws: WebSocket) => ws.deserializeAttachment() as Connection
function member(s: Session, key?: string) {
  if (key && Object.hasOwn(s.members, key)) return s.members[key]
}
function send(ws: WebSocket, value: unknown) {
  try {
    ws.send(JSON.stringify(value))
  } catch {
    /* already closing */
  }
}
function disconnect(ws: WebSocket, reason: string) {
  send(ws, { type: 'closed', error: reason })
  try {
    ws.close(4001, reason)
  } catch {
    /* already closed */
  }
}

export function roomView(
  s: Session,
  actor: Member,
  display: boolean,
  online: Set<string>,
  now: number,
): Room {
  const host = actor.role !== 'guest',
    original = actor.role === 'original'
  const people = s.people.map((p) => ({ ...p, online: online.has(p.id) }))
  return {
    id: s.id,
    code: s.code,
    solo: s.solo,
    name: s.name,
    rev: s.rev,
    serverTime: now,
    host,
    original,
    display,
    stageOnline: Boolean(s.stage?.connection),
    me: people.find((p) => p.id === actor.id)!,
    people: host ? people : [],
    settings: s.settings,
    current: s.current,
    queue: projectedQueue(s),
    pending: host ? s.pending : s.pending.filter((e) => e.singer === actor.id),
    phase: s.phase,
    turn: s.turn,
    attempt: s.attempt,
    deadline: s.deadline,
    remaining: s.remaining,
    volume: s.volume,
    muted: s.muted,
    position: s.position,
    pairRequest: original && s.pairing && s.pairing.expires > now ? s.pairing.id : undefined,
    paired: original ? Object.values(s.members).some((m) => m.role === 'remote') : undefined,
    notice: s.notices[actor.id],
  }
}

// All mutations read a fresh copy and commit synchronously. No external calls
// between those two steps, including when catalog validation took several seconds.
export class RoomDO implements DurableObject {
  private readonly sql: SqlStorage
  private reporting?: Promise<void>
  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: Env,
  ) {
    this.sql = ctx.storage.sql
    if (!ctx.id.name?.startsWith('limits/')) {
      this.sql.exec(`CREATE TABLE IF NOT EXISTS session (id INTEGER PRIMARY KEY, json TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS processed (id TEXT PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS reports (key TEXT PRIMARY KEY, json TEXT NOT NULL);`)
    }
  }

  private read() {
    const row = this.sql.exec<{ json: string }>('SELECT json FROM session WHERE id=1').toArray()[0]
    return row ? (JSON.parse(row.json) as Session) : null
  }

  private active() {
    const s = this.read()
    check(s, 'This party has ended or the code is incorrect.', 404)
    return s
  }

  private connections(except?: WebSocket) {
    return this.ctx.getWebSockets().filter((ws) => ws !== except && ws.readyState === 1)
  }

  private broadcast(s: Session, except?: WebSocket) {
    const sockets = this.connections(except).map((ws) => ({ ws, conn: attachment(ws) }))
    const online = new Set<string>()
    for (const { conn } of sockets) {
      const actor = member(s, conn.key)
      if (actor) online.add(actor.id)
    }
    for (const { ws, conn } of sockets) {
      const actor = member(s, conn.key)
      if (!actor) {
        disconnect(ws, 'You were removed from this party.')
        continue
      }
      const room = roomView(s, actor, conn.id === s.stage?.connection, online, Date.now())
      send(ws, { type: 'state', room })
    }
  }

  private save(
    s: Session,
    options: {
      closed?: boolean
      accepted?: Entry
      nonce?: string
      except?: WebSocket
      positionOnly?: boolean
    } = {},
  ) {
    for (const [key, actor] of Object.entries(s.members)) {
      if (!s.people.some((p) => p.id === actor.id)) delete s.members[key]
    }
    s.rev++
    s.updated = Date.now()
    const { accepted, nonce, closed = false, positionOnly } = options
    const registry = !s.solo && !positionOnly
    const job: IndexWrite = {
      id: s.id,
      name: closed ? '' : s.name,
      code: s.code,
      count: s.people.filter((p) => p.guest).length,
      stageOnline: !!s.stage?.connection,
      queued: s.waiting.length + s.pending.length,
      updated: s.updated,
      revision: s.rev,
      closed,
    }
    this.ctx.storage.transactionSync(() => {
      if (closed) {
        this.sql.exec('DELETE FROM session')
        this.sql.exec('DELETE FROM processed')
      } else {
        this.sql.exec('INSERT OR REPLACE INTO session VALUES(1, ?)', JSON.stringify(s))
        if (nonce) this.sql.exec('INSERT INTO processed VALUES(?)', nonce)
      }
      if (accepted)
        this.sql.exec(
          'INSERT INTO reports VALUES(?,?)',
          accepted.id,
          JSON.stringify({
            video: {
              id: accepted.video.id,
              songId: accepted.video.songId,
              published: accepted.video.published,
            },
            at: s.updated,
          }),
        )
      if (registry) this.sql.exec("INSERT OR REPLACE INTO reports VALUES('index',?)", JSON.stringify(job))
    })
    const pending = this.hasReports()
    // Keep a durable retry alarm even if a deploy interrupts waitUntil.
    this.ctx.waitUntil(this.ctx.storage.setAlarm(s.updated + (pending || closed ? 30_000 : DAY)))
    if (closed) {
      for (const ws of this.connections()) disconnect(ws, 'The party has ended.')
    } else if (!positionOnly) this.broadcast(s, options.except)
    if (pending) this.ctx.waitUntil(this.flush())
  }

  private hasReports() {
    return this.sql.exec('SELECT 1 FROM reports LIMIT 1').toArray().length > 0
  }

  private flush() {
    if (this.reporting) return this.reporting
    this.reporting = this.sendReports()
      .catch(() => {
        // Leave the failing row intact. The alarm will retry, independently of playback.
        console.warn('Karaoke reports delayed. Retrying.')
      })
      .finally(() => {
        this.reporting = undefined
      })
    return this.reporting
  }

  private async sendReports() {
    for (let batch = 0; batch < 4; batch++) {
      const jobs = this.sql.exec<Job>('SELECT key,json FROM reports ORDER BY rowid LIMIT 10').toArray()
      if (!jobs.length) break
      for (const row of jobs) {
        if (row.key === 'index') {
          const data = JSON.parse(row.json) as IndexWrite
          await this.env.DB.prepare(
            `INSERT INTO lobby_index (id,code,name,count,queued,updated,revision,closed,stageOnline)
            VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
              stageOnline=excluded.stageOnline,name=excluded.name,count=excluded.count,queued=excluded.queued,updated=excluded.updated,
              revision=excluded.revision,closed=excluded.closed WHERE excluded.revision>lobby_index.revision`,
          )
            .bind(
              data.id,
              data.code,
              data.name,
              data.count,
              data.queued,
              data.updated,
              data.revision,
              +data.closed,
              +data.stageOnline,
            )
            .run()
        } else {
          const { video, at } = JSON.parse(row.json) as { video: Video; at: number }
          await recordAccepted(this.env, row.key, video, at)
        }
        // A more recent index update may have arrived during the D1 write.
        this.sql.exec('DELETE FROM reports WHERE key=? AND json=?', row.key, row.json)
      }
    }
  }

  async alarm() {
    const limit = this.ctx.storage.kv.get<number>('reset')
    if (limit !== undefined) {
      if (Date.now() >= limit) await this.ctx.storage.deleteAll()
      else await this.ctx.storage.setAlarm(limit)
      return
    }
    const s = this.read()
    if (s && s.updated + DAY <= Date.now()) {
      if (s.current && this.connections().length) this.save(s)
      else this.save(s, { closed: true })
    }
    await this.flush()
    const latest = this.read()
    if (this.hasReports()) await this.ctx.storage.setAlarm(Date.now() + 60_000)
    else if (latest) await this.ctx.storage.setAlarm(latest.updated + DAY)
    else await this.ctx.storage.deleteAll()
  }

  async fetch(req: Request) {
    try {
      const url = new URL(req.url)
      if (url.pathname === '/limit') {
        const { windowMs, limit } = await req.json<{ windowMs: number; limit: number }>()
        const kv = this.ctx.storage.kv,
          now = Date.now()
        if ((kv.get<number>('reset') || 0) <= now) {
          kv.put('reset', now + windowMs)
          kv.put('uses', 0)
          this.ctx.waitUntil(this.ctx.storage.setAlarm(now + windowMs))
        }
        const uses = (kv.get<number>('uses') || 0) + 1
        check(uses <= limit, 'Too many attempts.', 429)
        kv.put('uses', uses)
        return json({ ok: true })
      }
      const data = req.method === 'POST' ? await body(req) : {}
      const now = Date.now()
      if (url.pathname === '/create') {
        check(!this.read(), 'Room already in use.', 409)
        const party = createParty(String(data.code), data.solo === true, data.name, data.hostName, now)
        const key = token()
        this.save({ ...party, members: { [key]: { id: party.people[0].id, role: 'original' } } })
        return json({ code: party.code }, 200, setCookie(req, roomCookie(party.code), key))
      }

      const s = this.active()
      const key = cookie(req, roomCookie(s.code))
      const actor = member(s, key)
      if (url.pathname === '/member') return actor ? json({ id: actor.id }) : json({ ok: false }, 401)
      if (url.pathname.startsWith('/api/admin/')) return this.admin(s, url, req.method)
      if (url.pathname.startsWith('/ws/')) {
        check(actor && key, 'Please join the party again.', 401)
        return this.openSocket(s, actor, key, url)
      }
      const route = url.pathname.split('/')[4]
      check(!s.solo || actor, 'This is a private session.', 404)
      const destination = !actor
        ? undefined
        : actor.role === 'original'
          ? s.solo
            ? 'sing'
            : 'host'
          : actor.role === 'remote'
            ? 'remote'
            : 'party'
      if (!route && req.method === 'GET') return json({ name: s.name, joined: !!actor, destination })
      if (route === 'join' && req.method === 'POST') {
        if (actor) return json({ code: s.code, destination })
        const guest = addPerson(s, data.name)
        const session = token()
        s.members[session] = { id: guest.id, role: 'guest' }
        this.save(s)
        return json({ code: s.code }, 200, setCookie(req, roomCookie(s.code), session))
      }
      if (route === 'pair' && !s.solo) {
        if (req.method === 'GET' && actor?.role === 'remote') return json({ paired: true })
        check(actor?.role !== 'original', 'Open the private link on your phone.')
        const keyName = 'claim_' + s.code
        const claim = cookie(req, keyName)
        if (req.method === 'GET' && member(s, claim)?.role === 'remote') {
          return json({ paired: true }, 200, setCookie(req, roomCookie(s.code), claim!))
        }
        const pairing = s.pairing
        check(pairing && pairing.expires > now, 'Pairing expired. Ask the host for a new link.', 410)
        if (req.method === 'POST') {
          check(
            pairing.secret && data.token === pairing.secret,
            'That pairing link has expired or been used.',
            403,
          )
          delete pairing.secret
          pairing.claim = token()
          pairing.id = crypto.randomUUID()
          this.save(s)
          return json({ ok: true }, 200, setCookie(req, keyName, pairing.claim, pairing.expires - now))
        }
        check(req.method === 'GET' && claim && claim === pairing.claim, 'Pairing expired.', 410)
        return json({ paired: false })
      }
      throw new RoomError('Room action not found.', 404)
    } catch (error) {
      return failure(error)
    }
  }

  private admin(s: Session, url: URL, method: string) {
    check(!s.solo && url.searchParams.get('id') === s.id, 'This room has changed. Refresh the list.', 409)
    const guest = url.pathname.split('/')[6]
    if (method === 'GET' && !guest) {
      const connected = new Set(this.connections().map((ws) => member(s, attachment(ws).key)?.id))
      const people = s.people
        .filter((p) => p.guest)
        .map((p) => ({
          ...p,
          online: connected.has(p.id),
          waiting: [...s.waiting, ...s.pending].filter((e) => e.singer === p.id).length,
        }))
      return json({ people, stageOnline: !!s.stage?.connection })
    }
    check(method === 'DELETE', 'Unsupported method.', 405)
    if (guest) removeGuest(s, guest, Date.now(), !!s.stage?.connection)
    this.save(s, { closed: !guest })
    return json({ ok: true })
  }

  private openSocket(s: Session, actor: Member, key: string, url: URL) {
    const tabId = url.searchParams.get('tab') || crypto.randomUUID()
    check(/^[\w-]{1,96}$/.test(tabId), 'Invalid tab.')
    const active = this.connections()
    check(
      active.length < 160 && active.filter((ws) => attachment(ws).key === key).length < 8,
      'Too many open tabs.',
      429,
    )
    const pair = new WebSocketPair()
    const ws = pair[1]
    const conn: Connection = { key, tab: tabId, id: crypto.randomUUID(), since: Date.now(), count: 0 }
    this.ctx.acceptWebSocket(ws)
    ws.serializeAttachment(conn)
    if (s.stage?.connection && !active.some((socket) => attachment(socket).id === s.stage?.connection)) {
      delete s.stage.connection
      freeze(s, Date.now())
    }
    // A duplicate tab can share sessionStorage. It cannot evict the first tab.
    if (
      actor.role === 'original' &&
      url.searchParams.get('display') === 'true' &&
      (!s.stage || (s.stage.tab === tabId && !s.stage.connection))
    ) {
      if (!s.stage && s.current && s.settings.auto && s.phase === 'held') {
        s.phase = 'intro'
        s.deadline = Date.now() + s.remaining
      }
      s.stage = { tab: tabId, connection: conn.id }
    }
    this.save(s)
    return new Response(null, { status: 101, webSocket: pair[0] })
  }

  private seen(id: string) {
    return this.sql.exec('SELECT 1 FROM processed WHERE id=?', id).toArray().length > 0
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    let requestId: string | undefined
    try {
      const conn = attachment(ws)
      check(typeof message === 'string' && message.length <= 4096, 'Invalid message.')
      const now = Date.now()
      if (now - conn.since >= 10_000) {
        conn.since = now
        conn.count = 0
      }
      if (++conn.count > 80) {
        disconnect(ws, 'Too many commands. Try again soon.')
        return
      }
      ws.serializeAttachment(conn)
      let cmd: Action
      try {
        cmd = JSON.parse(message)
      } catch {
        throw new RoomError('Invalid message.')
      }
      check(cmd && typeof cmd.type === 'string', 'Invalid command.')
      if (typeof cmd.requestId === 'string') {
        check(/^[\w:-]{1,96}$/.test(cmd.requestId), 'Invalid request ID.')
        requestId = cmd.requestId
      }
      const ack = () => {
        if (requestId) send(ws, { type: 'ack', requestId })
      }
      let s = this.active()
      const sender = member(s, conn.key)
      check(sender, 'This session has expired.', 403)
      const nonce = requestId ? sender.id + ':' + requestId : undefined
      if (nonce && this.seen(nonce)) return ack()
      let video: Video | undefined
      const adding = cmd.type === 'request' || cmd.type === 'replace'
      if (adding) {
        check(nonce && validId(cmd.videoId), 'A request ID and a valid YouTube video are required.')
        checkRequest(s, sender, cmd)
        const bucket = 'requests/' + sender.id
        const quota = this.ctx.storage.kv.get<{ until: number; uses: number }>(bucket)
        const uses = quota && quota.until > now ? quota : { until: now + 60_000, uses: 0 }
        check(++uses.uses <= 30, 'Too many requests. Try again in a minute.', 429)
        this.ctx.storage.kv.put(bucket, uses)
        video = (await lookup(this.env, cmd.videoId)) ?? undefined
        s = this.active()
        if (this.seen(nonce)) return ack()
      }
      const actor = member(s, conn.key)
      check(actor && ws.readyState === 1, 'This session has expired.', 403)
      const display = s.stage?.connection === conn.id
      const original = actor.role === 'original'
      const at = Date.now()
      let accepted: Entry | undefined
      let pairToken: string | undefined
      switch (cmd.type) {
        case 'close':
          check(actor.role !== 'guest', 'Only a host can end the party.', 403)
          this.save(s, { closed: true })
          return
        case 'takeover':
          check(original, 'Only the original host can change the stage.', 403)
          if (display) return ack()
          s.stage = { tab: conn.tab, connection: conn.id }
          freeze(s, at)
          if (s.current && ['playing', 'paused', 'blocked', 'loading'].includes(s.phase)) {
            s.attempt++
            s.phase = 'paused'
            s.started = false
          }
          break
        case 'pair':
        case 'cancelPair':
        case 'confirmPair':
        case 'revokePair': {
          check(original && !s.solo, 'Pair on the original host device.', 403)
          const pending = s.pairing
          if (cmd.type === 'pair') {
            pairToken = token()
            s.pairing = { secret: pairToken, expires: at + PAIR_TIME }
            break
          }
          if (cmd.type === 'revokePair' || cmd.type === 'confirmPair') {
            for (const [key, user] of Object.entries(s.members))
              if (user.role === 'remote') delete s.members[key]
          }
          if (cmd.type === 'confirmPair') {
            check(
              pending && pending.claim && pending.id === cmd.id && pending.expires > at,
              'Pairing has expired.',
              410,
            )
            s.members[pending.claim] = { role: 'remote', id: s.people[0].id }
          }
          delete s.pairing
          break
        }
        default:
          accepted = command(s, { ...actor, display }, cmd, at, !!s.stage?.connection, video)
      }
      this.save(s, {
        accepted,
        nonce: adding ? nonce : undefined,
        positionOnly: cmd.type === 'player' && cmd.status === 'position',
      })
      if (pairToken) send(ws, { type: 'pair', token: pairToken })
      ack()
    } catch (error) {
      const reason =
        error instanceof RoomError || error instanceof CatalogError
          ? error.message
          : 'Unable to complete that action. Try again.'
      send(ws, { type: 'error', error: reason, requestId })
    }
  }

  webSocketClose(ws: WebSocket, code: number) {
    const s = this.read()
    const conn = attachment(ws)
    if (s && member(s, conn.key)) {
      if (s.stage?.connection === conn.id) {
        delete s.stage.connection
        freeze(s, Date.now())
      }
      this.save(s, { except: ws })
    }
    if (code !== 1006) {
      try {
        ws.close(1000, '')
      } catch {
        /* already closed */
      }
    }
  }

  webSocketError(ws: WebSocket) {
    this.webSocketClose(ws, 1006)
  }
}
