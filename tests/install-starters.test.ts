import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { installStarters } from '../scripts/install-starters'
import type { Book } from '../shared/catalog'

const videos = Array.from({ length: 51 }, (_, n) => ({
  id: 'test_' + String(n).padStart(6, '0'),
  title: 'Song ' + n,
}))
const book: Book = {
  rev: 0,
  videos,
  lists: [{ id: 'party', name: 'Party', section: 'party', ids: videos.map((v) => v.id) }],
}

function fixture(t: TestContext) {
  const state = {
    current: { book: { rev: 0, lists: [], videos: [] }, publishedRev: 0, sources: [] } as {
      book: Book
      publishedRev: number
      sources: string[]
    },
    live: { ...book, rev: 1 },
    batches: [] as number[],
    unavailable: false,
    conflict: false,
    publications: 0,
    liveReads: 0,
  }
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const { origin, pathname } = new URL(url)
    const headers = new Headers(init.headers)
    const input = init.body ? JSON.parse(String(init.body)) : undefined
    assert.equal(origin, 'https://karaoke.phooey.foo')
    assert.equal(init.redirect, 'error')
    assert.equal(init.method, input ? 'POST' : 'GET')
    if (input) assert.equal(headers.get('origin'), origin)
    if (pathname === '/api/access/admin') {
      assert.deepEqual(input, { key: 'mock-admin' })
      return Response.json({ ok: true }, { headers: { 'Set-Cookie': 'pk_admin=test; HttpOnly; Secure' } })
    }
    assert.equal(headers.get('cookie'), 'pk_admin=test')
    if (pathname === '/api/admin/videos') {
      const ids: string[] = input.ids
      state.batches.push(ids.length)
      return Response.json({
        videos: ids
          .filter((id) => !state.unavailable || id !== videos[50].id)
          .map((id) => ({ id, available: !state.unavailable || id !== videos[0].id })),
      })
    }
    if (pathname === '/api/admin/catalog') {
      if (!input) return Response.json(state.current)
      state.publications++
      assert.deepEqual(input, { action: 'publish', book })
      if (state.conflict) return new Response(null, { status: 409 })
      return Response.json({ publishedRev: 1 })
    }
    assert.equal(pathname, '/api/catalog')
    state.liveReads++
    return Response.json(state.live)
  })
  return state
}

test('starter checks batch metadata without publishing by default', async (t) => {
  const state = fixture(t)
  await installStarters(book, 'mock-admin')
  assert.deepEqual(state.batches, [50, 1])
  assert.equal(state.publications, 0)
})

test('an existing draft, publication or source stops installation before verification', async (t) => {
  const state = fixture(t)
  for (const change of [
    { book: { ...state.current.book, rev: 1 } },
    { publishedRev: 1 },
    { book },
    { sources: ['active'] },
  ]) {
    const current = state.current
    state.current = { ...current, ...change }
    assert.match(await installStarters(book, 'mock-admin', true), /Skipped/)
    state.current = current
  }
  assert.deepEqual(state.batches, [])
  assert.equal(state.publications, 0)
})

test('an unavailable video and a missing response both prevent partial publication', async (t) => {
  const state = fixture(t)
  state.unavailable = true
  await assert.rejects(installStarters(book, 'mock-admin', true), /test_000000, test_000050/)
  assert.equal(state.publications, 0)
})

test('the entire starter book is published once and checked against the live revision', async (t) => {
  const state = fixture(t)
  assert.match(await installStarters(book, 'mock-admin', true), /Published and verified/)
  assert.equal(state.publications, 1)
  assert.equal(state.liveReads, 1)
})

test('the installer detects a changed playlist order after publishing', async (t) => {
  const state = fixture(t)
  state.live.lists = [{ ...book.lists[0], ids: [...book.lists[0].ids].reverse() }]
  await assert.rejects(installStarters(book, 'mock-admin', true), /differs/)
  assert.equal(state.publications, 1)
})

test('an edit during verification conflicts without retrying', async (t) => {
  const state = fixture(t)
  state.conflict = true
  await assert.rejects(installStarters(book, 'mock-admin', true), /songbook changed/)
  assert.equal(state.publications, 1)
  assert.equal(state.liveReads, 0)
})
