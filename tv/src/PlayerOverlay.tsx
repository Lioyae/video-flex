import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Heart,
  ListVideo,
  MessageSquare,
  MessageSquareOff,
  Pause,
  Play,
  Radio,
  SlidersHorizontal
} from 'lucide-react'
import { canonicalProgressKey } from '../../src/shared/progress'
import type { ProbeResult, SubLine } from '../../src/shared/types'
import {
  clearPendingResume,
  playEntry,
  recordLiveProgress,
  resetProgressFor,
  resolutionLabel,
  seekBy,
  seekTo,
  selectCandidate,
  setHud,
  showToast,
  switchTvSubLine,
  toggleDanmaku,
  toggleFavorite,
  togglePlayPause,
  triggerPeek,
  useTv
} from './store'
import { evalNativePlayer, isNativeTv } from './native'
import { focusFirst } from './focus'
import { LiquidPill } from './LiquidIndicator'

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

function subLineTier(name: string): string | null {
  if (/4k|2160/i.test(name)) return '4K'
  if (/2k|1440/i.test(name)) return '2K'
  if (/1080/i.test(name)) return '1080P'
  if (/720/i.test(name)) return '720P'
  return null
}

function qualityOptionsFor(subs: SubLine[]): { tier: string; sub: SubLine }[] {
  return subs
    .map((sub) => {
      const tier = subLineTier(sub.name)
      return tier ? { tier, sub } : null
    })
    .filter((item): item is { tier: string; sub: SubLine } => item !== null)
}

export function PlayerOverlay() {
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
    danmaku,
    hudVisible,
    peekVisible,
    drawer
  } = useTv()
  const sampleRef = useRef<HTMLVideoElement>(null)
  const actionsRef = useRef<HTMLDivElement>(null)
  const prevDrawerRef = useRef(drawer)
  const [timeline, setTimeline] = useState<{ current: number; duration: number; paused: boolean }>({
    current: 0,
    duration: 0,
    paused: false
  })
  const [resumedAt, setResumedAt] = useState<number | null>(null)

  const isSample = !!entry?.url.startsWith('sample:')
  const liked = !!entry && config.favorites.some((f) => f.url === entry.url)
  const showChrome = hudVisible || peekVisible

  useEffect(() => {
    const prevDrawer = prevDrawerRef.current
    prevDrawerRef.current = drawer
    if (hudVisible) {
      const t = window.setTimeout(() => {
        if (drawer === 'none' && prevDrawer !== 'none') {
          const trigger = actionsRef.current?.querySelector<HTMLElement>(
            `[data-drawer-trigger="${prevDrawer}"]`
          )
          if (trigger) {
            trigger.focus({ preventScroll: true })
            return
          }
        }
        focusFirst()
      }, 30)
      return () => clearTimeout(t)
    } else if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur()
    }
  }, [hudVisible, drawer])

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
            const q = typeof v.getVideoPlaybackQuality === 'function' ? v.getVideoPlaybackQuality() : null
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
              const readyToSeek = !pending.waitForReset || raw.current < 3 || Date.now() - pending.createdAt > 4500
              if (readyToSeek) {
                const target = Math.min(pending.time, Math.max(0, raw.duration - 2))
                clearPendingResume()
                if (target >= 2 && Math.abs(raw.current - target) > 2) {
                  void seekTo(target)
                  setTimeline((prev) => ({ ...prev, current: target }))
                  setResumedAt(target)
                  showToast(`已同步至 ${formatTime(target)}`)
                  triggerPeek(3200)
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
          useTv.setState({
            videoInfo: {
              width: raw.w,
              height: raw.h,
              fps
            }
          })
        } else if (useTv.getState().videoInfo) {
          useTv.setState({ videoInfo: undefined })
          setTimeline({ current: 0, duration: 0, paused: false })
          prevAt = 0
        }
      } catch {
        // Ignore transient webview read errors.
      }
      if (!disposed) timer = window.setTimeout(poll, 1200)
    }
    timer = window.setTimeout(poll, 250)
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [entry, selected, isSample])

  if (!entry) return null

  const activeLine = config.lines.find((l) => l.id === selected?.id)
  const activeSubs = selected ? (subLines[selected.id] ?? []) : []
  const qualityOpts = qualityOptionsFor(activeSubs)
  const hasQualityOptions = qualityOpts.length >= 2 || (qualityOpts.length === 1 && activeSubs.length > 1)
  const sampleIdx = isSample ? Number(entry.url.slice('sample:'.length)) : -1
  const currentEntryKey = canonicalProgressKey(entry.url)

  return (
    <div
      className={'tv-player' + (isSample || !isNativeTv ? ' browser-bg' : '')}
      data-focus-scope="player"
      onMouseMove={() => {
        if (!hudVisible) triggerPeek(2600)
      }}
    >
      {isSample && (
        <video
          ref={sampleRef}
          className="tv-sample-video"
          src={`/samples/${sampleIdx}.mp4`}
          autoPlay
          loop
          playsInline
        />
      )}
      {!isSample && isNativeTv && !selected && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: '#050608',
            display: 'grid',
            placeItems: 'center',
            color: 'rgba(255,255,255,0.82)',
            fontSize: 22,
            fontWeight: 600
          }}
        >
          {busy ? Object.values(results).some((result) => result.status === 'timeout') ? '正在检测子线路…' : '正在检测最快播放线路…' : '未检测到可用流，请按“线路”手动选择'}
        </div>
      )}
      {!isSample && !isNativeTv && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'grid',
            placeItems: 'center',
            color: 'rgba(255,255,255,0.65)',
            fontSize: 20
          }}
        >
          浏览器预览模式：安装 Android TV APK 后将在此全屏加载 {activeLine?.name ?? '解析源'}
        </div>
      )}

      <div className={'tv-hud-top' + (showChrome ? '' : ' tv-hud-hidden')}>
        <div>
          <div style={{ fontSize: 28, fontWeight: 800, letterSpacing: '-0.02em' }}>{entry.title}</div>
          <div style={{ fontSize: 15, color: 'rgba(255,255,255,0.7)', marginTop: 4 }}>
            {activeLine?.name ?? (isSample ? '本地样片' : selected ? '原始直链' : '尚未选线')}
            {activeSubName ? ` · ${activeSubName}` : activeSubId ? ` · ${activeSubId}` : ''}
            {!hudVisible ? ' · ↓ 菜单 · ←/→ 快退快进' : ''}
          </div>
        </div>
        {videoInfo && (
          <div className="tv-res-badge">
            <b>{resolutionLabel(videoInfo.width, videoInfo.height)}</b>
            <span style={{ fontFamily: 'Consolas, monospace' }}>
              {videoInfo.width}×{videoInfo.height}
              {videoInfo.fps ? ` · ${videoInfo.fps} fps` : ''}
            </span>
          </div>
        )}
      </div>

      <div className={'tv-hud-bottom' + (showChrome ? '' : ' tv-hud-hidden')}>
        {drawer === 'lines' && (
          <div className="tv-drawer" data-focus-scope="drawer" tabIndex={-1} style={{ outline: 'none' }}>
            {candidates.map((c) => {
              const line = config.lines.find((l) => l.id === c.id)
              const r = results[c.id]
              const subs = subLines[c.id] ?? []
              const responded = subs.filter(s => s.result.status === 'ready').length
              const testing = subs.some(s => s.result.status === 'checking' || s.result.status === 'queued')
              const label =
                line?.name ?? (c.id === 'direct' ? '原始直链' : '本地样片')
              return (
                <div key={c.id}>
                  <button
                    type="button"
                    data-tv=""
                    data-tv-default={selected?.id === c.id ? 'true' : undefined}
                    className={'tv-route-btn w-full' + (selected?.id === c.id ? ' active' : '')}
                    onClick={() => void selectCandidate(c, true)}
                  >
                    <span>
                      {label}
                      {subs.length > 0 ? ' · 聚合源' : ''}
                    </span>
                    {selected?.id === c.id && videoInfo ? (
                      <span className="status-ready">
                        {timeline.paused ? '已暂停' : '已解码'}
                        {responded > 0 && ' · ' + responded + ' 条子线有响应'}
                      </span>
                    ) : responded || testing ? (
                      <span className={responded ? 'status-ready' : 'status-checking'}>
                        {responded ? responded + ' 条子线有响应' : '正在检测子线路'}
                      </span>
                    ) : (
                      <span className={r ? `status-${r.status}` : ''}>{isSample ? '离线播放' : busy && r?.status === 'timeout' ? '检测子线路' : statusText(r)}</span>
                    )}
                  </button>
                  {subs.length > 0 && (
                    <div className="tv-sub-row">
                      {subs.map((sub) => (
                        <button
                          key={sub.id}
                          type="button"
                          data-tv=""
                          className={
                            'tv-sub-btn' +
                            (selected?.id === c.id && (activeSubId === sub.id || (!activeSubId && sub.active))
                              ? ' active'
                              : '')
                          }
                          onClick={() => void switchTvSubLine(c, sub)}
                        >
                          <span>{sub.name}</span>
                          <span className={`status-${sub.result.status}`}>
                            {selected?.id === c.id && activeSubId === sub.id
                              ? (videoInfo ? timeline.paused ? '已暂停' : '已解码' : '已选择')
                              : statusText(sub.result)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {drawer === 'quality' && (
          <div className="tv-drawer" data-focus-scope="drawer" tabIndex={-1} style={{ outline: 'none' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <strong style={{ fontSize: 16 }}>画质调节</strong>
              {videoInfo && (
                <span style={{ fontSize: 13, color: 'rgba(255,255,255,0.68)' }}>
                  当前实际解码：{resolutionLabel(videoInfo.width, videoInfo.height)} · {videoInfo.width}×{videoInfo.height}
                  {videoInfo.fps ? ` · ${videoInfo.fps} fps` : ''}
                </span>
              )}
            </div>
            {selected && hasQualityOptions ? (
              <div className="tv-sub-row" style={{ paddingLeft: 0 }}>
                {activeSubs.map((sub) => {
                  const tier = subLineTier(sub.name)
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      data-tv=""
                      data-tv-default={
                        activeSubId === sub.id || (!activeSubId && sub.active) ? 'true' : undefined
                      }
                      className={
                        'tv-sub-btn' +
                        (activeSubId === sub.id || (!activeSubId && sub.active) ? ' active' : '')
                      }
                      onClick={() => void switchTvSubLine(selected, sub)}
                    >
                      <span>{sub.name}</span>
                      {tier && <span style={{ opacity: 0.72, fontSize: 12 }}>{tier}</span>}
                      <span className={`status-${sub.result.status}`}>
                        {activeSubId === sub.id ? '已选择' : statusText(sub.result)}
                      </span>
                    </button>
                  )
                })}
              </div>
            ) : (
              <div style={{ fontSize: 15, color: 'rgba(255,255,255,0.72)', padding: '6px 2px' }}>
                当前解析源仅提供单码率流，不支持画质调节。
                {!isSample && activeLine ? `（${activeLine.name}）` : ''}
              </div>
            )}
          </div>
        )}

        {drawer === 'episodes' && (
          <div className="tv-drawer" data-focus-scope="drawer" tabIndex={-1} style={{ outline: 'none' }}>
            {list.length > 1 ? (
              <div className="tv-ep-grid">
                {list.map((ep) => {
                  const isCurrent = canonicalProgressKey(ep.url) === currentEntryKey
                  return (
                    <button
                      key={ep.url}
                      type="button"
                      data-tv=""
                      data-tv-default={isCurrent ? 'true' : undefined}
                      className="tv-ep-btn"
                      style={
                        isCurrent
                          ? { background: 'var(--primary)', borderColor: 'transparent' }
                          : undefined
                      }
                      onClick={() => void playEntry(ep, list)}
                    >
                      {ep.episodeTitle || ep.title}
                    </button>
                  )
                })}
              </div>
            ) : (
              <div style={{ fontSize: 15, color: 'rgba(255,255,255,0.72)', padding: '6px 2px' }}>
                {episodesLoading ? '正在获取选集…' : '当前视频源暂无更多选集。'}
              </div>
            )}
          </div>
        )}

        {timeline.duration > 0 && (
          <div className="tv-timeline" inert={drawer !== 'none'}>
            <span>{formatTime(timeline.current)}</span>
            <div
              role="slider"
              tabIndex={0}
              data-tv=""
              aria-label="播放进度"
              aria-valuemin={0}
              aria-valuemax={Math.floor(timeline.duration)}
              aria-valuenow={Math.floor(timeline.current)}
              className="tv-timeline-track"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect()
                if (rect.width <= 0) return
                const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
                const next = ratio * timeline.duration
                setTimeline((prev) => ({ ...prev, current: next }))
                void seekTo(next)
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                  e.preventDefault()
                  e.stopPropagation()
                  const delta = e.key === 'ArrowRight' ? 10 : -10
                  const next = Math.max(0, Math.min(timeline.duration, timeline.current + delta))
                  setTimeline((prev) => ({ ...prev, current: next }))
                  void seekBy(delta)
                }
              }}
            >
              <div
                className="tv-timeline-fill"
                style={{ width: `${Math.min(100, (100 * timeline.current) / timeline.duration)}%` }}
              />
              <span
                className="tv-timeline-thumb"
                style={{ left: `${Math.min(100, (100 * timeline.current) / timeline.duration)}%` }}
              />
            </div>
            <span>{formatTime(timeline.duration)}</span>
          </div>
        )}

        {hudVisible && (
          <div
            ref={actionsRef}
            className="tv-actions tv-player-actions tv-liquid-host"
            inert={drawer !== 'none'}
          >
            <LiquidPill
              containerRef={actionsRef}
              targetSelector=".tv-pill-primary"
              trackKey={drawer + ':' + (timeline.paused ? 'p' : 'r')}
              variant="action"
            />
            <button
              type="button"
              data-tv=""
              data-tv-default={drawer === 'none' ? 'true' : undefined}
              className="tv-pill-primary"
              onClick={() => void togglePlayPause()}
            >
              {timeline.paused ? <Play size={20} fill="currentColor" /> : <Pause size={20} />}
              {timeline.paused ? '播放' : '暂停'}
            </button>
            <button
              type="button"
              data-tv=""
              data-drawer-trigger="lines"
              className="tv-pill-glass"
              onClick={() => setHud(true, drawer === 'lines' ? 'none' : 'lines')}
            >
              <Radio size={20} />
              线路
            </button>
            <button
              type="button"
              data-tv=""
              data-drawer-trigger="quality"
              className="tv-pill-glass"
              onClick={() => setHud(true, drawer === 'quality' ? 'none' : 'quality')}
            >
              <SlidersHorizontal size={20} />
              画质
            </button>
            <button
              type="button"
              data-tv=""
              className="tv-pill-glass"
              onClick={() => void toggleDanmaku()}
            >
              {danmaku ? <MessageSquare size={20} /> : <MessageSquareOff size={20} />}
              {danmaku ? '弹幕开' : '弹幕关'}
            </button>
            <button
              type="button"
              data-tv=""
              data-drawer-trigger="episodes"
              className="tv-pill-glass"
              onClick={() => setHud(true, drawer === 'episodes' ? 'none' : 'episodes')}
            >
              <ListVideo size={20} />
              选集
            </button>
            <button
              type="button"
              data-tv=""
              className="tv-pill-glass"
              onClick={() => toggleFavorite(entry)}
            >
              <Heart size={20} fill={liked ? 'var(--primary)' : 'none'} color={liked ? 'var(--primary)' : 'currentColor'} />
              {liked ? '已收藏' : '收藏'}
            </button>
            <button
              type="button"
              data-tv=""
              className="tv-pill-glass"
              onClick={() => {
                if (drawer !== 'none') setHud(true, 'none')
                else setHud(false)
              }}
            >
              <ArrowLeft size={20} />
              返回
            </button>
            {resumedAt !== null && (
              <button
                type="button"
                data-tv=""
                className="tv-pill-glass"
                onClick={() => {
                  resetProgressFor(entry.url)
                  setResumedAt(null)
                  setTimeline((prev) => ({ ...prev, current: 0 }))
                  void seekTo(0)
                  showToast('已从头播放')
                }}
              >
                从头播放
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
