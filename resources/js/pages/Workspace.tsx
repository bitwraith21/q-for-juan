import { Head, router } from '@inertiajs/react'
import { BarChart3, Building2, ChevronDown, CircleHelp, ClipboardList, HardDrive, LayoutDashboard, LogOut, Menu, Monitor, Plus, Radio, ScanLine, Settings, Ticket, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import Dashboard, { dateTime } from '../Dashboard'
import { BranchSettings, Recovery, Reports } from '../Administration'
import { CounterConsole, Display, Ticketing, type Run } from '../Operations'
import { AuditLog } from '../KioskAdmin'
import { clearTvMedia } from '../TvPlaylist'
import { api, queueCommand, RequestError, useLive } from '../live'
import type { Branch, Identity, Snapshot, Socket } from '../types'

const names: Record<string, string> = { hq_admin: 'HQ administrator', hq_it: 'HQ IT', manager: 'Branch manager', operator: 'Operator' }
const navigation = [
  { key: 'overview', label: 'Overview', icon: LayoutDashboard },
  { key: 'counter', label: 'Counter console', icon: Radio },
  { key: 'reception', label: 'Issue ticket', icon: Ticket },
  { key: 'display', label: 'TV display', icon: Monitor },
  { key: 'kiosk-preview', label: 'Kiosk preview', icon: ScanLine, roles: ['hq_admin', 'hq_it', 'manager'] },
  { key: 'reports', label: 'Reports', icon: BarChart3, roles: ['hq_admin', 'hq_it', 'manager'] },
  { key: 'settings', label: 'Settings', icon: Settings, roles: ['hq_admin', 'manager'] },
  { key: 'audit', label: 'Audit log', icon: ClipboardList, roles: ['hq_admin', 'hq_it', 'manager'] },
  { key: 'recovery', label: 'Backup & recovery', icon: HardDrive, roles: ['hq_it'] },
]

function Brand() {
  return <div className="wordmark"><span className="brand-icon"><Ticket size={22} /></span><div><strong>Q for Juan</strong><small>Queue management</small></div></div>
}

function KioskPreview({ branch, snapshot, run }: { branch: Branch; snapshot?: Snapshot; run: Run }) {
  const [access, setAccess] = useState<'checking' | 'allowed' | 'denied'>('checking')
  useEffect(() => {
    let active = true
    void api('/settings/' + branch.id + '/kiosk-preview').then(() => { if (active) setAccess('allowed') })
      .catch(() => { if (active) setAccess('denied') })
    return () => { active = false }
  }, [branch.id])
  if (access !== 'allowed') return <p role="status">{access === 'checking' ? 'Opening kiosk preview…' : 'Kiosk preview is unavailable.'}</p>
  return <section className="kiosk">
    <div className="preview"><strong>Kiosk preview</strong><p>Use example values. This preview does not issue tickets or save answers.</p></div>
    <Ticketing branch={branch} data={snapshot} available run={run} kiosk preview />
  </section>
}

export default function Workspace({ identity, branches, socket }: { identity: Identity; branches: Branch[]; socket: Socket }) {
  const nav = navigation.filter(item => !item.roles || item.roles.includes(identity.role))
  const [branchId, setBranch] = useState(() => Number(localStorage.getItem('qf-branch:' + identity.id)))
  const [view, setView] = useState(() => {
    const requested = new URLSearchParams(location.search).get('view')
    return nav.find(item => item.key === requested)?.key ?? 'overview'
  })
  const [counter, setCounter] = useState<number>()
  const [menu, setMenu] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ text: string; error: boolean; time: number }>()
  const locked = useRef(false)
  const branch = branches.find(item => item.id === branchId) ?? branches[0]
  const { snapshot, connection, available, refresh } = useLive(branch?.id, socket)
  const isDevice = identity.role === 'kiosk' || identity.role === 'tv'
  const mediaIdentity = identity.role + ':' + identity.id
  const logout = () => { void clearTvMedia(mediaIdentity).finally(() => router.post('/logout')) }
  const initials = identity.name.split(' ').slice(0, 2).map(part => part[0]).join('')
  function notify(text: string, error = false) { setNotice({ text, error, time: Date.now() }) }
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(undefined), notice.error ? 10000 : 5500)
    return () => clearTimeout(timer)
  }, [notice])
  function change(viewName: string, counterId?: number, tab?: string) {
    setView(viewName); setMenu(false)
    if (counterId) setCounter(counterId)
    const url = new URL(location.href)
    url.searchParams.set('view', viewName)
    if (tab) url.searchParams.set('tab', tab)
    else if (viewName !== 'settings') url.searchParams.delete('tab')
    history.replaceState(history.state, '', url)
    window.scrollTo({ top: 0 })
  }
  const run: Run = async (url, input) => {
    if (!available || locked.current) return
    locked.current = true
    setBusy(true)
    try {
      const result = await queueCommand<{ message?: string }>(identity.role + ':' + identity.id, url, input)
      if (result.message) notify(result.message)
      refresh()
      return result as never
    } catch (error) {
      const message = error instanceof RequestError ? error.message : 'Could not confirm the request. Retry the same action to check its result.'
      notify(message, true); refresh()
    } finally { locked.current = false; setBusy(false) }
  }
  const status = connection === 'live' ? 'Live updates' : connection === 'polling' ? 'Polling' : connection === 'offline' ? 'Offline' : 'Connecting'
  const statusPill = <span className={'connection ' + connection}><i />{status}</span>
  const toast = notice && <div className={'toast ' + (notice.error ? 'problem' : '')} role={notice.error ? 'alert' : 'status'}><span>{notice.text}</span><button className="icon-button" onClick={() => setNotice(undefined)} aria-label="Dismiss"><X size={18} /></button></div>
  const warning = connection === 'offline' && <div className="offline-warning" role="status"><strong>Connection unavailable.</strong> Last refreshed {dateTime(snapshot?.server_time, branch?.timezone)}. Digital queue actions are paused.</div>

  if (isDevice && branch) return <main className={'device-page ' + identity.role}>
    <Head title={identity.role === 'tv' ? 'TV display' : 'Get a ticket'} />
    <div className="device-nav">{identity.role === 'kiosk' ? <Brand /> : <span /> }<div className="buttons">{statusPill}<button className="button" onClick={logout}>Unpair</button></div></div>
    {identity.role === 'tv' ? <Display branch={branch} data={snapshot} connection={connection} identity={mediaIdentity} paired /> : <>{warning}<Ticketing branch={branch} data={snapshot} available={available && !busy} run={run} kiosk /></>}
    {toast}
  </main>

  return <div className="shell">
    <Head title={nav.find(item => item.key === view)?.label ?? 'Workspace'} />
    <aside className={'sidebar ' + (menu ? 'visible' : '')}>
      <Brand />
      <div className="branch-picker"><div className="branch-symbol"><Building2 size={19} /></div><label><span>Active branch</span><select value={branch?.id ?? ''} aria-label="Active branch" onChange={event => { const id = Number(event.target.value); localStorage.setItem('qf-branch:' + identity.id, String(id)); setBranch(id); setCounter(undefined) }}>
        {!branch && <option value="">No assigned branches</option>}{branches.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
      </select></label><ChevronDown size={15} className="branch-chevron" /></div>
      <nav aria-label="Main navigation"><span className="nav-caption">WORKSPACE</span>{nav.map(({ key, label, icon: Icon }) => <button key={key} className={view === key ? 'active' : ''} aria-current={view === key ? 'page' : undefined} onClick={() => change(key)}><Icon size={18} /><span>{label}</span></button>)}</nav>
      <div className="sidebar-bottom"><div className="user"><div className="avatar">{initials}</div><div><strong>{identity.name}</strong><small>{names[identity.role]}</small></div><button className="icon-button" onClick={logout} aria-label="Sign out" title="Sign out"><LogOut size={17} /></button></div></div>
    </aside>
    <div className="main-area">
      <header className="topbar"><div className="breadcrumbs"><button className="icon-button mobile-nav" onClick={() => setMenu(!menu)} aria-label="Toggle navigation"><Menu size={23} /></button><span>Workspace</span><span className="slash">/</span><strong>{nav.find(item => item.key === view)?.label}</strong></div>
        <div className="topbar-right">{statusPill}<span className="topbar-rule" /><button className="icon-button" aria-label="Show workspace status" title="Workspace status" onClick={() => notify('Last refreshed ' + dateTime(snapshot?.server_time, branch?.timezone))}><CircleHelp size={20} /></button></div>
      </header>
      <main className="content">
        {view !== 'display' && warning}
        {!branch && view !== 'recovery' && <section className="card padded"><h1>{identity.role === 'hq_admin' ? 'Create your first branch' : 'No branches assigned'}</h1>
          {identity.role === 'hq_admin' ? <form className="initial-branch" onSubmit={async event => {
            event.preventDefault()
            const fields = new FormData(event.currentTarget)
            try { await api('/organization/branches', Object.fromEntries(fields)); location.assign('/?view=settings&tab=industry') }
            catch (error) { notify((error as Error).message, true) }
          }}><label>Branch name<input name="name" required /></label><label>Branch code<input name="code" pattern="[A-Z0-9-]{1,12}" required /></label><label>Location<input name="location" required /></label><label>Time zone<input name="timezone" defaultValue="Asia/Manila" required /></label><button className="button primary"><Plus size={17} /> Add branch</button></form> : <p>Your administrator can assign a branch to your account.</p>}
        </section>}
        {branch && view === 'overview' && <Dashboard data={snapshot} branch={branch} change={change} />}
        {branch && view === 'reception' && <Ticketing key={branch.id} branch={branch} data={snapshot} available={available && !busy} run={run} />}
        {branch && view === 'counter' && <CounterConsole key={branch.id} branch={branch} data={snapshot} available={available && !busy} selected={counter} setSelected={setCounter} run={run} />}
        {branch && view === 'display' && <Display key={branch.id} branch={branch} data={snapshot} connection={connection} identity={mediaIdentity}
          manage={nav.some(item => item.key === 'settings') ? () => change('settings', undefined, 'devices') : undefined} />}
        {branch && view === 'kiosk-preview' && <KioskPreview key={branch.id} branch={branch} snapshot={snapshot} run={run} />}
        {branch && view === 'reports' && <Reports branches={branches} branch={branch} notify={notify} />}
        {branch && view === 'settings' && <BranchSettings key={branch.id} branch={branch} branches={branches} hq={identity.role === 'hq_admin'} notify={notify} refresh={refresh}
          preview={() => change('kiosk-preview')} />}
        {branch && view === 'audit' && <AuditLog key={branch.id} branch={branch} organization={identity.role === 'hq_admin' || identity.role === 'hq_it'} notify={notify} />}
        {view === 'recovery' && <Recovery notify={notify} />}
      </main>
    </div>
    {toast}
  </div>
}
