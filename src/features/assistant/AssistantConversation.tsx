import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { TravelPlan } from '../planner/plannerPlan'
import type { CommunityAssistantSearch } from '../community/CommunityAssistantResults'
import { travelRequest } from '../travel/travelApi'
import './assistant-conversation.css'

export type AssistantMessage = { role: 'user' | 'assistant'; content: string; plan?: TravelPlan | null; search?: CommunityAssistantSearch }
type AssistantReply = { answer: string; plan?: TravelPlan; search?: CommunityAssistantSearch }

export function useAssistantConversation(scope: 'planner' | 'community') {
  const [draft, setDraft] = useState('')
  const [messages, setMessages] = useState<AssistantMessage[]>([])
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const active = useRef<AbortController | null>(null)

  useEffect(() => () => active.current?.abort(), [])

  async function send(currentPlan?: TravelPlan) {
    const content = draft.trim()
    if (!content || active.current) return
    const request = new AbortController()
    active.current = request
    const userMessage: AssistantMessage = { role: 'user', content }
    const history = [...messages.slice(-6).map(({ role, content }) => ({ role, content: content.slice(0, 2000) })), userMessage]
    setMessages(current => [...current, userMessage])
    setDraft('')
    setError('')
    setPending(true)
    try {
      const reply = await travelRequest<AssistantReply>('/assistant/chat', 'POST', { scope, currentPlan, messages: history }, request.signal)
      if (request.signal.aborted) return
      setMessages(current => [...current, { role: 'assistant', content: reply.answer, plan: reply.plan, search: reply.search }])
      return reply
    } catch (failure) {
      if (!request.signal.aborted) {
        setMessages(current => current.filter(message => message !== userMessage))
        setDraft(current => current || content)
        setError(failure instanceof Error ? failure.message : 'Could not get a reply. Try again.')
      }
    } finally {
      if (active.current === request && !request.signal.aborted) {
        active.current = null
        setPending(false)
      }
    }
  }

  function reset() {
    active.current?.abort()
    active.current = null
    setMessages([])
    setDraft('')
    setPending(false)
    setError('')
  }

  return { draft, setDraft, messages, send, reset, pending, error }
}

export function AssistantConversation({ conversation, inputPlaceholder, renderPlan, renderSearch }: {
  conversation: Pick<ReturnType<typeof useAssistantConversation>, 'draft' | 'setDraft' | 'messages' | 'pending' | 'error'> & {
    send: () => unknown
    disabled?: boolean
  }
  inputPlaceholder: string
  renderPlan?: (plan: TravelPlan) => ReactNode
  renderSearch?: (search: CommunityAssistantSearch) => ReactNode
}) {
  const inputId = useId()
  const scroll = useRef<HTMLDivElement>(null)
  const { draft, setDraft, messages, send, pending, error, disabled } = conversation

  useEffect(() => {
    const panel = scroll.current
    if (panel) panel.scrollTop = messages.length ? panel.scrollHeight : 0
  }, [messages.length])

  return (
    <div className="assistant-conversation">
      <div className="assistant-conversation__scroll" role="region" aria-label="Conversation" tabIndex={0} ref={scroll}>
        <div className="assistant-conversation__messages" role="log" aria-label="Messages">
          {messages.map((message, index) => (
            <div key={index} className="assistant-conversation__message" data-role={message.role}>
              {message.content}
              {message.plan && renderPlan?.(message.plan)}
              {message.search && renderSearch?.(message.search)}
            </div>
          ))}
        </div>
        {pending && <p className="assistant-conversation__status" role="status">Waiting for a reply…</p>}
        {error && <p className="assistant-conversation__status" role="alert">{error}</p>}
      </div>
      <form className="assistant-conversation__composer" onSubmit={event => { event.preventDefault(); void send() }}>
        <label className="assistant-conversation__label" htmlFor={inputId}>Message</label>
        <input id={inputId} value={draft} onChange={event => setDraft(event.currentTarget.value)}
          placeholder={inputPlaceholder} autoComplete="off" maxLength={2000} readOnly={pending} disabled={disabled} />
        <button type="submit" disabled={disabled || pending || !draft.trim()}>Send</button>
      </form>
    </div>
  )
}
