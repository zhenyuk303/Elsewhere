import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PlannerMapPreview } from './PlannerMapPreview'
import { loadAmap } from './amap'

vi.mock('./amap', () => ({ loadAmap: vi.fn() }))

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

it('shows live map controls after Amap finishes and destroys the map on unmount', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ key: 'test-public-key' })))
  let complete = () => {}
  const map = {
    on: vi.fn((_, callback: () => void) => { complete = callback }),
    zoomIn: vi.fn(), zoomOut: vi.fn(), setZoomAndCenter: vi.fn(), destroy: vi.fn(),
  }
  const provider = vi.fn()
  class MockMap {
    on = map.on
    zoomIn = map.zoomIn
    zoomOut = map.zoomOut
    setZoomAndCenter = map.setZoomAndCenter
    destroy = map.destroy

    constructor(container: HTMLElement, options: unknown) {
      provider(container, options)
    }
  }
  vi.mocked(loadAmap).mockResolvedValue({ Map: MockMap })
  const { unmount } = render(<PlannerMapPreview />)
  await waitFor(() => expect(map.on).toHaveBeenCalledWith('complete', expect.any(Function)))
  expect(provider).toHaveBeenCalledWith(expect.any(HTMLElement), expect.objectContaining({
    center: [116.3974, 39.9093], zoom: 12,
  }))
  act(complete)
  fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
  fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
  fireEvent.click(screen.getByRole('button', { name: 'Center map on Beijing' }))
  expect(map.zoomIn).toHaveBeenCalledOnce()
  expect(map.zoomOut).toHaveBeenCalledOnce()
  expect(map.setZoomAndCenter).toHaveBeenCalledWith(12, [116.3974, 39.9093])
  unmount()
  expect(map.destroy).toHaveBeenCalledOnce()
})

it('reports a map configuration failure and allows trying again', async () => {
  const request = vi.fn().mockResolvedValue(Response.json({ message: 'The map is not configured.' }, { status: 503 }))
  vi.stubGlobal('fetch', request)
  render(<PlannerMapPreview />)
  expect(await screen.findByRole('alert')).toHaveTextContent('The map is not configured.')
  fireEvent.click(screen.getByRole('button', { name: 'Retry map' }))
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2))
})
