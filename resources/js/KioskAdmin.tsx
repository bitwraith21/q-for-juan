import { ArrowDown, ArrowUp, Eye, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { dateTime, Pill } from './Dashboard'
import type { Save, Notify } from './DeviceAdmin'
import { api, commandKey } from './live'
import type { Branch, KioskField } from './types'

export type KioskService = {
  id: number; name: string; prefix: string; description: string
  kiosk_revision: number; kiosk_fields: KioskField[]; archived_at: string | null
}
const fieldTypes = { text: 'Text', digits: 'Digits only', select: 'List of choices', date: 'Date' }

function FormEditor({ service, save }: { service: KioskService; save: (value: object) => Promise<boolean> }) {
  const [fields, setFields] = useState(service.kiosk_fields)
  const [saving, setSaving] = useState(false)
  const update = (key: string, values: Partial<KioskField>) => setFields(fields.map(field => field.key === key ? { ...field, ...values } : field))
  function shift(index: number, delta: number) {
    const next = [...fields]
    const moved = next.splice(index, 1)[0]
    next.splice(index + delta, 0, moved)
    setFields(next)
  }
  return <form onSubmit={async event => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setSaving(true)
    try {
      await save({ name: form.get('name'), prefix: form.get('prefix'), description: form.get('description'), revision: service.kiosk_revision, fields })
    } finally { setSaving(false) }
  }}>
    <div className="form-grid"><label>Service name<input name="name" defaultValue={service.name} required maxLength={100} /></label>
      <label>Ticket prefix<input name="prefix" defaultValue={service.prefix} required maxLength={8} pattern="[A-Z0-9]{1,8}" /></label></div>
    <label>Description<input name="description" defaultValue={service.description} maxLength={200} /></label>
    <h3>Customer fields</h3>
    {!fields.length && <p>This service issues tickets without asking for details.</p>}
    {fields.map((field, index) => <div className="stage" key={field.key}>
      <div className="stage-top">
        <label>Field label<input value={field.label} required maxLength={80} onChange={event => update(field.key, { label: event.target.value })} /></label>
        <button type="button" className="icon-button" aria-label="Move field up" disabled={!index} onClick={() => shift(index, -1)}><ArrowUp size={17} /></button>
        <button type="button" className="icon-button" aria-label="Move field down" disabled={index === fields.length - 1} onClick={() => shift(index, 1)}><ArrowDown size={17} /></button>
        <button type="button" className="icon-button" aria-label="Remove field" onClick={() => setFields(fields.filter(item => item.key !== field.key))}><Trash2 size={17} /></button>
      </div>
      <div className="form-grid"><label>Field type<select value={field.type} onChange={event => update(field.key, { type: event.target.value as KioskField['type'] })}>
        {Object.entries(fieldTypes).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
      </select></label><label>Placeholder<input value={field.placeholder} maxLength={100} onChange={event => update(field.key, { placeholder: event.target.value })} /></label></div>
      {field.type === 'select' && <label>Choices, one per line<textarea defaultValue={field.options.join('\n')} onChange={event => update(field.key, { options: event.target.value.split('\n').map(value => value.trim()).filter(Boolean) })} required /></label>}
      <label className="check"><input type="checkbox" checked={field.required} onChange={event => update(field.key, { required: event.target.checked })} /> Required</label>
    </div>)}
    <div className="buttons">
      <button type="button" className="button" disabled={fields.length >= 20} onClick={() => setFields([...fields, { key: commandKey(), label: '', type: 'text', required: false, placeholder: '', options: [] }])}><Plus size={17} /> Add field</button>
      <button className="button primary" disabled={saving}>{saving ? 'Saving…' : 'Save kiosk form'}</button>
    </div>
  </form>
}

export function KioskForms({ base, services, save, preview, workflow }: {
  base: string; services: (KioskService & { workflow: unknown })[]; save: Save; preview: () => void; workflow: (id: number) => void
}) {
  const [selected, select] = useState<number>()
  const item = services.find(service => service.id === selected) ?? services.find(service => !service.archived_at) ?? services[0]
  return <div className="settings-grid">
    <section className="card padded">
      <div className="list-line"><h2>Kiosk forms</h2><button className="button" onClick={preview}><Eye size={17} /> Preview kiosk</button></div>
      {item ? <>
        <label>Service<select value={item.id} onChange={event => select(Number(event.target.value))}>
          {services.map(service => <option key={service.id} value={service.id}>{service.name}{service.archived_at ? ' · Archived' : ''}</option>)}
        </select></label>
        {!item.workflow && !item.archived_at && <div className="preview"><p>Publish a workflow to open ticketing for this service.</p><button className="text-button" onClick={() => workflow(item.id)}>Open workflow editor</button></div>}
        {item.archived_at ? <Pill tone="gray">Archived</Pill> : <FormEditor key={item.id + ':' + item.kiosk_revision} service={item} save={input => save(base + '/services/' + item.id, input)} />}
        <button className="button" onClick={() => {
          if (item.archived_at || confirm('Archive ' + item.name + '? Tickets already in the queue can finish.')) {
            void save(base + '/services/' + item.id + '/archive', { archived: !item.archived_at })
          }
        }}>{item.archived_at ? 'Restore service' : 'Archive service'}</button>
      </> : <p>Add a service to configure its kiosk form.</p>}
    </section>
    <section className="card padded"><h2>Add service</h2>
      <form onSubmit={async event => {
        event.preventDefault()
        const form = event.currentTarget
        if (await save(base + '/services', Object.fromEntries(new FormData(form)))) form.reset()
      }}><label>Service name<input name="name" required maxLength={100} /></label><label>Ticket prefix<input name="prefix" required pattern="[A-Z0-9]{1,8}" /></label>
        <label>Description<input name="description" maxLength={200} /></label><button className="button primary"><Plus size={17} /> Add service</button>
      </form>
    </section>
  </div>
}

type AuditEvent = {
  id: number; action: string; created_at: string; actor: string | null; device: string | null; branch: string | null
  ticket_id: number | null; device_id: number | null; reason: string | null; details: object
}

export function AuditLog({ branch, organization, notify }: { branch: Branch; organization: boolean; notify: Notify }) {
  const [scope, setScope] = useState('branch')
  const [search, setSearch] = useState('')
  const [events, setEvents] = useState<AuditEvent[]>()
  const [next, setNext] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  async function load(cursor?: number) {
    setBusy(true)
    const query = new URLSearchParams({ scope, search })
    if (cursor) query.set('before', String(cursor))
    try {
      const results = await api<{ events: AuditEvent[]; next: number | null }>('/settings/' + branch.id + '/audit?' + query)
      setEvents(previous => cursor ? [...(previous ?? []), ...results.events] : results.events)
      setNext(results.next)
    } catch (error) { notify((error as Error).message, true) }
    finally { setBusy(false) }
  }
  return <>
    <div className="page-title"><span className="eyebrow">ADMINISTRATION</span><h1>Audit log</h1><p>Trace changes, pairing-code access, and sensitive ticket reads by actor and time.</p></div>
    <section className="card padded"><form onSubmit={event => { event.preventDefault(); void load() }}><div className="form-grid">
      {organization && <label>Scope<select value={scope} onChange={event => setScope(event.target.value)}><option value="branch">{branch.name}</option><option value="organization">All branches and headquarters</option></select></label>}
      <label>Action, actor, device, or branch<input type="search" value={search} maxLength={80} onChange={event => setSearch(event.target.value)} /></label>
    </div><button className="button primary" disabled={busy}>{busy ? 'Loading…' : 'View audit records'}</button></form></section>
    {events && <section className="card table-wrap"><table><thead><tr>{['When', 'Branch', 'Action', 'Actor', 'Record details'].map(label => <th key={label}>{label}</th>)}</tr></thead>
      <tbody>{events.map(entry => <tr key={entry.id}><td>{dateTime(entry.created_at, branch.timezone)}<small>#{entry.id}</small></td><td>{entry.branch ?? 'Headquarters'}</td>
        <td>{entry.action.replaceAll('_', ' ')}</td><td>{entry.actor ?? entry.device ?? 'System'}</td><td>{entry.ticket_id && <small>Ticket #{entry.ticket_id}</small>}
          {entry.device_id && <small>{entry.device ?? 'Device'} #{entry.device_id}</small>}{entry.reason && <p>{entry.reason}</p>}{Object.keys(entry.details).length > 0 && <details className="audit-details"><summary>View details</summary><pre>{JSON.stringify(entry.details, null, 2)}</pre></details>}</td></tr>)}
        {!events.length && <tr><td className="empty" colSpan={5}>No audit records match.</td></tr>}</tbody></table>
      {next && <div className="padded"><button className="button" disabled={busy} onClick={() => void load(next)}>Load older records</button></div>}
    </section>}
  </>
}
