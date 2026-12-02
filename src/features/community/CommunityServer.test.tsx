import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { CommunityPage } from './CommunityPage'
import type { CommunityPost } from './communityData'

const { editorialFixtures } = vi.hoisted(() => ({ editorialFixtures: [] as CommunityPost[] }))
vi.mock('./editorialPosts', () => ({ editorialPosts: editorialFixtures }))

const firstId = '64f0edc4-8959-46f4-90e0-4c423169d3fc'
const secondId = '6074a5ac-df26-40de-a34f-ab3cd41d1936'
const post = (id: string, title: string) => ({
  id, title, ownerId: 2, author: 'Writer', body: 'From the museum', city: 'Hefei',
  province: 'Anhui', photos: [], publishedAt: '2026-11-29T10:00:00Z', liked: false, likeCount: 0,
})

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
  editorialFixtures.length = 0
})

it('refreshes the server feed and advances past the bundled posts already shown', async () => {
  for (let number = 1; number <= 55; number++) {
    editorialFixtures.push({ id: `trip-${number}`, ownerId: null, author: 'Elsewhere', title: `Trip ${number}`,
      body: '', city: '', province: '', photos: [], publishedAt: '', likeCount: 0 })
  }
  let feedRequests = 0
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (!path.startsWith('/api/community/posts?')) return Response.json([])
    feedRequests++
    return Response.json({ posts: [feedRequests === 1 ? post(firstId, 'Original server post')
      : post(secondId, 'Updated server post')], nextCursor: null })
  }))

  render(<CommunityPage ownerId={1} username="Reader" persistent />)
  expect(await screen.findByRole('button', { name: 'Read Original server post' })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Show more posts' }))
  expect(screen.getByRole('button', { name: 'Read Trip 48' })).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Read Trip 49' })).not.toBeInTheDocument()

  const scroll = screen.getByRole('region', { name: 'Posts' })
  const refresh = screen.getByRole('button', { name: 'Refresh posts' })
  scroll.scrollTop = 800
  fireEvent.click(refresh)
  expect(refresh).toBeDisabled()
  expect(refresh).toHaveAttribute('aria-busy', 'true')
  expect(await screen.findByRole('button', { name: 'Read Updated server post' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Read Trip 49' })).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Read Trip 1' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Show more posts' })).not.toBeInTheDocument()
  expect(scroll.scrollTop).toBe(0)

  fireEvent.click(refresh)
  expect(await screen.findByRole('button', { name: 'Read Trip 1' })).toBeVisible()
  await waitFor(() => expect(refresh).toBeEnabled())
  expect(feedRequests).toBe(3)
})

it('uses the server feed for search and carries the cursor into the next request', async () => {
  const first = post(firstId, 'Morning at the museum')
  const second = post(secondId, 'Museum and gardens')
  const fetch = vi.fn(async (path: string) => {
    const url = new URL(path, 'http://localhost')
    if (url.pathname !== '/api/community/posts') return new Response('[]')
    if (url.searchParams.get('after') === firstId) return Response.json({ posts: [second], nextCursor: null })
    if (url.searchParams.get('q') === 'museum') return Response.json({ posts: [first], nextCursor: firstId })
    return Response.json({ posts: [], nextCursor: null })
  })
  vi.stubGlobal('fetch', fetch)

  render(<CommunityPage ownerId={1} username="Reader" persistent />)
  fireEvent.click(screen.getByRole('button', { name: /^Search$/ }))
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'museum' } })
  expect(await screen.findByRole('button', { name: 'Read Morning at the museum' })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Show more posts' }))
  expect(await screen.findByRole('button', { name: 'Read Museum and gardens' })).toBeVisible()
  expect(fetch.mock.calls.some(([url]) => url.includes(`q=museum&after=${firstId}`))).toBe(true)
})

it('preserves a comment after a failed save and retries with the same request ID', async () => {
  const first = post(firstId, 'A museum post')
  const submitted: Array<{ id: string; body: string }> = []
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    if (path.includes('/comments') && init?.method === 'POST') {
      const request = JSON.parse(String(init.body))
      submitted.push(request)
      if (submitted.length === 1) return Response.json({ message: 'Try again shortly' }, { status: 503 })
      return Response.json({ ...request, ownerId: 1, author: 'Reader', createdAt: '2026-11-29T10:00:00Z' })
    }
    if (path.startsWith('/api/community/posts?')) return Response.json({ posts: [first], nextCursor: null })
    return new Response('[]')
  })
  vi.stubGlobal('fetch', fetch)

  render(<CommunityPage ownerId={1} username="Reader" persistent />)
  fireEvent.click(await screen.findByRole('button', { name: 'Read A museum post' }))
  const input = screen.getByRole('textbox', { name: 'Write a comment' })
  fireEvent.change(input, { target: { value: 'I will try this route.' } })
  const send = screen.getByRole('button', { name: 'Post comment' })
  await waitFor(() => expect(send).toBeEnabled())
  fireEvent.click(send)
  expect(await screen.findByText('Try again shortly')).toBeVisible()
  expect(input).toHaveValue('I will try this route.')
  fireEvent.click(send)
  expect(await screen.findByText('I will try this route.')).toBeVisible()
  expect(submitted).toHaveLength(2)
  expect(submitted[0]).toEqual(submitted[1])
  expect(input).toHaveValue('')
})
