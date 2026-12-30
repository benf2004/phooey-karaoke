import type { Env } from './env'
import { rooms, isAdmin, canSearch } from './rooms'
import { catalog, sync } from './catalog'
import { cookie } from './access'
export { RoomDO } from './rooms'

function fail(error: string, status: number) {
  return Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } })
}

export default {
  async fetch(req: Request, env: Env) {
    const url = new URL(req.url)
    const path = url.pathname
    // The staging environment runs this guard before *all* assets. A scoped
    // cookie also covers browsers that omit Basic auth on WebSocket upgrades.
    if (env.PRIVATE_PREVIEW === 'true') {
      if (!env.STAGING_KEY || url.protocol !== 'https:') return fail('Private preview unavailable.', 503)
      const preview = btoa(
        String.fromCharCode(
          ...new Uint8Array(
            await crypto.subtle.digest('SHA-256', new TextEncoder().encode('preview:' + env.STAGING_KEY)),
          ),
        ),
      )
      const basic = req.headers.get('Authorization') === 'Basic ' + btoa('preview:' + env.STAGING_KEY)
      if (!basic && cookie(req, 'preview') !== preview) {
        return new Response('Private preview', {
          status: 401,
          headers: {
            'WWW-Authenticate': 'Basic realm="Phooey Karaoke preview"',
            'Cache-Control': 'no-store',
          },
        })
      }
      const clean = new Headers(req.headers)
      clean.delete('Authorization')
      req = new Request(req, { headers: clean })
      if (!path.startsWith('/api/') && !path.startsWith('/ws/')) {
        const asset = await env.ASSETS.fetch(req)
        const out = new Response(asset.body, asset)
        out.headers.set('Cache-Control', 'private, no-store')
        out.headers.set('X-Robots-Tag', 'noindex')
        if (basic)
          out.headers.append(
            'Set-Cookie',
            'pk_preview=' + preview + '; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200',
          )
        return out
      }
    }
    if (!path.startsWith('/api/') && !path.startsWith('/ws/')) return env.ASSETS.fetch(req)
    const origin = req.headers.get('Origin')
    if (
      (origin && origin !== url.origin) ||
      (path.startsWith('/ws/') && !origin) ||
      req.headers.get('Sec-Fetch-Site') === 'cross-site'
    )
      return fail('Open the party link in a new tab.', 403)
    if (req.method === 'POST' && req.headers.get('Content-Type')?.split(';')[0] !== 'application/json')
      return fail('JSON required.', 415)
    try {
      const response = await rooms(req, env)
      if (response) return response
      if (path.startsWith('/api/admin/')) {
        if (!(await isAdmin(req, env))) return fail('Sign in as a site administrator first.', 403)
      } else if (!(await canSearch(req, env, url.searchParams.get('room') || ''))) {
        return fail('Join a party to browse songs.', 403)
      }
      return await catalog(req, env)
    } catch {
      return fail('The service could not finish this request. Please try again.', 503)
    }
  },
  async scheduled(_event: ScheduledController, env: Env) {
    await sync(env)
  },
} satisfies ExportedHandler<Env>
