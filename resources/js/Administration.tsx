import { ArrowDown, ArrowUp, Download, HardDrive, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { dateTime, Pill } from './Dashboard'
import { api } from './live'
import { CommercialLibrary, DeviceList, type Commercial, type Device } from './DeviceAdmin'
import { KioskForms, type KioskService } from './KioskAdmin'
import IndustrySetup from './IndustrySetup'
import type { Branch, Counter, Priority } from './types'

type Banner = (message: string, error?: boolean) => void
type Stage = { name: string; senior_enabled: boolean; counters: number[] }
type Workflow = { version: number; preset: string; senior_enabled: boolean; stages: Stage[]; hours: Record<number, [string, string][]> }
type User = { id: number; name: string; email: string; role: string; branches: number[]; counters: number[] }
type Settings = {
  services: (KioskService & { workflow: Workflow | null })[]
  counters: Counter[]; templates: { id: number; name: string; description: string }[]
  devices: Device[]; commercials: Commercial[]
  organization_counters: { id: number; name: string; branch_id: number }[]
  priority: Priority; users: User[]
}
const presets: Record<string, string> = {
  'single-single': 'Single-channel, single-phase', 'multi-single': 'Multi-channel, single-phase',
  'single-multi': 'Single-channel, multi-phase', 'multi-multi': 'Multi-channel, multi-phase',
}
const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

function WorkflowEditor({ service, counters, save }: {
  service: Settings['services'][number]; counters: Counter[]; save: (data: object) => Promise<boolean>
}) {
  const [draft, setDraft] = useState<Workflow>(service.workflow ?? {
    version: 0, preset: 'single-single', senior_enabled: true,
    stages: [{ name: 'Service', senior_enabled: true, counters: counters[0] ? [counters[0].id] : [] }],
    hours: Object.fromEntries(days.map((_, index) => [index + 1, index < 5 ? [['08:00', '17:00']] : []])),
  })
  const [preview, setPreview] = useState(false)
  const update = (value: Partial<Workflow>) => { setDraft({ ...draft, ...value }); setPreview(false) }
  const updateStage = (position: number, value: Partial<Stage>) => update({ stages: draft.stages.map((stage, index) => index === position ? { ...stage, ...value } : stage) })
  const shift = (position: number, delta: number) => {
    const stages = [...draft.stages]
    ;[stages[position], stages[position + delta]] = [stages[position + delta], stages[position]]
    update({ stages })
  }
  return <div className="work-editor">
    <div className="form-grid"><label>Queue preset<select value={draft.preset} onChange={event => update({ preset: event.target.value })}>{Object.entries(presets).map(([key, title]) => <option key={key} value={key}>{title}</option>)}</select></label>
      <label className="check"><input type="checkbox" checked={draft.senior_enabled} onChange={event => update({ senior_enabled: event.target.checked })} /> Enable Senior Priority for this service</label></div>
    <h3>Stages</h3>
    {draft.stages.map((stage, index) => <div className="stage" key={index}>
      <div className="stage-top"><label>Stage {index + 1}<input value={stage.name} onChange={event => updateStage(index, { name: event.target.value })} /></label>
        <button className="icon-button" disabled={index === 0} onClick={() => shift(index, -1)} aria-label="Move stage up"><ArrowUp size={16} /></button>
        <button className="icon-button" disabled={index === draft.stages.length - 1} onClick={() => shift(index, 1)} aria-label="Move stage down"><ArrowDown size={16} /></button>
        <button className="icon-button" disabled={draft.stages.length < 2} onClick={() => update({ stages: draft.stages.filter((_, item) => item !== index) })} aria-label="Remove stage"><Trash2 size={16} /></button></div>
      <div className="checks">{counters.map(counter => <label className="check" key={counter.id}><input type="checkbox" checked={stage.counters.includes(counter.id)} onChange={event => updateStage(index, { counters: event.target.checked ? [...stage.counters, counter.id] : stage.counters.filter(id => id !== counter.id) })} />{counter.name}</label>)}</div>
      <label className="check"><input type="checkbox" checked={stage.senior_enabled} onChange={event => updateStage(index, { senior_enabled: event.target.checked })} /> Give senior tickets priority at this stage</label>
    </div>)}
    <button className="button" disabled={draft.stages.length >= 12} onClick={() => update({ stages: [...draft.stages, { name: '', senior_enabled: true, counters: [] }] })}><Plus size={16} /> Add stage</button>
    <details className="hours"><summary>Operating hours</summary>{days.map((day, index) => {
      const number = index + 1
      const periods = draft.hours[number] ?? []
      const change = (values: [string, string][]) => update({ hours: { ...draft.hours, [number]: values } })
      return <div className="hours-row" key={day}><strong>{day}</strong><div>{periods.map(([start, end], slot) => <div className="buttons" key={slot}>
        <input aria-label={day + ' opens'} type="time" value={start} onChange={event => change(periods.map((period, at) => at === slot ? [event.target.value, end] : period))} />
        <span>to</span><input aria-label={day + ' closes, HH:MM'} type="text" pattern="[0-9]{2}:[0-9]{2}" value={end} onChange={event => change(periods.map((period, at) => at === slot ? [start, event.target.value] : period))} />
        <button className="icon-button" aria-label={'Remove ' + day + ' hours'} onClick={() => change(periods.filter((_, at) => at !== slot))}><Trash2 size={15} /></button>
      </div>)}{!periods.length && <small>Closed</small>}</div><button className="text-button" disabled={periods.length >= 6} onClick={() => change([...periods, ['08:00', '17:00']])}>Add hours</button></div>
    })}</details>
    {preview && <div className="preview"><strong>Version {draft.version + 1} preview</strong><ol>{draft.stages.map((stage, index) => <li key={index}>{stage.name} · {stage.counters.map(id => counters.find(counter => counter.id === id)?.name).join(', ')}</li>)}</ol></div>}
    <div className="buttons"><button className="button" onClick={async () => setPreview(await save({ ...draft, publish: false }))}>Preview workflow</button><button className="button primary" disabled={!preview} onClick={async () => { if (await save({ ...draft, publish: true })) setPreview(false) }}>Publish workflow</button></div>
  </div>
}

export function BranchSettings({ branch, branches, hq, notify, refresh, preview }: { branch: Branch; branches: Branch[]; hq: boolean; notify: Banner; refresh: () => void; preview: () => void }) {
  const [data, setData] = useState<Settings>()
  const [service, selectService] = useState<number>()
  const [code, setCode] = useState('')
  const tabs = ['industry', 'workflows', 'counters', 'devices', 'commercials', 'kiosk', ...(hq ? ['organization', 'staff'] : [])]
  const [tab, setTab] = useState(() => tabs.find(name => name === new URLSearchParams(location.search).get('tab')) ?? 'workflows')
  const [userId, setUserId] = useState(0)
  const [selectedBranches, setSelectedBranches] = useState<number[]>([])
  const load = async () => api<Settings>('/settings/' + branch.id).then(setData).catch(error => notify(error.message, true))
  useEffect(() => { void load() }, [branch.id])
  async function save(path: string, input: object, reload = true) {
    try {
      const result = await api<{ message: string; code?: string }>(path, input)
      if (result.code) setCode(result.code)
      notify(result.message)
      if (reload) {
        await load()
        refresh()
      }
      return true
    } catch (error) { notify((error as Error).message, true); return false }
  }
  const base = '/settings/' + branch.id
  const activeServices = data?.services.filter(item => !item.archived_at) ?? []
  const selected = activeServices.find(item => item.id === service) ?? activeServices[0]
  const openTab = (name: string) => {
    setCode(''); setTab(name)
    const url = new URL(location.href)
    url.searchParams.set('tab', name)
    history.replaceState(history.state, '', url)
  }
  const form = (submit: (data: FormData) => Promise<unknown>) => async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const element = event.currentTarget
    await submit(new FormData(element))
  }
  const currentUser = data?.users.find(user => user.id === userId)
  return <>
    <div className="page-title"><span className="eyebrow">ADMINISTRATION</span><h1>Settings</h1><p>Manage workflows, counters, and connected devices for {branch.name}.</p></div>
    <div className="tabs">{tabs.map(name => <button key={name} className={tab === name ? 'selected' : ''} onClick={() => openTab(name)}>
      {({ kiosk: 'Kiosk forms', industry: 'Industry setup' } as Record<string, string>)[name] ?? name}
    </button>)}</div>
    {!data && <p className="card empty">Loading settings…</p>}
    {data && tab === 'workflows' && <div className="settings-grid">
      <section className="card padded"><h2>Workflow editor</h2>{selected ? <>
        <label>Service<select value={selected.id} onChange={event => selectService(Number(event.target.value))}>{activeServices.map(item => <option key={item.id} value={item.id}>{item.name}{item.workflow ? ' · v' + item.workflow.version : ' · Unpublished'}</option>)}</select></label>
        <WorkflowEditor key={selected.id + ':' + (selected.workflow?.version ?? 0)} service={selected} counters={data.counters}
          save={input => save(base + '/workflow/' + selected.id, input, !!(input as { publish: boolean }).publish)} />
      </> : <><p>Start by adding a service and a counter.</p><button className="button" onClick={() => openTab('industry')}>Browse industry presets</button></>}</section>
      <section className="card padded"><h2>Add service</h2><form onSubmit={form(fields => save(base + '/services', { ...Object.fromEntries(fields), template_id: Number(fields.get('template_id')) || null }))}>
        <label>Service name<input name="name" required /></label><label>Ticket prefix<input name="prefix" required pattern="[A-Z0-9]{1,8}" placeholder="A" /></label><label>Description<input name="description" /></label>
        <label>Shared template<select name="template_id"><option value="">No template</option>{data.templates.map(template => <option key={template.id} value={template.id}>{template.name}</option>)}</select></label><button className="button primary"><Plus size={17} /> Add service</button>
      </form></section>
    </div>}
    {data && tab === 'industry' && <IndustrySetup branch={branch} notify={notify} onApplied={async () => { await load(); refresh() }}
      edit={() => openTab('workflows')} />}
    {data && tab === 'counters' && <div className="settings-grid"><section className="card padded"><h2>Branch counters</h2>{data.counters.map(counter => <div className="list-line" key={counter.id}><strong>{counter.name}</strong><Pill tone={counter.senior_only ? 'amber' : 'gray'}>{counter.senior_only ? 'Senior only' : 'Shared'}</Pill></div>)}</section>
      <section className="card padded"><h2>Add counter</h2><form onSubmit={form(fields => save(base + '/counters', { name: fields.get('name'), senior_only: fields.get('senior') === 'on' }))}><label>Counter name<input name="name" required /></label><label className="check"><input name="senior" type="checkbox" /> Senior tickets only</label><button className="button primary">Add counter</button></form></section></div>}
    {data && tab === 'devices' && <div className="settings-grid">
      <section className="card padded"><h2>Branch devices</h2>
        <button type="button" className="text-button" onClick={() => openTab('commercials')}>Open commercial library</button>
        <DeviceList base={base} devices={data.devices} library={data.commercials} save={save} notify={notify} refresh={refresh} />
      </section>
      <section className="card padded"><h2>Create pairing code</h2><p>On the device’s sign-in screen, select <strong>Pair a kiosk or TV</strong> and enter the generated code.</p><form onSubmit={form(fields => save(base + '/devices', Object.fromEntries(fields)))}><label>Device name<input name="name" required /></label><label>Device type<select name="kind"><option value="kiosk">Kiosk</option><option value="tv">TV display</option></select></label><button className="button primary">Create code</button></form>
        {code && <div className="preview pairing-code"><strong>Pairing code</strong><code>{code}</code>{navigator.clipboard && <button className="text-button" onClick={() => void navigator.clipboard.writeText(code).then(() => notify('Pairing code copied.')).catch(() => notify('Select the code to copy it.', true))}>Copy code</button>}</div>}
      </section>
    </div>}
    {data && tab === 'commercials' && <CommercialLibrary base={base} library={data.commercials} save={save} />}
    {data && tab === 'kiosk' && <KioskForms base={base} services={data.services} save={save} preview={preview} workflow={id => {
      selectService(id); openTab('workflows')
    }} />}
    {data && tab === 'organization' && <div className="settings-grid">
      <section className="card padded"><h2>Senior Priority policy</h2><form key={JSON.stringify(data.priority)} onSubmit={form(fields => save('/organization/priority', {
        enabled: fields.get('enabled') === 'on', verification_required: fields.get('verification') === 'on', eligibility: fields.get('eligibility'),
      }))}><label className="check"><input name="enabled" type="checkbox" defaultChecked={data.priority.enabled} /> Enable Senior Priority</label><label>Eligibility wording<textarea name="eligibility" defaultValue={data.priority.eligibility} required /></label><label className="check"><input name="verification" type="checkbox" defaultChecked={data.priority.verification_required} /> Require staff verification</label><button className="button primary">Save policy</button></form></section>
      <section className="card padded"><h2>Shared service templates</h2>{data.templates.map(item => <div key={item.id} className="list-line"><span>{item.name}</span></div>)}<form onSubmit={form(fields => save('/organization/templates', Object.fromEntries(fields)))}><label>Template name<input name="name" required /></label><label>Description<input name="description" required /></label><button className="button primary">Add template</button></form></section>
      <section className="card padded"><h2>Add branch</h2><form onSubmit={form(async fields => { if (await save('/organization/branches', Object.fromEntries(fields), false)) location.reload() })}><label>Branch name<input name="name" required /></label><label>Branch code<input name="code" pattern="[A-Z0-9-]{1,12}" required /></label><label>Location<input name="location" required /></label><label>Time zone<input name="timezone" defaultValue="Asia/Manila" required /></label><button className="button primary">Add branch</button></form></section>
    </div>}
    {data && tab === 'staff' && <section className="card padded"><h2>Staff access</h2><label>Account<select value={userId} onChange={event => { const id = Number(event.target.value); setUserId(id); setSelectedBranches(data.users.find(item => item.id === id)?.branches ?? []) }}><option value={0}>New staff account</option>{data.users.map(user => <option value={user.id} key={user.id}>{user.name} · {user.role.replaceAll('_', ' ')}</option>)}</select></label>
      <form key={userId} onSubmit={form(fields => save('/organization/users', { ...Object.fromEntries(fields), id: userId || null, branches: selectedBranches, counters: fields.getAll('counter').map(Number) }))}>
        <div className="form-grid"><label>Full name<input name="name" defaultValue={currentUser?.name} required /></label><label>Email<input name="email" type="email" defaultValue={currentUser?.email} required /></label>
          <label>{userId ? 'New password (optional)' : 'Temporary password'}<input name="password" type="password" minLength={12} autoComplete="new-password" required={!userId} /></label><label>Role<select name="role" defaultValue={currentUser?.role ?? 'operator'}><option value="operator">Operator</option><option value="manager">Branch manager</option><option value="hq_admin">HQ administrator</option><option value="hq_it">HQ IT</option></select></label></div>
        <h3>Branches</h3><div className="checks">{branches.map(item => <label key={item.id} className="check"><input type="checkbox" checked={selectedBranches.includes(item.id)} onChange={event => setSelectedBranches(event.target.checked ? [...selectedBranches, item.id] : selectedBranches.filter(id => id !== item.id))} />{item.name}</label>)}</div>
        <h3>Operator counters</h3><div className="checks">{data.organization_counters.filter(item => selectedBranches.includes(item.branch_id)).map(item => <label key={item.id} className="check"><input type="checkbox" name="counter" value={item.id} defaultChecked={currentUser?.counters.includes(item.id)} />{branches.find(location => location.id === item.branch_id)?.code} · {item.name}</label>)}</div>
        <button className="button primary">Save staff account</button>
      </form></section>}
  </>
}

function localDay(timezone: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}
type Report = { branch: string; service: string; date: string; priority: string; visits: number; completed: number; no_shows: number; wait_seconds: number | null; service_seconds: number | null }
export function Reports({ branches, branch, notify }: { branches: Branch[]; branch: Branch; notify: Banner }) {
  const [filters, setFilters] = useState({ branch: '', service: '', from: localDay(branch.timezone), to: localDay(branch.timezone), priority: '' })
  const [rows, setRows] = useState<Report[]>([])
  const [services, setServices] = useState<{ id: number; branch_id: number; name: string }[]>([])
  const reportQuery = new URLSearchParams(Object.entries(filters).filter(([, value]) => value)).toString()
  const load = () => api<{ rows: Report[]; services: typeof services }>('/reports?' + reportQuery).then(result => { setRows(result.rows); setServices(result.services) }).catch(error => notify(error.message, true))
  useEffect(() => { void load() }, [])
  return <><div className="page-title"><span className="eyebrow">PERFORMANCE</span><h1>Reports</h1><p>Review waiting times, service times, completions, and no-shows.</p></div>
    <section className="card padded"><form onSubmit={event => { event.preventDefault(); void load() }}>
      <div className="report-filters"><label>Branch<select value={filters.branch} onChange={event => setFilters({ ...filters, branch: event.target.value, service: '' })}><option value="">All assigned branches</option>{branches.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
        <label>Service<select value={filters.service} onChange={event => setFilters({ ...filters, service: event.target.value })}><option value="">All services</option>{services.filter(item => !filters.branch || item.branch_id === Number(filters.branch)).map(item => <option key={item.id} value={item.id}>{!filters.branch ? branches.find(location => location.id === item.branch_id)?.code + ' · ' : ''}{item.name}</option>)}</select></label>
        <label>From<input type="date" value={filters.from} onChange={event => setFilters({ ...filters, from: event.target.value })} required /></label><label>To<input type="date" value={filters.to} onChange={event => setFilters({ ...filters, to: event.target.value })} required /></label>
        <label>Priority<select value={filters.priority} onChange={event => setFilters({ ...filters, priority: event.target.value })}><option value="">All categories</option><option value="regular">Regular</option><option value="senior">Senior Priority</option></select></label></div>
      <div className="buttons"><button className="button primary">Run report</button><a className="button" href={'/reports?' + reportQuery + '&format=csv'}><Download size={17} /> Export CSV</a></div>
    </form></section>
    <section className="card table-wrap"><table><thead><tr>{['Date', 'Branch', 'Service', 'Priority', 'Visits', 'Completed', 'No-shows', 'Avg. wait', 'Avg. service'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>
      {rows.map((row, index) => <tr key={index}><td>{row.date}</td><td>{row.branch}</td><td>{row.service}</td><td><Pill tone={row.priority === 'senior' ? 'amber' : 'gray'}>{row.priority}</Pill></td><td>{row.visits}</td><td>{row.completed}</td><td>{row.no_shows}</td><td>{row.wait_seconds == null ? '—' : row.wait_seconds + ' s'}</td><td>{row.service_seconds == null ? '—' : row.service_seconds + ' s'}</td></tr>)}
      {!rows.length && <tr><td colSpan={9} className="empty">No data matches these filters.</td></tr>}</tbody></table>{rows.length === 500 && <p className="padded muted">Showing 500 rows. Export CSV for the full report.</p>}</section></>
}

type RecoveryRun = { id: number; kind: string; state: string; backup_label: string | null; result: string | null; created_at: string; finished_at: string | null }
type RecoveryData = { driver: string; last_backup: RecoveryRun | null; recoverable_at: string | null; runs: RecoveryRun[]; backups: { backup_label: string }[] }
export function Recovery({ notify }: { notify: Banner }) {
  const [data, setData] = useState<RecoveryData>()
  const [method, setMethod] = useState('backup')
  const [busy, setBusy] = useState(false)
  const load = () => api<RecoveryData>('/recovery').then(setData).catch(error => notify(error.message, true))
  useEffect(() => {
    void load()
    const timer = window.setInterval(load, 7000)
    return () => clearInterval(timer)
  }, [])
  async function request(payload: object) {
    if (busy) return
    setBusy(true)
    try { notify((await api<{ message: string }>('/recovery', payload)).message); await load() }
    catch (error) { notify((error as Error).message, true) }
    finally { setBusy(false) }
  }
  return <>
    <div className="page-title"><span className="eyebrow">HEADQUARTERS IT</span><h1>Backup and Recovery</h1><p>Check recovery coverage, run backups, and verify restores.</p></div>
    <div className="settings-grid"><section className="card padded"><div className="tile indigo"><HardDrive size={21} /></div><h2>Backup status</h2><p>Last successful backup <strong>{dateTime(data?.last_backup?.finished_at)}</strong></p><p>Latest recoverable time <strong>{dateTime(data?.recoverable_at)}</strong></p><p>Provider <strong>{data?.driver ?? 'Loading'}</strong></p><div className="buttons"><button className="button primary" disabled={busy || !data || data.driver === 'disabled'} onClick={() => void request({ kind: 'backup' })}>Back up now</button><button className="button" onClick={() => void load()}><RefreshCw size={16} /> Refresh</button></div></section>
      <section className="card padded"><div className="tile green"><ShieldCheck size={21} /></div><h2>Restore to test environment</h2><form onSubmit={event => {
        event.preventDefault(); const fields = new FormData(event.currentTarget)
        void request({ kind: 'restore', ...(method === 'backup' ? { backup_label: fields.get('backup') } : { target_at: new Date(String(fields.get('target'))).toISOString() }) })
      }}><label>Recovery source<select value={method} onChange={event => setMethod(event.target.value)}><option value="backup">Successful backup</option><option value="time">Point in time</option></select></label>
        {method === 'backup' ? <label>Backup<select name="backup" required><option value="">Select a backup</option>{data?.backups.map((item, index) => <option key={index}>{item.backup_label}</option>)}</select></label> : <label>Recovery timestamp (this device’s time zone)<input name="target" type="datetime-local" required step="1" /></label>}
        <button className="button primary" disabled={busy || !data || data.driver === 'disabled'}>Restore to test environment</button></form></section></div>
    <section className="card"><div className="card-heading"><div><h2>Job history</h2><p>Recent backup and restore runs</p></div></div><div className="table-wrap"><table><thead><tr><th>Job</th><th>Status</th><th>Requested</th><th>Finished</th><th>Result</th></tr></thead><tbody>
      {data?.runs.map(job => <tr key={job.id}><td>#{job.id} {job.kind.replaceAll('_', ' ')}</td><td><Pill tone={job.state === 'succeeded' ? 'green' : job.state === 'failed' ? 'red' : 'indigo'}>{job.state}</Pill></td><td>{dateTime(job.created_at)}</td><td>{dateTime(job.finished_at)}</td><td className="wrap-cell">{job.result ?? job.backup_label ?? '—'}</td></tr>)}
      {!data?.runs.length && <tr><td className="empty" colSpan={5}>No recovery jobs have run.</td></tr>}</tbody></table></div></section>
  </>
}
