import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import type { AuthUser } from '../auth/authApi'
import { travelRequest } from '../travel/travelApi'
import './account-profile-card.css'

const profileStats = [
  ['footprints', 'Footprints'],
  ['guides', 'Guides'],
  ['posts', 'Posts'],
  ['followers', 'Followers'],
  ['following', 'Following'],
  ['likesGiven', 'Posts liked'],
  ['likesReceived', 'Total likes received'],
] as const

type AccountProfile = {
  username: string
  avatarUrl: string | null
  stats: Record<typeof profileStats[number][0], number>
}

const avatarTypes = ['image/jpeg', 'image/png', 'image/webp']
const avatarSize = 320
const validUsername = /^[A-Za-z0-9._-]{2,30}$/
const statNumber = new Intl.NumberFormat('en')

async function prepareAvatar(file: File): Promise<Blob> {
  if (!avatarTypes.includes(file.type)) throw new Error('Choose a JPEG, PNG or WebP image.')
  if (file.size > 20 * 1024 * 1024) throw new Error('Choose an image smaller than 20 MB.')

  const source = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = source
    await image.decode().catch(() => { throw new Error('Could not open this image. Try another file.') })
    const edge = Math.min(image.naturalWidth, image.naturalHeight)
    if (edge === 0) throw new Error('Could not open this image. Try another file.')
    const canvas = document.createElement('canvas')
    canvas.width = avatarSize
    canvas.height = avatarSize
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Could not prepare this image.')
    context.fillStyle = '#f3f0ea'
    context.fillRect(0, 0, avatarSize, avatarSize)
    context.drawImage(image, (image.naturalWidth - edge) / 2, (image.naturalHeight - edge) / 2,
      edge, edge, 0, 0, avatarSize, avatarSize)
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(blob => {
        if (blob?.type === 'image/jpeg') resolve(blob)
        else reject(new Error('Could not prepare this image as a JPEG.'))
      }, 'image/jpeg', 0.88)
    })
  } finally {
    URL.revokeObjectURL(source)
  }
}

export function AccountProfileCard({ username, anchor, onAvatarChange, onUsernameChange, onDismiss }: {
  username: string
  anchor: HTMLButtonElement | null
  onAvatarChange: (avatarUrl: string | null) => void
  onUsernameChange?: (user: AuthUser) => void
  onDismiss: (restoreFocus: boolean) => void
}) {
  const [profile, setProfile] = useState<AccountProfile | null>(null)
  const [loadError, setLoadError] = useState('')
  const [request, setRequest] = useState(0)
  const [avatarStatus, setAvatarStatus] = useState<'idle' | 'saving' | 'saved'>('idle')
  const [avatarError, setAvatarError] = useState('')
  const [brokenAvatar, setBrokenAvatar] = useState<string | null>(null)
  const [usernameDraft, setUsernameDraft] = useState<string | null>(null)
  const [usernameStatus, setUsernameStatus] = useState<'idle' | 'saving' | 'saved'>('idle')
  const [usernameError, setUsernameError] = useState('')
  const usernameInputId = useId()
  const usernameInput = useRef<HTMLInputElement>(null)
  const usernameAction = useRef<HTMLButtonElement>(null)
  const renamePending = useRef(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const avatarUpload = useRef<AbortController | null>(null)
  const cardRef = useRef<HTMLElement>(null)
  const applyLoadedAvatar = useEffectEvent(onAvatarChange)
  const dismiss = useEffectEvent(onDismiss)
  const editingUsername = usernameDraft !== null
  const savingUsername = usernameStatus === 'saving'

  useLayoutEffect(() => {
    const card = cardRef.current
    if (!card) return
    card.focus({ preventScroll: true })

    function closeOutside(event: Event) {
      if (event.target instanceof Node && !card?.contains(event.target) && !anchor?.contains(event.target)) dismiss(false)
    }

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      dismiss(true)
    }

    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('focusin', closeOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('focusin', closeOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [anchor])

  useLayoutEffect(() => {
    if (editingUsername) {
      usernameInput.current?.focus({ preventScroll: true })
      usernameInput.current?.select()
    }
  }, [editingUsername])

  useEffect(() => {
    const controller = new AbortController()
    void travelRequest<AccountProfile>('/profile', 'GET', undefined, controller.signal).then(account => {
      if (controller.signal.aborted) return
      setProfile(account)
      applyLoadedAvatar(account.avatarUrl)
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return
      setLoadError(error instanceof Error ? error.message : 'Could not load your profile.')
    })
    return () => controller.abort()
  }, [request])

  useEffect(() => () => avatarUpload.current?.abort(), [])

  async function changeAvatar(file: File) {
    if (!profile || avatarUpload.current) return
    const controller = new AbortController()
    avatarUpload.current = controller
    setAvatarStatus('saving')
    setAvatarError('')
    try {
      const jpeg = await prepareAvatar(file)
      if (controller.signal.aborted) return
      const response = await fetch('/api/profile/avatar', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'image/jpeg', 'X-Elsewhere-Request': '1' },
        body: jpeg,
        signal: controller.signal,
      })
      const result = await response.json().catch(() => null) as { avatarUrl?: string; message?: string } | null
      if (!response.ok || !result?.avatarUrl) throw new Error(result?.message ?? 'Could not save your avatar. Try again.')
      if (controller.signal.aborted) return
      const avatarUrl = result.avatarUrl
      setProfile(previous => previous && { ...previous, avatarUrl })
      setBrokenAvatar(null)
      onAvatarChange(avatarUrl)
      setAvatarStatus('saved')
    } catch (error) {
      if (controller.signal.aborted) return
      setAvatarStatus('idle')
      setAvatarError(error instanceof Error ? error.message : 'Could not save your avatar. Try again.')
    } finally {
      avatarUpload.current = null
    }
  }

  function closeUsernameForm() {
    setUsernameDraft(null)
    setUsernameError('')
    usernameAction.current?.focus({ preventScroll: true })
  }

  async function changeUsername(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!profile || usernameDraft === null || renamePending.current) return
    const nextUsername = usernameDraft.trim()
    if (!validUsername.test(nextUsername)) {
      setUsernameError('Use 2–30 letters, numbers, dots, underscores or hyphens.')
      usernameInput.current?.focus()
      return
    }
    if (nextUsername === profile.username) {
      closeUsernameForm()
      return
    }

    renamePending.current = true
    setUsernameStatus('saving')
    setUsernameError('')
    try {
      const updated = await travelRequest<AuthUser>('/profile/username', 'PUT', { username: nextUsername })
      onUsernameChange?.(updated)
      if (!cardRef.current) return
      setProfile(previous => previous && { ...previous, username: updated.username })
      closeUsernameForm()
      setUsernameStatus('saved')
    } catch (error) {
      if (!cardRef.current) return
      setUsernameError(error instanceof Error ? error.message : 'Could not save your username. Try again.')
      setUsernameStatus('idle')
    } finally {
      renamePending.current = false
    }
  }

  const name = profile?.username ?? username
  const avatar = profile?.avatarUrl

  return <section className="account-profile-card" role="dialog" aria-label="Personal profile" ref={cardRef} tabIndex={-1}>
    <button className="account-profile-close" type="button" aria-label="Close personal profile" onClick={() => onDismiss(true)}>
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
        <path d="m6 6 12 12M18 6 6 18" />
      </svg>
    </button>
    <header className="account-profile-header">
      <span className="account-profile-avatar" aria-hidden="true">
        {avatar && avatar !== brokenAvatar
          ? <img src={avatar} alt="" onError={() => setBrokenAvatar(avatar)} />
          : Array.from(name.trim())[0]?.toUpperCase()}
      </span>
      <div>
        <h2>{name}</h2>
        <input ref={fileInput} type="file" accept={avatarTypes.join(',')} hidden onChange={event => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) void changeAvatar(file)
        }} />
        <div className="account-profile-actions">
          <button className="account-profile-action" type="button" disabled={!profile || avatarStatus === 'saving'}
            onClick={() => fileInput.current?.click()}>Change avatar</button>
          <button className="account-profile-action" type="button" ref={usernameAction} disabled={!profile}
            aria-expanded={editingUsername} aria-disabled={savingUsername || undefined} onClick={() => {
              if (!profile || renamePending.current) return
              if (editingUsername) closeUsernameForm()
              else {
                setUsernameStatus('idle')
                setUsernameDraft(profile.username)
              }
            }}>Change username</button>
        </div>
      </div>
    </header>
    {editingUsername && <form className="account-profile-username-form" onSubmit={changeUsername} onKeyDown={event => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      if (!renamePending.current) closeUsernameForm()
    }}>
      <label htmlFor={usernameInputId}>Username</label>
      <input id={usernameInputId} ref={usernameInput} autoComplete="username" autoCapitalize="none" spellCheck={false}
        value={usernameDraft ?? ''} readOnly={savingUsername} aria-invalid={!!usernameError}
        aria-describedby={usernameError ? `${usernameInputId}-error` : undefined}
        onChange={event => {
          setUsernameDraft(event.currentTarget.value)
          setUsernameError('')
        }} />
      {usernameError && <p id={`${usernameInputId}-error`} role="alert">{usernameError}</p>}
      <div className="account-profile-username-actions">
        <button type="button" className="account-profile-action" disabled={savingUsername} onClick={closeUsernameForm}>
          Cancel
        </button>
        <button className="account-profile-username-save" type="submit" disabled={savingUsername}>
          {savingUsername ? 'Saving username…' : 'Save username'}
        </button>
      </div>
    </form>}
    {usernameStatus === 'saved' && <p className="account-profile-status" role="status">Username updated.</p>}
    {avatarStatus !== 'idle' && <p className="account-profile-status" role="status">
      {avatarStatus === 'saving' ? 'Saving avatar…' : 'Avatar updated.'}
    </p>}
    {avatarError && <p className="account-profile-status" role="alert">{avatarError}</p>}
    <div className="account-profile-summary">
      <dl className="account-profile-stats" aria-hidden={profile ? undefined : true}>
        {profileStats.map(([key, label]) => <div key={key}>
          <dt>{label}</dt>
          <dd>{profile ? statNumber.format(profile.stats[key]) : '—'}</dd>
        </div>)}
      </dl>
      {!profile && (loadError ? <div className="account-profile-load-error">
        <p role="alert">{loadError}</p>
        <button className="account-profile-action" type="button" onClick={() => {
          setLoadError('')
          setRequest(value => value + 1)
        }}>Try again</button>
      </div> : <p className="account-profile-status account-profile-loading" role="status">Loading profile…</p>)}
    </div>
  </section>
}
