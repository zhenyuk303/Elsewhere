import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AssistantConversation, useAssistantConversation } from '../assistant/AssistantConversation'
import { GuideItinerary } from '../guides/GuideItinerary'
import type { GuideDraft } from '../guides/guidesData'
import { animateCardEntrance } from '../transition/animateCardEntrance'
import { PlannerMapPreview } from './PlannerMapPreview'
import { createPlannerGuideDraft, plannerDays, plannerDestination, plannerTitle } from './plannerExample'
import { usePlannerColumns } from './usePlannerColumns'
import './ai-travel-planner.css'

function SparkleIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d="M11 2c.9 6.4 2.6 8.1 9 9-6.4.9-8.1 2.6-9 9-.9-6.4-2.6-8.1-9-9 6.4-.9 8.1-2.6 9-9Z" />
      <path d="M20 15v5m-2.5-2.5h5" />
    </svg>
  )
}

function PlannerTripOverview() {
  return (
    <div className="planner-example-chat">
      <p className="planner-example-request">
        Plan three days in Beijing to see the imperial landmarks, walk through the hutongs and visit the Great Wall.
      </p>
      <article className="planner-trip-overview" aria-labelledby="planner-trip-overview-title">
        <h3 id="planner-trip-overview-title"><SparkleIcon />Trip overview</h3>
        <section>
          <h4>Destination snapshot</h4>
          <p>Start in Beijing’s historic center, spend a day between the lakes and temples, then leave the city for the Great Wall at Mutianyu.</p>
        </section>
        <section>
          <h4>Must-do experiences</h4>
          <ul>
            <li><strong>Forbidden City and Jingshan Park.</strong> Follow the palace axis, then look back over the roofs from the hill.</li>
            <li><strong>Shichahai and the Temple of Heaven.</strong> Walk the lakeside hutongs and the temple’s tree-lined paths.</li>
            <li><strong>Mutianyu Great Wall.</strong> Take time between the watchtowers for views of the forested ridges.</li>
          </ul>
        </section>
        <section>
          <h4>Local flavors</h4>
          <p>Finish Day 2 with a walk through Dashilan and dinner in the Qianmen neighborhood.</p>
        </section>
      </article>
    </div>
  )
}

const plannerDayTitles = ['Palace and city views', 'Hutongs and temples', 'The Great Wall']

function PlannerDayOverview() {
  return (
    <section className="planner-day-overview" aria-labelledby="planner-day-overview-title">
      <h3 id="planner-day-overview-title">Overview</h3>
      <ol>
        {plannerDays.map(({ id, stops }, index) => (
          <li key={id}>
            <p className="planner-day-summary-title"><strong>Day {index + 1}</strong><span>{plannerDayTitles[index]}</span></p>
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
  const [editingDay, setEditingDay] = useState(false)
  const conversation = useAssistantConversation()
  const { dividerProps, style } = usePlannerColumns([assistant, plan, map])

  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [])

  useLayoutEffect(() => animateCardEntrance(workspace.current, '.planner-panel'), [])

  function setEditContext(active: boolean) {
    setEditingDay(active)
    assistant.current?.querySelector('input')?.focus()
  }

  function sendMessage() {
    if (conversation.draft.trim()) setEditingDay(false)
    conversation.send()
  }

  function newPlan() {
    conversation.reset()
    setEditingDay(false)
    if (itineraryScroll.current) itineraryScroll.current.scrollTop = 0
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
          <button type="button" className="planner-button" onClick={newPlan}>New Plan</button>
          <button type="button" className="planner-button planner-button--primary"
            onClick={() => onSaveToGuides(createPlannerGuideDraft())}>Save to Guides</button>
        </div>
      </header>

      <div className="planner-workspace" style={style} ref={workspace}>
        <section className="planner-panel planner-assistant" id="planner-assistant"
          aria-labelledby="planner-assistant-title" ref={assistant}>
          <header className="planner-panel-header">
            <h2 id="planner-assistant-title"><SparkleIcon />AI Assistant</h2>
          </header>
          {editingDay && (
            <div className="planner-editing">
              <span role="status">Editing: Day 2</span>
              <button type="button" aria-label="Exit day edit" onClick={() => setEditContext(false)}>×</button>
            </div>
          )}
          <AssistantConversation conversation={{ ...conversation, send: sendMessage }}
            inputPlaceholder="Ask about your trip…" intro={<PlannerTripOverview />} />
        </section>

        <div className="planner-divider" aria-labelledby="planner-assistant-title" aria-controls="planner-assistant"
          {...dividerProps(0)} />

        <section className="planner-panel" id="planner-plan" aria-labelledby="planner-plan-title" ref={plan}>
          <header className="planner-panel-header">
            <h2 id="planner-plan-title">Travel Plan</h2>
            <div className="planner-actions">
              <button type="button" className="planner-button planner-button--small" onClick={() => setEditContext(true)}>
                <SparkleIcon />Edit with AI
              </button>
              <button type="button" className="planner-button planner-button--small" disabled>Undo</button>
            </div>
          </header>
          <div className="planner-itinerary-scroll" role="region" aria-labelledby="planner-destination-title"
            tabIndex={0} ref={itineraryScroll}>
            <div className="planner-itinerary-heading">
              <p>{plannerDestination}</p>
              <h3 id="planner-destination-title">{plannerTitle}</h3>
            </div>
            <PlannerDayOverview />
            <GuideItinerary days={plannerDays} generated={false} />
          </div>
        </section>

        <div className="planner-divider" aria-labelledby="planner-plan-title" aria-controls="planner-plan"
          {...dividerProps(1)} />

        <section className="planner-panel" aria-labelledby="planner-map-title" ref={map}>
          <header className="planner-panel-header">
            <h2 id="planner-map-title">Travel Map</h2>
          </header>
          <PlannerMapPreview />
        </section>
      </div>
    </div>
  )
}
