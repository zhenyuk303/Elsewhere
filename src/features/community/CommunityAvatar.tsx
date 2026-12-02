import type { CommunityContact } from './communitySocial'

export function CommunityAvatar({ contact, className }: { contact: CommunityContact; className: string }) {
  return <span className={`community-avatar ${className}`} aria-hidden="true">
    {contact.avatar ? <img src={contact.avatar} alt="" loading="lazy" decoding="async" />
      : contact.initials}
  </span>
}
