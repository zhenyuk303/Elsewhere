import { useEffect, useRef, useState } from 'react'
import { travelRequest } from '../travel/travelApi'
import { loadAmap, type AmapInstance } from './amap'
import './planner-map-preview.css'

const beijing: [number, number] = [116.3974, 39.9093]
const startZoom = 12

const mapCategories = [
  { name: 'Attractions', icon: 'M12 3l2.7 5.47 6.03.88-4.36 4.25 1.03 6.01L12 16.77l-5.4 2.84 1.03-6.01L3.27 9.35l6.03-.88L12 3Z' },
  { name: 'Stays', icon: 'M3 18V7m18 11v-7a2 2 0 0 0-2-2h-7v6m-9 0h18M6 11h2' },
  { name: 'Food', icon: 'M5 3v5a3 3 0 0 0 6 0V3M8 3v18m11 0V3c-2 1.4-3 4.2-3 8h3' },
  { name: 'Transit', icon: 'M7 3h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm-2 8h14M8 14h.01m8 0h.01M8 17l-2 4m10-4 2 4' },
]

const mapDays = [
  {
    className: 'planner-map-day--one',
    number: 1,
    route: 'M39 46H49V56H62',
    markers: [[39, 46], [62, 56]],
  },
  {
    className: 'planner-map-day--two',
    number: 2,
    route: 'M22 37H32V57H27V69H44V77H52',
    markers: [[22, 37], [27, 69], [52, 77]],
  },
  {
    className: 'planner-map-day--three',
    number: 3,
    route: 'M69 37L77 31V23',
    markers: [[77, 23]],
  },
]

export function PlannerMapPreview() {
  const container = useRef<HTMLDivElement>(null)
  const activeMap = useRef<AmapInstance | null>(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const request = new AbortController()
    let timer: number | undefined
    const element = container.current
    if (!element) return

    function reportFailure(message: string) {
      if (request.signal.aborted) return
      window.clearTimeout(timer)
      activeMap.current?.destroy()
      activeMap.current = null
      setError(message)
    }

    async function renderMap() {
      try {
        const { key } = await travelRequest<{ key: string }>('/amap/config', 'GET', undefined, request.signal)
        const publicKey = import.meta.env.VITE_AMAP_KEY || key
        if (publicKey !== key) throw new Error('The browser map key does not match the server configuration.')
        const provider = await loadAmap(publicKey)
        if (request.signal.aborted || !element) return

        const map = new provider.Map(element, { center: beijing, zoom: startZoom, viewMode: '2D' })
        activeMap.current = map
        timer = window.setTimeout(() => reportFailure('The map did not finish loading. Try again.'), 12000)
        map.on('complete', () => {
          if (request.signal.aborted) return
          window.clearTimeout(timer)
          setReady(true)
        })
      } catch (failure) {
        reportFailure(failure instanceof Error ? failure.message : 'The map is unavailable.')
      }
    }

    void renderMap()
    return () => {
      request.abort()
      window.clearTimeout(timer)
      activeMap.current?.destroy()
      activeMap.current = null
    }
  }, [attempt])

  return (
    <figure className={ready ? 'planner-map-preview planner-map-preview--ready' : 'planner-map-preview'}>
      <div className="planner-map-stage" ref={container} aria-hidden={!ready} />
      {!ready && (
        <>
          <svg className="planner-map-illustration planner-map-routes" aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
            {mapDays.map(({ className, number, route }) => <path className={className} d={route} key={number} />)}
          </svg>
          <div className="planner-map-markers" aria-hidden="true">
            {mapDays.map(({ className, number, markers }) => markers.map(([x, y]) => (
              <span className={`planner-map-pin ${className}`} key={`${x}-${y}`}
                style={{ left: `${x}%`, top: `${y}%` }}>{number}</span>
            )))}
          </div>
          <figcaption className="planner-map-key">
            <ul aria-label="Itinerary days">
              {mapDays.map(({ className, number }) => <li className={className} key={number}>Day {number}</li>)}
            </ul>
            <span>Illustrative map preview</span>
          </figcaption>
        </>
      )}
      <div className="planner-map-categories" role="group" aria-label="Map categories">
        {mapCategories.map(({ name, icon }) => (
          <button type="button" key={name} disabled>
            <svg aria-hidden="true" viewBox="0 0 24 24"><path d={icon} /></svg>
            {name}
          </button>
        ))}
      </div>
      {ready ? (
        <div className="planner-map-controls" role="group" aria-label="Map tools">
          <div className="planner-map-zoom">
            <button type="button" aria-label="Zoom in" onClick={() => activeMap.current?.zoomIn()}>
              <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg>
            </button>
            <button type="button" aria-label="Zoom out" onClick={() => activeMap.current?.zoomOut()}>
              <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12h14" /></svg>
            </button>
          </div>
          <button type="button" aria-label="Center map on Beijing"
            onClick={() => activeMap.current?.setZoomAndCenter(startZoom, beijing)}>
            <svg aria-hidden="true" viewBox="0 0 24 24">
              <circle cx="12" cy="12" r="6" />
              <path d="M12 2v4m0 12v4M2 12h4m12 0h4" />
            </svg>
          </button>
        </div>
      ) : (
        <div className="planner-map-status">
          <p role={error ? 'alert' : 'status'}>{error || 'Loading Beijing map…'}</p>
          {error && <button type="button" onClick={() => { setError(''); setAttempt(value => value + 1) }}>Retry map</button>}
        </div>
      )}
    </figure>
  )
}
