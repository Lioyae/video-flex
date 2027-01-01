import { Capacitor, registerPlugin } from '@capacitor/core'
import { routeControls } from '../../src/shared/aggregators'
import { episodes, type SearchResponse, type Show } from '../../src/shared/api'
import type { Candidate, Policy, Progress } from '../../src/shared/types'
import { mergeShows, normalizeCards, type RawCard } from '../../src/main/sites-parse'

import { siteSpecs } from '../../src/shared/sites'

interface VideoFlexNativePlugin {
  searchSite(options: {
    siteId: string
    url: string
    script: string
    allowedHosts: string[]
    blocked: string[]
    timeoutMs: number
  }): Promise<{ cards: RawCard[] }>
  cancelSearch(): Promise<void>
  openPlayer(options: { url: string; blocked: string[]; noReferer: boolean; allowedSubHosts: string[] }): Promise<void>
  closePlayer(): Promise<void>
  setPlayerBounds(options: { fullscreen: boolean; top?: number; height?: number }): Promise<void>
  setFullscreen(options: { fullscreen: boolean }): Promise<void>
  evalPlayer(options: { script: string }): Promise<{ value: string }>
  probeLines(options: {
    run: string
    candidates: Candidate[]
    blocked: string[]
    noReferer: boolean
    timeoutMs: number
    listScript: string
    clickTemplate: string
  }): Promise<void>
  cancelProbe(): Promise<void>
  addListener(
    event: 'probeProgress',
    listener: (payload: { data: string }) => void
  ): Promise<{ remove: () => Promise<void> }>
}

const Native = registerPlugin<VideoFlexNativePlugin>('VideoFlexNative')
export const isNativeTv = Capacitor.isNativePlatform()

function localSearch(query: string): Show[] {
  const title = '山海之间'
  if (
    [title, '本地样片', '示例', '风景', '山水', ...episodes.map((e) => e.title)].some((s) =>
      s.includes(query)
    )
  ) {
    return [{ title, source: '本地样片', episodes }]
  }
  return []
}

export async function searchDomestic(query: string, policy: Policy): Promise<SearchResponse> {
  const shows: Show[] = [...localSearch(query)]
  const errors: string[] = []
  if (!isNativeTv) {
    return { shows, errors }
  }

  const settled = await Promise.allSettled(
    siteSpecs.map(async (spec) => {
      const res = await Native.searchSite({
        siteId: spec.id,
        url: spec.buildUrl(query),
        script: spec.extractScript,
        allowedHosts: spec.allowedHosts,
        blocked: policy.blocked,
        timeoutMs: 18000
      })
      return normalizeCards(Array.isArray(res.cards) ? res.cards : [], spec.name)
    })
  )

  settled.forEach((r, i) => {
    if (r.status === 'fulfilled') shows.push(...r.value)
    else {
      const reason = r.reason instanceof Error ? r.reason.message : String(r.reason ?? '')
      errors.push(siteSpecs[i].name + (reason ? ' 失败：' + reason.slice(0, 60) : ' 搜索失败或超时'))
    }
  })

  return { shows: mergeShows(shows), errors }
}

export async function cancelNativeSearch() {
  if (isNativeTv) await Native.cancelSearch().catch(() => {})
}

export async function openNativePlayer(url: string, policy: Policy) {
  if (!isNativeTv) return
  await Native.openPlayer({
    url,
    blocked: policy.blocked,
    noReferer: policy.noReferer,
    allowedSubHosts: []
  })
}

export async function closeNativePlayer() {
  if (isNativeTv) await Native.closePlayer().catch(() => {})
}

export async function setNativePlayerBounds(options: {
  fullscreen: boolean
  top?: number
  height?: number
}) {
  if (isNativeTv) await Native.setPlayerBounds(options).catch(() => {})
}

export async function setNativeFullscreen(fullscreen: boolean) {
  if (isNativeTv) await Native.setFullscreen({ fullscreen }).catch(() => {})
}

export async function evalNativePlayer<T = unknown>(script: string): Promise<T | null> {
  if (!isNativeTv) return null
  const res = await Native.evalPlayer({ script })
  if (!res?.value || res.value === 'null' || res.value === 'undefined') return null
  try {
    return JSON.parse(res.value) as T
  } catch {
    return res.value as T
  }
}

export async function startNativeProbe(
  run: string,
  candidates: Candidate[],
  policy: Policy
) {
  if (!isNativeTv) return
  await Native.probeLines({
    run,
    candidates,
    blocked: policy.blocked,
    noReferer: policy.noReferer,
    timeoutMs: 8000,
    listScript: routeControls.listScript,
    clickTemplate: routeControls.clickScript('__SUB_ID__')
  })
}

export async function cancelNativeProbe() {
  if (isNativeTv) await Native.cancelProbe().catch(() => {})
}

export async function subscribeProbeProgress(handler: (update: Progress) => void): Promise<() => void> {
  if (!isNativeTv) return () => {}
  const sub = await Native.addListener('probeProgress', ({ data }) => {
    try {
      const parsed = JSON.parse(data) as Progress
      handler(parsed)
    } catch {
      // Ignore malformed native payloads.
    }
  })
  return () => {
    void sub.remove()
  }
}
