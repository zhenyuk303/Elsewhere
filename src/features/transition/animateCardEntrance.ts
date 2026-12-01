export function animateCardEntrance(grid: HTMLElement | null, cardSelector?: string) {
  if (!grid) return
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')
  if (reducedMotion?.matches) return

  const cards = Array.from(grid.children).filter(card => !cardSelector || card.matches(cardSelector))
  const stagger = Math.min(65, 480 / Math.max(1, cards.length - 1))
  const animations = cards.map((card, index) => card.animate?.([
    { opacity: 0, transform: 'translateY(16px) scale(.965)' },
    { opacity: 1, transform: 'translateY(-2px) scale(1.008)', offset: .78 },
    { opacity: 1, transform: 'translateY(0) scale(1)' },
  ], {
    delay: index * stagger,
    duration: 360,
    easing: 'cubic-bezier(.2,.7,.2,1)',
    fill: 'backwards',
  }))

  const cancel = () => animations.forEach(animation => animation?.cancel())
  reducedMotion?.addEventListener?.('change', cancel)
  return () => {
    reducedMotion?.removeEventListener?.('change', cancel)
    cancel()
  }
}
