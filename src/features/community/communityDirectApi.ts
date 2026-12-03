import { travelRequest } from '../travel/travelApi'

export type DirectContact = { id: number; name: string }
export type DirectMessage = { id: string; senderId: number; recipientId: number; text: string; sentAt: string }
export type Presence = 'online' | 'offline' | 'unknown'
type HistoryPage = { messages: DirectMessage[]; hasMore: boolean }
const base = '/community/direct'

export function directChatRoute() {
  const query = new URLSearchParams(location.search)
  const peer = Number(query.get('peer'))
  return { open: query.get('community') === 'messages', peer: Number.isSafeInteger(peer) && peer > 0 ? peer : undefined }
}

export function updateDirectChatRoute(open: boolean, peer?: number) {
  const url = new URL(location.href)
  if (open) {
    url.searchParams.set('community', 'messages')
    if (peer !== undefined) url.searchParams.set('peer', String(peer))
  } else if (url.searchParams.get('community') === 'messages') {
    url.searchParams.delete('community')
    url.searchParams.delete('peer')
  }
  if (url.href !== location.href) history.replaceState(history.state, '', url)
}

export const directApi = {
  contacts: (signal?: AbortSignal) => travelRequest<DirectContact[]>(base, 'GET', undefined, signal),
  presence: (peer: number, signal: AbortSignal) =>
    travelRequest<{ status: Presence }>(`${base}/${peer}/presence`, 'GET', undefined, signal),
  history(peer: number, cursor?: { after: string } | { before: string }, signal?: AbortSignal) {
    const query = cursor ? `?${new URLSearchParams(cursor)}` : ''
    return travelRequest<HistoryPage>(`${base}/${peer}/messages${query}`, 'GET', undefined, signal)
  },
  send: (peer: number, clientId: string, text: string) =>
    travelRequest<DirectMessage>(`${base}/${peer}/messages`, 'POST', { clientId, text }),
}
