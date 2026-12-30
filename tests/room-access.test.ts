import test from 'node:test'
import assert from 'node:assert/strict'
import { access, canHost, isAdmin } from '../worker/access'
import { rooms } from '../worker/rooms'
import type { Env } from '../worker/env'

const origin = 'https://test.invalid'
const config = (limit = 200) =>
  ({
    HOST_KEY: 'test-host',
    ADMIN_KEY: 'test-admin',
    SESSION_SECRET: 'test-session',
    ROOMS: {
      idFromName: (id: string) => id,
      get: () => ({ fetch: async () => new Response(null, { status: limit }) }),
    },
  }) as unknown as Env
function req(path: string, method = 'GET', value?: string, cookie = '', from = origin) {
  return new Request(origin + path, {
    method,
    headers: { Origin: from, Cookie: cookie, 'Content-Type': 'application/json' },
    body: value ? JSON.stringify({ key: value }) : undefined,
  })
}

test('site access defaults closed, with optional host-only open configuration', async () => {
  const empty = {} as Env
  const request = req('/api/access')
  assert.deepEqual(await (await access(request, empty)).json(), { host: false, admin: false, open: false })
  assert.equal((await rooms(req('/api/access/host', 'POST', 'key'), empty))?.status, 503)
  assert.deepEqual(await (await access(request, { ...empty, HOST_ACCESS: 'open' })).json(), {
    host: true,
    admin: false,
    open: true,
  })
})

test('host and administrator grants are HTTP-only, revocable, and role-specific', async () => {
  const env = config()
  const sign = async (role: string) => {
    const response = await access(req('/api/access/' + role, 'POST', 'test-' + role), env)
    assert.equal(response.status, 200)
    const cookie = response.headers.get('Set-Cookie')!
    assert.match(cookie, /HttpOnly; SameSite=Lax; Secure/)
    assert(!cookie.includes('test-' + role))
    return cookie.split(';')[0]
  }
  const host = await sign('host'),
    admin = await sign('admin')
  const hostReq = req('/api/access', 'GET', undefined, host)
  const adminReq = req('/api/access', 'GET', undefined, admin)
  assert.equal(await canHost(hostReq, env), true)
  assert.equal(await canHost(adminReq, env), false)
  assert.equal(await isAdmin(hostReq, env), false)
  assert.equal(await isAdmin(adminReq, env), true)
  assert.equal(await canHost(hostReq, { ...env, HOST_KEY: 'rotated' }), false)
  assert.equal(await isAdmin(adminReq, { ...env, HOST_KEY: 'rotated' }), true)
  assert.equal(
    await isAdmin(req('/api/access', 'GET', undefined, host.replace('pk_host=', 'pk_admin=')), env),
    false,
  )
  assert.equal(
    await canHost(req('/api/access', 'GET', undefined, host.replace(/=\d+/, '=9999999999999')), env),
    false,
  )
  assert.match(
    (await access(req('/api/access/host', 'DELETE'), env)).headers.get('Set-Cookie')!,
    /Max-Age=0;/,
  )
})

test('reject unauthorized origins, wrong secrets, and excessive attempts before issuing a grant', async () => {
  assert.equal(
    (await rooms(req('/ws/PHOOEY', 'GET', undefined, '', 'https://other.invalid'), config()))?.status,
    403,
  )
  assert.equal(
    (await rooms(req('/api/access/admin', 'POST', 'test-admin', '', 'https://other.invalid'), config()))
      ?.status,
    403,
  )
  assert.equal((await rooms(req('/api/access/admin', 'POST', 'test-host'), config()))?.status, 401)
  assert.equal((await rooms(req('/api/access/host', 'POST', 'test-host'), config(429)))?.status, 429)
  assert.equal((await rooms(req('/api/admin/rooms'), config()))?.status, 401)
})
