import { travelRequest } from '../travel/travelApi'
import type { Center } from './amap'
import type { TravelPlan } from './plannerPlan'

export type RoutePoint = { lng: number; lat: number }
export type RouteStop = { order: number; label: string; name: string | null; position: RoutePoint | null }
type RouteLeg = {
  from: number
  to: number
  mode: 'walking' | 'driving'
  path: RoutePoint[]
  distanceMeters?: number | null
  durationSeconds?: number | null
}
export type RouteDay = {
  number: number
  stops: RouteStop[]
  legs: RouteLeg[]
}
export type ItineraryMap = {
  status: 'ready' | 'partial' | 'unresolved' | 'unsupported' | 'not_configured'
  days: RouteDay[]
  center?: RoutePoint | null
}

const kilometers = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })

export function routeTransitions(plan: TravelPlan, routes?: ItineraryMap | null) {
  return plan.days.map(({ stops }, dayIndex) => {
    const transitions = new Map<number, string>()
    if (routes?.status !== 'ready' && routes?.status !== 'partial') return transitions
    const day = routes.days.find(day => day.number === dayIndex + 1)
    for (const leg of day?.legs ?? []) {
      const from = stops[leg.from - 1]?.place
      const to = stops[leg.to - 1]?.place
      if (!from || !to || leg.from >= leg.to || !leg.path.length) continue
      const facts = [`${from} → ${to}`, leg.mode === 'walking' ? 'Walking' : 'Driving']
      const { distanceMeters, durationSeconds } = leg
      if (typeof distanceMeters === 'number' && Number.isFinite(distanceMeters) && distanceMeters >= 0) {
        facts.push(distanceMeters < 1000 ? `${distanceMeters} m` : `${kilometers.format(distanceMeters / 1000)} km`)
      }
      if (typeof durationSeconds === 'number' && Number.isFinite(durationSeconds) && durationSeconds >= 0) {
        facts.push(durationSeconds < 60 ? `${durationSeconds} sec` : `${Math.round(durationSeconds / 60)} min`)
      }
      transitions.set(leg.to - 1, facts.join(' · '))
    }
    return transitions
  })
}

export function planMapPoint(point: RoutePoint): Center {
  return [point.lng, point.lat]
}

export function loadItineraryMap(plan: TravelPlan, signal: AbortSignal) {
  return travelRequest<ItineraryMap>('/amap/itinerary', 'POST', {
    city: plan.city, province: plan.province, mapCity: plan.mapCity,
    days: plan.days.map(day => ({ stops: day.stops.map(stop => ({
      label: stop.place, query: stop.mapPlace?.trim() || stop.place,
    })) })),
  }, signal)
}

export function dayColor(day: number) {
  return ['#395aba', '#007e9a', '#25804c', '#a85914', '#8c50b0', '#c54766', '#535f73'][day - 1] ?? '#395aba'
}
