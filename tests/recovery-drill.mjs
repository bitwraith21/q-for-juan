import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { setTimeout } from 'node:timers/promises'
import { performance } from 'node:perf_hooks'

const project = process.env.PILOT_PROJECT ?? 'qforjuan'
const base = new URL(process.env.PILOT_URL ?? 'http://localhost:8077')
assert(['localhost', '127.0.0.1'].includes(base.hostname), 'Use a local disposable pilot.')
const compose = (...args) => execFileSync('docker', ['compose', '-p', project, ...args], { encoding: 'utf8' }).trim()
const sql = input => execFileSync('docker', [
  'compose', '-p', project, 'exec', '-T', 'db', 'sh', '-c',
  'psql -XqAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"',
], { input, encoding: 'utf8' }).trim()
assert.equal(compose('exec', '-T', 'app', 'printenv', 'QUEUE_DEMO'), 'true', 'This drill requires the pilot flag.')

let csrf = ''
const cookies = new Map()
async function request(path, payload, status = 200) {
  const response = await fetch(new URL(path, base), {
    method: payload ? 'POST' : 'GET', redirect: 'manual',
    body: payload ? JSON.stringify(payload) : undefined,
    headers: {
      Cookie: [...cookies].map(parts => parts.join('=')).join('; '),
      Accept: path === '/' ? 'text/html' : 'application/json',
      ...(payload ? { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': csrf } : {}),
    },
  })
  for (const cookie of response.headers.getSetCookie()) {
    const pair = cookie.split(';')[0]
    cookies.set(pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1))
  }
  const body = await response.text()
  assert.equal(response.status, status, body.slice(0, 450))
  if (path === '/') csrf = /name="csrf-token" content="([^"]+)"/.exec(body)?.[1]
  if (response.headers.get('content-type')?.includes('application/json')) return JSON.parse(body)
}

async function job(kind, data = {}) {
  const before = (await request('/recovery')).runs[0]?.id ?? 0
  const start = performance.now()
  await request('/recovery', { kind, ...data }, 202)
  for (let attempt = 0; attempt < 60; attempt++) {
    const state = await request('/recovery')
    const record = state.runs.find(run => run.kind === kind && run.id > before)
    if (record?.state === 'failed') throw new Error(kind + ' failed: ' + record.result)
    if (record?.state === 'succeeded') return { record, seconds: (performance.now() - start) / 1000, state }
    await setTimeout(1000)
  }
  throw new Error(kind + ' exceeded the 60-second local lab wait.')
}

await request('/')
await request('/login', { email: 'it@qforjuan.test', password: 'QforJuan-Pilot-2026' }, 302)
await request('/')
assert.equal((await request('/recovery')).driver, 'pgbackrest')
assert.equal(sql("SELECT count(*) FROM branches WHERE code IN ('PITR-DRILL', 'PITR-LATE');"), '0')
const backup = await job('backup')
assert.ok(backup.state.last_backup.backup_label)
assert.ok(backup.state.recoverable_at)

try {
  sql("INSERT INTO branches (code, name) VALUES ('PITR-DRILL', 'Disposable restore marker');")
  await setTimeout(1200)
  const target = sql("SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS') || 'Z';")
  await setTimeout(1200)
  sql("INSERT INTO branches (code, name) VALUES ('PITR-LATE', 'Disposable post-target marker');")
  const deletionTime = sql("DELETE FROM branches WHERE code = 'PITR-DRILL'; SELECT clock_timestamp();")
  assert.equal(sql("SELECT count(*) FROM branches WHERE code = 'PITR-DRILL';"), '0')
  sql('SELECT pg_switch_wal();')
  const restored = await job('restore', { target_at: target })
  const evidence = JSON.parse(restored.record.result).verified
  assert.equal(evidence.isolated, true)
  assert.equal(evidence.drill_marker, true)
  assert.equal(evidence.post_target_marker, false)
  assert.equal(sql("SELECT count(*) FROM branches WHERE code = 'PITR-DRILL';"), '0')
  assert.equal(sql("SELECT count(*) FROM branches WHERE code = 'PITR-LATE';"), '1')
  const snapshot = await job('restore', { backup_label: backup.state.last_backup.backup_label })
  const earlier = JSON.parse(snapshot.record.result).verified
  assert.equal(earlier.isolated, true)
  assert.equal(earlier.drill_marker, false)
  assert.equal(earlier.post_target_marker, false)
  console.log(JSON.stringify({
    backup_seconds: Number(backup.seconds.toFixed(1)), isolated_restore_seconds: Number(restored.seconds.toFixed(1)),
    isolated_snapshot_restore_seconds: Number(snapshot.seconds.toFixed(1)),
    selected_recovery_point: target,
    simulated_data_loss_window_seconds: Number(((new Date(deletionTime).getTime() - new Date(target).getTime()) / 1000).toFixed(1)),
    post_target_test_rows_absent_in_restore: 1, evidence,
  }, null, 2))
} finally {
  sql("DELETE FROM branches WHERE code IN ('PITR-DRILL', 'PITR-LATE') AND name LIKE 'Disposable %';")
}
