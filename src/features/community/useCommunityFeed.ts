import { useEffect, useState } from 'react'
import { serverCommunity, type FeedSection, type FeedPost } from './communityApi'

export function useCommunityFeed(section: FeedSection | 'messages', query: string, revision: number, enabled: boolean) {
  const search = section === 'search' ? query.trim() : ''
  const context = JSON.stringify([section, search, revision])
  const [batch, setBatch] = useState<{ context: string; cursor: string | null; version: number }>()
  const activeBatch = batch?.context === context ? batch : undefined
  const start = activeBatch?.cursor ?? null
  const key = JSON.stringify([context, start, activeBatch?.version ?? 0])
  const [data, setData] = useState({ key: '', posts: [] as FeedPost[], nextCursor: null as string | null, error: '' })
  const [loadingMore, setLoadingMore] = useState(false)
  const shouldLoad = enabled && section !== 'messages' && (section !== 'search' || search !== '')

  useEffect(() => {
    if (!enabled || section === 'messages' || (section === 'search' && !search)) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void serverCommunity.feed(section, search, start, controller.signal).then(page => {
        if (!controller.signal.aborted) setData({ key, ...page, error: '' })
      }).catch(error => {
        if (!controller.signal.aborted) setData({ key, posts: [], nextCursor: null, error: error.message })
      })
    }, section === 'search' ? 220 : 0)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [enabled, key, section, search, start])

  async function loadMore() {
    if (section === 'messages' || data.key !== key || !data.nextCursor || loadingMore) return
    const cursor = data.nextCursor
    setLoadingMore(true)
    try {
      const page = await serverCommunity.feed(section, search, cursor)
      setData(current => current.key === key && current.nextCursor === cursor
        ? { key, posts: [...current.posts, ...page.posts], nextCursor: page.nextCursor, error: '' } : current)
    } catch (error) {
      setData(current => current.key === key ? { ...current, error: error instanceof Error ? error.message : 'Could not load more posts.' } : current)
    } finally { setLoadingMore(false) }
  }

  function like(id: string, liked: boolean) {
    setData(current => current.key !== key ? current : ({
      ...current,
      posts: current.posts.flatMap(post => {
        if (post.id !== id || post.liked === liked) return [post]
        if (section === 'likes' && !liked) return []
        return [{ ...post, liked, likeCount: post.likeCount + (liked ? 1 : -1) }]
      }),
    }))
  }

  return {
    posts: shouldLoad && data.key === key ? data.posts : [],
    pending: shouldLoad && data.key !== key,
    error: shouldLoad && data.key === key ? data.error : '',
    hasMore: shouldLoad && data.key === key && !!data.nextCursor,
    loadingMore, loadMore, like,
    refresh() {
      setBatch({ context, cursor: data.key === key ? data.nextCursor : null, version: (activeBatch?.version ?? 0) + 1 })
    },
  }
}
