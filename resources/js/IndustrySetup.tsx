import { ArrowRight, Building2, CalendarDays, CarFront, Check, GraduationCap, HeartPulse, Hotel, Landmark, Package, Store, Zap } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Pill } from './Dashboard'
import { api, RequestError } from './live'
import type { Branch, KioskField } from './types'
import type { Notify } from './DeviceAdmin'

type Preset = { key: string; name: string; description: string; service_count: number }
type Preview = {
  timezone: string
  counters: Record<string, { id: number | null; status: 'create' | 'reuse' | 'restricted' }>
  services: {
    name: string; prefix: string; description: string; conflict: string | null
    stages: { name: string; counters: string[] }[]
    fields: Omit<KioskField, 'key' | 'placeholder'>[]
  }[]
}
type Applied = { services: { name: string }[]; counters_created: number }

const industries = {
  banking: Landmark, logistics: Package, healthcare: HeartPulse, government: Building2, retail: Store,
  education: GraduationCap, utilities: Zap, automotive: CarFront, hospitality: Hotel,
}
const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const fieldTypes = { text: 'Text', digits: 'Digits only', select: 'List of choices', date: 'Date' }

export default function IndustrySetup({ branch, notify, onApplied, edit }: {
  branch: Branch; notify: Notify; onApplied: () => Promise<void>; edit: () => void
}) {
  const base = '/settings/' + branch.id + '/industry-presets'
  const [catalog, setCatalog] = useState<Preset[]>()
  const [industry, chooseIndustry] = useState('')
  const [plan, setPlan] = useState<Preview>()
  const [selected, selectServices] = useState<string[]>([])
  const [days, setDays] = useState([1, 2, 3, 4, 5])
  const [opens, setOpens] = useState('08:00')
  const [closes, setCloses] = useState('17:00')
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  const [message, setMessage] = useState<Applied>()
  const preset = catalog?.find(item => item.key === industry)

  useEffect(() => {
    let mounted = true
    void api<{ presets: Preset[] }>(base).then(result => { if (mounted) setCatalog(result.presets) })
      .catch(error => { if (mounted) notify(error.message, true) })
    return () => { mounted = false }
  }, [base])

  useEffect(() => {
    if (!industry) return
    let mounted = true
    setPlan(undefined)
    selectServices([])
    void api<Preview>(base + '/' + industry).then(result => {
      if (!mounted) return
      setPlan(result)
      selectServices(result.services.filter(item => !item.conflict).map(item => item.prefix))
    }).catch(error => { if (mounted) notify(error.message, true) })
    return () => { mounted = false }
  }, [base, industry, reload])

  const counterNames = [...new Set(plan?.services.filter(item => selected.includes(item.prefix)).flatMap(item => item.stages.flatMap(stage => stage.counters)) ?? [])]
  const newCounters = counterNames.filter(name => plan?.counters[name].status === 'create').length

  async function apply() {
    if (!selected.length || busy) return
    if (closes <= opens) { notify('Closing time must be after opening time.', true); return }
    setBusy(true)
    try {
      const result = await api<Applied>(base + '/' + industry, { services: selected, days, opens, closes })
      setMessage(result)
      setReload(value => value + 1)
      await onApplied()
      notify('Industry preset applied.')
    } catch (error) {
      notify((error as Error).message, true)
      if (error instanceof RequestError && error.status === 409) setReload(value => value + 1)
    } finally { setBusy(false) }
  }

  return <div className="industry-layout">
    <section className="card padded">
      <h2>Industry presets</h2>
      <p>Choose a starting setup for {branch.name}.</p>
      {!catalog && <p role="status">Loading presets…</p>}
      <div className="industry-options">{catalog?.map(item => {
        const Icon = industries[item.key as keyof typeof industries] ?? Building2
        return <button className={'industry-option' + (item.key === industry ? ' selected' : '')} disabled={busy} aria-pressed={item.key === industry}
          key={item.key} onClick={() => { if (item.key !== industry) { setPlan(undefined); setMessage(undefined); chooseIndustry(item.key) } }}>
          <span className="tile indigo"><Icon size={19} /></span>
          <span><strong>{item.name}</strong><small>{item.service_count} services</small></span>
          <ArrowRight size={16} />
        </button>
      })}</div>
    </section>
    <section className="card padded industry-plan">
      {preset ? <>
        <div><h2>{preset.name}</h2><p>{preset.description}</p></div>
        {message && <div className="preview industry-success" role="status">
          <strong><Check size={17} /> Setup applied</strong>
          <p>Published {message.services.map(item => item.name).join(', ')}. Created {message.counters_created} {message.counters_created === 1 ? 'counter' : 'counters'}.</p>
          <button className="text-button" onClick={edit}>Review workflows <ArrowRight size={15} /></button>
        </div>}
        {!plan && <p role="status">Preparing the preview…</p>}
        {plan && <form onSubmit={event => { event.preventDefault(); void apply() }}>
          <div className="industry-services">
            <h3>Services to add</h3>
            {plan.services.map(item => <div className="industry-service" key={item.prefix}>
              <div className="industry-service-heading">
                <label className="check"><input type="checkbox" checked={selected.includes(item.prefix)} disabled={busy || !!item.conflict}
                  onChange={event => selectServices(event.target.checked ? [...selected, item.prefix] : selected.filter(prefix => prefix !== item.prefix))} /> {item.name}</label>
                <Pill tone={item.conflict ? 'amber' : 'gray'}>{item.conflict ? 'Unavailable' : item.prefix}</Pill>
              </div>
              <p>{item.conflict || item.description}</p>
              <details><summary>Workflow and kiosk fields</summary>
                <ol>{item.stages.map(stage => <li key={stage.name}><strong>{stage.name}</strong> · {stage.counters.join(', ')}</li>)}</ol>
                {item.fields.length ? <ul>{item.fields.map(field => <li key={field.label}>{field.label} · {fieldTypes[field.type]}{field.required ? ' · Required' : ''}
                  {field.options.length ? ' · ' + field.options.join(', ') : ''}</li>)}</ul> : <p>No customer fields.</p>}
              </details>
            </div>)}
          </div>
          <fieldset className="industry-hours" disabled={busy}>
            <legend><CalendarDays size={17} /> Operating hours</legend>
            <p>These hours apply to the selected services in {plan.timezone}.</p>
            <div className="industry-days">{weekdays.map((day, index) => <label key={day} className="check">
              <input type="checkbox" aria-label={day} checked={days.includes(index + 1)} onChange={event => setDays(event.target.checked ? [...days, index + 1] : days.filter(value => value !== index + 1))} />{day.slice(0, 3)}
            </label>)}</div>
            <div className="form-grid"><label>Opens<input type="time" value={opens} onChange={event => setOpens(event.target.value)} required /></label>
              <label>Closes<input type="time" value={closes} onChange={event => setCloses(event.target.value)} required /></label></div>
          </fieldset>
          {counterNames.length > 0 && <div className="industry-counters">
            <h3>Counters used</h3><ul>{counterNames.map(name => <li key={name}>{name} <Pill tone={plan.counters[name].status === 'create' ? 'indigo' : 'gray'}>{plan.counters[name].status === 'create' ? 'New' : 'Reuse'}</Pill></li>)}</ul>
          </div>}
          <div className="buttons industry-apply">
            <button className="button primary" disabled={busy || !selected.length || !days.length}>{busy ? 'Applying…' : 'Apply preset and publish'}</button>
            <small>{selected.length} {selected.length === 1 ? 'service' : 'services'} selected · {newCounters} new {newCounters === 1 ? 'counter' : 'counters'}</small>
          </div>
        </form>}
      </> : <div className="empty"><h2>Choose an industry</h2><p>Preview its services, kiosk fields, and counter assignments before applying it.</p></div>}
    </section>
  </div>
}
