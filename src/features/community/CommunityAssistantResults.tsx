import { useId } from 'react'
import type { CommunityPhoto, CommunityPost } from './communityData'

type SearchStatus = 'not_requested' | 'found' | 'empty' | 'unavailable' | 'not_configured'

export type RelatedPost = {
  id: string
  source: 'editorial' | 'published'
  title: string
  author: string
  location: string
  excerpt: string
  cover?: CommunityPhoto | null
}

export type CommunityAssistantSearch = {
  communityStatus: SearchStatus
  publishedStatus: SearchStatus
  webStatus: SearchStatus
  modelStatus: 'ok' | 'offline' | 'unavailable' | 'not_requested'
  posts: RelatedPost[]
  sources: { title: string; url: string; host: string; publishedAt: string; excerpt: string }[]
}

export function CommunityAssistantResults({ search, localPosts, onOpen }: {
  search: CommunityAssistantSearch
  localPosts: readonly CommunityPost[]
  onOpen: (post: RelatedPost, anchor: HTMLButtonElement) => void
}) {
  const id = useId()
  const { communityStatus, webStatus, modelStatus, posts, sources } = search
  return (
    <>
      {communityStatus !== 'not_requested' && <section className="community-assistant-related" aria-labelledby={`${id}-posts`}>
        <h3 id={`${id}-posts`}>Related posts</h3>
        {!posts.length && communityStatus === 'empty' && <p>No matching posts.</p>}
        {!posts.length && communityStatus === 'unavailable' && <p>Community search is temporarily unavailable.</p>}
        {!!posts.length && (
          <ol className="community-assistant-sources">
            {posts.map((post, index) => {
              const photo = post.cover ?? localPosts.find(item => item.id === post.id)?.photos[0]
              return (
                <li key={post.id}>
                  <button type="button" className="community-assistant-post" onClick={event => onOpen(post, event.currentTarget)}>
                    {photo && <img src={photo.thumbnailSrc ?? photo.src} alt="" loading="lazy" />}
                    <span>
                      <span className="community-assistant-source-meta">[P{index + 1}] {post.source === 'editorial' ? 'Editorial' : 'Community'}</span>
                      <strong>{post.title}</strong>
                      <span>{[post.author, post.location].filter(Boolean).join(' · ')}</span>
                      {post.excerpt && <span className="community-assistant-excerpt">{post.excerpt}</span>}
                    </span>
                  </button>
                </li>
              )
            })}
          </ol>
        )}
      </section>}
      {webStatus !== 'not_requested' && (
        <section className="community-assistant-related" aria-labelledby={`${id}-web`}>
          <h3 id={`${id}-web`}>Web sources</h3>
          {webStatus === 'not_configured' && <p>Web search is not configured.</p>}
          {webStatus === 'empty' && <p>No matching web sources.</p>}
          {webStatus === 'unavailable' && <p>Web search is temporarily unavailable.</p>}
          {!!sources.length && (
            <ol className="community-assistant-sources">
              {sources.map((source, index) => (
                <li key={source.url}>
                  <a className="community-assistant-post" href={source.url} target="_blank" rel="noopener noreferrer">
                    <span>
                      <strong>[W{index + 1}] {source.title}</strong>
                      <span>{[source.host, source.publishedAt].filter(Boolean).join(' · ')}</span>
                      <span className="community-assistant-excerpt">{source.excerpt}</span>
                    </span>
                  </a>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}
      {modelStatus === 'offline' && (
        <p className="assistant-conversation__status" role="status">AI 暂时连不上。如果 GPU 实例未开机，请在开机后重试。已找到的来源仍可查看。</p>
      )}
      {modelStatus === 'unavailable' && <p className="assistant-conversation__status">AI summary unavailable. Retrieved sources are still shown.</p>}
    </>
  )
}
