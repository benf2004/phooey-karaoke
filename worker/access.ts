import type { Env } from './env'
import { check, RoomError } from './engine'

const encoder = new TextEncoder()
const bytes = (data: string) => encoder.encode(data)
const hex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('')
export const DAY = 86_400_000
const lifetime = { host: 90 * DAY, admin: DAY / 2 }
type Scope = keyof typeof lifetime
export const token = () => crypto.randomUUID() + crypto.randomUUID()

export function json(data: unknown, status = 200, cookie?: string) {
  const headers = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
  if (cookie) headers.set('Set-Cookie', cookie)
  return Response.json(data, { status, headers })
}

export function failure(error: unknown) {
  if (error instanceof RoomError) return json({ error: error.message }, error.status)
  return json({ error: 'The room service is unavailable. Please try again.' }, 503)
}

export async function body(req: Request) {
  check(Number(req.headers.get('content-length') || 0) <= 4096, 'Payload too large.', 413)
  let payload: unknown
  try {
    const text = await req.text()
    check(text.length <= 4096, 'Payload too large.', 413)
    payload = JSON.parse(text || '{}')
  } catch (e) {
    if (e instanceof RoomError) throw e
    throw new RoomError('Invalid JSON.')
  }
  check(payload && typeof payload === 'object' && !Array.isArray(payload), 'Invalid request.')
  return payload as Record<string, unknown>
}

export function cookie(req: Request, name: string) {
  const prefix = 'pk_' + name + '='
  return req.headers
    .get('Cookie')
    ?.split(';')
    .map((part) => part.trim())
    .find((s) => s.startsWith(prefix))
    ?.slice(prefix.length)
}

export function setCookie(req: Request, name: string, value: string, duration = DAY * 7) {
  const secure = new URL(req.url).protocol === 'https:' ? '; Secure' : ''
  return (
    'pk_' +
    name +
    '=' +
    value +
    '; Path=/; Max-Age=' +
    Math.floor(duration / 1000) +
    '; HttpOnly; SameSite=Lax' +
    secure
  )
}

function accessKey(env: Env, scope: Scope) {
  return (scope === 'admin' ? env.ADMIN_KEY : env.HOST_KEY)?.trim()
}

function same(a: string, b: string) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}
async function signature(env: Env, scope: Scope, message: string) {
  // The role and current key both bind the grant. Rotating a key revokes only
  // that role's remembered access. Existing room memberships are separate.
  const key = await crypto.subtle.importKey(
    'raw',
    bytes(JSON.stringify([scope, accessKey(env, scope), env.SESSION_SECRET])),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return hex(await crypto.subtle.sign('HMAC', key, bytes(message)))
}

async function allowed(req: Request, env: Env, scope: Scope) {
  if (scope === 'host' && env.HOST_ACCESS === 'open') return true
  if (!accessKey(env, scope)) return false
  const value = cookie(req, scope)
  if (!value || !/^\d{13}\.[\da-f-]{36}\.[\da-f]{64}$/.test(value)) return false
  const [expires, nonce, mac] = value.split('.')
  return Number(expires) > Date.now() && same(mac, await signature(env, scope, expires + '.' + nonce))
}

export const isAdmin = (req: Request, env: Env) => allowed(req, env, 'admin')
export const canHost = (req: Request, env: Env) => allowed(req, env, 'host')

// Each address has an independent limiter in a separate DO namespace prefix.
// Never rely on a caller-supplied forwarded IP, or put addresses into logs.
export async function throttle(req: Request, env: Env, action: string, limit: number, windowMs = 60_000) {
  const ip = req.headers.get('cf-connecting-ip') || 'local'
  const key = hex(await crypto.subtle.digest('SHA-256', bytes(ip)))
  const id = env.ROOMS.idFromName('limits/' + action + '/' + key)
  const result = await env.ROOMS.get(id).fetch('https://internal/limit', {
    method: 'POST',
    body: JSON.stringify({ limit, windowMs }),
  })
  check(result.ok, 'Too many attempts. Try again in a minute.', 429)
}

export async function access(req: Request, env: Env): Promise<Response> {
  const path = new URL(req.url).pathname
  if (path === '/api/access' && req.method === 'GET') {
    return json({
      host: await canHost(req, env),
      admin: await isAdmin(req, env),
      open: env.HOST_ACCESS === 'open',
    })
  }
  const scope = path.split('/')[3]
  check(scope === 'admin' || scope === 'host', 'Unknown access scope.', 404)
  if (req.method === 'DELETE') return json({ ok: true }, 200, setCookie(req, scope, '', 0))
  check(req.method === 'POST', 'Unsupported method.', 405)
  const key = accessKey(env, scope)
  if (scope === 'host' && env.HOST_ACCESS === 'open') return json({ ok: true })
  check(key, scope === 'admin' ? 'Admin access is not configured.' : 'Host access is not configured.', 503)
  await throttle(req, env, scope, 10)
  const payload = await body(req)
  check(
    typeof payload.key === 'string' && same(key, payload.key.trim()),
    'That key did not work. Please try again.',
    401,
  )
  const grant = Date.now() + lifetime[scope] + '.' + crypto.randomUUID()
  return json(
    { ok: true },
    200,
    setCookie(req, scope, grant + '.' + (await signature(env, scope, grant)), lifetime[scope]),
  )
}
