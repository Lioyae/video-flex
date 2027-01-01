import { create } from 'zustand'
import { firstFallback, routeControls } from '../../src/shared/aggregators'
import { episodes, type Config, type Entry, type Operation, type SearchResponse } from '../../src/shared/api'
import { canonicalProgressKey, canonicalShowKey } from '../../src/shared/progress'
import type { Candidate, Line, ProbeResult, SubLine } from '../../src/shared/types'
import { resolvePrefix, target, updateConfig } from '../../src/main/lines'
import { fetchTvEpisodes } from './episodes'
import {
  cancelNativeProbe,
  cancelNativeSearch,
  closeNativePlayer,
  evalNativePlayer,
  isNativeTv,
  openNativePlayer,
  searchDomestic,
  startNativeProbe,
  subscribeProbeProgress
} from './native'

const STORAGE_KEY = 'videoflex_tv_config_v1'

export type TvTab = 'home' | 'search' | 'history' | 'favorites' | 'lines'
export type PlayerDrawer = 'none' | 'lines' | 'quality' | 'episodes'

export interface PendingResume {
  key: string
  time: number
  targetUrl: string
  waitForReset?: boolean
  createdAt: number
}

export interface VideoResolution {
  width: number
  height: number
  fps?: number
}

function hydrateEntry(entry: Entry): Entry {
  const showKey = entry.showKey ?? canonicalShowKey(entry.url, entry.title)
  const episodeTitle =
    entry.episodeTitle ??
    (entry.title.includes('·') ? entry.title.split('·').slice(1).join('·').trim() : undefined)
  return {
    ...entry,
    ...(showKey ? { showKey } : {}),
    ...(episodeTitle ? { episodeTitle } : {})
  }
}

function loadConfig(): Config {
  const defaults: Config = {
    lines: [],
    policy: { blocked: ['doubleclick.net', 'googlesyndication.com'], noReferer: false },
    history: [],
    favorites: [],
    progress: {}
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return defaults
    const parsed = JSON.parse(raw) as Partial<Config>
    if (!Array.isArray(parsed.lines)) return defaults
    const config: Config = {
      lines: parsed.lines,
      policy: parsed.policy ?? defaults.policy,
      history: Array.isArray(parsed.history) ? parsed.history.map(hydrateEntry) : [],
      favorites: Array.isArray(parsed.favorites) ? parsed.favorites.map(hydrateEntry) : [],
      progress:
        parsed.progress && typeof parsed.progress === 'object' && !Array.isArray(parsed.progress)
          ? parsed.progress
          : {}
    }
    return config
  } catch {
    return defaults
  }
}

function saveConfig(config: Config) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config))
  } catch {
    // Ignore storage quota errors on TV boxes.
  }
}

interface TvState {
  tab: TvTab
  config: Config
  query: string
  searching: boolean
  found?: SearchResponse
  sourceFilter: string
  run: string
  entry?: Entry
  list: Entry[]
  episodesLoading: boolean
  preferredLineId?: string
  candidates: Candidate[]
  results: Record<string, ProbeResult>
  subLines: Record<string, SubLine[]>
  selected?: Candidate
  activeSubId?: string
  activeSubName?: string
  pendingResume?: PendingResume
  videoInfo?: VideoResolution
  auto: boolean
  danmaku: boolean
  busy: boolean
  hudVisible: boolean
  peekVisible: boolean
  drawer: PlayerDrawer
  toast: string
}

const DANMAKU_KEY = 'videoflex_tv_danmaku'
function loadDanmaku(): boolean {
  try {
    return localStorage.getItem(DANMAKU_KEY) !== '0'
  } catch {
    return true
  }
}

export const useTv = create<TvState>(() => ({
  tab: 'home',
  config: loadConfig(),
  query: '',
  searching: false,
  sourceFilter: '全部',
  run: '',
  list: episodes,
  episodesLoading: false,
  preferredLineId: undefined,
  candidates: [],
  results: {},
  subLines: {},
  activeSubId: undefined,
  activeSubName: undefined,
  pendingResume: undefined,
  auto: true,
  danmaku: loadDanmaku(),
  busy: false,
  hudVisible: false,
  peekVisible: false,
  drawer: 'none',
  toast: ''
}))

const { getState: get, setState: set } = useTv
let probeUnsub: (() => void) | undefined
let lifecycleBound = false
let searchSeq = 0
let subSwitch = 0
let liveSnapshot: { key: string; time: number; duration: number } | null = null
let lastSavedAt = 0

export function showToast(msg: string) {
  set({ toast: msg })
}

function persistProgress(
  key: string,
  value: { time: number; duration?: number; updatedAt: number } | null
) {
  applyConfigOp({ type: 'progress', key, value })
}

export function recordLiveProgress(url: string, time: number, duration: number, force = false) {
  if (!Number.isFinite(time) || time < 0) return
  const key = canonicalProgressKey(url)
  const pending = get().pendingResume
  if (pending && pending.key === key && !force) return
  liveSnapshot = { key, time, duration }
  if (!force && Date.now() - lastSavedAt < 4000) return
  if (duration > 0 && time >= duration - 5) {
    lastSavedAt = Date.now()
    persistProgress(key, null)
    return
  }
  if (time < 2) return
  lastSavedAt = Date.now()
  persistProgress(key, {
    time: Math.floor(time * 10) / 10,
    duration: duration > 0 ? duration : undefined,
    updatedAt: Date.now()
  })
}

export function flushLiveProgress() {
  if (!liveSnapshot) return
  const { key, time, duration } = liveSnapshot
  if (duration > 0 && time >= duration - 5) {
    persistProgress(key, null)
  } else if (time >= 2) {
    persistProgress(key, {
      time: Math.floor(time * 10) / 10,
      duration: duration > 0 ? duration : undefined,
      updatedAt: Date.now()
    })
  }
}

export function clearPendingResume() {
  set({ pendingResume: undefined })
}

export function resetProgressFor(url: string) {
  const key = canonicalProgressKey(url)
  liveSnapshot = null
  set({ pendingResume: undefined })
  persistProgress(key, null)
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
  return { key, time, targetUrl: candidate.url, waitForReset, createdAt: Date.now() }
}

function recordWatch(extra?: Partial<Entry>) {
  const { entry, selected, activeSubId, activeSubName } = get()
  if (!entry) return
  const showKey = entry.showKey ?? canonicalShowKey(entry.url, entry.title)
  const episodeTitle =
    extra?.episodeTitle ??
    entry.episodeTitle ??
    (entry.title.includes('·') ? entry.title.split('·').slice(1).join('·').trim() : undefined)
  applyConfigOp({
    type: 'watch',
    entry: {
      ...entry,
      showKey,
      episodeTitle,
      lastLineId: extra?.lastLineId ?? selected?.id ?? entry.lastLineId,
      lastSubLineId: extra?.lastSubLineId ?? activeSubId ?? entry.lastSubLineId,
      lastSubLineName: extra?.lastSubLineName ?? activeSubName ?? entry.lastSubLineName,
      ...extra
    }
  })
}

export async function initTvBridge() {
  if (!lifecycleBound) {
    lifecycleBound = true
    window.addEventListener('pagehide', flushLiveProgress)
    window.addEventListener('beforeunload', flushLiveProgress)
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) flushLiveProgress()
    })
  }
  if (probeUnsub) return
  probeUnsub = await subscribeProbeProgress(({ run, id, result, subLines }) => {
    if (run !== get().run) return
    if (result) {
      set((s) => ({ results: { ...s.results, [id]: result } }))
      const { selected, auto, candidates, preferredLineId } = get()
      const match = candidates.find((c) => c.id === id)
      if (match && !selected && auto && result.status === 'ready') {
        if (!preferredLineId || id === preferredLineId) {
          void selectCandidate(match)
        }
      }
      if (result.status === 'ready' || result.status === 'timeout' || result.status === 'failed') {
        const nextLines = get().config.lines.map((l) =>
          l.id === id
            ? {
                ...l,
                attempts: l.attempts + 1,
                successes: l.successes + (result.status === 'ready' ? 1 : 0),
                totalMs: l.totalMs + (result.status === 'ready' ? result.ms : 0)
              }
            : l
        )
        const nextConfig = { ...get().config, lines: nextLines }
        saveConfig(nextConfig)
        set({ config: nextConfig })
      }
    }
    if (subLines) {
      const fallback = firstFallback(get(), id, subLines)
      const candidate = get().candidates.find((c) => c.id === id)
      if (fallback && candidate) {
        void switchTvSubLine(candidate, fallback, true)
      }
      set((s) => ({ subLines: { ...s.subLines, [id]: subLines } }))
    }
  })
}

export function setTab(tab: TvTab) {
  if (tab !== 'search') stopSearch()
  set({ tab })
}

function stopSearch() {
  if (!get().searching) return
  searchSeq++
  set({ searching: false })
  void cancelNativeSearch()
}

export function applyConfigOp(op: Operation) {
  try {
    const next = structuredClone(get().config)
    updateConfig(next, op)
    saveConfig(next)
    set({ config: next })
  } catch (err) {
    showToast(err instanceof Error ? err.message : String(err))
  }
}

export function toggleFavorite(entry: Entry) {
  applyConfigOp({ type: 'favorite', entry })
}

let peekTimer: number | undefined

export function setHud(visible: boolean, drawer?: PlayerDrawer) {
  set((s) => ({
    hudVisible: visible,
    peekVisible: visible ? false : s.peekVisible,
    drawer: visible ? (drawer ?? s.drawer) : 'none'
  }))
}

export function triggerPeek(durationMs = 2600) {
  clearTimeout(peekTimer)
  set({ peekVisible: true })
  peekTimer = window.setTimeout(() => {
    set({ peekVisible: false })
  }, durationMs)
}

export async function runTvSearch(rawQuery: string) {
  const q = rawQuery.trim()
  if (!q) return
  if (/^https?:\/\//i.test(q)) {
    try {
      const u = new URL(target.parse(q))
      void playEntry({ url: q, title: u.hostname + u.pathname.slice(0, 80) })
    } catch {
      showToast('请输入有效视频链接')
    }
    return
  }
  if (q.length > 128) return showToast('搜索词不能超过 128 个字符')
  const id = ++searchSeq
  set({ tab: 'search', query: q, searching: true, found: undefined, sourceFilter: '全部' })
  await cancelNativeSearch()
  if (id !== searchSeq) return
  const res = await searchDomestic(q, get().config.policy)
  if (id !== searchSeq) return
  set({ found: res, searching: false })
}

function buildCandidates(url: string, lines: Line[]): Candidate[] {
  if (url.startsWith('sample:')) {
    return [{ id: 'sample', url }]
  }
  const list = lines
    .filter((l) => l.enabled)
    .map((l) => ({ id: l.id, url: resolvePrefix(l.prefix, url) }))
  let pathname = ''
  try {
    pathname = new URL(url).pathname
  } catch {
    pathname = ''
  }
  if (/\.(mp4|m3u8|flv|webm)$/i.test(pathname)) {
    list.unshift({ id: 'direct', url })
  }
  return list
}

function applyDanmakuScript(enabled: boolean): string {
  return `(()=>{const cmd={type:'danmaku',on:${enabled ? 'true' : 'false'}};if(typeof window.__vfExecCmd==='function'){window.__vfExecCmd(cmd);return true;}return false;})()`
}

export async function toggleDanmaku() {
  const next = !get().danmaku
  set({ danmaku: next })
  try {
    localStorage.setItem(DANMAKU_KEY, next ? '1' : '0')
  } catch {
    // Ignore storage error.
  }
  if (isNativeTv && get().entry && !get().entry?.url.startsWith('sample:')) {
    await evalNativePlayer(applyDanmakuScript(next))
  }
  showToast(next ? '弹幕已开启' : '弹幕已关闭')
}

export function syncDanmakuPreference() {
  if (isNativeTv && get().entry && !get().entry?.url.startsWith('sample:')) {
    void evalNativePlayer(applyDanmakuScript(get().danmaku))
  }
}

export async function selectCandidate(
  candidate: Candidate,
  manual = false,
  preserveSub?: { id: string; name?: string }
) {
  const { entry, config, run, candidates, selected } = get()
  if (!entry || !candidates.includes(candidate)) return
  if (selected && selected !== candidate) flushLiveProgress()
  subSwitch++
  const subId = preserveSub?.id
  const subName = preserveSub?.name ?? preserveSub?.id
  set({
    selected: candidate,
    activeSubId: subId,
    activeSubName: subName,
    pendingResume: computeResume(entry, candidate),
    videoInfo: undefined,
    auto: manual ? false : get().auto
  })
  recordWatch({
    lastLineId: candidate.id,
    lastSubLineId: subId,
    lastSubLineName: subName
  })
  if (isNativeTv && !candidate.url.startsWith('sample:')) {
    await openNativePlayer(candidate.url, config.policy)
    for (const delay of [1200, 3000]) {
      setTimeout(() => {
        if (get().run === run && get().selected === candidate) syncDanmakuPreference()
      }, delay)
    }
  }
}

export async function switchTvSubLine(candidate: Candidate, sub: SubLine, automatic = false) {
  const run = get().run
  const entry = get().entry
  const same = get().selected?.id === candidate.id
  flushLiveProgress()
  if (!same) {
    await selectCandidate(candidate, !automatic, { id: sub.id, name: sub.name })
  } else if (entry) {
    set({ pendingResume: computeResume(entry, candidate, true) })
  }
  if (get().run !== run || get().selected !== candidate) return
  const request = ++subSwitch
  set({ auto: automatic })
  if (!isNativeTv) return
  const current = () => request === subSwitch && get().run === run && get().selected === candidate
  const key = JSON.stringify('__vfSwitch' + request)
  // Android 的 evaluateJavascript 不会等待页面 Promise，分开提交和读取结果。
  for (let attempt = 0; attempt < 22 && current(); attempt++) {
    const status = await evalNativePlayer<string>(`(() => {
      const k = ${key}
      if (window[k] === 'done' || window[k] === 'waiting') return window[k]
      window[k] = 'waiting'
      Promise.resolve(${routeControls.clickScript(sub.id)}).then(ok => {
        window[k] = ok ? 'done' : 'retry'
      }, () => { window[k] = 'retry' })
      return 'waiting'
    })()`).catch(() => null)
    if (!current()) return
    if (status === 'done') {
      set({ activeSubId: sub.id, activeSubName: sub.name, videoInfo: undefined })
      recordWatch({ lastLineId: candidate.id, lastSubLineId: sub.id, lastSubLineName: sub.name })
      return
    }
    await new Promise(resolve => setTimeout(resolve, 350))
  }
  if (current()) showToast('页面没有确认切线，请换一条线路重试')
}

export async function playEntry(
  entry: Entry,
  list: Entry[] = entry.url.startsWith('sample:') ? episodes : [entry]
) {
  flushLiveProgress()
  liveSnapshot = null
  stopSearch()
  const run = crypto.randomUUID()
  const candidates = buildCandidates(entry.url, get().config.lines)
  if (!candidates.length) return showToast('请在“设置”中添加并启用已获授权的服务')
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
    (sameShow ? prev.activeSubId : undefined) ??
    historyMatch?.lastSubLineId
  const preferredSubName =
    entry.lastSubLineName ??
    (sameShow ? prev.activeSubName : undefined) ??
    historyMatch?.lastSubLineName
  const episodeTitle =
    entry.episodeTitle ??
    (entry.title.includes('·') ? entry.title.split('·').slice(1).join('·').trim() : undefined)
  const enrichedEntry: Entry = {
    ...entry,
    showKey,
    episodeTitle,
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
    candidates,
    selected: undefined,
    activeSubId: preferredSubId,
    activeSubName: preferredSubName,
    pendingResume: undefined,
    videoInfo: undefined,
    results: Object.fromEntries(candidates.map((c) => [c.id, { status: 'queued' }])),
    subLines: {},
    busy: true,
    hudVisible: false,
    peekVisible: true,
    drawer: 'none',
    auto: true
  })
  recordWatch({
    episodeTitle,
    lastLineId: preferredLineId,
    lastSubLineId: preferredSubId,
    lastSubLineName: preferredSubName
  })
  triggerPeek(3000)

  if (shouldFetchEpisodes) {
    const baseShowTitle = enrichedEntry.title.split('·')[0].trim()
    void fetchTvEpisodes(entry.url)
      .then((fetched) => {
        if (get().run !== run) return
        if ((list.length <= 1 && fetched.length > 1) || fetched.length > list.length) {
          const curKey = canonicalProgressKey(entry.url)
          const isShowOnly = curKey.startsWith('youku-show:') || curKey.startsWith('qq-cover:')
          const withCover = fetched.map((ep) => {
            const epLabel = ep.episodeTitle || ep.title
            const fullTitle =
              baseShowTitle && !ep.title.startsWith(baseShowTitle) && !ep.title.includes('·')
                ? `${baseShowTitle} · ${epLabel}`.slice(0, 256)
                : ep.title
            return {
              ...ep,
              title: fullTitle,
              episodeTitle:
                ep.episodeTitle ??
                (ep.title.includes('·') ? ep.title.split('·').slice(1).join('·').trim() : epLabel),
              showKey,
              ...(enrichedEntry.cover ? { cover: enrichedEntry.cover } : {})
            }
          })
          const hasCur = withCover.some((ep) => canonicalProgressKey(ep.url) === curKey)
          set({
            list: hasCur || isShowOnly ? withCover : [enrichedEntry, ...withCover],
            episodesLoading: false
          })
        } else {
          set({ episodesLoading: false })
        }
      })
      .catch(() => {
        if (get().run === run) set({ episodesLoading: false })
      })
  }

  if (isNativeTv) {
    await Promise.all([cancelNativeProbe(), closeNativePlayer()])
    if (get().run !== run) return
  }
  if (entry.url.startsWith('sample:')) {
    document.documentElement.classList.remove('native-playing')
    document.body.classList.remove('native-playing')
    set({
      results: {},
      selected: candidates[0],
      pendingResume: computeResume(enrichedEntry, candidates[0]),
      busy: false
    })
    recordWatch({ lastLineId: 'sample' })
    return
  }

  if (isNativeTv) {
    document.documentElement.classList.add('native-playing')
    document.body.classList.add('native-playing')
    const prefCandidate = preferredLineId
      ? candidates.find((c) => c.id === preferredLineId)
      : undefined
    if (prefCandidate) {
      await selectCandidate(
        prefCandidate,
        false,
        preferredSubId ? { id: preferredSubId, name: preferredSubName } : undefined
      )
      const prefLineName = get().config.lines.find((l) => l.id === prefCandidate.id)?.name
      if (prefLineName) {
        showToast(
          preferredSubName
            ? `已沿用上次线路：${prefLineName} · ${preferredSubName}`
            : `已沿用上次线路：${prefLineName}`
        )
      }
      if (preferredSubId && prefCandidate.id !== 'direct') {
        void switchTvSubLine(prefCandidate, {
          id: preferredSubId,
          name: preferredSubName ?? preferredSubId,
          active: false,
          result: { status: 'queued' }
        }, true)
      }
    }
    try {
      await startNativeProbe(run, candidates, get().config.policy)
      if (get().run === run && !get().selected && get().auto) {
        const ready = candidates.find((c) => get().results[c.id]?.status === 'ready')
        if (ready) await selectCandidate(ready)
      }
    } catch {
      if (get().run === run) showToast('检测失败，可在菜单中手动选择线路')
    } finally {
      if (get().run === run) {
        set({ busy: false })
      }
    }
  } else {
    set({
      selected: candidates[0],
      pendingResume: computeResume(enrichedEntry, candidates[0]),
      busy: false
    })
    showToast('当前为浏览器预览模式，安装 APK 后可调用原生 WebView 播放与测速')
  }
}

export async function closePlayer() {
  flushLiveProgress()
  liveSnapshot = null
  document.documentElement.classList.remove('native-playing')
  document.body.classList.remove('native-playing')
  clearTimeout(peekTimer)
  set({
    run: '',
    entry: undefined,
    selected: undefined,
    activeSubId: undefined,
    activeSubName: undefined,
    pendingResume: undefined,
    videoInfo: undefined,
    candidates: [],
    results: {},
    subLines: {},
    busy: false,
    drawer: 'none',
    hudVisible: false,
    peekVisible: false
  })
  await Promise.all([cancelNativeProbe(), closeNativePlayer()])
}

export async function togglePlayPause() {
  if (isNativeTv && get().entry && !get().entry?.url.startsWith('sample:')) {
    await evalNativePlayer(
      `(() => { if(typeof window.__vfExecCmd==='function'){window.__vfExecCmd({type:'togglePlay'});return true;} const v = document.querySelector('video'); if (!v) return false; if (v.paused) v.play(); else v.pause(); return true; })()`
    )
  } else {
    const v = document.querySelector<HTMLVideoElement>('video.tv-sample-video')
    if (v) {
      if (v.paused) void v.play()
      else v.pause()
    }
  }
}

export async function seekTo(targetSeconds: number) {
  const safe = Math.max(0, targetSeconds)
  if (isNativeTv && get().entry && !get().entry?.url.startsWith('sample:')) {
    await evalNativePlayer(
      `(() => { if(typeof window.__vfExecCmd==='function'){window.__vfExecCmd({type:'seek',time:${safe}});return true;} const v = document.querySelector('video'); if (!v || !isFinite(v.duration)) return false; v.currentTime = Math.max(0, Math.min(v.duration, ${safe})); return true; })()`
    )
  } else {
    const v = document.querySelector<HTMLVideoElement>('video.tv-sample-video')
    if (v && Number.isFinite(v.duration)) {
      v.currentTime = Math.max(0, Math.min(v.duration, safe))
    }
  }
}

export async function seekBy(deltaSeconds: number) {
  let nextTime: number | undefined
  if (isNativeTv && get().entry && !get().entry?.url.startsWith('sample:')) {
    const val = await evalNativePlayer<number>(
      `(() => { if(typeof window.__vfExecCmd==='function'){window.__vfExecCmd({type:'seekBy',delta:${deltaSeconds}});return 0;} const v = document.querySelector('video'); if (!v || !isFinite(v.duration)) return -1; const t = Math.max(0, Math.min(v.duration, v.currentTime + ${deltaSeconds})); v.currentTime = t; return t; })()`
    )
    if (typeof val === 'number' && val >= 0) nextTime = val
  } else {
    const v = document.querySelector<HTMLVideoElement>('video.tv-sample-video')
    if (v && Number.isFinite(v.duration)) {
      nextTime = Math.max(0, Math.min(v.duration, v.currentTime + deltaSeconds))
      v.currentTime = nextTime
    }
  }
  triggerPeek(2600)
  return nextTime
}

export function resolutionLabel(width: number, height: number) {
  if (width >= 3800 || height >= 2000) return '4K'
  if (width >= 2500 || height >= 1350) return '2K'
  if (width >= 1900 || height >= 1000) return '1080P'
  if (width >= 1200 || height >= 680) return '720P'
  if (width >= 800 || height >= 440) return '480P'
  return 'SD'
}
