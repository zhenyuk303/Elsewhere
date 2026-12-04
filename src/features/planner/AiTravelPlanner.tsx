import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AssistantConversation } from '../assistant/AssistantConversation'
import { GuideItinerary } from '../guides/GuideItinerary'
import type { GuideDraft } from '../guides/guidesData'
import { travelRequest } from '../travel/travelApi'
import { animateCardEntrance } from '../transition/animateCardEntrance'
import { PlannerMapPreview } from './PlannerMapPreview'
import { routeTransitions } from './plannerMapRoutes'
import { createPlannerGuideDraft, toGuideDays, type TravelPlan } from './plannerPlan'
import { usePlannerColumns } from './usePlannerColumns'
import { usePlannerWorkspace } from './usePlannerWorkspace'
import './ai-travel-planner.css'

const providerLabels = { private: '自托管', deepseek: 'DeepSeek', none: '未配置' }
const statusLabels = { online: '在线', offline: '不可用', configured: '已配置', unconfigured: '未配置' }
type PlannerStatus = { provider: keyof typeof providerLabels; status: keyof typeof statusLabels }

function providerMessage(value: PlannerStatus | undefined) {
  if (!value) return '暂时无法确认规划模型状态。'
  if (value.provider === 'none') return '规划模型未配置。'
  if (value.provider === 'private' && value.status === 'offline') {
    return '自托管规划模型不可用。请检查 SSH 隧道和模型服务。'
  }
  return `规划模型 ${providerLabels[value.provider]} · ${statusLabels[value.status]}`
}

function SparkleIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d="M11 2c.9 6.4 2.6 8.1 9 9-6.4.9-8.1 2.6-9 9-.9-6.4-2.6-8.1-9-9 6.4-.9 8.1-2.6 9-9Z" />
      <path d="M20 15v5m-2.5-2.5h5" />
    </svg>
  )
}

function PlannerTripOverview({ plan }: { plan: TravelPlan }) {
  return (
    <article className="planner-trip-overview" aria-label="Trip overview">
      <h3><SparkleIcon />Trip overview</h3>
      <section>
        <h4>Destination snapshot</h4>
        <p>{plan.snapshot}</p>
      </section>
      <section>
        <h4>Must-do experiences</h4>
        <ul>
          {plan.experiences.map((experience, index) => <li key={index}>{experience}</li>)}
        </ul>
      </section>
      <section>
        <h4>Local flavors</h4>
        <p>{plan.localFlavors}</p>
      </section>
    </article>
  )
}

function PlannerDayOverview({ days }: { days: TravelPlan['days'] }) {
  return (
    <section className="planner-day-overview" aria-labelledby="planner-day-overview-title">
      <h3 id="planner-day-overview-title">Overview</h3>
      <ol>
        {days.map(({ title, summary, stops }, index) => (
          <li key={index}>
            <p className="planner-day-summary-title"><strong>Day {index + 1}</strong><span>{title}</span></p>
            {summary?.trim() && <p className="planner-day-description">{summary.trim()}</p>}
            <p className="planner-day-summary-stops">{stops.map(stop => stop.place).join(' → ')}</p>
          </li>
        ))}
      </ol>
    </section>
  )
}

export function AiTravelPlanner({ onBack, onSaveToGuides }: {
  onBack: () => void
  onSaveToGuides: (draft: GuideDraft) => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const workspace = useRef<HTMLDivElement>(null)
  const assistant = useRef<HTMLElement>(null)
  const plan = useRef<HTMLElement>(null)
  const map = useRef<HTMLElement>(null)
  const itineraryScroll = useRef<HTMLDivElement>(null)
  const [editingPlan, setEditingPlan] = useState(false)
  const [providerStatus, setProviderStatus] = useState<PlannerStatus>()
  const saved = usePlannerWorkspace()
  const currentPlan = saved.plan ?? undefined
  const transitions = currentPlan ? routeTransitions(currentPlan, saved.routes) : []
  const conversation = saved.conversation
  const { dividerProps, style } = usePlannerColumns([assistant, plan, map])

  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    let current: AbortController | undefined
    async function refresh() {
      current?.abort()
      const request = new AbortController()
      current = request
      try {
        const value = await travelRequest<PlannerStatus>('/assistant/planner-status', 'GET', undefined, request.signal)
        if (request.signal.aborted) return
        const valid = value && Object.hasOwn(providerLabels, value.provider) && Object.hasOwn(statusLabels, value.status)
        setProviderStatus(valid ? value : undefined)
      } catch {
        if (!request.signal.aborted) setProviderStatus(undefined)
      }
    }
    void refresh()
    const timer = window.setInterval(refresh, 25_000)
    return () => { window.clearInterval(timer); current?.abort() }
  }, [saved.error, saved.failedSubmissions])

  useLayoutEffect(() => animateCardEntrance(workspace.current, '.planner-panel'), [])

  const planContent = JSON.stringify(currentPlan)
  useEffect(() => {
    if (itineraryScroll.current) itineraryScroll.current.scrollTop = 0
  }, [planContent])

  function setEditContext(active: boolean) {
    setEditingPlan(active)
    assistant.current?.querySelector('input')?.focus()
  }

  function sendMessage() {
    if (!conversation.draft.trim()) return
    setEditingPlan(false)
    return conversation.send()
  }

  function newPlan() {
    setEditingPlan(false)
    void saved.reset()
  }

  return (
    <div className="planner-page">
      <header className="planner-header">
        <h1 id="planner-title" className="planner-title" tabIndex={-1} ref={heading}>AI Travel Planner</h1>
        <button type="button" className="planner-back" onClick={onBack}>
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m14 6-6 6 6 6m-6-6h12" /></svg>
          Back to Guides
        </button>
        <div className="planner-actions">
          <button type="button" className="planner-button" disabled={saved.loading || saved.writing} onClick={newPlan}>New Plan</button>
          <button type="button" className="planner-button planner-button--primary"
            disabled={!currentPlan || conversation.pending || saved.writing}
            onClick={() => currentPlan && onSaveToGuides(createPlannerGuideDraft(currentPlan, saved.routes))}>Save to Guides</button>
        </div>
      </header>

      <div className="planner-workspace" style={style} ref={workspace}>
        <section className="planner-panel planner-assistant" id="planner-assistant"
          aria-labelledby="planner-assistant-title" ref={assistant}>
          <header className="planner-panel-header">
            <h2 id="planner-assistant-title"><SparkleIcon />AI Assistant</h2>
            <p className="planner-provider-status" role="status" lang="zh-CN">{providerMessage(providerStatus)}</p>
          </header>
          {editingPlan && (
            <div className="planner-editing">
              <span role="status">Editing the current plan</span>
              <button type="button" aria-label="Exit plan edit" onClick={() => setEditContext(false)}>×</button>
            </div>
          )}
          <AssistantConversation conversation={{ ...conversation, send: sendMessage }}
            inputPlaceholder={editingPlan ? 'What would you like to change?' : 'Ask about your trip…'}
            renderPlan={generatedPlan => <PlannerTripOverview plan={generatedPlan} />} />
        </section>

        <div className="planner-divider" aria-labelledby="planner-assistant-title" aria-controls="planner-assistant"
          {...dividerProps(0)} />

        <section className="planner-panel" id="planner-plan" aria-labelledby="planner-plan-title" ref={plan}>
          <header className="planner-panel-header">
            <h2 id="planner-plan-title">Travel Plan</h2>
            <div className="planner-actions">
              <button type="button" className="planner-button planner-button--small"
                disabled={!currentPlan || conversation.pending || saved.writing} onClick={() => setEditContext(true)}>
                <SparkleIcon />Edit with AI
              </button>
              <button type="button" className="planner-button planner-button--small"
                disabled={!saved.canUndo || conversation.pending || saved.writing}
                onClick={() => void saved.undo()}>Undo</button>
            </div>
          </header>
          {currentPlan ? (
            <div className="planner-itinerary-scroll" role="region" aria-labelledby="planner-destination-title"
              tabIndex={0} ref={itineraryScroll}>
              <div className="planner-itinerary-heading">
                <p>{currentPlan.destination}</p>
                <h3 id="planner-destination-title">{currentPlan.title}</h3>
              </div>
              <PlannerDayOverview days={currentPlan.days} />
              <GuideItinerary days={toGuideDays(currentPlan)} generated={false}
                renderBeforeStop={(dayIndex, stopIndex) => {
                  const transition = transitions[dayIndex]?.get(stopIndex)
                  return transition && <p className="planner-route-transition">{transition}</p>
                }} />
            </div>
          ) : (
            <p className="planner-empty-plan">
              {saved.loading ? 'Loading your saved planner…' : conversation.pending ? 'Waiting for the assistant…'
                : 'Ask the assistant for an itinerary to see your travel plan here.'}
            </p>
          )}
        </section>

        <div className="planner-divider" aria-labelledby="planner-plan-title" aria-controls="planner-plan"
          {...dividerProps(1)} />

        <section className="planner-panel" aria-labelledby="planner-map-title" ref={map}>
          <header className="planner-panel-header">
            <h2 id="planner-map-title">Travel Map</h2>
          </header>
          <PlannerMapPreview plan={currentPlan} savedRoutes={{
            result: saved.routes, error: saved.routeError, pending: saved.phase === 'MAP',
            retry: saved.retryRoutes, busy: saved.writing || !!saved.phase,
          }} />
        </section>
      </div>
    </div>
  )
}
