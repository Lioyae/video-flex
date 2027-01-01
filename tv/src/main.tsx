import { ThemePicker } from '../../src/shared/ThemePicker'
import icon from '../../src/shared/icon.svg'
import { Capacitor, CapacitorHttp } from '@capacitor/core'
import { createTrendingLoader, savedTrending, type Trending, type TrendingItem } from '../../src/shared/trending'
import { isHttp } from '../../src/main/lines'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Heart,
  History,
  Home,
  LoaderCircle,
  Play,
  Radio,
  Search,
  Star
} from 'lucide-react'
import { episodes, playbackList, type Entry } from '../../src/shared/api'
import { canonicalProgressKey, type ProgressMap } from '../../src/shared/progress'
import { focusFirst, moveFocus } from './focus'
import { responseText } from './http'
import {
  applyConfigOp,
  closePlayer,
  initTvBridge,
  playEntry,
  runTvSearch,
  seekBy,
  setHud,
  setTab,
  showToast,
  toggleFavorite,
  togglePlayPause,
  triggerPeek,
  useTv,
  type TvTab
} from './store'
import { PlayerOverlay } from './PlayerOverlay'
import { LiquidPill } from './LiquidIndicator'
import sunrise from '../../src/renderer/src/0.jpg'
import blue from '../../src/renderer/src/1.jpg'
import night from '../../src/renderer/src/2.jpg'
import './style.css'

const posters = [sunrise, blue, night]
const loadTrending = createTrendingLoader(async (url) => {
  if (!Capacitor.isNativePlatform()) return ''
  const response = await CapacitorHttp.get({
    url,
    connectTimeout: 4500,
    readTimeout: 5000,
    responseType: 'text',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
    }
  })
  return responseText(response)
})

function TrendingShows({ data }: { data: Trending }) {
  const query = useTv(s => s.query)
  return (
    <section className="tv-section">
      <h2>最近热播{data.snapshot && <small className="tv-trending-source">内置快照</small>}</h2>
      <div className="tv-chip-row">
        {data.titles.map((word, i) => (
          <button
            key={i}
            type="button"
            data-tv=""
            className={'tv-chip' + (query === word ? ' active' : '')}
            onClick={() => void runTvSearch(word)}
          >
            <Search size={16} />
            {word}
          </button>
        ))}
      </div>
    </section>
  )
}

function TrendingCard({ item }: { item: TrendingItem }) {
  return (
    <button
      type="button"
      data-tv=""
      className="tv-hot-card"
      onClick={() => void runTvSearch(item.title)}
    >
      <div className="tv-hot-poster">
        {item.cover ? (
          <img src={item.cover} alt={item.title} referrerPolicy="no-referrer" />
        ) : (
          <div className="tv-hot-empty">{item.title.slice(0, 2)}</div>
        )}
      </div>
      <b className="truncate">{item.title}</b>
      <small className="truncate">{item.subtitle || '点击搜索播放'}</small>
    </button>
  )
}

function formatClock(d: Date) {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function IdleScreensaver({ onDismiss }: { onDismiss: () => void }) {
  const [idx, setIdx] = useState(0)
  const [clock, setClock] = useState(() => formatClock(new Date()))

  useEffect(() => {
    const rot = window.setInterval(() => setIdx((n) => (n + 1) % episodes.length), 12000)
    const tick = window.setInterval(() => setClock(formatClock(new Date())), 15000)
    return () => {
      clearInterval(rot)
      clearInterval(tick)
    }
  }, [])

  const current = episodes[idx]
  return (
    <div
      className="tv-screensaver"
      onClick={onDismiss}
      onPointerMove={onDismiss}
    >
      <video
        key={idx}
        className="tv-screensaver-video"
        src={`/samples/${idx}.mp4`}
        autoPlay
        muted
        loop
        playsInline
      />
      <div className="tv-screensaver-shade" />
      <div className="tv-screensaver-meta">
        <div className="tv-screensaver-clock">{clock}</div>
        <div className="tv-screensaver-title">山海之间 · {current.title}</div>
        <div className="tv-screensaver-hint">按任意键返回</div>
      </div>
    </div>
  )
}

function navItems(): { id: TvTab; label: string; icon: typeof Home }[] {
  return [
    { id: 'home', label: '首页', icon: Home },
    { id: 'search', label: '搜索', icon: Search },
    { id: 'history', label: '历史', icon: History },
    { id: 'favorites', label: '收藏', icon: Star },
    { id: 'lines', label: '设置', icon: Radio }
  ]
}

function resolveHistoryCover(item: Entry, trending: Trending): string | undefined {
  if (item.cover) return item.cover
  const norm = item.title.replace(/\s*·.*$/, '').trim()
  const match = (trending.items ?? []).find(
    (t) => t.title === norm || item.title.startsWith(t.title) || t.title.includes(norm)
  )
  return match?.banner ?? match?.cover
}

function formatShortTime(sec: number) {
  if (!Number.isFinite(sec) || sec < 0) return '00:00'
  const total = Math.floor(sec)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

function HistoryCard({
  item,
  index,
  trending,
  lines,
  progress
}: {
  item: Entry
  index: number
  trending: Trending
  lines: { id: string; name: string }[]
  progress?: ProgressMap
}) {
  const isSample = item.url.startsWith('sample:')
  const cover = isSample ? posters[index % posters.length] : resolveHistoryCover(item, trending)
  const lineName = item.lastLineId ? lines.find((l) => l.id === item.lastLineId)?.name : undefined
  const saved = progress?.[canonicalProgressKey(item.url)]
  const hasProgress = !!saved && saved.time >= 2
  const pct =
    hasProgress && saved.duration && saved.duration > 0
      ? Math.min(100, Math.max(2, (100 * saved.time) / saved.duration))
      : 0
  const epLabel =
    item.episodeTitle ??
    (item.title.includes('·') ? item.title.split('·').slice(1).join('·').trim() : undefined)
  const parts = [
    epLabel,
    hasProgress ? `看到 ${formatShortTime(saved.time)}` : undefined,
    lineName ? (item.lastSubLineName ? `${lineName} · ${item.lastSubLineName}` : lineName) : undefined
  ].filter(Boolean)
  const sub = parts.length ? parts.join(' · ') : '观看历史'
  return (
    <button
      type="button"
      data-tv=""
      className="tv-card"
      onClick={() => void playEntry(item, isSample ? episodes : undefined)}
    >
      <div className="tv-card-art-wrap">
        {cover ? (
          <img className="tv-card-art" src={cover} alt={item.title} referrerPolicy="no-referrer" />
        ) : (
          <div className="tv-card-art tv-card-placeholder">
            <span>{item.title.slice(0, 2)}</span>
          </div>
        )}
        {pct > 0 && (
          <div className="tv-card-progress">
            <div className="tv-card-progress-fill" style={{ width: `${pct}%` }} />
          </div>
        )}
      </div>
      <div className="tv-card-body">
        <small>{sub}</small>
        <b>{item.title}</b>
      </div>
    </button>
  )
}

function HomeView({ trending }: { trending: Trending }) {
  const { config } = useTv()
  const items: TrendingItem[] = trending.items?.length
    ? trending.items
    : trending.titles.map((title) => ({ title, source: '' }))
  const hero = items.find((item) => item.banner) ?? items.find((item) => item.cover) ?? items[0]
  return (
    <>
      <section className="tv-hero">
        <div className="tv-kicker">
          {trending.snapshot ? '内置片单' : '实时热播'}
        </div>
        <h1>{hero ? hero.title : '发现精彩'}</h1>
        <p>{hero?.subtitle || '点击搜索播放，或在搜索页查找视频。'}</p>
        <div className="tv-actions">
          <button
            type="button"
            data-tv=""
            data-tv-default="true"
            className="tv-pill-primary"
            onClick={() => void runTvSearch(hero ? hero.title : '三体')}
          >
            <Play size={20} fill="currentColor" />
            搜索播放
          </button>
          <button type="button" data-tv="" className="tv-pill-glass" onClick={() => setTab('search')}>
            <Search size={20} />
            搜片
          </button>
        </div>
      </section>

      {config.history.length > 0 && (
        <section className="tv-section">
          <h2>继续观看</h2>
          <div className="tv-shelf">
            {config.history.slice(0, 8).map((item, i) => (
              <HistoryCard
                key={item.showKey || item.url}
                item={item}
                index={i}
                trending={trending}
                lines={config.lines}
                progress={config.progress}
              />
            ))}
          </div>
        </section>
      )}

      <section className="tv-section">
        <h2>
          最近热播
          {trending.snapshot && <small className="tv-trending-source">内置快照</small>}
        </h2>
        <div className="tv-hot-grid">
          {items.map((item) => (
            <TrendingCard key={item.source + ':' + item.title} item={item} />
          ))}
        </div>
      </section>
    </>
  )
}

function SearchView({ trending }: { trending: Trending }) {
  const { query, searching, found, sourceFilter } = useTv()
  const inputRef = useRef<HTMLInputElement>(null)
  const filterRef = useRef<HTMLDivElement>(null)
  const shows = found?.shows ?? []
  const counts = new Map<string, number>()
  for (const s of shows) counts.set(s.source, (counts.get(s.source) ?? 0) + 1)
  const effectiveFilter = counts.has(sourceFilter) ? sourceFilter : '全部'
  const visible =
    effectiveFilter === '全部' ? shows : shows.filter((s) => s.source === effectiveFilter)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 22, paddingTop: 14 }}>
      <form
        className="tv-search-bar"
        onSubmit={(e) => {
          e.preventDefault()
          void runTvSearch(inputRef.current?.value ?? query)
        }}
      >
        <Search size={22} color="rgba(255,255,255,0.65)" />
        <input
          ref={inputRef}
          data-tv=""
          data-tv-default="true"
          value={query}
          maxLength={8192}
          placeholder="输入片名或粘贴视频链接…"
          onChange={(e) => useTv.setState({ query: e.target.value })}
        />
        <button type="submit" data-tv="" className="tv-pill-primary" style={{ height: 46, padding: '0 24px', fontSize: 16 }}>
          搜索
        </button>
      </form>

      <TrendingShows data={trending} />

      {searching && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 18, color: 'rgba(255,255,255,0.75)' }}>
          <LoaderCircle className="animate-spin" color="var(--accent)" />
          正在搜索视频…
        </div>
      )}

      {!searching && found && (
        <>
          {counts.size >= 2 && (
            <div ref={filterRef} className="tv-chip-row tv-liquid-host">
              <LiquidPill
                containerRef={filterRef}
                targetSelector=".tv-chip.active"
                trackKey={effectiveFilter}
                variant="chip"
              />
              {['全部', ...counts.keys()].map((src) => (
                <button
                  key={src}
                  type="button"
                  data-tv=""
                  className={'tv-chip' + (effectiveFilter === src ? ' active' : '')}
                  onClick={() => useTv.setState({ sourceFilter: src })}
                >
                  {src} {src === '全部' ? shows.length : counts.get(src)}
                </button>
              ))}
            </div>
          )}

          {visible.length === 0 ? (
            <p style={{ fontSize: 18, color: 'rgba(255,255,255,0.6)' }}>
              未找到与“{query}”相关的正片资源，可尝试其他片名或直接粘贴视频链接。
            </p>
          ) : (
            <div className="tv-grid">
              {visible.map((show) => {
                const list = playbackList(show)
                const first = list[0]
                if (!first) return null
                const cover =
                  show.cover ||
                  (show.source === '本地样片'
                    ? posters[0]
                    : resolveHistoryCover({ title: show.title, url: first.url }, trending))
                return (
                  <div key={show.source + '\0' + first.url} className="tv-show-card">
                    <div className="tv-show-cover">
                      {cover ? (
                        <img src={cover} alt={show.title} loading="lazy" referrerPolicy="no-referrer" />
                      ) : (
                        <span className="tv-show-cover-empty">{show.title.slice(0, 2)}</span>
                      )}
                      <span className="tv-tag">{show.source}</span>
                    </div>
                    <div className="tv-show-head">
                      <b title={show.title}>{show.title}</b>
                    </div>
                    {show.episodes.length === 1 ? (
                      <button
                        type="button"
                        data-tv=""
                        className="tv-pill-glass"
                        style={{ height: 44, justifyContent: 'center', fontSize: 16 }}
                        onClick={() => void playEntry(first, list)}
                      >
                        <Play size={16} fill="currentColor" />
                        播放
                      </button>
                    ) : (
                      <div className="tv-ep-grid">
                        {show.episodes.map((ep, index) => (
                          <button
                            key={ep.url}
                            type="button"
                            data-tv=""
                            className="tv-ep-btn"
                            title={ep.title}
                            onClick={() => void playEntry(list[index], list)}
                          >
                            {ep.title}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {found.errors.length > 0 && (
            <div style={{ fontSize: 14, color: 'rgba(255,255,255,0.5)' }}>
              部分来源搜索失败或超时
            </div>
          )}
        </>
      )}
    </div>
  )
}

function RecordsView({ kind, trending }: { kind: 'history' | 'favorites'; trending: Trending }) {
  const { config } = useTv()
  const items = kind === 'history' ? config.history : config.favorites
  return (
    <div style={{ paddingTop: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 }}>
        <h2 style={{ fontSize: 28, fontWeight: 800, margin: 0 }}>
          {kind === 'history' ? '观看历史' : '我的收藏'}
        </h2>
        {kind === 'history' && items.length > 0 && (
          <button
            type="button"
            data-tv=""
            className="tv-chip"
            onClick={() => applyConfigOp({ type: 'clearHistory' })}
          >
            清空历史
          </button>
        )}
      </div>
      {items.length === 0 ? (
        <p style={{ fontSize: 18, color: 'rgba(255,255,255,0.58)' }}>暂无记录</p>
      ) : (
        <div className="tv-grid">
          {items.map((item, i) => (
            <HistoryCard
              key={item.showKey || item.url}
              item={item}
              index={i}
              trending={trending}
              lines={config.lines}
              progress={config.progress}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function LinesView() {
  const { config } = useTv()
  const [prefix, setPrefix] = useState('')
  function addLine() {
    const address = prefix.trim()
    if (!isHttp(address)) return showToast('请输入有效的 HTTP 或 HTTPS 线路地址')
    if (config.lines.some((line) => line.prefix === address)) return showToast('该线路已存在')
    applyConfigOp({
      type: 'save',
      line: { name: new URL(address).hostname, prefix: address, note: '', enabled: false }
    })
    setPrefix('')
    showToast('已添加线路，确认可信后可手动启用')
  }
  return (
    <div style={{ paddingTop: 14, maxWidth: 960 }}>
      <h2>界面主题</h2>
      <ThemePicker tv />
      <h2 style={{ fontSize: 24, fontWeight: 700, margin: '24px 0 12px' }}>
        解析线路（{config.lines.filter((l) => l.enabled).length} / {config.lines.length} 已启用）
      </h2>
      <p>本应用不提供解析源。请自行添加有权使用的服务，启用后会向该服务发送视频链接。</p>
      <form className="tv-search-bar" onSubmit={(e) => { e.preventDefault(); addLine() }}>
        <input
          data-tv=""
          aria-label="线路地址"
          maxLength={8192}
          value={prefix}
          onChange={(e) => setPrefix(e.target.value)}
          placeholder="输入线路地址或模板"
        />
        <button type="submit" data-tv="" className="tv-chip">添加线路</button>
      </form>
      {config.lines.map((line, i) => (
        <div key={line.id} className="tv-line-row">
          <button
            type="button"
            data-tv=""
            className={'tv-chip' + (line.enabled ? ' active' : '')}
            onClick={() =>
              applyConfigOp({
                type: 'save',
                id: line.id,
                line: { name: line.name, prefix: line.prefix, note: line.note, enabled: !line.enabled }
              })
            }
          >
            {line.enabled ? '已启用' : '已禁用'}
          </button>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 18, fontWeight: 700 }}>{line.name}</div>
            <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.5)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {line.prefix}
            </div>
          </div>
          <span style={{ fontSize: 13, color: 'rgba(255,255,255,0.65)', whiteSpace: 'nowrap' }}>
            {line.attempts ? `${Math.round((100 * line.successes) / line.attempts)}%` : '未测'}
            {line.successes ? ` · ${Math.round(line.totalMs / line.successes)} ms` : ''}
          </span>
          <button
            type="button"
            data-tv=""
            className="tv-chip"
            disabled={i === 0}
            aria-label="上移"
            onClick={() => applyConfigOp({ type: 'move', id: line.id, offset: -1 })}
          >
            <ArrowUp size={16} />
          </button>
          <button
            type="button"
            data-tv=""
            className="tv-chip"
            disabled={i === config.lines.length - 1}
            aria-label="下移"
            onClick={() => applyConfigOp({ type: 'move', id: line.id, offset: 1 })}
          >
            <ArrowDown size={16} />
          </button>
          <button
            type="button"
            data-tv=""
            className="tv-chip"
            onClick={() => applyConfigOp({ type: 'remove', id: line.id })}
          >
            删除
          </button>
        </div>
      ))}
    </div>
  )
}

const IDLE_SCREENSAVER_MS = 60_000

export function TvApp() {
  const { tab, entry, toast, hudVisible, drawer } = useTv()
  const navRef = useRef<HTMLElement>(null)
  const [trending, setTrending] = useState<Trending>(savedTrending)
  const [screensaver, setScreensaver] = useState(false)

  useEffect(() => {
    void initTvBridge()
    void loadTrending().then(setTrending)
    focusFirst()
  }, [])

  useEffect(() => {
    ;(window as unknown as { __vfTriggerScreensaver?: () => void }).__vfTriggerScreensaver = () => {
      if (!useTv.getState().entry) setScreensaver(true)
    }
    if (entry) {
      setScreensaver(false)
      return
    }
    let timer = window.setTimeout(() => setScreensaver(true), IDLE_SCREENSAVER_MS)
    const wake = () => {
      setScreensaver(false)
      clearTimeout(timer)
      timer = window.setTimeout(() => setScreensaver(true), IDLE_SCREENSAVER_MS)
    }
    const events = ['keydown', 'pointermove', 'mousedown', 'touchstart', 'wheel'] as const
    events.forEach((ev) => window.addEventListener(ev, wake, { passive: true }))
    return () => {
      clearTimeout(timer)
      events.forEach((ev) => window.removeEventListener(ev, wake))
    }
  }, [entry])

  useEffect(() => {
    if (!entry) {
      const t = window.setTimeout(() => focusFirst(), 30)
      return () => clearTimeout(t)
    }
  }, [tab, entry])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => useTv.setState({ toast: '' }), 3500)
    return () => clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    const onBack = () => {
      const state = useTv.getState()
      if (state.entry) {
        if (state.drawer !== 'none') setHud(true, 'none')
        else if (state.hudVisible) setHud(false)
        else void closePlayer()
        return true
      }
      if (state.tab !== 'home') {
        setTab('home')
        return true
      }
      return false
    }
    ;(window as unknown as { __vfOnBack?: () => boolean }).__vfOnBack = onBack

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const inInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA'
      const state = useTv.getState()

      if (state.entry && !state.hudVisible) {
        if (e.key === 'Escape' || e.key === 'Backspace') {
          if (onBack()) e.preventDefault()
          return
        }
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'MediaPlayPause') {
          e.preventDefault()
          void togglePlayPause()
          triggerPeek(2200)
          return
        }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault()
          void seekBy(e.key === 'ArrowRight' ? 10 : -10)
          return
        }
        if (e.key === 'ArrowDown' || e.key === 'ContextMenu' || e.key === 'm') {
          e.preventDefault()
          setHud(true, 'none')
          return
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault()
          triggerPeek(2600)
          return
        }
      }

      if (state.entry && state.hudVisible && state.drawer !== 'none') {
        if (e.key === 'Escape' || e.key === 'Backspace') {
          if (onBack()) e.preventDefault()
          return
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault()
          moveFocus('up')
          return
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault()
          moveFocus('down')
          return
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault()
          moveFocus('left')
          return
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault()
          moveFocus('right')
          return
        }
        if (e.key === 'ContextMenu' || e.key === 'm') {
          e.preventDefault()
          return
        }
      }

      if (e.key === 'Escape' || (e.key === 'Backspace' && !inInput)) {
        if (onBack()) e.preventDefault()
        return
      }
      if (e.key === 'ArrowUp') {
        if (moveFocus('up') || state.entry) e.preventDefault()
      } else if (e.key === 'ArrowDown') {
        if (moveFocus('down') || state.entry) e.preventDefault()
      } else if (e.key === 'ArrowLeft' && !inInput) {
        if (moveFocus('left') || state.entry) e.preventDefault()
      } else if (e.key === 'ArrowRight' && !inInput) {
        if (moveFocus('right') || state.entry) e.preventDefault()
      } else if (e.key === 'MediaPlayPause' && state.entry) {
        e.preventDefault()
        void togglePlayPause()
      } else if ((e.key === 'ContextMenu' || e.key === 'm') && state.entry) {
        e.preventDefault()
        setHud(true, 'lines')
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [hudVisible, drawer])

  return (
    <>
      {!entry && (
        <div className="tv-shell">
          <div
            className="tv-ambient"
            style={{
              backgroundImage: `url(${
                trending.items?.find((i) => i.banner)?.banner ??
                trending.items?.find((i) => i.cover)?.cover ??
                sunrise
              })`
            }}
          />
          <header className="tv-nav-wrap">
            <div className="tv-brand">
              <img src={icon} alt="" />
              <span>
                Video<em>Flex</em> TV
              </span>
            </div>
            <nav ref={navRef} className="tv-nav tv-liquid-host" aria-label="主导航">
              <LiquidPill
                containerRef={navRef}
                targetSelector=".tv-nav-btn.active"
                trackKey={tab}
                variant="nav"
              />
              {navItems().map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  data-tv=""
                  data-tv-default={tab === id && tab !== 'home' && tab !== 'search' ? 'true' : undefined}
                  className={'tv-nav-btn' + (tab === id ? ' active' : '')}
                  onClick={() => setTab(id)}
                >
                  <Icon size={18} />
                  {label}
                </button>
              ))}
            </nav>
          </header>
          <main className="tv-content">
            {tab === 'home' && <HomeView trending={trending} />}
            {tab === 'search' && <SearchView trending={trending} />}
            {tab === 'history' && <RecordsView kind="history" trending={trending} />}
            {tab === 'favorites' && <RecordsView kind="favorites" trending={trending} />}
            {tab === 'lines' && <LinesView />}
          </main>
        </div>
      )}
      {!entry && screensaver && <IdleScreensaver onDismiss={() => setScreensaver(false)} />}
      <PlayerOverlay />
      {toast && <div className="tv-toast">{toast}</div>}
    </>
  )
}
