// Run against the local Wrangler server after npm run dev:
// node --env-file=.dev.vars scripts/ui-smoke.mjs
// The browser never contacts YouTube. The Worker must also have its API key disabled.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const origin = 'http://127.0.0.1:8787'
const { HOST_KEY, ADMIN_KEY, YOUTUBE_API_KEY } = process.env
assert(HOST_KEY && ADMIN_KEY, 'Load the local host and admin keys with --env-file=.dev.vars.')
assert(!YOUTUBE_API_KEY, 'The browser smoke test requires a blank local YouTube key.')
const first = 'pk_TEST_001',
  second = 'pk_TEST_002'
const failures = []
const created = new Set()
async function capture(page, name) {
  if (process.env.KARAOKE_SCREENSHOTS !== '1') return
  if (['guest', 'host', 'standalone'].includes(name))
    await page.getByText('Opening the songbook…').waitFor({ state: 'hidden' })
  await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all([...document.images].map((image) => image.decode()))
  })
  await page.screenshot({ path: 'test-results/' + name + '.png' })
}

// Exercise the same callbacks as the iframe player without loading any media.
function fakePlayerAPI() {
  class Player {
    constructor(node, { videoId, events }) {
      this.node = node
      this.events = events
      this.state = -1
      node.dataset.mockVideo = videoId
      node.addEventListener('finish-song', () => this.change(0))
      node.addEventListener('play-song', () => this.change(1))
      node.addEventListener('block-song', () => events.onAutoplayBlocked())
      node.addEventListener('fail-song', () => events.onError({ data: 101 }))
      node.textContent = 'Local test player'
      if (window.delayMockReady) return
      if (window.mockAlreadyPlaying) this.state = 1
      queueMicrotask(() => events.onReady({ target: this }))
    }
    change(data) {
      this.state = data
      this.node.dataset.playback = data === 1 ? 'playing' : 'paused'
      this.events.onStateChange({ target: this, data })
    }
    playVideo() {
      if (this.state !== 1) this.change(1)
    }
    pauseVideo() {
      this.change(2)
    }
    getPlayerState() {
      return this.state
    }
    getCurrentTime() {
      return 1
    }
    setVolume(level) {
      this.node.dataset.level = String(level)
    }
    mute() {
      this.node.dataset.muted = 'yes'
    }
    unMute() {
      this.node.dataset.muted = 'no'
    }
    destroy() {
      this.node.remove()
    }
  }
  window.YT = { Player }
  window.onYouTubeIframeAPIReady()
}

const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }))
const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' })
const visible = (locator) => locator.waitFor({ state: 'visible' })
const playing = (page, id, state = 'playing') =>
  visible(page.locator('[data-mock-video="' + id + '"][data-playback="' + state + '"]'))

async function device(phone = false) {
  const context = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 840 },
    isMobile: phone,
    hasTouch: phone,
    reducedMotion: 'reduce',
    colorScheme: phone ? 'light' : 'dark',
    serviceWorkers: 'block',
  })
  context.setDefaultTimeout(12_000)
  context.on('page', (page) => page.on('pageerror', (error) => failures.push(error.name)))
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === origin) return route.continue()
    if (url.href === 'https://www.youtube.com/iframe_api') {
      return route.fulfill({
        contentType: 'application/javascript',
        body: '(' + fakePlayerAPI.toString() + ')()',
      })
    }
    return route.abort()
  })
  return context.newPage()
}

async function checkAdmin() {
  const page = await device()
  await page.goto(origin + '/admin')
  await page.getByLabel('Administrator key').fill(ADMIN_KEY)
  const report = page.waitForResponse((r) => r.url().startsWith(origin + '/api/admin/usage?'))
  await button(page, 'Continue').click()
  const response = await report
  assert(response.ok(), 'Could not verify local YouTube configuration.')
  assert.equal(
    (await response.json()).configured,
    false,
    'Disable YouTube on the local Worker before this test.',
  )
  await visible(page.getByRole('heading', { name: 'YouTube today' }))
  await capture(page, 'admin')
  await button(page, 'Songs').click()
  await visible(button(page, 'Add song'))
  await button(page, 'Playlists').click()
  await visible(button(page, 'Import playlist'))
  await button(page, 'Preview on phone').click()
  await visible(page.getByRole('dialog').getByRole('searchbox'))
  await button(page, 'Close preview').click()
  await button(page, 'Sign out').click()
  await visible(page.getByLabel('Administrator key'))
  await page.context().close()
  console.log('Admin access, reports and library navigation passed.')
}

async function start(host, solo) {
  await host.goto(origin)
  await visible(host.locator('.home .logo a').last())
  assert.deepEqual(
    await host.locator('.home .logo a').evaluateAll((links) => links.map((link) => link.href)),
    ['https://www.phooey.foo/', origin + '/'],
  )
  if (solo) {
    await capture(host, 'home')
    await button(host, 'How to play').click()
    await visible(host.getByRole('link', { name: 'Privacy & storage' }))
    await host.keyboard.press('Escape')
  }
  await button(host, solo ? 'Sing here on this device' : 'Start a party').click()
  const key = host.getByLabel('Host access key')
  const singer = host.getByLabel('Your singer name')
  await visible(key.or(singer))
  if (await key.isVisible()) {
    assert(solo, 'Expected the host key to be remembered on this browser.')
    await key.fill(HOST_KEY)
    await button(host, 'Continue').click()
  }
  await singer.fill('Sam')
  if (!solo) await host.getByLabel('Party name').fill('Living room test')
  await button(host, solo ? 'Choose a song' : 'Create party').click()
  await host.waitForURL(origin + (solo ? '/sing/*' : '/host/*'))
  created.add(host)
  await visible(button(host, 'Settings'))
  return new URL(host.url()).pathname.split('/').pop()
}

async function end(host) {
  await host.keyboard.press('Escape')
  await button(host, 'Settings').click()
  host.once('dialog', (dialog) => dialog.accept())
  await button(host, /^End (session|party)$/).click()
  await visible(host.getByText('The party has ended.', { exact: true }))
  created.delete(host)
}

async function checkLink(page, id) {
  await page.getByRole('searchbox').fill('https://youtu.be/' + id)
  await button(page, 'Check video').click()
  await visible(page.locator('.sb-result a.sb-attribution[href$="watch?v=' + id + '"]').last())
}

async function standalone(host) {
  await start(host, true)
  await capture(host, 'standalone')
  await host.getByRole('searchbox').fill('A song')
  await button(host, 'Search').click()
  const fallback = host.getByRole('link', { name: 'Search on YouTube' })
  await visible(fallback)
  assert((await fallback.getAttribute('href')).endsWith('A%20song%20karaoke'))
  await checkLink(host, first)
  await button(host, 'Play').click()
  await playing(host, first)
  await checkLink(host, second)
  assert.equal(await button(host, 'Preview').count(), 0, 'Do not interrupt active standalone playback.')
  await button(host, 'Add to queue').click()
  await visible(button(host, 'In queue'))
  await playing(host, first)
  await button(host, 'Skip').click()
  await visible(host.locator('.person').filter({ hasText: 'Sam' }))
  await button(host, 'Start now').click()
  await playing(host, second)
  assert.equal(await host.locator('[data-mock-video]').count(), 1)
  await host.locator('[data-mock-video]').dispatchEvent('fail-song')
  await visible(button(host, 'Replace song'))
  await checkLink(host, 'pk_TEST_003')
  await button(host, 'Replace song').click()
  await visible(host.getByText('Starting in 5', { exact: true }))
  await button(host, 'Pause').click()
  await visible(host.getByText('On hold', { exact: true }))
  await button(host, 'Resume').click()
  await playing(host, 'pk_TEST_003')
  await host.locator('[data-mock-video]').dispatchEvent('finish-song')
  await visible(host.locator('.solo-intro'))
  await end(host)
  console.log('Standalone playback, queue and handoff passed.')
}

async function reconnect() {
  const host = await device()
  await host.addInitScript(() => {
    window.WebSocket = class extends WebSocket {
      constructor(...args) {
        super(...args)
        window.testSocket = this
      }
    }
  })
  await start(host, true)
  await checkLink(host, first)
  await host.evaluate(() => {
    window.delayMockReady = true
  })
  const player = host.locator('[data-mock-video]')
  // Close the real local socket before dispatching callbacks in the same task,
  // so the reports cannot reach the room until the client reconnects.
  async function disconnected(...events) {
    await player.evaluate((node, events) => {
      window.testSocket.close()
      for (const event of events) node.dispatchEvent(new Event(event))
    }, events)
    await visible(host.getByText('Reconnecting to the party…'))
  }
  await button(host, 'Play').click()
  await disconnected('fail-song')
  await visible(button(host, 'Retry'))
  await button(host, 'Retry').click()
  await disconnected('block-song')
  await visible(button(host, 'Tap to play on this screen'))
  await button(host, 'Restart').click()
  await button(host, 'Tap to play on this screen').waitFor({ state: 'hidden' })
  await disconnected('play-song', 'finish-song')
  await visible(host.locator('.solo-intro'))

  // Some players have started playback before onReady and emit no second
  // playing event when asked to start again.
  await host.evaluate(() => {
    window.delayMockReady = false
    window.mockAlreadyPlaying = true
  })
  await button(host, 'Play').click()
  await visible(button(host, 'Pause'))
  await disconnected('finish-song')
  await visible(host.locator('.solo-intro'))
  await end(host)
  await host.context().close()
  console.log('Disconnected startup, blocked playback and completion recovery passed.')
}

async function party(host) {
  // Read only the pairing frame from this test room, as a substitute for
  // scanning the private QR code. The original host still has to confirm.
  let pairing
  host.on('websocket', (socket) => {
    if (!new URL(socket.url()).pathname.startsWith('/ws/')) return
    socket.on('framereceived', ({ payload }) => {
      const event = JSON.parse(String(payload))
      if (event.type === 'pair') pairing = event.token
    })
  })
  const code = await start(host, false)
  await visible(host.locator('.invite .qr'))
  await capture(host, 'host')
  await button(host, code).click()
  const share = host.getByRole('dialog', { name: 'Join ' + code })
  const invite = await share.locator('p').innerText()
  assert.equal(invite, origin + '/join/' + code)
  await button(share, 'Close').click()

  const guest = await device(true)
  await guest.goto(invite)
  await guest.getByLabel('Your singer name').fill('Sky')
  await button(guest, 'Join party').click()
  await visible(guest.getByRole('searchbox'))
  await capture(guest, 'guest')
  assert.equal(await button(guest, 'Settings').count(), 0)

  // Check density with a full title, channel, duration and favorite button.
  await guest.route('**/api/search?*', (route) =>
    route.fulfill({
      json: {
        videos: [{
          id: first, title: 'The Last Train', channel: 'Karaoke with a long channel name',
          ref: 'c'.repeat(32), available: true, duration: 181,
        }],
      },
    }), { times: 1 })
  const field = guest.getByRole('searchbox')
  await field.fill('Train')
  await button(guest, 'Search').click()
  const row = guest.locator('.sb-result')
  await visible(row.getByText('The Last Train', { exact: true }).first())
  assert((await row.boundingBox()).height <= 76)
  for (const label of ['Preview', 'Save to favorites — The Last Train', 'Add to queue']) {
    const bounds = await button(row, label).boundingBox()
    assert(bounds.width >= 44 && bounds.height >= 44 && bounds.x + bounds.width <= 390)
  }
  await field.fill('')

  const opened = host.context().waitForEvent('page')
  await host.getByRole('link', { name: 'Open stage in a new tab' }).click()
  const stage = await opened
  await button(stage, 'Use this screen').click()
  await visible(stage.locator('.invite .qr'))
  await visible(button(host, 'Use this screen'))

  await button(host, 'Settings').click()
  await host.getByLabel('Song requests').selectOption('review')
  await visible(host.getByText('Only versions outside the songbook need approval.'))
  await host.getByLabel('Auto-start after 5 seconds').click()
  await visible(host.getByRole('switch', { name: 'Auto-start after 5 seconds', checked: false }))
  await button(host, 'Pair host phone').click()
  await visible(host.getByRole('dialog').locator('.qr'))
  const remote = await device(true)
  assert(pairing, 'The host did not receive a pairing link.')
  await remote.goto(origin + '/pair/' + code + '#' + pairing)
  await button(host, 'Confirm host phone').click()
  await remote.waitForURL(origin + '/remote/' + code)
  await visible(button(remote, 'Settings'))

  await checkLink(guest, first)
  await button(guest, /^Save to favorites/).click()
  await visible(button(guest, /^Remove from favorites/))
  await guest.reload()
  await button(guest, 'Favorites').click()
  await visible(button(guest, /^Remove from favorites/))
  await button(guest, 'Request').click()
  await visible(button(guest, /^Waiting for host approval/))
  await button(remote, /^Queue/).click()
  await button(remote, /^Approve /).click()
  await visible(stage.locator('.person').filter({ hasText: 'Sky' }))
  await visible(stage.getByText('On hold', { exact: true }))
  await capture(stage, 'stage')
  await button(remote, 'Start now').click()
  await playing(stage, first)
  for (const page of [host, guest, remote]) assert.equal(await page.locator('[data-mock-video]').count(), 0)
  assert.equal(await button(guest, 'Skip').count(), 0)
  await button(remote, 'Pause').click()
  await playing(stage, first, 'paused')
  await button(remote, 'Resume').click()
  await playing(stage, first)
  await button(remote, 'Mute').click()
  await visible(stage.locator('[data-muted="yes"]'))
  await button(remote, 'Lock requests').click()
  await visible(guest.getByText(/The host has locked requests/))
  assert(await button(guest, 'Request').isDisabled())
  await button(remote, 'Skip').click()
  await visible(stage.locator('.invite .qr'))
  await end(host)
  await visible(guest.getByText('The party has ended.', { exact: true }))
  console.log('Guest invitations, favorites, pairing, review, stage and remote controls passed.')
}

try {
  await checkAdmin()
  const host = await device()
  await standalone(host)
  await reconnect()
  await party(host)
  assert.deepEqual(failures, [], 'Unexpected browser errors')
} catch (err) {
  // Avoid printing typed keys or a private pairing link in Playwright call logs.
  const safe = String(err.message)
    .replaceAll(HOST_KEY, '[redacted]')
    .replaceAll(ADMIN_KEY, '[redacted]')
    .replace(/(\/pair\/[A-Z2-9]{6}#)[\w-]+/g, '$1[redacted]')
  console.error(safe)
  process.exitCode = 1
} finally {
  for (const host of created)
    await end(host).catch(() => console.error('Close the unfinished local smoke room in Admin.'))
  await browser.close()
}
