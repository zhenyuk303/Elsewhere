import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AssistantConversation, useAssistantConversation } from '../assistant/AssistantConversation'
import { newTravelId } from '../travel/travelApi'
import { animateCardEntrance } from '../transition/animateCardEntrance'
import { CommunityAuthorProfile } from './CommunityAuthorProfile'
import { CommunityAssistantResults } from './CommunityAssistantResults'
import { CommunityComposer } from './CommunityComposer'
import { CommunityIcon } from './CommunityIcon'
import { CommunityMessages } from './CommunityMessages'
import { CommunityDirectInbox } from './CommunityDirectInbox'
import { directChatRoute, updateDirectChatRoute, type DirectContact } from './communityDirectApi'
import type { CommunityMessagesRepository } from './communityMessagesData'
import { CommunityPostCard, CommunityPostReader, formatCommunityDate } from './CommunityPost'
import { communityRepository, type CommunityDraft,
  type CommunityDraftFields, type CommunityLibrary, type CommunityPost, type CommunityRepository } from './communityData'
import { browserCommunitySocial, communityAuthor,
  type CommunityComment, type CommunitySocial, type CommunitySocialRepository } from './communitySocial'
import { serverCommunity, serverEditorialMessages, type FeedPost } from './communityApi'
import { useCommunityFeed } from './useCommunityFeed'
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

type CommunityPageProps = {
  ownerId: number
  username: string
  persistent?: boolean
  repository?: CommunityRepository
  socialRepository?: CommunitySocialRepository
  messagesRepository?: CommunityMessagesRepository
  previewPosts?: readonly CommunityPost[]
}

export function CommunityPage(props: CommunityPageProps) {
  return <CommunityWorkspace key={`${props.ownerId}:${!!props.persistent}`} {...props} />
}

function CommunityWorkspace({ ownerId, username, repository = communityRepository, socialRepository = browserCommunitySocial,
  messagesRepository, previewPosts = noSeedPosts, persistent = false }: CommunityPageProps) {
  const store = persistent ? serverCommunity : repository
  const seedPosts = persistent ? noSeedPosts : previewPosts
  const [section, setSection] = useState<Section>(() => persistent && directChatRoute().open ? 'messages' : 'feed')
  const [library, setLibrary] = useState(emptyLibrary)
  const [loading, setLoading] = useState(true)
  const [refresh, setRefresh] = useState<{ start: number }>()
  const [feedBatch, setFeedBatch] = useState({ start: 0 })
  const [query, setQuery] = useState('')
  const [assistantOpen, setAssistantOpen] = useState(false)
  const conversation = useAssistantConversation('community')
  const showAssistant = section === 'search' && assistantOpen
  const [revision, setRevision] = useState(0)
  const [activityReady, setActivityReady] = useState(false)
  const feed = useCommunityFeed(section, query, revision, persistent && activityReady)
  const [postLimit, setPostLimit] = useState(postPageSize)
  const [notice, setNotice] = useState('')
  const [reading, setReading] = useState<{ id: string; anchor: HTMLButtonElement; post?: FeedPost }>()
  const openingPost = useRef<AbortController | null>(null)
  const [composer, setComposer] = useState<{ anchor: HTMLButtonElement; draft?: CommunityDraft }>()
  const [authorProfile, setAuthorProfile] = useState<{ post: CommunityPost; anchor: HTMLButtonElement; posts?: FeedPost[]; error?: string }>()
  const [messageContactId, setMessageContactId] = useState<string>()
  const [directContact, setDirectContact] = useState<DirectContact>()
  const [inbox, setInbox] = useState<'chats' | 'notes'>('chats')
  useEffect(() => {
    if (persistent) updateDirectChatRoute(section === 'messages' && inbox === 'chats')
  }, [persistent, section, inbox])
  const [social, setSocial] = useState(emptySocial)
  const [socialLoading, setSocialLoading] = useState(true)
  const [commentsLoading, setCommentsLoading] = useState(false)
  const pendingComment = useRef<{ post: string; body: string; replyTo?: string; id: string }>(undefined)
  const [socialError, setSocialError] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const assistantToggle = useRef<HTMLButtonElement>(null)
  const assistantTitle = useRef<HTMLHeadingElement>(null)
  const postGrid = useRef<HTMLDivElement>(null)
  const pendingLikes = useRef(new Map<string, Promise<boolean>>())
  const initialLoading = loading && !refresh
  const feedBusy = loading || feed.pending || (persistent && !activityReady)
  const awaitingPostPage = persistent ? feedBusy : initialLoading

  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
    return () => openingPost.current?.abort()
  }, [])

  useEffect(() => {
    let active = true
    async function loadLibrary() {
      try {
        await Promise.allSettled(pendingLikes.current.values())
        if (!active) return
        const data = await store.list(ownerId)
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
  }, [ownerId, refresh, store, seedPosts])

  useEffect(() => {
    let active = true
    setSocialLoading(true)
    async function loadSocial() {
      if (!persistent) return socialRepository.list(ownerId)
      try {
        await serverCommunity.importEditorialActivity(ownerId)
      } catch {
        if (active) setNotice('Some activity saved in this browser could not be migrated. Reopen Community to retry.')
      }
      if (active) setActivityReady(true)
      return { ...emptySocial, following: await serverCommunity.following() }
    }
    loadSocial().then(data => {
      if (!active) return
      setSocial(current => persistent ? { ...current, following: data.following } : data)
      setSocialError('')
    }).catch(() => {
      if (active) setSocialError('Saved follows and comments could not be read.')
    }).finally(() => {
      if (active) setSocialLoading(false)
    })
    return () => { active = false }
  }, [ownerId, persistent, socialRepository])

  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
    if (section === 'search') search.current?.focus({ preventScroll: true })
  }, [section])

  useEffect(() => {
    if (showAssistant) assistantTitle.current?.focus({ preventScroll: true })
  }, [showAssistant])

  useLayoutEffect(() => {
    if (awaitingPostPage || (section !== 'feed' && section !== 'mine') || !postGrid.current) return
    if (scroll.current) scroll.current.scrollTop = 0
    return animateCardEntrance(postGrid.current)
  }, [awaitingPostPage, section, feedBatch])

  const allPosts = [...(persistent ? feed.posts : library.posts), ...seedPosts]
  const liked = new Set([...library.likedIds, ...feed.posts.filter(post => post.liked).map(post => post.id)])
  if (reading?.post?.liked) liked.add(reading.id)
  const visible = persistent ? allPosts
    : section === 'mine' ? allPosts.filter(post => post.ownerId === ownerId)
    : section === 'likes' ? allPosts.filter(post => liked.has(post.id))
    : section === 'search' ? (query.trim() ? allPosts.filter(post => matchesPost(post, query)) : [])
    : allPosts
  const displayed = persistent ? visible
    : section === 'feed' ? visible.slice(feedBatch.start, feedBatch.start + postPageSize) : visible.slice(0, postLimit)
  const currentPostId = persistent ? reading?.id : undefined

  useEffect(() => {
    if (!currentPostId) return
    const controller = new AbortController()
    setCommentsLoading(true)
    setSocialError('')
    serverCommunity.comments(currentPostId, controller.signal).then(items => {
      if (!controller.signal.aborted) setSocial(current => ({ ...current, comments: { ...current.comments, [currentPostId]: items } }))
    }).catch(() => {
      if (!controller.signal.aborted) setSocialError('Could not load comments.')
    }).finally(() => {
      if (!controller.signal.aborted) setCommentsLoading(false)
    })
    return () => { controller.abort(); setCommentsLoading(false) }
  }, [currentPostId])
  const openedPost = reading && (reading.post ?? allPosts.find(post => post.id === reading.id))
  const profileContact = authorProfile && communityAuthor(authorProfile.post)
  const profileId = profileContact?.id
  const profileFollowed = !!profileContact && social.following.some(contact => contact.id === profileContact.id)
  const profilePeer = persistent && profileId?.startsWith('account:') && authorProfile?.post.ownerId !== ownerId
    ? authorProfile?.post.ownerId ?? undefined : undefined
  const label = section === 'feed' ? 'Community' : sections.find(option => option.id === section)?.label

  useEffect(() => {
    if (!persistent || !profileId?.startsWith('sample:')) return
    const request = new AbortController()
    serverCommunity.authorPosts(profileId, request.signal).then(posts => {
      if (!request.signal.aborted) setAuthorProfile(current => current && { ...current, posts })
    }).catch(() => {
      if (!request.signal.aborted) setAuthorProfile(current => current && { ...current, error: 'Could not load all posts by this author.' })
    })
    return () => { request.abort() }
  }, [persistent, profileId])

  async function toggleLike(id: string) {
    if (loading || pendingLikes.current.has(id)) return
    const isRemote = persistent
    const request = isRemote ? serverCommunity.setLike(id, !liked.has(id)) : repository.toggleLike(ownerId, id)
    pendingLikes.current.set(id, request)
    try {
      const isLiked = await request
      if (isRemote) {
        feed.like(id, isLiked)
        setReading(current => current?.id === id && current.post ? { ...current, post: { ...current.post,
          liked: isLiked, likeCount: current.post.likeCount + Number(isLiked) - Number(current.post.liked),
        } } : current)
        setNotice('')
        return
      }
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

  function closeAssistant() {
    openingPost.current?.abort()
    setAssistantOpen(false)
    assistantToggle.current?.focus({ preventScroll: true })
  }

  function openPost(id: string, anchor: HTMLButtonElement) {
    openingPost.current?.abort()
    setReading({ id, anchor })
  }

  async function openRelated(id: string, anchor: HTMLButtonElement) {
    if (allPosts.some(post => post.id === id)) {
      openPost(id, anchor)
      return
    }
    openingPost.current?.abort()
    if (!persistent) {
      setNotice('This post is unavailable.')
      return
    }
    const request = new AbortController()
    openingPost.current = request
    setNotice('Opening post…')
    try {
      const post = await serverCommunity.post(id, request.signal)
      if (!request.signal.aborted && anchor.isConnected) {
        setReading({ id: post.id, post, anchor })
        setNotice('')
      }
    } catch {
      if (!request.signal.aborted) setNotice('Could not open the original post. Try again.')
    } finally {
      if (openingPost.current === request) openingPost.current = null
    }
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

  async function toggleFollow() {
    if (socialLoading || !authorProfile || !profileContact || authorProfile.post.ownerId === ownerId) return
    const follow = !profileFollowed
    if (persistent) {
      setSocialLoading(true)
      try {
        await serverCommunity.setFollowing(profileContact.id, follow)
        setSocialError('')
      } catch {
        setSocialError('Could not save this follow. Try again.')
        return
      } finally { setSocialLoading(false) }
    }
    setSocial(current => {
      const others = current.following.filter(contact => contact.id !== profileContact.id)
      return { ...current, following: follow ? [profileContact, ...others] : others }
    })
    if (!persistent) {
      void persistSocial(socialRepository.setFollowing(ownerId, profileContact, follow))
    }
  }

  function messageAuthor() {
    if (!profileContact) return
    if (profilePeer !== undefined) {
      setDirectContact({ id: profilePeer, name: profileContact.name })
      setInbox('chats')
    } else {
      if (!profileFollowed) return
      setMessageContactId(profileContact.id)
      setInbox('notes')
    }
    setAssistantOpen(false)
    setSection('messages')
    setReading(undefined)
    setNotice('')
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }))
  }

  async function addComment(post: CommunityPost, body: string, replyTo?: string) {
    const thread = social.comments[post.id] ?? noComments
    if (socialLoading || !body.trim() || (replyTo && (post.ownerId !== ownerId || !thread.some(comment => comment.id === replyTo && !comment.replyTo)))) return
    if (persistent) {
      const previous = pendingComment.current
      const id = previous?.post === post.id && previous.body === body && previous.replyTo === replyTo ? previous.id : newTravelId()
      pendingComment.current = { post: post.id, body, replyTo, id }
      const saved = await serverCommunity.comment(post.id, id, body, replyTo)
      pendingComment.current = undefined
      setSocial(current => {
        const items = current.comments[post.id] ?? noComments
        return { ...current, comments: { ...current.comments, [post.id]: [...items.filter(item => item.id !== saved.id), saved] } }
      })
      return
    }
    const comment: CommunityComment = {
      id: newTravelId(), ownerId, author: username, body, createdAt: new Date().toISOString(), replyTo,
    }
    setSocial(current => ({ ...current, comments: { ...current.comments, [post.id]: [...(current.comments[post.id] ?? noComments), comment] } }))
    void persistSocial(socialRepository.addComment(ownerId, post.id, comment))
  }

  async function saveDraft(fields: CommunityDraftFields, id?: string) {
    const draft = await store.saveDraft(ownerId, fields, id)
    return () => {
      setLibrary(current => ({ ...current, drafts: [draft, ...current.drafts.filter(item => item.id !== draft.id)] }))
      setNotice('Draft saved.')
    }
  }

  async function publish(fields: CommunityDraftFields, id?: string) {
    const post = await store.publish(ownerId, username, fields, id)
    return () => {
      setLibrary(current => ({ ...current, drafts: current.drafts.filter(draft => draft.id !== id),
        posts: [post, ...current.posts] }))
      if (persistent) setRevision(value => value + 1)
      setNotice(persistent ? 'Post published.' : 'Post published in this browser.')
    }
  }

  return <section className="community-page" aria-labelledby="community-title">
    <h1 id="community-title" className="community-sr-only" tabIndex={-1} ref={heading}>{label}</h1>
    <nav className="community-rail" aria-label="Community navigation">
      {sections.map(option => (
        <button type="button" key={option.id} className="community-rail-item"
          aria-label={option.label} aria-pressed={section === option.id} title={option.label}
          onClick={() => {
            if (option.id !== section) setPostLimit(postPageSize)
            if (option.id !== 'search') setAssistantOpen(false)
            setSection(option.id)
            setNotice('')
          }}>
          <CommunityIcon name={option.id} />
        </button>
      ))}
    </nav>
    <div className={showAssistant ? 'community-workspace community-workspace--with-assistant' : 'community-workspace'}>
      {section === 'messages' ? persistent ? (
        <div className="community-inbox">
          <div className="community-inbox-tabs" role="group" aria-label="Message views">
            <button type="button" aria-pressed={inbox === 'chats'} onClick={() => setInbox('chats')}>Chats</button>
            <button type="button" aria-pressed={inbox === 'notes'} onClick={() => setInbox('notes')}>Private notes</button>
          </div>
          {inbox === 'chats' ? <CommunityDirectInbox ownerId={ownerId} key={directContact?.id} initial={directContact} /> :
            <CommunityMessages ownerId={ownerId} followed={social.following.filter(contact => contact.id.startsWith('sample:'))}
              initialContactId={messageContactId} repository={messagesRepository ?? serverEditorialMessages} />}
        </div>
      ) : <CommunityMessages ownerId={ownerId} followed={social.following} initialContactId={messageContactId}
        repository={messagesRepository} /> : (
        <>
          {(section === 'feed' || section === 'mine') && (
            <div className="community-toolbar">
              {section === 'feed' ? (
                <button type="button" className="community-refresh" disabled={feedBusy} aria-busy={feedBusy}
                  aria-label="Refresh posts" title="Refresh posts" onClick={() => {
                    setNotice('')
                    if (persistent) {
                      setFeedBatch({ start: 0 })
                      feed.refresh()
                    } else {
                      setLoading(true)
                      setRefresh({ start: feedBatch.start + displayed.length })
                    }
                  }}>
                  <CommunityIcon name="refresh" />
                </button>
              ) : (
                <button type="button" className="community-add" aria-label="New post" disabled={loading}
                  onClick={event => setComposer({ anchor: event.currentTarget })}>
                  <CommunityIcon name="plus" />
                  <span>New post</span>
                </button>
              )}
            </div>
          )}
          {section === 'search' && (
            <div className="community-toolbar community-search-toolbar" role="search">
              <label className="community-search">
                <span className="community-sr-only">Search community posts</span>
                <input ref={search} type="search" value={query} maxLength={160} placeholder="Search by title, place or author"
                  onChange={event => { setQuery(event.target.value); setPostLimit(postPageSize) }} />
                <CommunityIcon name="search" />
              </label>
              <button type="button" className="ai-assistant-button community-search-ai" ref={assistantToggle}
                aria-expanded={showAssistant} aria-controls={showAssistant ? 'community-search-assistant' : undefined}
                onClick={() => showAssistant ? closeAssistant() : setAssistantOpen(true)}>AI assistant</button>
            </div>
          )}
          {showAssistant && (
            <aside id="community-search-assistant" className="community-search-assistant" aria-labelledby="community-assistant-title"
              onKeyDown={event => {
                if (event.key === 'Escape') closeAssistant()
              }}>
              <header className="community-assistant-heading">
                <h2 id="community-assistant-title" ref={assistantTitle} tabIndex={-1}>AI Assistant</h2>
                <button type="button" className="community-assistant-new" onClick={conversation.reset}>New Chat</button>
                <button type="button" className="community-assistant-close" aria-label="Close AI assistant" onClick={closeAssistant}>
                  <CommunityIcon name="close" />
                </button>
              </header>
              <AssistantConversation conversation={conversation} inputPlaceholder="Ask about community posts">
                <CommunityAssistantResults search={conversation.result?.search} pending={conversation.pending}
                  failed={!!conversation.error} localPosts={seedPosts} onOpen={(post, anchor) => void openRelated(post.id, anchor)} />
              </AssistantConversation>
            </aside>
          )}
          <div className="community-scroll" ref={scroll} role="region" aria-label={section === 'search' ? 'Search results' : 'Posts'} aria-busy={feedBusy} tabIndex={0}>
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
                    onLike={id => void toggleLike(id)} onOpen={openPost} />)}
                </div>
                {persistent && feed.hasMore && <div className="community-pager">
                  <button type="button" aria-controls="community-post-grid" disabled={feed.loadingMore || feed.pending}
                    onClick={() => void feed.loadMore()}>Show more posts</button>
                </div>}
                {!persistent && section !== 'feed' && visible.length > postPageSize && <div className="community-pager">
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
                {feedBusy ? 'Loading posts…' : section === 'mine' ? 'Your published posts will appear here.'
                  : section === 'likes' ? 'Tap a heart to keep a post here.'
                  : section === 'feed' ? 'No posts yet.'
                  : query.trim() ? 'No posts match your search.' : 'Find posts by title, place or author.'}
              </p>
            )}
          </div>
        </>
      )}
    </div>
    <p className={notice || feed.error ? 'community-notice' : 'community-sr-only'} role="status">{notice || feed.error}</p>
    {reading && openedPost && <CommunityPostReader key={openedPost.id} post={openedPost} anchor={reading.anchor}
      liked={liked.has(openedPost.id)} loading={loading} onLike={id => void toggleLike(id)}
      comments={social.comments[openedPost.id] ?? noComments} canReply={openedPost.ownerId === ownerId}
      socialLoading={socialLoading || (!!currentPostId && commentsLoading)} socialError={socialError}
      onOpenAuthor={(post, anchor) => setAuthorProfile({ post, anchor })}
      onComment={(body, replyTo) => addComment(openedPost, body, replyTo)}
      onDismiss={() => { restoreFocus(reading.anchor); setReading(undefined) }} />}
    {authorProfile && profileContact && <CommunityAuthorProfile contact={profileContact} anchor={authorProfile.anchor}
      own={authorProfile.post.ownerId === ownerId} followed={profileFollowed} loading={socialLoading} error={socialError || authorProfile.error || ''}
      posts={authorProfile.posts ?? allPosts.filter(post => communityAuthor(post).id === profileContact.id)}
      livePeer={profilePeer} onFollow={() => void toggleFollow()} onMessage={messageAuthor}
      onPost={id => { if (reading) void openRelated(id, reading.anchor) }}
      onDismiss={() => setAuthorProfile(undefined)} />}
    {composer && <CommunityComposer ownerId={ownerId} anchor={composer.anchor} draft={composer.draft} repository={store} persistent={persistent}
      onDismiss={dismissComposer} onSaveDraft={saveDraft} onPublish={publish} />}
  </section>
}
