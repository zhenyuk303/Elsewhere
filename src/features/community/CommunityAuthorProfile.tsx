import { useId } from 'react'
import { useAnchoredDialog } from '../../components/useAnchoredDialog'
import type { CommunityPost } from './communityData'
import type { CommunityContact } from './communitySocial'
import { CommunityAvatar } from './CommunityAvatar'
import { CommunityIcon } from './CommunityIcon'
import { PresenceBadge } from './CommunityRealtime'
import './community-social.css'

export function CommunityAuthorProfile({ contact, anchor, posts, own, followed, loading, error, livePeer, onFollow, onMessage, onPost, onDismiss }: {
  contact: CommunityContact
  anchor: HTMLButtonElement
  posts: CommunityPost[]
  own: boolean
  followed: boolean
  loading: boolean
  error: string
  livePeer?: number
  onFollow: () => void
  onMessage?: () => void
  onPost: (postId: string) => void
  onDismiss: () => void
}) {
  const heading = useId()
  const postsHeading = useId()
  const { dialogRef, close, backdropProps } = useAnchoredDialog({
    anchor, onClose: onDismiss, initialFocus: '.community-profile-close', motion: 'card',
  })

  return <dialog ref={dialogRef} className="community-author-profile" aria-labelledby={heading} {...backdropProps}
    onCancel={event => { event.preventDefault(); close() }}>
    <div className="community-profile-content">
      <header className="community-profile-head">
        <CommunityAvatar contact={contact} className="community-author-avatar" />
        <h2 id={heading}>{contact.name}</h2>
        {livePeer !== undefined && <PresenceBadge peer={livePeer} />}
        {!own && <div className="community-profile-actions">
          <button type="button" className="community-follow" data-followed={followed} disabled={loading} onClick={onFollow}>
            {followed ? 'Unfollow' : 'Follow'}
          </button>
          {(followed || livePeer !== undefined) && onMessage &&
            <button type="button" className="community-message-author" disabled={loading} onClick={() => close(onMessage)}>Message</button>}
        </div>}
        {error && <p className="community-social-error" role="status">{error}</p>}
      </header>
      <section className="community-profile-posts" aria-labelledby={postsHeading}>
        <h3 id={postsHeading}>Posts <span>{posts.length}</span></h3>
        <ul>
          {posts.map(post => {
            const photo = post.photos[0] ?? post.attachment?.photos[0]
            const place = post.city || post.province
            return <li key={post.id}>
              <button type="button" onClick={() => close(() => onPost(post.id))}>
                {photo && <img src={photo.thumbnailSrc || photo.src} alt="" loading="lazy" decoding="async" />}
                <span>
                  <strong>{post.title}</strong>
                  {place && <span>{place}</span>}
                </span>
              </button>
            </li>
          })}
        </ul>
      </section>
    </div>
    <button type="button" className="community-profile-close" aria-label="Close author profile" onClick={() => close()}>
      <CommunityIcon name="close" />
    </button>
  </dialog>
}
