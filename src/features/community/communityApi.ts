import { listFootprintShareSources } from '../footprints/footprintsApi'
import { listSavedGuides } from '../guides/guidesApi'
import { newTravelId, prepareTravelPhotos, travelRequest } from '../travel/travelApi'
import { communityRepository, type CommunityAttachment, type CommunityDraft,
  type CommunityDraftFields, type CommunityPost } from './communityData'
import { browserCommunitySocial, type CommunityComment, type CommunityContact } from './communitySocial'
import { browserCommunityMessages, type CommunityMessage, type CommunityMessagesRepository,
  type CommunityMessageThreads } from './communityMessagesData'

export type FeedSection = 'feed' | 'mine' | 'likes' | 'search'
export type FeedPost = CommunityPost & { liked: boolean }
type Feed = { posts: FeedPost[]; nextCursor: string | null }
const editorialId = /^[a-z]{2}-[a-z0-9-]{1,33}$/
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const sampleId = (id: string) => id.startsWith('sample:') && id.length <= 160
const imports = new Map<number, Promise<void>>()

function importEditorialActivity(ownerId: number) {
  const key = `elsewhere:community:editorial-db:v1:${ownerId}`
  const existing = imports.get(ownerId)
  if (existing) return existing
  const migrate = async () => {
    try { if (localStorage.getItem(key)) return } catch { return }
    const [library, social, threads] = await Promise.allSettled([
      communityRepository.list(ownerId), browserCommunitySocial.list(ownerId), browserCommunityMessages.list(ownerId),
    ])
    const likedIds = library.status === 'fulfilled' ? library.value.likedIds.filter(id => editorialId.test(id)) : []
    const followedIds = social.status === 'fulfilled' ? social.value.following.map(contact => contact.id).filter(sampleId) : []
    const comments = social.status === 'fulfilled' ? Object.entries(social.value.comments).flatMap(([postId, thread]) =>
      editorialId.test(postId) ? thread.filter(item => item.ownerId === ownerId && uuid.test(item.id) &&
        !item.replyTo && item.body.trim() && item.body.length <= 2000)
        .map(item => ({ postId, id: item.id, body: item.body, createdAt: new Date(item.createdAt).toISOString() })) : []) : []
    const messages = threads.status === 'fulfilled' ? Object.entries(threads.value).flatMap(([contactId, thread]) =>
      sampleId(contactId) ? (thread ?? []).filter(item => item.direction !== 'incoming' && /^[a-fA-F0-9-]{1,36}$/.test(item.id) &&
        item.text.trim() && item.text.length <= 4000)
        .map(item => ({ contactId, id: item.id, text: item.text, sentAt: item.sentAt })) : []) : []
    const batches = Math.max(Math.ceil(likedIds.length / 100), Math.ceil(followedIds.length / 100),
      Math.ceil(comments.length / 100), Math.ceil(messages.length / 100))
    for (let batch = 0; batch < batches; batch++) {
      const start = batch * 100
      const end = start + 100
      await travelRequest('/community/editorial/browser-import', 'POST', {
        ownerId,
        likedIds: likedIds.slice(start, end), followedIds: followedIds.slice(start, end),
        comments: comments.slice(start, end), messages: messages.slice(start, end),
      })
    }
    try { localStorage.setItem(key, '1') } catch { /* The legacy rows remain available for an idempotent retry. */ }
  }
  const pending = migrate().finally(() => imports.delete(ownerId))
  imports.set(ownerId, pending)
  return pending
}

export const serverEditorialMessages: CommunityMessagesRepository = {
  list: () => travelRequest<CommunityMessageThreads>('/community/editorial/messages'),
  async send(_ownerId, contactId, text) {
    const message = await travelRequest<CommunityMessage>(`/community/editorial/messages/${encodeURIComponent(contactId)}`,
      'POST', { id: newTravelId(), text })
    return { message }
  },
}

async function postFields(fields: CommunityDraftFields) {
  const { attachment, ...content } = fields
  const prepare = prepareTravelPhotos()
  const photos = []
  for (const photo of fields.photos) photos.push({ src: await prepare(photo.src), alt: photo.alt })
  return { ...content, photos, attachment: attachment && { id: attachment.id, kind: attachment.kind } }
}

export const serverCommunity = {
  importEditorialActivity,
  post(id: string, signal?: AbortSignal) {
    return travelRequest<FeedPost>(`/community/posts/${encodeURIComponent(id)}`, 'GET', undefined, signal)
  },

  authorPosts(id: string, signal: AbortSignal) {
    return travelRequest<FeedPost[]>(`/community/editorial/authors/${encodeURIComponent(id)}/posts`, 'GET', undefined, signal)
  },

  feed(section: FeedSection, query = '', cursor?: string | null, signal?: AbortSignal) {
    const params = new URLSearchParams({ section: section === 'search' ? 'feed' : section, q: query })
    if (cursor) params.set('after', cursor)
    return travelRequest<Feed>(`/community/posts?${params}`, 'GET', undefined, signal)
  },

  async list() {
    const drafts = await travelRequest<CommunityDraft[]>('/community/drafts')
    return { posts: [], drafts, likedIds: [] }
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
    const comments: CommunityComment[] = []
    let after = ''
    for (;;) {
      const cursor = after ? `?after=${encodeURIComponent(after)}` : ''
      const page = await travelRequest<CommunityComment[]>(path + cursor, 'GET', undefined, signal)
      comments.push(...page)
      if (page.length < pageSize) return comments
      after = page[page.length - 1].id
    }
  },

  comment(postId: string, id: string, body: string, replyTo?: string) {
    return travelRequest<CommunityComment>(`/community/posts/${encodeURIComponent(postId)}/comments`, 'POST', { id, body, replyTo })
  },

  following() {
    return travelRequest<CommunityContact[]>('/community/following')
  },

  setFollowing(id: string, following: boolean) {
    return travelRequest<void>(`/community/following/${encodeURIComponent(id.replace(/^account:/, ''))}`, following ? 'PUT' : 'DELETE')
  },

  async listSources(ownerId: number) {
    const [guides, footprints] = await Promise.allSettled([listSavedGuides(), listFootprintShareSources(ownerId)])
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
