import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AssistantConversation } from '../assistant/AssistantConversation'
import { GuideItinerary } from '../guides/GuideItinerary'
import type { GuideDraft } from '../guides/guidesData'
import { animateCardEntrance } from '../transition/animateCardEntrance'
import { PlannerMapPreview } from './PlannerMapPreview'
import { createPlannerGuideDraft, toGuideDays, type TravelPlan } from './plannerPlan'
import { usePlannerColumns } from './usePlannerColumns'
import { usePlannerWorkspace } from './usePlannerWorkspace'
import './ai-travel-planner.css'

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
        {days.map(({ title, stops }, index) => (
          <li key={index}>
            <p className="planner-day-summary-title"><strong>Day {index + 1}</strong><span>{title}</span></p>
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
  const saved = usePlannerWorkspace()
  const currentPlan = saved.plan ?? undefined
  const conversation = saved.conversation
  const { dividerProps, style } = usePlannerColumns([assistant, plan, map])

  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [])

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
            onClick={() => currentPlan && onSaveToGuides(createPlannerGuideDraft(currentPlan))}>Save to Guides</button>
        </div>
      </header>

      <div className="planner-workspace" style={style} ref={workspace}>
        <section className="planner-panel planner-assistant" id="planner-assistant"
          aria-labelledby="planner-assistant-title" ref={assistant}>
          <header className="planner-panel-header">
            <h2 id="planner-assistant-title"><SparkleIcon />AI Assistant</h2>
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
              <GuideItinerary days={toGuideDays(currentPlan)} generated={false} />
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
