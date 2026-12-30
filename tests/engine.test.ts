import test from 'node:test'
import assert from 'node:assert/strict'
import type { Action, Video } from '../shared/types'
import {
  addPerson,
  command,
  createParty,
  freeze,
  projectedQueue,
  removeGuest,
  type Actor,
} from '../worker/engine'
import { roomView } from '../worker/rooms'

function setup(solo = false) {
  const s = createParty('PHOOEY', solo, 'The lounge', 'Ben', 0)
  const host: Actor = { id: s.people[0].id, role: 'original', display: true }
  const remote: Actor = { ...host, role: 'remote', display: false }
  const maya: Actor = { id: addPerson(s, 'Maya').id, role: 'guest', display: false }
  const jo: Actor = { id: addPerson(s, 'Jo').id, role: 'guest', display: false }
  const apply = (actor: Actor, action: Action, time = 0, video?: Video) =>
    command(s, actor, action, time, true, video)
  function add(actor: Actor, id: string, published = true, extra: Record<string, unknown> = {}) {
    return apply(actor, { type: 'request', videoId: id, ...extra }, 0, {
      id,
      published,
      title: 'Video ' + id,
    })
  }
  const settings = (settings: object, now = 0) => apply(host, { type: 'settings', settings }, now)
  const turn = () => ({ turn: s.turn, attempt: s.attempt })
  const play = (type: string, now = 0) => apply(remote, { type, ...turn() }, now)
  const report = (status: string) => apply(host, { type: 'player', status, ...turn() })
  const ids = () => projectedQueue(s).map((e) => e.video.id)
  return { s, host, remote, maya, jo, add, apply, settings, turn, play, report, ids }
}

test('rotation preserves each singer’s own order and changes only waiting turns', () => {
  const { s, host, maya, jo, add, settings, ids, play, apply } = setup()
  add(host, 'Ben1')
  add(host, 'Ben2')
  add(maya, 'Maya1')
  const pin = add(jo, 'Jo1')!
  add(maya, 'Maya2')
  assert.deepEqual(ids(), ['Maya1', 'Jo1', 'Ben2', 'Maya2'])
  settings({ fair: false })
  assert.deepEqual(ids(), ['Ben2', 'Maya1', 'Jo1', 'Maya2'])
  settings({ fair: true })
  assert.equal(s.current!.video.id, 'Ben1')
  apply(host, { type: 'next', id: pin.id })
  assert.deepEqual(ids(), ['Jo1', 'Maya1', 'Ben2', 'Maya2'])
  play('skip')
  assert.equal(s.current!.video.id, 'Jo1')
  assert.equal(s.next, undefined)
  settings({ fair: false })
  assert.deepEqual(ids(), ['Ben2', 'Maya1', 'Maya2'])
})

test('one singer can keep singing, pass a turn, or name other singers without accounts', () => {
  const { s, host, add, play, ids } = setup(true)
  add(host, 'A', true, { play: true })
  assert.equal(s.phase, 'loading')
  add(host, 'B')
  add(host, 'C')
  assert.deepEqual(ids(), ['B', 'C'])
  play('passTurn')
  assert.deepEqual(ids(), ['C', 'A'])
  add(host, 'D', true, { name: 'Laura' })
  add(host, 'E', true, { name: 'laura' })
  assert.deepEqual(ids(), ['D', 'C', 'E', 'A'])
  assert.equal(s.people.filter((p) => p.name === 'Laura').length, 1)
})

test('passing a waiting song moves the singer behind the other waiting singers', () => {
  const { host, maya, jo, add, apply, ids } = setup()
  add(host, 'A')
  const b = add(maya, 'B')!
  add(jo, 'C')
  apply(host, { type: 'pass', id: b.id })
  assert.deepEqual(ids(), ['C', 'B'])
})

for (const [mode, publishedStatus, outsideStatus] of [
  ['open', 'queued', 'queued'],
  ['review', 'queued', 'pending'],
  ['approve', 'pending', 'pending'],
  ['book', 'queued', 'blocked'],
]) {
  test(mode + ' checks the exact version and applies guest lock independently', () => {
    const { s, maya, host, add, settings } = setup()
    add(host, 'current')
    settings({ mode })
    for (const [published, status] of [
      [true, publishedStatus],
      [false, outsideStatus],
    ] as const) {
      const id = published ? 'known' : 'outside'
      const submit = () => add(maya, id, published, { published: true, video: { published: true } })
      if (status === 'blocked') assert.throws(submit, /songbook/)
      else {
        submit()
        assert((status === 'pending' ? s.pending : s.waiting).some((e) => e.video.id === id))
      }
    }
    settings({ locked: true })
    assert.throws(() => add(maya, 'another'), /locked/)
    assert(add(host, 'override'))
  })
}

test('pending counts toward cap, approval assigns order and decline releases a slot', () => {
  const { s, maya, host, jo, add, apply, settings, ids } = setup()
  add(host, 'first')
  settings({ mode: 'review', fair: false })
  add(maya, 'P1', false)
  add(maya, 'P2', false)
  assert.throws(() => add(maya, 'P3'), /limit/)
  add(jo, 'approved')
  const [p1, p2] = s.pending
  apply(host, { type: 'approve', id: p1.id })
  assert.throws(() => apply(host, { type: 'approve', id: p1.id }), /handled/)
  apply(host, { type: 'decline', id: p2.id })
  assert.match(s.notices[maya.id], /declined/)
  add(maya, 'P3')
  assert.deepEqual(ids(), ['approved', 'P1', 'P3'])
  settings({ cap: 1 })
  assert.throws(() => add(maya, 'P4'), /limit/)
  assert.equal(s.waiting.length, 3)
})

test('changing modes returns outside pending requests but preserves approvals and existing turns', () => {
  const { s, maya, host, jo, add, apply, settings, ids } = setup()
  add(maya, 'first', false)
  add(maya, 'waiting', false)
  settings({ mode: 'approve' })
  add(jo, 'A', false)
  add(jo, 'B')
  settings({ mode: 'open' })
  assert.equal(s.pending.length, 2)
  settings({ mode: 'book' })
  assert.equal(s.pending.length, 1)
  assert.equal(s.pending[0].video.id, 'B')
  assert.match(s.notices[jo.id], /songbook/)
  assert.equal(s.current?.video.id, 'first')
  assert.deepEqual(ids(), ['waiting'])
  apply(host, { type: 'restrict', id: jo.id })
  assert.throws(() => add(jo, 'C'), /paused/)
  settings({ locked: true })
  apply(jo, { type: 'withdraw', id: s.pending[0].id })
  assert.equal(s.pending.length, 0)
})

test('guest cannot impersonate, moderate, control playback or see another pending request', () => {
  const { s, maya, jo, host, add, apply, settings } = setup()
  add(host, 'first')
  settings({ mode: 'approve' })
  add(jo, 'private')
  assert.throws(() => add(maya, 'fake', true, { singer: jo.id }), /yourself/)
  for (const type of ['approve', 'decline', 'withdraw', 'settings', 'skip', 'player', 'volume', 'remove']) {
    assert.throws(() => apply(maya, { type, id: s.pending[0].id }))
  }
  const session = { ...s, members: {}, pairing: { expires: 5000, id: 'hidden', secret: 'must-not-leak' } }
  assert.equal(roomView(session, jo, false, new Set(), 100).pending.length, 1)
  const guest = roomView(session, maya, false, new Set(), 100)
  assert.equal(guest.pending.length, 0)
  assert.doesNotMatch(JSON.stringify(guest), /private|must-not-leak|hidden/)
  const original = roomView(session, host, true, new Set(), 100)
  assert.equal(original.pairRequest, 'hidden')
  assert.equal(original.pending.length, 1)
  assert.doesNotMatch(JSON.stringify(original), /must-not-leak/)
})

test('duplicate warnings are explicit and unavailable versions stay out of the queue', () => {
  const { s, host, maya, add, apply } = setup()
  add(host, 'first')
  assert.throws(() => add(maya, 'first'), /Already in the queue/)
  add(maya, 'first', true, { allowDuplicate: true })
  assert.equal(s.waiting.length, 1)
  assert.throws(
    () =>
      apply(maya, { type: 'request', videoId: 'bad' }, 0, { id: 'bad', title: 'Removed', available: false }),
    /unavailable/,
  )
})

test('duplicate checks keep other singers’ pending requests private', () => {
  const { s, maya, jo, add, settings } = setup()
  settings({ mode: 'approve' })
  add(maya, 'unapproved')
  add(jo, 'unapproved')
  assert.equal(s.pending.length, 2)
  assert.throws(() => add(jo, 'unapproved'), /Already in the queue/)
})

test('retries retire pending replacements and reject reports or proposals from the old attempt', () => {
  const { s, maya, add, settings, play, turn, report } = setup()
  add(maya, 'original')
  settings({ mode: 'review' })
  play('start')
  report('failed')
  const replace = { type: 'replace', ...turn() }
  add(maya, 'alternate', false, replace)
  assert.equal(s.pending.length, 1)
  assert.throws(() => report('blocked'))
  play('restart')
  assert.equal(s.pending.length, 0)
  report('failed')
  assert.throws(() => add(maya, 'late', false, replace), /turn has changed/)
  add(maya, 'fresh', false, { type: 'replace', ...turn() })
  assert.equal(s.pending[0].video.id, 'fresh')
})

test('replacing a failed turn does not require an extra queue slot', () => {
  const { s, maya, host, add, play, turn, report } = setup()
  add(maya, 'original')
  for (let i = 0; i < 250; i++) add(host, 'song' + i)
  assert.throws(() => add(host, 'more'), /queue is full/)
  play('start')
  report('failed')
  add(maya, 'alternate', true, { type: 'replace', ...turn() })
  assert.equal(s.current?.video.id, 'alternate')
  assert.equal(s.waiting.length, 250)
})

test('pause freezes two seconds, resume invalidates the old deadline, Stage and host race once', () => {
  const { s, host, remote, add, apply, play, turn } = setup()
  add(host, 'first')
  assert.equal(s.deadline, 5000)
  const old = { type: 'due', ...turn(), deadline: s.deadline }
  play('pause', 3000)
  assert.equal(s.remaining, 2000)
  play('resume', 9000)
  assert.equal(s.deadline, 11000)
  assert.throws(() => apply(host, old, 11000))
  const due = { ...old, deadline: 11000 }
  assert.throws(() => apply(host, due, 10999))
  assert.throws(() => apply(remote, due, 11000), /stage/)
  apply(host, due, 11000)
  assert.throws(() => apply(remote, { type: 'start', turn: old.turn, attempt: 0 }, 11000))
  assert.equal(s.attempt, 1)
  assert.equal(s.phase, 'loading')
})

test('disconnect holds countdown, manual mode stays held, blocked starts never consume another turn', () => {
  const { s, host, add, settings, play, report, apply, turn } = setup()
  add(host, 'A')
  add(host, 'B')
  freeze(s, 3000)
  assert.equal(s.phase, 'held')
  assert.throws(() => command(s, host, { type: 'start', ...turn() }, 9000, false))
  play('resume', 9000)
  assert.equal(s.deadline, 11000)
  settings({ auto: false }, 9400)
  assert.equal(s.phase, 'held')
  assert.throws(() => apply(host, { type: 'due', ...turn(), deadline: 11000 }, 12000))
  play('start')
  report('blocked')
  assert.equal(s.phase, 'blocked')
  assert.throws(() => report('ended'))
  play('start')
  assert.equal(s.attempt, 1)
  report('playing')
  report('ended')
  assert.equal(s.phase, 'held')
  assert.equal(s.current?.video.id, 'B')
})

test('skip racing a completion and restart racing an old player cannot advance twice', () => {
  for (const first of ['skip', 'ended']) {
    const { s, host, add, play, report, apply, turn } = setup()
    for (const id of ['A', 'B', 'C']) add(host, id)
    play('start')
    report('playing')
    const stale = { ...turn(), type: 'player', status: 'ended' }
    play('restart')
    report('playing')
    assert.throws(() => apply(host, stale))
    const previous = turn()
    if (first === 'skip') play('skip')
    else report('ended')
    assert.throws(() => apply(host, { ...previous, type: 'skip' }))
    assert.throws(() => apply(host, { ...previous, type: 'player', status: 'ended' }))
    assert.equal(s.current?.video.id, 'B')
    assert.equal(s.turn, 2)
  }
})

test('failed replacement follows review rules while preserving the singer’s place', () => {
  const { s, host, maya, jo, add, play, settings, report, apply, turn } = setup()
  add(maya, 'A')
  add(jo, 'B')
  settings({ mode: 'review' })
  play('start')
  report('failed')
  const replace = { type: 'replace', ...turn() }
  assert.throws(() => add(jo, 'bad', false, replace), /singer/)
  add(maya, 'new', false, replace)
  assert(s.pending[0].replacement)
  assert.equal(s.current!.video.id, 'A')
  apply(host, { type: 'approve', id: s.pending[0].id })
  assert.equal(s.current!.video.id, 'new')
  assert.equal(s.current!.singer, maya.id)
  assert.equal(s.waiting[0].singer, jo.id)
  removeGuest(s, maya.id, 50, true)
  assert.equal(s.current!.singer, jo.id)
  assert.throws(() => add(maya, 'removed'), /expired/)
})
