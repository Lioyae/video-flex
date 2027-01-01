import type { Candidate, ProbeResult, SubLine } from './types'

const routeScript = `(async (choice) => {
  const lists = [
    ['#route-options button[data-interface]'],
    ['#route-list button.route-item[data-route-name]', '.art-control-custom-route, .route-btn-ui'],
    ['.react-player-line-list button.react-player-line-option', '.art-control-playback-line']
  ]
  for (const [selector, trigger] of lists) {
    const read = () => Array.from(document.querySelectorAll(selector))
    let buttons = read()
    const toggle = !buttons.length && trigger && document.querySelector(trigger)
    if (toggle) {
      toggle.click()
      await new Promise(resolve => setTimeout(resolve, 180))
      buttons = read()
    }
    const items = buttons.filter(b => !b.disabled).map(button => {
      const name = (button.dataset.routeName || button.querySelector('.react-player-line-title')?.textContent ||
        button.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 32)
      const id = (button.dataset.interface || button.dataset.routeName || name).trim()
      const active = button.matches('.active, .is-active, [aria-pressed="true"]')
      return { button, id, name, active }
    }).filter(item => item.id && item.id.length <= 64 && item.name).slice(0, 24)
    if (choice == null || !items.length) {
      if (toggle) toggle.click()
      if (items.length) return items.map(({ id, name, active }) => ({ id, name, active }))
      continue
    }
    const match = items.find(item => item.id === choice)
    if (match) match.button.click()
    else if (toggle) toggle.click()
    return !!match
  }
  return choice == null ? [] : false
})`

export const routeControls = {
  name: '聚合线路',
  listScript: routeScript + '()',
  clickScript: (id: string) => routeScript + '(' + JSON.stringify(id) + ')'
}

interface ProbeState {
  auto: boolean
  selected?: Candidate
  videoInfo?: { width: number; height: number }
  results: Record<string, ProbeResult>
  subLines: Record<string, SubLine[]>
}

export function firstFallback(state: ProbeState, id: string, next: SubLine[]) {
  const { auto, selected, videoInfo, results, subLines } = state
  if (!auto || videoInfo || results[id]?.status !== 'timeout') return
  if (selected && selected.id !== id) {
    const status = results[selected.id]?.status
    if (status !== 'timeout' && status !== 'failed') return
    if (subLines[selected.id]?.some((s) => s.result.status === 'ready')) return
  }
  if (subLines[id]?.some((s) => s.result.status === 'ready')) return
  return next.find((s) => s.result.status === 'ready')
}
