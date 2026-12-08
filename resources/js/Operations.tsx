import { ArrowRight, Check, CircleHelp, Maximize, Minimize, Monitor, Pause, Play, Printer, Radio, RotateCcw, Settings, Ticket, Volume2, VolumeX } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { dateTime, Pill, QueueTable } from './Dashboard'
import { api } from './live'
import TvPlaylist from './TvPlaylist'
import type { Branch, KioskAnswer, KioskField, Receipt, Snapshot, Ticket as QueueTicket } from './types'

export type Run = <T extends { message?: string }>(url: string, input: object) => Promise<T | undefined>

function KioskFieldInput({ field }: { field: KioskField }) {
  if (field.type === 'select') {
    return <label>{field.label}<select name={field.key} defaultValue="" required={field.required}>
      <option value="">{field.placeholder || 'Choose an option'}</option>{field.options.map(item => <option key={item}>{item}</option>)}
    </select></label>
  }
  return <label>{field.label}<input name={field.key} type={field.type === 'date' ? 'date' : 'text'} required={field.required}
    inputMode={field.type === 'digits' ? 'numeric' : undefined} pattern={field.type === 'digits' ? '[0-9]+' : undefined}
    maxLength={150} placeholder={field.placeholder} autoComplete="off" spellCheck={false} /></label>
}

export function Ticketing({ branch, data, available, run, kiosk = false, preview = false }: { branch: Branch; data?: Snapshot; available: boolean; run: Run; kiosk?: boolean; preview?: boolean }) {
  const [serviceId, setService] = useState<number>()
  const [receipt, setReceipt] = useState<Receipt>()
  const service = data?.services?.find(item => item.id === serviceId)

  async function issue(priority: string, fields: FormData) {
    if (!service) return
    if (preview) {
      setReceipt({ id: 0, number: 'SAMPLE', branch: branch.name, service: service.name, issued_at: new Date().toISOString() })
      return
    }
    const result = await run<{ ticket: Receipt; message?: string }>('/queue/' + branch.id + '/issue', {
      service_id: service.id, priority,
      ...(service.kiosk_fields.length ? { answers: Object.fromEntries(fields), kiosk_revision: service.kiosk_revision } : {}),
    })
    if (result) setReceipt(result.ticket)
  }

  if (receipt) return <section className="card receipt">
    <div className="receipt-symbol"><Check size={38} /></div><p>{receipt.branch}</p><h1>{receipt.number}</h1><strong>{receipt.service}</strong><p>{dateTime(receipt.issued_at, branch.timezone)}</p>
    <p>{preview ? 'Preview only. No ticket or customer data was saved.' : 'Keep this ticket and watch the TV for your number.'}</p>
    <div className="buttons">{!preview && <button className="button primary" onClick={() => print()}><Printer size={18} /> Print ticket</button>}<button className="button" onClick={() => { setReceipt(undefined); setService(undefined) }}>{preview ? 'Back to services' : 'Issue another ticket'}</button></div>
  </section>

  return <div className={kiosk ? 'kiosk-content' : ''}>
    <div className="page-title"><span className="eyebrow">{kiosk ? branch.name : 'RECEPTION'}</span><h1>{kiosk ? 'What can we help you with?' : 'Issue a ticket'}</h1><p>Select a service to get a queue number.</p></div>
    <div className="service-grid">{(data?.services ?? []).map(item => <button key={item.id} className={'card service-card ' + (serviceId === item.id ? 'selected' : '')} disabled={(!available || !item.open) && !preview} onClick={() => setService(item.id)}>
      <span className="tile indigo"><Ticket size={22} /></span><strong>{item.name}</strong><small>{item.description || item.prefix}</small><span className="service-arrow">{item.open ? <ArrowRight size={20} /> : <Pill tone="gray">Closed</Pill>}</span>
    </button>)}</div>
    {data && !data.services?.length && <p className="card empty">No services have been set up here.</p>}
    {service && <section className="card service-choice">
      <h2>{service.kiosk_fields.length ? 'Enter your details' : 'Choose your ticket'}</h2>
      <form key={service.id + ':' + service.kiosk_revision} autoComplete="off" onSubmit={event => {
        event.preventDefault()
        const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
        void issue(submitter?.value || 'regular', new FormData(event.currentTarget))
      }}>
        {service.kiosk_fields.length > 0 && <div className="kiosk-fields">{service.kiosk_fields.map(field => <KioskFieldInput key={field.key} field={field} />)}</div>}
        <div className="buttons">
          <button className="button primary" value="regular" disabled={(!available || !service.open) && !preview}><Ticket size={18} /> Regular ticket</button>
          {service.senior_enabled && <button className="button priority-button" value="senior" disabled={(!available || !service.open) && !preview}>Senior Priority ticket</button>}
        </div>
      </form>
      {service.senior_enabled && <p><CircleHelp size={16} /> {data?.priority.eligibility} {data?.priority.verification_required && 'A staff member will verify your eligibility.'}</p>}
    </section>}
  </div>
}

export function Display({ branch, data, connection, identity, paired = false, manage }: {
  branch: Branch; data?: Snapshot; connection: string; identity: string; paired?: boolean; manage?: () => void
}) {
  const [speech, speak] = useState(false)
  const [selected, select] = useState<number | null>()
  const [stopped, setStopped] = useState<{ key: string; failed: boolean }>()
  const [nativeFullscreen, setNativeFullscreen] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  const spoken = useRef(0)
  const calls = data?.calls ?? []
  const call = calls[0]
  const displays = data?.tv_displays ?? []
  const display = selected === undefined ? displays[0] : displays.find(item => item.id === selected)
  const playlist = paired ? data?.playlist : display
  const playlistKey = playlist ? JSON.stringify([playlist.id, playlist.loop, playlist.items.map(item => item.url)]) : ''
  const showCommercial = !!playlist?.items.length && stopped?.key !== playlistKey
  const number = call?.number ?? '—'
  const fullscreen = nativeFullscreen || expanded

  useEffect(() => { setStopped(undefined) }, [playlistKey])
  useEffect(() => {
    const sync = () => setNativeFullscreen(document.fullscreenElement === panel.current)
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])
  useEffect(() => {
    if (!expanded) return
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setExpanded(false) }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [expanded])
  useEffect(() => {
    if (!speech || !call || call.id === spoken.current || connection === 'offline') return
    spoken.current = call.id
    const phrase = new SpeechSynthesisUtterance('Ticket ' + call.number.split('').join(' ') + '. Please proceed to ' + call.counter + '.')
    phrase.lang = 'en-PH'
    speechSynthesis.cancel()
    speechSynthesis.speak(phrase)
  }, [call, speech, connection])
  async function toggleFullscreen() {
    if (expanded) {
      setExpanded(false)
    } else if (nativeFullscreen) {
      await document.exitFullscreen()
    } else if (document.fullscreenEnabled && panel.current?.requestFullscreen) {
      await panel.current.requestFullscreen().catch(() => setExpanded(true))
    } else {
      setExpanded(true)
    }
  }

  return <div className={'tv-page' + (expanded ? ' tv-expanded' : '')} ref={panel}>
    <div className="tv-header"><div className="tv-brand"><div className="wordmark"><span className="brand-icon"><Ticket size={20} /></span><strong>Q for Juan</strong></div><p>{branch.name}</p></div>
      <div className="buttons">
        {!paired && !fullscreen && <>
          <label className="tv-preview">Preview<select value={display?.id ?? ''} onChange={event => select(event.target.value ? Number(event.target.value) : null)}>
            <option value="">Queue only</option>{displays.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
          {manage && <button className="button" onClick={manage}><Settings size={17} /> Manage devices</button>}
        </>}
        {typeof window.speechSynthesis !== 'undefined' && <button className="button" onClick={() => { if (speech) speechSynthesis.cancel(); speak(!speech) }}>{speech ? <Volume2 size={17} /> : <VolumeX size={17} />}{speech ? 'Voice on' : 'Voice off'}</button>}
        <button className="button" onClick={() => void toggleFullscreen()}>{fullscreen ? <Minimize size={17} /> : <Maximize size={17} />}{fullscreen ? 'Exit full screen' : 'Full screen'}</button>
      </div>
      {connection === 'offline' && <p className="tv-warning" role="status">Connection unavailable. Last refreshed {dateTime(data?.server_time, branch.timezone)}.</p>}
      {!paired && !fullscreen && stopped?.key === playlistKey && stopped?.failed && <p className="tv-warning" role="status">The playlist couldn’t finish. Check that the files and links are accessible.</p>}
    </div>
    <div className={'tv-main' + (showCommercial ? ' with-commercial' : '')}>
      <section className="tv-current" aria-live="polite">
        <span><Radio size={22} /> NOW CALLING</span>
        <h1 style={{ '--ticket-length': Math.max(4, number.length) } as CSSProperties}>{number}</h1>
        <p>{call?.counter ?? 'Please wait for your ticket number'}</p>
      </section>
      {showCommercial && playlist && <TvPlaylist key={playlistKey} playlist={playlist} identity={identity} branch={branch.id}
        finished={failed => setStopped({ key: playlistKey, failed })} />}
    </div>
    {calls.length > 1 && <section className="tv-recent"><h2>Recent calls</h2><div>{calls.slice(1).map(item => <article key={item.id}><strong>{item.number}</strong><span>{item.counter}</span></article>)}</div></section>}
  </div>
}

type Pending = { action: string; ticket: QueueTicket; waiting?: boolean }
const labels: Record<string, string> = { transfer: 'Transfer to another service', return: 'Return to queue', cancel: 'Cancel ticket', no_show: 'Mark no-show', priority: 'Update priority', pause: 'Pause counter' }

export function CounterConsole({ branch, data, available, selected, setSelected, run }: { branch: Branch; data?: Snapshot; available: boolean; selected?: number; setSelected: (id: number) => void; run: Run }) {
  const [pending, setPending] = useState<Pending>()
  const [reason, setReason] = useState('')
  const [destination, setDestination] = useState('')
  const [priority, setPriority] = useState('regular')
  const [verification, setVerification] = useState('verified')
  const [pause, setPause] = useState(false)
  const [details, setDetails] = useState<{ ticket: number; answers?: KioskAnswer[]; error?: string }>()
  const counters = data?.counters ?? []
  const counter = counters.find(item => item.id === selected) ?? counters[0]
  const active = data?.active?.find(ticket => ticket.counter_id === counter?.id)
  const allowedStages = data?.eligible_stages?.filter(item => item.counter_id === counter?.id).map(item => item.stage_id) ?? []
  const waiting = (data?.waiting ?? []).filter(ticket => allowedStages.includes(data?.waiting_stages?.[ticket.id] ?? 0))
  const endpoint = '/queue/' + branch.id + '/counters/' + counter?.id
  const action = (name: string, input = {}) => run(endpoint, { action: name, ...(active && !['open', 'pause', 'call'].includes(name) ? { ticket_id: active.id } : {}), ...input })
  useEffect(() => { setDetails(undefined) }, [active?.id, selected, available])

  async function readDetails(ticket: number) {
    setDetails({ ticket })
    try {
      const result = await api<{ answers: KioskAnswer[] }>('/queue/' + branch.id + '/tickets/' + ticket + '/details')
      setDetails(current => current?.ticket === ticket ? { ticket, answers: result.answers } : current)
    } catch (error) {
      setDetails(current => current?.ticket === ticket ? { ticket, error: (error as Error).message } : current)
    }
  }

  function openDialog(name: string, ticket: QueueTicket, queued = false) {
    setReason(''); setDestination(''); setPriority(ticket.priority)
    setVerification(['pending', 'rejected'].includes(ticket.verification) ? ticket.verification : 'verified')
    setPending({ action: name, ticket, waiting: queued })
  }

  return <>
    <div className="page-title"><span className="eyebrow">LIVE OPERATIONS</span><h1>Counter console</h1><p>Call the next eligible ticket and manage service at your assigned counter.</p></div>
    {counter ? <>
      <section className="card console-top"><label>Working counter<select value={counter.id} onChange={event => { setSelected(Number(event.target.value)); setPending(undefined); setPause(false) }}>{counters.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <div className="buttons"><Pill tone={counter.is_open ? 'green' : 'gray'}>{counter.is_open ? 'Open' : 'Paused'}</Pill>
          <button className="button" disabled={!available} onClick={() => { if (counter.is_open) { setPause(true); setReason('') } else void action('open') }}>{counter.is_open ? <Pause size={16} /> : <Play size={16} />}{counter.is_open ? 'Pause counter' : 'Open counter'}</button></div></section>
      <div className="dashboard-grid">
        <section className="card console-ticket"><span className="eyebrow">AT THE COUNTER</span><h2>{active?.number ?? 'No active ticket'}</h2>
          {active && <p>{active.service} · {active.stage} · {active.state === 'called' ? 'Called' : 'In service'}</p>}
          <div className="buttons">
            {!active && <button className="button primary" disabled={!available || !counter.is_open} onClick={() => void action('call')}><Radio size={18} /> Call next</button>}
            {active && <button className="button primary" disabled={!available} onClick={() => void action(active.state === 'called' ? 'start' : 'complete')}><Check size={17} />{active.state === 'called' ? 'Start service' : 'Complete stage'}</button>}
            {active && <button className="button" disabled={!available} onClick={() => void action('recall')}><RotateCcw size={16} /> Recall</button>}
            {active?.has_kiosk_answers && <button className="button" disabled={!available} onClick={() => void readDetails(active.id)}>View submitted details</button>}
          </div>
          {active && <div className="buttons minor-actions">{['transfer', 'return', ...(active.state === 'called' ? ['no_show'] : []), 'cancel'].map(name =>
            <button className="text-button" disabled={!available} key={name} onClick={() => openDialog(name, active)}>{labels[name]}</button>)}</div>}
        </section>
        <section className="card"><div className="card-heading"><div><h2>Recent calls</h2><p>Public display at {branch.name}</p></div><Monitor size={18} /></div>
          {data?.calls.map(call => <div className="activity-row" key={call.id}><span className="activity-dot" /><span><strong>{call.number}</strong><small>{call.counter}</small></span></div>)}
        </section>
      </div>
      <section className="card"><div className="card-heading"><div><h2>Eligible waiting queue</h2><p>Order is calculated when you call next.</p></div></div>
        <QueueTable rows={waiting} onSelect={available ? ticket => openDialog('priority', ticket, true) : undefined} />
      </section>
    </> : <div className="card empty">No counters are assigned to you in this branch.</div>}
    {(pending || pause) && <div className="modal-layer"><dialog open aria-label={pause ? 'Pause counter' : labels[pending?.action ?? '']} className="modal card">
      <h2>{pause ? 'Pause counter' : labels[pending?.action ?? '']}</h2>
      <form onSubmit={async event => {
        event.preventDefault()
        const result = pause ? await action('pause', { reason }) : pending?.waiting ? await run('/queue/' + branch.id + '/waiting', {
          action: pending.action, ticket_id: pending.ticket.id, counter_id: counter.id, reason,
          ...(pending.action === 'priority' ? { priority, ...(priority === 'senior' ? { verification } : {}) } : {}),
        }) : await action(pending?.action ?? '', { reason, ...(pending?.action === 'transfer' ? { service_id: Number(destination) } : {}) })
        if (result) { setPending(undefined); setPause(false) }
      }}>
        {pending?.ticket && <p>Ticket {pending.ticket.number}</p>}
        {pending?.waiting && <label>Action<select value={pending.action} onChange={event => setPending({ ...pending, action: event.target.value })}><option value="priority">Update priority</option><option value="cancel">Cancel ticket</option></select></label>}
        {pending?.action === 'priority' && <><label>Priority category<select value={priority} onChange={event => setPriority(event.target.value)}><option value="regular">Regular</option><option value="senior">Senior Priority</option></select></label>
          {priority === 'senior' && <label>Verification<select value={verification} onChange={event => setVerification(event.target.value)}><option value="verified">Verified</option><option value="pending">Pending</option><option value="rejected">Rejected</option></select></label>}</>}
        {pending?.action === 'transfer' && <label>Destination service<select value={destination} onChange={event => setDestination(event.target.value)} required><option value="">Choose a service</option>{data?.services.filter(item => item.id !== pending.ticket.service_id && item.version).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
        <label>Reason<textarea value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} /></label>
        <div className="buttons"><button className="button primary" disabled={!available}>Confirm</button><button className="button" type="button" onClick={() => { setPending(undefined); setPause(false) }}>Close</button></div>
      </form>
    </dialog></div>}
    {available && details && details.ticket === active?.id && <div className="modal-layer"><dialog className="modal card" open aria-label="Submitted details">
      <h2>Submitted details</h2>
      {details.error ? <p role="alert">{details.error}</p> : details.answers ? <dl className="ticket-details">
        {details.answers.map(answer => <div key={answer.key}><dt>{answer.label}</dt><dd>{answer.value}</dd></div>)}
      </dl> : <p role="status">Loading…</p>}
      <button className="button" onClick={() => setDetails(undefined)}>Close</button>
    </dialog></div>}
  </>
}
