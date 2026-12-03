import { newTravelId, prepareTravelPhotos, travelRequest } from '../travel/travelApi'
import { guideRepository, type Guide, type GuideDraft } from './guidesData'

export async function listSavedGuides() {
  return travelRequest<Guide[]>('/guides')
}

export const serverGuides = {
  newId: newTravelId,

  async list(ownerId: number): Promise<Guide[]> {
    const [saved, browser] = await Promise.all([listSavedGuides(), guideRepository.list(ownerId).catch(() => [])])
    const ids = new Set(saved.map(guide => guide.id))
    const browserById = new Map(browser.map(guide => [guide.id, guide]))
    // A browser edit can predate the account's initial copy of a former sample.
    const accountGuides = saved.map(guide => guide.status == null && guide.id.startsWith('sample-')
      ? browserById.get(guide.id) ?? guide : guide)
    return [...accountGuides, ...browser.filter(guide => !ids.has(guide.id))]
  },

  async save(_ownerId: number, draft: GuideDraft, id = newTravelId()): Promise<Guide> {
    const prepare = prepareTravelPhotos()
    const mapPhotos = async (photos: string[]) => {
      const paths: string[] = []
      for (const photo of photos) paths.push(await prepare(photo))
      return paths
    }
    const itinerary = []
    for (const day of draft.itinerary ?? []) {
      const stops = []
      for (const stop of day.stops) stops.push({ ...stop, photos: await mapPhotos(stop.photos) })
      itinerary.push({ ...day, stops })
    }
    // Imported examples can have a build-specific image. The province cover remains available for those copies.
    const cover = draft.cover?.startsWith('/assets/') || draft.cover?.startsWith('/src/assets/') ? undefined : draft.cover
    return travelRequest<Guide>(`/guides/${encodeURIComponent(id)}`, 'PUT', {
      ...draft, cover: cover && await prepare(cover), photos: await mapPhotos(draft.photos), itinerary,
    })
  },
}
