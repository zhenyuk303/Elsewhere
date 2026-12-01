import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'

type Widths = [number, number, number]
type Divider = 0 | 1
type PanelRef = RefObject<HTMLElement | null>

const minimumWidths: Widths = [208, 304, 224]

type Drag = {
  pointerId: number
  divider: Divider
  startX: number
  startWidths: Widths
  startWeights: Widths
}

function readPanelWidths(assistant: PanelRef, plan: PanelRef, map: PanelRef): Widths | null {
  const left = assistant.current?.getBoundingClientRect()
  const center = plan.current?.getBoundingClientRect()
  const right = map.current?.getBoundingClientRect()
  if (!left?.width || !center?.width || !right?.width || left.top !== center.top || center.top !== right.top) {
    return null
  }
  return [left.width, center.width, right.width]
}

function totalWidth([left, center, right]: Widths) {
  return left + center + right
}

export function usePlannerColumns([assistant, plan, map]: [PanelRef, PanelRef, PanelRef]) {
  const [weights, setWeights] = useState<Widths>([25, 43, 32])
  const [measuredWidths, setMeasuredWidths] = useState<Widths | null>(null)
  const drag = useRef<Drag | null>(null)

  useLayoutEffect(() => {
    const updateWidths = () => setMeasuredWidths(readPanelWidths(assistant, plan, map))
    updateWidths()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(updateWidths)
    for (const panel of [assistant.current, plan.current, map.current]) {
      if (panel) observer.observe(panel)
    }
    return () => observer.disconnect()
  }, [assistant, plan, map])

  function moveDivider(divider: Divider, widths: Widths, change: number) {
    const neighbor = divider + 1
    const minimumChange = minimumWidths[divider] - widths[divider]
    const maximumChange = widths[neighbor] - minimumWidths[neighbor]
    const appliedChange = Math.max(minimumChange, Math.min(maximumChange, change))
    const next: Widths = [...widths]
    next[divider] += appliedChange
    next[neighbor] -= appliedChange
    setWeights(next)
    setMeasuredWidths(next)
  }

  function dividerProps(divider: Divider) {
    const widths = measuredWidths ?? weights
    const pairWidth = widths[divider] + widths[divider + 1]
    const percent = (width: number) => Math.round(100 * width / pairWidth)

    function startDrag(event: PointerEvent<HTMLDivElement>) {
      if (event.button !== 0 || drag.current) return
      const startWidths = readPanelWidths(assistant, plan, map)
      if (!startWidths) return
      drag.current = { pointerId: event.pointerId, divider, startX: event.clientX, startWidths, startWeights: weights }
      event.preventDefault()
      event.currentTarget.focus({ preventScroll: true })
      event.currentTarget.setPointerCapture?.(event.pointerId)
    }

    function activeDrag(event: PointerEvent<HTMLDivElement>) {
      const active = drag.current
      return active && active.pointerId === event.pointerId && active.divider === divider ? active : null
    }

    function updateDrag(event: PointerEvent<HTMLDivElement>) {
      const active = activeDrag(event)
      if (!active) return
      const currentWidths = readPanelWidths(assistant, plan, map)
      if (!currentWidths || Math.abs(totalWidth(currentWidths) - totalWidth(active.startWidths)) > 1) {
        drag.current = null
        setMeasuredWidths(currentWidths)
        if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId)
        }
        return
      }
      moveDivider(divider, active.startWidths, event.clientX - active.startX)
    }

    function finishDrag(event: PointerEvent<HTMLDivElement>) {
      if (activeDrag(event)) drag.current = null
    }

    function releaseDrag(event: PointerEvent<HTMLDivElement>) {
      updateDrag(event)
      finishDrag(event)
    }

    function cancelDrag(event: PointerEvent<HTMLDivElement>) {
      const active = activeDrag(event)
      if (!active) return
      setWeights(active.startWeights)
      setMeasuredWidths(active.startWidths)
      drag.current = null
    }

    function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
      if (drag.current) return
      let change: number
      switch (event.key) {
        case 'ArrowLeft':
          change = -16
          break
        case 'ArrowRight':
          change = 16
          break
        case 'Home':
          change = -Infinity
          break
        case 'End':
          change = Infinity
          break
        default:
          return
      }
      const currentWidths = readPanelWidths(assistant, plan, map)
      if (!currentWidths) return
      event.preventDefault()
      moveDivider(divider, currentWidths, change)
    }

    return {
      role: 'separator' as const,
      tabIndex: 0,
      'aria-orientation': 'vertical' as const,
      'aria-valuemin': measuredWidths ? percent(minimumWidths[divider]) : 0,
      'aria-valuemax': measuredWidths ? percent(pairWidth - minimumWidths[divider + 1]) : 100,
      'aria-valuenow': percent(widths[divider]),
      onPointerDown: startDrag,
      onPointerMove: updateDrag,
      onPointerUp: releaseDrag,
      onPointerCancel: cancelDrag,
      onLostPointerCapture: finishDrag,
      onKeyDown,
    }
  }

  const style = {
    '--planner-assistant-width': `${weights[0]}fr`,
    '--planner-plan-width': `${weights[1]}fr`,
    '--planner-map-width': `${weights[2]}fr`,
    '--planner-assistant-min': `${minimumWidths[0]}px`,
    '--planner-plan-min': `${minimumWidths[1]}px`,
    '--planner-map-min': `${minimumWidths[2]}px`,
  } as CSSProperties

  return { dividerProps, style }
}
