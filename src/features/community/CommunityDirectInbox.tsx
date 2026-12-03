import { useEffect, useRef, useState, type FormEvent } from 'react'
import { newTravelId } from '../travel/travelApi'
import { CommunityAvatar } from './CommunityAvatar'
import { directApi, directChatRoute, updateDirectChatRoute, type DirectContact, type DirectMessage } from './communityDirectApi'
import { PresenceBadge, useCommunityRealtime } from './CommunityRealtime'
import './community-messages.css'

const dates = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

function merge(current: DirectMessage[], batch: DirectMessage[]) {
  const messages = new Map(current.map(message => [message.id, message]))
  for (const message of batch) messages.set(message.id, message)
  return [...messages.values()].sort((left, right) => BigInt(left.id) < BigInt(right.id) ? -1 : 1)
}

export function CommunityDirectInbox({ ownerId, initial }: { ownerId: number; initial?: DirectContact }) {
  const [contacts, setContacts] = useState<DirectContact[]>([])
  const [selectedId, setSelectedId] = useState(() => initial?.id ?? directChatRoute().peer)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const subscribe = useCommunityRealtime()
  const list = initial && !contacts.some(contact => contact.id === initial.id) ? [initial, ...contacts] : contacts
  const selected = list.find(contact => contact.id === selectedId) ?? list[0]
  const activePeer = selected?.id

  useEffect(() => {
    if (activePeer !== undefined) updateDirectChatRoute(true, activePeer)
  }, [activePeer])

  useEffect(() => {
    let current: AbortController | undefined
    function load() {
      current?.abort()
      const request = new AbortController()
      current = request
      directApi.contacts(request.signal).then(data => {
        if (request.signal.aborted) return
        setContacts(data)
        setError('')
      }).catch(() => { if (!request.signal.aborted) setError('Could not load conversations.') })
    }
    const stop = subscribe(load)
    load()
    return () => { current?.abort(); stop() }
  }, [subscribe, retry])

  return <section className="community-messages" aria-label="Direct messages">
    <aside className="community-message-sidebar" aria-label="Direct message contacts">
      <div className="community-message-sidebar-head"><h2>Chats</h2></div>
      {error && <p role="alert">{error} <button type="button" onClick={() => setRetry(value => value + 1)}>Retry</button></p>}
      <ul className="community-message-friends">
        {list.map(contact => <li key={contact.id}>
          <button type="button" className="community-message-friend" aria-pressed={selected?.id === contact.id}
            onClick={() => setSelectedId(contact.id)}>
            <CommunityAvatar contact={{ ...contact, id: `account:${contact.id}`,
              initials: Array.from(contact.name)[0]?.toUpperCase() ?? '?' }} className="community-message-avatar" />
            <span className="community-message-friend-copy"><strong>{contact.name}</strong></span>
          </button>
        </li>)}
      </ul>
    </aside>
    {selected ? <DirectThread key={selected.id} ownerId={ownerId} peer={selected} />
      : <div className="community-message-chat"><div className="community-message-empty"><p>No messages yet</p>
        <span>Open a member’s profile to start a chat.</span></div></div>}
  </section>
}

function DirectThread({ ownerId, peer }: { ownerId: number; peer: DirectContact }) {
  const [messages, setMessages] = useState<DirectMessage[]>([])
  const [draft, setDraft] = useState('')
  const [loading, setLoading] = useState(true)
  const [older, setOlder] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [sending, setSending] = useState(false)
  const [readError, setReadError] = useState('')
  const [sendError, setSendError] = useState('')
  const [retry, setRetry] = useState(0)
  const sendingNow = useRef(false)
  const retrySubmission = useRef<{ id: string; text: string }>(undefined)
  const timeline = useRef<HTMLDivElement>(null)
  const cursor = useRef<string>(undefined)
  const subscribe = useCommunityRealtime()

  useEffect(() => {
    const controller = new AbortController()
    let reading = false
    let queued = false
    async function synchronize() {
      queued = true
      if (reading || controller.signal.aborted) return
      reading = true
      try {
        while (queued && !controller.signal.aborted) {
          queued = false
          const after = cursor.current
          const page = await directApi.history(peer.id, after ? { after } : undefined, controller.signal)
          if (controller.signal.aborted) return
          if (!after) setOlder(page.hasMore)
          if (page.messages.length) {
            cursor.current = page.messages.at(-1)!.id
            setMessages(current => merge(current, page.messages))
          } else if (!after) cursor.current = '0'
          if (after && page.hasMore) queued = true
          setReadError('')
          setLoading(false)
        }
      } catch {
        if (!controller.signal.aborted) {
          setReadError('Could not load messages.')
          setLoading(false)
        }
      } finally { reading = false }
    }
    const stop = subscribe(event => {
      if (event.type === 'connected') void synchronize()
      else if ((event.message.senderId === ownerId && event.message.recipientId === peer.id)
        || (event.message.senderId === peer.id && event.message.recipientId === ownerId)) {
        setMessages(current => merge(current, [event.message]))
        void synchronize()
      }
    })
    void synchronize()
    return () => { controller.abort(); stop() }
  }, [ownerId, peer.id, subscribe, retry])

  const latest = messages.at(-1)?.id
  useEffect(() => {
    if (timeline.current) timeline.current.scrollTop = timeline.current.scrollHeight
  }, [latest])

  async function loadOlder() {
    if (loadingOlder || !messages[0]) return
    setLoadingOlder(true)
    try {
      const page = await directApi.history(peer.id, { before: messages[0].id })
      setMessages(current => merge(current, page.messages))
      setOlder(page.hasMore)
      setReadError('')
    } catch { setReadError('Could not load older messages.') }
    finally { setLoadingOlder(false) }
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const text = draft.trim()
    if (!text || sendingNow.current) return
    const request = retrySubmission.current?.text === text ? retrySubmission.current : { id: newTravelId(), text }
    retrySubmission.current = request
    sendingNow.current = true
    setSending(true)
    setSendError('')
    try {
      const message = await directApi.send(peer.id, request.id, text)
      setMessages(current => merge(current, [message]))
      setDraft('')
      retrySubmission.current = undefined
    } catch (failure) {
      setSendError(failure instanceof Error ? failure.message : 'Could not send this message.')
    } finally {
      sendingNow.current = false
      setSending(false)
    }
  }

  return <div className="community-message-chat">
    <header className="community-message-chat-head"><div><h3>{peer.name}</h3><PresenceBadge peer={peer.id} /></div></header>
    <div className="community-message-timeline" role="log" aria-label={`Conversation with ${peer.name}`} aria-live="polite"
      aria-busy={loading} ref={timeline} tabIndex={0}>
      {older && <button type="button" disabled={loadingOlder} onClick={() => void loadOlder()}>Load older messages</button>}
      {readError && <p role="alert">{readError} <button type="button" onClick={() => setRetry(value => value + 1)}>Retry</button></p>}
      {loading ? <div className="community-message-empty"><p>Loading messages…</p></div> :
        !messages.length && !readError ? <div className="community-message-empty"><p>No messages yet</p></div> :
        messages.map(message => <article className="community-message-entry" data-direction={message.senderId === ownerId ? 'outgoing' : 'incoming'}
          key={message.id}>
          <p>{message.text}</p>
          <time dateTime={message.sentAt}>{dates.format(new Date(message.sentAt))}</time>
        </article>)}
    </div>
    <form className="community-message-composer" onSubmit={send}>
      <label htmlFor="community-direct-message">{`Message to ${peer.name}`}</label>
      <textarea id="community-direct-message" maxLength={4000} value={draft} readOnly={sending}
        onChange={event => setDraft(event.currentTarget.value)} />
      <div className="community-message-send-row"><button type="submit" disabled={sending || !draft.trim()}>Send</button></div>
      {sendError && <p role="alert">{sendError}</p>}
    </form>
  </div>
}
