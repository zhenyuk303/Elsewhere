import { useMemo, useState, type ComponentType } from 'react'
import type { Guide } from './guidesData'
import './guide-route-map.css'

export type GuideMapRequest = {
  guideId: string
  province: string
  city?: string
  place: string
  day: number
  stops: { id: string; place: string }[]
}

// A connected map can geocode the request and render its SDK here.
export type GuideMapRendererProps = {
  request: GuideMapRequest
  activeStopId?: string
  onSelectStop: (id: string) => void
}

export type GuideMapRenderer = ComponentType<GuideMapRendererProps>

function DemoGuideMap({ request, activeStopId, onSelectStop }: GuideMapRendererProps) {
  const points = request.stops.map((stop, index, stops) => {
    if (stops.length === 1) return { ...stop, x: 50, y: 48 }
    const progress = index / (stops.length - 1)
    return {
      ...stop,
      x: 15 + 70 * progress,
      y: 69 - 35 * progress - 16 * Math.sin(progress * Math.PI * 2.5),
    }
  })

  return (
    <div className="guide-route-surface" role="group" aria-label="Demo route map">
      <svg className="guide-route-diagram" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <polyline className="guide-route-line" points={points.map(({ x, y }) => `${x},${y}`).join(' ')} />
      </svg>
      {points.map(({ id, place, x, y }, index) => (
        <button className="guide-route-pin" key={id} type="button" style={{ left: `${x}%`, top: `${y}%` }}
          aria-label={`Stop ${index + 1}: ${place}`} aria-pressed={activeStopId === id} onClick={() => onSelectStop(id)}>
          {index + 1}
        </button>
      ))}
      <span className="guide-route-demo-label">Demo map</span>
    </div>
  )
}

export function GuideRouteMap({ guide, onBack, MapRenderer = DemoGuideMap }: {
  guide: Guide
  onBack: () => void
  MapRenderer?: GuideMapRenderer
}) {
  const [selectedDay, setSelectedDay] = useState(0)
  const [selectedStopId, setSelectedStopId] = useState<string>()
  const dayCount = guide.itinerary?.length ?? 0
  const dayIndex = Math.min(selectedDay, Math.max(0, dayCount - 1))
  const { stops, request } = useMemo(() => {
    const stops = guide.itinerary?.[dayIndex]?.stops.filter(stop => stop.place.trim()) ?? []
    const request: GuideMapRequest = {
      guideId: guide.id,
      province: guide.province,
      city: guide.city,
      place: guide.place,
      day: dayIndex + 1,
      stops: stops.map(({ id, place }) => ({ id, place: place.trim() })),
    }
    return { stops, request }
  }, [guide, dayIndex])
  const activeStopId = stops.find(stop => stop.id === selectedStopId)?.id ?? stops[0]?.id

  return (
    <div className="guide-route-map">
      <header className="guide-route-map-header">
        <h2 id="guide-route-title" tabIndex={-1}>Route map</h2>
        <button className="guide-route-back" type="button" onClick={onBack}>
          <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5m7 7-7-7 7-7" /></svg>
          Back to guides
        </button>
      </header>
      <p className="guide-route-location">{guide.place || guide.city || guide.province}</p>
      {dayCount > 1 && (
        <label className="guide-route-day">
          <span>Itinerary day</span>
          <select value={dayIndex} onChange={event => {
            setSelectedDay(Number(event.target.value))
            setSelectedStopId(undefined)
          }}>
            {guide.itinerary?.map((day, index) => <option key={day.id} value={index}>Day {index + 1}</option>)}
          </select>
        </label>
      )}
      <MapRenderer request={request} activeStopId={activeStopId} onSelectStop={setSelectedStopId} />
      {stops.length ? (
        <ol className="guide-route-stops" aria-label="Route stops">
          {stops.map(({ id, place, start }, index) => (
            <li key={id}>
              <button type="button" aria-pressed={id === activeStopId} onClick={() => setSelectedStopId(id)}>
                <span className="guide-route-stop-number" aria-hidden="true">{index + 1}</span>
                <span className="guide-route-stop-place">{place}</span>
                {start && <time dateTime={start}>{start}</time>}
              </button>
            </li>
          ))}
        </ol>
      ) : <p className="guide-route-empty">No itinerary stops to show.</p>}
    </div>
  )
}
