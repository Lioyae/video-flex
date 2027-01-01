import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Heart,
  ListVideo,
  Maximize,
  MessageSquare,
  MessageSquareOff,
  Minimize,
  Pause,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  RotateCw,
  X
} from 'lucide-react'
import { canonicalProgressKey } from '../../../src/shared/progress'
import type { ProbeResult } from '../../../src/shared/types'
import {
  clearPendingResume,
  closePlayer,
  playEntry,
  recordLiveProgress,
  resetProgressFor,
  resolutionLabel,
  seekBy,
  seekTo,
  selectCandidate,
  showToast,
  switchTvSubLine,
  toggleDanmaku,
  toggleFavorite,
  togglePlayPause,
  useTv
} from '../store'
import {
  evalNativePlayer,
  isNativeTv,
  setNativeFullscreen,
  setNativePlayerBounds
} from '../native'

function formatTime(sec: number) {
  if (!Number.isFinite(sec) || sec < 0) return '00:00'
  const total = Math.floor(sec)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

function statusText(result: ProbeResult | undefined) {
  if (!result) return '待检测'
  if (result.status === 'ready') return `请求 ${result.ms} ms`
  return {
    queued: '排队中',
    checking: '检测中',
    timeout: '超时',
    cancelled: '已取消',
    failed: '失败'
  }[result.status]
}

export function MobilePlayer({
  fullscreen,
  setFullscreen,
  fsPanel,
  setFsPanel
}: {
  fullscreen: boolean
  setFullscreen: (v: boolean) => void
  fsPanel: 'none' | 'lines' | 'episodes'
  setFsPanel: (v: 'none' | 'lines' | 'episodes') => void
}) {
  const {
    entry,
    list,
    episodesLoading,
    config,
    candidates,
    selected,
    results,
    subLines,
    activeSubId,
    activeSubName,
    videoInfo,
    busy,
    danmaku
  } = useTv()
  const stageRef = useRef<HTMLDivElement>(null)
  const sampleRef = useRef<HTMLVideoElement>(null)
  const [controlsVisible, setControlsVisible] = useState(true)
  const [timeline, setTimeline] = useState({ current: 0, duration: 0, paused: false })
  const [resumedAt, setResumedAt] = useState<number | null>(null)
  const hideTimer = useRef<number | undefined>(undefined)

  const isSample = !!entry?.url.startsWith('sample:')
  const liked = !!entry && config.favorites.some((f) => f.url === entry.url)

  useEffect(() => {
    if (!entry) return
    function syncBounds() {
      if (fullscreen) {
        void setNativePlayerBounds({ fullscreen: true })
        return
      }
      const rect = stageRef.current?.getBoundingClientRect()
      if (rect && rect.height > 0) {
        void setNativePlayerBounds({
          fullscreen: false,
          top: Math.round(rect.top),
          height: Math.round(rect.height)
        })
      }
    }
    syncBounds()
    const timer = window.setTimeout(syncBounds, 180)
    window.addEventListener('resize', syncBounds)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('resize', syncBounds)
    }
  }, [entry, fullscreen, selected])

  useEffect(() => {
    if (!controlsVisible || timeline.paused || fsPanel !== 'none') return
    clearTimeout(hideTimer.current)
    hideTimer.current = window.setTimeout(() => setControlsVisible(false), 3200)
    return () => clearTimeout(hideTimer.current)
  }, [controlsVisible, timeline.paused, fsPanel])

  useEffect(() => {
    setTimeline({ current: 0, duration: 0, paused: false })
    setResumedAt(null)
    if (!entry || !selected) return
    let disposed = false
    let prevFrames = 0
    let prevAt = 0
    let timer: number
    async function poll() {
      try {
        let raw: {
          w: number
          h: number
          frames: number
          current: number
          duration: number
          paused: boolean
        } | null = null
        if (isSample && sampleRef.current) {
          const v = sampleRef.current
          if (v.videoWidth > 0 && v.videoHeight > 0) {
            const q =
              typeof v.getVideoPlaybackQuality === 'function' ? v.getVideoPlaybackQuality() : null
            raw = {
              w: v.videoWidth,
              h: v.videoHeight,
              frames: q ? q.totalVideoFrames : 0,
              current: v.currentTime || 0,
              duration: Number.isFinite(v.duration) ? v.duration : 0,
              paused: v.paused
            }
          }
        } else if (isNativeTv) {
          raw = await evalNativePlayer<{
            w: number
            h: number
            frames: number
            current: number
            duration: number
            paused: boolean
          }>(`(() => {
            if (typeof window.__vfReadBestVideo === 'function') return window.__vfReadBestVideo()
            const videos = Array.from(document.querySelectorAll('video')).filter((v) => v.videoWidth > 0 && v.videoHeight > 0)
            videos.sort((a, b) => b.videoWidth * b.videoHeight - a.videoWidth * a.videoHeight)
            const v = videos[0]
            if (!v) return null
            const q = typeof v.getVideoPlaybackQuality === 'function' ? v.getVideoPlaybackQuality() : null
            return {
              w: v.videoWidth,
              h: v.videoHeight,
              frames: q ? q.totalVideoFrames : 0,
              current: v.currentTime || 0,
              duration: isFinite(v.duration) ? v.duration : 0,
              paused: !!v.paused
            }
          })()`)
        }
        if (disposed) return
        if (raw) {
          setTimeline({ current: raw.current, duration: raw.duration, paused: raw.paused })
          if (entry && raw.duration > 0 && raw.w > 0) {
            const curKey = canonicalProgressKey(entry.url)
            const pending = useTv.getState().pendingResume
            if (pending && pending.key === curKey) {
              const readyToSeek =
                !pending.waitForReset || raw.current < 3 || Date.now() - pending.createdAt > 4500
              if (readyToSeek) {
                const target = Math.min(pending.time, Math.max(0, raw.duration - 2))
                clearPendingResume()
                if (target >= 2 && Math.abs(raw.current - target) > 2) {
                  void seekTo(target)
                  setTimeline((prev) => ({ ...prev, current: target }))
                  setResumedAt(target)
                  showToast(`已同步至 ${formatTime(target)}`)
                }
              }
            } else {
              recordLiveProgress(entry.url, raw.current, raw.duration)
            }
          }
        }
        if (raw && raw.w > 0 && raw.h > 0) {
          const now = performance.now()
          let fps: number | undefined
          if (prevAt > 0 && raw.frames > prevFrames) {
            const dt = (now - prevAt) / 1000
            const measured = Math.round((raw.frames - prevFrames) / dt)
            if (dt >= 0.5 && measured >= 1 && measured <= 120) fps = measured
          }
          prevFrames = raw.frames
          prevAt = now
          useTv.setState({ videoInfo: { width: raw.w, height: raw.h, fps } })
        } else if (useTv.getState().videoInfo) {
          useTv.setState({ videoInfo: undefined })
          prevAt = 0
        }
      } catch {
        // Ignore transient player polling errors.
      }
      if (!disposed) timer = window.setTimeout(poll, 1000)
    }
    timer = window.setTimeout(poll, 250)
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [entry, selected, isSample])

  if (!entry) return null

  const activeLine = config.lines.find((l) => l.id === selected?.id)
  const sampleIdx = isSample ? Number(entry.url.slice('sample:'.length)) : -1
  const currentEntryKey = canonicalProgressKey(entry.url)

  function toggleFs(next: boolean) {
    setFsPanel('none')
    setFullscreen(next)
    void setNativeFullscreen(next)
    setControlsVisible(true)
  }

  function handleBack() {
    if (fsPanel !== 'none') {
      setFsPanel('none')
      return
    }
    if (fullscreen) {
      toggleFs(false)
      return
    }
    void closePlayer()
  }

  function renderRoutes() {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {candidates.map((c) => {
          const line = config.lines.find((l) => l.id === c.id)
          const r = results[c.id]
          const subs = subLines[c.id] ?? []
          const responded = subs.filter((s) => s.result.status === 'ready').length
          const testing = subs.some((s) => s.result.status === 'checking' || s.result.status === 'queued')
          const label = line?.name ?? (c.id === 'direct' ? '原始直链' : '本地样片')
          const isSelected = selected?.id === c.id
          return (
            <div key={c.id} className={'m-route-card' + (isSelected ? ' active' : '')}>
              <button
                type="button"
                className="m-route-main"
                onClick={() => void selectCandidate(c, true)}
              >
                <span className="truncate">
                  {label}
                  {subs.length > 0 ? ` · ${subs.length} 子线` : ''}
                </span>
                {isSelected && videoInfo ? (
                  <span className="m-status-ready">{timeline.paused ? '已暂停' : '已解码'}</span>
                ) : responded || testing ? (
                  <span className={responded ? 'm-status-ready' : 'm-status-checking'}>
                    {responded ? `${responded} 子线可用` : '检测子线路'}
                  </span>
                ) : (
                  <span className={r ? `m-status-${r.status}` : 'm-muted'}>
                    {isSample ? '离线样片' : busy && r?.status === 'timeout' ? '检测子线路' : statusText(r)}
                  </span>
                )}
              </button>
              {subs.length > 0 && (
                <div className="m-chips">
                  {subs.map((sub) => {
                    const subActive =
                      isSelected && (activeSubId === sub.id || (!activeSubId && sub.active))
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        className={'m-chip' + (subActive ? ' active' : '')}
                        onClick={() => void switchTvSubLine(c, sub)}
                      >
                        <span>{sub.name}</span>
                        <span style={{ opacity: 0.75, fontSize: 11 }}>{statusText(sub.result)}</span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })}
      </div>
    )
  }

  function renderEpisodes() {
    if (list.length <= 1) {
      return (
        <p className="m-muted" style={{ margin: 0 }}>
          {episodesLoading ? '正在获取选集…' : '暂无更多选集'}
        </p>
      )
    }
    return (
      <div className="m-ep-grid">
        {list.map((ep) => {
          const isCurrent = canonicalProgressKey(ep.url) === currentEntryKey
          return (
            <button
              key={ep.url}
              type="button"
              className={'m-ep-btn' + (isCurrent ? ' active' : '')}
              onClick={() => {
                setFsPanel('none')
                void playEntry(ep, list)
              }}
            >
              {ep.episodeTitle || ep.title}
            </button>
          )
        })}
      </div>
    )
  }

  return (
    <div className={'m-player-page' + (fullscreen ? ' fullscreen' : '')}>
      <div
        ref={stageRef}
        className={'m-stage' + (isSample || !isNativeTv ? ' browser-bg' : '')}
        onClick={() => setControlsVisible((v) => !v)}
      >
        {isSample && (
          <video
            ref={sampleRef}
            className="m-sample-video"
            src={`/samples/${sampleIdx}.mp4`}
            autoPlay
            loop
            playsInline
          />
        )}
        {!isSample && isNativeTv && !selected && (
          <div className="m-stage-status">
            {busy ? '正在检测最快播放线路…' : '未检测到可用媒体，可在下方手动切换线路'}
          </div>
        )}
        {!isSample && !isNativeTv && (
          <div className="m-stage-status">
            浏览器预览模式：安装安卓 APK 后将在此播放 {activeLine?.name ?? '解析源'}
          </div>
        )}

        <div
          className={'m-hud' + (controlsVisible ? '' : ' hidden-hud')}
          onClick={(e) => {
            if (e.target === e.currentTarget) setControlsVisible((v) => !v)
          }}
        >
          <div className="m-hud-row" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="m-hud-icon" aria-label="返回" onClick={handleBack}>
              <ArrowLeft size={18} />
            </button>
            <div className="truncate" style={{ flex: 1, fontSize: 14, fontWeight: 600 }}>
              {entry.title}
            </div>
            {videoInfo && (
              <span className="m-tag" style={{ background: 'rgba(0,0,0,0.55)', color: '#fff' }}>
                {resolutionLabel(videoInfo.width, videoInfo.height)}
              </span>
            )}
          </div>

          <div
            style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
            onClick={(e) => e.stopPropagation()}
          >
            {timeline.duration > 0 && (
              <div className="m-timeline">
                <span>{formatTime(timeline.current)}</span>
                <input
                  type="range"
                  className="m-range"
                  aria-label="播放进度"
                  min={0}
                  max={Math.floor(timeline.duration)}
                  value={Math.floor(timeline.current)}
                  onChange={(e) => {
                    const next = Number(e.target.value)
                    setTimeline((prev) => ({ ...prev, current: next }))
                    void seekTo(next)
                  }}
                />
                <span>{formatTime(timeline.duration)}</span>
              </div>
            )}

            <div className="m-hud-row" style={{ justifyContent: 'space-between' }}>
              <div className="m-hud-row">
                <button
                  type="button"
                  className="m-hud-icon"
                  aria-label={timeline.paused ? '播放' : '暂停'}
                  onClick={() => void togglePlayPause()}
                >
                  {timeline.paused ? <Play size={16} fill="currentColor" /> : <Pause size={16} />}
                </button>
                <button
                  type="button"
                  className="m-hud-icon"
                  aria-label="快退10秒"
                  onClick={() => void seekBy(-10)}
                >
                  <RotateCcw size={15} />
                </button>
                <button
                  type="button"
                  className="m-hud-icon"
                  aria-label="快进10秒"
                  onClick={() => void seekBy(10)}
                >
                  <RotateCw size={15} />
                </button>
              </div>

              <div className="m-hud-row">
                {fullscreen && (
                  <>
                    <button
                      type="button"
                      className="m-btn-soft"
                      style={{ background: 'rgba(0,0,0,0.5)' }}
                      onClick={() => void toggleDanmaku()}
                    >
                      {danmaku ? '弹幕开' : '弹幕关'}
                    </button>
                    <button
                      type="button"
                      className="m-btn-soft"
                      style={{ background: 'rgba(0,0,0,0.5)' }}
                      onClick={() => setFsPanel('lines')}
                    >
                      线路
                    </button>
                    {list.length > 1 && (
                      <button
                        type="button"
                        className="m-btn-soft"
                        style={{ background: 'rgba(0,0,0,0.5)' }}
                        onClick={() => setFsPanel('episodes')}
                      >
                        选集
                      </button>
                    )}
                  </>
                )}
                <button
                  type="button"
                  className="m-hud-icon"
                  aria-label={fullscreen ? '退出全屏' : '全屏'}
                  onClick={() => toggleFs(!fullscreen)}
                >
                  {fullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {!fullscreen && (
        <div className="m-player-body">
          <div>
            <div style={{ fontSize: 17, fontWeight: 700 }}>{entry.title}</div>
            <div className="m-muted" style={{ marginTop: 4 }}>
              {activeLine?.name ?? (isSample ? '本地样片' : selected ? '原始直链' : '尚未选线')}
              {activeSubName ? ` · ${activeSubName}` : activeSubId ? ` · ${activeSubId}` : ''}
              {videoInfo ? ` · ${videoInfo.width}×${videoInfo.height}` : ''}
            </div>
          </div>

          <div className="m-chips">
            <button
              type="button"
              className={'m-btn-soft' + (liked ? ' active' : '')}
              onClick={() => toggleFavorite(entry)}
            >
              <Heart size={15} fill={liked ? 'currentColor' : 'none'} />
              {liked ? '已收藏' : '收藏'}
            </button>
            <button
              type="button"
              className={'m-btn-soft' + (danmaku ? ' active' : '')}
              onClick={() => void toggleDanmaku()}
            >
              {danmaku ? <MessageSquare size={15} /> : <MessageSquareOff size={15} />}
              {danmaku ? '弹幕开' : '弹幕关'}
            </button>
            <button type="button" className="m-btn-soft" onClick={() => toggleFs(true)}>
              <Maximize size={15} />
              横屏全屏
            </button>
            <button
              type="button"
              className="m-btn-soft"
              onClick={() => void playEntry(entry, list)}
            >
              <RefreshCw size={15} />
              重新测线
            </button>
            {resumedAt !== null && (
              <button
                type="button"
                className="m-btn-soft"
                onClick={() => {
                  resetProgressFor(entry.url)
                  setResumedAt(null)
                  void seekTo(0)
                  showToast('已从头播放')
                }}
              >
                从头播放
              </button>
            )}
          </div>

          {(list.length > 1 || episodesLoading) && (
            <section>
              <div className="m-section-head">
                <h2 style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <ListVideo size={16} />
                  选集
                </h2>
                <span className="m-muted">{list.length > 1 ? `共 ${list.length} 集` : ''}</span>
              </div>
              {renderEpisodes()}
            </section>
          )}

          <section>
            <div className="m-section-head">
              <h2 style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Radio size={16} />
                播放线路
              </h2>
              <span className="m-muted">{candidates.length} 条</span>
            </div>
            {renderRoutes()}
          </section>
        </div>
      )}

      {fullscreen && fsPanel !== 'none' && (
        <div className="m-fs-sheet-backdrop" onClick={() => setFsPanel('none')}>
          <div className="m-fs-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="m-section-head" style={{ marginBottom: 0 }}>
              <h2>{fsPanel === 'lines' ? '播放线路' : '选集'}</h2>
              <button type="button" className="m-hud-icon" onClick={() => setFsPanel('none')}>
                <X size={16} />
              </button>
            </div>
            {fsPanel === 'lines' ? renderRoutes() : renderEpisodes()}
          </div>
        </div>
      )}
    </div>
  )
}
