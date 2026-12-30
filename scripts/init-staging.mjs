import { writeFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
const names = ['HOST_KEY', 'ADMIN_KEY', 'SESSION_SECRET', 'STAGING_KEY']
const keys = Object.fromEntries(names.map((name) => [name, randomBytes(24).toString('base64url')]))
try {
  await writeFile('.dev.vars.staging.json', JSON.stringify(keys, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  console.log('New staging credentials generated in .dev.vars.staging.json. Keep this file private.')
} catch (err) {
  if (err.code !== 'EEXIST') throw err
  console.log('Using the existing .dev.vars.staging.json without changing credentials.')
}
