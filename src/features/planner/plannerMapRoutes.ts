import { travelRequest } from '../travel/travelApi'
import type { Center } from './amap'
import type { TravelPlan } from './plannerPlan'

export type RoutePoint = { lng: number; lat: number }
export type RouteStop = { order: number; label: string; name: string | null; position: RoutePoint | null }
export type RouteDay = {
  number: number
  stops: RouteStop[]
  legs: { from: number; to: number; mode: 'walking' | 'driving'; path: RoutePoint[] }[]
}
export type ItineraryMap = {
  status: 'ready' | 'partial' | 'unresolved' | 'unsupported' | 'not_configured'
  days: RouteDay[]
  center?: RoutePoint | null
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
