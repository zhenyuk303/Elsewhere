import { useEffect, useRef, useState, type FormEvent } from 'react'
import { CommunityAvatar } from './CommunityAvatar'
import { serverEditorialMessages } from './communityApi'
import { browserCommunityMessages, type CommunityMessage, type CommunityMessagesRepository,
  type CommunityMessageThreads } from './communityMessagesData'
import type { CommunityContact } from './communitySocial'
import './community-messages.css'

const friends = [
  { id: 'maya', name: 'Maya Chen', initials: 'MC' },
  { id: 'leo', name: 'Leo Park', initials: 'LP' },
  { id: 'nina', name: 'Nina Wu', initials: 'NW' },
  { id: 'alex', name: 'Alex Lin', initials: 'AL' },
]
const noMessages: CommunityMessage[] = []
const dateFormat = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

type MessageProps = {
  ownerId: number
  followed: CommunityContact[]
  initialContactId?: string
  repository?: CommunityMessagesRepository
}

export function CommunityMessages({ ownerId, ...props }: MessageProps) {
  return <MessageWorkspace key={ownerId} ownerId={ownerId} {...props} />
}

function MessageWorkspace({ ownerId, followed, initialContactId, repository = browserCommunityMessages }: MessageProps) {
  const isDemo = repository === browserCommunityMessages
  const isPrivate = repository === serverEditorialMessages
  const contacts = isDemo ? [...followed, ...friends.filter(friend => !followed.some(contact => contact.id === friend.id))] : followed
  const [threads, setThreads] = useState<CommunityMessageThreads>({})
  const [selectedId, setSelected] = useState(initialContactId)
  const [drafts, setDrafts] = useState<Partial<Record<string, string>>>({})
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const pendingSend = useRef(false)
  const timeline = useRef<HTMLDivElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const friend = contacts.find(candidate => candidate.id === selectedId) ?? contacts.at(0)
  const selected = friend?.id ?? ''
  const messages = threads[selected] ?? noMessages
  const draft = drafts[selected] ?? ''

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    repository.list(ownerId).then(items => {
      if (active) setThreads(items)
    }).catch(() => {
      if (active) setError('Saved messages could not be read.')
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [ownerId, repository])

  useEffect(() => {
    const element = timeline.current
    if (element) element.scrollTop = element.scrollHeight
  }, [selected, messages.length])

  async function send(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    const text = draft.trim()
    if (!selected || !text || loading || pendingSend.current) return
    pendingSend.current = true
    setSending(true)
    setError('')
    composer.current?.focus({ preventScroll: true })
    try {
      const { message, warning } = await repository.send(ownerId, selected, text)
      setThreads(current => ({ ...current, [selected]: [...(current[selected] ?? []), message] }))
      setDrafts(current => current[selected] === draft ? { ...current, [selected]: '' } : current)
      setError(warning ?? '')
    } catch {
      setError('Could not send this message. Try again.')
    } finally {
      pendingSend.current = false
      setSending(false)
    }
  }

  return <section className="community-messages" aria-label="Conversations">
    <aside className="community-message-sidebar" aria-label="Message contacts">
      <div className="community-message-sidebar-head">
        <h2>Friends</h2>
        {isDemo && <span>Local demo</span>}
      </div>
      <ul className="community-message-friends">
        {contacts.map(contact => {
          const lastMessage = threads[contact.id]?.at(-1)
          return <li key={contact.id}>
            <button type="button" className="community-message-friend" aria-pressed={selected === contact.id}
              onClick={() => setSelected(contact.id)}>
              <CommunityAvatar contact={contact} className="community-message-avatar" />
              <span className="community-message-friend-copy">
                <strong>{contact.name}</strong>
                <span>{lastMessage ? `${lastMessage.direction === 'incoming' ? '' : 'You: '}${lastMessage.text}` : 'No messages yet'}</span>
              </span>
            </button>
          </li>
        })}
      </ul>
    </aside>

    {friend ? <div className="community-message-chat">
      <header className="community-message-chat-head">
        <div><h3>{friend.name}</h3>{isDemo && <p>Demo chat · saved in this browser</p>}
          {isPrivate && <p>Private notes · only visible to you</p>}</div>
        <CommunityAvatar contact={friend} className="community-message-avatar" />
      </header>
      <div ref={timeline} className="community-message-timeline" role="log"
        aria-label={`Conversation with ${friend.name}`} aria-live="polite" aria-relevant="additions" aria-busy={loading} tabIndex={0}>
        {loading ? <div className="community-message-empty"><p>Loading messages…</p></div> : messages.length ? messages.map(message => <article className="community-message-entry" key={message.id}
          aria-label={`${message.direction === 'incoming' ? friend.name : 'You'}, ${dateFormat.format(message.sentAt)}`}>
          <p>{message.text}</p>
          <time dateTime={new Date(message.sentAt).toISOString()}>{dateFormat.format(message.sentAt)}</time>
        </article>) : <div className="community-message-empty">
          <p>No messages yet</p>
          {isDemo && <span>Try a message here. It stays in this local demo.</span>}
        </div>}
      </div>
      <form className="community-message-composer" onSubmit={event => void send(event)}>
        <label htmlFor={`community-message-${ownerId}`}>{isPrivate ? `Note for ${friend.name}` : `Message to ${friend.name}`}</label>
        <textarea ref={composer} id={`community-message-${ownerId}`} value={draft} rows={3}
          placeholder={isPrivate ? 'Write a private note…' : 'Write a message…'} maxLength={4000}
          onChange={event => setDrafts(current => ({ ...current, [selected]: event.target.value }))}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              void send()
            }
          }} />
        <div className="community-message-send-row">
          <span>{isPrivate ? 'Enter to save' : 'Enter to send'} · Shift + Enter for a new line</span>
          <button type="submit" disabled={loading || sending || !draft.trim()}>{isPrivate ? 'Save' : 'Send'}</button>
        </div>
        <p className="community-message-storage" role="status">{error}</p>
      </form>
    </div> : <div className="community-message-empty"><p>No conversations yet.</p></div>}
  </section>
}
