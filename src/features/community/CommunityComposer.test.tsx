import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { guideRepository, type Guide } from '../guides/guidesData'
import { CommunityComposer } from './CommunityComposer'
import type { CommunityDraft } from './communityData'

function setup(draft: CommunityDraft) {
  const anchor = document.createElement('button')
  document.body.append(anchor)
  const saveDraft = vi.fn(async () => undefined)
  const publish = vi.fn(async () => undefined)
  render(<CommunityComposer ownerId={12} anchor={anchor} draft={draft} onDismiss={() => {}}
    onSaveDraft={saveDraft} onPublish={publish} />)

  return { editor: within(screen.getByRole('dialog', { name: 'Edit draft' })), saveDraft, publish }
}

const olderDraft: CommunityDraft = {
  id: 'older-post', updatedAt: '2026-11-12T08:00:00Z', title: 'Along the canal',
  body: 'A short walk along the water.', city: 'Xitang', province: 'Zhejiang', photos: [],
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('keeps a custom city on an older draft and resets city choices when its province changes', async () => {
  const { editor, saveDraft } = setup(olderDraft)
  const province = editor.getByRole('combobox', { name: 'Province' })
  const city = editor.getByRole('combobox', { name: 'City' })
  expect(editor.getByRole('textbox', { name: 'City name' })).toHaveValue('Xitang')
  expect(within(city).getByRole('option', { name: 'Hangzhou' })).toBeInTheDocument()

  fireEvent.change(province, { target: { value: 'Beijing' } })
  expect(city).toHaveValue('')
  expect(within(city).queryByRole('option', { name: 'Hangzhou' })).not.toBeInTheDocument()
  expect(editor.queryByRole('textbox', { name: 'City name' })).not.toBeInTheDocument()

  fireEvent.change(city, { target: { value: 'Dongcheng' } })
  await act(async () => {
    fireEvent.click(editor.getByRole('button', { name: 'Save draft' }))
  })
  expect(saveDraft).toHaveBeenCalledWith(expect.objectContaining({ province: 'Beijing', city: 'Dongcheng' }), olderDraft.id)
})

it('restores a legacy share preview with its guide’s actual stop, times, tips and photo', async () => {
  const guide: Guide = {
    id: 'old-guide', title: 'Along the canal', place: 'Xitang', city: 'Xitang', province: 'Zhejiang',
    body: '', cover: '/canal-cover.jpg', photos: [], status: 'published', itinerary: [
      { id: 'day-1', stops: [
        { id: 'stop-1', start: '08:30', end: '09:45', place: 'Stone bridge',
          notes: 'Follow the shaded path.', tips: 'Bring a light jacket.', photos: ['/bridge.jpg'] },
      ] },
    ],
  }
  vi.spyOn(guideRepository, 'list').mockResolvedValue([guide])
  const { editor, publish } = setup({
    ...olderDraft,
    body: 'My caption',
    attachment: {
      id: guide.id, kind: 'guide', title: guide.title, city: guide.city ?? '', province: guide.province,
      body: 'Old itinerary in plain text.', photos: [{ src: '/bridge.jpg', alt: 'Original flattened photo' }],
    },
  })

  const preview = within(editor.getByRole('region', { name: 'Share preview' }))
  const itinerary = within(await preview.findByRole('region', { name: 'Itinerary' }))
  expect(itinerary.getByRole('heading', { name: 'Day 1' })).toBeVisible()
  expect(itinerary.getByRole('heading', { name: 'Stone bridge' })).toBeVisible()
  expect(itinerary.getByText('08:30')).toHaveAttribute('datetime', '08:30')
  expect(itinerary.getByText('09:45')).toHaveAttribute('datetime', '09:45')
  expect(itinerary.getByText('Follow the shaded path.')).toBeVisible()
  expect(itinerary.getByText('Bring a light jacket.')).toBeVisible()
  expect(itinerary.getByRole('img', { name: 'Photo 1 from Stone bridge' })).toHaveAttribute('src', '/bridge.jpg')
  expect(preview.queryByText('Old itinerary in plain text.')).not.toBeInTheDocument()

  await act(async () => {
    fireEvent.click(editor.getByRole('button', { name: 'Publish' }))
  })
  expect(publish).toHaveBeenCalledWith(expect.objectContaining({
    body: 'My caption',
    attachment: expect.objectContaining({ itinerary: guide.itinerary, photos: [{ src: '/canal-cover.jpg', alt: guide.title }] }),
  }), olderDraft.id)
})

it('offers bundled Footprints in the share editor without calling a server', async () => {
  const fetch = vi.fn(async () => { throw new Error('No server for this demo') })
  vi.stubGlobal('fetch', fetch)
  vi.spyOn(guideRepository, 'list').mockResolvedValue([])
  const { editor } = setup({
    ...olderDraft,
    attachment: { id: 'seed:12:Beijing', kind: 'footprint', title: 'Beijing', city: '', province: 'Beijing', body: '', photos: [] },
  })

  const footprint = editor.getByRole('combobox', { name: /^Footprint$/ })
  expect(await within(footprint).findByRole('option', { name: /Anhui/ })).toBeInTheDocument()
  fireEvent.change(footprint, { target: { value: 'seed:12:Anhui' } })
  const preview = within(editor.getByRole('region', { name: 'Share preview' }))
  expect(preview.getByRole('img', { name: 'Anhui' }).getAttribute('src')).toContain('/images/')
  expect(fetch).not.toHaveBeenCalled()
})
