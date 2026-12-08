import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

const base = new URL(process.env.PILOT_URL ?? 'http://localhost:8077')
assert(['localhost', '127.0.0.1'].includes(base.hostname), 'Run only against a disposable local pilot.')
const password = 'QforJuan-Pilot-2026'

class BrowserSession {
  cookies = new Map()
  csrf = ''

  async request(path, payload, expected = 200) {
    const response = await fetch(new URL(path, base), {
      method: payload ? 'POST' : 'GET',
      redirect: 'manual',
      body: payload ? JSON.stringify(payload) : undefined,
      headers: {
        Cookie: [...this.cookies].map(parts => parts.join('=')).join('; '),
        Accept: path === '/' ? 'text/html' : 'application/json',
        ...(payload ? { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': this.csrf } : {}),
      },
    })
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(';')[0]
      const separator = pair.indexOf('=')
      this.cookies.set(pair.slice(0, separator), pair.slice(separator + 1))
    }
    const body = await response.text()
    assert.equal(response.status, expected, path + ' ' + body.slice(0, 350))
    if (path === '/') {
      this.csrf = /name="csrf-token" content="([^"]+)"/.exec(body)?.[1]
      assert(this.csrf, 'Missing session token')
    }
    if (response.headers.get('content-type')?.includes('application/json')) return JSON.parse(body)
    return body
  }

  async login(role) {
    await this.request('/')
    await this.request('/login', { email: role + '@qforjuan.test', password }, 302)
    await this.request('/')
  }

  async pair(code) {
    await this.request('/')
    await this.request('/pair', { code }, 302)
    await this.request('/')
  }
}

const admin = new BrowserSession()
await admin.login('admin')
const tag = randomUUID().slice(0, 7).toUpperCase()
const branch = (await admin.request('/organization/branches', { name: 'QA ' + tag, code: tag, location: 'Local pilot', timezone: 'Asia/Manila' })).id
const settings = '/settings/' + branch
const queue = '/queue/' + branch
const counter = async (name, senior_only = false) => (await admin.request(settings + '/counters', { name, senior_only }, 201)).id
const one = await counter('Desk 1')
const two = await counter('Desk 2')
const three = await counter('Desk 3')
const seniorDesk = await counter('Senior Desk', true)
const service = async (name, prefix) => (await admin.request(settings + '/services', { name, prefix }, 201)).id
const shared = await service('Applications', 'QA')
const destination = await service('Payments', 'QB')
const hours = Object.fromEntries(Array.from({ length: 7 }, (_, index) => [index + 1, [['00:00', '24:00']]]))
const stages = [{ name: 'Intake', senior_enabled: true, counters: [one, two, seniorDesk] }, { name: 'Processing', senior_enabled: true, counters: [three] }]
const publisher = (id, version, preset, flow) => admin.request(settings + '/workflow/' + id, { version, preset, publish: true, senior_enabled: true, hours, stages: flow })
await publisher(shared, 0, 'multi-multi', stages)
await publisher(destination, 0, 'single-single', [{ name: 'Cashier', senior_enabled: true, counters: [three] }])
const key = randomUUID()
const issue = (id, priority, requestKey = randomUUID()) => admin.request(queue + '/issue', { key: requestKey, service_id: id, priority }, 201).then(result => result.ticket)
const [regular, retry] = await Promise.all([issue(shared, 'regular', key), issue(shared, 'regular', key)])
assert.deepEqual(retry, regular)
await admin.request(queue + '/issue', { key, service_id: shared, priority: 'senior' }, 409)
const firstSenior = await issue(shared, 'senior')
const secondSenior = await issue(shared, 'senior')
const snapshot = () => admin.request(queue)
const action = (desk, action, extra = {}, status = 200) => admin.request(queue + '/counters/' + desk, { key: randomUUID(), action, ...extra }, status)

await Promise.all([action(one, 'call'), action(two, 'call')])
const claimed = (await snapshot()).active.map(ticket => ticket.number).sort()
assert.deepEqual(claimed, [firstSenior.number, secondSenior.number].sort())
await action(one, 'call', {}, 409)
assert.equal((await action(seniorDesk, 'call')).message, 'No eligible tickets are waiting at this counter.')
const firstDesk = (await snapshot()).active.find(ticket => ticket.number === firstSenior.number).counter_id
const secondDesk = firstDesk === one ? two : one
await action(firstDesk, 'recall', { ticket_id: firstSenior.id })
await action(firstDesk, 'start', { ticket_id: firstSenior.id })
await publisher(shared, 1, 'multi-multi', [{ ...stages[0], name: 'New intake' }, { ...stages[1], name: 'New processing' }])
await action(firstDesk, 'complete', { ticket_id: firstSenior.id })
const advanced = (await snapshot()).waiting.find(ticket => ticket.id === firstSenior.id)
assert.equal(advanced.number, firstSenior.number)
assert.equal(advanced.priority, 'senior')
assert.equal(advanced.stage, 'Processing')
const afterPublish = await issue(shared, 'regular')
assert.equal((await snapshot()).waiting.find(ticket => ticket.id === afterPublish.id).stage, 'New intake')
await action(three, 'call')
assert.equal((await snapshot()).active.find(ticket => ticket.counter_id === three).id, firstSenior.id)
await action(three, 'transfer', { ticket_id: firstSenior.id, service_id: destination, reason: 'Pilot transfer test' })
const transferred = (await snapshot()).waiting.find(ticket => ticket.id === firstSenior.id)
assert.equal(transferred.number, firstSenior.number)
assert.equal(transferred.service, 'Payments')
assert.equal(transferred.priority, 'senior')
await action(secondDesk, 'no_show', { ticket_id: secondSenior.id, reason: 'Customer was absent during the pilot' })
await action(secondDesk, 'call')
assert.equal((await snapshot()).active.find(ticket => ticket.counter_id === secondDesk).id, regular.id)
await action(secondDesk, 'return', { ticket_id: regular.id, reason: 'Pilot return test' })
await admin.request(queue + '/waiting', { key: randomUUID(), ticket_id: regular.id, action: 'priority', priority: 'senior', verification: 'verified', reason: 'Pilot eligibility test' })
await action(seniorDesk, 'call')
assert.equal((await snapshot()).active.find(ticket => ticket.counter_id === seniorDesk).id, regular.id)
await action(three, 'pause', { reason: 'Pilot counter pause' })
await action(three, 'call', {}, 409)
await action(three, 'open')
await action(three, 'call')
await action(three, 'start', { ticket_id: firstSenior.id })
await action(three, 'complete', { ticket_id: firstSenior.id })

const operator = new BrowserSession()
await operator.login('operator')
await operator.request(queue, undefined, 403)
await operator.request('/broadcasting/auth', { socket_id: '123.456', channel_name: 'private-branch.' + branch }, 403)
const operatorView = await operator.request('/queue/1')
assert.equal(operatorView.counters.length, 2)
const manila = await admin.request('/queue/1')
const unassigned = manila.counters.find(item => !operatorView.counters.some(assigned => assigned.id === item.id))
await operator.request('/queue/1/counters/' + unassigned.id, { key: randomUUID(), action: 'call' }, 403)

const tv = new BrowserSession()
await tv.pair('pilot-MNL-tv')
const publicData = await tv.request('/queue/1')
assert.deepEqual(Object.keys(publicData).sort(), ['calls', 'server_time'])
assert.deepEqual(Object.keys(publicData.calls[0]).sort(), ['counter', 'id', 'number'])
await tv.request('/queue/1/issue', { key: randomUUID(), service_id: manila.services[0].id, priority: 'regular' }, 403)
await tv.request(queue, undefined, 403)
const iso = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Manila' }).format(new Date())
const report = await admin.request('/reports?branch=' + branch + '&from=' + iso + '&to=' + iso)
assert.equal(report.rows.reduce((sum, row) => sum + Number(row.completed), 0), 1)
assert.equal(report.rows.reduce((sum, row) => sum + Number(row.no_shows), 0), 1)
const csv = await admin.request('/reports?format=csv&branch=' + branch + '&from=' + iso + '&to=' + iso)
assert.match(csv, /wait_seconds,service_seconds/)
const burst = Number(process.env.PILOT_BURST ?? '0')
assert(Number.isInteger(burst) && burst >= 0 && burst <= 500, 'PILOT_BURST must be an integer from 0 to 500.')
if (burst) {
  const observations = await Promise.all(Array.from({ length: burst }, async () => {
    const started = performance.now()
    const ticket = await issue(destination, 'regular')
    return { number: ticket.number, milliseconds: performance.now() - started }
  }))
  const durations = observations.map(item => item.milliseconds).sort((a, b) => a - b)
  assert.equal(new Set(observations.map(item => item.number)).size, burst)
  console.log('Synthetic issue burst:', { requests: burst, p95_milliseconds: Math.round(durations[Math.ceil(burst * .95) - 1]) })
}
console.log('Passed PostgreSQL HTTP acceptance: concurrency, replay, ordering, stage version and priority, transfer, restrictions, public display data, reports and CSV.')
