import type { Video } from './types'

export interface Collection {
  id: string
  name: string
  description?: string
  section: 'party' | 'genres' | 'decades'
  ids: string[]
  featured?: boolean
}
export interface Book {
  rev: number
  videos: Video[]
  lists: Collection[]
}
export interface Source {
  id: string
  listId: string
  paused: boolean
  last: number | null
  next: number
  error?: string
  removed: number
  total: number
  duplicates: number
  running: boolean
}
export interface Candidate {
  video: Video
  sources: string[]
  known: boolean
}
export interface AdminBook {
  book: Book
  publishedRev: number
  sources: Source[]
  review: Candidate[]
  history: number[]
}
export interface Usage {
  configured: boolean
  generalLimit: number
  searches: number
  limit: number
  failures: number
  cacheHits: number
  videoChecks: number
  playlistChecks: number
  catalogReads: number
  resetAt: number
  updated: number
  popular: { id: string; title: string; count: number; archived?: boolean }[]
  outside: number
}
export interface SearchResult {
  videos: Video[]
  next?: string
  cached?: boolean
}
