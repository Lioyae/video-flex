import { app, session, type WebContents, type WebPreferences } from 'electron'
import type { Policy } from '../shared/types'

const playerPartition = 'vf-player'
export const guestPreferences: WebPreferences = {
  nodeIntegration: false,
  nodeIntegrationInWorker: false,
  nodeIntegrationInSubFrames: false,
  contextIsolation: true,
  sandbox: true,
  webviewTag: false,
  webSecurity: true,
  allowRunningInsecureContent: false,
  disableDialogs: true,
  autoplayPolicy: 'no-user-gesture-required'
}

function denyDownload(event: Electron.Event) {
  event.preventDefault()
}

export function protectedSession(partition: string, getPolicy: () => Policy) {
  const ses = session.fromPartition(partition, { cache: false })
  ses.off('will-download', denyDownload).on('will-download', denyDownload)
  ses.setPermissionCheckHandler((_, permission) => permission === 'fullscreen')
  ses.setPermissionRequestHandler((_, permission, reply) => reply(permission === 'fullscreen'))
  ses.webRequest.onBeforeRequest(({ url }, reply) => {
    const host = URL.parse(url)?.hostname.replace(/\.$/, '')
    const cancel =
      !!host && getPolicy().blocked.some((domain) => host === domain || host.endsWith('.' + domain))
    reply({ cancel })
  })
  ses.webRequest.onBeforeSendHeaders(({ requestHeaders }, reply) => {
    if (getPolicy().noReferer) {
      for (const key of Object.keys(requestHeaders)) {
        if (key.toLowerCase() === 'referer') delete requestHeaders[key]
      }
    }
    reply({ requestHeaders })
  })
  return ses
}

function httpOrigin(raw: string) {
  const url = URL.parse(raw)
  if (url && (url.protocol === 'https:' || url.protocol === 'http:')) return url.origin
}

function sameOrigin(initialOrigin: string, targetUrl: string) {
  const targetOrigin = httpOrigin(targetUrl)
  return targetOrigin === initialOrigin
}

export function protectContents(contents: WebContents) {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  let origin: string | undefined
  contents.on('did-start-navigation', (event) => {
    if (event.isMainFrame) origin ??= httpOrigin(event.url)
  })
  contents.on('will-navigate', (event) => {
    if (!origin || !sameOrigin(origin, event.url)) event.preventDefault()
  })
  contents.on('will-redirect', (event) => {
    if (event.isMainFrame && (!origin || !sameOrigin(origin, event.url))) event.preventDefault()
  })
}

export function installProtection(getPolicy: () => Policy) {
  protectedSession(playerPartition, getPolicy)
  app.on('web-contents-created', (_, contents) => {
    if (contents.getType() === 'webview') protectContents(contents)
    contents.on('will-attach-webview', (event, prefs, params) => {
      if ((params.partition ?? prefs.partition) !== playerPartition || !httpOrigin(params.src)) {
        event.preventDefault()
        return
      }
      delete prefs.preload
      Object.assign(prefs, guestPreferences, { partition: playerPartition })
    })
  })
}
