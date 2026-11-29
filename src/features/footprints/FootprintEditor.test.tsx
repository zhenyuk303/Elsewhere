import { act, fireEvent, render, screen } from '@testing-library/react'
import { vi } from 'vitest'
import { FootprintEditor } from './FootprintEditor'
import type { Footprint } from './footprintsData'

const photo: Footprint = {
  id: 'photo-date-example', ownerId: 1,
  image: { src: '/photo.webp', thumbnailSrc: '/photo.webp' },
  province: 'Anhui', city: '', date: '2025-05-01', note: '', themes: [],
}

it.each(['2026-11-29', ''])('saves a calendar selection or optional empty date (%s)', async date => {
  const onSave = vi.fn().mockResolvedValue(undefined)
  render(<FootprintEditor photo={photo} onSave={onSave} onDismiss={() => undefined} />)
  const input = screen.getByLabelText<HTMLInputElement>('Photo date')
  const showPicker = vi.fn()
  Object.defineProperty(input, 'showPicker', { value: showPicker })

  expect(input).toHaveAttribute('type', 'date')
  expect(input).toHaveValue('2025-05-01')
  fireEvent.click(input)
  expect(showPicker).toHaveBeenCalledOnce()
  fireEvent.change(input, { target: { value: date } })
  await act(async () => {
    fireEvent.submit(input.closest('form')!)
  })

  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ date }), undefined)
})
