import { useEffect, useRef, useState } from 'react'
import { Capacitor, CapacitorHttp } from '@capacitor/core'
import {
  ArrowDown,
  ArrowUp,
  History,
  Home,
  LoaderCircle,
  Play,
  Radio,
  Search,
  Star,
  Trash2,
  X
} from 'lucide-react'
import icon from '../../../src/shared/icon.svg'
import { ThemePicker } from '../../../src/shared/ThemePicker'
import {
  createTrendingLoader,
  savedTrending,
  type Trending,
  type TrendingItem
} from '../../../src/shared/trending'
import { isHttp } from '../../../src/main/lines'
import { episodes, playbackList, type Entry } from '../../../src/shared/api'
import { canonicalProgressKey, type ProgressMap } from '../../../src/shared/progress'
import sunrise from '../../../src/renderer/src/0.jpg'
import blue from '../../../src/renderer/src/1.jpg'
import night from '../../../src/renderer/src/2.jpg'
import { responseText } from '../http'
import {
  applyConfigOp,
  closePlayer,
  initTvBridge,
  playEntry,
  runTvSearch,
  setTab,
  showToast,
  useTv,
  type TvTab
} from '../store'
import { setNativeFullscreen } from '../native'
import { MobilePlayer } from './MobilePlayer'
import './mobile.css'

const posters = [sunrise, blue, night]
const loadTrending = createTrendingLoader(async (url) => {
  if (!Capacitor.isNativePlatform()) return ''
  const response = await CapacitorHttp.get({
    url,
    connectTimeout: 4500,
    readTimeout: 5000,
    responseType: 'text',
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
    }
  })
  return responseText(response)
})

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

function recordMeta(
  item: Entry,
  lines: { id: string; name: string }[],
  progress?: ProgressMap
) {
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
  return { pct, sub: parts.join(' · ') || '点击继续播放' }
}

function MobileHome({ trending }: { trending: Trending }) {
  const { config } = useTv()
  const items: TrendingItem[] = trending.items?.length
    ? trending.items
    : trending.titles.map((title) => ({ title, source: '' }))

  return (
    <>
      <button type="button" className="m-search-trigger" onClick={() => setTab('search')}>
        <Search size={16} />
        <span>搜索片名或粘贴视频链接…</span>
      </button>

      {config.history.length > 0 && (
        <section>
          <div className="m-section-head">
            <h2>继续观看</h2>
            <button type="button" className="m-muted" onClick={() => setTab('history')}>
              全部
            </button>
          </div>
          <div className="m-shelf">
            {config.history.slice(0, 8).map((item, i) => {
              const isSample = item.url.startsWith('sample:')
              const cover = isSample
                ? posters[i % posters.length]
                : resolveHistoryCover(item, trending)
              const { pct, sub } = recordMeta(item, config.lines, config.progress)
              return (
                <button
                  key={item.showKey || item.url}
                  type="button"
                  className="m-history-chip"
                  onClick={() => void playEntry(item, isSample ? episodes : undefined)}
                >
                  <div className="m-history-thumb">
                    {cover ? (
                      <img src={cover} alt={item.title} referrerPolicy="no-referrer" />
                    ) : (
                      <div className="m-poster-empty" style={{ height: '100%', display: 'grid', placeItems: 'center' }}>
                        {item.title.slice(0, 2)}
                      </div>
                    )}
                    {pct > 0 && (
                      <div className="m-progress-bar">
                        <div className="m-progress-fill" style={{ width: `${pct}%` }} />
                      </div>
                    )}
                  </div>
                  <b className="truncate" style={{ fontSize: 13 }}>
                    {item.title}
                  </b>
                  <small className="truncate m-muted">{sub}</small>
                </button>
              )
            })}
          </div>
        </section>
      )}

      <section>
        <div className="m-section-head">
          <h2>最近热播</h2>
          {trending.snapshot && <span className="m-muted">内置快照</span>}
        </div>
        <div className="m-poster-grid">
          {items.map((item) => (
            <button
              key={item.source + ':' + item.title}
              type="button"
              className="m-poster-card"
              onClick={() => void runTvSearch(item.title)}
            >
              <div className="m-poster-box">
                {item.cover ? (
                  <img src={item.cover} alt={item.title} loading="lazy" referrerPolicy="no-referrer" />
                ) : (
                  <span className="m-poster-empty">{item.title.slice(0, 2)}</span>
                )}
              </div>
              <b className="truncate">{item.title}</b>
              <small className="truncate">{item.subtitle || '点击搜索'}</small>
            </button>
          ))}
        </div>
      </section>
    </>
  )
}

function MobileSearch({ trending }: { trending: Trending }) {
  const { query, searching, found, sourceFilter } = useTv()
  const inputRef = useRef<HTMLInputElement>(null)
  const shows = found?.shows ?? []
  const counts = new Map<string, number>()
  for (const s of shows) counts.set(s.source, (counts.get(s.source) ?? 0) + 1)
  const effectiveFilter = counts.has(sourceFilter) ? sourceFilter : '全部'
  const visible =
    effectiveFilter === '全部' ? shows : shows.filter((s) => s.source === effectiveFilter)

  return (
    <>
      <form
        className="m-search-form"
        onSubmit={(e) => {
          e.preventDefault()
          void runTvSearch(inputRef.current?.value ?? query)
        }}
      >
        <Search size={16} color="var(--muted)" />
        <input
          ref={inputRef}
          value={query}
          maxLength={8192}
          placeholder="搜索片名或粘贴视频链接…"
          onChange={(e) => useTv.setState({ query: e.target.value })}
        />
        {query && (
          <button
            type="button"
            aria-label="清空"
            onClick={() => useTv.setState({ query: '' })}
            style={{ padding: 4, color: 'var(--muted)' }}
          >
            <X size={16} />
          </button>
        )}
        <button type="submit" className="m-btn-primary">
          搜索
        </button>
      </form>

      <section>
        <div className="m-section-head">
          <h2>最近热播</h2>
          {trending.snapshot && <span className="m-muted">内置快照</span>}
        </div>
        <div className="m-chips">
          {trending.titles.map((word) => (
            <button
              key={word}
              type="button"
              className={'m-chip' + (query === word ? ' active' : '')}
              onClick={() => void runTvSearch(word)}
            >
              {word}
            </button>
          ))}
        </div>
      </section>

      {searching && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--muted)', fontSize: 14 }}>
          <LoaderCircle size={18} className="animate-spin" color="var(--primary)" />
          <span>正在搜索视频…</span>
        </div>
      )}

      {!searching && found && (
        <>
          {counts.size >= 2 && (
            <div className="m-chips">
              {['全部', ...counts.keys()].map((src) => (
                <button
                  key={src}
                  type="button"
                  className={'m-chip' + (effectiveFilter === src ? ' active' : '')}
                  onClick={() => useTv.setState({ sourceFilter: src })}
                >
                  {src} {src === '全部' ? shows.length : counts.get(src)}
                </button>
              ))}
            </div>
          )}

          {visible.length === 0 ? (
            <p className="m-muted">未找到与“{query}”相关的视频，可换个片名或直接粘贴视频链接。</p>
          ) : (
            <div className="m-search-grid">
              {visible.map((show) => {
                const list = playbackList(show)
                const first = list[0]
                if (!first) return null
                const cover =
                  show.cover ||
                  (show.source === '本地样片'
                    ? posters[0]
                    : resolveHistoryCover({ title: show.title, url: first.url }, trending))
                if (show.episodes.length === 1) {
                  return (
                    <div key={show.source + '\0' + first.url} className="m-show-card">
                      <button
                        type="button"
                        className="m-show-single-btn"
                        onClick={() => void playEntry(first, list)}
                      >
                        <div className="m-show-cover">
                          {cover ? (
                            <img src={cover} alt={show.title} loading="lazy" referrerPolicy="no-referrer" />
                          ) : (
                            <span className="m-poster-empty">{show.title.slice(0, 2)}</span>
                          )}
                          <span className="m-show-cover-badge">{show.source}</span>
                        </div>
                        <div className="m-show-single-body">
                          <span className="m-show-title-2">{show.title}</span>
                          <span className="m-btn-primary" style={{ padding: '6px 10px', fontSize: 12 }}>
                            <Play size={12} fill="currentColor" />
                            播放
                          </span>
                        </div>
                      </button>
                    </div>
                  )
                }
                return (
                  <div key={show.source + '\0' + first.url} className="m-show-card wide">
                    <div className="m-show-wide-top">
                      <div className="m-show-wide-thumb">
                        {cover ? (
                          <img src={cover} alt={show.title} loading="lazy" referrerPolicy="no-referrer" />
                        ) : (
                          <span className="m-poster-empty" style={{ fontSize: 16 }}>
                            {show.title.slice(0, 2)}
                          </span>
                        )}
                      </div>
                      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <div className="m-show-head">
                          <b className="truncate">{show.title}</b>
                          <span className="m-tag">{show.source}</span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <span className="m-muted">可选 {list.length} 集</span>
                          <button
                            type="button"
                            className="m-btn-primary"
                            style={{ padding: '6px 12px', fontSize: 12 }}
                            onClick={() => void playEntry(first, list)}
                          >
                            <Play size={12} fill="currentColor" />
                            播放
                          </button>
                        </div>
                      </div>
                    </div>
                    <div className="m-ep-grid">
                      {show.episodes.map((ep, idx) => (
                        <button
                          key={ep.url}
                          type="button"
                          className="m-ep-btn"
                          onClick={() => void playEntry(list[idx], list)}
                        >
                          {ep.title}
                        </button>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {found.errors.length > 0 && <p className="m-muted">部分来源搜索失败或超时</p>}
        </>
      )}
    </>
  )
}

function MobileRecords({ kind, trending }: { kind: 'history' | 'favorites'; trending: Trending }) {
  const { config } = useTv()
  const items = kind === 'history' ? config.history : config.favorites
  return (
    <section>
      <div className="m-section-head">
        <h2>{kind === 'history' ? '观看历史' : '我的收藏'}</h2>
        {kind === 'history' && items.length > 0 && (
          <button
            type="button"
            className="m-btn-soft"
            onClick={() => applyConfigOp({ type: 'clearHistory' })}
          >
            清空历史
          </button>
        )}
      </div>
      {items.length === 0 ? (
        <p className="m-muted">暂无记录</p>
      ) : (
        <div className="m-record-list">
          {items.map((item, i) => {
            const isSample = item.url.startsWith('sample:')
            const cover = isSample
              ? posters[i % posters.length]
              : resolveHistoryCover(item, trending)
            const { pct, sub } = recordMeta(item, config.lines, config.progress)
            return (
              <button
                key={item.showKey || item.url}
                type="button"
                className="m-record-item"
                onClick={() => void playEntry(item, isSample ? episodes : undefined)}
              >
                <div className="m-record-thumb">
                  {cover ? (
                    <img src={cover} alt={item.title} referrerPolicy="no-referrer" />
                  ) : (
                    <span className="m-poster-empty" style={{ fontSize: 14 }}>
                      {item.title.slice(0, 2)}
                    </span>
                  )}
                  {pct > 0 && (
                    <div className="m-progress-bar">
                      <div className="m-progress-fill" style={{ width: `${pct}%` }} />
                    </div>
                  )}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="truncate" style={{ fontSize: 14, fontWeight: 600 }}>
                    {item.title}
                  </div>
                  <div className="truncate m-muted" style={{ marginTop: 4 }}>
                    {sub}
                  </div>
                </div>
              </button>
            )
          })}
        </div>
      )}
    </section>
  )
}

function MobileSettings() {
  const { config } = useTv()
  const [prefix, setPrefix] = useState('')
  const [batchOpen, setBatchOpen] = useState(false)
  const [batchText, setBatchText] = useState('')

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

  function importBatch() {
    const raw = batchText.trim()
    if (!raw) return
    const before = config.lines.length
    applyConfigOp({ type: 'import', text: raw })
    const after = useTv.getState().config.lines.length
    setBatchText('')
    setBatchOpen(false)
    showToast(`新增 ${Math.max(0, after - before)} 条线路，重复地址已跳过`)
  }

  return (
    <>
      <section>
        <div className="m-section-head">
          <h2>界面主题</h2>
        </div>
        <ThemePicker />
      </section>

      <section>
        <div className="m-section-head">
          <h2>
            解析线路（{config.lines.filter((l) => l.enabled).length} / {config.lines.length}）
          </h2>
          <button type="button" className="m-btn-soft" onClick={() => setBatchOpen((v) => !v)}>
            {batchOpen ? '收起批量导入' : '批量导入'}
          </button>
        </div>

        <p className="m-muted" style={{ margin: '0 0 10px' }}>
          本应用不提供解析源。请自行添加有权使用的服务，启用后会向该服务发送视频链接。
        </p>

        <form
          className="m-search-form"
          style={{ marginBottom: 10 }}
          onSubmit={(e) => {
            e.preventDefault()
            addLine()
          }}
        >
          <input
            aria-label="线路地址"
            maxLength={8192}
            value={prefix}
            onChange={(e) => setPrefix(e.target.value)}
            placeholder="输入线路地址或模板"
          />
          <button type="submit" className="m-btn-primary">
            添加
          </button>
        </form>

        {batchOpen && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
            <textarea
              className="m-textarea"
              rows={5}
              value={batchText}
              onChange={(e) => setBatchText(e.target.value)}
              placeholder="粘贴多行地址或 JSON，每行一个地址"
            />
            <button
              type="button"
              className="m-btn-primary"
              disabled={!batchText.trim()}
              onClick={importBatch}
            >
              确认导入
            </button>
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {config.lines.map((line, i) => (
            <div key={line.id} className="m-line-card">
              <div className="m-line-top">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="truncate" style={{ fontSize: 15, fontWeight: 600 }}>
                    {line.name}
                  </div>
                  <div className="truncate m-muted">{line.prefix}</div>
                </div>
                <span className="m-muted">
                  {line.attempts ? `${Math.round((100 * line.successes) / line.attempts)}%` : '未测'}
                  {line.successes ? ` · ${Math.round(line.totalMs / line.successes)} ms` : ''}
                </span>
              </div>
              <div className="m-line-actions">
                <button
                  type="button"
                  className={'m-btn-soft' + (line.enabled ? ' active' : '')}
                  onClick={() =>
                    applyConfigOp({
                      type: 'save',
                      id: line.id,
                      line: {
                        name: line.name,
                        prefix: line.prefix,
                        note: line.note,
                        enabled: !line.enabled
                      }
                    })
                  }
                >
                  {line.enabled ? '已启用' : '已禁用'}
                </button>
                <button
                  type="button"
                  className="m-btn-soft"
                  disabled={i === 0}
                  aria-label="上移"
                  onClick={() => applyConfigOp({ type: 'move', id: line.id, offset: -1 })}
                >
                  <ArrowUp size={14} />
                </button>
                <button
                  type="button"
                  className="m-btn-soft"
                  disabled={i === config.lines.length - 1}
                  aria-label="下移"
                  onClick={() => applyConfigOp({ type: 'move', id: line.id, offset: 1 })}
                >
                  <ArrowDown size={14} />
                </button>
                <button
                  type="button"
                  className="m-btn-soft"
                  aria-label="删除"
                  onClick={() => applyConfigOp({ type: 'remove', id: line.id })}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </>
  )
}

const navTabs: { id: TvTab; label: string; icon: typeof Home }[] = [
  { id: 'home', label: '首页', icon: Home },
  { id: 'search', label: '搜索', icon: Search },
  { id: 'history', label: '历史', icon: History },
  { id: 'favorites', label: '收藏', icon: Star },
  { id: 'lines', label: '设置', icon: Radio }
]

export function MobileApp() {
  const { tab, entry, toast } = useTv()
  const [trending, setTrending] = useState<Trending>(savedTrending)
  const [fullscreen, setFullscreen] = useState(false)
  const [fsPanel, setFsPanel] = useState<'none' | 'lines' | 'episodes'>('none')

  useEffect(() => {
    void initTvBridge()
    void loadTrending().then(setTrending)
  }, [])

  useEffect(() => {
    if (!entry) {
      setFullscreen(false)
      setFsPanel('none')
    }
  }, [entry])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => useTv.setState({ toast: '' }), 3200)
    return () => clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    const onBack = () => {
      const state = useTv.getState()
      if (state.entry) {
        if (fsPanel !== 'none') {
          setFsPanel('none')
          return true
        }
        if (fullscreen) {
          setFullscreen(false)
          void setNativeFullscreen(false)
          return true
        }
        void closePlayer()
        return true
      }
      if (state.tab !== 'home') {
        setTab('home')
        return true
      }
      return false
    }
    ;(window as unknown as { __vfOnBack?: () => boolean }).__vfOnBack = onBack
  }, [fullscreen, fsPanel])

  return (
    <>
      {entry ? (
        <MobilePlayer
          fullscreen={fullscreen}
          setFullscreen={setFullscreen}
          fsPanel={fsPanel}
          setFsPanel={setFsPanel}
        />
      ) : (
        <div className="m-shell">
          <header className="m-header">
            <div className="m-brand">
              <img src={icon} alt="" />
              <span>
                Video<em>Flex</em>
              </span>
            </div>
          </header>
          <main className="m-main">
            {tab === 'home' && <MobileHome trending={trending} />}
            {tab === 'search' && <MobileSearch trending={trending} />}
            {tab === 'history' && <MobileRecords kind="history" trending={trending} />}
            {tab === 'favorites' && <MobileRecords kind="favorites" trending={trending} />}
            {tab === 'lines' && <MobileSettings />}
          </main>
          <nav className="m-tabbar" aria-label="底部导航">
            {navTabs.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                className={'m-tab-btn' + (tab === id ? ' active' : '')}
                onClick={() => setTab(id)}
              >
                <Icon size={20} />
                <span>{label}</span>
              </button>
            ))}
          </nav>
        </div>
      )}
      {toast && <div className="m-toast">{toast}</div>}
    </>
  )
}
