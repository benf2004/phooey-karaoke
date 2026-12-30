export interface Env {
  PRIVATE_PREVIEW?: string
  STAGING_KEY?: string
  ROOMS: DurableObjectNamespace
  DB: D1Database
  ASSETS: Fetcher
  HOST_KEY?: string
  ADMIN_KEY?: string
  SESSION_SECRET?: string
  YOUTUBE_API_KEY?: string
  HOST_ACCESS?: string
  SEARCH_LIMIT?: string
  GENERAL_LIMIT?: string
  SYNC_ENABLED?: string
  REGION?: string
  LANGUAGE?: string
}
