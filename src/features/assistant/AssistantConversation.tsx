import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import './assistant-conversation.css'

type AssistantMessage = { role: 'user' | 'assistant'; content: string }

export function useAssistantConversation() {
  const [draft, setDraft] = useState('')
  const [messages, setMessages] = useState<AssistantMessage[]>([])

  function send() {
    const content = draft.trim()
    if (!content) return
    setMessages(current => [...current, { role: 'user', content }])
    setDraft('')
  }

  function reset() {
    setMessages([])
    setDraft('')
  }

  return { draft, setDraft, messages, send, reset }
}

export function AssistantConversation({ conversation, inputPlaceholder, intro, children }: {
  conversation: ReturnType<typeof useAssistantConversation>
  inputPlaceholder: string
  intro?: ReactNode
  children?: ReactNode
}) {
  const inputId = useId()
  const scroll = useRef<HTMLDivElement>(null)
  const { draft, setDraft, messages, send } = conversation

  useEffect(() => {
    const panel = scroll.current
    if (panel) panel.scrollTop = messages.length ? panel.scrollHeight : 0
  }, [messages.length])

  return (
    <div className="assistant-conversation">
      <div className="assistant-conversation__scroll" role="region" aria-label="Conversation" tabIndex={0} ref={scroll}>
        {intro}
        <div className="assistant-conversation__messages" role="log" aria-label="Messages">
          {messages.map((message, index) => (
            <p key={index} className="assistant-conversation__message" data-role={message.role}>
              {message.content}
            </p>
          ))}
        </div>
        {children}
      </div>
      <form className="assistant-conversation__composer" onSubmit={event => { event.preventDefault(); send() }}>
        <label className="assistant-conversation__label" htmlFor={inputId}>Message</label>
        <input id={inputId} value={draft} onChange={event => setDraft(event.currentTarget.value)}
          placeholder={inputPlaceholder} autoComplete="off" />
        <button type="submit" disabled={!draft.trim()}>Send</button>
      </form>
    </div>
  )
}
