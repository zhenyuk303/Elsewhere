import { travelSlides } from '../carousel/carouselData'
import { sampleGuides } from './guideSamples'
import { upgradeLegacyGuide } from './legacyGuide'

export type GuideStatus = 'draft' | 'published'

export type GuideStop = {
  id: string
  start: string
  end: string
  place: string
  notes: string
  tips: string
  photos: string[]
}

export type GuideDay = { id: string; stops: GuideStop[] }

export type GuideDraft = {
  title: string
  province: string
  place: string
  body: string
  cover?: string
  photos: string[]
  city?: string
  tags?: string[]
  itinerary?: GuideDay[]
  itinerarySource?: 'generated'
  status?: GuideStatus
}

export type Guide = GuideDraft & { id: string }

export interface GuideRepository {
  newId?(): string
  list(ownerId: number): Promise<Guide[]>
  save(ownerId: number, draft: GuideDraft, guideId?: string): Promise<Guide>
}

// Reserved for the disabled AI assistant entry point.
export interface GuideAssistant {
  ask(ownerId: number, question: string): Promise<{ answer: string }>
}

const provinceImages = new Map(travelSlides.map(slide => [slide.location, slide.src]))
export const guideProvinces = [...provinceImages.keys()].sort()

export function guideCover(guide: GuideDraft): string {
  const cover = guide.cover || guide.photos[0]
  if (cover) return cover

  for (const day of guide.itinerary ?? []) {
    for (const stop of day.stops) {
      const photo = stop.photos[0]
      if (photo) return photo
    }
  }

  return provinceImages.get(guide.province) || ''
}

export { sampleGuides }

type StoredGuide = Guide & { ownerId: number; createdAt: number }

const storeName = 'guides'

function openGuideDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error('Guide storage is unavailable in this browser.'))
      return
    }

    const request = indexedDB.open('elsewhere-guides', 1)
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(storeName, { keyPath: ['ownerId', 'id'] })
      store.createIndex('ownerId', 'ownerId')
    }
    request.onsuccess = () => {
      const database = request.result
      database.onversionchange = () => database.close()
      resolve(database)
    }
    request.onerror = () => reject(new Error('Could not open guides saved in this browser.'))
    request.onblocked = () => {
      request.onsuccess = () => request.result.close()
      reject(new Error('Close other Elsewhere tabs and try again.'))
    }
  })
}

export const guideRepository: GuideRepository = {
  async list(ownerId: number): Promise<Guide[]> {
    const database = await openGuideDatabase()
    try {
      const records = await new Promise<StoredGuide[]>((resolve, reject) => {
        const transaction = database.transaction(storeName)
        const request = transaction.objectStore(storeName).index('ownerId').getAll(ownerId)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(new Error('Could not read guides saved in this browser.'))
      })

      const bundled = new Map(sampleGuides.map(guide => [guide.id, guide]))
      const additions: Guide[] = []
      for (const { ownerId: _ownerId, createdAt: _createdAt, ...guide } of records.sort((a, b) => b.createdAt - a.createdAt)) {
        const updated = upgradeLegacyGuide(guide)
        if (bundled.has(guide.id)) bundled.set(guide.id, updated)
        else additions.push(updated)
      }
      return [...additions, ...bundled.values()]
    } finally {
      database.close()
    }
  },

  async save(ownerId: number, draft: GuideDraft, guideId?: string): Promise<Guide> {
    const guide = { ...draft, id: guideId ?? crypto.randomUUID() }
    const database = await openGuideDatabase()
    try {
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction(storeName, 'readwrite')
        const store = transaction.objectStore(storeName)
        transaction.oncomplete = () => resolve()
        transaction.onabort = () => reject(new Error('Could not save this guide in this browser.'))

        if (!guideId) {
          store.add({ ...guide, ownerId, createdAt: Date.now() } satisfies StoredGuide)
          return
        }

        const request = store.get([ownerId, guideId])
        request.onsuccess = () => {
          const previous = request.result as StoredGuide | undefined
          if (!previous && !sampleGuides.some(sample => sample.id === guideId)) {
            transaction.abort()
            return
          }
          store.put({ ...guide, ownerId, createdAt: previous?.createdAt ?? Date.now() } satisfies StoredGuide)
        }
      })
      return guide
    } finally {
      database.close()
    }
  },
}
