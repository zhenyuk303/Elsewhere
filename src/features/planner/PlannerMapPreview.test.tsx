import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PlannerMapPreview } from './PlannerMapPreview'
import { loadAmap } from './amap'
import type { ItineraryMap } from './plannerMapRoutes'
import type { TravelPlan } from './plannerPlan'

vi.mock('./amap', () => ({ loadAmap: vi.fn() }))

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

it('shows live map controls after Amap finishes and destroys the map on unmount', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ key: 'test-public-key' })))
  let complete = () => {}
  const map = {
    on: vi.fn((_, callback: () => void) => { complete = callback }),
    zoomIn: vi.fn(), zoomOut: vi.fn(), setZoomAndCenter: vi.fn(), destroy: vi.fn(),
    add: vi.fn(), remove: vi.fn(), setFitView: vi.fn(),
  }
  const provider = vi.fn()
  class MockMap {
    on = map.on
    zoomIn = map.zoomIn
    zoomOut = map.zoomOut
    setZoomAndCenter = map.setZoomAndCenter
    destroy = map.destroy
    add = map.add
    remove = map.remove
    setFitView = map.setFitView

    constructor(container: HTMLElement, options: unknown) {
      provider(container, options)
    }
  }
  vi.mocked(loadAmap).mockResolvedValue({ Map: MockMap, Marker: class {}, Polyline: class {} })
  const { unmount } = render(<PlannerMapPreview />)
  await waitFor(() => expect(map.on).toHaveBeenCalledWith('complete', expect.any(Function)))
  expect(provider).toHaveBeenCalledWith(expect.any(HTMLElement), expect.objectContaining({
    center: [105, 35], zoom: 4,
  }))
  act(complete)
  fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
  fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
  fireEvent.click(screen.getByRole('button', { name: 'Center map' }))
  expect(map.zoomIn).toHaveBeenCalledOnce()
  expect(map.zoomOut).toHaveBeenCalledOnce()
  expect(map.setZoomAndCenter).toHaveBeenCalledWith(4, [105, 35])
  unmount()
  expect(map.destroy).toHaveBeenCalledOnce()
})

it('draws provider road geometry with day labels, and removes the old overlays when the plan is cleared', async () => {
  const plan: TravelPlan = {
    title: 'Day in Beijing', destination: 'Beijing', city: 'Beijing', mapCity: '北京市',
    snapshot: 'Explore the center.', experiences: ['Visit the city center'], localFlavors: 'Try local noodles.',
    days: [{ title: 'City center', stops: [
      { place: 'Tiananmen Square', mapPlace: '天安门广场', start: '09:00', end: '10:00', notes: 'Walk around.' },
      { place: 'Forbidden City', mapPlace: '故宫博物院', start: '10:30', end: '12:00', notes: 'Visit the museum.' },
    ] }],
  }
  const first = { lng: 116.40, lat: 39.90 }
  const last = { lng: 116.39, lat: 39.92 }
  const savedMap: ItineraryMap = { status: 'ready', days: [{ number: 1,
      stops: [
        { label: 'Tiananmen Square', name: '天安门广场', order: 1, position: first },
        { label: 'Forbidden City', name: '故宫博物院', order: 2, position: last },
      ],
      legs: [{ from: 1, to: 2, mode: 'walking', path: [first, { lng: 116.41, lat: 39.911 }, last] }],
  }] }
  const request = vi.fn(async (path: string, _init?: RequestInit) => path === '/api/amap/config'
    ? Response.json({ key: 'test-public-key' })
    : Response.json(savedMap))
  vi.stubGlobal('fetch', request)
  let complete = () => {}
  const draw = vi.fn()
  const overlayAdd = vi.fn()
  const overlayRemove = vi.fn()
  const fit = vi.fn()
  class TestMap {
    on = vi.fn((_, listener: () => void) => { complete = listener })
    destroy = vi.fn()
    zoomIn = vi.fn()
    zoomOut = vi.fn()
    setZoomAndCenter = vi.fn()
    add = overlayAdd
    remove = overlayRemove
    setFitView = fit
  }
  class TestPolyline {
    constructor(options: unknown) { draw(options) }
  }
  vi.mocked(loadAmap).mockResolvedValue({ Map: TestMap, Marker: class {}, Polyline: TestPolyline })
  const { rerender } = render(<PlannerMapPreview plan={plan} />)
  await waitFor(() => expect(loadAmap).toHaveBeenCalled())
  act(complete)
  const day = await screen.findByRole('button', { name: 'Day 1' })
  await waitFor(() => expect(draw).toHaveBeenCalledWith(expect.objectContaining({
    path: [[116.4, 39.9], [116.41, 39.911], [116.39, 39.92]],
  })))
  expect(overlayAdd.mock.calls[0][0]).toHaveLength(3)
  fireEvent.click(day)
  expect(day).toHaveAttribute('aria-pressed', 'true')
  const [, routeRequest] = request.mock.calls.find(([url]) => url === '/api/amap/itinerary')!
  expect(JSON.parse(String(routeRequest?.body))).toMatchObject({
    city: 'Beijing', mapCity: '北京市', days: [{ stops: [{ query: '天安门广场' }, { query: '故宫博物院' }] }],
  })
  const calls = draw.mock.calls.length
  rerender(<PlannerMapPreview plan={plan} savedRoutes={{ result: savedMap, pending: false, busy: false, retry: vi.fn() }} />)
  await waitFor(() => expect(draw.mock.calls.length).toBeGreaterThan(calls))
  expect(request.mock.calls.filter(([url]) => url === '/api/amap/itinerary')).toHaveLength(1)
  rerender(<PlannerMapPreview />)
  expect(screen.queryByRole('button', { name: 'Day 1' })).not.toBeInTheDocument()
  expect(overlayRemove).toHaveBeenCalled()
})

it('reports a map configuration failure and allows trying again', async () => {
  const request = vi.fn().mockResolvedValue(Response.json({ message: 'The map is not configured.' }, { status: 503 }))
  vi.stubGlobal('fetch', request)
  render(<PlannerMapPreview />)
  expect(await screen.findByRole('alert')).toHaveTextContent('The map is not configured.')
  fireEvent.click(screen.getByRole('button', { name: 'Retry map' }))
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2))
})

it('uses the verified city center when an itinerary has no confirmed markers', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ key: 'test-public-key' })))
  let complete = () => {}
  const setZoomAndCenter = vi.fn()
  class TestMap {
    on = vi.fn((_, listener: () => void) => { complete = listener })
    destroy = vi.fn()
    zoomIn = vi.fn()
    zoomOut = vi.fn()
    setZoomAndCenter = setZoomAndCenter
    add = vi.fn()
    remove = vi.fn()
    setFitView = vi.fn()
  }
  vi.mocked(loadAmap).mockResolvedValue({ Map: TestMap, Marker: class {}, Polyline: class {} })
  render(<PlannerMapPreview savedRoutes={{
    result: { status: 'unresolved', days: [], center: { lng: 118.09, lat: 24.48 } },
    pending: false, busy: false, retry: vi.fn(),
  }} />)
  await waitFor(() => expect(loadAmap).toHaveBeenCalled())
  act(complete)
  expect(setZoomAndCenter).toHaveBeenCalledWith(11, [118.09, 24.48])
})
