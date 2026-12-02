import avatarFiles from './community-avatars.json'
import type { CommunityContact } from './communitySocial'

const avatars: Readonly<Partial<Record<string, string>>> = avatarFiles

export function CommunityAvatar({ contact, className }: { contact: CommunityContact; className: string }) {
  const file = avatars[contact.id]

  return <span className={`community-avatar ${className}`} aria-hidden="true">
    {file ? <img src={`${import.meta.env.BASE_URL}images/avatars/${file}`} alt="" loading="lazy" decoding="async" />
      : contact.initials}
  </span>
}
