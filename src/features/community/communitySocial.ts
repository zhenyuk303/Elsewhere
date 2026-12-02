import type { CommunityPost } from './communityData'

export type CommunityContact = { id: string; name: string; initials: string; avatar?: string | null }

export type CommunityComment = {
  id: string
  ownerId: number
  author: string
  body: string
  createdAt: string
  replyTo?: string
  privateLegacy?: boolean
}

export type CommunitySocial = {
  following: CommunityContact[]
  comments: Record<string, CommunityComment[]>
}

export interface CommunitySocialRepository {
  list(ownerId: number): Promise<CommunitySocial>
  setFollowing(ownerId: number, contact: CommunityContact, following: boolean): Promise<void>
  addComment(ownerId: number, postId: string, comment: CommunityComment): Promise<void>
}

function storageKey(ownerId: number) {
  return `elsewhere:community:social:v1:${ownerId}`
}

function isContact(value: unknown): value is CommunityContact {
  if (!value || typeof value !== 'object') return false
  const contact = value as Partial<CommunityContact>
  return typeof contact.id === 'string' && typeof contact.name === 'string' && typeof contact.initials === 'string'
}

function isComment(value: unknown): value is CommunityComment {
  if (!value || typeof value !== 'object') return false
  const comment = value as Partial<CommunityComment>
  return typeof comment.id === 'string' && typeof comment.ownerId === 'number' && Number.isFinite(comment.ownerId)
    && typeof comment.author === 'string' && typeof comment.body === 'string'
    && typeof comment.createdAt === 'string' && Number.isFinite(Date.parse(comment.createdAt))
    && (comment.replyTo === undefined || typeof comment.replyTo === 'string')
}

export function communityAuthor(post: CommunityPost): CommunityContact {
  const name = post.author.trim()
  const normalized = name.normalize('NFKC').toLowerCase()
  const id = post.editorial?.authorId ?? (post.editorial || post.ownerId === null ? `sample:${normalized}` : `account:${post.ownerId}`)
  const initials = name.split(/\s+/u).filter(Boolean).slice(0, 2)
    .map(part => Array.from(part)[0]).join('').toUpperCase()
  return { id, name: name || 'Community member', initials: initials || 'CM', avatar: post.editorial?.avatar }
}

function readSocial(ownerId: number): CommunitySocial {
  const raw = window.localStorage.getItem(storageKey(ownerId))
  if (!raw) return { following: [], comments: {} }
  const parsed: unknown = JSON.parse(raw)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid stored Community activity.')
  const { following, comments } = parsed as Partial<CommunitySocial>
  const threadEntries = comments && typeof comments === 'object' && !Array.isArray(comments) ? Object.entries(comments) : []
  return {
    following: Array.isArray(following) ? following.filter(isContact) : [],
    comments: Object.fromEntries(threadEntries.filter(([, thread]) => Array.isArray(thread))
      .map(([postId, thread]) => [postId, thread.filter(isComment)])),
  }
}

function writeSocial(ownerId: number, data: CommunitySocial) {
  window.localStorage.setItem(storageKey(ownerId), JSON.stringify(data))
}

export const browserCommunitySocial: CommunitySocialRepository = {
  async list(ownerId) {
    return readSocial(ownerId)
  },
  async setFollowing(ownerId, contact, following) {
    const current = readSocial(ownerId)
    const others = current.following.filter(other => other.id !== contact.id)
    writeSocial(ownerId, { ...current, following: following ? [contact, ...others] : others })
  },
  async addComment(ownerId, postId, comment) {
    const current = readSocial(ownerId)
    const thread = current.comments[postId] ?? []
    if (thread.some(existing => existing.id === comment.id)) return
    writeSocial(ownerId, { ...current, comments: { ...current.comments, [postId]: [...thread, comment] } })
  },
}
