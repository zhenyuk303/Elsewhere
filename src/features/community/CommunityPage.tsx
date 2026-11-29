import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { animateCardEntrance } from '../transition/animateCardEntrance'
import { CommunityAuthorProfile } from './CommunityAuthorProfile'
import { CommunityComposer } from './CommunityComposer'
import { CommunityIcon } from './CommunityIcon'
import { CommunityMessages } from './CommunityMessages'
import type { CommunityMessagesRepository } from './communityMessagesData'
import { CommunityPostCard, CommunityPostReader, formatCommunityDate } from './CommunityPost'
import { communityRepository, type CommunityDraft,
  type CommunityDraftFields, type CommunityLibrary, type CommunityPost, type CommunityRepository } from './communityData'
import { browserCommunitySocial, communityAuthor,
  type CommunityComment, type CommunitySocial, type CommunitySocialRepository } from './communitySocial'
import { editorialPosts } from './editorialPosts'
import './community.css'

const sections = [
  { id: 'messages', label: 'Messages' },
  { id: 'mine', label: 'My posts' },
  { id: 'feed', label: 'Community home' },
  { id: 'likes', label: 'My likes' },
  { id: 'search', label: 'Search' },
] as const

type Section = typeof sections[number]['id']
const emptyLibrary: CommunityLibrary = { posts: [], drafts: [], likedIds: [] }
const emptySocial: CommunitySocial = { following: [], comments: {} }
const noSeedPosts: readonly CommunityPost[] = []
const noComments: CommunityComment[] = []
const postPageSize = 24

function matchesPost(post: CommunityPost, query: string) {
  const itinerary = post.attachment?.itinerary?.flatMap(day => day.stops.flatMap(stop => [stop.place, stop.notes, stop.tips])) ?? []
  const searchable = [post.title, post.body, post.attachment?.body, post.author, post.city, post.province,
    post.editorial?.subject, ...itinerary]
    .join(' ').normalize('NFKC').toLowerCase()
  return query.trim().normalize('NFKC').toLowerCase().split(/\s+/).every(term => searchable.includes(term))
}

export function CommunityPage({ ownerId, username, repository = communityRepository, socialRepository = browserCommunitySocial,
  messagesRepository }: {
  ownerId: number
  username: string
  repository?: CommunityRepository
  socialRepository?: CommunitySocialRepository
  messagesRepository?: CommunityMessagesRepository
}) {
  const seedPosts = repository === communityRepository ? editorialPosts : noSeedPosts
  const [section, setSection] = useState<Section>('feed')
  const [library, setLibrary] = useState(emptyLibrary)
  const [loading, setLoading] = useState(true)
  const [refresh, setRefresh] = useState<{ start: number }>()
  const [feedBatch, setFeedBatch] = useState({ start: 0 })
  const [query, setQuery] = useState('')
  const [postLimit, setPostLimit] = useState(postPageSize)
  const [notice, setNotice] = useState('')
  const [reading, setReading] = useState<{ id: string; anchor: HTMLButtonElement }>()
  const [composer, setComposer] = useState<{ anchor: HTMLButtonElement; draft?: CommunityDraft }>()
  const [authorProfile, setAuthorProfile] = useState<{ post: CommunityPost; anchor: HTMLButtonElement }>()
  const [messageContactId, setMessageContactId] = useState<string>()
  const [social, setSocial] = useState(emptySocial)
  const [socialLoading, setSocialLoading] = useState(true)
  const [socialError, setSocialError] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const postGrid = useRef<HTMLDivElement>(null)
  const pendingLikes = useRef(new Map<string, Promise<boolean>>())
  const initialLoading = loading && !refresh

  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    let active = true
    async function loadLibrary() {
      try {
        await Promise.allSettled(pendingLikes.current.values())
        if (!active) return
        const data = await repository.list(ownerId)
        if (!active) return
        setLibrary(data)
        if (refresh) {
          const count = data.posts.length + seedPosts.length
          setFeedBatch({ start: refresh.start < count ? refresh.start : 0 })
        }
      } catch {
        if (active) setNotice(refresh ? 'Could not refresh posts. Try again.' : 'Saved community activity could not be loaded.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void loadLibrary()
    return () => { active = false }
  }, [ownerId, refresh, repository, seedPosts])

  useEffect(() => {
    let active = true
    setSocialLoading(true)
    socialRepository.list(ownerId).then(data => {
      if (!active) return
      setSocial(data)
      setSocialError('')
    }).catch(() => {
      if (active) setSocialError('Saved follows and comments could not be read.')
    }).finally(() => {
      if (active) setSocialLoading(false)
    })
    return () => { active = false }
  }, [ownerId, socialRepository])

  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
    if (section === 'search') search.current?.focus({ preventScroll: true })
  }, [section])

  useLayoutEffect(() => {
    if (initialLoading || section !== 'feed') return
    if (scroll.current) scroll.current.scrollTop = 0
    return animateCardEntrance(postGrid.current)
  }, [initialLoading, section, feedBatch])

  const allPosts = [...library.posts, ...seedPosts]
  const liked = new Set(library.likedIds)
  const visible = section === 'mine' ? library.posts.filter(post => post.ownerId === ownerId)
    : section === 'likes' ? allPosts.filter(post => liked.has(post.id))
    : section === 'search' ? (query.trim() ? allPosts.filter(post => matchesPost(post, query)) : [])
    : allPosts
  const displayed = section === 'feed'
    ? visible.slice(feedBatch.start, feedBatch.start + postPageSize)
    : visible.slice(0, postLimit)
  const openedPost = reading && allPosts.find(post => post.id === reading.id)
  const profileContact = authorProfile && communityAuthor(authorProfile.post)
  const profileFollowed = !!profileContact && social.following.some(contact => contact.id === profileContact.id)
  const label = section === 'feed' ? 'Community' : sections.find(option => option.id === section)?.label

  async function toggleLike(id: string) {
    if (loading || pendingLikes.current.has(id)) return
    const request = repository.toggleLike(ownerId, id)
    pendingLikes.current.set(id, request)
    try {
      const isLiked = await request
      setLibrary(current => ({ ...current,
        likedIds: isLiked ? [...new Set([...current.likedIds, id])] : current.likedIds.filter(likedId => likedId !== id) }))
      setNotice('')
    } catch {
      setNotice('This like could not be saved.')
    } finally {
      pendingLikes.current.delete(id)
    }
  }

  function restoreFocus(anchor: HTMLElement) {
    if (anchor.isConnected) anchor.focus({ preventScroll: true })
    else heading.current?.focus({ preventScroll: true })
  }

  function dismissComposer() {
    if (composer) restoreFocus(composer.anchor)
    setComposer(undefined)
  }

  async function persistSocial(change: Promise<void>) {
    try {
      await change
      setSocialError('')
    } catch {
      setSocialError('Could not save this change. It is available for this visit.')
    }
  }

  function toggleFollow() {
    if (socialLoading || !authorProfile || !profileContact || authorProfile.post.ownerId === ownerId) return
    const follow = !profileFollowed
    setSocial(current => {
      const others = current.following.filter(contact => contact.id !== profileContact.id)
      return { ...current, following: follow ? [profileContact, ...others] : others }
    })
    void persistSocial(socialRepository.setFollowing(ownerId, profileContact, follow))
  }

  function messageAuthor() {
    if (!profileContact || !profileFollowed) return
    setMessageContactId(profileContact.id)
    setSection('messages')
    setReading(undefined)
    setNotice('')
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }))
  }

  function addComment(post: CommunityPost, body: string, replyTo?: string) {
    const thread = social.comments[post.id] ?? noComments
    if (socialLoading || !body.trim() || (replyTo && (post.ownerId !== ownerId || !thread.some(comment => comment.id === replyTo && !comment.replyTo)))) return
    const comment: CommunityComment = {
      id: crypto.randomUUID(), ownerId, author: username, body, createdAt: new Date().toISOString(), replyTo,
    }
    setSocial(current => ({ ...current, comments: { ...current.comments, [post.id]: [...(current.comments[post.id] ?? noComments), comment] } }))
    void persistSocial(socialRepository.addComment(ownerId, post.id, comment))
  }

  async function saveDraft(fields: CommunityDraftFields, id?: string) {
    const draft = await repository.saveDraft(ownerId, fields, id)
    return () => {
      setLibrary(current => ({ ...current, drafts: [draft, ...current.drafts.filter(item => item.id !== draft.id)] }))
      setNotice('Draft saved.')
    }
  }

  async function publish(fields: CommunityDraftFields, id?: string) {
    const post = await repository.publish(ownerId, username, fields, id)
    return () => {
      setLibrary(current => ({ ...current, drafts: current.drafts.filter(draft => draft.id !== id),
        posts: [post, ...current.posts] }))
      setNotice('Post published in this browser.')
    }
  }

  return <section className="community-page" aria-labelledby="community-title">
    <header className="community-heading">
      <h1 id="community-title" tabIndex={-1} ref={heading}>{label}</h1>
      {section === 'feed' && <button type="button" className="community-refresh" disabled={loading}
        aria-label="Refresh posts" title="Refresh posts" onClick={() => {
          setNotice('')
          setLoading(true)
          setRefresh({ start: feedBatch.start + displayed.length })
        }}>
        <CommunityIcon name="refresh" />
      </button>}
    </header>
    <nav className="community-rail" aria-label="Community navigation">
      {sections.map(option => (
        <button type="button" key={option.id} className="community-rail-item"
          aria-label={option.label} aria-pressed={section === option.id} title={option.label}
          onClick={() => {
            if (option.id !== section) setPostLimit(postPageSize)
            setSection(option.id)
            setNotice('')
          }}>
          <CommunityIcon name={option.id} />
        </button>
      ))}
    </nav>
    <div className="community-workspace">
      {section === 'messages' ? <CommunityMessages ownerId={ownerId} followed={social.following} initialContactId={messageContactId}
        repository={messagesRepository} /> : (
        <>
          {section === 'mine' && (
            <div className="community-toolbar">
              <button type="button" className="community-add" aria-label="New post" disabled={loading}
                onClick={event => setComposer({ anchor: event.currentTarget })}>
                <CommunityIcon name="plus" />
                <span>New post</span>
              </button>
            </div>
          )}
          {section === 'search' && (
            <div className="community-toolbar community-search-toolbar" role="search">
              <label className="community-search">
                <span className="community-sr-only">Search community posts</span>
                <input ref={search} type="search" value={query} placeholder="Search by title, place or author"
                  onChange={event => { setQuery(event.target.value); setPostLimit(postPageSize) }} />
                <CommunityIcon name="search" />
              </label>
              <button type="button" className="community-search-ai" title="AI assistant requires a backend connection" disabled>AI assistant</button>
            </div>
          )}
          <div className="community-scroll" ref={scroll} role="region" aria-label={section === 'search' ? 'Search results' : 'Posts'} aria-busy={loading} tabIndex={0}>
            {section === 'mine' && library.drafts.length > 0 && (
              <section className="community-drafts" aria-labelledby="community-draft-title">
                <h2 id="community-draft-title">Drafts</h2>
                <ul>
                  {library.drafts.map(draft => (
                    <li key={draft.id}>
                      <button type="button" disabled={loading} onClick={event => setComposer({ anchor: event.currentTarget, draft })}>
                        <span>{draft.title || draft.attachment?.title || 'Untitled draft'}</span>
                        <time dateTime={draft.updatedAt}>{formatCommunityDate(draft.updatedAt)}</time>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {(!initialLoading || section !== 'feed') && displayed.length ? (
              <>
                <div id="community-post-grid" className="community-post-grid" ref={postGrid}>
                  {displayed.map((post, index) => <CommunityPostCard key={post.id} post={post} liked={liked.has(post.id)} loading={loading}
                    priority={index < 6}
                    onLike={id => void toggleLike(id)} onOpen={(id, anchor) => setReading({ id, anchor })} />)}
                </div>
                {section !== 'feed' && visible.length > postPageSize && <div className="community-pager">
                  <p role="status">{displayed.length} of {visible.length} posts</p>
                  {displayed.length < visible.length && <button type="button" aria-controls="community-post-grid" onClick={event => {
                    setPostLimit(postLimit + postPageSize)
                    if (event.detail === 0 || postLimit + postPageSize >= visible.length) {
                      requestAnimationFrame(() => postGrid.current?.children.item(displayed.length)
                        ?.querySelector<HTMLButtonElement>('.community-post-open')?.focus({ preventScroll: true }))
                    }
                  }}>Show more posts</button>}
                </div>}
              </>
            ) : (
              <p className="community-empty">
                {loading ? 'Loading posts…' : section === 'mine' ? 'Your published posts will appear here.'
                  : section === 'likes' ? 'Tap a heart to keep a post here.'
                  : section === 'feed' ? 'No posts yet.'
                  : query.trim() ? 'No posts match your search.' : 'Find posts by title, place or author.'}
              </p>
            )}
          </div>
        </>
      )}
    </div>
    <p className={notice ? 'community-notice' : 'community-sr-only'} role="status">{notice}</p>
    {reading && openedPost && <CommunityPostReader key={openedPost.id} post={openedPost} anchor={reading.anchor}
      liked={liked.has(openedPost.id)} loading={loading} onLike={id => void toggleLike(id)}
      comments={social.comments[openedPost.id] ?? noComments} canReply={openedPost.ownerId === ownerId}
      socialLoading={socialLoading} socialError={socialError}
      onOpenAuthor={(post, anchor) => setAuthorProfile({ post, anchor })}
      onComment={(body, replyTo) => addComment(openedPost, body, replyTo)}
      onDismiss={() => { restoreFocus(reading.anchor); setReading(undefined) }} />}
    {authorProfile && profileContact && <CommunityAuthorProfile contact={profileContact} anchor={authorProfile.anchor}
      own={authorProfile.post.ownerId === ownerId} followed={profileFollowed} loading={socialLoading} error={socialError}
      posts={allPosts.filter(post => communityAuthor(post).id === profileContact.id)}
      onFollow={toggleFollow} onMessage={messageAuthor}
      onPost={id => setReading(current => current && { ...current, id })}
      onDismiss={() => setAuthorProfile(undefined)} />}
    {composer && <CommunityComposer ownerId={ownerId} anchor={composer.anchor} draft={composer.draft} repository={repository}
      onDismiss={dismissComposer} onSaveDraft={saveDraft} onPublish={publish} />}
  </section>
}
