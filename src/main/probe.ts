import { BrowserWindow, type Session } from 'electron'
import { routeControls } from '../shared/aggregators'
import type { Candidate, Policy, ProbeResult, SubLine } from '../shared/types'
import { guestPreferences, protectContents, protectedSession } from './protection'

const MAX_SUB_LINES = 16
const SUB_LIST_POLL_MS = 350
const SUB_INITIAL_MEDIA_GRACE_MS = 2500
const SUB_LINE_TIMEOUT_MS = 4500

export interface ProbeUpdate {
  result?: ProbeResult
  subLines?: SubLine[]
}

interface AggTask {
  id: string
  url: string
  parentReady: boolean
}

interface RawSubLine {
  id?: unknown
  name?: unknown
  active?: unknown
}

function isMedia(
  response: Electron.OnResponseStartedListenerDetails,
  excludeTs = false
): string | null {
  if (![200, 206].includes(response.statusCode)) return null
  const url = URL.parse(response.url)
  if (!url || !['http:', 'https:'].includes(url.protocol)) return null
  const mime =
    Object.entries(response.responseHeaders ?? {}).find(
      ([key]) => key.toLowerCase() === 'content-type'
    )?.[1][0] ?? ''
  if (excludeTs) {
    if (/\.ts$/i.test(url.pathname) || /mp2t/i.test(mime)) return null
    const matched = /\.(m3u8|mp4|flv)$/i.test(url.pathname) || /mpegurl|^video\//i.test(mime)
    return matched ? response.url : null
  }
  const matched = /\.(m3u8|mp4|flv)$/i.test(url.pathname) || /^video\/|mpegurl/i.test(mime)
  return matched ? response.url : null
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted || ms <= 0) return Promise.resolve()
  const { promise, resolve } = Promise.withResolvers<void>()
  const done = () => {
    clearTimeout(timer)
    signal.removeEventListener('abort', done)
    resolve()
  }
  const timer = setTimeout(done, ms)
  signal.addEventListener('abort', done, { once: true })
  return promise
}

function normalizeSubLines(raw: unknown): { id: string; name: string; active: boolean }[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const result: { id: string; name: string; active: boolean }[] = []
  for (const item of raw as RawSubLine[]) {
    const id = typeof item?.id === 'string' ? item.id.trim() : ''
    const name = typeof item?.name === 'string' ? item.name.trim() : ''
    if (!id || !name || seen.has(id)) continue
    seen.add(id)
    result.push({ id, name, active: item?.active === true })
    if (result.length >= MAX_SUB_LINES) break
  }
  return result
}

async function check(
  ses: Session,
  url: string,
  signal: AbortSignal,
  timeoutMs: number
): Promise<ProbeResult> {
  if (signal.aborted) return { status: 'cancelled' }
  const start = performance.now()
  const win = new BrowserWindow({
    show: false,
    webPreferences: { ...guestPreferences, session: ses, backgroundThrottling: false }
  })
  const { promise, resolve } = Promise.withResolvers<ProbeResult>()
  const abort = () => resolve({ status: 'cancelled' })
  const timer = setTimeout(() => resolve({ status: 'timeout' }), timeoutMs)
  try {
    win.webContents.setAudioMuted(true)
    protectContents(win.webContents)
    signal.addEventListener('abort', abort)
    win.once('closed', () => resolve({ status: 'failed', reason: '窗口已关闭' }))
    win.webContents.once('render-process-gone', (_, details) => {
      resolve({ status: 'failed', reason: details.reason })
    })
    ses.webRequest.onResponseStarted((response) => {
      if (response.webContentsId && response.webContentsId !== win.webContents.id) return
      if (isMedia(response)) {
        resolve({ status: 'ready', ms: Math.round(performance.now() - start) })
      }
    })
    win.loadURL(url).catch((error) => resolve({ status: 'failed', reason: error.message }))
    return await promise
  } finally {
    signal.removeEventListener('abort', abort)
    clearTimeout(timer)
    ses.webRequest.onResponseStarted(null)
    if (!win.isDestroyed()) win.destroy()
  }
}

async function probeAggregatorSubLines(
  ses: Session,
  task: AggTask,
  signal: AbortSignal,
  timeoutMs: number,
  emitSubLines: (subLines: SubLine[]) => void
): Promise<void> {
  if (signal.aborted) return
  const loadStart = performance.now()
  const win = new BrowserWindow({
    show: false,
    webPreferences: { ...guestPreferences, session: ses, backgroundThrottling: false }
  })

  let initialMediaUrl: string | undefined
  let initialMs: number | undefined
  let lastMediaUrl: string | undefined
  let onMedia: ((url: string) => void) | undefined
  let onInitialMedia: (() => void) | undefined
  let windowDead = false
  let deadReason = ''
  let onDeadNotify: ((reason: string) => void) | undefined

  const markDead = (reason: string) => {
    if (windowDead) return
    windowDead = true
    deadReason = reason
    onDeadNotify?.(reason)
  }

  try {
    win.webContents.setAudioMuted(true)
    protectContents(win.webContents)
    win.once('closed', () => markDead('窗口已关闭'))
    win.webContents.once('render-process-gone', (_, details) => markDead(details.reason))
    ses.webRequest.onResponseStarted((response) => {
      if (response.webContentsId && response.webContentsId !== win.webContents.id) return
      const mediaUrl = isMedia(response, true)
      if (!mediaUrl) return
      if (onMedia) {
        onMedia(mediaUrl)
        return
      }
      if (!initialMediaUrl) {
        initialMediaUrl = mediaUrl
        initialMs = Math.round(performance.now() - loadStart)
        onInitialMedia?.()
      }
    })
    win.loadURL(task.url).catch((error: unknown) => {
      const errno = (error as { errno?: number } | null)?.errno
      if (errno === -3) return
      markDead(error instanceof Error ? error.message : String(error))
    })

    const deadline = loadStart + timeoutMs
    let discovered: { id: string; name: string; active: boolean }[] = []
    // 远端脚本可能始终不返回。使取消和超时独立于页面的 JS 事件循环。
    const stop = Promise.withResolvers<undefined>()
    const interrupt = () => stop.resolve(undefined)
    const timer = setTimeout(interrupt, Math.max(0, deadline - performance.now()))
    signal.addEventListener('abort', interrupt, { once: true })
    onDeadNotify = interrupt
    try {
      while (!signal.aborted && !windowDead && performance.now() < deadline) {
        const raw = await Promise.race([
          win.webContents.executeJavaScript(routeControls.listScript, true).catch(() => []),
          stop.promise
        ])
        if (raw === undefined) break
        discovered = normalizeSubLines(raw)
        if (discovered.length) break
        await delay(Math.min(SUB_LIST_POLL_MS, deadline - performance.now()), signal)
      }
    } finally {
      clearTimeout(timer)
      onDeadNotify = undefined
      signal.removeEventListener('abort', interrupt)
    }
    if (signal.aborted || windowDead || discovered.length === 0) return

    if (task.parentReady && !initialMediaUrl && discovered.some((item) => item.active)) {
      const grace = Promise.withResolvers<void>()
      const timer = setTimeout(grace.resolve, SUB_INITIAL_MEDIA_GRACE_MS)
      const abort = () => grace.resolve()
      onInitialMedia = grace.resolve
      onDeadNotify = () => grace.resolve()
      signal.addEventListener('abort', abort, { once: true })
      try {
        await grace.promise
      } finally {
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
        onInitialMedia = undefined
        onDeadNotify = undefined
      }
    }
    if (signal.aborted || windowDead) return

    const canSeedActive = task.parentReady && !!initialMediaUrl && initialMs !== undefined
    if (canSeedActive) lastMediaUrl = initialMediaUrl

    const subLines: SubLine[] = discovered.map((item) => ({
      id: item.id,
      name: item.name,
      ...(item.active ? { active: true } : {}),
      result:
        item.active && canSeedActive
          ? { status: 'ready', ms: initialMs! }
          : { status: 'queued' }
    }))
    const snapshot = (): SubLine[] => subLines.map((item) => ({ ...item, result: { ...item.result } }))
    emitSubLines(snapshot())

    for (let i = 0; i < subLines.length; i++) {
      const item = subLines[i]
      if (item.result.status !== 'queued') continue
      if (signal.aborted) {
        for (let j = i; j < subLines.length; j++) {
          if (subLines[j].result.status === 'queued') subLines[j].result = { status: 'cancelled' }
        }
        emitSubLines(snapshot())
        break
      }
      if (windowDead) {
        for (let j = i; j < subLines.length; j++) {
          if (subLines[j].result.status === 'queued') {
            subLines[j].result = { status: 'failed', reason: deadReason || '窗口已关闭' }
          }
        }
        emitSubLines(snapshot())
        break
      }

      item.result = { status: 'checking' }
      emitSubLines(snapshot())

      const previousUrl = lastMediaUrl
      const subStart = performance.now()
      const { promise, resolve } = Promise.withResolvers<ProbeResult>()
      let settled = false
      const finishSub = (res: ProbeResult) => {
        if (settled) return
        settled = true
        resolve(res)
      }
      const abort = () => finishSub({ status: 'cancelled' })
      const timer = setTimeout(() => finishSub({ status: 'timeout' }), SUB_LINE_TIMEOUT_MS)
      onDeadNotify = (reason) => finishSub({ status: 'failed', reason: reason || '窗口已关闭' })
      onMedia = (mediaUrl) => {
        if (mediaUrl === previousUrl) return
        lastMediaUrl = mediaUrl
        finishSub({ status: 'ready', ms: Math.round(performance.now() - subStart) })
      }
      signal.addEventListener('abort', abort, { once: true })

      try {
        win.webContents
          .executeJavaScript(routeControls.clickScript(item.id), true)
          .then((clicked) => {
            if (clicked === false) finishSub({ status: 'failed', reason: '无法切换线路' })
          })
          .catch((error: unknown) => {
            finishSub({
              status: 'failed',
              reason: error instanceof Error ? error.message : String(error)
            })
          })
        item.result = await promise
      } finally {
        signal.removeEventListener('abort', abort)
        clearTimeout(timer)
        onMedia = undefined
        onDeadNotify = undefined
      }
      emitSubLines(snapshot())
    }
  } finally {
    ses.webRequest.onResponseStarted(null)
    if (!win.isDestroyed()) win.destroy()
  }
}

// 每个槽位复用一个内存分区。旧任务清理完毕后，新任务才能接管该分区的请求监听器。
const slots = Array.from({ length: 3 }, () => Promise.resolve())

export async function probe(
  candidates: Candidate[],
  policy: Policy,
  signal: AbortSignal,
  emit: (id: string, update: ProbeUpdate) => void,
  timeoutMs = 8000
): Promise<void> {
  const queue = candidates.values()
  const aggQueue: AggTask[] = []
  let phase1Remaining = slots.length
  const phase1Barrier = Promise.withResolvers<void>()

  const workers = slots.map((previous, index) => {
    const work = previous.then(async () => {
      const ses = protectedSession('vf-probe-' + index, () => policy)
      try {
        for (const { id, url } of queue) {
          if (signal.aborted) {
            emit(id, { result: { status: 'cancelled' } })
            continue
          }
          emit(id, { result: { status: 'checking' } })
          let result: ProbeResult
          try {
            result = await check(ses, url, signal, timeoutMs)
          } catch (error) {
            result = { status: 'failed', reason: String(error) }
          }
          emit(id, { result })
          await ses.clearData().catch(() => {})
          if (!signal.aborted && result.status !== 'failed') {
            if (id !== 'direct' && !id.startsWith('sample-')) {
              aggQueue.push({ id, url, parentReady: result.status === 'ready' })
            }
          }
        }
      } finally {
        phase1Remaining--
        if (phase1Remaining === 0) phase1Barrier.resolve()
      }

      await phase1Barrier.promise
      if (signal.aborted) return

      for (let task = aggQueue.shift(); task; task = aggQueue.shift()) {
        if (signal.aborted) break
        await probeAggregatorSubLines(ses, task, signal, timeoutMs, (subLines) => {
          emit(task.id, { subLines })
        })
        await ses.clearData().catch(() => {})
      }
    })
    slots[index] = work.catch(() => {})
    return work
  })
  await Promise.all(workers)
}
