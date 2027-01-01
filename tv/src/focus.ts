export type Direction = 'up' | 'down' | 'left' | 'right'

function isVisible(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return false
  if (el.closest('[inert]')) return false
  const rect = el.getBoundingClientRect()
  if (rect.width === 0 || rect.height === 0) return false
  const style = getComputedStyle(el)
  return style.visibility !== 'hidden' && style.display !== 'none'
}

function getScopeRoot(): ParentNode {
  const scopes = document.querySelectorAll<HTMLElement>('[data-focus-scope]')
  for (let i = scopes.length - 1; i >= 0; i--) {
    if (isVisible(scopes[i])) return scopes[i]
  }
  return document
}

export function getFocusable(root: ParentNode = getScopeRoot()): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('[data-tv]')).filter(isVisible)
}

export function focusElement(el: HTMLElement | null | undefined) {
  if (!el) return
  el.focus({ preventScroll: true })
  el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
}

export function focusFirst(scope?: ParentNode) {
  const root = scope ?? getScopeRoot()
  const items = getFocusable(root)
  const preferred = items.find((el) => el.dataset.tvDefault === 'true')
  if (preferred ?? items[0]) {
    focusElement(preferred ?? items[0])
    return
  }
  if (root instanceof HTMLElement && root.tabIndex >= -1) {
    root.focus({ preventScroll: true })
  }
}

export function moveFocus(direction: Direction): boolean {
  const items = getFocusable()
  if (!items.length) return false
  const active = document.activeElement as HTMLElement | null
  if (!active || !items.includes(active)) {
    focusFirst()
    return true
  }

  const origin = active.getBoundingClientRect()
  const ox = origin.left + origin.width / 2
  const oy = origin.top + origin.height / 2

  let best: HTMLElement | undefined
  let bestScore = Infinity

  for (const el of items) {
    if (el === active) continue
    const r = el.getBoundingClientRect()
    const cx = r.left + r.width / 2
    const cy = r.top + r.height / 2
    const dx = cx - ox
    const dy = cy - oy

    let primary = 0
    let secondary = 0
    let overlap = false

    if (direction === 'right') {
      if (dx <= 4) continue
      primary = dx
      secondary = Math.abs(dy)
      overlap = Math.min(origin.bottom, r.bottom) - Math.max(origin.top, r.top) > 4
    } else if (direction === 'left') {
      if (dx >= -4) continue
      primary = -dx
      secondary = Math.abs(dy)
      overlap = Math.min(origin.bottom, r.bottom) - Math.max(origin.top, r.top) > 4
    } else if (direction === 'down') {
      if (dy <= 4) continue
      primary = dy
      secondary = Math.abs(dx)
      overlap = Math.min(origin.right, r.right) - Math.max(origin.left, r.left) > 4
    } else {
      if (dy >= -4) continue
      primary = -dy
      secondary = Math.abs(dx)
      overlap = Math.min(origin.right, r.right) - Math.max(origin.left, r.left) > 4
    }

    const weight = overlap ? 0.65 : 2.8
    const score = primary + secondary * weight
    if (score < bestScore) {
      bestScore = score
      best = el
    }
  }

  if (best) {
    focusElement(best)
    return true
  }
  return false
}
