import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AccountProfileCard } from './AccountProfileCard'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function usernameProfileRequest(result: Response) {
  return vi.fn(async (url: string) => url === '/api/profile'
    ? Response.json({
      username: 'Traveler',
      avatarUrl: null,
      stats: { footprints: 4, guides: 0, posts: 0, followers: 0, following: 0, likesGiven: 0, likesReceived: 0 },
    })
    : result)
}

it('saves a trimmed username and updates the account name without leaving the profile card', async () => {
  const updatedUser = { id: 17, username: 'Ridge.Walk-1' }
  const fetchProfile = usernameProfileRequest(Response.json(updatedUser))
  vi.stubGlobal('fetch', fetchProfile)
  const onUsernameChange = vi.fn()
  const { container } = render(<AccountProfileCard username="Traveler" anchor={null} onAvatarChange={vi.fn()}
    onUsernameChange={onUsernameChange} onDismiss={vi.fn()} />)

  const stats = container.querySelector('dl')
  expect(stats).toHaveAttribute('aria-hidden', 'true')
  await waitFor(() => expect(screen.getByRole('button', { name: 'Change username' })).toBeEnabled())
  expect(container.querySelector('dl')).toBe(stats)
  expect(stats).not.toHaveAttribute('aria-hidden')
  fireEvent.click(screen.getByRole('button', { name: 'Change username' }))
  const input = screen.getByRole('textbox', { name: 'Username' })
  expect(input).toHaveFocus()
  expect(input).toHaveValue('Traveler')
  fireEvent.change(input, { target: { value: '  Ridge.Walk-1  ' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save username' }))

  expect(await screen.findByRole('heading', { name: updatedUser.username })).toBeVisible()
  expect(screen.getByRole('dialog', { name: 'Personal profile' })).toBeVisible()
  expect(screen.getByText('Footprints')).toBeVisible()
  expect(fetchProfile).toHaveBeenCalledWith('/api/profile/username', expect.objectContaining({
    method: 'PUT', credentials: 'same-origin', body: JSON.stringify({ username: updatedUser.username }),
  }))
  expect(onUsernameChange).toHaveBeenCalledWith(updatedUser)
})

it('shows the duplicate username error and lets Escape cancel editing without closing the card', async () => {
  vi.stubGlobal('fetch', usernameProfileRequest(Response.json({ message: 'Username is already taken' }, { status: 409 })))
  const onUsernameChange = vi.fn()
  const onDismiss = vi.fn()
  render(<AccountProfileCard username="Traveler" anchor={null} onAvatarChange={vi.fn()}
    onUsernameChange={onUsernameChange} onDismiss={onDismiss} />)

  await waitFor(() => expect(screen.getByRole('button', { name: 'Change username' })).toBeEnabled())
  fireEvent.click(screen.getByRole('button', { name: 'Change username' }))
  const input = screen.getByRole('textbox', { name: 'Username' })
  fireEvent.change(input, { target: { value: 'Walker' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save username' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('Username is already taken')
  expect(screen.getByRole('heading', { name: 'Traveler' })).toBeVisible()
  expect(input).toHaveValue('Walker')
  expect(onUsernameChange).not.toHaveBeenCalled()
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(screen.queryByRole('textbox', { name: 'Username' })).not.toBeInTheDocument()
  expect(onDismiss).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: 'Change username' })).toHaveFocus()
})

it('crops a selected image and saves the new avatar through the signed-in account', async () => {
  // A 2×1 RGB PNG exercises horizontal cropping.
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGOQM3SSN3IGAAO8ASZ64VO2AAAAAElFTkSuQmCC'
  const selectedFile = new File([Uint8Array.from(atob(png), char => char.charCodeAt(0))], 'avatar.png', {
    type: 'image/png',
  })
  const encodedJpeg = new Blob([new Uint8Array([255, 216, 255, 217])], { type: 'image/jpeg' })
  const sourceUrl = 'blob:profile-avatar'
  const savedUrl = '/api/profile/avatar?v=2'

  const createObjectURL = vi.fn(() => sourceUrl)
  const revokeObjectURL = vi.fn()
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = createObjectURL
    static revokeObjectURL = revokeObjectURL
  })
  const decodedImage = document.createElement('img')
  Object.defineProperties(decodedImage, {
    decode: { value: vi.fn().mockResolvedValue(undefined) },
    naturalWidth: { value: 2 },
    naturalHeight: { value: 1 },
  })
  vi.stubGlobal('Image', function Image() { return decodedImage })
  const drawImage = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    fillRect: vi.fn(), drawImage,
  } as unknown as CanvasRenderingContext2D)
  let size: number[] | undefined
  const toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement, callback: BlobCallback,
  ) {
    size = [this.width, this.height]
    callback(encodedJpeg)
  })

  const fetchProfile = vi.fn(async (url: string) => url === '/api/profile'
    ? Response.json({
      username: 'Traveler',
      avatarUrl: null,
      stats: { footprints: 0, guides: 0, posts: 0, followers: 0, following: 0, likesGiven: 0, likesReceived: 0 },
    })
    : Response.json({ avatarUrl: savedUrl }))
  vi.stubGlobal('fetch', fetchProfile)
  const onAvatarChange = vi.fn()
  const card = render(<AccountProfileCard username="Traveler" anchor={null}
    onAvatarChange={onAvatarChange} onDismiss={vi.fn()} />)

  await waitFor(() => expect(screen.getByRole('button', { name: 'Change avatar' })).toBeEnabled())
  const fileInput = card.container.querySelector<HTMLInputElement>('input[type=file]')!
  const openPicker = vi.spyOn(fileInput, 'click')
  fireEvent.click(screen.getByRole('button', { name: 'Change avatar' }))
  expect(openPicker).toHaveBeenCalledOnce()
  fireEvent.change(fileInput, { target: { files: [selectedFile] } })

  expect(await screen.findByText('Avatar updated.')).toBeVisible()
  expect(createObjectURL).toHaveBeenCalledWith(selectedFile)
  expect(drawImage).toHaveBeenCalledWith(decodedImage, .5, 0, 1, 1, 0, 0, 320, 320)
  expect(size).toEqual([320, 320])
  expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', expect.any(Number))
  expect(revokeObjectURL).toHaveBeenCalledWith(sourceUrl)
  expect(fetchProfile).toHaveBeenCalledWith('/api/profile/avatar', expect.objectContaining({
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'image/jpeg', 'X-Elsewhere-Request': '1' },
    body: encodedJpeg,
  }))
  expect(screen.getByAltText('')).toHaveAttribute('src', savedUrl)
  expect(onAvatarChange).toHaveBeenLastCalledWith(savedUrl)
})
