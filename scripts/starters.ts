import type { Book } from '../shared/catalog'
import type { Video } from '../shared/types'
import { recordings, playlists } from './starter-data'

// The source is editorial only. The Worker checks availability and supplies
// provider metadata, favorite references and publication status.
export function starterBook(): Book {
  const byId = new Map<string, Video>()
  const lists = playlists.map(({ id, name, section, songs, tags }) => {
    const ids = songs.map((title) => {
      const [artist, videoId] = recordings[title]
      const song = byId.get(videoId) ?? { id: videoId, title, artist, tags: [] }
      if (song.title !== title) throw new Error('Duplicate recording for ' + title)
      song.tags = [...new Set([...(song.tags ?? []), name, ...tags])]
      byId.set(videoId, song)
      return videoId
    })
    return { id, name, section, ids }
  })
  return { rev: 0, videos: [...byId.values()], lists }
}
