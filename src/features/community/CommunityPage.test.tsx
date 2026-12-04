import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import * as cardEntrance from '../transition/animateCardEntrance'
import { CommunityPage as Workspace } from './CommunityPage'
import type { ComponentProps } from 'react'
import { communityRepository, type CommunityLibrary, type CommunityPost } from './communityData'

const editorialFixtures: CommunityPost[] = []
function CommunityPage(props: ComponentProps<typeof Workspace>) {
  return <Workspace {...props} previewPosts={editorialFixtures} />
}

vi.mock('./communityData', async importOriginal => {
  const actual = await importOriginal<typeof import('./communityData')>()
  return {
    ...actual,
    communityRepository: {
      ...actual.communityRepository,
      async list(ownerId: number) {
        if (ownerId === 99) return { posts: [], drafts: [], likedIds: [] }
        const post = { id: 'lake-walk', ownerId, author: 'Travel Writer', title: 'A walk by the lake',
          publishedAt: '2026-02-01T10:00:00Z', likeCount: 0, body: '', city: '', province: '', photos: [] }
        const otherPost = { ...post, id: 'other-walk', ownerId: 21, author: 'Lin Yu', title: 'At the bend in Guilin' }
        return { posts: [post, otherPost], drafts: [], likedIds: [] }
      },
      async toggleLike() { return true },
    },
  }
})

afterEach(() => {
  window.localStorage.clear()
  editorialFixtures.length = 0
})

it('leaves the feed empty for an account without posts', async () => {
  render(<CommunityPage ownerId={99} username="Traveler" />)
  expect(await screen.findByText('No posts yet.')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Read / })).not.toBeInTheDocument()
})

it('keeps the Community heading for screen readers and removes the feed AI button', async () => {
  render(<CommunityPage ownerId={99} username="Traveler" />)
  await screen.findByText('No posts yet.')

  expect(screen.queryByRole('button', { name: 'AI assistant' })).not.toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Community', level: 1 })).toHaveClass('community-sr-only')
  expect(screen.getByRole('button', { name: 'Refresh posts' })).toBeEnabled()
})

it('shows the same avatar on an editorial author’s cards, post reader and profile', async () => {
  const post: CommunityPost = {
    id: 'first-note', ownerId: null, author: '阿榆', title: 'A walk through the garden',
    publishedAt: '', likeCount: 0, body: '', city: '北京', province: '北京', photos: [],
    editorial: { subject: 'Garden', avatar: '/images/avatars/avatar-01.webp' },
  }
  editorialFixtures.push(post, { ...post, id: 'second-note', title: 'A gate worth finding' })
  render(<CommunityPage ownerId={99} username="Traveler" />)

  const firstPost = await screen.findByRole('button', { name: `Read ${post.title}` })
  const avatar = '/images/avatars/avatar-01.webp'
  expect(within(firstPost).getByAltText('')).toHaveAttribute('src', avatar)
  expect(within(screen.getByRole('button', { name: 'Read A gate worth finding' })).getByAltText(''))
    .toHaveAttribute('src', avatar)

  fireEvent.click(firstPost)
  const reader = within(screen.getByRole('dialog', { name: post.title }))
  const author = reader.getByRole('button', { name: "View 阿榆's profile" })
  expect(within(author).getByAltText('')).toHaveAttribute('src', avatar)
  fireEvent.click(author)
  expect(within(screen.getByRole('dialog', { name: '阿榆' })).getByAltText('')).toHaveAttribute('src', avatar)
})

it('shows the saved avatar for a followed editorial contact', async () => {
  window.localStorage.setItem('elsewhere:community:social:v1:99', JSON.stringify({
    following: [{ id: 'sample:阿榆', name: '阿榆', initials: '阿', avatar: '/images/avatars/avatar-01.webp' }], comments: {},
  }))
  render(<CommunityPage ownerId={99} username="Traveler" />)

  fireEvent.click(screen.getByRole('button', { name: 'Messages' }))
  const conversations = within(screen.getByRole('region', { name: 'Conversations' }))
  const author = await conversations.findByRole('button', { name: /阿榆/ })
  const avatar = '/images/avatars/avatar-01.webp'
  expect(within(author).getByAltText('')).toHaveAttribute('src', avatar)
  expect(conversations.getAllByAltText('').every(image => image.getAttribute('src') === avatar)).toBe(true)
  expect(conversations.getByRole('button', { name: /Maya Chen/ })).toHaveTextContent('MC')
})

it('keeps the search query and results while opening, closing, and restarting the assistant', async () => {
  render(<CommunityPage ownerId={12} username="Travel Writer" />)
  await screen.findByRole('button', { name: 'Read A walk by the lake' })
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  const search = screen.getByRole('searchbox', { name: 'Search community posts' })
  fireEvent.change(search, { target: { value: 'Guilin' } })
  const results = screen.getByRole('region', { name: 'Search results' })
  results.scrollTop = 120

  const toggle = screen.getByRole('button', { name: 'AI assistant' })
  expect(toggle).toBeEnabled()
  fireEvent.click(toggle)
  const assistant = within(screen.getByRole('complementary', { name: 'AI Assistant' }))
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  expect(assistant.queryByRole('heading', { name: 'Related posts' })).not.toBeInTheDocument()
  const message = assistant.getByRole('textbox', { name: 'Message' })
  fireEvent.change(message, { target: { value: 'Find quiet riverside walks.' } })
  fireEvent.click(assistant.getByRole('button', { name: 'Send' }))
  expect(assistant.getByText('Find quiet riverside walks.')).toBeVisible()
  fireEvent.change(message, { target: { value: 'Also find cafés.' } })

  fireEvent.click(assistant.getByRole('button', { name: 'Close AI assistant' }))
  expect(screen.queryByRole('complementary', { name: 'AI Assistant' })).not.toBeInTheDocument()
  expect(toggle).toHaveFocus()
  expect(search).toHaveValue('Guilin')
  expect(within(results).getByRole('button', { name: 'Read At the bend in Guilin' })).toBeVisible()
  expect(results.scrollTop).toBe(120)

  fireEvent.click(toggle)
  const reopened = within(screen.getByRole('complementary', { name: 'AI Assistant' }))
  expect(reopened.getByText('Find quiet riverside walks.')).toBeVisible()
  expect(reopened.getByRole('textbox', { name: 'Message' })).toHaveValue('Also find cafés.')
  fireEvent.click(reopened.getByRole('button', { name: 'New Chat' }))
  expect(reopened.queryByText('Find quiet riverside walks.')).not.toBeInTheDocument()
  expect(reopened.getByRole('textbox', { name: 'Message' })).toHaveValue('')
  expect(search).toHaveValue('Guilin')
  expect(within(results).getByRole('button', { name: 'Read At the bend in Guilin' })).toBeVisible()
})

it('reloads the posts without clearing the visible feed and can retry after an error', async () => {
  const list = vi.spyOn(communityRepository, 'list')
  try {
    render(<CommunityPage ownerId={12} username="Travel Writer" />)
    const existing = await screen.findByRole('button', { name: 'Read A walk by the lake' })
    const refresh = screen.getByRole('button', { name: 'Refresh posts' })
    list.mockRejectedValueOnce(new Error('Storage unavailable'))
    fireEvent.click(refresh)
    expect(refresh).toBeDisabled()
    expect(existing).toBeVisible()
    expect(await screen.findByText('Could not refresh posts. Try again.')).toBeVisible()
    expect(refresh).toBeEnabled()

    const freshPost: CommunityPost = { id: 'new-entry', ownerId: 12, author: 'Travel Writer', title: 'A new trail',
      publishedAt: '2026-02-02T10:00:00Z', likeCount: 0, body: '', city: '', province: '', photos: [] }
    const updated: CommunityLibrary = { posts: [freshPost], drafts: [], likedIds: [] }
    list.mockResolvedValueOnce(updated)
    fireEvent.click(refresh)
    expect(await screen.findByRole('button', { name: 'Read A new trail' })).toBeVisible()
    expect(list).toHaveBeenCalledTimes(3)
    expect(list).toHaveBeenLastCalledWith(12)
  } finally {
    list.mockRestore()
  }
})

it('uses the refresh icon to reveal the next batch, then wraps after the last batch', async () => {
  for (let number = 1; number <= 55; number++) {
    editorialFixtures.push({ id: `batch-${number}`, ownerId: null, author: 'ELSEWHERE', title: `Trip ${number}`,
      publishedAt: '', likeCount: 0, body: '', city: '', province: '', photos: [] })
  }
  const animate = vi.spyOn(cardEntrance, 'animateCardEntrance')
  try {
    render(<CommunityPage ownerId={99} username="Traveler" />)
    expect(await screen.findByRole('button', { name: 'Read Trip 1' })).toBeVisible()
    const refresh = screen.getByRole('button', { name: 'Refresh posts' })
    expect(refresh).toHaveTextContent(/^$/)

    fireEvent.click(refresh)
    expect(await screen.findByRole('button', { name: 'Read Trip 25' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Read Trip 1' })).not.toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^Read Trip / })).toHaveLength(24)
    expect(screen.queryByText('Posts 25–48 of 55')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Show more posts' })).not.toBeInTheDocument()
    expect(animate).toHaveBeenCalledTimes(2)

    fireEvent.click(refresh)
    expect(await screen.findByRole('button', { name: 'Read Trip 49' })).toBeVisible()
    expect(screen.getAllByRole('button', { name: /^Read Trip / })).toHaveLength(7)

    fireEvent.click(refresh)
    expect(await screen.findByRole('button', { name: 'Read Trip 1' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Read Trip 49' })).not.toBeInTheDocument()
  } finally {
    animate.mockRestore()
  }
})

it('paginates editorial posts, searches all of them and keeps interactions local', async () => {
  for (let index = 1; index <= 30; index++) {
    editorialFixtures.push({ id: `editorial-${index}`, ownerId: null, author: index >= 29 ? '纸船同学' : '背包阿宁',
      title: `Travel note ${index}`, body: 'A quiet morning.\n\n#Travel', city: '杭州', province: '浙江',
      publishedAt: '', likeCount: 0, photos: index === 30 ? [
        { src: '/cover.webp', alt: 'Lake shore' }, { src: '/detail.webp', alt: 'Lakeside pavilion' },
      ] : [], editorial: { subject: `Destination ${index}` } })
  }
  render(<CommunityPage ownerId={99} username="Traveler" />)
  expect(await screen.findByRole('button', { name: 'Read Travel note 1' })).toBeVisible()
  expect(screen.queryByText('24 of 30 posts')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Read Travel note 30' })).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Photo credits' })).not.toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search community posts' }), { target: { value: 'Destination 30' } })
  fireEvent.click(screen.getByRole('button', { name: 'Read Travel note 30' }))
  const post = within(screen.getByRole('dialog', { name: 'Travel note 30' }))
  const gallery = post.getByRole('group', { name: 'Post photos' })
  const photos = within(gallery)
  expect(photos.getByRole('img', { name: 'Lake shore' })).toHaveAttribute('loading', 'eager')
  expect(photos.queryByRole('img', { name: 'Lakeside pavilion' })).not.toBeInTheDocument()
  expect(photos.getByRole('status')).toHaveAccessibleName('Photo 1 of 2')
  fireEvent.click(photos.getByRole('button', { name: 'Next photo' }))
  expect(photos.getByRole('img', { name: 'Lakeside pavilion' })).toBeInTheDocument()
  expect(photos.getByRole('status')).toHaveAccessibleName('Photo 2 of 2')
  fireEvent.keyDown(gallery, { key: 'ArrowLeft' })
  expect(photos.getByRole('img', { name: 'Lake shore' })).toBeInTheDocument()
  fireEvent.click(post.getByRole('button', { name: "View 纸船同学's profile" }))
  const author = within(screen.getByRole('dialog', { name: '纸船同学' }))
  expect(author.getByRole('button', { name: /Travel note 29/ })).toBeInTheDocument()
  expect(author.getByRole('button', { name: /Travel note 30/ })).toBeInTheDocument()
  expect(author.queryByRole('button', { name: /Travel note 28/ })).not.toBeInTheDocument()
  fireEvent.click(author.getByRole('button', { name: 'Close author profile' }))
  expect(post.queryByText(/Date unavailable/)).not.toBeInTheDocument()
  expect(post.getByText(/A quiet morning/).textContent).toBe('A quiet morning.\n\n#Travel')
  const like = post.getByRole('button', { name: 'Like Travel note 30' })
  expect(like).toHaveTextContent(/^$/)
  fireEvent.click(like)
  await waitFor(() => expect(like).toHaveAttribute('aria-pressed', 'true'))
  fireEvent.click(post.getByRole('button', { name: 'Close post' }))
  fireEvent.click(screen.getByRole('button', { name: 'My likes' }))
  expect(screen.getByRole('button', { name: 'Read Travel note 30' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'My posts' }))
  expect(screen.queryByRole('button', { name: /^Read Travel note/ })).not.toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search community posts' }), { target: { value: 'Travel note' } })
  expect(screen.getByText('24 of 30 posts')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Show more posts' }))
  expect(screen.getByText('30 of 30 posts')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Read Travel note 30' })).toBeInTheDocument()
})

async function openFirstProfile() {
  fireEvent.click(await screen.findByRole('button', { name: 'Read At the bend in Guilin' }))
  const post = within(screen.getByRole('dialog', { name: 'At the bend in Guilin' }))
  fireEvent.click(post.getByRole('button', { name: "View Lin Yu's profile" }))
  return { post, profile: within(screen.getByRole('dialog', { name: 'Lin Yu' })) }
}

it('keeps author follow status and the corresponding private conversation for this account', async () => {
  const page = render(<CommunityPage ownerId={12} username="Travel Writer" />)
  const { profile } = await openFirstProfile()
  await act(async () => { fireEvent.click(profile.getByRole('button', { name: 'Follow' })) })
  fireEvent.click(profile.getByRole('button', { name: 'Message' }))

  const conversation = within(screen.getByRole('region', { name: 'Conversations' }))
  expect(conversation.getByRole('button', { name: /Lin Yu/ })).toHaveAttribute('aria-pressed', 'true')
  fireEvent.change(conversation.getByRole('textbox', { name: 'Message to Lin Yu' }), { target: { value: 'Hello from the trail.' } })
  const send = conversation.getByRole('button', { name: 'Send' })
  await waitFor(() => expect(send).toBeEnabled())
  fireEvent.click(send)
  expect(await within(conversation.getByRole('log')).findByText('Hello from the trail.')).toBeVisible()
  page.unmount()

  const otherAccount = render(<CommunityPage ownerId={13} username="Other Writer" />)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Messages' })) })
  expect(screen.queryByRole('button', { name: /Lin Yu/ })).not.toBeInTheDocument()
  otherAccount.unmount()

  render(<CommunityPage ownerId={12} username="Travel Writer" />)
  fireEvent.click(screen.getByRole('button', { name: 'Messages' }))
  const restoredConversation = await screen.findByRole('log', { name: 'Conversation with Lin Yu' })
  expect(await within(restoredConversation).findByText('Hello from the trail.')).toBeVisible()
  expect(screen.getByRole('button', { name: /Maya Chen/ })).toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Community home' }))
  const reopened = await openFirstProfile()
  await act(async () => { fireEvent.click(reopened.profile.getByRole('button', { name: 'Unfollow' })) })
  expect(reopened.profile.queryByRole('button', { name: 'Message' })).not.toBeInTheDocument()
  fireEvent.click(reopened.profile.getByRole('button', { name: 'Close author profile' }))
  fireEvent.click(reopened.post.getByRole('button', { name: 'Close post' }))
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Messages' })) })
  expect(screen.queryByRole('button', { name: /Lin Yu/ })).not.toBeInTheDocument()
})

it('persists comments, restricts replies to the post author and keeps replies threaded', async () => {
  const page = render(<CommunityPage ownerId={12} username="Travel Writer" />)
  fireEvent.click(await screen.findByRole('button', { name: 'Read At the bend in Guilin' }))
  const other = within(screen.getByRole('dialog', { name: 'At the bend in Guilin' }))
  fireEvent.change(other.getByRole('textbox', { name: 'Write a comment' }), { target: { value: 'A lovely place.' } })
  await act(async () => { fireEvent.click(other.getByRole('button', { name: 'Post comment' })) })
  expect(other.getByText('A lovely place.')).toBeInTheDocument()
  expect(other.queryByRole('button', { name: /^Reply to/ })).not.toBeInTheDocument()
  fireEvent.click(other.getByRole('button', { name: 'Close post' }))

  fireEvent.click(screen.getByRole('button', { name: 'Read A walk by the lake' }))
  const own = within(screen.getByRole('dialog', { name: 'A walk by the lake' }))
  fireEvent.change(own.getByRole('textbox', { name: 'Write a comment' }), { target: { value: 'The path is open.' } })
  await act(async () => { fireEvent.click(own.getByRole('button', { name: 'Post comment' })) })
  fireEvent.click(own.getByRole('button', { name: 'Reply to Travel Writer' }))
  fireEvent.change(own.getByRole('textbox', { name: 'Reply to Travel Writer' }), { target: { value: 'The east entrance is easiest.' } })
  await act(async () => { fireEvent.click(own.getByRole('button', { name: 'Post reply' })) })
  page.unmount()

  render(<CommunityPage ownerId={12} username="Travel Writer" />)
  fireEvent.click(await screen.findByRole('button', { name: 'Read A walk by the lake' }))
  const replies = within(screen.getByRole('list', { name: 'Replies to Travel Writer' }))
  expect(replies.getByText('The east entrance is easiest.')).toBeInTheDocument()
  expect(replies.getByText('Author')).toBeInTheDocument()
})
