import { useEffect, useRef, type RefObject } from 'react'

interface SpringState {
  left: number
  right: number
  top: number
  height: number
  vLeft: number
  vRight: number
  vTop: number
  vHeight: number
  initialized: boolean
}

export function LiquidPill({
  containerRef,
  targetSelector,
  trackKey,
  variant = 'nav',
  followFocus = true
}: {
  containerRef: RefObject<HTMLElement | null>
  targetSelector: string
  trackKey?: string
  variant?: 'nav' | 'action' | 'chip'
  followFocus?: boolean
}) {
  const pillRef = useRef<HTMLDivElement>(null)
  const stateRef = useRef<SpringState>({
    left: 0,
    right: 0,
    top: 0,
    height: 0,
    vLeft: 0,
    vRight: 0,
    vTop: 0,
    vHeight: 0,
    initialized: false
  })
  const rafRef = useRef<number>(0)
  const targetRectRef = useRef<{ left: number; right: number; top: number; height: number } | null>(
    null
  )

  useEffect(() => {
    const container = containerRef.current
    const pill = pillRef.current
    if (!container || !pill) return

    let lastTs = 0

    function measure(el: HTMLElement | null) {
      if (!el || !container) return null
      const cr = container.getBoundingClientRect()
      const er = el.getBoundingClientRect()
      if (er.width <= 0 || er.height <= 0) return null
      return {
        left: er.left - cr.left + container.scrollLeft,
        right: er.right - cr.left + container.scrollLeft,
        top: er.top - cr.top + container.scrollTop,
        height: er.height
      }
    }

    function apply(s: SpringState, stretch = 0) {
      if (!pill) return
      const width = Math.max(0, s.right - s.left)
      const sy = Math.max(0.88, 1 - Math.min(0.11, Math.abs(stretch) * 0.00018))
      const glow = Math.min(1, Math.abs(stretch) / 900)
      pill.style.width = `${width}px`
      pill.style.height = `${s.height}px`
      pill.style.transform = `translate3d(${s.left}px, ${s.top}px, 0) scaleY(${sy})`
      pill.style.opacity = width > 0 ? '1' : '0'
      pill.style.setProperty('--liquid-glow', glow.toFixed(3))
    }

    function step(ts: number) {
      const target = targetRectRef.current
      if (!target) {
        rafRef.current = 0
        return
      }
      const s = stateRef.current
      const dt = lastTs ? Math.min(0.032, (ts - lastTs) / 1000) : 0.016
      lastTs = ts

      // Liquid tension: leading edge snaps faster than trailing edge so the pill stretches like a droplet.
      const movingRight = target.left > s.left + 0.5
      const kLeft = movingRight ? 260 : 470
      const kRight = movingRight ? 470 : 260
      const dLeft = movingRight ? 22 : 27
      const dRight = movingRight ? 27 : 22
      const kVert = 380
      const dVert = 26

      s.vLeft += (target.left - s.left) * kLeft * dt
      s.vLeft *= Math.exp(-dLeft * dt)
      s.left += s.vLeft * dt

      s.vRight += (target.right - s.right) * kRight * dt
      s.vRight *= Math.exp(-dRight * dt)
      s.right += s.vRight * dt

      s.vTop += (target.top - s.top) * kVert * dt
      s.vTop *= Math.exp(-dVert * dt)
      s.top += s.vTop * dt

      s.vHeight += (target.height - s.height) * kVert * dt
      s.vHeight *= Math.exp(-dVert * dt)
      s.height += s.vHeight * dt

      const velocityDiff = s.vRight - s.vLeft
      apply(s, velocityDiff)

      const settled =
        Math.abs(target.left - s.left) < 0.2 &&
        Math.abs(target.right - s.right) < 0.2 &&
        Math.abs(target.top - s.top) < 0.2 &&
        Math.abs(target.height - s.height) < 0.2 &&
        Math.abs(s.vLeft) < 1 &&
        Math.abs(s.vRight) < 1

      if (settled) {
        s.left = target.left
        s.right = target.right
        s.top = target.top
        s.height = target.height
        s.vLeft = 0
        s.vRight = 0
        s.vTop = 0
        s.vHeight = 0
        apply(s, 0)
        rafRef.current = 0
        lastTs = 0
        return
      }
      rafRef.current = requestAnimationFrame(step)
    }

    function moveTo(el: HTMLElement | null, immediate = false) {
      const rect = measure(el)
      if (!rect) return
      targetRectRef.current = rect
      const s = stateRef.current
      if (!s.initialized || immediate) {
        s.left = rect.left
        s.right = rect.right
        s.top = rect.top
        s.height = rect.height
        s.vLeft = 0
        s.vRight = 0
        s.vTop = 0
        s.vHeight = 0
        s.initialized = true
        apply(s, 0)
        return
      }
      if (!rafRef.current) {
        lastTs = 0
        rafRef.current = requestAnimationFrame(step)
      }
    }

    function pickTarget(): HTMLElement | null {
      if (!container) return null
      if (followFocus) {
        const focused = document.activeElement
        if (focused instanceof HTMLElement && container.contains(focused) && focused.matches('button, [data-tv]')) {
          return focused
        }
      }
      return container.querySelector<HTMLElement>(targetSelector)
    }

    moveTo(pickTarget(), !stateRef.current.initialized)

    const onFocusIn = (e: FocusEvent) => {
      if (!followFocus) return
      const t = e.target
      if (t instanceof HTMLElement && container.contains(t) && t.matches('button, [data-tv]')) {
        moveTo(t)
      }
    }
    const onFocusOut = () => {
      if (!followFocus) return
      requestAnimationFrame(() => {
        if (!container.contains(document.activeElement)) {
          moveTo(container.querySelector<HTMLElement>(targetSelector))
        }
      })
    }
    const ro = new ResizeObserver(() => moveTo(pickTarget(), true))
    ro.observe(container)

    container.addEventListener('focusin', onFocusIn)
    container.addEventListener('focusout', onFocusOut)
    return () => {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = 0
      ro.disconnect()
      container.removeEventListener('focusin', onFocusIn)
      container.removeEventListener('focusout', onFocusOut)
    }
  }, [containerRef, targetSelector, trackKey, followFocus])

  return <div ref={pillRef} className={`tv-liquid-pill tv-liquid-${variant}`} aria-hidden="true" />
}
