import { useCallback, useEffect, useRef, useState } from 'react'
import Echo from 'laravel-echo'
import Pusher from 'pusher-js'
import type { Snapshot, Socket } from './types'

export class RequestError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

export async function api<T>(url: string, input?: object): Promise<T> {
  const csrf = document.querySelector<HTMLMetaElement>('meta[name="csrf-token"]')?.content ?? ''
  const multipart = input instanceof FormData
  const response = await fetch(url, {
    method: input ? 'POST' : 'GET', body: multipart ? input : input ? JSON.stringify(input) : undefined,
    headers: { Accept: 'application/json', 'X-CSRF-TOKEN': csrf, ...(!multipart && { 'Content-Type': 'application/json' }) },
    cache: 'no-store', signal: AbortSignal.timeout(multipart ? 180000 : 10000),
  })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    const detail = Object.values(body?.errors ?? {}).flat()[0]
    throw new RequestError(response.status, String(detail ?? body?.message ?? 'The server could not complete that request.'))
  }
  return response.json() as Promise<T>
}

export function commandKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (value, index) => {
    const byte = index === 6 ? (value & 15) | 64 : index === 8 ? (value & 63) | 128 : value
    return ([4, 6, 8, 10].includes(index) ? '-' : '') + byte.toString(16).padStart(2, '0')
  }).join('')
}

export async function queueCommand<T>(identity: string, url: string, input: object): Promise<T> {
  const command = { ...input } as Record<string, unknown>
  // Keep the pending request key across a reload without storing customer answers.
  delete command.answers
  const storageKey = 'qf-command:' + identity + ':' + url + ':' + JSON.stringify(command)
  const key = sessionStorage.getItem(storageKey) ?? commandKey()
  sessionStorage.setItem(storageKey, key)
  try {
    const result = await api<T>(url, { ...input, key })
    sessionStorage.removeItem(storageKey)
    return result
  } catch (error) {
    if (error instanceof RequestError && error.status >= 400 && error.status < 500) sessionStorage.removeItem(storageKey)
    throw error
  }
}

export function useLive(branch: number | undefined, socket: Socket) {
  const [record, setRecord] = useState<{ branch: number; snapshot: Snapshot }>()
  const [connection, setConnection] = useState<'connecting' | 'live' | 'polling' | 'offline'>('connecting')
  const refreshRef = useRef<() => void>(() => {})
  const refresh = useCallback(() => refreshRef.current(), [])

  useEffect(() => {
    if (!branch) return
    let stopped = false
    let pending = false
    let refreshAgain = false
    let subscribed = false
    let reachable = false
    let timer: number | undefined
    setConnection('connecting')

    const pull = async () => {
      if (pending) { refreshAgain = true; return }
      if (stopped) return
      pending = true
      window.clearTimeout(timer)
      try {
        const snapshot = await api<Snapshot>('/queue/' + branch)
        if (stopped) return
        reachable = true
        setRecord({ branch, snapshot })
        setConnection(subscribed ? 'live' : 'polling')
      } catch (error) {
        if (stopped) return
        reachable = false
        setConnection('offline')
        if (error instanceof RequestError && [401, 403, 419].includes(error.status)) {
          setRecord(undefined)
          window.location.assign('/')
        }
      } finally {
        pending = false
        if (!stopped) {
          if (refreshAgain) {
            refreshAgain = false
            void pull()
          } else timer = window.setTimeout(pull, subscribed && reachable ? 15000 : 4000)
        }
      }
    }
    refreshRef.current = pull
    const offline = () => { reachable = false; setConnection('offline') }
    window.addEventListener('online', pull)
    window.addEventListener('offline', offline)
    void pull()

    let echo: Echo<'reverb'> | undefined
    if (socket.enabled && socket.key) {
      const secure = window.location.protocol === 'https:'
      const port = Number(window.location.port) || (secure ? 443 : 80)
      Object.assign(window, { Pusher })
      echo = new Echo({
        broadcaster: 'reverb', key: socket.key, wsHost: window.location.hostname, wsPort: port, wssPort: port,
        forceTLS: secure, enabledTransports: ['ws', 'wss'], disableStats: true,
        authEndpoint: '/broadcasting/auth',
        auth: { headers: { 'X-CSRF-TOKEN': document.querySelector<HTMLMetaElement>('meta[name="csrf-token"]')?.content ?? '' } },
      })
      echo.private('branch.' + branch).subscribed(() => { subscribed = true; void pull() })
        .listen('.queue.changed', pull)
        .error(() => { subscribed = false; void pull() })
      echo.connector.pusher.connection.bind('state_change', ({ current }: { current: string }) => {
        if (current !== 'connected') {
          subscribed = false
          if (reachable) setConnection('polling')
          void pull()
        }
      })
    }

    return () => {
      stopped = true
      window.clearTimeout(timer)
      window.removeEventListener('online', pull)
      window.removeEventListener('offline', offline)
      echo?.leave('branch.' + branch)
      echo?.disconnect()
    }
  }, [branch, socket.enabled, socket.key])

  const snapshot = record?.branch === branch ? record?.snapshot : undefined
  return { snapshot, connection, refresh, available: !!snapshot && (connection === 'live' || connection === 'polling') }
}
