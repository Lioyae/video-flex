import { firstFallback } from '../../shared/aggregators'
import { create } from 'zustand'
import { episodes, type Api, type Config, type Entry, type Operation } from '../../shared/api'
import { canonicalProgressKey, canonicalShowKey } from '../../shared/progress'
import type { Candidate, ProbeResult, SubLine } from '../../shared/types'

declare global {
  interface Window {
    videoFlex: Api
  }
}
export const api = window.videoFlex
export interface PendingSubLine {
  candidateId: string
  subId: string
  subName: string
}
export interface VideoResolution {
  width: number
  height: number
  fps?: number
}
export interface PendingResume {
  key: string
  time: number
  targetUrl: string
  waitForReset?: boolean
}
interface State {
  config: Config
  run: string
  entry?: Entry
  list: Entry[]
  episodesLoading: boolean
  candidates: Candidate[]
  preferredLineId?: string
  results: Record<string, ProbeResult>
  subLines: Record<string, SubLine[]>
  pendingSubLine?: PendingSubLine
  activeSubId?: string
  activeSubName?: string
  pendingResume?: PendingResume
  videoInfo?: VideoResolution
  fullscreen: boolean
  busy: boolean
  auto: boolean
  selected?: Candidate
  error: string
}
export const usePlayer = create<State>(() => ({
  config: {
    lines: [],
    policy: { blocked: [], noReferer: false },
    history: [],
    favorites: [],
    progress: {}
  },
  run: '',
  list: episodes,
  episodesLoading: false,
  preferredLineId: undefined,
  candidates: [],
  results: {},
  subLines: {},
  pendingSubLine: undefined,
  activeSubId: undefined,
  activeSubName: undefined,
  pendingResume: undefined,
  fullscreen: false,
  busy: false,
  auto: true,
  error: ''
}))
const { getState: get, setState: set } = usePlayer

let liveSnapshot: { key: string; time: number; duration: number } | null = null
let lastSavedAt = 0

export function recordLiveProgress(url: string, time: number, duration: number, force = false) {
  if (!Number.isFinite(time) || time < 0) return
  const key = canonicalProgressKey(url)
  const pending = get().pendingResume
  if (pending && pending.key === key && !force) return
  liveSnapshot = { key, time, duration }
  if (!force && Date.now() - lastSavedAt < 4500) return
  if (duration > 0 && time >= duration - 5) {
    lastSavedAt = Date.now()
    void persistProgress(key, null)
    return
  }
  if (time < 2) return
  lastSavedAt = Date.now()
  void persistProgress(key, {
    time: Math.floor(time * 10) / 10,
    duration: duration > 0 ? duration : undefined,
    updatedAt: Date.now()
  })
}

export function flushLiveProgress() {
  if (!liveSnapshot) return
  const { key, time, duration } = liveSnapshot
  if (duration > 0 && time >= duration - 5) {
    void persistProgress(key, null)
  } else if (time >= 2) {
    void persistProgress(key, {
      time: Math.floor(time * 10) / 10,
      duration: duration > 0 ? duration : undefined,
      updatedAt: Date.now()
    })
  }
}

async function persistProgress(
  key: string,
  value: { time: number; duration?: number; updatedAt: number } | null
) {
  try {
    const config = await api.update({ type: 'progress', key, value })
    set({ config: { ...config, progress: config.progress ?? {} } })
  } catch {
    // Non-fatal; playback continues even if progress save fails.
  }
}

export function clearPendingResume() {
  set({ pendingResume: undefined })
}

export function resetProgressFor(url: string) {
  const key = canonicalProgressKey(url)
  liveSnapshot = null
  set({ pendingResume: undefined })
  void persistProgress(key, null)
}

export function report(err: unknown) {
  const message = String(err).replace(/^.*?Error invoking remote method '[^']+': (Error: )?/, '')
  set({
    error: message.includes('ZodError')
      ? '格式有误，请检查名称、网址或域名。'
      : message.slice(0, 140)
  })
}
export async function update(op: Operation) {
  const config = await api.update(op)
  set({ config: { ...config, progress: config.progress ?? {} } })
  return config
}
export function home() {
  flushLiveProgress()
  liveSnapshot = null
  void api.cancel()
  set({
    entry: undefined,
    selected: undefined,
    candidates: [],
    list: episodes,
    episodesLoading: false,
    run: '',
    busy: false,
    results: {},
    subLines: {},
    pendingSubLine: undefined,
    pendingResume: undefined,
    videoInfo: undefined
  })
}
function computeResume(
  entry: Entry,
  candidate: Candidate,
  waitForReset = false
): PendingResume | undefined {
  const key = canonicalProgressKey(entry.url)
  const saved = get().config.progress?.[key]
  const live = liveSnapshot?.key === key && liveSnapshot.time >= 2 ? liveSnapshot : undefined
  const time = live ? live.time : saved?.time
  const duration = live?.duration || saved?.duration
  if (!time || time < 2) return undefined
  if (duration && duration > 0 && time >= duration - 5) return undefined
  return { key, time, targetUrl: candidate.url, waitForReset }
}
function recordWatch(extra?: Partial<Entry>) {
  const { entry, selected, activeSubId, activeSubName, pendingSubLine } = get()
  if (!entry) return
  const showKey = entry.showKey ?? canonicalShowKey(entry.url, entry.title)
  const episodeTitle =
    extra?.episodeTitle ??
    entry.episodeTitle ??
    (entry.title.includes('·') ? entry.title.split('·').slice(1).join('·').trim() : undefined)
  void update({
    type: 'watch',
    entry: {
      ...entry,
      showKey,
      episodeTitle,
      lastLineId: extra?.lastLineId ?? selected?.id ?? entry.lastLineId,
      lastSubLineId: extra?.lastSubLineId ?? pendingSubLine?.subId ?? activeSubId ?? entry.lastSubLineId,
      lastSubLineName:
        extra?.lastSubLineName ?? pendingSubLine?.subName ?? activeSubName ?? entry.lastSubLineName,
      ...extra
    }
  }).catch(report)
}

function select(candidate: Candidate) {
  const { entry, selected } = get()
  if (!entry || candidate === selected) return
  if (selected) flushLiveProgress()
  set({
    selected: candidate,
    ...(get().pendingSubLine?.candidateId === candidate.id
      ? {}
      : { activeSubId: undefined, activeSubName: undefined, pendingSubLine: undefined }),
    videoInfo: undefined,
    pendingResume: computeResume(entry, candidate)
  })
  recordWatch({ lastLineId: candidate.id })
}
function fastest() {
  const { results, candidates } = get()
  return candidates
    .flatMap((c) => {
      const r = results[c.id]
      return r?.status === 'ready' ? [{ candidate: c, ms: r.ms }] : []
    })
    .sort((a, b) => a.ms - b.ms)[0]?.candidate
}
export function switchLine(candidate: Candidate) {
  if (get().selected) flushLiveProgress()
  set({ auto: false, pendingSubLine: undefined })
  select(candidate)
}
export function prepareSubLineResume(candidate: Candidate) {
  const { entry, selected } = get()
  if (selected) flushLiveProgress()
  if (!entry) return
  const sameCandidate = selected?.id === candidate.id
  set({ auto: false, pendingResume: computeResume(entry, candidate, sameCandidate) })
}
export function switchSubLine(candidate: Candidate, subLine: SubLine, automatic = false) {
  const { entry, selected } = get()
  if (selected) flushLiveProgress()
  const sameCandidate = selected?.id === candidate.id
  set({
    auto: automatic,
    pendingSubLine: { candidateId: candidate.id, subId: subLine.id, subName: subLine.name },
    activeSubId: subLine.id,
    activeSubName: subLine.name,
    ...(entry ? { pendingResume: computeResume(entry, candidate, sameCandidate) } : {})
  })
  select(candidate)
  recordWatch({ lastLineId: candidate.id, lastSubLineId: subLine.id, lastSubLineName: subLine.name })
}
export function rememberActiveSub(candidate: Candidate, subId: string, subName: string) {
  set({ activeSubId: subId, activeSubName: subName })
  recordWatch({ lastLineId: candidate.id, lastSubLineId: subId, lastSubLineName: subName })
}
export function clearPendingSubLine() {
  set({ pendingSubLine: undefined })
}
export function toggleAuto() {
  set({ auto: !get().auto })
  const best = fastest()
  if (get().auto && best) select(best)
}
export async function play(
  entry: Entry,
  list = entry.url.startsWith('sample:') ? episodes : [entry]
) {
  flushLiveProgress()
  liveSnapshot = null
  const run = crypto.randomUUID()
  const prev = get()
  const showKey = entry.showKey ?? canonicalShowKey(entry.url, entry.title)
  const historyMatch = prev.config.history.find((h) => h.showKey === showKey || h.url === entry.url)
  const sameShow =
    !!prev.entry &&
    (prev.entry.showKey ?? canonicalShowKey(prev.entry.url, prev.entry.title)) === showKey
  const preferredLineId =
    entry.lastLineId ??
    (sameShow ? prev.selected?.id : undefined) ??
    historyMatch?.lastLineId
  const preferredSubId =
    entry.lastSubLineId ??
    (sameShow ? prev.activeSubId ?? prev.pendingSubLine?.subId : undefined) ??
    historyMatch?.lastSubLineId
  const preferredSubName =
    entry.lastSubLineName ??
    (sameShow ? prev.activeSubName ?? prev.pendingSubLine?.subName : undefined) ??
    historyMatch?.lastSubLineName
  const enrichedEntry: Entry = {
    ...entry,
    showKey,
    cover: entry.cover ?? historyMatch?.cover,
    lastLineId: preferredLineId,
    lastSubLineId: preferredSubId,
    lastSubLineName: preferredSubName
  }
  const shouldFetchEpisodes = !entry.url.startsWith('sample:') && (list.length <= 1 || !sameShow)
  set({
    run,
    entry: enrichedEntry,
    list,
    episodesLoading: shouldFetchEpisodes,
    preferredLineId,
    selected: undefined,
    busy: true,
    candidates: [],
    results: {},
    subLines: {},
    pendingSubLine: undefined,
    activeSubId: preferredSubId,
    activeSubName: preferredSubName,
    pendingResume: undefined,
    videoInfo: undefined,
    error: ''
  })
  if (shouldFetchEpisodes) {
    void api
      .episodes(entry.url)
      .then((fetched) => {
        if (get().run !== run) return
        if ((list.length <= 1 && fetched.length > 1) || fetched.length > list.length) {
          const baseShowTitle = enrichedEntry.title.split('·')[0].trim()
          const normalized = fetched.map((ep) => {
            const epLabel = ep.episodeTitle || ep.title
            const fullTitle =
              baseShowTitle && !ep.title.startsWith(baseShowTitle) && !ep.title.includes('·')
                ? `${baseShowTitle} · ${epLabel}`.slice(0, 256)
                : ep.title
            return {
              ...ep,
              title: fullTitle,
              episodeTitle: ep.episodeTitle ?? (ep.title.includes('·') ? ep.title.split('·').slice(1).join('·').trim() : epLabel),
              showKey,
              ...(enrichedEntry.cover ? { cover: enrichedEntry.cover } : {})
            }
          })
          const curKey = canonicalProgressKey(entry.url)
          const isShowOnly = curKey.startsWith('youku-show:') || curKey.startsWith('qq-cover:')
          const hasCur = normalized.some((ep) => canonicalProgressKey(ep.url) === curKey)
          set({ list: hasCur || isShowOnly ? normalized : [enrichedEntry, ...normalized], episodesLoading: false })
        } else {
          set({ episodesLoading: false })
        }
      })
      .catch(() => {
        if (get().run === run) set({ episodesLoading: false })
      })
  }
  try {
    await api.cancel()
    const candidates = await api.prepare(entry.url)
    if (get().run !== run) return
    set({
      candidates,
      results: Object.fromEntries(candidates.map((c) => [c.id, { status: 'queued' }]))
    })
    if (!candidates.length) return
    const prefCandidate = preferredLineId
      ? candidates.find((c) => c.id === preferredLineId)
      : undefined
    if (prefCandidate) {
      if (preferredSubId) {
        set({
          pendingSubLine: {
            candidateId: prefCandidate.id,
            subId: preferredSubId,
            subName: preferredSubName ?? preferredSubId
          }
        })
      }
      select(prefCandidate)
    }
    const lines = await api.start(run, entry.url)
    if (get().run !== run) return
    set((s) => ({ config: { ...s.config, lines } }))
  } catch (error) {
    if (get().run === run) report(error)
  } finally {
    if (get().run === run) set({ busy: false })
  }
}
export function connect() {
  void api
    .read()
    .then((config) => set({ config: { ...config, progress: config.progress ?? {} } }))
    .catch(report)
  const onUnload = () => flushLiveProgress()
  window.addEventListener('beforeunload', onUnload)
  const offProgress = api.onProgress(({ run, id, result, subLines }) => {
    if (run !== get().run) return
    if (subLines) {
      const fallback = firstFallback(get(), id, subLines)
      const candidate = get().candidates.find((c) => c.id === id)
      if (fallback && candidate) {
        switchSubLine(candidate, fallback, true)
      }
    }
    if (result !== undefined || subLines !== undefined) {
      set((s) => ({
        ...(result !== undefined ? { results: { ...s.results, [id]: result } } : {}),
        ...(subLines !== undefined ? { subLines: { ...s.subLines, [id]: subLines } } : {})
      }))
    }
    if (result !== undefined) {
      const { selected, auto, candidates, results, preferredLineId } = get()
      if (!auto) return
      const match = candidates.find((c) => c.id === id)
      if (!selected && match && result.status === 'ready') {
        if (!preferredLineId || id === preferredLineId) select(match)
      }
      // 子线路扫描可能持续很久，主线路全部返回后就完成自动选择。
      if (Object.values(results).every((r) => ['ready', 'failed', 'timeout'].includes(r.status))) {
        const pref = preferredLineId ? candidates.find((c) => c.id === preferredLineId && results[c.id]?.status === 'ready') : undefined
        const best = pref ?? fastest()
        if (best) select(best)
      }
    }
  })
  const offFullscreen = api.onFullscreen((fs) => {
    document.documentElement.classList.toggle('player-fullscreen', fs)
    set({ fullscreen: fs })
  })
  return () => {
    window.removeEventListener('beforeunload', onUnload)
    offProgress()
    offFullscreen()
    document.documentElement.classList.remove('player-fullscreen')
  }
}
