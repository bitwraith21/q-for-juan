import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

const source = readFileSync(new URL('../.env.example', import.meta.url), 'utf8')
const secrets = {
  APP_KEY: 'base64:' + randomBytes(32).toString('base64'),
  DB_PASSWORD: randomBytes(32).toString('hex'),
  REVERB_APP_KEY: randomBytes(16).toString('hex'),
  REVERB_APP_SECRET: randomBytes(32).toString('hex'),
}
const configuration = source.replace(/^(APP_KEY|DB_PASSWORD|REVERB_APP_KEY|REVERB_APP_SECRET)=$/gm, (_, name) => name + '=' + secrets[name])
try {
  writeFileSync(new URL('../.env', import.meta.url), configuration, { flag: 'wx', mode: 0o600 })
  console.log('Created .env with fresh local credentials.')
} catch (error) {
  if (error.code !== 'EEXIST') throw error
  console.error('.env already exists and was preserved.')
  process.exitCode = 1
}
