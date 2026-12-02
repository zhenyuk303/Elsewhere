import { guideProvinces, type GuideDay, type GuideDraft, type GuideStop } from '../guides/guidesData'

type PlanStop = Pick<GuideStop, 'place' | 'start' | 'end' | 'notes'> & { mapPlace?: string | null }

export type TravelPlan = {
  title: string
  destination: string
  province?: string
  city: string
  mapCity?: string | null
  snapshot: string
  experiences: string[]
  localFlavors: string
  days: { title: string; stops: PlanStop[] }[]
}

export function toGuideDays(plan: TravelPlan): GuideDay[] {
  return plan.days.map(({ stops }, day) => ({
    id: `day-${day + 1}`,
    stops: stops.map(({ place, start, end, notes }, index) => ({
      place, start, end, notes, id: `stop-${index + 1}`, tips: '', photos: [],
    })),
  }))
}

export function createPlannerGuideDraft(plan: TravelPlan): GuideDraft {
  const body = plan.days.map(({ stops }, index) => {
    const descriptions = stops.map(({ start, end, place, notes }) => `${start}–${end} ${place}\n${notes}`)
    return [`Day ${index + 1}`, ...descriptions].join('\n\n')
  }).join('\n\n')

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
