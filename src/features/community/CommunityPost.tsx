import { useId, type MouseEvent } from 'react'
import { useAnchoredDialog } from '../../components/useAnchoredDialog'
import { GuideItinerary } from '../guides/GuideItinerary'
import { CommunityAvatar } from './CommunityAvatar'
import { CommunityIcon } from './CommunityIcon'
import { CommunityPostComments } from './CommunityPostComments'
import { EditorialPhotoGallery } from './EditorialPhotoGallery'
import type { CommunityPost as Post } from './communityData'
import { communityAuthor, type CommunityComment } from './communitySocial'
import './community-social.css'

const dateFormat = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

export function formatCommunityDate(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.valueOf()) ? 'Date unavailable' : dateFormat.format(date)
}

function postPhotos(post: Post) {
  return post.photos.length ? post.photos : post.attachment?.photos ?? []
}

function PostLocation({ post }: { post: Post }) {
  const place = post.editorial && post.city && post.province && post.province !== post.city
    ? `${post.city}, ${post.province}` : post.city || post.province || 'Location not set'
  return <span className="community-post-location">
    {post.publishedAt && <time dateTime={post.publishedAt}>{formatCommunityDate(post.publishedAt)}</time>}
    <span>{place}</span>
  </span>
}

type LikeProps = { post: Post; liked: boolean; onLike: (id: string) => void; loading: boolean }

function LikeButton({ post, liked, onLike, loading }: LikeProps) {
  return <button type="button" className="community-like" aria-pressed={liked} disabled={loading}
    aria-label={`Like ${post.title}`} onClick={() => onLike(post.id)}>
    <CommunityIcon name="likes" />
    {!post.editorial && <span>{post.likeCount + Number(liked && !('liked' in post))}</span>}
  </button>
}

export function CommunityPostCard({ post, liked, onLike, loading, priority, onOpen }: LikeProps & {
  priority: boolean
  onOpen: (postId: string, anchor: HTMLButtonElement) => void
}) {
  const photo = postPhotos(post)[0]
  const author = communityAuthor(post)

  function open(event: MouseEvent<HTMLButtonElement>) {
    onOpen(post.id, event.currentTarget)
  }

  return <article className="community-post-card">
    <button type="button" className="community-post-open" onClick={open} aria-label={`Read ${post.title}`}>
      <span className="community-post-cover">
        {photo ? <img src={photo.thumbnailSrc || photo.src} alt={photo.alt} loading={priority ? 'eager' : 'lazy'} decoding="async" /> :
          <span className="community-post-cover-placeholder"><CommunityIcon name="pin" /></span>}
      </span>
      <span className="community-post-copy">
        <span className="community-post-author">
          <CommunityAvatar contact={author} className="community-post-avatar" />
          <span className="community-post-author-name">{author.name}</span>
        </span>
        <span className="community-post-title">{post.title}</span>
        <PostLocation post={post} />
      </span>
    </button>
    <LikeButton post={post} liked={liked} onLike={onLike} loading={loading} />
  </article>
}

export function CommunityPostReader({ post, liked, onLike, loading, anchor, comments, canReply, socialLoading, socialError, onOpenAuthor, onComment, onDismiss }: LikeProps & {
  anchor: HTMLButtonElement
  comments: CommunityComment[]
  canReply: boolean
  socialLoading: boolean
  socialError: string
  onOpenAuthor: (post: Post, anchor: HTMLButtonElement) => void
  onComment: (body: string, replyTo?: string) => void | Promise<void>
  onDismiss: () => void
}) {
  const headingId = useId()
  const { dialogRef, close, backdropProps } = useAnchoredDialog({
    anchor, onClose: onDismiss, initialFocus: '.community-reader-scroll', motion: 'card',
  })
  const images = postPhotos(post)
  const [cover, ...photos] = images
  const author = communityAuthor(post)
  const attachment = post.attachment
  const itinerary = attachment?.kind === 'guide' ? attachment.itinerary : undefined
  const generated = attachment?.itinerarySource === 'generated'

  return <dialog className="community-post-reader" aria-labelledby={headingId} ref={dialogRef}
    {...backdropProps} onCancel={event => { event.preventDefault(); close() }}>
    <div className="community-reader-scroll" tabIndex={-1}>
      {post.editorial && images.length > 1 ? <EditorialPhotoGallery photos={images} /> : (
        cover && <img className="community-reader-cover" src={cover.src} alt={cover.alt} decoding="async" />
      )}
      <article className="community-reader-copy">
        <div className="community-reader-byline">
          <button type="button" className="community-reader-author" onClick={event => onOpenAuthor(post, event.currentTarget)}
            aria-label={`View ${author.name}'s profile`}>
            <CommunityAvatar contact={author} className="community-author-avatar" />{author.name}
          </button>
          <LikeButton post={post} liked={liked} onLike={onLike} loading={loading} />
        </div>
        <h2 id={headingId}>{post.title}</h2>
        <PostLocation post={post} />
        {post.body && <p className="community-reader-body">{post.body}</p>}
        {attachment && (
          <>
            <span className="community-reader-source">
              {attachment.kind === 'guide' ? 'Shared guide' : 'Shared footprint'}
            </span>
            {attachment.body && (!generated || !itinerary?.length) && <p className="community-reader-body">{attachment.body}</p>}
            {!!itinerary?.length && <GuideItinerary days={itinerary} generated={generated} />}
          </>
        )}
        {!post.editorial && photos.length > 0 && <div className="community-reader-photos">
          {photos.map((photo, index) => <img key={index} src={photo.src} alt={photo.alt} loading="lazy" decoding="async" />)}
        </div>}
        <CommunityPostComments comments={comments} authorId={post.ownerId} canReply={canReply} loading={socialLoading}
          error={socialError} onComment={onComment} />
      </article>
    </div>
    <button type="button" className="community-reader-close" aria-label="Close post" onClick={() => close()}>
      <CommunityIcon name="close" />
    </button>
  </dialog>
}
