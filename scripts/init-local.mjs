import { writeFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
const token = () => randomBytes(24).toString('base64url')
try {
  await writeFile(
    '.dev.vars',
    ['HOST_KEY=' + token(), 'ADMIN_KEY=' + token(), 'SESSION_SECRET=' + token(), 'YOUTUBE_API_KEY=', ''].join(
      '\n',
    ),
    { flag: 'wx', mode: 0o600 },
  )
  console.log('Local host and administrator keys saved in .dev.vars (ignored by Git).')
} catch (e) {
  if (e.code !== 'EEXIST') throw e
}
