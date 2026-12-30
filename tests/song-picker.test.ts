import test from 'node:test'
import assert from 'node:assert/strict'
import type { Video } from '../shared/types'
import type { Book } from '../shared/catalog'
import { duration, matchSongs, moveBy, parseVideoLink, populatedLists } from '../src/songbook'

const library: Video[] = [
  { id: 'v1', songId: 'one', title: 'Halo', artist: 'Beyoncé' },
  { id: 'v2', songId: 'one', title: 'Halo', artist: 'Beyoncé', tags: ['duet'] },
  { id: 'v3', title: 'Hello', artist: 'Adele' },
  { id: 'v4', title: 'Hello', artist: 'Lionel Richie' },
  { id: 'v5', title: 'Dancing Queen', artist: 'ABBA', aliases: ['Dancing, Queen!'] },
  { id: 'v6', title: 'Halo', artist: 'Someone else', available: false },
  { id: 'v7', title: 'Song name', aliases: ['Second title'], tags: ['Spanish', 'lower key'] },
]

test('search choices distinguish complete and ambiguous requests', () => {
  assert.equal(matchSongs(library, 'Beyonce Halo').clear, true)
  assert.equal(matchSongs(library, '  Halo — BEYONCÉ ').clear, true)
  assert.deepEqual(
    matchSongs(library, 'Halo').videos.map((v) => v.id),
    ['v1', 'v2'],
  )
  assert.equal(matchSongs(library, 'Hello').clear, false)
  assert.deepEqual(
    matchSongs(library, 'Hello').videos.map((v) => v.id),
    ['v3', 'v4'],
  )
  assert.equal(matchSongs(library, 'Hello Lionel Richie').clear, true)
  assert.equal(
    matchSongs(
      library.filter((v) => v.id !== 'v4'),
      'Hello Lionel Richie',
    ).clear,
    false,
  )
  assert.equal(matchSongs(library, 'dancingqueen').clear, true)
  assert.equal(matchSongs(library, 'Dancing Queen lower key').clear, false)
  assert.equal(matchSongs(library, 'Halo duet').videos[0].id, 'v2')
  assert.equal(matchSongs(library, 'Second title').clear, true)
  assert.equal(matchSongs(library, 'Song name Spanish').clear, true)
  assert.equal(matchSongs(library, 'Song name Italian').clear, false)
  assert.equal(matchSongs(library, 'Song name lower key').clear, true)
})

test('typing finds partial titles, aliases, artists and tags without claiming a match', () => {
  for (const q of ['danc', 'Queen', 'ABBA', 'Sec', 'Beyonce', 'duet']) {
    const matches = matchSongs(library, q)
    assert.ok(matches.videos.length, q)
    assert.equal(matches.clear, false, q)
  }
  for (const q of ['', '?!', 'dancinq queen', 'Halo Someone else']) {
    assert.equal(matchSongs(library, q).clear, false, q)
  }
})

test('pasted YouTube links keep the exact ID and discard unrelated parameters', () => {
  const id = 'aBC-dE_GhIj'
  for (const url of [
    'youtu.be/' + id + '?si=1',
    'https://music.youtube.com/watch?list=abc&v=' + id,
    'https://www.youtube.com/shorts/' + id,
    'https://m.youtube.com/watch?v=' + id + '#t=1',
    'https://www.youtube-nocookie.com/embed/' + id,
    'https://www.youtube.com/live/' + id,
  ]) {
    assert.equal(parseVideoLink(url), id, url)
  }
  for (const url of [
    'https://www.youtube.com/watch?v=123',
    'https://www.youtube.com.example.com/watch?v=' + id,
    'ftp://youtu.be/' + id,
    'https://youtu.be/' + id + 'x',
    'a normal song title',
  ]) {
    assert.equal(parseVideoLink(url), undefined, url)
  }
})

test('discovery orders featured lists, hides unplayable collections and preserves chosen versions', () => {
  const book: Book = {
    rev: 1,
    videos: library,
    lists: [
      { id: 'a', name: 'One', ids: ['v1', 'v2'], section: 'genres' },
      { id: 'b', name: 'Empty', ids: [], section: 'party' },
      { id: 'c', name: 'Missing', ids: ['unknown', 'v6'], section: 'party' },
      { id: 'd', name: 'Featured', ids: ['v2', 'v6', 'v1'], section: 'genres', featured: true },
    ],
  }
  const visible = populatedLists(book)
  assert.deepEqual(
    visible.map((list) => list.id),
    ['d', 'a'],
  )
  assert.deepEqual(
    visible[0].videos.map((v) => v.id),
    ['v2', 'v1'],
  )
  assert.deepEqual(book.lists[3].ids, ['v2', 'v6', 'v1'])
})

test('playlist ordering stays local to the edited list', () => {
  const ids = ['a', 'b', 'c']
  assert.deepEqual(moveBy(ids, 1, -1), ['b', 'a', 'c'])
  assert.deepEqual(moveBy(ids, 1, 1), ['a', 'c', 'b'])
  assert.deepEqual(moveBy(ids, 0, -1), ids)
  assert.deepEqual(ids, ['a', 'b', 'c'])
})

test('duration includes seconds and, for long videos, hours', () => {
  assert.equal(duration(undefined), '')
  assert.equal(duration(125), '2:05')
  assert.equal(duration(3661), '1:01:01')
})
