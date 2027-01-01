import { useEffect, useRef, useState } from 'react'
import {
  Gauge,
  ListVideo,
  Maximize,
  MessageSquare,
  MessageSquareOff,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  SlidersHorizontal,
  Volume2,
  VolumeX
} from 'lucide-react'
import { canonicalProgressKey } from '../../shared/progress'
import type { PlayerSnapshot } from '../../shared/api'
import {
  api,
  clearPendingResume,
  play,
  recordLiveProgress,
  resetProgressFor,
  switchSubLine,
  usePlayer
} from './state'

export function formatTime(sec: number) {
  if (!Number.isFinite(sec) || sec < 0) return '00:00'
  const total = Math.floor(sec)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

export function resolutionLabel(width: number, height: number) {
  if (width >= 3800 || height >= 2000) return '4K'
  if (width >= 2500 || height >= 1350) return '2K'
  if (width >= 1900 || height >= 1000) return '1080P'
  if (width >= 1200 || height >= 680) return '720P'
  if (width >= 800 || height >= 440) return '480P'
  return 'SD'
}

const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2]

function subLineTier(name: string): string | null {
  if (/4k|2160/i.test(name)) return '4K'
  if (/2k|1440/i.test(name)) return '2K'
  if (/1080/i.test(name)) return '1080P'
  if (/720/i.test(name)) return '720P'
  return null
}

type Drawer = 'none' | 'quality' | 'rate' | 'episodes'

export function PlayerHud() {
  const { entry, list, config, selected, subLines, videoInfo, fullscreen, pendingResume } =
    usePlayer()
  const [snap, setSnap] = useState<PlayerSnapshot | null>(null)
  const [hover, setHover] = useState(false)
  const [active, setActive] = useState(true)
  const [drawer, setDrawer] = useState<Drawer>('none')
  const [notice, setNotice] = useState<{ text: string; restart?: boolean } | null>(null)
  const [danmakuPref, setDanmakuPref] = useState<boolean>(
    () => localStorage.getItem('vf_danmaku') !== '0'
  )
  const idleTimer = useRef<number>(undefined)
  const noticeTimer = useRef<number>(undefined)
  const appliedDmFor = useRef<string>('')
  const prevFrames = useRef(0)
  const prevAt = useRef(0)

  function showNotice(text: string, restart = false, ms = 3200) {
    setNotice({ text, restart })
    clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => setNotice(null), ms)
  }

  function wake() {
    setActive(true)
    clearTimeout(idleTimer.current)
    idleTimer.current = window.setTimeout(() => setActive(false), 2600)
  }

  useEffect(() => {
    setSnap(null)
    setDrawer('none')
    prevFrames.current = 0
    prevAt.current = 0
    appliedDmFor.current = ''
    if (!selected || !entry) {
      usePlayer.setState({ videoInfo: undefined })
      return
    }
    wake()
    let disposed = false
    let timer: number
    async function poll() {
      try {
        const next = await api.playerSnapshot()
        if (disposed) return
        setSnap(next)
        if (next && next.width > 0 && next.height > 0) {
          const now = performance.now()
          let fps: number | undefined
          if (prevAt.current > 0 && next.frames > prevFrames.current) {
            const dt = (now - prevAt.current) / 1000
            const measured = Math.round((next.frames - prevFrames.current) / dt)
            if (dt >= 0.5 && measured >= 1 && measured <= 120) fps = measured
          }
          prevFrames.current = next.frames
          prevAt.current = now
          usePlayer.setState({ videoInfo: { width: next.width, height: next.height, fps } })
        } else if (usePlayer.getState().videoInfo) {
          usePlayer.setState({ videoInfo: undefined })
          prevAt.current = 0
        }
        if (next?.hasVideo && entry) {
          const resume = usePlayer.getState().pendingResume
          const pendingSub = usePlayer.getState().pendingSubLine
          if (
            resume &&
            resume.key === canonicalProgressKey(entry.url) &&
            next.duration > 0 &&
            resume.time < next.duration - 5
          ) {
            const waitingForSub =
              resume.waitForReset &&
              (!!pendingSub || next.current >= 15)
            if (!waitingForSub) {
              clearPendingResume()
              await api.playerAction({ type: 'seek', time: resume.time })
              setSnap((prev) => (prev ? { ...prev, current: resume.time } : prev))
              showNotice(`已同步至 ${formatTime(resume.time)}`, true, 5000)
              recordLiveProgress(entry.url, resume.time, next.duration, true)
            }
          } else {
            recordLiveProgress(entry.url, next.current, next.duration)
          }
          if (!danmakuPref && next.hasDanmaku && appliedDmFor.current !== selected!.url) {
            appliedDmFor.current = selected!.url
            void api.playerAction({ type: 'toggleDanmaku', on: false })
          }
        }
      } catch {
        // Ignore transient poll errors while loading or switching.
      }
      if (!disposed) timer = window.setTimeout(poll, 750)
    }
    timer = window.setTimeout(poll, 200)
    return () => {
      disposed = true
      clearTimeout(timer)
      clearTimeout(idleTimer.current)
      clearTimeout(noticeTimer.current)
    }
  }, [selected, entry])

  if (!entry || !selected) return null

  const activeLine = config.lines.find((l) => l.id === selected.id)
  const activeSubs = subLines[selected.id] ?? []
  const hasQualityOptions = activeSubs.length > 1
  const currentKey = canonicalProgressKey(entry.url)
  const visible = active || hover || drawer !== 'none' || !!snap?.paused || !snap?.hasVideo || !!notice

  async function togglePlay() {
    wake()
    const res = await api.playerAction({ type: 'togglePlay' })
    if (!res.ok) {
      showNotice('当前解析源不支持播放控制')
      return
    }
    setSnap((prev) => (prev ? { ...prev, paused: !res.value } : prev))
  }

  async function seek(time: number) {
    wake()
    const res = await api.playerAction({ type: 'seek', time })
    if (!res.ok) {
      showNotice('当前解析源不支持进度跳转')
      return
    }
    setSnap((prev) => (prev ? { ...prev, current: time } : prev))
    recordLiveProgress(entry!.url, time, snap?.duration ?? 0, true)
  }

  async function toggleMute() {
    wake()
    const res = await api.playerAction({ type: 'toggleMute' })
    if (!res.ok) {
      showNotice('当前解析源不支持静音控制')
      return
    }
    setSnap((prev) => (prev ? { ...prev, muted: !!res.value } : prev))
  }

  async function setVolume(value: number) {
    wake()
    const res = await api.playerAction({ type: 'volume', value })
    if (res.ok) setSnap((prev) => (prev ? { ...prev, volume: value, muted: value === 0 } : prev))
  }

  async function setRate(value: number) {
    wake()
    const res = await api.playerAction({ type: 'rate', value })
    setDrawer('none')
    if (!res.ok) {
      showNotice('当前解析源不支持倍速调节')
      return
    }
    setSnap((prev) => (prev ? { ...prev, rate: value } : prev))
  }

  async function toggleDanmaku() {
    wake()
    const nextPref = !danmakuPref
    const res = await api.playerAction({ type: 'toggleDanmaku', on: nextPref })
    if (!res.ok && res.reason === 'unsupported') {
      showNotice('当前解析源不支持弹幕')
      return
    }
    setDanmakuPref(nextPref)
    localStorage.setItem('vf_danmaku', nextPref ? '1' : '0')
    setSnap((prev) => (prev ? { ...prev, danmakuOn: nextPref } : prev))
    showNotice(nextPref ? '弹幕已开启' : '弹幕已关闭', false, 1800)
  }

  async function togglePip() {
    wake()
    const res = await api.playerAction({ type: 'pip' })
    if (!res.ok) showNotice('当前解析源不支持画中画')
  }

  const duration = snap?.duration ?? 0
  const current = snap?.current ?? 0
  const pct = duration > 0 ? Math.min(100, (100 * current) / duration) : 0

  return (
    <div
      className={'vf-hud' + (visible ? ' is-visible' : '')}
      onMouseMove={wake}
      onMouseLeave={() => {
        setHover(false)
        setActive(false)
        setDrawer('none')
        clearTimeout(idleTimer.current)
      }}
    >
      <div
        className="vf-hud-hit"
        onClick={() => void togglePlay()}
        onDoubleClick={() => void api.setFullscreen(!fullscreen)}
      />

      <div className="vf-hud-top">
        <div className="min-w-0">
          <div className="vf-hud-title truncate">{entry.title}</div>
          <div className="vf-hud-sub truncate">
            {activeLine?.name ?? (selected.id === 'direct' ? '原始直链' : '本地样片')}
            {pendingResume ? ` · 即将同步至 ${formatTime(pendingResume.time)}` : ''}
          </div>
        </div>
        {videoInfo && (
          <span className="res-badge">
            <b>{resolutionLabel(videoInfo.width, videoInfo.height)}</b>
            <span>
              {videoInfo.width}×{videoInfo.height}
              {videoInfo.fps ? ` · ${videoInfo.fps} fps` : ''}
            </span>
          </span>
        )}
      </div>

      {notice && (
        <div className="vf-hud-notice">
          <span>{notice.text}</span>
          {notice.restart && (
            <button
              type="button"
              onClick={() => {
                resetProgressFor(entry.url)
                void seek(0)
                setNotice(null)
              }}
            >
              从头播放
            </button>
          )}
        </div>
      )}

      <div
        className="vf-hud-bottom"
        onClick={(e) => e.stopPropagation()}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
      >
        {drawer === 'quality' && (
          <div className="vf-hud-drawer">
            <div className="vf-hud-drawer-head">
              <strong>画质</strong>
              {videoInfo && (
                <span>
                  当前解码 {resolutionLabel(videoInfo.width, videoInfo.height)} · {videoInfo.width}×
                  {videoInfo.height}
                  {videoInfo.fps ? ` · ${videoInfo.fps} fps` : ''}
                </span>
              )}
            </div>
            {hasQualityOptions ? (
              <div className="vf-hud-chips">
                {activeSubs.map((sub) => {
                  const tier = subLineTier(sub.name)
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      className={'vf-chip' + (sub.active ? ' active' : '')}
                      onClick={() => {
                        setDrawer('none')
                        switchSubLine(selected, sub)
                      }}
                    >
                      <span>{sub.name}</span>
                      {tier && <em>{tier}</em>}
                    </button>
                  )
                })}
              </div>
            ) : (
              <div className="vf-hud-empty">
                当前解析源不支持画质调节（仅提供单码率流）。
              </div>
            )}
          </div>
        )}

        {drawer === 'rate' && (
          <div className="vf-hud-drawer">
            <div className="vf-hud-drawer-head">
              <strong>倍速</strong>
              <span>当前 {(snap?.rate ?? 1).toFixed(2).replace(/\.?0+$/, '')}x</span>
            </div>
            <div className="vf-hud-chips">
              {RATES.map((r) => (
                <button
                  key={r}
                  type="button"
                  className={'vf-chip' + ((snap?.rate ?? 1) === r ? ' active' : '')}
                  onClick={() => void setRate(r)}
                >
                  {r}x
                </button>
              ))}
            </div>
          </div>
        )}

        {drawer === 'episodes' && (
          <div className="vf-hud-drawer">
            <div className="vf-hud-drawer-head">
              <strong>选集</strong>
              <span>{list.length > 1 ? `共 ${list.length} 集` : ''}</span>
            </div>
            {list.length > 1 ? (
              <div className="vf-hud-chips max-h-40 overflow-auto">
                {list.map((ep) => (
                  <button
                    key={ep.url}
                    type="button"
                    className={
                      'vf-chip' + (canonicalProgressKey(ep.url) === currentKey ? ' active' : '')
                    }
                    onClick={() => {
                      setDrawer('none')
                      void play(ep, list)
                    }}
                  >
                    {ep.title}
                  </button>
                ))}
              </div>
            ) : (
              <div className="vf-hud-empty">当前解析源不支持选集或暂无更多剧集。</div>
            )}
          </div>
        )}

        <div className="vf-timeline">
          <span className="vf-time">{formatTime(current)}</span>
          <div
            role="slider"
            aria-label="播放进度"
            aria-valuemin={0}
            aria-valuemax={Math.floor(duration)}
            aria-valuenow={Math.floor(current)}
            className="vf-timeline-track"
            onClick={(e) => {
              if (duration <= 0) {
                showNotice('当前解析源不支持进度跳转')
                return
              }
              const rect = e.currentTarget.getBoundingClientRect()
              if (rect.width <= 0) return
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
              void seek(ratio * duration)
            }}
          >
            <div className="vf-timeline-fill" style={{ width: `${pct}%` }} />
            <span className="vf-timeline-thumb" style={{ left: `${pct}%` }} />
          </div>
          <span className="vf-time">{formatTime(duration)}</span>
        </div>

        <div className="vf-bar">
          <div className="vf-bar-group">
            <button type="button" className="vf-pill vf-pill-primary" onClick={() => void togglePlay()}>
              {snap?.paused ? <Play size={16} fill="currentColor" /> : <Pause size={16} />}
              {snap?.paused ? '播放' : '暂停'}
            </button>
            <button
              type="button"
              className="vf-icon-btn"
              title={snap?.muted ? '取消静音' : '静音'}
              onClick={() => void toggleMute()}
            >
              {snap?.muted || (snap?.volume ?? 1) === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}
            </button>
            <input
              type="range"
              aria-label="音量"
              className="vf-vol"
              min={0}
              max={1}
              step={0.05}
              value={snap?.muted ? 0 : (snap?.volume ?? 1)}
              onChange={(e) => void setVolume(Number(e.target.value))}
            />
          </div>

          <div className="vf-bar-group">
            <button
              type="button"
              className={'vf-pill' + (drawer === 'rate' ? ' active' : '')}
              onClick={() => setDrawer(drawer === 'rate' ? 'none' : 'rate')}
            >
              <Gauge size={15} />
              {(snap?.rate ?? 1).toFixed(2).replace(/\.?0+$/, '')}x
            </button>
            <button
              type="button"
              className={'vf-pill' + (drawer === 'quality' ? ' active' : '')}
              onClick={() => {
                if (!hasQualityOptions) showNotice('当前解析源不支持画质调节')
                setDrawer(drawer === 'quality' ? 'none' : 'quality')
              }}
            >
              <SlidersHorizontal size={15} />
              画质
            </button>
            <button
              type="button"
              className={'vf-pill' + (snap && !snap.hasDanmaku ? ' unsupported' : '')}
              onClick={() => void toggleDanmaku()}
            >
              {danmakuPref && snap?.hasDanmaku !== false ? (
                <MessageSquare size={15} />
              ) : (
                <MessageSquareOff size={15} />
              )}
              {snap && !snap.hasDanmaku ? '弹幕' : danmakuPref ? '弹幕开' : '弹幕关'}
            </button>
            <button
              type="button"
              className={'vf-pill' + (drawer === 'episodes' ? ' active' : '')}
              onClick={() => setDrawer(drawer === 'episodes' ? 'none' : 'episodes')}
            >
              <ListVideo size={15} />
              选集
            </button>
            <button
              type="button"
              className={'vf-icon-btn' + (snap && !snap.canPip ? ' unsupported' : '')}
              title="画中画"
              onClick={() => void togglePip()}
            >
              <PictureInPicture2 size={17} />
            </button>
            <button
              type="button"
              className="vf-icon-btn"
              title={fullscreen ? '退出全屏' : '全屏'}
              onClick={() => void api.setFullscreen(!fullscreen)}
            >
              {fullscreen ? <Minimize size={17} /> : <Maximize size={17} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
