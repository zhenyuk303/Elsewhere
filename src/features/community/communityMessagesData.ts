export type CommunityMessage = { id: string; text: string; sentAt: number; direction?: 'incoming' | 'outgoing' }
export type CommunityMessageThreads = Partial<Record<string, CommunityMessage[]>>

export type CommunityMessagesRepository = {
  list(ownerId: number): Promise<CommunityMessageThreads>
  send(ownerId: number, contactId: string, text: string): Promise<{ message: CommunityMessage; warning?: string }>
}

function storageKey(ownerId: number) {
  return `elsewhere:community:messages:v1:${ownerId}`
}

function isMessage(value: unknown): value is CommunityMessage {
  if (!value || typeof value !== 'object') return false
  const message = value as Partial<CommunityMessage>
  return typeof message.id === 'string' && typeof message.text === 'string'
    && typeof message.sentAt === 'number' && Number.isFinite(new Date(message.sentAt).getTime())
    && (message.direction === undefined || message.direction === 'incoming' || message.direction === 'outgoing')
}

function readThreads(ownerId: number): CommunityMessageThreads {
  const raw = window.localStorage.getItem(storageKey(ownerId))
  if (!raw) return {}
  const saved: unknown = JSON.parse(raw)
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error('Invalid saved conversations.')

  return Object.fromEntries(Object.entries(saved).map(([contactId, messages]) => {
    if (!Array.isArray(messages)) throw new Error('Invalid saved conversation.')
    return [contactId, messages.filter(isMessage)]
  }))
}

export const browserCommunityMessages: CommunityMessagesRepository = {
  async list(ownerId) {
    return readThreads(ownerId)
  },

  async send(ownerId, contactId, text) {
    const id = Array.from(crypto.getRandomValues(new Uint32Array(3)), value => value.toString(16)).join('-')
    const message = { id, text, sentAt: Date.now() }
    try {
      const threads = readThreads(ownerId)
      const next = { ...threads, [contactId]: [...(threads[contactId] ?? []), message] }
      window.localStorage.setItem(storageKey(ownerId), JSON.stringify(next))
      return { message }
    } catch {
      return { message, warning: 'This message is visible for this visit. Browser storage is full or unavailable.' }
    }
  },
}
