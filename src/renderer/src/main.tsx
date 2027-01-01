import icon from '../../shared/icon.svg'
import { useState, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Play,
  Star,
  Search,
  History,
  SlidersHorizontal,
  ArrowRight,
  RefreshCw,
  Radio,
  LoaderCircle,
  ListVideo,
  ShieldCheck,
  X,
  Square,
  ArrowLeft,
  Settings,
  Heart,
  ChevronDown,
  ChevronRight
} from 'lucide-react'
import { type Entry, type SearchResponse } from '../../shared/api'
import { savedTrending, type Trending, type TrendingItem } from '../../shared/trending'
import { routeControls } from '../../shared/aggregators'
import type { Candidate, ProbeResult } from '../../shared/types'
import {
  api,
  connect,
  usePlayer,
  home,
  play,
  toggleAuto,
  switchLine,
  switchSubLine,
  prepareSubLineResume,
  rememberActiveSub,
  clearPendingSubLine,
  report,
  update
} from './state'
import { Settings as Preferences } from './Settings'
import { SearchModal } from './SearchModal'
import { PlayerHud, formatTime, resolutionLabel } from './PlayerHud'
import { canonicalProgressKey } from '../../shared/progress'
import sunrise from './0.jpg'
import blue from './1.jpg'
import night from './2.jpg'
import './style.css'

const posters = [sunrise, blue, night]
type Panel = '观看历史' | '我的收藏' | '搜索结果' | '线路管理' | '播放设置'
function badge(result: ProbeResult | undefined) {
  if (!result) return '待检测'
  if (result.status === 'ready') return '可播 ' + result.ms + ' ms'
  return {
    queued: '排队中',
    failed: '失败',
    timeout: '超时',
    checking: '检测中',
    cancelled: '已取消'
  }[result.status]
}

function compactLatency(result: ProbeResult) {
  if (result.status === 'ready') return result.ms + ' ms'
  return {
    queued: '排队中',
    failed: '失败',
    timeout: '超时',
    checking: '检测中',
    cancelled: '已取消'
  }[result.status]
}

function hostOf(rawUrl: string) {
  return URL.parse(rawUrl)?.hostname ?? rawUrl
}

function Routes({ manage }: { manage: () => void }) {
  const {
    config,
    entry,
    candidates,
    selected,
    videoInfo,
    auto,
    results,
    subLines,
    pendingSubLine,
    activeSubId,
    busy,
    list
  } = usePlayer()
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  useEffect(() => {
    setCollapsed({})
  }, [entry?.url])
  const rows = entry
    ? candidates
    : config.lines.filter((l) => l.enabled).map((l) => ({ id: l.id, url: l.prefix }))
  return (
    <aside>
      <div className="row heading">
        <Radio className="accent" />
        <h2 className="grow">播放线路</h2>
        <button className="hint" onClick={manage}>
          <SlidersHorizontal />
          管理
        </button>
      </div>
      <div className="row automatic">
        <span className="grow">自动选择最快线路</span>
        <button
          className="switch"
          role="switch"
          aria-checked={auto}
          aria-label="自动选择最快线路"
          onClick={toggleAuto}
        />
      </div>
      <div className="routes">
        {rows.map((c, i) => {
          const line = config.lines.find((l) => l.id === c.id),
            result = results[c.id]
          const subs = entry ? subLines[c.id] : undefined
          const hasSubs = !!subs && subs.length > 0
          const checkingSubs = subs?.some((sub) => ['queued', 'checking'].includes(sub.result.status))
          const readySub = subs?.some((sub) => sub.result.status === 'ready')
          const expanded = !collapsed[c.id]
          const decoded = selected?.id === c.id && !!videoInfo
          const name =
            line?.name ??
            (c.id === 'direct' ? '原始直链' : '本地样片 ' + c.id.slice(-1).toUpperCase())
          const hint = hasSubs
            ? '聚合 · ' + subs.length + ' 子线'
            : line
              ? hostOf(line.prefix)
              : c.id === 'direct'
                ? hostOf(c.url)
                : '仅本机访问'
          return (
            <div key={c.id} className="route-group">
              <div className="route-row-wrap">
                <button
                  className={'route ' + (selected?.id === c.id ? 'current' : '')}
                  title={result?.status === 'failed' ? result.reason : line?.note || name}
                  onClick={() => (entry ? switchLine(c) : manage())}
                >
                  <span className="num">{String(i + 1).padStart(2, '0')}</span>
                  <div className="text-left grow min-w-0">
                    <div className="truncate">{name}</div>
                    <div className="hint truncate">{hint}</div>
                  </div>
                  <span className={'badge ' + (decoded || readySub ? 'ready' : checkingSubs ? 'checking' : result?.status)}
                    title={decoded ? '后台检测 · ' + badge(result) : undefined}>
                    {decoded ? '已解码' : readySub ? '子线可用' : checkingSubs ? '检测子线路' : busy && result?.status === 'timeout' ? '检测中' : badge(result)}
                  </span>
                </button>
                {hasSubs && (
                  <button
                    type="button"
                    className="sub-toggle"
                    aria-expanded={expanded}
                    aria-label={(expanded ? '收起' : '展开') + name + '子线路'}
                    title={expanded ? '收起子线路' : '展开子线路'}
                    onClick={() => setCollapsed((prev) => ({ ...prev, [c.id]: !prev[c.id] }))}
                  >
                    {expanded ? <ChevronDown /> : <ChevronRight />}
                  </button>
                )}
              </div>
              {hasSubs && expanded && (
                <div className="sub-routes" role="group" aria-label={name + '子线路'}>
                  {subs.map((sub) => {
                    const isParentSelected = selected?.id === c.id
                    const chosenId = pendingSubLine?.candidateId === c.id ? pendingSubLine.subId : activeSubId
                    const isActive = isParentSelected && (chosenId ? chosenId === sub.id : !!sub.active)
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        className={'sub-route ' + (isActive ? 'active' : '')}
                        title={sub.result.status === 'failed' ? sub.result.reason : sub.name}
                        onClick={() => switchSubLine(c, sub)}
                      >
                        <span className="sub-name truncate">{sub.name}</span>
                        <span className={'badge sub-badge ' + sub.result.status}>
                          {badge(sub.result)}
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })}
        {!rows.length && <p className="hint text-center mt-6">本应用不提供解析源。请在“管理”中自行添加并启用已获授权的服务。</p>}
      </div>
      {entry ? (
        <button
          className="soft w-full mt-3"
          onClick={() => (busy ? api.cancel() : play(entry, list))}
        >
          {busy ? (
            <>
              <Square />
              取消检测
            </>
          ) : (
            <>
              <RefreshCw />
              重新检测
            </>
          )}
        </button>
      ) : (
        <div className="foot">
          <ShieldCheck />
          已开启弹窗拦截
        </div>
      )}
    </aside>
  )
}

function Favorite({ entry }: { entry: Entry }) {
  const liked = usePlayer((s) => s.config.favorites.some((f) => f.url === entry.url))
  return (
    <button
      className={'like ' + (liked ? 'liked' : '')}
      title={liked ? '取消收藏' : '收藏'}
      onClick={() => update({ type: 'favorite', entry }).catch(report)}
    >
      <Heart fill={liked ? 'currentColor' : 'none'} />
    </button>
  )
}
type LiveSubOption = { id: string; name: string; active: boolean }

function AggregatorOptions({
  viewRef,
  candidate,
  spec
}: {
  viewRef: React.RefObject<Electron.WebviewTag | null>
  candidate: Candidate
  spec: typeof routeControls
}) {
  const [options, setOptions] = useState<LiveSubOption[]>([])
  const [waiting, setWaiting] = useState(true)
  const [revision, refresh] = useState(0)
  const activeSubId = usePlayer((s) => s.activeSubId)
  const probedSubs = usePlayer((s) => s.subLines[candidate.id])
  const pendingSubLine = usePlayer((s) => s.pendingSubLine)
  const clickingRef = useRef<string | undefined>(undefined)

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    let disposed = false
    let timer: number
    const timeout = window.setTimeout(() => {
      disposed = true
      clearTimeout(timer)
      setWaiting(false)
    }, 8000)
    async function sync() {
      try {
        const rows: unknown = await view!.executeJavaScript(spec.listScript)
        if (disposed) return
        const items = Array.isArray(rows)
          ? rows
              .filter(
                (o): o is { id: string; name: string; active?: unknown } =>
                  typeof o?.id === 'string' &&
                  o.id.trim().length > 0 &&
                  o.id.length <= 64 &&
                  typeof o.name === 'string' &&
                  o.name.trim().length > 0
              )
              .map((o) => ({
                id: o.id,
                name: o.name.trim().slice(0, 32),
                active: Boolean(o.active)
              }))
          : []
        setOptions(items)
        if (items.length) {
          setWaiting(false)
          return
        }
      } catch {
        if (!disposed) setOptions([])
      }
      if (!disposed) timer = window.setTimeout(sync, 1500)
    }
    void sync()
    return () => {
      disposed = true
      clearTimeout(timer)
      clearTimeout(timeout)
    }
  }, [viewRef, spec, revision])

  useEffect(() => {
    if (!pendingSubLine || pendingSubLine.candidateId !== candidate.id) return
    const timer = window.setTimeout(() => {
      const current = usePlayer.getState().pendingSubLine
      if (current?.candidateId === candidate.id && current.subId === pendingSubLine.subId) {
        clearPendingSubLine()
      }
    }, 12000)
    return () => clearTimeout(timer)
  }, [pendingSubLine, candidate.id])

  useEffect(() => {
    if (!pendingSubLine || pendingSubLine.candidateId !== candidate.id) return
    const view = viewRef.current
    if (!view || !options.some((item) => item.id === pendingSubLine.subId)) return
    const key = pendingSubLine.candidateId + ':' + pendingSubLine.subId
    if (clickingRef.current === key) return
    clickingRef.current = key
    let cancelled = false
    void (async () => {
      try {
        const ok = await view.executeJavaScript(spec.clickScript(pendingSubLine.subId))
        if (cancelled) return
        if (ok) {
          const current = usePlayer.getState().pendingSubLine
          if (current?.candidateId === candidate.id && current.subId === pendingSubLine.subId) {
            clearPendingSubLine()
          }
          refresh((n) => n + 1)
        }
      } catch {
        // Retry on next poll until timeout clears pendingSubLine.
      } finally {
        if (clickingRef.current === key) clickingRef.current = undefined
      }
    })()
    return () => {
      cancelled = true
    }
  }, [pendingSubLine, options, candidate.id, spec, viewRef])

  async function choose(id: string) {
    prepareSubLineResume(candidate)
    const chosenName = options.find((o) => o.id === id)?.name ?? id
    rememberActiveSub(candidate, id, chosenName)
    try {
      const ok = await viewRef.current?.executeJavaScript(spec.clickScript(id))
      if (!ok) report('该选项已变化，请重新选择')
      refresh((n) => n + 1)
    } catch {
      report(spec.name + ' 暂时无法切线，请在播放器顶部重试')
    }
  }

  if (!options.length && !probedSubs?.length) return null
  const probedById = new Map((probedSubs ?? []).map((s) => [s.id, s]))
  const isPendingHere = pendingSubLine?.candidateId === candidate.id
  return (
    <div className="mt-4 rounded-xl bg-[var(--card)] p-4">
      <div className="row mb-3">
        <Radio className="accent" />
        <strong>{spec.name} 子线路</strong>
        <span className="hint">
          {isPendingHere
            ? '正在切换到 ' + pendingSubLine.subName + '…'
            : options.length
              ? '手动选择会锁定 ' + spec.name
              : waiting
                ? '正在读取…'
                : '未读到子线路，请查看播放器顶部'}
        </span>
      </div>
      <div className="lx-options flex flex-wrap gap-2">
        {options.map((item) => {
          const probed = probedById.get(item.id)
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={activeSubId ? activeSubId === item.id : item.active}
              className="agg-btn rounded-lg px-3 py-1.5 text-sm bg-[var(--chip)]"
              onClick={() => choose(item.id)}
            >
              <span>{item.name}</span>
              {probed && (
                <span className={'agg-latency ' + probed.result.status}>
                  {compactLatency(probed.result)}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function trendingHero(trending: Trending): TrendingItem | undefined {
  const items = trending.items ?? []
  return items.find((item) => item.banner) ?? items.find((item) => item.cover) ?? items[0]
}

function Player({
  trending,
  onSearch
}: {
  trending: Trending
  onSearch: (title: string) => void
}) {
  const { entry, selected, busy, results, candidates } = usePlayer()
  const ref = useRef<Electron.WebviewTag>(null)
  useEffect(() => {
    const view = ref.current
    if (!view || !selected) return
    function failed(e: Electron.DidFailLoadEvent) {
      if (e.isMainFrame && e.errorCode !== -3) report('页面加载失败，可尝试其他线路')
    }
    view.addEventListener('did-fail-load', failed)
    return () => {
      view.removeEventListener('did-fail-load', failed)
    }
  }, [selected])
  if (!entry) {
    const hero = trendingHero(trending)
    const heroBg = hero?.banner ?? hero?.cover ?? sunrise
    return (
      <section className="screen cover tv-style-hero" style={{ backgroundImage: 'url(' + heroBg + ')' }}>
        <div className="copy">
          <div className="film-label">
            {hero ? hero.source : '国内热播'}
            <span />
            {trending.snapshot ? '内置片单' : '实时热播'}
          </div>
          <h1>{hero ? hero.title : '发现精彩'}</h1>
          <div className="meta">
            {hero?.subtitle || trending.sources.join(' · ')}
          </div>
          <div className="row">
            <button
              className="primary play tv-cta"
              onClick={() => onSearch(hero ? hero.title : '三体')}
            >
              <Play fill="currentColor" />
              搜索播放
            </button>
          </div>
        </div>
      </section>
    )
  }
  const activeAgg = selected && selected.id !== 'direct' && !selected.id.startsWith('sample-')
  return (
    <>
      <section className="screen">
        {selected ? (
          <>
            <webview key={selected.id} ref={ref} partition="vf-player" src={selected.url} />
            <PlayerHud />
          </>
        ) : (
          <div className="idle">
            {busy ? (
              <>
                <LoaderCircle className="animate-spin accent" />
                正在检测播放线路
              </>
            ) : !candidates.length ? (
              '请在“管理”中添加或启用线路'
            ) : Object.values(results).some((r) => r.status === 'ready') ? (
              '请在右侧选择播放线路'
            ) : (
              '未检测到可用媒体，可手动尝试右侧线路'
            )}
          </div>
        )}
      </section>
      {selected && activeAgg && (
        <AggregatorOptions
          key={selected.url}
          viewRef={ref}
          candidate={selected}
          spec={routeControls}
        />
      )}
    </>
  )
}
function Episodes({
  trending,
  onSearch
}: {
  trending: Trending
  onSearch: (title: string) => void
}) {
  const { entry, list, episodesLoading, videoInfo, config } = usePlayer()
  if (!entry) {
    const items: TrendingItem[] = trending.items?.length
      ? trending.items
      : trending.titles.map((title) => ({ title, source: '国内热播' }))
    return (
      <>
        <div className="row strip">
          <ListVideo className="accent" />
          <h2 className="truncate">国内视频网站最近热播</h2>
          <span className="hint grow">
            {trending.sources.join(' · ')}
            {trending.snapshot ? ' · 内置快照' : ''}
          </span>
        </div>
        <div className="hot-grid">
          {items.map((item) => (
            <button
              key={item.source + ':' + item.title}
              className="hot-card"
              onClick={() => onSearch(item.title)}
            >
              <div className="hot-poster">
                {item.cover ? (
                  <img src={item.cover} alt={item.title} loading="lazy" referrerPolicy="no-referrer" />
                ) : (
                  <div className="hot-poster-empty">{item.title.slice(0, 2)}</div>
                )}
                <span className="hot-source">{item.source}</span>
              </div>
              <b className="truncate block">{item.title}</b>
              <small className="truncate block">{item.subtitle || '点击搜索播放'}</small>
            </button>
          ))}
        </div>
      </>
    )
  }
  const sample = entry.url.startsWith('sample:')
  const currentKey = canonicalProgressKey(entry.url)
  return (
    <>
      <div className="row strip">
        <button title="返回首页" onClick={home}>
          <ArrowLeft />
        </button>
        <ListVideo className="accent" />
        <h2 className="truncate">{entry.title}</h2>
        <span className="hint grow">
          {episodesLoading
            ? '正在获取选集…'
            : list.length > 1
              ? '可选 ' + list.length + ' 集'
              : !sample
                ? '暂无更多选集'
                : ''}
        </span>
        {videoInfo && (
          <span className="res-badge" title={`实际解码分辨率 ${videoInfo.width}×${videoInfo.height}`}>
            <b>{resolutionLabel(videoInfo.width, videoInfo.height)}</b>
            <span>
              {videoInfo.width}×{videoInfo.height}
              {videoInfo.fps ? ` · ${videoInfo.fps} fps` : ''}
            </span>
          </span>
        )}
        <Favorite entry={entry} />
      </div>
      <div className="episodes">
        {list.map((item, i) => {
          const itemKey = canonicalProgressKey(item.url)
          const saved = config.progress?.[itemKey]
          const isCurrent = itemKey === currentKey
          return (
            <button
              key={item.url}
              className={'episode ' + (isCurrent ? 'current' : '')}
              onClick={() => play(item, list)}
            >
              {sample && <img src={posters[Number(item.url.slice(-1))]} />}
              <span className="min-w-0">
                <small>
                  {isCurrent
                    ? saved && saved.time >= 2
                      ? '当前播放 · 记忆 ' + formatTime(saved.time)
                      : '当前选择'
                    : saved && saved.time >= 2
                      ? '续播 ' + formatTime(saved.time)
                      : sample
                        ? '第 ' + String(i + 1).padStart(2, '0') + ' 集'
                        : '点击播放'}
                </small>
                <b className="truncate block">{item.title}</b>
              </span>
            </button>
          )
        })}
      </div>
    </>
  )
}

function App() {
  const { config, error } = usePlayer()
  const [panel, open] = useState<Panel>()
  const [query, input] = useState('')
  const [found, results] = useState<SearchResponse>()
  const [trending, setTrending] = useState(savedTrending)
  const [suggest, setSuggest] = useState(false)
  const seq = useRef(0)
  const search = useRef<HTMLInputElement>(null)
  useEffect(connect, [])
  useEffect(() => {
    void api
      .trending()
      .then(setTrending)
      .catch(() => {})
  }, [])
  useEffect(() => {
    if (panel !== '搜索结果') return
    return () => {
      seq.current++
      void api.cancelSearch().catch(report)
    }
  }, [panel])
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        open(undefined)
        setSuggest(false)
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        open(undefined)
        search.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => {
    if (!error) return
    const timer = setTimeout(() => usePlayer.setState({ error: '' }), 4500)
    return () => clearTimeout(timer)
  }, [error])
  function submit(value = query) {
    const q = value.trim()
    if (!q) {
      search.current?.focus()
      return
    }
    setSuggest(false)
    const id = ++seq.current
    if (/^https?:\/\//i.test(q)) {
      try {
        const url = new URL(q)
        void play({ url: q, title: url.hostname + url.pathname.slice(0, 120) })
      } catch {
        report('请输入有效链接')
      }
      return
    }
    open('搜索结果')
    results(undefined)
    api
      .search(q)
      .then((data) => {
        if (seq.current === id) results(data)
      })
      .catch((err) => {
        if (seq.current !== id) return
        open(undefined)
        report(err)
      })
  }
  const records = panel === '观看历史' ? config.history : config.favorites
  return (
    <>
      <header>
        <button
          className="brand"
          title="首页"
          onClick={() => {
            home()
            input('')
          }}
        >
          <img src={icon} alt="" />
          <span>
            Video<em>Flex</em>
          </span>
        </button>
        <form
          className="search"
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setSuggest(false)
          }}
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <Search />
          <input
            ref={search}
            onFocus={() => {
              setSuggest(true)
              void api.trending().then(setTrending).catch(() => setTrending(savedTrending))
            }}
            onClick={() => setSuggest(true)}
            value={query}
            onChange={(e) => input(e.target.value)}
            placeholder="搜索国内视频站片名或粘贴视频链接"
            aria-label="搜索国内视频站片名或粘贴视频链接"
          />
          {query && (
            <button type="button" title="清空" onClick={() => input('')}>
              <X />
            </button>
          )}
          <button className="go" title="搜索或播放">
            <ArrowRight />
          </button>
          {suggest && !query.trim() && !panel && (
            <div className="trending-pop">
              <div className="row">
                <strong>国内视频网站最近热播</strong>
                <small>{trending.sources.join(' · ')}{trending.snapshot ? ' · 内置快照' : ''}</small>
              </div>
              <div className="trending-words">
                {trending.titles.map((word) => (
                  <button
                    type="button"
                    key={word}
                    onClick={() => {
                      input(word)
                      submit(word)
                    }}
                  >
                    {word}
                  </button>
                ))}
              </div>
            </div>
          )}
        </form>
        <nav>
          <button onClick={() => open('观看历史')}>
            <History />
            历史
          </button>
          <button onClick={() => open('我的收藏')}>
            <Star />
            收藏
          </button>
          <button title="播放设置" onClick={() => open('播放设置')}>
            <Settings />
          </button>
        </nav>
      </header>
      <main>
        <article>
          <Player
            trending={trending}
            onSearch={(title) => {
              input(title)
              submit(title)
            }}
          />
          <Episodes
            trending={trending}
            onSearch={(title) => {
              input(title)
              submit(title)
            }}
          />
        </article>
        <Routes manage={() => open('线路管理')} />
      </main>
      {panel && (
        <div
          className="shade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) open(undefined)
          }}
        >
          <section className="modal" role="dialog" aria-label={panel}>
            <button className="close" title="关闭" onClick={() => open(undefined)}>
              <X />
            </button>
            {panel === '线路管理' || panel === '播放设置' ? (
              <Preferences initial={panel} />
            ) : (
              <>
                <h2 className="mb-5">{panel}</h2>
                {panel === '搜索结果' ? (
                  <SearchModal
                    query={query.trim()}
                    found={found}
                    onPlay={(ep, list) => {
                      open(undefined)
                      void play(ep, list)
                    }}
                  />
                ) : (
                  <>
                    {!records.length && <p className="hint">暂无记录</p>}
                    {records.map((ep) => {
                      const lineName = ep.lastLineId
                        ? config.lines.find((l) => l.id === ep.lastLineId)?.name
                        : undefined
                      const savedProg = config.progress?.[canonicalProgressKey(ep.url)]
                      const meta = [
                        panel === '观看历史' ? ep.episodeTitle : undefined,
                        panel === '观看历史' && lineName
                          ? ep.lastSubLineName
                            ? `${lineName} · ${ep.lastSubLineName}`
                            : lineName
                          : undefined,
                        panel === '观看历史' && savedProg && savedProg.time >= 2
                          ? formatTime(savedProg.time)
                          : undefined
                      ]
                        .filter(Boolean)
                        .join(' · ')
                      return (
                        <button
                          key={ep.url}
                          title={ep.url}
                          className="record"
                          onClick={() => {
                            open(undefined)
                            void play(ep)
                          }}
                        >
                          {ep.cover && (
                            <img
                              src={ep.cover}
                              alt=""
                              className="record-thumb"
                              referrerPolicy="no-referrer"
                            />
                          )}
                          <span className="min-w-0 flex-1 text-left">
                            <span className="truncate block">{ep.title}</span>
                            {meta && <small className="truncate block">{meta}</small>}
                          </span>
                          <Play />
                        </button>
                      )
                    })}
                    {panel === '观看历史' && records.length > 0 && (
                      <button
                        className="hint mt-4"
                        onClick={() => update({ type: 'clearHistory' }).catch(report)}
                      >
                        清空历史
                      </button>
                    )}
                  </>
                )}
              </>
            )}
          </section>
        </div>
      )}
      {error && (
        <button className="toast" onClick={() => usePlayer.setState({ error: '' })}>
          {error}
          <X />
        </button>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
