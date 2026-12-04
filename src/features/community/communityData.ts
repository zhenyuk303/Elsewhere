import { travelSlides } from '../carousel/carouselData'
import { createDemoRepository, footprintSeedImage, type Footprint } from '../footprints/footprintsData'
import { guideCover, guideRepository, type Guide, type GuideDay } from '../guides/guidesData'

export type CommunityPhoto = { src: string; alt: string; thumbnailSrc?: string }

export type CommunityAttachment = {
  id: string
  kind: 'guide' | 'footprint'
  title: string
  body: string
  city: string
  province: string
  photos: CommunityPhoto[]
  itinerary?: GuideDay[]
  itinerarySource?: Guide['itinerarySource']
}

export type CommunityDraftFields = {
  title: string
  body: string
  city: string
  province: string
  photos: CommunityPhoto[]
  attachment?: CommunityAttachment
}

export type CommunityDraft = CommunityDraftFields & { id: string; updatedAt: string }
export type CommunityPost = CommunityDraftFields & {
  id: string
  ownerId: number | null
  author: string
  publishedAt: string | null
  likeCount: number
  editorial?: { subject: string; avatar?: string | null; authorId?: string; accountEnabled?: boolean }
}

export type CommunityLibrary = {
  posts: CommunityPost[]
  drafts: CommunityDraft[]
  likedIds: string[]
}

export type CommunitySources = {
  guides: CommunityAttachment[]
  footprints: CommunityAttachment[]
  unavailable: CommunityAttachment['kind'][]
}

export interface CommunityRepository {
  // The feed may include other authors' posts. Drafts and likes belong to the current account.
  list(ownerId: number): Promise<CommunityLibrary>
  listSources(ownerId: number): Promise<CommunitySources>
  saveDraft(ownerId: number, fields: CommunityDraftFields, id?: string): Promise<CommunityDraft>
  publish(ownerId: number, author: string, fields: CommunityDraftFields, id?: string): Promise<CommunityPost>
  toggleLike(ownerId: number, postId: string): Promise<boolean>
}

// Reserved for the disabled AI assistant entry point.
export interface CommunityAssistant {
  ask(ownerId: number, question: string): Promise<{ answer: string }>
}

const slideImages = new Set(travelSlides.map(slide => slide.src))
const browserFootprints = createDemoRepository()

function withThumbnail(src: string, alt: string): CommunityPhoto {
  if (slideImages.has(src)) {
    const filename = src.split('/').at(-1)
    return { src, alt, thumbnailSrc: `${import.meta.env.BASE_URL}images/footprint-thumbs/${filename}` }
  }
  return { src, alt }
}

type StoredDraft = { ownerId: number; id: string; draft: CommunityDraft }
type StoredPost = { ownerId: number; id: string; post: CommunityPost }
type StoredEntry = StoredDraft | StoredPost
type StoredLike = { ownerId: number; id: string }

const entryStore = 'entries'
const likeStore = 'likes'
const ownerIndex = 'ownerId'

function openCommunityDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error('Community storage is unavailable in this browser.'))
      return
    }

    const request = indexedDB.open('elsewhere-community', 1)
    request.onupgradeneeded = () => {
      for (const name of [entryStore, likeStore]) {
        const store = request.result.createObjectStore(name, { keyPath: ['ownerId', 'id'] })
        store.createIndex(ownerIndex, 'ownerId')
      }
    }
    request.onsuccess = () => {
      const database = request.result
      database.onversionchange = () => database.close()
      resolve(database)
    }
    request.onerror = () => reject(new Error('Could not open Community storage.'))
    request.onblocked = () => {
      request.onsuccess = () => request.result.close()
      reject(new Error('Close other Elsewhere tabs and try again.'))
    }
  })
}

async function withTransaction<T>(stores: string | string[], mode: IDBTransactionMode, error: string, operation: (transaction: IDBTransaction) => T): Promise<T> {
  const database = await openCommunityDatabase()
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(stores, mode)
      transaction.onabort = () => reject(new Error(error))
      try {
        const result = operation(transaction)
        transaction.oncomplete = () => resolve(result)
      } catch (cause) {
        transaction.abort()
        reject(new Error(error, { cause }))
      }
    })
  } finally {
    database.close()
  }
}

async function storeEntry(entry: StoredEntry, replaceDraft: boolean, error: string): Promise<void> {
  await withTransaction(entryStore, 'readwrite', error, transaction => {
    const store = transaction.objectStore(entryStore)
    if (!replaceDraft) {
      store.add(entry)
      return
    }

    const request = store.get([entry.ownerId, entry.id]) as IDBRequest<StoredEntry | undefined>
    request.onsuccess = () => {
      if (!request.result || !('draft' in request.result)) {
        transaction.abort()
        return
      }
      store.put(entry)
    }
  })
}

export const communityRepository: CommunityRepository = {
  listSources: listCommunitySources,

  async list(ownerId: number): Promise<CommunityLibrary> {
    const requests = await withTransaction([entryStore, likeStore], 'readonly', 'Could not load your Community posts.', transaction => ({
      entries: transaction.objectStore(entryStore).index(ownerIndex).getAll(ownerId) as IDBRequest<StoredEntry[]>,
      likes: transaction.objectStore(likeStore).index(ownerIndex).getAll(ownerId) as IDBRequest<StoredLike[]>,
    }))

    const posts: CommunityPost[] = []
    const drafts: CommunityDraft[] = []
    for (const entry of requests.entries.result) {
      if ('post' in entry) posts.push(entry.post)
      else drafts.push(entry.draft)
    }
    posts.sort((first, second) => (second.publishedAt ?? '').localeCompare(first.publishedAt ?? ''))
    drafts.sort((first, second) => second.updatedAt.localeCompare(first.updatedAt))

    const library = {
      posts: posts.map(post => restoreBrowserFootprintShare(ownerId, post)),
      drafts: drafts.map(draft => restoreBrowserFootprintShare(ownerId, draft)),
      likedIds: requests.likes.result.map(like => like.id),
    }
    return restoreLegacyGuideShares(ownerId, library)
  },

  async saveDraft(ownerId: number, fields: CommunityDraftFields, id?: string): Promise<CommunityDraft> {
    const draft = { ...fields, id: id ?? crypto.randomUUID(), updatedAt: new Date().toISOString() }
    await storeEntry({ ownerId, id: draft.id, draft }, id !== undefined, 'Could not save this draft in this browser.')
    return draft
  },

  async publish(ownerId: number, author: string, fields: CommunityDraftFields, id?: string): Promise<CommunityPost> {
    const post = { ...fields, id: id ?? crypto.randomUUID(), ownerId, author, publishedAt: new Date().toISOString(), likeCount: 0 }
    await storeEntry({ ownerId, id: post.id, post }, id !== undefined, 'Could not publish this post in this browser.')
    return post
  },

  async toggleLike(ownerId: number, postId: string): Promise<boolean> {
    let liked = false
    await withTransaction(likeStore, 'readwrite', 'Could not update this like in this browser.', transaction => {
      const store = transaction.objectStore(likeStore)
      const key = [ownerId, postId]
      const find = store.getKey(key)
      find.onsuccess = () => {
        if (find.result) store.delete(key)
        else {
          store.add({ ownerId, id: postId } satisfies StoredLike)
          liked = true
        }
      }
    })
    return liked
  },
}

function guideAttachment(guide: Guide): CommunityAttachment {
  const cover = guideCover(guide)
  const sources = [cover, ...guide.photos].filter(Boolean)
  const photos = [...new Set(sources)].map(src => withThumbnail(src, guide.title))

  return {
    id: guide.id,
    kind: 'guide',
    title: guide.title,
    body: guide.body,
    city: guide.city ?? '',
    province: guide.province,
    photos,
    itinerary: guide.itinerary ?? [],
    itinerarySource: guide.itinerarySource,
  }
}

function listGuideSources(ownerId: number) {
  return guideRepository.list(ownerId).then(records => records.filter(guide => guide.status !== 'draft').map(guideAttachment))
}

function isLegacyGuideShare(attachment: CommunityAttachment | undefined): attachment is CommunityAttachment & { kind: 'guide'; itinerary?: undefined } {
  return attachment?.kind === 'guide' && attachment.itinerary === undefined
}

export function refreshSharedGuide(attachment: CommunityAttachment, source: CommunityAttachment | undefined): CommunityAttachment {
  if (!isLegacyGuideShare(attachment) || source?.kind !== 'guide' || source.id !== attachment.id || !source.itinerary) return attachment

  return {
    ...attachment,
    body: source.body,
    photos: source.photos,
    itinerary: source.itinerary,
    itinerarySource: source.itinerarySource,
  }
}

async function restoreLegacyGuideShares(ownerId: number, library: CommunityLibrary): Promise<CommunityLibrary> {
  if (![...library.posts, ...library.drafts].some(item => isLegacyGuideShare(item.attachment))) return library

  try {
    const sources = new Map((await listGuideSources(ownerId)).map(source => [source.id, source]))
    function restore<T extends CommunityDraftFields>(item: T): T {
      if (!isLegacyGuideShare(item.attachment)) return item

      const attachment = refreshSharedGuide(item.attachment, sources.get(item.attachment.id))
      return attachment === item.attachment ? item : { ...item, attachment }
    }
    return { ...library, posts: library.posts.map(restore), drafts: library.drafts.map(restore) }
  } catch {
    return library
  }
}

function footprintAttachment(photo: Footprint): CommunityAttachment {
  const title = photo.city || photo.province || 'Footprint photo'
  return {
    id: photo.id,
    kind: 'footprint',
    title,
    body: photo.note,
    city: photo.city,
    province: photo.province,
    photos: browserFootprintPhotos(photo.ownerId, photo.id, [{ ...photo.image, alt: title }]),
  }
}

function isFootprintServiceImage(src: string) {
  return /^\/api\/(?:local-footprints|footprints)\//.test(src)
}

function browserFootprintPhotos(ownerId: number, id: string, photos: CommunityPhoto[]): CommunityPhoto[] {
  return photos.flatMap(photo => {
    if (isFootprintServiceImage(photo.src)) {
      const bundled = footprintSeedImage(ownerId, id)?.bundled
      return bundled ? [{ ...bundled, alt: photo.alt }] : []
    }
    if (photo.thumbnailSrc && isFootprintServiceImage(photo.thumbnailSrc)) return [{ src: photo.src, alt: photo.alt }]
    return [photo]
  })
}

function restoreBrowserFootprintShare<T extends CommunityDraftFields>(ownerId: number, item: T): T {
  const attachment = item.attachment
  if (attachment?.kind !== 'footprint') return item
  return { ...item, attachment: { ...attachment, photos: browserFootprintPhotos(ownerId, attachment.id, attachment.photos) } }
}

async function listCommunitySources(ownerId: number): Promise<CommunitySources> {
  const [guides, footprints] = await Promise.allSettled([
    listGuideSources(ownerId),
    browserFootprints.list(ownerId).then(records => records.filter(photo => photo.ownerId === ownerId).map(footprintAttachment)),
  ])
  const unavailable: CommunitySources['unavailable'] = []
  if (guides.status === 'rejected') unavailable.push('guide')
  if (footprints.status === 'rejected') unavailable.push('footprint')
  return {
    guides: guides.status === 'fulfilled' ? guides.value : [],
    footprints: footprints.status === 'fulfilled' ? footprints.value : [],
    unavailable,
  }
}
