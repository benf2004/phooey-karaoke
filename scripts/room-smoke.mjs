// From the repository root, with a local Wrangler server and an empty
// YOUTUBE_API_KEY in .dev.vars: node --env-file=.dev.vars scripts/room-smoke.mjs [port]
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parseEnv } from 'node:util'
import { setTimeout as sleep } from 'node:timers/promises'
import WebSocket from 'ws'

const local = parseEnv(await readFile('.dev.vars', 'utf8'))
assert(
  !process.env.YOUTUBE_API_KEY && !local.YOUTUBE_API_KEY,
  'This test requires YouTube to be disabled locally.',
)
assert(local.HOST_KEY && local.ADMIN_KEY, 'Generate local keys before running the smoke test.')
const port = Number(process.argv[2] || 8787)
assert(Number.isInteger(port) && port > 0 && port < 65536, 'Use a local port number.')
const origin = 'http://127.0.0.1:' + port
const sockets = []
const jars = { laptop: {}, guest: {}, phone: {}, admin: {} }
const cookies = (who) =>
  Object.entries(jars[who])
    .map(([name, value]) => name + '=' + value)
    .join('; ')

async function api(who, path, data, expected = 200) {
  const method = data === 'DELETE' ? 'DELETE' : data === undefined ? 'GET' : 'POST'
  const response = await fetch(origin + '/api/' + path, {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
    headers: { origin, 'Content-Type': 'application/json', cookie: cookies(who) },
    body: method === 'POST' ? JSON.stringify(data) : undefined,
  })
  assert.equal(response.status, expected, method + ' ' + path + ' returned ' + response.status)
  for (const value of response.headers.getSetCookie()) {
    const [key, token] = value.split(';')[0].split('=')
    jars[who][key] = token
  }
  return response.json()
}

function open(who, code, tab = who) {
  const ws = new WebSocket(origin.replace('http:', 'ws:') + '/ws/' + code + '?display=true&tab=' + tab, {
    origin,
    headers: { cookie: cookies(who) },
    handshakeTimeout: 6000,
  })
  sockets.push(ws)
  const events = []
  let failed = false
  ws.on('message', (data) => events.push(JSON.parse(String(data))))
  ws.on('error', () => {
    failed = true
  })
  return {
    close: () => ws.close(),
    send: (action) => ws.send(JSON.stringify(action)),
    async next(type = 'state', test = () => true) {
      for (let i = 0; i < 300; i++) {
        assert(!failed, 'Local socket failed for ' + who)
        const index = events.findIndex((e) => e.type === type && test(e.room))
        if (index >= 0) return events.splice(index, 1)[0]
        await sleep(20)
      }
      throw new Error('Timed out waiting for ' + who + ' ' + type)
    },
  }
}

let cleanup
try {
  await api('laptop', 'access/host', { key: local.HOST_KEY })
  await api('admin', 'access/admin', { key: local.ADMIN_KEY })
  await api('laptop', 'admin/rooms', undefined, 401)
  const { code } = await api('laptop', 'rooms', { name: 'Smoke test', hostName: 'Host' })
  const roomPath = 'rooms/' + code
  const adminPath = 'admin/' + roomPath
  let laptop = open('laptop', code)
  const room = (await laptop.next()).room
  const instance = '?id=' + room.id
  cleanup = adminPath + instance
  assert(room.display && room.original)
  assert.equal((await api('laptop', roomPath)).destination, 'host')
  await api('guest', roomPath + '/join', { name: 'Singer' })
  const guest = open('guest', code)
  assert.equal((await api('guest', roomPath)).destination, 'party')
  assert.equal((await guest.next()).room.display, false)
  guest.send({ type: 'skip', turn: 0, attempt: 0 })
  await guest.next('error')

  laptop.send({ type: 'pair' })
  const { token } = await laptop.next('pair')
  await api('phone', roomPath + '/pair', { token })
  await api('phone', roomPath + '/pair', { token }, 403)
  assert.equal((await api('phone', roomPath + '/pair')).paired, false)
  const claim = (await laptop.next('state', (r) => r.pairRequest)).room.pairRequest
  laptop.send({ type: 'confirmPair', id: claim })
  await laptop.next('state', (r) => r.paired)
  assert((await api('phone', roomPath + '/pair')).paired)
  const phone = open('phone', code)
  assert.equal((await api('phone', roomPath)).destination, 'remote')
  const remote = (await phone.next()).room
  assert(remote.host && !remote.display && !remote.original)

  // Synthetic video IDs exercise metadata-free lookup. No player is loaded.
  const request = { type: 'request', videoId: 'test0000001', requestId: 'first' }
  guest.send(request)
  guest.send(request)
  const intro = (await guest.next('state', (r) => r.phase === 'intro')).room
  await guest.next('ack')
  await guest.next('ack')
  phone.send({ type: 'start', turn: intro.turn, attempt: intro.attempt })
  const playing = (await laptop.next('state', (r) => r.phase === 'loading')).room
  assert.equal(playing.queue.length, 0)
  const turn = { turn: playing.turn, attempt: playing.attempt }
  laptop.send({ type: 'player', ...turn, status: 'playing' })
  await phone.next('state', (r) => r.phase === 'playing')
  guest.send({ ...request, videoId: 'test0000002', requestId: 'second' })
  await phone.next('state', (r) => r.queue.length === 1)
  phone.send({ type: 'skip', ...turn })
  laptop.send({ type: 'player', ...turn, status: 'ended' })
  const next = (await guest.next('state', (r) => r.turn === turn.turn + 1)).room
  assert.equal(next.current.video.id, 'test0000002')

  // A duplicate tab cannot steal the stage, even when sessionStorage was copied.
  const other = open('laptop', code)
  assert.equal((await other.next()).room.display, false)
  other.send({ type: 'takeover' })
  await other.next('state', (r) => r.display && r.phase === 'held')
  await laptop.next('state', (r) => !r.display && r.phase === 'held')
  other.send({ type: 'resume', turn: next.turn, attempt: next.attempt })
  await other.next('state', (r) => r.phase === 'intro')
  other.close()
  await phone.next('state', (r) => r.phase === 'held' && !r.stageOnline)
  laptop.close()
  laptop = open('laptop', code)
  await laptop.next('state', (r) => r.display && r.phase === 'held' && r.current.id === next.current.id)

  let indexed = false
  for (let attempt = 0; attempt < 30 && !indexed; attempt++) {
    const index = await api('admin', 'admin/rooms')
    indexed = index.rooms.some((r) => r.id === room.id && r.count === 1)
    if (!indexed) await sleep(100)
  }
  assert(indexed, 'Lobby did not reach the dashboard')
  const details = await api('admin', adminPath + instance)
  assert.equal(details.people[0].name, 'Singer')
  await api('admin', adminPath + '/guests/' + details.people[0].id + instance, 'DELETE')
  await guest.next('closed')
  await api('guest', 'catalog?room=' + code, undefined, 403)
  laptop.send({ type: 'revokePair' })
  await phone.next('closed')
  await api('admin', adminPath + '?id=wrong', 'DELETE', 409)
  await api('admin', cleanup, 'DELETE')
  cleanup = undefined
  await laptop.next('closed')
  const solo = (await api('laptop', 'rooms', { solo: true })).code
  await api('guest', 'rooms/' + solo + '/join', { name: 'Guest' }, 404)
  const singer = open('laptop', solo)
  assert.equal((await api('laptop', 'rooms/' + solo)).destination, 'sing')
  assert((await singer.next()).room.solo)
  singer.send({ type: 'close' })
  await singer.next('closed')
  console.log('Local access, pairing, queue, playback race and moderation checks passed.')
} finally {
  for (const ws of sockets) ws.terminate()
  if (cleanup)
    await api('admin', cleanup, 'DELETE').catch(() => console.warn('Could not close the temporary lobby.'))
}
