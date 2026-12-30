// Run after npm run build. Serve only the local build and synthetic API responses.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const origin = 'https://library.invalid'
const first = { id: 'pk_TEST_001', title: 'Unavailable video', available: false, tags: ['First'] }
const replacement = { id: 'pk_TEST_002', title: 'Fresh title', available: true }
const check = Promise.withResolvers()
const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }))
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(8000)
  const button = (name) => page.getByRole('button', { name, exact: true })
  let rev = 1
  await page.route('**/*', async (route) => {
    const { origin: site, pathname } = new URL(route.request().url())
    if (site !== origin) return route.abort()
    if (pathname === '/admin') return route.fulfill({ path: 'dist/index.html' })
    if (pathname === '/api/access') return route.fulfill({ json: { admin: true } })
    if (pathname === '/api/admin/rooms') return route.fulfill({ json: { rooms: [] } })
    if (pathname === '/api/admin/catalog') {
      const video = rev === 1 ? first : { ...first, tags: ['Reloaded'], aliases: ['Other name'] }
      return route.fulfill({
        json: {
          book: { rev, lists: [], videos: [video] },
          publishedRev: rev,
          history: [rev],
          sources: [],
          review: [],
        },
      })
    }
    if (pathname === '/api/admin/videos') {
      const id = route.request().postDataJSON().ids[0]
      if (id === first.id) await check.promise
      return route.fulfill({ json: { videos: [{ ...replacement, id }] } })
    }
    if (pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: { error: 'Offline' } })
    return route.fulfill({ path: 'dist' + pathname })
  })

  await page.goto(origin + '/admin')
  await button('Songs').click()
  await page.getByRole('button', { name: /Unavailable video/ }).click()
  await page.getByLabel('Tags').fill('Edited, ')
  await page.getByLabel('Alternate titles').fill('Temporary')
  assert.equal(await page.getByLabel('Tags').inputValue(), 'Edited, ')

  const pending = page.waitForRequest(origin + '/api/admin/videos')
  await button('Check video').click()
  await pending
  await button('Checking…').waitFor()
  rev++
  page.once('dialog', (dialog) => dialog.accept())
  await button('Reload draft').click()
  await page.getByText('Published revision 2').waitFor()
  assert.equal(await page.getByLabel('Tags').inputValue(), 'Reloaded')
  assert.equal(await page.getByLabel('Alternate titles').inputValue(), 'Other name')

  check.resolve()
  await button('Check video').waitFor()
  assert(await button('Save draft').isDisabled())
  assert.equal(await page.getByLabel('Song title').inputValue(), 'Unavailable video')
  await button('Replace video').click()
  await page.getByRole('searchbox').fill('https://youtu.be/' + replacement.id)
  await button('Check video').click()
  page.once('dialog', (dialog) => dialog.accept())
  await button('Use replacement').click()
  assert.equal(await page.getByLabel('Song title').inputValue(), replacement.title)
  assert.equal(await page.getByLabel('Tags').inputValue(), 'Reloaded')
  console.log('Draft reload, obsolete video check and replacement title passed.')
} finally {
  check.resolve()
  await browser.close()
}
