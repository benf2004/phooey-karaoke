import test from 'node:test'
import assert from 'node:assert/strict'
import worker from '../worker/index'
import type { Env } from '../worker/env'

const base = 'https://example.invalid'
const preview = {
  PRIVATE_PREVIEW: 'true',
  STAGING_KEY: 'test-only',
  ASSETS: {
    fetch: (req: Request) => {
      assert.equal(req.headers.has('authorization'), false)
      return new Response('asset')
    },
  },
} as unknown as Env

test('private preview protects assets, API and sockets and fails closed if unconfigured', async () => {
  for (const path of ['/', '/admin', '/api/access', '/ws/ABCDEF', '/mic.svg']) {
    const result = await worker.fetch(new Request(base + path), preview)
    assert.equal(result.status, 401)
  }
  assert.equal((await worker.fetch(new Request(base), { ...preview, STAGING_KEY: undefined })).status, 503)
  const headers = { authorization: 'Basic ' + btoa('preview:test-only') }
  const result = await worker.fetch(new Request(base, { headers }), preview)
  assert.equal(await result.text(), 'asset')
  const cookie = result.headers.get('set-cookie')!
  assert.match(cookie, /Secure; HttpOnly;/)
  assert(!cookie.includes('test-only'))
  const request = () => new Request(base + '/api/access', { headers: { cookie: cookie.split(';')[0] } })
  assert.deepEqual(await (await worker.fetch(request(), preview)).json(), {
    host: false,
    admin: false,
    open: false,
  })
  assert.equal((await worker.fetch(request(), { ...preview, STAGING_KEY: 'rotated' })).status, 401)
})
