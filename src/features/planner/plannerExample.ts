import type { GuideDay, GuideDraft, GuideStop } from '../guides/guidesData'

export const plannerTitle = 'Beijing in 3 Days'
export const plannerDestination = 'Beijing, China'

function stop(id: string, place: string, start: string, end: string, notes: string): GuideStop {
  return { id, place, start, end, notes, tips: '', photos: [] }
}

export const plannerDays: GuideDay[] = [
  {
    id: 'beijing-day-1',
    stops: [
      stop('forbidden-city', 'Forbidden City', '09:00', '12:30',
        'Walk the palace’s central axis, then take time to explore a few of the smaller courtyards.'),
      stop('jingshan-park', 'Jingshan Park', '14:00', '15:30',
        'Climb the hill for a view of the palace roofs and the streets beyond the old city walls.'),
    ],
  },
  {
    id: 'beijing-day-2',
    stops: [
      stop('shichahai', 'Shichahai', '09:00', '11:30',
        'Follow the lakeshore and turn into the hutongs for a slower look at the neighborhood.'),
      stop('temple-of-heaven', 'Temple of Heaven', '13:30', '16:00',
        'Cross the park to the Hall of Prayer for Good Harvests and spend some time on the tree-lined paths.'),
      stop('qianmen', 'Qianmen', '17:00', '19:00',
        'Walk through the lanes near Dashilan and stop for dinner in the neighborhood.'),
    ],
  },
  {
    id: 'beijing-day-3',
    stops: [
      stop('mutianyu-great-wall', 'Mutianyu Great Wall', '09:30', '14:00',
        'Walk between the watchtowers for views of the forested ridges, with time to pause before heading back to Beijing.'),
    ],
  },
]

export function createPlannerGuideDraft(): GuideDraft {
  const body = plannerDays.map(({ stops }, index) => {
    const descriptions = stops.map(({ start, end, place, notes }) => `${start}–${end} ${place}\n${notes}`)
    return [`Day ${index + 1}`, ...descriptions].join('\n\n')
  }).join('\n\n')

  return {
    title: plannerTitle,
    province: 'Beijing',
    city: 'Beijing',
    place: 'Beijing',
    body,
    itinerary: plannerDays.map(day => ({ ...day, stops: day.stops.map(stop => ({ ...stop, photos: [...stop.photos] })) })),
    photos: [],
    status: 'draft',
  }
}
