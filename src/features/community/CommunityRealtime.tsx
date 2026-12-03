import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { directApi, type DirectMessage, type Presence } from './communityDirectApi'

type Event = { type: 'connected' } | { type: 'message'; message: DirectMessage }
type Listener = (event: Event) => void
const Realtime = createContext<(listener: Listener) => () => void>(() => () => {})

export function CommunityRealtime({ ownerId, children }: { ownerId?: number; children: ReactNode }) {
  const listeners = useRef(new Set<Listener>())
  const subscribe = useCallback((listener: Listener) => {
    listeners.current.add(listener)
    return () => { listeners.current.delete(listener) }
  }, [])

  useEffect(() => {
    if (ownerId === undefined || !window.WebSocket) return
    const url = new URL('/api/community/realtime', location.href)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    let socket: WebSocket
    let reconnect: number | undefined
    let heartbeat: number | undefined
    let delay = 1000
    let stopped = false
    let lastFrame = Date.now()
    const emit = (event: Event) => listeners.current.forEach(listener => listener(event))

    function beat() {
      if (socket?.readyState !== WebSocket.OPEN) return
      if (Date.now() - lastFrame > 65_000) socket.close()
      else socket.send('heartbeat')
    }

    function connect() {
      socket = new WebSocket(url)
      socket.onopen = () => {
        if (stopped) return
        lastFrame = Date.now()
        delay = 1000
        heartbeat = window.setInterval(beat, 25_000)
        emit({ type: 'connected' })
      }
      socket.onmessage = ({ data }) => {
        lastFrame = Date.now()
        if (stopped || typeof data !== 'string') return
        try {
          const frame = JSON.parse(data)
          if (frame.type === 'message' && frame.message) emit(frame)
        } catch { /* Ignore malformed frames. */ }
      }
      socket.onclose = () => {
        window.clearInterval(heartbeat)
        if (!stopped) {
          reconnect = window.setTimeout(connect, delay)
          delay = Math.min(12_000, delay * 2)
        }
      }
    }

    connect()
    document.addEventListener('visibilitychange', beat)
    return () => {
      stopped = true
      window.clearInterval(heartbeat)
      window.clearTimeout(reconnect)
      document.removeEventListener('visibilitychange', beat)
      socket.close()
    }
  }, [ownerId])

  return <Realtime.Provider value={subscribe}>{children}</Realtime.Provider>
}

export function useCommunityRealtime() { return useContext(Realtime) }

export function PresenceBadge({ peer }: { peer: number }) {
  const [state, setState] = useState<{ peer: number; value: Presence }>()
  useEffect(() => {
    const controller = new AbortController()
    let timer: number | undefined
    async function check() {
      const value = await directApi.presence(peer, controller.signal).then(result => result.status ?? 'unknown')
        .catch(() => 'unknown' as const)
      if (controller.signal.aborted) return
      setState({ peer, value })
      timer = window.setTimeout(check, 3500)
    }
    void check()
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [peer])
  const status = state?.peer === peer ? state.value : 'unknown'
  return <span className="community-presence" data-status={status} role="status">
    {status === 'online' ? '在线' : status === 'offline' ? '离线' : '状态未知'}
  </span>
}
