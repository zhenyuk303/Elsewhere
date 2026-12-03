import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import type { AuthUser } from '../auth/authApi'
import { BrandLogo } from '../brand/BrandLogo'
import { AccountProfileCard } from './AccountProfileCard'
import {
  HOME_ACTION_DELAY_MS,
  HOME_CONTENT_DELAY_MS,
  HOME_COUNTER_EXIT_AT_MS,
  HOME_COUNTER_STOPS,
  HOME_LINE_REVEAL_MS,
  HOME_SLIDE_INTERVAL_MS,
  HOME_SUBPAGE_EXIT_MS,
  SUBPAGE_EXIT_MS,
  homeIntroSlides,
  type HomePhase,
} from './homeIntro'
import { useHomeMarquee } from './useHomeMarquee'
import { WalkerParade } from './WalkerParade'
import './home.css'

const introStyle = {
  '--home-counter-exit-at': `${HOME_COUNTER_EXIT_AT_MS}ms`,
  '--home-content-delay': `${HOME_CONTENT_DELAY_MS}ms`,
  '--home-action-delay': `${HOME_ACTION_DELAY_MS}ms`,
  '--home-line-duration': `${HOME_LINE_REVEAL_MS}ms`,
} as CSSProperties

const digits = Array.from({ length: 10 }, (_, digit) => digit)
const actionEdges = ['top', 'right', 'bottom', 'left'] as const

type Page = 'home' | 'footprints' | 'guides' | 'community'

type HomePageProps = {
  phase: HomePhase
  user?: AuthUser | null
  onUsernameChange?: (user: AuthUser) => void
  onLogout: () => Promise<void>
  onOpenFootprints?: () => void
  onOpenGuides?: () => void
  onOpenCommunity?: () => void
  onReturnHome?: () => void
  footprints?: ReactNode
  guides?: ReactNode
  planner?: ReactNode
  community?: ReactNode
}

function ProfileIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <circle cx="12" cy="8" r="3.25" />
      <path d="M5.7 19c.8-3.5 3-5.3 6.3-5.3s5.5 1.8 6.3 5.3" />
    </svg>
  )
}

function IntroCounter({ phase }: { phase: HomePhase }) {
  const isRunning = phase === 'gallery' || phase === 'lifting'
  const [target, setTarget] = useState<number>(HOME_COUNTER_STOPS[0])

  useEffect(() => {
    if (!isRunning) return

    setTarget(HOME_COUNTER_STOPS[0])
    const timers = HOME_COUNTER_STOPS.slice(1).map((stop, index) =>
      window.setTimeout(() => setTarget(stop), (index + 1) * HOME_SLIDE_INTERVAL_MS),
    )
    return () => timers.forEach((timer) => window.clearTimeout(timer))
  }, [isRunning])

  const count = isRunning ? target : HOME_COUNTER_STOPS[0]

  return (
    <div className="homepage-intro-counter" aria-hidden="true">
      <div className="homepage-counter-window">
        <div className="homepage-counter-reels">
          {[Math.floor(count / 10), count % 10].map((digit, column) => (
            <span className="homepage-counter-column" key={column}>
              <span className="homepage-counter-strip" style={{ '--digit': digit } as CSSProperties}>
                {digits.map((value) => <span key={value}>{value}</span>)}
              </span>
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}

function HomepageMarquee({ phase }: { phase: HomePhase }) {
  const trackRef = useRef<HTMLSpanElement>(null)
  const [hasEntered, setHasEntered] = useState(false)
  useHomeMarquee(trackRef, phase === 'ready' || (phase === 'lifting' && hasEntered))

  return (
    <h1 className="homepage-marquee" id="homepage-title">
      <span className="homepage-marquee-reveal" onAnimationStart={(event) => {
        if (event.target === event.currentTarget) setHasEntered(true)
      }}>
        <span className="homepage-marquee-track" ref={trackRef}>
          <span>FIND YOUR ELSEWHERE</span>
          <span aria-hidden="true">FIND YOUR ELSEWHERE</span>
          <span aria-hidden="true">FIND YOUR ELSEWHERE</span>
        </span>
      </span>
    </h1>
  )
}

export function HomePage({
  phase, user, onUsernameChange, onLogout, onOpenFootprints, onOpenGuides, onOpenCommunity, onReturnHome, footprints, guides, planner, community,
}: HomePageProps) {
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false)
  const [profileCardOwner, setProfileCardOwner] = useState<number | null>(null)
  const [accountAvatar, setAccountAvatar] = useState<{ ownerId: number; url: string | null } | null>(null)
  const [isLogoutPending, setIsLogoutPending] = useState(false)
  const [pendingPage, setPendingPage] = useState<Page | null>(null)
  const [arrivingPage, setArrivingPage] = useState<Page | null>(null)
  const profileMenuRef = useRef<HTMLDivElement>(null)
  const profileButtonRef = useRef<HTMLButtonElement>(null)
  const logoutPendingRef = useRef(false)
  const menuFocusTargetRef = useRef<'first' | 'last'>('first')
  const footprintsButtonRef = useRef<HTMLButtonElement>(null)
  const guidesButtonRef = useRef<HTMLButtonElement>(null)
  const communityButtonRef = useRef<HTMLButtonElement>(null)
  const activePage = community ? 'community' : planner ? 'planner' : guides ? 'guides' : footprints ? 'footprints' : 'home'
  const hasSubpage = activePage !== 'home'
  const isLeaving = pendingPage !== null
  const exitMs = hasSubpage ? SUBPAGE_EXIT_MS : HOME_SUBPAGE_EXIT_MS
  const openPages = { home: onReturnHome, footprints: onOpenFootprints, guides: onOpenGuides, community: onOpenCommunity }
  const isInteractive = phase === 'lifting' || phase === 'ready'
  const isHidden = phase === 'primed'
  const isInteractionLocked = !isInteractive
  const isProfileCardOpen = isInteractive && user?.id === profileCardOwner
  const avatarUrl = accountAvatar && accountAvatar.ownerId === user?.id
    ? accountAvatar.url
    : user?.avatarUrl

  useLayoutEffect(() => {
    if (isHidden || hasSubpage) return
    document.body.classList.add('home-view')
    return () => document.body.classList.remove('home-view')
  }, [isHidden, hasSubpage])

  useLayoutEffect(() => {
    if (window.scrollY) window.scrollTo({ top: 0, behavior: 'instant' })
  }, [activePage])

  function commitPage(destination: Page, animate: boolean) {
    setPendingPage(null)
    // Footprints plays its own opening sequence.
    setArrivingPage(animate && destination !== 'footprints' ? destination : null)
    openPages[destination]?.()
  }

  const finishExit = useEffectEvent((animate: boolean) => {
    if (pendingPage) commitPage(pendingPage, animate)
  })

  useEffect(() => {
    if (!isLeaving) return
    // Keep one exit running when the user changes the destination mid-animation.
    const timer = window.setTimeout(() => finishExit(true), exitMs)
    const preference = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    const skipExit = (event: MediaQueryListEvent) => {
      if (event.matches) finishExit(false)
    }
    preference?.addEventListener?.('change', skipExit)
    return () => {
      window.clearTimeout(timer)
      preference?.removeEventListener?.('change', skipExit)
    }
  }, [exitMs, isLeaving])

  function openPage(destination: Page) {
    if (!isInteractive || !openPages[destination]) return
    if (activePage === destination) {
      setPendingPage(null)
      return
    }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      commitPage(destination, false)
      return
    }
    setPendingPage(destination)
  }

  function returnHome() {
    const triggerPage = hasSubpage ? activePage : pendingPage
    const trigger = triggerPage === 'community' ? communityButtonRef
      : triggerPage === 'guides' || triggerPage === 'planner' ? guidesButtonRef : footprintsButtonRef
    openPage('home')
    trigger.current?.focus({ preventScroll: true })
  }

  useEffect(() => {
    if (isInteractive || !isProfileMenuOpen) return
    setIsProfileMenuOpen(false)
  }, [isInteractive, isProfileMenuOpen])

  useEffect(() => {
    if (!isProfileMenuOpen) return

    const menuItems = getMenuItems()
    const initialItem =
      menuFocusTargetRef.current === 'last'
        ? menuItems.at(-1)
        : menuItems[0]
    initialItem?.focus({ preventScroll: true })

    function handlePointerDown(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !profileMenuRef.current?.contains(event.target)
      ) {
        setIsProfileMenuOpen(false)
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      closeProfileMenu(true)
    }

    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isProfileMenuOpen])

  function getMenuItems() {
    return Array.from(
      profileMenuRef.current?.querySelectorAll<HTMLButtonElement>(
        '[role="menuitem"]:not(:disabled)',
      ) ?? [],
    )
  }

  function openProfileMenu(focusTarget: 'first' | 'last' = 'first') {
    if (!isInteractive) return
    setProfileCardOwner(null)
    menuFocusTargetRef.current = focusTarget
    setIsProfileMenuOpen(true)
  }

  function closeProfileMenu(restoreFocus = false) {
    setIsProfileMenuOpen(false)
    if (restoreFocus) profileButtonRef.current?.focus({ preventScroll: true })
  }

  function handleProfileClick() {
    if (!isInteractive) return
    if (user && profileCardOwner === user.id) {
      setProfileCardOwner(null)
      return
    }
    if (isProfileMenuOpen) {
      closeProfileMenu(true)
      return
    }
    openProfileMenu()
  }

  function handleProfileKeyDown(event: ReactKeyboardEvent) {
    if (!isInteractive) return
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    openProfileMenu(event.key === 'ArrowUp' ? 'last' : 'first')
  }

  function handleMenuKeyDown(event: ReactKeyboardEvent) {
    if (event.key === 'Tab') {
      closeProfileMenu(true)
      return
    }

    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const menuItems = getMenuItems()
    const currentIndex = menuItems.indexOf(
      document.activeElement as HTMLButtonElement,
    )
    const direction = event.key === 'ArrowDown' ? 1 : -1
    const nextIndex =
      (currentIndex + direction + menuItems.length) % menuItems.length
    menuItems[nextIndex]?.focus()
  }

  async function handleLogout() {
    if (logoutPendingRef.current) return
    logoutPendingRef.current = true
    setIsLogoutPending(true)
    try {
      await onLogout()
      closeProfileMenu(true)
    } catch {
      // Keep the menu open so a failed logout can be retried.
    } finally {
      logoutPendingRef.current = false
      setIsLogoutPending(false)
    }
  }

  return (
    <main
      className={`homepage homepage--${hasSubpage ? activePage : phase}`}
      style={{ ...introStyle, '--page-exit-duration': `${exitMs}ms` } as CSSProperties}
      data-home-phase={phase}
      data-page={activePage}
      data-page-transition={isLeaving ? 'leaving' : undefined}
      data-page-arriving={arrivingPage === activePage || undefined}
      aria-labelledby={`${hasSubpage ? activePage : 'homepage'}-title`}
      aria-hidden={isHidden ? true : undefined}
      inert={isInteractionLocked ? true : undefined}
    >
      <div
        className="homepage-warm-reveal"
        aria-hidden={isInteractionLocked ? true : undefined}
      >
        <nav
          className="homepage-nav"
          aria-label="Primary navigation"
          aria-hidden={isInteractionLocked ? true : undefined}
        >
          {onReturnHome || hasSubpage ? (
            <button type="button" className="homepage-brand-home" aria-label="Elsewhere home"
              disabled={!hasSubpage && !isLeaving} onClick={returnHome}>
              <BrandLogo className="homepage-brand homepage-reveal-line" decorative />
            </button>
          ) : <BrandLogo className="homepage-brand homepage-reveal-line" />}
          <div className="homepage-nav-right">
            <button className="homepage-nav-action" type="button" ref={footprintsButtonRef}
              aria-current={footprints ? 'page' : undefined} onClick={() => openPage('footprints')}>
              <span className="homepage-reveal-line">Footprints</span>
            </button>
            <button className="homepage-nav-action" type="button" ref={guidesButtonRef}
              aria-current={guides || planner ? 'page' : undefined} onClick={() => openPage('guides')}>
              <span className="homepage-reveal-line">Guides</span>
            </button>
            <button className="homepage-nav-action" type="button" ref={communityButtonRef}
              aria-current={community ? 'page' : undefined} onClick={() => openPage('community')}>
              <span className="homepage-reveal-line">Community</span>
            </button>
          </div>
          <div className="homepage-profile-wrap" ref={profileMenuRef}>
            <button
              className="homepage-profile"
              type="button"
              aria-label="User profile"
              aria-haspopup="menu"
              aria-expanded={isProfileMenuOpen}
              aria-controls="homepage-profile-menu"
              ref={profileButtonRef}
              onClick={handleProfileClick}
              onKeyDown={handleProfileKeyDown}
            >
              {user && avatarUrl ? <img src={avatarUrl} alt=""
                onError={() => setAccountAvatar({ ownerId: user.id, url: null })} /> : <ProfileIcon />}
            </button>
            {isInteractive && <div
              className="homepage-profile-menu"
              id="homepage-profile-menu"
              role="menu"
              aria-label="User menu"
              aria-hidden={!isProfileMenuOpen || undefined}
              inert={!isProfileMenuOpen}
              hidden={isProfileCardOpen}
              onKeyDown={handleMenuKeyDown}
            >
              <button
                className="homepage-profile-menu-item"
                type="button"
                role="menuitem"
                aria-haspopup="dialog"
                onClick={() => {
                  closeProfileMenu(!user)
                  if (user) setProfileCardOwner(user.id)
                }}
              >
                <span className="homepage-profile-menu-text">Personal homepage</span>
              </button>
              <button
                className="homepage-profile-menu-item"
                type="button"
                role="menuitem"
                disabled={isLogoutPending}
                onClick={handleLogout}
              >
                <span className="homepage-profile-menu-text">Log out</span>
              </button>
            </div>}
            {user && isProfileCardOpen && (
              <AccountProfileCard username={user.username} anchor={profileButtonRef.current}
                onAvatarChange={url => setAccountAvatar({ ownerId: user.id, url })}
                onUsernameChange={onUsernameChange}
                onDismiss={restoreFocus => {
                  setProfileCardOwner(null)
                  if (restoreFocus) profileButtonRef.current?.focus({ preventScroll: true })
                }} />
            )}
          </div>
        </nav>

        <div
          className="homepage-route-stage"
          key={activePage}
          inert={isLeaving || undefined}
          onAnimationEnd={(event) => {
            if (event.animationName === 'homepage-content-arrive' || event.animationName === 'homepage-subpage-arrive') {
              setArrivingPage(null)
            }
          }}
        >
          {community ?? planner ?? guides ?? footprints ?? (
            <div className="homepage-route-content">
              <HomepageMarquee phase={phase} />

              {phase === 'ready' ? <WalkerParade /> : null}

              <section
                className="homepage-final-copy"
                aria-hidden={phase === 'gallery' || phase === 'primed' ? true : undefined}
              >
                <p>
                  <span className="homepage-reveal-line">Follow the places that move you.</span>
                  <span className="homepage-reveal-line">Keep the moments that stay.</span>
                </p>
                <button className="homepage-primary-action" type="button" onClick={() => openPage('footprints')}>
                  <span className="homepage-action-outline" aria-hidden="true">
                    {actionEdges.map((edge) => <span data-edge={edge} key={edge} />)}
                  </span>
                  <span className="homepage-action-label homepage-reveal-line">BEGIN THE JOURNEY</span>
                </button>
              </section>

              <footer className="homepage-footer">
                <p className="homepage-credit homepage-reveal-line"><BrandLogo /><span>· 2026</span></p>
              </footer>
            </div>
          )}
        </div>
      </div>

      {!hasSubpage && <>
      <div className="homepage-indigo-curtain" aria-hidden="true" />

      <div className="homepage-intro-visual">
        {homeIntroSlides.map((slide, index) => (
          <div
            className="homepage-intro-frame"
            data-slide-index={index}
            key={slide.id}
            style={{ '--frame-delay': `${index * HOME_SLIDE_INTERVAL_MS}ms` } as CSSProperties}
          >
            <img
              className="homepage-intro-image"
              src={slide.src}
              alt={slide.alt}
              decoding="async"
              loading="eager"
            />
          </div>
        ))}
      </div>

      <IntroCounter phase={phase} />
      </>}
    </main>
  )
}
