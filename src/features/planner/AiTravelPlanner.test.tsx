import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { GuidesPage } from '../guides/GuidesPage'
import type { GuideDraft } from '../guides/guidesData'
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

const twoDayPlan = {
  title: 'Hangzhou in 2 Days',
  destination: 'Hangzhou, China',
  province: 'Zhejiang',
  city: 'Hangzhou',
  snapshot: 'A weekend of lakeside walks and tea.',
  experiences: ['Walk along West Lake'],
  localFlavors: 'Try Longjing tea.',
  days: [
    { title: 'Lakeside walks', stops: [{ place: 'West Lake', start: '09:00', end: '11:00', notes: 'Walk along the shore.' }] },
    { title: 'Tea country', stops: [{ place: 'Longjing Village', start: '10:00', end: '12:00', notes: 'Explore the tea fields.' }] },
  ],
}

const plannerPath = '/api/assistant/planner-workspace'
const plannerStatusPath = '/api/assistant/planner-status'
const empty = { messages: [], plan: null, canUndo: false, routes: null, phase: null, prompt: null, error: null, routeError: null }

function mockReplies(...replies: Array<{ answer: string; plan?: typeof twoDayPlan }>) {
  const plans: Array<typeof twoDayPlan> = []
  const messages: Array<{ role: string; content: string; plan?: typeof twoDayPlan }> = []
  const request = vi.fn(async (url: string, options?: RequestInit) => {
    if (!url.startsWith(plannerPath)) return new Response(null, { status: 503 })
    if (url.endsWith('/messages')) {
      const { content } = JSON.parse(String(options?.body))
      const reply = replies.shift()!
      messages.push({ role: 'user', content }, { role: 'assistant', content: reply.answer, plan: reply.plan })
      if (reply.plan) plans.push(reply.plan)
    } else if (url.endsWith('/undo')) plans.pop()
    else if (url.endsWith('/new')) {
      plans.length = 0
      messages.length = 0
    }
    return Response.json({ ...empty, messages, plan: plans.at(-1) ?? null, canUndo: plans.length > 1 })
  })
  vi.stubGlobal('fetch', request)
  return request
}

async function send(text: string) {
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Message' })).toBeEnabled())
  fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
}

afterEach(() => vi.unstubAllGlobals())

it('opens empty and keeps the plan empty for ordinary questions', async () => {
  const request = mockReplies({ answer: 'Hangzhou is in Zhejiang.' })
  render(<AiTravelPlanner onBack={() => {}} onSaveToGuides={() => {}} />)
  expect(screen.getByRole('heading', { name: 'AI Travel Planner' })).toHaveFocus()
  expect(screen.getByRole('log')).toBeEmptyDOMElement()
  expect(screen.queryByRole('heading', { name: 'Trip overview' })).not.toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Itinerary' })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Save to Guides' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Edit with AI' })).toBeDisabled()
  expect(request).not.toHaveBeenCalledWith(`${plannerPath}/messages`, expect.anything())

  await send('Where is Hangzhou?')
  expect(await screen.findByText('Hangzhou is in Zhejiang.')).toBeVisible()
  expect(screen.queryByRole('heading', { name: 'Itinerary' })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Save to Guides' })).toBeDisabled()
})

it('renders the generated overview and saves every displayed stop in the guide draft', async () => {
  mockReplies({ answer: 'Your two-day plan is ready.', plan: twoDayPlan })
  const onSaveToGuides = vi.fn()
  render(<AiTravelPlanner onBack={() => {}} onSaveToGuides={onSaveToGuides} />)
  await send('Plan two days in Hangzhou.')
  expect(await screen.findByRole('heading', { name: twoDayPlan.title })).toBeVisible()
  expect(screen.getByRole('article', { name: 'Trip overview' })).toHaveTextContent(twoDayPlan.snapshot)

  const plan = within(screen.getByRole('region', { name: 'Travel Plan' }))
  const overview = within(plan.getByRole('region', { name: 'Overview' }))
  expect(overview.getAllByRole('listitem')).toHaveLength(2)
  expect(overview.getByText('West Lake')).toBeVisible()
  const itinerary = within(plan.getByRole('region', { name: 'Itinerary' }))
  expect(itinerary.getAllByRole('heading', { name: /^Day / }).map(day => day.textContent))
    .toEqual(['Day 1', 'Day 2'])

  fireEvent.click(screen.getByRole('button', { name: 'Save to Guides' }))
  expect(onSaveToGuides).toHaveBeenCalledOnce()
  const [draft] = onSaveToGuides.mock.calls[0]
  expect(draft).toMatchObject({ title: twoDayPlan.title, province: 'Zhejiang', city: 'Hangzhou', status: 'draft', itinerarySource: 'generated' })
  expect(draft.itinerary).toHaveLength(2)
  twoDayPlan.days.forEach(({ stops }, index) => {
    expect(draft.itinerary[index].stops).toMatchObject(stops)
    stops.forEach(({ place, start, end, notes }) => {
      expect(itinerary.getByRole('heading', { name: place })).toBeVisible()
      expect(draft.body).toContain(`${start}–${end} ${place}\n${notes}`)
    })
  })
})

it('shows day and stop details with routed transitions and carries them into a guide draft', async () => {
  const summary = 'Walk the lakeshore before visiting the tea villages.'
  const tips = 'Bring a light rain jacket for the path.'
  const firstDay = twoDayPlan.days[0]
  const plan = { ...twoDayPlan, days: [{
    ...firstDay, summary, stops: [
      { ...firstDay.stops[0], tips },
      twoDayPlan.days[1].stops[0],
      { place: 'Tea Museum', start: '13:00', end: '14:00', notes: 'See the tea exhibits.' },
      { place: 'Botanical Garden', start: '15:00', end: '16:00', notes: 'Explore the greenhouse.' },
    ],
  }] }
  const path = [{ lng: 120.13, lat: 30.25 }, { lng: 120.12, lat: 30.23 }]
  const routes = { status: 'partial', days: [{
    number: 1,
    stops: plan.days[0].stops.map((stop, index) => ({ order: index + 1, label: stop.place, name: stop.place, position: path[0] })),
    legs: [
      { from: 1, to: 2, mode: 'walking', path, distanceMeters: 650, durationSeconds: 480 },
      { from: 2, to: 3, mode: 'driving', path },
      { from: 3, to: 4, mode: 'walking', path: [], distanceMeters: 400 },
    ],
  }] }
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url === plannerPath
    ? Response.json({ ...empty, plan, routes })
    : new Response(null, { status: 503 })))
  const onSaveToGuides = vi.fn()
  const planner = render(<AiTravelPlanner onBack={() => {}} onSaveToGuides={onSaveToGuides} />)

  expect(await screen.findByText(summary)).toBeVisible()
  expect(screen.getByText(tips, { exact: false })).toBeVisible()
  const walking = /West Lake → Longjing Village.*Walking.*650 m.*8 min/
  const driving = /Longjing Village → Tea Museum.*Driving/
  expect(screen.getByText(walking)).toBeVisible()
  expect(screen.getByText(driving)).not.toHaveTextContent(/\d+\s*(?:km|m|min|sec)\b/)
  expect(screen.queryByText(/400 m/)).not.toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Save to Guides' }))
  const [draft] = onSaveToGuides.mock.calls[0]
  expect(draft.body).toContain(summary)
  expect(draft.body).toMatch(walking)
  expect(draft.itinerary[0].stops[0].tips).toBe(tips)

  planner.unmount()
  const repository = {
    list: async () => [{ ...draft, id: 'saved-planner-guide', status: 'published' as const }],
    save: async (_ownerId: number, updated: GuideDraft) => ({ ...updated, id: 'saved-planner-guide' }),
  }
  render(<GuidesPage ownerId={1} repository={repository} />)
  const saved = within(await screen.findByRole('region', { name: 'Generated itinerary' }))
  expect(saved.getByText(summary)).toBeVisible()
  expect(saved.getByText(firstDay.stops[0].notes)).toBeVisible()
  expect(saved.getByText(tips, { exact: false })).toBeVisible()
})

it('uses the current plan for revisions and supports undo and reset', async () => {
  const revised = { ...twoDayPlan, title: 'A slower Hangzhou weekend' }
  const request = mockReplies({ answer: 'Here is your itinerary.', plan: twoDayPlan }, { answer: 'I revised your plan.', plan: revised })
  render(<AiTravelPlanner onBack={() => {}} onSaveToGuides={() => {}} />)
  await send('Plan two days in Hangzhou.')
  await screen.findByRole('heading', { name: twoDayPlan.title })

  fireEvent.click(screen.getByRole('button', { name: 'Edit with AI' }))
  expect(screen.getByText('Editing the current plan')).toBeVisible()
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveFocus()
  await send('Leave more time for the tea fields.')
  await screen.findByRole('heading', { name: revised.title })
  const calls = request.mock.calls.filter(([url]) => url === `${plannerPath}/messages`)
  expect(JSON.parse(calls[1][1]!.body as string).content).toBe('Leave more time for the tea fields.')

  fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
  expect(await screen.findByRole('heading', { name: twoDayPlan.title })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'New Plan' }))
  await waitFor(() => expect(screen.getByRole('log')).toBeEmptyDOMElement())
  expect(screen.queryByRole('heading', { name: twoDayPlan.title })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Save to Guides' })).toBeDisabled()
})

it('reopens a running task and restores the generated plan and conversation on a later visit', async () => {
  const prompt = 'Plan two days in Hangzhou'
  const running = { ...empty, phase: 'CHAT', prompt }
  let state: object = empty
  const fetch = vi.fn(async (url: string) => {
    if (url === `${plannerPath}/messages`) state = running
    if (url.startsWith(plannerPath)) return Response.json(state)
    return new Response(null, { status: 503 })
  })
  vi.stubGlobal('fetch', fetch)
  const open = () => render(<AiTravelPlanner onBack={() => {}} onSaveToGuides={() => {}} />)
  const first = open()
  await send(prompt)
  await screen.findByText('Waiting for a reply…')
  first.unmount()
  const second = open()
  expect(await screen.findByText('Waiting for a reply…')).toBeVisible()
  expect(screen.getByRole('log')).toHaveTextContent(prompt)
  second.unmount()

  state = { ...empty, plan: twoDayPlan, messages: [{ role: 'user', content: prompt },
    { role: 'assistant', content: 'Saved in the background.', plan: twoDayPlan }] }
  open()
  expect(await screen.findByRole('heading', { name: twoDayPlan.title })).toBeVisible()
  expect(screen.getByRole('log')).toHaveTextContent('Saved in the background.')
  expect(fetch.mock.calls.filter(([url]) => url === `${plannerPath}/messages`)).toHaveLength(1)
})

it('shows the GPU outage in Guidance and restores the failed prompt for retry', async () => {
  const prompt = 'Plan a day in Xiamen'
  const error = 'AI 暂时连不上。如果 GPU 实例未开机，请在开机后重试。'
  let attempted = false
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === plannerStatusPath) return Response.json({ provider: 'private', status: attempted ? 'offline' : 'online' })
    if (url === `${plannerPath}/messages`) {
      attempted = true
      return Response.json({ ...empty, phase: 'CHAT', prompt, revision: 1 })
    }
    if (url === plannerPath) return Response.json(attempted ? { ...empty, prompt, error, revision: 2 } : empty)
    return new Response(null, { status: 503 })
  }))
  render(<AiTravelPlanner onBack={() => {}} onSaveToGuides={() => {}} />)
  expect(await screen.findByText(/自托管.*在线/)).toBeVisible()
  await send(prompt)
  const notice = await screen.findByText(/GPU 实例未开机/)
  expect(notice).toHaveAttribute('role', 'alert')
  expect(notice).toHaveClass('assistant-conversation__status')
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue(prompt)
  expect(await screen.findByText(/自托管.*不可用.*SSH 隧道和模型服务/)).toBeVisible()
})

it('refreshes the configured planner provider while the planner stays open and stops on unmount', async () => {
  vi.useFakeTimers()
  let provider = { provider: 'deepseek', status: 'configured' }
  const fetch = vi.fn(async (url: string) => {
    if (url === plannerStatusPath) return Response.json(provider)
    if (url === plannerPath) return Response.json(empty)
    return new Response(null, { status: 503 })
  })
  vi.stubGlobal('fetch', fetch)
  try {
    const planner = render(<AiTravelPlanner onBack={() => {}} onSaveToGuides={() => {}} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(screen.getByText(/DeepSeek.*已配置/)).toBeVisible()

    provider = { provider: 'private', status: 'online' }
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
    expect(screen.getByText(/自托管.*在线/)).toBeVisible()

    planner.unmount()
    fetch.mockClear()
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
    expect(fetch).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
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
