import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import * as cardEntrance from '../transition/animateCardEntrance'
import { CommunityPage } from './CommunityPage'

const firstId = '64f0edc4-8959-46f4-90e0-4c423169d3fc'
const secondId = '6074a5ac-df26-40de-a34f-ab3cd41d1936'
const post = (id: string, title: string) => ({
  id, title, ownerId: 2, author: 'Writer', body: 'From the museum', city: 'Hefei',
  province: 'Anhui', photos: [], publishedAt: '2026-11-29T10:00:00Z', liked: false, likeCount: 0,
})

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
  window.history.replaceState(null, '', window.location.pathname)
})

it('loads an editorial post returned by Search AI from the server when it is outside the current feed', async () => {
  const result = { ...post('ne-temple-heaven', 'A day at the museum'), ownerId: 91, publishedAt: null,
    editorial: { subject: 'Temple of Heaven', authorId: 'sample:writer' } }
  const fetch = vi.fn(async (path: string) => {
    if (path === '/api/assistant/chat') return Response.json({ answer: 'Found one editorial post.', search: {
      communityStatus: 'found', publishedStatus: 'empty', webStatus: 'not_requested', modelStatus: 'not_requested', sources: [],
      posts: [{ id: result.id, source: 'editorial', title: result.title, author: result.author,
        location: result.city, excerpt: result.body }],
    } })
    if (path === `/api/community/posts/${result.id}`) return Response.json(result)
    if (path.startsWith('/api/community/posts?')) return Response.json({ posts: [], nextCursor: null })
    return Response.json([])
  })
  vi.stubGlobal('fetch', fetch)
  render(<CommunityPage ownerId={1} username="Reader" persistent />)
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  fireEvent.click(screen.getByRole('button', { name: 'AI assistant' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), { target: { value: 'Any museum posts?' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  const recommendation = await screen.findByRole('button', { name: /A day at the museum/ })
  expect(screen.getByText('Found one editorial post.')).toBeVisible()
  expect(screen.queryByText(/no matching.*posts/i)).not.toBeInTheDocument()
  fireEvent.click(recommendation)
  expect(await screen.findByRole('dialog', { name: result.title })).toBeVisible()
  expect(fetch).toHaveBeenCalledWith(`/api/community/posts/${result.id}`, expect.anything())
  fireEvent.click(screen.getByRole('button', { name: "View Writer's profile" }))
  await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/community/editorial/authors/sample%3Awriter/posts', expect.anything()))
})

it('shows a small GPU outage notice and keeps retrieved posts available', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/assistant/chat') return Response.json({ answer: 'Found a related post.', search: {
      communityStatus: 'found', publishedStatus: 'empty', webStatus: 'not_requested', modelStatus: 'offline', sources: [],
      posts: [{ id: firstId, source: 'editorial', title: 'Museum notes', author: 'Writer', location: 'Hefei', excerpt: 'Notes' }],
    } })
    return Response.json({ posts: [], nextCursor: null })
  }))
  render(<CommunityPage ownerId={1} username="Reader" persistent />)
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  fireEvent.click(screen.getByRole('button', { name: 'AI assistant' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), { target: { value: 'Tell me about museums in Hefei.' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  const notice = await screen.findByText(/GPU 实例未开机/)
  expect(notice).toHaveAttribute('role', 'status')
  expect(screen.getByRole('button', { name: /Museum notes/ })).toBeVisible()
})

it('keeps each set of recommendations under its own answer across follow-ups', async () => {
  const result = (id: string, city: string, title: string) => Response.json({
    answer: `${city}的旅行建议 [P1]。`,
    search: {
      communityStatus: 'found', publishedStatus: 'empty', webStatus: 'not_requested', modelStatus: 'ok', sources: [],
      posts: [{ id, source: 'editorial', title, author: 'Writer', location: city, excerpt: 'Travel notes' }],
    },
  })
  const replies = [result('ne-temple-heaven', '北京', '北京天坛'), result('sw-xianwall', '西安', '西安城墙'),
    Response.json({ message: 'Try again shortly.' }, { status: 503 })]
  vi.stubGlobal('fetch', vi.fn(async (path: string) => path === '/api/assistant/chat'
    ? replies.shift() : Response.json({ posts: [], nextCursor: null })))

  render(<CommunityPage ownerId={1} username="Reader" persistent />)
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  fireEvent.click(screen.getByRole('button', { name: 'AI assistant' }))
  const ask = (question: string) => {
    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), { target: { value: question } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  }

  ask('北京的帖子推荐一下')
  const beijing = await screen.findByRole('button', { name: /北京天坛/ })
  ask('西安的呢，根据这些帖子你有什么建议吗')
  expect(beijing).toBeVisible()
  const xian = await screen.findByRole('button', { name: /西安城墙/ })
  const beijingReply = screen.getByText('北京的旅行建议 [P1]。').closest<HTMLElement>('[data-role="assistant"]')!
  const xianReply = screen.getByText('西安的旅行建议 [P1]。').closest<HTMLElement>('[data-role="assistant"]')!
  expect(within(beijingReply).getByRole('button', { name: /\[P1\].*北京天坛/ })).toBe(beijing)
  expect(within(xianReply).getByRole('button', { name: /\[P1\].*西安城墙/ })).toBe(xian)
  expect(beijingReply).not.toContainElement(xian)
  expect(xianReply).not.toContainElement(beijing)

  ask('这些帖子还有什么建议？')
  expect(await screen.findByRole('alert')).toHaveTextContent('Try again shortly.')
  expect(beijing).toBeVisible()
  expect(xian).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'New Chat' }))
  expect(screen.queryByRole('heading', { name: 'Related posts' })).not.toBeInTheDocument()
})

it('uses server cursors for editorial posts and cycles back to the beginning on refresh', async () => {
  const editorial = (number: number) => ({ ...post(`ne-trip-${number}`, `Trip ${number}`), ownerId: null, publishedAt: null })
  let feedRequests = 0
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (!path.startsWith('/api/community/posts?')) return Response.json([])
    feedRequests++
    const after = new URL(path, 'http://localhost').searchParams.get('after')
    if (after === 'ne-trip-2') return Response.json({ posts: [editorial(3), editorial(4)], nextCursor: 'ne-trip-4' })
    if (after === 'ne-trip-4') return Response.json({ posts: [editorial(5)], nextCursor: null })
    return Response.json({ posts: [post(firstId, 'Original server post'), editorial(1), editorial(2)], nextCursor: 'ne-trip-2' })
  }))

  render(<CommunityPage ownerId={1} username="Reader" persistent />)
  expect(await screen.findByRole('button', { name: 'Read Original server post' })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Show more posts' }))
  expect(await screen.findByRole('button', { name: 'Read Trip 4' })).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Read Trip 5' })).not.toBeInTheDocument()

  const scroll = screen.getByRole('region', { name: 'Posts' })
  const refresh = screen.getByRole('button', { name: 'Refresh posts' })
  scroll.scrollTop = 800
  fireEvent.click(refresh)
  expect(refresh).toBeDisabled()
  expect(refresh).toHaveAttribute('aria-busy', 'true')
  expect(await screen.findByRole('button', { name: 'Read Trip 5' })).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Read Trip 1' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Show more posts' })).not.toBeInTheDocument()
  expect(scroll.scrollTop).toBe(0)

  fireEvent.click(refresh)
  expect(await screen.findByRole('button', { name: 'Read Trip 1' })).toBeVisible()
  await waitFor(() => expect(refresh).toBeEnabled())
  expect(feedRequests).toBe(4)
})

it('animates Community and My posts cards when their first server page arrives', async () => {
  const mine = { ...post(secondId, 'My travel note'), ownerId: 1 }
  const next = { ...mine, id: 'f619d8a7-cfc7-4576-ae71-3c853d4dd6b0', title: 'My older travel note' }
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    const url = new URL(path, 'http://localhost')
    if (url.pathname !== '/api/community/posts') return Response.json([])
    if (url.searchParams.get('section') !== 'mine') {
      return Response.json({ posts: [post(firstId, 'From the feed')], nextCursor: null })
    }
    return Response.json(url.searchParams.has('after')
      ? { posts: [next], nextCursor: null }
      : { posts: [mine], nextCursor: mine.id })
  }))
  const animate = vi.spyOn(cardEntrance, 'animateCardEntrance')
  try {
    render(<CommunityPage ownerId={1} username="Reader" persistent />)
    const first = await screen.findByRole('button', { name: 'Read From the feed' })
    expect(animate).toHaveBeenCalledTimes(1)
    expect(animate).toHaveBeenLastCalledWith(first.closest('.community-post-grid'))

    fireEvent.click(screen.getByRole('button', { name: 'My posts' }))
    const own = await screen.findByRole('button', { name: 'Read My travel note' })
    expect(animate).toHaveBeenCalledTimes(2)
    expect(animate).toHaveBeenLastCalledWith(own.closest('.community-post-grid'))

    fireEvent.click(screen.getByRole('button', { name: 'Show more posts' }))
    expect(await screen.findByRole('button', { name: 'Read My older travel note' })).toBeVisible()
    expect(animate).toHaveBeenCalledTimes(2)
  } finally {
    animate.mockRestore()
  }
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

it('migrates legacy editorial activity before reading the feed and saves new likes on the server', async () => {
  const editorial = { ...post('ne-summer-palace', 'Summer Palace'), ownerId: null, publishedAt: null }
  const contact = { id: 'sample:阿榆', name: '阿榆', initials: '阿' }
  window.localStorage.setItem('elsewhere:community:social:v1:1', JSON.stringify({ following: [contact], comments: {} }))
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/community/editorial/browser-import' || (path.endsWith('/like') && init?.method === 'PUT')) {
      return new Response(null, { status: 204 })
    }
    if (path.startsWith('/api/community/posts?')) return Response.json({ posts: [editorial], nextCursor: null })
    return Response.json([])
  })
  vi.stubGlobal('fetch', fetch)

  render(<CommunityPage ownerId={1} username="Reader" persistent />)
  const like = await screen.findByRole('button', { name: 'Like Summer Palace' })
  const migrated = fetch.mock.calls.findIndex(([path]) => path.endsWith('/browser-import'))
  const fetchedFeed = fetch.mock.calls.findIndex(([path]) => path.startsWith('/api/community/posts?'))
  expect(migrated).toBeGreaterThanOrEqual(0)
  expect(migrated).toBeLessThan(fetchedFeed)
  expect(JSON.parse(String(fetch.mock.calls[migrated][1]?.body))).toMatchObject({ ownerId: 1, followedIds: [contact.id] })
  fireEvent.click(like)
  await waitFor(() => expect(like).toHaveAttribute('aria-pressed', 'true'))
  expect(fetch).toHaveBeenCalledWith('/api/community/posts/ne-summer-palace/like', expect.objectContaining({ method: 'PUT' }))
})

it('opens live chat from a promoted editorial author profile', async () => {
  const editorial = { ...post('ne-summer-palace', 'Summer Palace'), ownerId: 91, publishedAt: null,
    editorial: { subject: 'Summer Palace', authorId: 'sample:writer', accountEnabled: true } }
  const fetch = vi.fn(async (path: string) => {
    if (path.startsWith('/api/community/posts?')) return Response.json({ posts: [editorial], nextCursor: null })
    if (path === '/api/community/posts/ne-summer-palace') return Response.json(editorial)
    if (path.includes('/authors/')) return Response.json([editorial])
    if (path.endsWith('/91/messages')) return Response.json({ messages: [], hasMore: false })
    if (path.endsWith('/91/presence')) return Response.json({ status: 'offline' })
    return Response.json([])
  })
  vi.stubGlobal('fetch', fetch)
  render(<CommunityPage ownerId={1} username="Reader" persistent />)
  fireEvent.click(await screen.findByRole('button', { name: 'Read Summer Palace' }))
  fireEvent.click(await screen.findByRole('button', { name: "View Writer's profile" }))
  fireEvent.click(await screen.findByRole('button', { name: 'Message' }))
  await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/community/direct/91/messages', expect.anything()))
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
