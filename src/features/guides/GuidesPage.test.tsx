import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { animateCardEntrance } from '../transition/animateCardEntrance'
import { GuidesPage } from './GuidesPage'
import { serverGuides } from './guidesApi'
import { sampleGuides } from './guideSamples'
import type { Guide, GuideDraft } from './guidesData'

it('shows an empty account without flashing the former sample guides while loading', async () => {
  let finish!: (response: Response) => void
  const request = new Promise<Response>(resolve => { finish = resolve })
  vi.stubGlobal('fetch', vi.fn(() => request))
  try {
    render(<GuidesPage ownerId={2} repository={serverGuides} />)
    expect(screen.queryByText('The Lakes of Xicheng')).not.toBeInTheDocument()
    await act(async () => { finish(Response.json([])) })
    expect(await screen.findByText('No guides yet.')).toBeVisible()
    expect(screen.queryByText('The Lakes of Xicheng')).not.toBeInTheDocument()
  } finally {
    vi.unstubAllGlobals()
  }
})

it('staggers card entrances within the shared delay cap and honors reduced motion', () => {
  const cancel = vi.fn()
  const animate = vi.fn((_frames: Keyframe[], _timing: KeyframeAnimationOptions) => ({ cancel }))
  const grid = document.createElement('ul')
  const media = { matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }
  vi.stubGlobal('matchMedia', vi.fn(() => media))

  for (let index = 0; index < 10; index++) {
    const card = document.createElement('li')
    Object.defineProperty(card, 'animate', { value: animate })
    grid.append(card)
  }

  try {
    const cleanup = animateCardEntrance(grid)
    const timings = animate.mock.calls.map(([, timing]) => timing)
    expect(timings).toHaveLength(10)
    expect(timings[0]).toMatchObject({ delay: 0, duration: 360 })
    expect(timings[1].delay).toBeCloseTo(480 / 9)
    expect(timings.at(-1)?.delay).toBeCloseTo(480)
    cleanup?.()
    expect(cancel).toHaveBeenCalledTimes(10)
    expect(media.removeEventListener).toHaveBeenCalledWith('change', media.addEventListener.mock.calls[0][1])

    media.matches = true
    expect(animateCardEntrance(grid)).toBeUndefined()
    expect(animate).toHaveBeenCalledTimes(10)
  } finally {
    vi.unstubAllGlobals()
  }
})

it('keeps a planner draft saved while the initial guides list is still loading', async () => {
  const initialDraft: GuideDraft = {
    title: 'A new weekend plan', province: 'Beijing', city: 'Beijing', place: 'Beijing',
    body: 'Day 1\nWalk around the old city.', photos: [], status: 'draft',
  }
  let finishList!: (guides: Guide[]) => void
  const initialList = new Promise<Guide[]>(resolve => { finishList = resolve })
  const repository = {
    list: () => initialList,
    save: async (_ownerId: number, draft: GuideDraft) => ({ ...draft, id: 'planned-weekend' }),
  }
  render(<GuidesPage ownerId={1} repository={repository} initialDraft={initialDraft} />)

  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save draft' })) })
  await act(async () => { finishList(sampleGuides) })

  const drafts = within(await screen.findByRole('list', { name: 'Saved drafts' }))
  expect(drafts.getByRole('button', { name: 'Edit draft: A new weekend plan' })).toBeVisible()
})

it('shows the selected guide’s route in place of the library and restores the filtered list', async () => {
  const repository = {
    list: async () => sampleGuides,
    save: async (_ownerId: number, draft: GuideDraft) => ({ ...draft, id: 'saved-guide' }),
  }
  render(<GuidesPage ownerId={1} repository={repository} />)

  const guideName = 'West Lake on Foot'
  const guideCard = await screen.findByRole('button', { name: `Read guide: ${guideName}` })
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'West Lake' } })
  fireEvent.click(guideCard)
  const reader = within(screen.getByRole('region', { name: 'Guide details' }))
  const mapButton = reader.getByRole('button', { name: 'Map' })
  fireEvent.click(mapButton)

  expect(mapButton).toHaveAttribute('aria-pressed', 'true')
  expect(screen.queryByRole('heading', { name: 'Travel guides' })).not.toBeInTheDocument()
  expect(reader.getByRole('heading', { name: guideName })).toBeVisible()
  const map = within(screen.getByRole('region', { name: 'Route map' }))
  const stops = within(map.getByRole('list', { name: 'Route stops' }))
  expect(stops.getAllByRole('listitem')).toHaveLength(4)
  const causeway = stops.getByRole('button', { name: /Broken Bridge and Bai Causeway/ })
  fireEvent.click(causeway)
  expect(causeway).toHaveAttribute('aria-pressed', 'true')
  expect(map.getByRole('button', { name: 'Stop 2: Broken Bridge and Bai Causeway' })).toHaveAttribute('aria-pressed', 'true')

  fireEvent.click(map.getByRole('button', { name: 'Back to guides' }))
  expect(mapButton).toHaveAttribute('aria-pressed', 'false')
  expect(screen.getByRole('searchbox')).toHaveValue('West Lake')
  expect(screen.getByRole('button', { name: `Read guide: ${guideName}` })).toHaveAttribute('aria-pressed', 'true')
})

it('keeps an unfinished guide in drafts until its itinerary is ready to publish', async () => {
  const title = 'A morning walk above the city'
  const publishedCard = `Read guide: ${title}`
  const repository = {
    list: vi.fn(async (_ownerId: number) => sampleGuides),
    save: vi.fn(async (_ownerId: number, draft: GuideDraft, id = 'saved-guide') => ({ ...draft, id })),
  }
  render(<GuidesPage ownerId={1} repository={repository} />)

  const addGuide = screen.getByRole('button', { name: 'Add guide' })
  await waitFor(() => expect(addGuide).toBeEnabled())
  expect(repository.list).toHaveBeenCalledWith(1)
  fireEvent.click(addGuide)

  const editor = within(screen.getByRole('dialog', { name: 'Add a guide' }))
  fireEvent.change(editor.getByRole('textbox', { name: 'Title' }), { target: { value: title } })
  fireEvent.change(editor.getByRole('combobox', { name: 'Province' }), { target: { value: 'Beijing' } })
  fireEvent.change(editor.getByRole('combobox', { name: 'City' }), { target: { value: 'Dongcheng' } })
  fireEvent.change(editor.getByRole('textbox', { name: /^Tags/ }), { target: { value: 'Walking, Viewpoints' } })
  fireEvent.change(editor.getByLabelText('Place'), { target: { value: 'Jingshan Park' } })
  fireEvent.change(editor.getByLabelText('Start'), { target: { value: '08:30' } })
  fireEvent.change(editor.getByLabelText('End'), { target: { value: '08:00' } })
  await act(async () => {
    fireEvent.click(editor.getByRole('button', { name: 'Save draft' }))
  })

  const drafts = within(await screen.findByRole('list', { name: 'Saved drafts' }))
  expect(screen.queryByRole('button', { name: publishedCard })).not.toBeInTheDocument()
  fireEvent.click(drafts.getByRole('button', { name: /a morning walk above the city/i }))

  const reopened = within(screen.getByRole('dialog', { name: 'Edit guide' }))
  expect(reopened.getByRole('textbox', { name: 'Title' })).toHaveValue(title)
  expect(reopened.getByLabelText('Place')).toHaveValue('Jingshan Park')
  expect(reopened.getByLabelText('Start')).toHaveValue('08:30')
  const publish = reopened.getByRole('button', { name: 'Publish' })
  const end = reopened.getByLabelText('End')
  expect(end).toHaveValue('08:00')
  fireEvent.click(publish)
  expect(reopened.getByRole('alert')).toHaveTextContent(/the end time must be later than the start/i)
  expect(end).toHaveFocus()

  fireEvent.change(end, { target: { value: '10:00' } })
  fireEvent.change(reopened.getByLabelText('Tips'), { target: { value: 'Bring a light jacket.' } })
  await act(async () => {
    fireEvent.click(publish)
  })

  expect(await screen.findByRole('button', { name: publishedCard })).toHaveAttribute('aria-pressed', 'true')
  expect(repository.save).toHaveBeenNthCalledWith(1, 1, expect.objectContaining({ status: 'draft' }), undefined)
  expect(repository.save).toHaveBeenNthCalledWith(2, 1, expect.objectContaining({ status: 'published' }), 'saved-guide')
  expect(screen.queryByRole('button', { name: 'Drafts (1)' })).not.toBeInTheDocument()
  const reader = within(screen.getByRole('region', { name: 'Guide details' }))
  const itinerary = within(reader.getByRole('region', { name: 'Itinerary' }))
  expect(itinerary.getByRole('heading', { name: 'Day 1' })).toBeVisible()
  expect(itinerary.getByRole('heading', { name: 'Jingshan Park' })).toBeVisible()
  expect(itinerary.getByText('08:30')).toHaveAttribute('datetime', '08:30')
  expect(itinerary.getByText('10:00')).toHaveAttribute('datetime', '10:00')
  expect(itinerary.getByText('Bring a light jacket.')).toBeVisible()
  const tags = within(reader.getByRole('list', { name: 'Tags' }))
  expect(tags.getByText('Walking')).toBeVisible()
  expect(tags.getByText('Viewpoints')).toBeVisible()
})
