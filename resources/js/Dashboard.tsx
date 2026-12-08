import { Activity, ArrowDown, ArrowRight, CheckCircle2, Clock3, Monitor, Radio, Ticket as TicketIcon, UsersRound } from 'lucide-react'
import type { Branch, Snapshot, Ticket } from './types'

export function dateTime(value: string | null | undefined, zone?: string) {
  if (!value) return '—'
  const date = readDate(value)
  return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }).format(date)
}

function readDate(value: string) {
  let timestamp = value.replace(' ', 'T')
  if (/[+-]\d{2}$/.test(timestamp.slice(10))) timestamp += ':00'
  if (!/[Z+-]/.test(timestamp.slice(10))) timestamp += 'Z'
  return new Date(timestamp)
}

export function waitLabel(value: string) {
  const date = readDate(value)
  if (Number.isNaN(date.getTime())) return '—'
  const minutes = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60000))
  return minutes >= 60 ? Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm' : minutes + ' min'
}

export function Pill({ tone, children }: { tone: string; children: React.ReactNode }) {
  return <span className={'pill ' + tone}>{children}</span>
}

export function QueueTable({ rows, onSelect }: { rows: Ticket[]; onSelect?: (ticket: Ticket) => void }) {
  return <div className="table-wrap"><table><thead><tr><th>Ticket <ArrowDown size={13} /></th><th>Service</th><th>Priority</th><th>Wait time</th>{onSelect && <th>Action</th>}</tr></thead>
    <tbody>{rows.map(ticket => <tr key={ticket.id}><td><strong className="ticket-number">{ticket.number}</strong></td><td>{ticket.service}<small>{ticket.stage}</small></td><td><Pill tone={ticket.priority === 'senior' ? 'amber' : 'gray'}>{ticket.priority === 'senior' ? 'Senior' : 'Regular'}</Pill>{ticket.verification === 'pending' && <small>Verification pending</small>}</td><td>{waitLabel(ticket.queued_at)}</td>{onSelect && <td><button className="text-button" onClick={() => onSelect(ticket)}>Manage</button></td>}</tr>)}
    {!rows.length && <tr><td colSpan={onSelect ? 5 : 4} className="empty">No tickets are waiting.</td></tr>}</tbody></table></div>
}

function Volume({ hourly = {} }: { hourly?: Record<number, number> }) {
  const hours = Array.from({ length: 24 }, (_, index) => index)
  const real = hours.filter(hour => hourly[hour] > 0)
  const start = real.length ? Math.min(8, real[0]) : 8
  const end = real.length ? Math.max(17, real[real.length - 1]) : 17
  const visible = hours.slice(start, end + 1)
  const maximum = Math.max(4, ...Object.values(hourly))
  const step = Math.ceil(maximum / 4)
  const hourLabel = (hour: number) => (hour % 12 || 12) + (hour < 12 ? ' AM' : ' PM')
  return <section className="card volume">
    <div className="card-heading"><div><h2>Ticket volume</h2><p>Tickets issued by hour today</p></div><span className="chart-key"><i /> Tickets issued</span></div>
    <div className="plot">
      <div className="ticks" aria-hidden="true">{[4, 3, 2, 1, 0].map(index => <span key={index}>{index * step}</span>)}</div>
      <div className="bar-space" role="img" aria-label={'Tickets issued by hour. ' + (real.map(hour => hourLabel(hour) + ': ' + hourly[hour]).join(', ') || 'No tickets today.')}>
        <div className="grid-lines" aria-hidden="true">{[0, 1, 2, 3, 4].map(index => <i key={index} />)}</div>
        {visible.map((hour, index) => <div className="bar-column" key={hour}><div className="bar" style={{ height: 100 * (hourly[hour] ?? 0) / (4 * step) + '%' }} title={hourLabel(hour) + ' · ' + (hourly[hour] ?? 0) + ' tickets'} /><span>{index % Math.ceil(visible.length / 7) === 0 ? hourLabel(hour) : ''}</span></div>)}
      </div>
    </div>
  </section>
}

export default function Dashboard({ data, branch, change }: { data: Snapshot | undefined; branch: Branch; change: (view: string, counter?: number) => void }) {
  const counters = data?.counters ?? []
  const stats = [
    ['Tickets waiting', data?.waiting_total, UsersRound, 'indigo', 'In the queue'],
    ['Now serving', data?.serving_total, Activity, 'blue', 'Called or in service'],
    ['Completed today', data?.completed_today, CheckCircle2, 'green', 'Finished at this branch'],
    ['Open counters', data ? counters.filter(counter => counter.is_open).length + ' / ' + counters.length : undefined, Monitor, 'amber', 'Available for calls'],
  ] as const
  return <>
    <section className="hero">
      <div className="hero-content"><span className="hero-label"><Radio size={15} /> BRANCH OPERATIONS</span><h1>Queue overview</h1><p>Track tickets, live calls, and counter activity at {branch.name}.</p></div>
      <button className="button hero-action" onClick={() => change('reception')}><TicketIcon size={17} /> Issue ticket <ArrowRight size={16} /></button>
      <div className="hero-art" aria-hidden="true"><TicketIcon strokeWidth={.65} size={194} /></div>
    </section>
    <div className="stats">{stats.map(([label, value, Icon, tone, detail]) => <section className="card stat" key={label}>
      <div className="stat-top"><span>{label}</span><div className={'tile ' + tone}><Icon size={18} /></div></div>
      <strong>{value ?? '—'}</strong><small>{detail}</small>
    </section>)}</div>
    <div className="dashboard-grid">
      <Volume hourly={data?.hourly} />
      <section className="card counters">
        <div className="card-heading"><div><h2>Counter status</h2><p>{counters.filter(counter => counter.is_open).length} counters open</p></div><button className="icon-button" aria-label="Open counter console" onClick={() => change('counter')}><ArrowRight size={17} /></button></div>
        {counters.map((counter, index) => {
          const ticket = data?.active?.find(row => row.counter_id === counter.id)
          return <button className="counter-row" key={counter.id} onClick={() => change('counter', counter.id)}>
            <span className="counter-index">{String(index + 1).padStart(2, '0')}</span><span><strong>{counter.name}</strong><small>{ticket ? ticket.number + ' · ' + ticket.service : counter.senior_only ? 'Senior Priority' : 'Service counter'}</small></span>
            <Pill tone={ticket ? 'indigo' : counter.is_open ? 'green' : 'gray'}>{ticket ? ticket.state === 'called' ? 'Called' : 'Serving' : counter.is_open ? 'Available' : 'Paused'}</Pill>
          </button>
        })}
        {!counters.length && <p className="empty">No counters are assigned.</p>}
      </section>
    </div>
    <div className="dashboard-grid lower">
      <section className="card"><div className="card-heading"><div><h2>Waiting queue</h2><p>{data?.waiting_total ?? 0} tickets waiting</p></div><button className="text-button" onClick={() => change('counter')}>Open console <ArrowRight size={15} /></button></div><QueueTable rows={data?.waiting?.slice(0, 6) ?? []} /></section>
      <section className="card"><div className="card-heading"><div><h2>Recent activity</h2><p>Latest branch events</p></div><Clock3 size={18} className="muted" /></div>
        {(data?.activity ?? []).slice(0, 5).map(item => <div className="activity-row" key={item.id}><span className="activity-dot" /><span><strong>{item.number ? item.number + ' · ' : ''}{item.action.replaceAll('_', ' ')}</strong><small>{dateTime(item.created_at, branch.timezone)}</small></span></div>)}
        {!data?.activity?.length && <p className="empty">No recent activity.</p>}
      </section>
    </div>
  </>
}
