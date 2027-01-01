import { app, BrowserWindow, ipcMain, type WebContents } from 'electron'
import { join } from 'node:path'
import Store from 'electron-store'
import { z } from 'zod'
import {
  episodes,
  type Api,
  type Config,
  type PlayerAction,
  type PlayerActionResult,
  type PlayerSnapshot,
  type VideoMetrics
} from '../shared/api'
import { fetchEpisodes } from './episodes'
import { operation, resolvePrefix, target, updateConfig } from './lines'
import { probe } from './probe'
import { installProtection } from './protection'
import { search } from './search'
import { createTrendingLoader } from '../shared/trending'
import { createAdapters } from './sites'
import { serveSamples } from './samples'

let main: BrowserWindow | null = null
let playerGuest: WebContents | undefined
let guestFullscreen = false
let active: AbortController | undefined
let activeSearch: AbortController | undefined

function setPlayerFullscreen(value: boolean) {
  if (guestFullscreen === value) return
  guestFullscreen = value
  if (main && !main.isDestroyed()) main.webContents.send('fullscreen', value)
}

const UNIFIED_CHROME_CSS_JS = `(function(){
  try {
    var id='__vf-hide-chrome';
    var st=document.getElementById(id);
    if(!st){st=document.createElement('style');st.id=id;(document.head||document.documentElement).appendChild(st);}
    st.textContent='.art-bottom,.art-controls,.art-mask,.art-info,.art-contextmenus,.art-notice,.art-state,.art-lock,'
      +'.art-layer-lock,.art-layer-cast,.art-layer-mini,.art-layer-top,.art-layer-header,.art-layer-online,'
      +'#film-title,#film-episode,#video-title-info,.art-layer-custom,.online-wrap,.player-features,#player-features,'
      +'.custom-top-bar,.route-trigger,.route-panel,.custom-panel,.react-player-panel-trigger,.line-loading__actions,'
      +'.watch-together,#top-info-layer,.custom-top-left,.custom-top-right,.custom-lock-btn,.custom-cast-btn,'
      +'#wt-top-btn-wrap,.custom-lock-btn *,.custom-cast-btn *,.lock-left,.lock-right,'
      +'.dplayer-controller,.dplayer-controller-mask,.dplayer-menu,.dplayer-notice,.xgplayer-controls,'
      +'[class*="online-wrap"],[class*="lock-wrap"],[class*="cast-btn"],[class*="custom-panel-btn"]'
      +'{opacity:0!important;pointer-events:none!important;visibility:hidden!important;}'
      +'#routes,#route-options,#route-list,.react-player-line-list,.player-drawer,.soplayer-line-host,.movie-player-expanded-panel'
      +'{opacity:0!important;pointer-events:none!important;position:fixed!important;left:-9999px!important;top:-9999px!important;width:0!important;height:0!important;}'
      +':root,.player-viewport,.player-viewport[data-account-open="true"],.art-video-player,.art-video-player:has(>.player-drawer),.art-video-player[data-soplayer-drawer="open"],.art-video-player[data-soplayer-account="true"]'
      +'{--drawer-size:0px!important;--drawer-height:0px!important;--soplayer-surface-width:100%!important;--soplayer-surface-height:100%!important;--soplayer-surface-right:0px!important;--soplayer-surface-bottom:0px!important;}'
      +'.player-viewport>.player-stage,.player-viewport[data-drawer-open="true"]>.player-stage'
      +'{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;}'
      +'.art-video-player{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;}'
      +'.art-video-player>:is(.art-video,.art-poster,.soplayer-opening-surface,.art-danmuku,.art-danmaku,.art-layers,.art-mask),video'
      +'{width:100%!important;height:100%!important;max-width:none!important;max-height:none!important;inset:0!important;}'
      +'.art-danmuku,.art-danmaku{visibility:visible!important;}'
      +'html,body{background:#000!important;overflow:hidden!important;margin:0!important;padding:0!important;}'
      +'video{object-fit:contain!important;}';
    document.querySelectorAll('video').forEach(function(v){v.controls=false;});
  } catch (e) {}
})()`

const PLAYER_SNAPSHOT_JS = `(() => {
  const videos = Array.from(document.querySelectorAll('video'))
  const decoded = videos.filter((v) => v.videoWidth > 0 && v.videoHeight > 0)
  decoded.sort((a, b) => b.videoWidth * b.videoHeight - a.videoWidth * a.videoHeight)
  const v = decoded[0] || videos[0]
  const dmCtrl = document.querySelector('.art-control-danmuku, .dplayer-comment-setting-type, [class*="danmaku-switch"], [class*="danmuku"]')
  const dmLayer = document.querySelector('.art-danmaku, .dplayer-danmaku, .xgplayer-danmaku, [class*="danmaku"], [class*="danmuku"]')
  const dmStyle = document.getElementById('__vf-hide-danmaku')
  const hasDanmaku = !!(dmCtrl || dmLayer)
  const danmakuOn = hasDanmaku && !(dmStyle && dmStyle.dataset.off === '1')
  if (!v) return { width: 0, height: 0, frames: 0, current: 0, duration: 0, paused: true, volume: 1, muted: false, rate: 1, hasDanmaku, danmakuOn, canPip: false, hasVideo: false }
  const q = typeof v.getVideoPlaybackQuality === 'function' ? v.getVideoPlaybackQuality() : null
  return {
    width: v.videoWidth || 0,
    height: v.videoHeight || 0,
    frames: q ? q.totalVideoFrames : 0,
    current: Number.isFinite(v.currentTime) ? v.currentTime : 0,
    duration: Number.isFinite(v.duration) ? v.duration : 0,
    paused: !!v.paused,
    volume: Number.isFinite(v.volume) ? v.volume : 1,
    muted: !!v.muted,
    rate: Number.isFinite(v.playbackRate) ? v.playbackRate : 1,
    hasDanmaku,
    danmakuOn,
    canPip: !!(document.pictureInPictureEnabled && !v.disablePictureInPicture && typeof v.requestPictureInPicture === 'function'),
    hasVideo: true
  }
})()`

function isPlayerSnapshot(value: unknown): value is PlayerSnapshot {
  return (
    !!value &&
    typeof value === 'object' &&
    'hasVideo' in value &&
    typeof value.hasVideo === 'boolean' &&
    'width' in value &&
    typeof value.width === 'number' &&
    'height' in value &&
    typeof value.height === 'number' &&
    'frames' in value &&
    typeof value.frames === 'number'
  )
}

function injectUnifiedChrome(guest: WebContents | undefined) {
  if (!guest || guest.isDestroyed()) return
  for (const frame of guest.mainFrame.framesInSubtree) {
    void frame.executeJavaScript(UNIFIED_CHROME_CSS_JS).catch(() => {})
  }
}

async function readPlayerSnapshot(guest: WebContents | undefined): Promise<PlayerSnapshot | null> {
  if (!guest || guest.isDestroyed()) return null
  const frames = guest.mainFrame.framesInSubtree
  const settled = await Promise.allSettled(
    frames.map((frame) =>
      Promise.race([
        frame.executeJavaScript(PLAYER_SNAPSHOT_JS),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1000))
      ])
    )
  )
  let best: PlayerSnapshot | null = null
  let anyDanmaku = false
  let dmOn = true
  for (const item of settled) {
    if (item.status !== 'fulfilled' || !isPlayerSnapshot(item.value)) continue
    if (item.value.hasDanmaku) {
      anyDanmaku = true
      if (!item.value.danmakuOn) dmOn = false
    }
    if (!item.value.hasVideo) continue
    const area = item.value.width * item.value.height
    const bestArea = best ? best.width * best.height : -1
    if (
      !best ||
      area > bestArea ||
      (area === bestArea && item.value.frames > best.frames) ||
      (area === bestArea && item.value.duration > best.duration)
    ) {
      best = item.value
    }
  }
  if (!best) return null
  return { ...best, hasDanmaku: anyDanmaku || best.hasDanmaku, danmakuOn: anyDanmaku ? dmOn : best.danmakuOn }
}

async function readVideoMetrics(guest: WebContents | undefined): Promise<VideoMetrics | null> {
  const snap = await readPlayerSnapshot(guest)
  if (!snap || snap.width <= 0 || snap.height <= 0) return null
  return { width: snap.width, height: snap.height, frames: snap.frames }
}

async function runPlayerAction(
  guest: WebContents | undefined,
  action: PlayerAction
): Promise<PlayerActionResult> {
  if (!guest || guest.isDestroyed()) return { ok: false, reason: 'unavailable' }
  const frames = guest.mainFrame.framesInSubtree
  if (action.type === 'toggleDanmaku') {
    const nextOn = action.on
    let found = false
    let resultOn = true
    for (const frame of frames) {
      try {
        const res = (await frame.executeJavaScript(`(() => {
          const dmCtrl = document.querySelector('.art-control-danmuku, .dplayer-comment-setting-type, [class*="danmaku-switch"], [class*="danmuku"]')
          const dmLayer = document.querySelector('.art-danmaku, .dplayer-danmaku, .xgplayer-danmaku, [class*="danmaku"], [class*="danmuku"]')
          if (!dmCtrl && !dmLayer) return { found: false }
          let st = document.getElementById('__vf-hide-danmaku')
          const curOff = !!(st && st.dataset.off === '1')
          const targetOn = ${nextOn === undefined ? 'curOff' : String(nextOn)}
          if (!st) {
            st = document.createElement('style')
            st.id = '__vf-hide-danmaku'
            ;(document.head || document.documentElement).appendChild(st)
          }
          st.dataset.off = targetOn ? '0' : '1'
          st.textContent = targetOn ? '' : '.art-danmaku,.dplayer-danmaku,.xgplayer-danmaku,[class*="danmaku"],[class*="danmuku"]{display:none!important;opacity:0!important;}'
          return { found: true, on: targetOn }
        })()`)) as { found?: boolean; on?: boolean }
        if (res?.found) {
          found = true
          resultOn = !!res.on
        }
      } catch {
        // Ignore detached/cross-process frame errors.
      }
    }
    return found ? { ok: true, value: resultOn } : { ok: false, reason: 'unsupported' }
  }

  let targetFrame: Electron.WebFrameMain | undefined
  let bestScore = -1
  for (const frame of frames) {
    try {
      const score = (await frame.executeJavaScript(`(() => {
        const vs = Array.from(document.querySelectorAll('video'))
        if (!vs.length) return -1
        let max = 0
        for (const v of vs) max = Math.max(max, (v.videoWidth || 0) * (v.videoHeight || 0) + (v.duration > 0 ? 1 : 0))
        return max
      })()`)) as number
      if (typeof score === 'number' && score > bestScore) {
        bestScore = score
        targetFrame = frame
      }
    } catch {
      // Skip unreadable frame.
    }
  }
  if (!targetFrame) return { ok: false, reason: 'unavailable' }

  if (action.type === 'pip') {
    try {
      const ok = await targetFrame.executeJavaScript(
        `(async () => {
          const vs = Array.from(document.querySelectorAll('video')).filter((v) => v.videoWidth > 0)
          vs.sort((a, b) => b.videoWidth * b.videoHeight - a.videoWidth * a.videoHeight)
          const v = vs[0]
          if (!v || !document.pictureInPictureEnabled || v.disablePictureInPicture) return false
          if (document.pictureInPictureElement) { await document.exitPictureInPicture(); return true }
          await v.requestPictureInPicture()
          return true
        })()`,
        true
      )
      return ok ? { ok: true } : { ok: false, reason: 'unsupported' }
    } catch {
      return { ok: false, reason: 'unsupported' }
    }
  }

  const scriptByAction: Record<Exclude<PlayerAction['type'], 'toggleDanmaku' | 'pip'>, string> = {
    togglePlay: `(() => {
      const vs = Array.from(document.querySelectorAll('video'))
      vs.sort((a, b) => b.videoWidth * b.videoHeight - a.videoWidth * a.videoHeight)
      const v = vs[0]; if (!v) return false
      if (v.paused) void v.play(); else v.pause()
      return !v.paused
    })()`,
    seek: `(() => {
      const vs = Array.from(document.querySelectorAll('video'))
      vs.sort((a, b) => b.videoWidth * b.videoHeight - a.videoWidth * a.videoHeight)
      const v = vs[0]; if (!v || !Number.isFinite(v.duration) || v.duration <= 0) return false
      const t = Math.max(0, Math.min(v.duration, ${action.type === 'seek' ? action.time : 0}))
      v.currentTime = t; return true
    })()`,
    seekBy: `(() => {
      const vs = Array.from(document.querySelectorAll('video'))
      vs.sort((a, b) => b.videoWidth * b.videoHeight - a.videoWidth * a.videoHeight)
      const v = vs[0]; if (!v || !Number.isFinite(v.duration) || v.duration <= 0) return false
      const t = Math.max(0, Math.min(v.duration, (v.currentTime || 0) + ${action.type === 'seekBy' ? action.delta : 0}))
      v.currentTime = t; return true
    })()`,
    volume: `(() => {
      const val = Math.max(0, Math.min(1, ${action.type === 'volume' ? action.value : 1}))
      document.querySelectorAll('video').forEach((v) => { v.volume = val; if (val > 0) v.muted = false })
      return true
    })()`,
    toggleMute: `(() => {
      const vs = Array.from(document.querySelectorAll('video'))
      if (!vs.length) return false
      const next = !vs[0].muted
      vs.forEach((v) => { v.muted = next })
      return next
    })()`,
    rate: `(() => {
      const r = Math.max(0.25, Math.min(4, ${action.type === 'rate' ? action.value : 1}))
      document.querySelectorAll('video').forEach((v) => { v.playbackRate = r })
      return true
    })()`
  }
  try {
    const res = await targetFrame.executeJavaScript(scriptByAction[action.type], true)
    return { ok: !!res, value: typeof res === 'boolean' ? res : undefined }
  } catch {
    return { ok: false, reason: 'unavailable' }
  }
}

function createWindow() {
  const win = new BrowserWindow({
    icon: join(app.getAppPath(), 'build/icon.png'),
    width: 1280,
    height: 830,
    minWidth: 960,
    minHeight: 660,
    backgroundColor: '#0d0e12',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true
    }
  })
  main = win
  win.setMenuBarVisibility(false)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.on('did-attach-webview', (_, guest) => {
    playerGuest = guest
    const reapply = () => {
      injectUnifiedChrome(guest)
      setTimeout(() => injectUnifiedChrome(guest), 900)
      setTimeout(() => injectUnifiedChrome(guest), 2400)
    }
    guest.on('did-frame-finish-load', reapply)
    guest.on('dom-ready', reapply)
    guest.on('enter-html-full-screen', () => setPlayerFullscreen(true))
    guest.on('leave-html-full-screen', () => setPlayerFullscreen(false))
    guest.on('destroyed', () => {
      if (playerGuest === guest) playerGuest = undefined
      if (guestFullscreen) {
        setPlayerFullscreen(false)
        if (!win.isDestroyed() && win.isFullScreen()) win.setFullScreen(false)
      }
    })
  })
  win.on('leave-full-screen', () => setPlayerFullscreen(false))
  win.webContents.on('did-start-navigation', (event) => {
    if (event.isMainFrame) {
      active?.abort()
      activeSearch?.abort()
    }
  })
  win.on('closed', () => {
    main = null
    playerGuest = undefined
    guestFullscreen = false
    active?.abort()
    activeSearch?.abort()
  })
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL)
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'))
}

type Handlers = Omit<Api, 'onProgress' | 'onFullscreen'>
function register<K extends keyof Handlers>(channel: K, handler: Handlers[K]) {
  ipcMain.handle(channel, (event, ...args) => {
    if (
      !main ||
      event.sender !== main.webContents ||
      event.senderFrame !== main.webContents.mainFrame
    )
      throw Error('拒绝访问')
    return Reflect.apply(handler, undefined, args)
  })
}

app
  .whenReady()
  .then(async () => {
    const store = new Store<Config>({
      defaults: {
        lines: [],
        history: [],
        favorites: [],
        progress: {},
        policy: { blocked: ['doubleclick.net', 'googlesyndication.com'], noReferer: false }
      }
    })
    let policy = store.get('policy')
    installProtection(() => policy)
    const searchAdapters = createAdapters(() => policy)
    const samples = await serveSamples()
    function prepare(input: string) {
      const url = target.parse(input)
      const index = episodes.findIndex((e) => e.url === url)
      if (index !== -1) return samples(index)
      const list = store
        .get('lines')
        .filter((l) => l.enabled)
        .map((l) => ({ id: l.id, url: resolvePrefix(l.prefix, url) }))
      if (/\.(mp4|m3u8|flv|webm)$/i.test(new URL(url).pathname)) list.unshift({ id: 'direct', url })
      return list
    }
    register('read', async () => store.store)
    register('update', async (input) => {
      const op = operation.parse(input)
      const config = updateConfig(store.store, op)
      store.store = config
      policy = config.policy
      return config
    })
    register(
      'trending',
      createTrendingLoader(async (url) => {
        const response = await fetch(url, {
          signal: AbortSignal.timeout(6000),
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
          }
        })
        return response.ok ? response.text() : ''
      })
    )
    register('episodes', async (url) => fetchEpisodes(target.parse(url)))
    register('search', async (query) => {
      const q = z.string().trim().min(1).max(128).parse(query)
      activeSearch?.abort()
      const controller = new AbortController()
      activeSearch = controller
      try {
        return await search(q, searchAdapters, 10000, controller.signal)
      } finally {
        if (activeSearch === controller) activeSearch = undefined
      }
    })
    register('cancelSearch', async () => {
      activeSearch?.abort()
    })
    register('prepare', async (url) => prepare(url))
    register('cancel', async () => {
      active?.abort()
    })
    register('videoMetrics', () => readVideoMetrics(playerGuest))
    register('playerSnapshot', () => readPlayerSnapshot(playerGuest))
    register('playerAction', (action) => runPlayerAction(playerGuest, action))
    register('setFullscreen', async (fullscreen) => {
      if (!main || main.isDestroyed()) return
      main.setFullScreen(!!fullscreen)
      setPlayerFullscreen(!!fullscreen)
    })
    register('start', async (run, input) => {
      z.string().uuid().parse(run)
      const list = prepare(input)
      active?.abort()
      const controller = new AbortController()
      active = controller
      const initial = store.get('lines')
      try {
        await probe(list, policy, controller.signal, (id, update) => {
          if (active !== controller) return
          const { result } = update
          if (
            result &&
            (result.status === 'ready' || result.status === 'timeout' || result.status === 'failed')
          ) {
            const latest = store.get('lines')
            const line = latest.find((l) => l.id === id)
            if (line && line.prefix === initial.find((l) => l.id === id)?.prefix) {
              line.attempts++
              if (result.status === 'ready') {
                line.successes++
                line.totalMs += result.ms
              }
              store.set('lines', latest)
            }
          }
          main?.webContents.send('progress', { run, id, ...update })
        })
      } finally {
        if (active === controller) active = undefined
      }
      return store.get('lines')
    })
    createWindow()
    app.on('activate', () => {
      if (!main) createWindow()
    })
  })
  .catch((err) => {
    console.error(err)
    app.quit()
  })
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
app.on('before-quit', () => {
  active?.abort()
  activeSearch?.abort()
})
