import { useCallback, useEffect, useRef, useState } from 'react'
import type { AssistantMessage } from '../assistant/AssistantConversation'
import { newTravelId, travelRequest } from '../travel/travelApi'
import type { ItineraryMap } from './plannerMapRoutes'
import type { TravelPlan } from './plannerPlan'

type Workspace = {
  messages: AssistantMessage[]
  plan: TravelPlan | null
  canUndo: boolean
  routes: ItineraryMap | null
  phase: 'CHAT' | 'MAP' | null
  prompt: string | null
  error: string | null
  routeError: string | null
  revision: number
}
type Action = 'messages' | 'undo' | 'new' | 'routes/retry'
const workspacePath = '/assistant/planner-workspace'

export function usePlannerWorkspace() {
  const [workspace, setWorkspace] = useState<Workspace>()
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [failedSubmissions, setFailedSubmissions] = useState(0)
  const [action, setAction] = useState<Action>()
  const [refresh, setRefresh] = useState(0)
  const activeRead = useRef<AbortController | null>(null)
  const activeWrite = useRef(false)
  const retry = useRef<{ id: string; content: string }>(undefined)
  const phase = workspace?.phase
  const shouldRead = !workspace || !!phase

  const apply = useCallback((value: Workspace) => {
    setWorkspace(current =>
      current && value.revision !== undefined && current.revision === value.revision && current.phase === value.phase ? current : value)
    const prompt = value.prompt
    if (prompt && value.error) setDraft(current => current || prompt)
    else if (prompt && value.phase === 'CHAT') setDraft(current => current.trim() === prompt ? '' : current)
  }, [])

  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    async function read() {
      const controller = new AbortController()
      activeRead.current = controller
      try {
        const value = await travelRequest<Workspace>(workspacePath, 'GET', undefined, controller.signal)
        if (!active || controller.signal.aborted || activeWrite.current) return
        apply(value)
        setError('')
        if (!value.phase) return
      } catch {
        if (!active || controller.signal.aborted) return
        setError('Could not load the saved planner. Retrying…')
      }
      if (active) timer = setTimeout(read, 900)
    }
    if (!action && (shouldRead || refresh)) void read()
    return () => {
      active = false
      clearTimeout(timer)
      activeRead.current?.abort()
    }
  }, [action, shouldRead, refresh, apply])

  async function write(next: Action, body?: unknown) {
    if (!workspace || activeWrite.current) return
    activeWrite.current = true
    activeRead.current?.abort()
    setAction(next)
    setError('')
    try {
      const value = await travelRequest<Workspace>(`${workspacePath}/${next}`, 'POST', body)
      apply(value)
      return value
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save the planner.')
      if (next === 'messages') setFailedSubmissions(count => count + 1)
      setRefresh(value => value + 1)
    } finally {
      activeWrite.current = false
      setAction(undefined)
    }
  }

  async function send() {
    const content = draft.trim()
    if (!content || phase === 'CHAT' || activeWrite.current || !workspace) return
    const prompt = retry.current?.content === content ? retry.current : { id: newTravelId(), content }
    retry.current = prompt
    const value = await write('messages', prompt)
    if (value) {
      retry.current = undefined
      if (!value.error) setDraft('')
    }
  }

  async function reset() {
    if (await write('new')) {
      retry.current = undefined
      setDraft('')
    }
  }

  const messages = workspace?.messages ?? []
  const shownPrompt = phase === 'CHAT' ? workspace?.prompt : action === 'messages' ? draft.trim() : null
  const conversation = {
    draft, setDraft, send,
    messages: shownPrompt ? [...messages, { role: 'user' as const, content: shownPrompt }] : messages,
    pending: phase === 'CHAT' || action === 'messages',
    disabled: !workspace || (!!action && action !== 'messages'),
    error: error || workspace?.error || '',
  }
  return {
    ...workspace, conversation, reset,
    failedSubmissions,
    loading: !workspace,
    writing: !!action,
    undo: () => write('undo'),
    retryRoutes: () => write('routes/retry'),
  }
}
