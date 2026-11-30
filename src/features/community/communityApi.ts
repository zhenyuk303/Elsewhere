import { serverFootprints } from '../footprints/footprintsApi'
import { listSavedGuides } from '../guides/guidesApi'
import { newTravelId, prepareTravelPhotos, travelRequest } from '../travel/travelApi'
import { communityRepository, type CommunityAttachment, type CommunityDraft,
  type CommunityDraftFields, type CommunityPost } from './communityData'

export type FeedSection = 'feed' | 'mine' | 'likes' | 'search'
export type FeedPost = CommunityPost & { liked: boolean }
type Feed = { posts: FeedPost[]; nextCursor: string | null }
export type SavedComment = { id: string; ownerId: number; author: string; body: string; createdAt: string; replyTo?: string }
type Contact = { id: string; name: string; initials: string }

async function postFields(fields: CommunityDraftFields) {
  const { attachment, ...content } = fields
  const prepare = prepareTravelPhotos()
  const photos = []
  for (const photo of fields.photos) photos.push({ src: await prepare(photo.src), alt: photo.alt })
  return { ...content, photos, attachment: attachment && { id: attachment.id, kind: attachment.kind } }
}

export const serverCommunity = {
  feed(section: FeedSection, query = '', cursor?: string | null, signal?: AbortSignal) {
    const params = new URLSearchParams({ section: section === 'search' ? 'feed' : section, q: query })
    if (cursor) params.set('after', cursor)
    return travelRequest<Feed>(`/community/posts?${params}`, 'GET', undefined, signal)
  },

  async list(ownerId: number) {
    const [drafts, browser] = await Promise.all([
      travelRequest<CommunityDraft[]>('/community/drafts'),
      communityRepository.list(ownerId).catch(() => ({ posts: [], drafts: [], likedIds: [] })),
    ])
    return { posts: [], drafts, likedIds: browser.likedIds }
  },

  async saveDraft(_ownerId: number, fields: CommunityDraftFields, id = newTravelId()) {
    return travelRequest<CommunityDraft>(`/community/drafts/${encodeURIComponent(id)}`, 'PUT', await postFields(fields))
  },

  async publish(_ownerId: number, _author: string, fields: CommunityDraftFields, id = newTravelId()) {
    return travelRequest<CommunityPost>(`/community/posts/${encodeURIComponent(id)}`, 'PUT', await postFields(fields))
  },

  async setLike(id: string, liked: boolean) {
    await travelRequest<void>(`/community/posts/${encodeURIComponent(id)}/like`, liked ? 'PUT' : 'DELETE')
    return liked
  },

  async comments(id: string, signal?: AbortSignal) {
    const path = `/community/posts/${encodeURIComponent(id)}/comments`
    const pageSize = 100
    const comments: SavedComment[] = []
    let after = ''
    for (;;) {
      const cursor = after ? `?after=${encodeURIComponent(after)}` : ''
      const page = await travelRequest<SavedComment[]>(path + cursor, 'GET', undefined, signal)
      comments.push(...page)
      if (page.length < pageSize) return comments
      after = page[page.length - 1].id
    }
  },

  comment(postId: string, id: string, body: string, replyTo?: string) {
    return travelRequest<SavedComment>(`/community/posts/${encodeURIComponent(postId)}/comments`, 'POST', { id, body, replyTo })
  },

  following() {
    return travelRequest<Contact[]>('/community/following')
  },

  setFollowing(id: string, following: boolean) {
    return travelRequest<void>(`/community/following/${encodeURIComponent(id.replace(/^account:/, ''))}`, following ? 'PUT' : 'DELETE')
  },

  async listSources(ownerId: number) {
    const [guides, footprints] = await Promise.allSettled([listSavedGuides(), serverFootprints.list(ownerId)])
    const unavailable: CommunityAttachment['kind'][] = []
    if (guides.status === 'rejected') unavailable.push('guide')
    if (footprints.status === 'rejected') unavailable.push('footprint')
    return {
      guides: guides.status === 'fulfilled' ? guides.value.filter(guide => guide.status === 'published').map(guide => ({
        id: guide.id, kind: 'guide' as const, title: guide.title, body: guide.body,
        city: guide.city ?? '', province: guide.province,
        photos: [...new Set([guide.cover, ...guide.photos].filter((src): src is string => !!src))].map(src => ({ src, alt: guide.title })),
        itinerary: guide.itinerary, itinerarySource: guide.itinerarySource,
      })) : [],
      footprints: footprints.status === 'fulfilled' ? footprints.value.filter(photo => photo.ownerId === ownerId).map(photo => ({
        id: photo.id, kind: 'footprint' as const, title: photo.city || photo.province, body: photo.note,
        city: photo.city, province: photo.province,
        photos: [{ src: photo.image.src, thumbnailSrc: photo.image.thumbnailSrc, alt: photo.city || photo.province }],
      })) : [],
      unavailable,
    }
  },
}
