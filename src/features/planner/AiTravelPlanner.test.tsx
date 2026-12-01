import { fireEvent, render, screen, within } from '@testing-library/react'
import { AiTravelPlanner } from './AiTravelPlanner'

it('staggers only the three planner cards on entry', () => {
  const animateDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'animate')
  const starts: Array<{ panel: string | null; delay?: number }> = []
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value: function (this: Element, _frames: Keyframe[], timing: KeyframeAnimationOptions) {
      starts.push({ panel: this.getAttribute('aria-labelledby'), delay: timing.delay })
      return { cancel: vi.fn() }
    },
  })

  try {
    render(<AiTravelPlanner onBack={() => {}} onSaveToGuides={() => {}} />)
    expect(starts).toEqual([
      { panel: 'planner-assistant-title', delay: 0 },
      { panel: 'planner-plan-title', delay: 65 },
      { panel: 'planner-map-title', delay: 130 },
    ])
    fireEvent.click(screen.getByRole('button', { name: 'New Plan' }))
    expect(starts).toHaveLength(3)
  } finally {
    if (animateDescriptor) Object.defineProperty(Element.prototype, 'animate', animateDescriptor)
    else Reflect.deleteProperty(Element.prototype, 'animate')
  }
})

it('passes every displayed itinerary stop to the guide editor as a draft', () => {
  const onSaveToGuides = vi.fn()
  render(<AiTravelPlanner onBack={() => {}} onSaveToGuides={onSaveToGuides} />)
  expect(screen.getByRole('heading', { name: 'AI Travel Planner' })).toHaveFocus()

  const plan = within(screen.getByRole('region', { name: 'Travel Plan' }))
  const overview = within(plan.getByRole('region', { name: 'Overview' }))
  expect(overview.getAllByRole('listitem')).toHaveLength(3)
  expect(overview.getByText('Forbidden City → Jingshan Park')).toBeVisible()
  const itinerary = within(plan.getByRole('region', { name: 'Itinerary' }))
  expect(itinerary.getAllByRole('heading', { name: /^Day / }).map(day => day.textContent))
    .toEqual(['Day 1', 'Day 2', 'Day 3'])
  expect(plan.queryByRole('tablist')).not.toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Save to Guides' }))

  expect(onSaveToGuides).toHaveBeenCalledOnce()
  const [draft] = onSaveToGuides.mock.calls[0]
  expect(draft).toMatchObject({
    title: 'Beijing in 3 Days',
    province: 'Beijing',
    city: 'Beijing',
    status: 'draft',
  })
  expect(draft.body).toMatch(/Day 1[\s\S]*Forbidden City[\s\S]*Day 2[\s\S]*Temple of Heaven[\s\S]*Day 3[\s\S]*Mutianyu Great Wall/)
  expect(draft.itinerary).toHaveLength(3)
  itinerary.getAllByRole('list').forEach((list, day) => {
    const stops = within(list).getAllByRole('listitem')
    expect(draft.itinerary[day].stops).toHaveLength(stops.length)
    stops.forEach((stop, index) => {
      const place = within(stop).getByRole('heading').textContent
      const [start, end] = Array.from(stop.querySelectorAll('time'), time => time.dateTime)
      const notes = stop.querySelector('p')!.textContent
      expect(draft.itinerary[day].stops[index]).toMatchObject({ place, start, end, notes })
      expect(draft.body).toContain(`${start}–${end} ${place}\n${notes}`)
    })
  })
})

it('opens Day 2 edit context and resets the conversation on New Plan', () => {
  render(<AiTravelPlanner onBack={() => {}} onSaveToGuides={() => {}} />)

  const assistant = within(screen.getByRole('region', { name: 'AI Assistant' }))
  expect(assistant.getByRole('heading', { name: 'Trip overview' })).toBeVisible()
  const message = assistant.getByRole('textbox', { name: 'Message' })
  fireEvent.click(screen.getByRole('button', { name: 'Edit with AI' }))
  expect(assistant.getByText('Editing: Day 2')).toBeVisible()
  expect(message).toHaveFocus()

  fireEvent.change(message, { target: { value: 'Move lunch earlier' } })
  fireEvent.click(assistant.getByRole('button', { name: 'Send' }))
  expect(assistant.getByRole('log')).toHaveTextContent('Move lunch earlier')
  expect(assistant.getByRole('heading', { name: 'Trip overview' })).toBeVisible()
  expect(assistant.queryByText('Editing: Day 2')).not.toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Edit with AI' }))
  fireEvent.change(message, { target: { value: 'Unsent change' } })
  fireEvent.click(screen.getByRole('button', { name: 'New Plan' }))
  expect(assistant.getByRole('log')).toBeEmptyDOMElement()
  expect(message).toHaveValue('')
  expect(assistant.queryByText('Editing: Day 2')).not.toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Beijing in 3 Days' })).toBeVisible()
})

function setWidth(element: HTMLElement, width: number) {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, width, 600))
}

function widthWeights(divider: HTMLElement) {
  return ['assistant', 'plan', 'map']
    .map(panel => divider.parentElement!.style.getPropertyValue(`--planner-${panel}-width`))
}

it('resizes the neighboring panels live and retains the result after release', () => {
  render(<AiTravelPlanner onBack={() => {}} onSaveToGuides={() => {}} />)

  const assistant = screen.getByRole('region', { name: 'AI Assistant' })
  const plan = screen.getByRole('region', { name: 'Travel Plan' })
  const map = screen.getByRole('region', { name: 'Travel Map' })
  const [left, right] = screen.getAllByRole('separator')
  setWidth(assistant, 250)
  setWidth(plan, 430)
  setWidth(map, 320)

  fireEvent.pointerDown(left, { clientX: 250, pointerId: 1, button: 0 })
  fireEvent.pointerMove(left, { clientX: 300, pointerId: 1 })
  expect(widthWeights(left)).toEqual(['300fr', '380fr', '320fr'])
  expect(left).toHaveAttribute('aria-valuemin', '31')
  expect(left).toHaveAttribute('aria-valuemax', '55')
  expect(left).toHaveAttribute('aria-valuenow', '44')
  fireEvent.pointerUp(left, { clientX: 300, pointerId: 1 })
  fireEvent.pointerMove(left, { clientX: 342, pointerId: 1 })
  expect(widthWeights(left)).toEqual(['300fr', '380fr', '320fr'])

  setWidth(assistant, 300)
  setWidth(plan, 380)
  fireEvent.keyDown(right, { key: 'End' })
  // The map's minimum width is 224 pixels, and the assistant stays at 300 pixels.
  expect(widthWeights(right)).toEqual(['300fr', '476fr', '224fr'])

  setWidth(plan, 476)
  setWidth(map, 224)
  fireEvent.pointerDown(right, { clientX: 776, pointerId: 2, button: 0 })
  fireEvent.pointerMove(right, { clientX: 0, pointerId: 2 })
  // The plan's minimum width is 304 pixels, and the assistant stays at 300 pixels.
  expect(widthWeights(right)).toEqual(['300fr', '304fr', '396fr'])
})

it('ends an active drag if the workspace changes size', () => {
  render(<AiTravelPlanner onBack={() => {}} onSaveToGuides={() => {}} />)

  const [left] = screen.getAllByRole('separator')
  const assistant = screen.getByRole('region', { name: 'AI Assistant' })
  const plan = screen.getByRole('region', { name: 'Travel Plan' })
  const map = screen.getByRole('region', { name: 'Travel Map' })
  setWidth(assistant, 250)
  setWidth(plan, 430)
  setWidth(map, 320)
  fireEvent.pointerDown(left, { clientX: 250, pointerId: 1, button: 0 })
  fireEvent.pointerMove(left, { clientX: 280, pointerId: 1 })
  expect(widthWeights(left)).toEqual(['280fr', '400fr', '320fr'])

  setWidth(assistant, 250)
  setWidth(plan, 355)
  setWidth(map, 285)
  fireEvent.pointerMove(left, { clientX: 300, pointerId: 1 })
  fireEvent.pointerUp(left, { clientX: 300, pointerId: 1 })
  expect(widthWeights(left)).toEqual(['280fr', '400fr', '320fr'])

  fireEvent.pointerDown(left, { clientX: 250, pointerId: 2, button: 0 })
  fireEvent.pointerMove(left, { clientX: 270, pointerId: 2 })
  expect(widthWeights(left)).toEqual(['270fr', '335fr', '285fr'])
})
