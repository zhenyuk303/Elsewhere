import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HomePage } from './HomePage'
import type { HomePhase } from './homeIntro'

function renderHomePage(
  onLogout: () => Promise<void> = vi.fn().mockResolvedValue(undefined),
  phase: HomePhase = 'ready',
) {
  return render(<HomePage phase={phase} onLogout={onLogout} />)
}

describe('HomePage', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('keeps the same five image nodes through every controlled phase', () => {
    const onLogout = vi.fn().mockResolvedValue(undefined)
    const { container, rerender } = render(
      <HomePage phase="primed" onLogout={onLogout} />,
    )
    const originalImages = Array.from(
      container.querySelectorAll<HTMLImageElement>('.homepage-intro-image'),
    )
    const originalFrames = Array.from(
      container.querySelectorAll<HTMLElement>('.homepage-intro-frame'),
    )

    expect(originalImages).toHaveLength(5)
    expect(originalFrames).toHaveLength(5)
    expect(originalFrames.map((frame) => frame.querySelector('img'))).toEqual(
      originalImages,
    )
    expect(originalImages.map((image) => image.alt)).toEqual([
      'White magnolia blossoms against a deep red wall in Beijing.',
      'A road crossing red and tan desert terrain in Qinghai.',
      'An aerial night view of illuminated streets and towers in Shanghai.',
      'Colorful prayer flags radiating around a golden center in Tibet.',
      'Turquoise desert lakes winding between pale dunes in Xinjiang.',
    ])
    expect(container.querySelector('.homepage-intro-counter')).toBeInTheDocument()

    for (const phase of ['gallery', 'lifting', 'ready'] as HomePhase[]) {
      rerender(<HomePage phase={phase} onLogout={onLogout} />)
      const currentImages = Array.from(
        container.querySelectorAll<HTMLImageElement>('.homepage-intro-image'),
      )
      expect(currentImages).toEqual(originalImages)
      expect(
        Array.from(container.querySelectorAll('.homepage-intro-frame')),
      ).toEqual(originalFrames)
    }
  })

  it('keeps the indigo curtain separate from the warm page and the persistent picture', () => {
    const { container } = renderHomePage()
    const surface = container.querySelector('.homepage-warm-reveal')
    const picture = container.querySelector<HTMLElement>('.homepage-intro-visual')
    const curtain = container.querySelector('.homepage-indigo-curtain')

    expect(surface).toContainElement(screen.getByRole('navigation'))
    expect(surface).toContainElement(
      screen.getByRole('heading', { name: 'FIND YOUR ELSEWHERE' }),
    )
    expect(surface).toContainElement(
      screen.getByRole('button', { name: 'BEGIN THE JOURNEY' }),
    )
    expect(surface).toContainElement(screen.getByText('· 2026'))
    expect(surface).not.toContainElement(picture)
    expect(curtain).toBeInTheDocument()
    expect(curtain).toHaveAttribute('aria-hidden', 'true')
    expect(curtain?.parentElement).toBe(surface?.parentElement)
    expect(curtain).not.toContainElement(picture)
  })

  it('rolls fixed digit columns to the five scene targets and cleans up on unmount', () => {
    const onLogout = vi.fn().mockResolvedValue(undefined)
    const { container, rerender, unmount } = render(
      <HomePage phase="primed" onLogout={onLogout} />,
    )
    const counter = container.querySelector('.homepage-intro-counter')
    const columns = Array.from(counter?.querySelectorAll<HTMLElement>('.homepage-counter-strip') ?? [])
    const targetDigits = () => columns.map((column) => column.style.getPropertyValue('--digit')).join('')

    expect(columns.map((column) => column.textContent)).toEqual([
      '0123456789', '0123456789',
    ])
    expect(targetDigits()).toBe('27')
    expect(vi.getTimerCount()).toBe(0)

    rerender(<HomePage phase="gallery" onLogout={onLogout} />)
    for (const target of ['42', '68', '92', '99']) {
      act(() => vi.advanceTimersByTime(500))
      expect(targetDigits()).toBe(target)
    }

    rerender(<HomePage phase="lifting" onLogout={onLogout} />)
    expect(targetDigits()).toBe('99')
    expect(Array.from(counter!.querySelectorAll('.homepage-counter-strip'))).toEqual(columns)

    rerender(<HomePage phase="primed" onLogout={onLogout} />)
    rerender(<HomePage phase="gallery" onLogout={onLogout} />)
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('gives the journey button four decorative edges and an independent accessible label', () => {
    renderHomePage()
    const button = screen.getByRole('button', { name: 'BEGIN THE JOURNEY' })
    expect(button.querySelector('.homepage-action-label')).toHaveTextContent('BEGIN THE JOURNEY')
    expect(Array.from(button.querySelectorAll('[aria-hidden="true"] [data-edge]'),
      (edge) => edge.getAttribute('data-edge'),
    )).toEqual(['top', 'right', 'bottom', 'left'])
  })

  it('locks primed and gallery states and unlocks interaction while lifting', () => {
    const onLogout = vi.fn().mockResolvedValue(undefined)
    const { container, rerender } = render(
      <HomePage phase="primed" onLogout={onLogout} />,
    )
    const homepage = container.querySelector('.homepage') as HTMLElement
    const profile = screen.getByRole('button', {
      name: 'User profile',
      hidden: true,
    })

    expect(homepage).toHaveAttribute('inert')
    expect(homepage).toHaveAttribute('aria-hidden', 'true')
    expect(window.getComputedStyle(homepage).pointerEvents).toBe('none')
    fireEvent.click(profile)
    expect(screen.queryByRole('menu', { hidden: true })).not.toBeInTheDocument()

    rerender(<HomePage phase="gallery" onLogout={onLogout} />)
    expect(homepage).toHaveAttribute('inert')
    expect(homepage).not.toHaveAttribute('aria-hidden')
    expect(window.getComputedStyle(homepage).pointerEvents).toBe('none')

    rerender(<HomePage phase="lifting" onLogout={onLogout} />)
    expect(homepage).not.toHaveAttribute('inert')
    expect(homepage).not.toHaveAttribute('aria-hidden')
    expect(window.getComputedStyle(homepage).pointerEvents).toBe('auto')
    fireEvent.click(profile)
    expect(screen.getByRole('menu')).toBeInTheDocument()
  })

  it('places the logo left and all four navigation controls right', () => {
    const { container } = renderHomePage()

    const navigation = screen.getByRole('navigation', {
      name: 'Primary navigation',
    })
    const logo = within(navigation).getByRole('img', { name: 'ELSEWHERE' })
    expect(navigation.firstElementChild).toContainElement(logo)
    expect(
      within(navigation)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label') ?? button.textContent?.trim()),
    ).toEqual(['Footprints', 'Guides', 'Community', 'User profile'])
    const footer = container.querySelector('.homepage-footer')
    expect(footer).not.toContainElement(
      screen.getByRole('button', { name: 'Guides' }),
    )
    expect(footer).not.toContainElement(
      screen.getByRole('button', { name: 'User profile' }),
    )
    expect(
      screen.getByRole('heading', { name: 'FIND YOUR ELSEWHERE' }),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Follow the places that move you.'),
    ).toBeInTheDocument()
    expect(screen.getByText('Keep the moments that stay.')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'BEGIN THE JOURNEY' }),
    ).toBeInTheDocument()
    const credit = container.querySelector('.homepage-credit') as HTMLElement
    expect(within(credit).getByRole('img', { name: 'ELSEWHERE' })).toBeInTheDocument()
    expect(within(credit).getByText('· 2026')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'FIND YOUR ELSEWHERE' }).querySelector('.brand-logo')).toBeNull()
  })

  it('does not schedule phase work from inside the component', () => {
    const { unmount } = renderHomePage()

    expect(vi.getTimerCount()).toBe(0)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('starts the walking parade only after App enters ready', () => {
    const onLogout = vi.fn().mockResolvedValue(undefined)
    const { container, rerender } = render(
      <HomePage phase="primed" onLogout={onLogout} />,
    )
    for (const phase of ['primed', 'gallery', 'lifting'] as HomePhase[]) {
      rerender(<HomePage phase={phase} onLogout={onLogout} />)
      expect(container.querySelector('.walker-lane')).toBeNull()
    }
    rerender(<HomePage phase="ready" onLogout={onLogout} />)
    const lane = container.querySelector('.walker-lane')
    expect(lane).toBeInTheDocument()
    expect(lane).toHaveAttribute('aria-hidden', 'true')
    expect(lane?.querySelectorAll('.walker-crossing')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'User profile' })).toBeEnabled()
  })

  it('keeps profile and navigation hooks static', () => {
    renderHomePage()

    expect(
      screen.getByRole('button', { name: 'Footprints' }),
    ).toHaveAttribute('type', 'button')
    expect(screen.getByRole('button', { name: 'Guides' })).toHaveAttribute(
      'type',
      'button',
    )
    expect(
      screen.getByRole('button', { name: 'Community' }),
    ).toHaveAttribute('type', 'button')
    expect(screen.queryAllByRole('link')).toHaveLength(0)
  })

  it('toggles an accessible profile menu with the requested actions', () => {
    renderHomePage()
    const profile = screen.getByRole('button', { name: 'User profile' })

    expect(profile).toHaveAttribute('aria-haspopup', 'menu')
    expect(profile).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()

    fireEvent.click(profile)
    const menu = screen.getByRole('menu')
    expect(profile).toHaveAttribute('aria-expanded', 'true')
    expect(
      within(menu).getAllByRole('menuitem').map((item) => item.textContent),
    ).toEqual(['Personal homepage', 'Log out'])

    fireEvent.click(profile)
    expect(profile).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('keeps the same menu surface through quick close and reopen', () => {
    renderHomePage()
    const profile = screen.getByRole('button', { name: 'User profile' })
    fireEvent.click(profile)
    const menu = screen.getByRole('menu')

    fireEvent.click(profile)
    expect(menu).toBeInTheDocument()
    expect(menu).toHaveAttribute('inert')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()

    fireEvent.click(profile)
    expect(screen.getByRole('menu')).toBe(menu)
    expect(menu).not.toHaveAttribute('inert')
  })

  it('opens account statistics over the current page and restores focus on close', async () => {
    const user = { id: 17, username: 'Travel Writer' }
    const onReturnHome = vi.fn()
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      username: user.username,
      avatarUrl: null,
      stats: { footprints: 12, guides: 6, posts: 3, likesGiven: 19, followers: 4, following: 5, likesReceived: 27 },
    })))
    render(<HomePage phase="ready" onLogout={vi.fn()} onReturnHome={onReturnHome} user={user}
      community={<p>Community feed preview</p>} />)
    const profile = screen.getByRole('button', { name: 'User profile' })

    fireEvent.click(profile)
    const menu = screen.getByRole('menu')
    await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: 'Personal homepage' })) })

    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(menu).toHaveAttribute('hidden')
    const panel = screen.getByRole('dialog', { name: 'Personal profile' })
    expect(profile.parentElement).toContainElement(panel)
    expect(panel).not.toHaveAttribute('open')
    const card = within(panel)
    expect(card.getByText('Travel Writer')).toBeVisible()
    expect(card.getByText('Posts liked')).toBeVisible()
    expect(card.getByText('19')).toBeVisible()
    expect(card.getByText('Total likes received')).toBeVisible()
    expect(card.getByText('27')).toBeVisible()
    expect(onReturnHome).not.toHaveBeenCalled()
    expect(screen.getByText('Community feed preview')).toBeInTheDocument()

    fireEvent.click(card.getByRole('button', { name: 'Close personal profile' }))
    expect(screen.queryByRole('dialog', { name: 'Personal profile' })).not.toBeInTheDocument()
    expect(profile).toHaveFocus()
  })

  it('dismisses the profile menu outside and with Escape', () => {
    renderHomePage()
    const profile = screen.getByRole('button', { name: 'User profile' })

    fireEvent.click(profile)
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()

    fireEvent.click(profile)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(profile).toHaveFocus()
  })

  it('supports keyboard opening, navigation, and Tab dismissal', () => {
    renderHomePage()
    const profile = screen.getByRole('button', { name: 'User profile' })

    profile.focus()
    fireEvent.keyDown(profile, { key: 'ArrowDown' })
    const personalHomepage = screen.getByRole('menuitem', {
      name: 'Personal homepage',
    })
    const logout = screen.getByRole('menuitem', { name: 'Log out' })
    expect(personalHomepage).toHaveFocus()

    fireEvent.keyDown(personalHomepage, { key: 'ArrowDown' })
    expect(logout).toHaveFocus()
    fireEvent.keyDown(logout, { key: 'ArrowDown' })
    expect(personalHomepage).toHaveFocus()
    fireEvent.keyDown(personalHomepage, { key: 'ArrowUp' })
    expect(logout).toHaveFocus()

    fireEvent.keyDown(logout, { key: 'Tab' })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('blocks duplicate logout submissions while one is pending', async () => {
    let finishLogout: (() => void) | undefined
    const onLogout = vi.fn(
      () => new Promise<void>((resolve) => {
        finishLogout = resolve
      }),
    )
    renderHomePage(onLogout)

    fireEvent.click(screen.getByRole('button', { name: 'User profile' }))
    const logoutButton = screen.getByRole('menuitem', { name: 'Log out' })
    fireEvent.click(logoutButton)
    fireEvent.click(logoutButton)

    expect(onLogout).toHaveBeenCalledTimes(1)
    expect(logoutButton).toBeDisabled()

    await act(async () => finishLogout?.())
  })

  it('keeps a failed logout available for retry', async () => {
    const onLogout = vi.fn().mockRejectedValue(new Error('offline'))
    renderHomePage(onLogout)

    fireEvent.click(screen.getByRole('button', { name: 'User profile' }))
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Log out' }))
      await Promise.resolve()
    })

    expect(
      screen.getByRole('menuitem', { name: 'Log out' }),
    ).toBeEnabled()
    expect(screen.getByRole('menu')).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: 'FIND YOUR ELSEWHERE' }),
    ).toBeInTheDocument()
  })

  it('removes document menu listeners when closed or unmounted', () => {
    const removeSpy = vi.spyOn(document, 'removeEventListener')
    const { unmount } = renderHomePage()

    fireEvent.click(screen.getByRole('button', { name: 'User profile' }))
    unmount()

    expect(removeSpy).toHaveBeenCalledWith('pointerdown', expect.any(Function))
    expect(removeSpy).toHaveBeenCalledWith('keydown', expect.any(Function))
  })

  it('locks document scrolling only while an active homepage is mounted', () => {
    const { unmount } = renderHomePage()

    expect(document.body).toHaveClass('home-view')
    expect(window.getComputedStyle(document.body).overflow).toBe('hidden')
    expect(window.getComputedStyle(document.body).overflowX).toBe('hidden')

    unmount()
    expect(document.body).not.toHaveClass('home-view')
  })

  it('disables the persistent marquee for reduced motion', () => {
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: true }))
    const onLogout = vi.fn().mockResolvedValue(undefined)
    const { container, rerender } = renderHomePage(onLogout, 'primed')
    const track = container.querySelector<HTMLElement>('.homepage-marquee-track')!
    const phrase = track.firstElementChild!
    vi.spyOn(phrase, 'getBoundingClientRect').mockReturnValue({ width: 2400 } as DOMRect)
    track.animate = vi.fn()

    rerender(<HomePage phase="ready" onLogout={onLogout} />)

    expect(track.animate).not.toHaveBeenCalled()
    expect(screen.getByRole('heading', { name: 'FIND YOUR ELSEWHERE' })).toBeVisible()
  })

  it('preserves the marquee position within its repeat when resizing', () => {
    vi.stubGlobal('innerWidth', 1200)
    const onLogout = vi.fn().mockResolvedValue(undefined)
    const { container, rerender, unmount } = renderHomePage(onLogout, 'primed')
    const track = container.querySelector<HTMLElement>('.homepage-marquee-track')!
    const phrase = track.firstElementChild!
    const measure = vi.spyOn(phrase, 'getBoundingClientRect').mockReturnValue({ width: 2400 } as DOMRect)
    const firstLoop = { cancel: vi.fn(), currentTime: 37_500 }
    const nextLoop = { cancel: vi.fn(), currentTime: 0 }
    track.animate = vi.fn().mockReturnValueOnce(firstLoop).mockReturnValueOnce(nextLoop)

    rerender(<HomePage phase="ready" onLogout={onLogout} />)
    expect(track.animate).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ duration: 30_000 }))

    firstLoop.currentTime = 37_500
    vi.stubGlobal('innerWidth', 800)
    measure.mockReturnValue({ width: 1600 } as DOMRect)
    fireEvent(window, new Event('resize'))

    expect(track.animate).toHaveBeenLastCalledWith(expect.any(Array), expect.objectContaining({ duration: 15_000 }))
    expect(firstLoop.cancel).toHaveBeenCalledOnce()
    expect(nextLoop.currentTime).toBe(3750)
    unmount()
    expect(nextLoop.cancel).toHaveBeenCalledOnce()
  })
})
