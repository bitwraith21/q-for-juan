import { Head, useForm } from '@inertiajs/react'
import { ArrowRight, Monitor, Ticket } from 'lucide-react'
import { useState } from 'react'

export default function Login({ demo }: { demo: boolean }) {
  const [device, setDevice] = useState(false)
  const staff = useForm({ email: '', password: '' })
  const pairing = useForm({ code: '' })
  return <main className="login">
    <Head title="Sign in" />
    <section className="login-intro">
      <div className="wordmark"><span className="brand-icon"><Ticket size={22} /></span><strong>Q for Juan</strong></div>
      <div><span className="login-kicker">QUEUE MANAGEMENT</span><h1>A smoother<br />wait for everyone.</h1><p>Manage service queues across your branches.</p></div>
      <div className="login-art" aria-hidden="true"><Ticket size={318} strokeWidth={.4} /></div>
    </section>
    <section className="login-panel">
      <div className="login-form">
        <h2>{device ? 'Connect a device' : 'Sign in to your workspace'}</h2>
        <p>{device ? 'Enter the pairing code from your branch manager.' : 'Use your organization account to get started.'}</p>
        {device ? <form onSubmit={event => { event.preventDefault(); pairing.post('/pair') }}>
          <label>Pairing code<input autoComplete="off" value={pairing.data.code} onChange={event => pairing.setData('code', event.target.value)} required /></label>
          {pairing.errors.code && <p className="error-text" role="alert">{pairing.errors.code}</p>}
          <button className="button primary" disabled={pairing.processing}>Connect device <ArrowRight size={17} /></button>
        </form> : <form onSubmit={event => { event.preventDefault(); staff.post('/login') }}>
          <label>Email address<input type="email" autoComplete="username" value={staff.data.email} onChange={event => staff.setData('email', event.target.value)} placeholder="you@organization.com" required /></label>
          <label>Password<input type="password" autoComplete="current-password" value={staff.data.password} onChange={event => staff.setData('password', event.target.value)} required /></label>
          {(staff.errors.email || staff.errors.password) && <p className="error-text" role="alert">{staff.errors.email ?? staff.errors.password}</p>}
          <button className="button primary" disabled={staff.processing}>Sign in <ArrowRight size={17} /></button>
        </form>}
        {demo && !device && <button className="button soft" onClick={() => {
          staff.transform(() => ({ email: 'admin@qforjuan.test', password: 'QforJuan-Pilot-2026' }))
          staff.post('/login', { onFinish: () => staff.transform(data => data) })
        }} disabled={staff.processing}>Open pilot workspace <ArrowRight size={16} /></button>}
        <button className="text-button device-link" onClick={() => setDevice(!device)}><Monitor size={17} />{device ? 'Back to staff sign-in' : 'Pair a kiosk or TV'}</button>
      </div>
    </section>
  </main>
}
