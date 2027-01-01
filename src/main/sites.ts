import { BrowserWindow, session } from 'electron'
import type { Show } from '../shared/api'
import type { Policy } from '../shared/types'
import { guestPreferences } from './protection'
import { localAdapter, type SearchAdapter } from './search'
import { normalizeCards, type RawCard } from './sites-parse'

import { siteSpecs, type SiteSpec } from '../shared/sites'

interface ExtractResult {
  ready: boolean
  cards: RawCard[]
}

const BLOCKED_RESOURCE_TYPES = new Set(['image', 'media', 'font'])
const POLL_INTERVAL_MS = 350

const siteSlots = new Map<string, Promise<void>>()

function denyDownload(event: Electron.Event) {
  event.preventDefault()
}

function isAllowedHost(rawUrl: string, allowedHosts: readonly string[]): boolean {
  const parsed = URL.parse(rawUrl)
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) return false
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '')
  return allowedHosts.some((allowed) => host === allowed || host.endsWith('.' + allowed))
}

async function runSiteSearch(
  spec: SiteSpec,
  query: string,
  getPolicy: () => Policy,
  signal: AbortSignal
): Promise<Show[]> {
  if (signal.aborted) return []

  const ses = session.fromPartition('vf-search-' + spec.id, { cache: false })
  ses.off('will-download', denyDownload).on('will-download', denyDownload)
  ses.setPermissionCheckHandler(() => false)
  ses.setPermissionRequestHandler((_, __, reply) => reply(false))
  ses.webRequest.onBeforeRequest(({ url, resourceType }, reply) => {
    if (BLOCKED_RESOURCE_TYPES.has(resourceType)) {
      reply({ cancel: true })
      return
    }
    const host = URL.parse(url)?.hostname.toLowerCase().replace(/\.$/, '')
    const cancel =
      !!host && getPolicy().blocked.some((domain) => host === domain || host.endsWith('.' + domain))
    reply({ cancel })
  })

  const win = new BrowserWindow({
    show: false,
    webPreferences: { ...guestPreferences, session: ses, backgroundThrottling: false }
  })

  const { promise, resolve, reject } = Promise.withResolvers<Show[]>()
  let settled = false
  let polling = false
  let pollTimer: ReturnType<typeof setTimeout> | undefined

  const finish = (shows: Show[]) => {
    if (settled) return
    settled = true
    resolve(shows)
  }

  const fail = (error: Error) => {
    if (settled) return
    settled = true
    reject(error)
  }

  const onAbort = () => finish([])

  try {
    win.webContents.setAudioMuted(true)
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (event) => {
      if (!isAllowedHost(event.url, spec.allowedHosts)) event.preventDefault()
    })
    win.webContents.on('will-redirect', (event) => {
      if (event.isMainFrame && !isAllowedHost(event.url, spec.allowedHosts)) event.preventDefault()
    })

    signal.addEventListener('abort', onAbort, { once: true })

    win.once('closed', () => fail(Error('窗口已关闭')))
    win.webContents.once('render-process-gone', (_, details) => fail(Error(details.reason)))
    win.webContents.on('did-fail-load', (_, errorCode, errorDescription, _url, isMainFrame) => {
      if (isMainFrame && errorCode !== -3) fail(Error(errorDescription || '页面加载失败'))
    })

    const poll = async () => {
      if (settled || signal.aborted || win.isDestroyed()) return
      try {
        const result = (await win.webContents.executeJavaScript(
          spec.extractScript,
          true
        )) as ExtractResult | null
        if (settled || signal.aborted) return
        if (result?.ready) {
          finish(normalizeCards(Array.isArray(result.cards) ? result.cards : [], spec.name))
          return
        }
      } catch {
        // Page may still be hydrating; retry on next poll tick.
      }
      if (!settled && !signal.aborted && !win.isDestroyed()) {
        pollTimer = setTimeout(() => void poll(), POLL_INTERVAL_MS)
      }
    }

    const startPolling = () => {
      if (polling || settled || signal.aborted) return
      polling = true
      void poll()
    }

    win.webContents.once('dom-ready', startPolling)
    win.webContents.once('did-finish-load', startPolling)

    win.loadURL(spec.buildUrl(query)).catch((error: unknown) => {
      const errno = (error as { errno?: number } | null)?.errno
      if (errno === -3) return
      fail(error instanceof Error ? error : Error(String(error)))
    })

    return await promise
  } finally {
    settled = true
    signal.removeEventListener('abort', onAbort)
    clearTimeout(pollTimer)
    ses.webRequest.onBeforeRequest(null)
    if (!win.isDestroyed()) win.destroy()
    await ses.clearData().catch(() => {})
  }
}

async function searchSite(
  spec: SiteSpec,
  query: string,
  getPolicy: () => Policy,
  signal: AbortSignal
): Promise<Show[]> {
  const previous = siteSlots.get(spec.id) ?? Promise.resolve()
  let release!: () => void
  const current = new Promise<void>((resolve) => {
    release = resolve
  })
  siteSlots.set(spec.id, current)
  try {
    await previous
    if (signal.aborted) return []
    return await runSiteSearch(spec, query, getPolicy, signal)
  } finally {
    release()
  }
}

export function createSiteAdapters(getPolicy: () => Policy): SearchAdapter[] {
  return siteSpecs.map((spec) => ({
    name: spec.name,
    search: (query, signal) => searchSite(spec, query, getPolicy, signal)
  }))
}

export function createAdapters(getPolicy: () => Policy): SearchAdapter[] {
  return [localAdapter, ...createSiteAdapters(getPolicy)]
}
