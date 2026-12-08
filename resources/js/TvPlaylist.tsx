import { useEffect, useState } from 'react'
import type { Playlist } from './types'

const prefix = 'qf-tv-media-v1:'

export async function clearTvMedia(identity: string) {
  if (!('caches' in window)) return
  try {
    const names = await caches.keys()
    await Promise.all(names.filter(name => name.startsWith(prefix + identity + ':')).map(name => caches.delete(name)))
  } catch {
    // A browser can disable storage while still allowing video playback.
  }
}

function sameOrigin(url: string) {
  return new URL(url, location.href).origin === location.origin
}

async function localSource(url: string, cacheName: string, signal: AbortSignal) {
  if (!sameOrigin(url) || !('caches' in window)) return url
  try {
    const cache = await caches.open(cacheName)
    const request = new Request(url, { credentials: 'same-origin' })
    const cached = await cache.match(request)
    if (cached) return URL.createObjectURL(await cached.blob())
    const response = await fetch(request, { signal })
    if (!response.ok || response.status !== 200 || !response.headers.get('Content-Type')?.startsWith('video/')) return url
    const file = await response.blob()
    if (signal.aborted) return url
    await cache.put(request, new Response(file, { headers: { 'Content-Type': file.type } })).catch(() => {})
    return URL.createObjectURL(file)
  } catch {
    return url
  }
}

export default function TvPlaylist({ playlist, identity, branch, finished }: {
  playlist: Playlist; identity: string; branch: number; finished: (failed: boolean) => void
}) {
  const [position, setPosition] = useState(0)
  const [failed, setFailed] = useState(0)
  const [loaded, setLoaded] = useState<{ url: string; play: string }>()
  const item = playlist.items[position]
  const name = prefix + identity + ':' + branch + ':' + playlist.id
  const src = loaded?.url === item?.url ? loaded?.play : undefined

  useEffect(() => {
    if (!('caches' in window)) return
    const active = new Set(playlist.items.filter(item => sameOrigin(item.url)).map(item => new URL(item.url, location.href).href))
    void caches.open(name).then(async cache => {
      const saved = await cache.keys()
      await Promise.all(saved.filter(request => !active.has(request.url)).map(request => cache.delete(request)))
    }).catch(() => {})
  }, [name, playlist.items])

  useEffect(() => {
    if (!item) return
    const controller = new AbortController()
    let objectUrl: string | undefined
    void localSource(item.url, name, controller.signal).then(play => {
      if (controller.signal.aborted) {
        if (play.startsWith('blob:')) URL.revokeObjectURL(play)
        return
      }
      if (play.startsWith('blob:')) objectUrl = play
      setLoaded({ url: item.url, play })
    })
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [item?.url, name])

  function advance(error: boolean) {
    if (error) {
      if (failed + 1 === playlist.items.length) { finished(true); return }
      setFailed(failed + 1)
    }
    if (position + 1 < playlist.items.length) setPosition(position + 1)
    else if (playlist.loop) setPosition(0)
    else finished(error)
  }

  return <section className="tv-commercial" aria-label="Video commercial">
    {src && <video key={src} src={src} autoPlay muted loop={playlist.loop && playlist.items.length === 1} playsInline aria-label={item.title}
      onPlaying={() => setFailed(0)} onEnded={() => advance(false)} onError={() => advance(true)} />}
  </section>
}
