import { useEffect, useRef, useState } from 'react'
import { travelRequest } from '../travel/travelApi'
import { loadAmap, type Amap, type AmapInstance, type AmapOverlay } from './amap'
import { dayColor, loadItineraryMap, planMapPoint, type ItineraryMap, type RouteStop } from './plannerMapRoutes'
import type { TravelPlan } from './plannerPlan'
import './planner-map-preview.css'

const overview: [number, number] = [105, 35]
const overviewZoom = 4
const cityZoom = 11
const routePadding: [number, number, number, number] = [108, 35, 64, 42]

const mapCategories = [
  { name: 'Attractions', icon: 'M12 3l2.7 5.47 6.03.88-4.36 4.25 1.03 6.01L12 16.77l-5.4 2.84 1.03-6.01L3.27 9.35l6.03-.88L12 3Z' },
  { name: 'Stays', icon: 'M3 18V7m18 11v-7a2 2 0 0 0-2-2h-7v6m-9 0h18M6 11h2' },
  { name: 'Food', icon: 'M5 3v5a3 3 0 0 0 6 0V3M8 3v18m11 0V3c-2 1.4-3 4.2-3 8h3' },
  { name: 'Transit', icon: 'M7 3h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm-2 8h14M8 14h.01m8 0h.01M8 17l-2 4m10-4 2 4' },
]

export function PlannerMapPreview({ plan, savedRoutes }: {
  plan?: TravelPlan
  savedRoutes?: { result?: ItineraryMap | null; error?: string | null; pending: boolean; busy: boolean; retry: () => unknown }
}) {
  const container = useRef<HTMLDivElement>(null)
  const activeMap = useRef<AmapInstance | null>(null)
  const sdk = useRef<Amap | null>(null)
  const drawn = useRef<AmapOverlay[]>([])
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [routeAttempt, setRouteAttempt] = useState(0)
  const [lookup, setLookup] = useState<{ plan: TravelPlan; result?: ItineraryMap; error?: string }>()
  const [focusedDay, setFocusedDay] = useState<number>()
  const [selected, setSelected] = useState<{ day: number; stop: RouteStop }>()
  const current = lookup?.plan === plan ? lookup : undefined
  const routes = savedRoutes ? savedRoutes.result : current?.result
  const lookupError = savedRoutes ? savedRoutes.error : current?.error
  const plotting = !!plan && ready && (savedRoutes ? savedRoutes.pending : !current)
  const localLookup = !savedRoutes
  const mapInputs = plan ? JSON.stringify([plan.city, plan.province, plan.mapCity, plan.days]) : ''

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

        const map = new provider.Map(element, { center: overview, zoom: overviewZoom, viewMode: '2D' })
        activeMap.current = map
        sdk.current = provider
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
      sdk.current = null
    }
  }, [attempt])

  useEffect(() => {
    setFocusedDay(undefined)
    setSelected(undefined)
  }, [mapInputs])

  useEffect(() => {
    setLookup(undefined)
    if (!localLookup || !plan || !ready) return
    const request = new AbortController()
    loadItineraryMap(plan, request.signal).then(result => {
      if (!request.signal.aborted) setLookup({ plan, result })
    }).catch(failure => {
      if (!request.signal.aborted) setLookup({ plan,
        error: failure instanceof Error ? failure.message : 'Could not load routes.',
      })
    })
    return () => request.abort()
  }, [localLookup, plan, ready, routeAttempt])

  useEffect(() => {
    const map = activeMap.current
    const provider = sdk.current
    if (!ready || !map || !provider) return
    const overlays: AmapOverlay[] = []
    for (const day of routes?.days ?? []) {
      if (focusedDay !== undefined && focusedDay !== day.number) continue
      const color = dayColor(day.number)
      for (const leg of day.legs) {
        overlays.push(new provider.Polyline({
          path: leg.path.map(planMapPoint), strokeColor: color, strokeWeight: 5, strokeOpacity: 0.95,
          isOutline: true, outlineColor: '#fff', borderWeight: 2, lineCap: 'round', lineJoin: 'round',
        }))
      }
      for (const stop of day.stops) {
        if (!stop.position) continue
        const pin = document.createElement('button')
        pin.type = 'button'
        pin.className = 'planner-route-pin'
        pin.style.backgroundColor = color
        pin.textContent = stop.order === 1 ? `Day ${day.number}` : String(stop.order)
        pin.title = stop.name ?? stop.label
        pin.setAttribute('aria-label', `Day ${day.number}, stop ${stop.order}, ${stop.label}`)
        pin.addEventListener('click', event => {
          event.stopPropagation()
          setSelected({ day: day.number, stop })
        })
        overlays.push(new provider.Marker({ position: planMapPoint(stop.position), content: pin,
          anchor: 'bottom-center', zIndex: 130 + day.number,
        }))
      }
    }
    if (overlays.length) {
      map.add(overlays)
      map.setFitView(overlays, true, routePadding, 15)
    } else if (routes?.center) {
      map.setZoomAndCenter(cityZoom, planMapPoint(routes.center))
    } else {
      map.setZoomAndCenter(overviewZoom, overview)
    }
    drawn.current = overlays
    return () => {
      drawn.current = []
      if (activeMap.current === map && overlays.length) map.remove(overlays)
    }
  }, [ready, routes, focusedDay])

  function recenter() {
    const map = activeMap.current
    if (!map) return
    if (drawn.current.length) map.setFitView(drawn.current, true, routePadding, 15)
    else if (routes?.center) map.setZoomAndCenter(cityZoom, planMapPoint(routes.center))
    else map.setZoomAndCenter(overviewZoom, overview)
  }

  const routeStatus = lookupError || (routes?.status === 'not_configured' ? 'Route search is not configured.'
    : routes?.status === 'unsupported' ? 'Route coverage currently requires a mainland China city.'
    : routes?.status === 'unresolved' ? 'No itinerary stops could be located.'
    : routes?.status === 'partial' ? 'Some stops or road segments could not be verified.' : '')

  return (
    <figure className={ready ? 'planner-map-preview planner-map-preview--ready' : 'planner-map-preview'}>
      <div className="planner-map-stage" ref={container} aria-hidden={!ready} />
      <div className="planner-map-top">
        <div className="planner-map-categories" role="group" aria-label="Map categories">
          {mapCategories.map(({ name, icon }) => (
            <button type="button" key={name} disabled>
              <svg aria-hidden="true" viewBox="0 0 24 24"><path d={icon} /></svg>
              {name}
            </button>
          ))}
        </div>
        {ready && plan && (
          <div className="planner-route-tools">
            {!!routes?.days.some(day => day.stops.some(stop => stop.position)) && (
              <div className="planner-route-days" role="group" aria-label="Itinerary route days">
                <button type="button" aria-pressed={focusedDay === undefined}
                  onClick={() => { setFocusedDay(undefined); setSelected(undefined) }}>All days</button>
                {routes.days.map(day => (
                  <button type="button" key={day.number} aria-pressed={focusedDay === day.number}
                    disabled={!day.stops.some(stop => stop.position)}
                    onClick={() => { setFocusedDay(day.number); setSelected(undefined) }}>
                    <span style={{ backgroundColor: dayColor(day.number) }} />Day {day.number}
                  </button>
                ))}
              </div>
            )}
            {plotting && <p role="status">Locating stops and planning routes…</p>}
            {routeStatus && <p role={lookupError ? 'alert' : 'status'}>{routeStatus}</p>}
            {(lookupError || routes?.status === 'partial' || routes?.status === 'unresolved') && (
              <button type="button" className="planner-route-retry" disabled={savedRoutes?.busy}
                onClick={() => savedRoutes ? void savedRoutes.retry() : setRouteAttempt(value => value + 1)}>Retry routes</button>
            )}
          </div>
        )}
      </div>
      {ready && selected && (
        <div className="planner-route-stop" role="status">
          <button type="button" aria-label="Dismiss route stop" onClick={() => setSelected(undefined)}>×</button>
          <span>Day {selected.day} · Stop {selected.stop.order}</span>
          <strong>{selected.stop.label}</strong>
          {selected.stop.name && selected.stop.name !== selected.stop.label && <small>{selected.stop.name}</small>}
        </div>
      )}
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
          <button type="button" aria-label={routes?.days.some(day => day.stops.some(stop => stop.position))
            ? 'Fit travel route' : 'Center map'} onClick={recenter}>
            <svg aria-hidden="true" viewBox="0 0 24 24">
              <circle cx="12" cy="12" r="6" />
              <path d="M12 2v4m0 12v4M2 12h4m12 0h4" />
            </svg>
          </button>
        </div>
      ) : (
        <div className="planner-map-status">
          <p role={error ? 'alert' : 'status'}>{error || 'Loading travel map…'}</p>
          {error && <button type="button" onClick={() => { setError(''); setAttempt(value => value + 1) }}>Retry map</button>}
        </div>
      )}
    </figure>
  )
}
