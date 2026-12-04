import { guideProvinces, type GuideDay, type GuideDraft, type GuideStop } from '../guides/guidesData'
import { routeTransitions, type ItineraryMap } from './plannerMapRoutes'

type PlanStop = Pick<GuideStop, 'place' | 'start' | 'end' | 'notes'> & {
  mapPlace?: string | null
  tips?: string | null
}

export type TravelPlan = {
  title: string
  destination: string
  province?: string
  city: string
  mapCity?: string | null
  snapshot: string
  experiences: string[]
  localFlavors: string
  days: { title: string; summary?: string | null; stops: PlanStop[] }[]
}

export function toGuideDays(plan: TravelPlan): GuideDay[] {
  return plan.days.map(({ stops }, day) => ({
    id: `day-${day + 1}`,
    stops: stops.map(({ place, start, end, notes, tips }, index) => ({
      place, start, end, notes, id: `stop-${index + 1}`, tips: tips?.trim() ?? '', photos: [],
    })),
  }))
}

export function readPlannerDaySummaries(body: string) {
  const summaries = new Map<number, string>()
  for (const [, day, summary] of body.matchAll(/^Day ([1-7])\r?\n\r?\nDay summary: (.+)$/gm)) {
    summaries.set(Number(day) - 1, summary)
  }
  return summaries
}

export function createPlannerGuideDraft(plan: TravelPlan, routes?: ItineraryMap | null): GuideDraft {
  const transitions = routeTransitions(plan, routes)
  function describe(includeNotes: boolean) {
    return plan.days.map(({ summary, stops }, index) => {
      const details = [`Day ${index + 1}`]
      if (summary?.trim()) details.push(`Day summary: ${summary.trim().replace(/\s+/g, ' ')}`)
      stops.forEach(({ start, end, place, notes }, stopIndex) => {
        const transition = transitions[index].get(stopIndex)
        if (transition) details.push(transition)
        details.push(includeNotes ? `${start}–${end} ${place}\n${notes}` : `${start}–${end} ${place}`)
      })
      return details.join('\n\n')
    }).join('\n\n')
  }
  const completeBody = describe(true)
  // The structured itinerary retains notes if the generated body needs to be shorter.
  const body = completeBody.length <= 12_000 ? completeBody : describe(false)

  const province = guideProvinces.find(name => name.toLowerCase() === plan.province?.trim().toLowerCase()) ?? ''
  return {
    title: plan.title,
    province,
    city: plan.city,
    place: plan.destination,
    body,
    itinerary: toGuideDays(plan),
    itinerarySource: 'generated',
    photos: [],
    status: 'draft',
  }
}
