import { ArrowDown, ArrowUp, Copy, Eye, EyeOff, Plus, Trash2, Video } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Pill } from './Dashboard'
import { api } from './live'

export type Commercial = { id: number; title: string; url: string | null; original_name: string | null }
export type Device = {
  id: number; name: string; kind: string; revoked_at: string | null; has_pairing_code: boolean
  commercial_enabled: boolean; playlist_loop: boolean; playlist_version: number; playlist: number[]
}
export type Notify = (message: string, error?: boolean) => void
export type Save = (path: string, input: object, reload?: boolean) => Promise<boolean>

function DeviceCode({ device, endpoint, notify }: { device: Device; endpoint: string; notify: Notify }) {
  const [code, setCode] = useState('')
  const [recoverable, setRecoverable] = useState(device.has_pairing_code)
  const [busy, setBusy] = useState(false)
  async function show(action: 'reveal' | 'rotate') {
    setBusy(true)
    try {
      const result = await api<{ code: string }>(endpoint, { action })
      setRecoverable(true)
      setCode(result.code)
    } catch (error) { notify((error as Error).message, true) }
    finally { setBusy(false) }
  }
  return <div className="device-code">
    <div className="buttons">
      {code ? <button className="button" onClick={() => setCode('')}><EyeOff size={16} /> Hide code</button>
        : recoverable ? <button className="button" disabled={busy} onClick={() => void show('reveal')}><Eye size={16} /> Show code</button>
          : <button className="button" disabled={busy} onClick={() => {
            if (confirm('Generate a replacement code for this device? Existing paired sessions stay connected.')) void show('rotate')
          }}>Generate code</button>}
      {code && navigator.clipboard && <button className="button" onClick={() => {
        void navigator.clipboard.writeText(code).then(() => notify('Pairing code copied.')).catch(() => notify('Select the code to copy it.', true))
      }}><Copy size={16} /> Copy code</button>}
    </div>
    {code && <code className="pairing-value">{code}</code>}
  </div>
}

function PlaylistEditor({ device, library, save }: { device: Device; library: Commercial[]; save: (value: object) => Promise<boolean> }) {
  const [items, setItems] = useState(device.playlist)
  const [enabled, setEnabled] = useState(device.commercial_enabled)
  const [loop, setLoop] = useState(device.playlist_loop)
  const [selected, setSelected] = useState('')
  const [saving, setSaving] = useState(false)
  const choices = library.filter(video => !items.includes(video.id))
  const assets = new Map(library.map(video => [video.id, video]))
  function shift(index: number, delta: number) {
    const order = [...items]
    const moved = order.splice(index, 1)[0]
    order.splice(index + delta, 0, moved)
    setItems(order)
  }
  return <details className="commercial-settings">
    <summary><Video size={17} /> Commercial playlist <Pill tone={device.commercial_enabled && device.playlist.length ? 'green' : 'gray'}>
      {device.commercial_enabled && device.playlist.length ? device.playlist.length + ' on' : 'Off'}
    </Pill></summary>
    <form onSubmit={async event => {
      event.preventDefault()
      if (saving) return
      setSaving(true)
      try { await save({ enabled, loop, items, version: device.playlist_version }) }
      finally { setSaving(false) }
    }}>
      <label className="check"><input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} /> Play commercials</label>
      <label className="check"><input type="checkbox" checked={loop} onChange={event => setLoop(event.target.checked)} /> Loop playlist</label>
      {items.length > 0 && <ol className="ordered-editor">{items.map((id, index) => <li key={id}>
        <span>{assets.get(id)?.title ?? 'Removed commercial'}</span>
        <button type="button" className="icon-button" disabled={index === 0} aria-label="Move commercial up" onClick={() => shift(index, -1)}><ArrowUp size={17} /></button>
        <button type="button" className="icon-button" disabled={index === items.length - 1} aria-label="Move commercial down" onClick={() => shift(index, 1)}><ArrowDown size={17} /></button>
        <button type="button" className="icon-button" aria-label="Remove commercial from playlist" onClick={() => setItems(items.filter(item => item !== id))}><Trash2 size={17} /></button>
      </li>)}</ol>}
      <div className="inline-select"><label>Add to playlist<select value={selected} onChange={event => setSelected(event.target.value)}>
        <option value="">{choices.length ? 'Select a commercial' : 'No more commercials in the library'}</option>
        {choices.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select></label><button type="button" className="button" disabled={!selected} onClick={() => { setItems([...items, Number(selected)]); setSelected('') }}><Plus size={17} /> Add</button></div>
      <button className="button primary" disabled={saving}>{saving ? 'Saving…' : 'Save playlist'}</button>
    </form>
  </details>
}

export function DeviceList({ base, devices, library, save, notify, refresh }: {
  base: string; devices: Device[]; library: Commercial[]; save: Save; notify: Notify; refresh: () => void
}) {
  const [editing, setEditing] = useState<number>()
  return <>{devices.map(device => {
    const endpoint = base + '/devices/' + device.id
    return <div className="device-entry" key={device.id}>
      <div className="list-line"><div><strong>{device.name}</strong><small>{device.kind === 'tv' ? 'TV display' : 'Kiosk'}</small></div>
        {device.revoked_at ? <Pill tone="gray">Revoked</Pill> : <div className="buttons">
          <button className="button" onClick={() => setEditing(editing === device.id ? undefined : device.id)}>Rename</button>
          <button className="button" onClick={() => { if (confirm('Revoke access for ' + device.name + '?')) void save(endpoint + '/revoke', {}) }}>Revoke</button>
        </div>}
      </div>
      {!device.revoked_at && <>
        {editing === device.id && <form className="inline-select" onSubmit={async event => {
          event.preventDefault()
          const name = new FormData(event.currentTarget).get('name')
          if (await save(endpoint + '/name', { name })) setEditing(undefined)
        }}><label>Device name<input name="name" defaultValue={device.name} maxLength={80} required /></label><button className="button primary">Save name</button></form>}
        <DeviceCode device={device} endpoint={endpoint + '/pairing-code'} notify={notify} />
        {device.kind === 'tv' && <PlaylistEditor key={device.playlist_version} device={device} library={library} save={async payload => {
          const result = await save(endpoint + '/playlist', payload)
          if (result) refresh()
          return result
        }} />}
      </>}
    </div>
  })}</>
}

export function CommercialLibrary({ base, library, save }: { base: string; library: Commercial[]; save: Save }) {
  const [selected, select] = useState<number>()
  const [search, setSearch] = useState('')
  const item = library.find(video => video.id === selected)
  const [source, setSource] = useState('upload')
  const [saving, setSaving] = useState(false)
  useEffect(() => { setSource(item ? 'keep' : 'upload') }, [item?.id])
  return <div className="settings-grid">
    <section className="card padded">
      <h2>Commercial library</h2><p>Upload a video once and add it to any TV playlist at this branch.</p>
      <label>Search commercials<input value={search} onChange={event => setSearch(event.target.value)} /></label>
      <div className="library-list">{library.filter(video => video.title.toLowerCase().includes(search.toLowerCase())).map(video => <div className="list-line" key={video.id}>
        <div><strong>{video.title}</strong><small>{video.original_name || 'Video link'}</small></div>
        <div className="buttons"><button className="button" onClick={() => select(video.id)}>Edit</button>
          <button className="button" onClick={() => {
            if (confirm('Remove “' + video.title + '” from the library and every playlist using it?')) void save(base + '/commercials/' + video.id + '/delete', {})
          }}>Delete</button></div>
      </div>)}</div>
      {library.length === 0 && <p>No commercials yet.</p>}
    </section>
    <section className="card padded">
      <div className="list-line"><h2>{item ? 'Edit commercial' : 'Add commercial'}</h2>{item && <button className="button" onClick={() => select(undefined)}>Add new</button>}</div>
      <form key={item?.id ?? 'new'} onSubmit={async event => {
        event.preventDefault()
        const form = event.currentTarget
        const fields = new FormData(form)
        setSaving(true)
        try {
          if (await save(base + '/commercials' + (item ? '/' + item.id : ''), fields)) {
            form.reset()
            setSource(item ? 'keep' : 'upload')
          }
        } finally { setSaving(false) }
      }}>
        <label>Commercial title<input name="title" defaultValue={item?.title} maxLength={150} required /></label>
        <label>Video source<select name="source" value={source} onChange={event => setSource(event.target.value)}>
          {item && <option value="keep">Keep saved video</option>}<option value="upload">Upload a video</option><option value="url">Direct video link</option>
        </select></label>
        {source === 'upload' && <label>Video file<input type="file" name="video" accept=".mp4,.webm,video/mp4,video/webm" required /><small>MP4 or WebM, up to 100 MB per file.</small></label>}
        {source === 'url' && <label>Video URL<input name="url" type="url" defaultValue={item?.url ?? ''} placeholder="https://example.com/commercial.mp4" required /></label>}
        <button className="button primary" disabled={saving}>{saving ? 'Saving…' : 'Save commercial'}</button>
      </form>
    </section>
  </div>
}
