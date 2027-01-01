import { useState } from 'react'
import { LoaderCircle, Play } from 'lucide-react'
import { playbackList, type Entry, type SearchResponse } from '../../shared/api'

export interface SearchModalProps {
  query: string
  found?: SearchResponse
  onPlay: (ep: Entry, list: Entry[]) => void
}

const ALL_SOURCES = '全部'

export function SearchModal({ query, found, onPlay }: SearchModalProps) {
  const [selection, setSelection] = useState<{
    result: SearchResponse | undefined
    source: string
  }>({ result: found, source: ALL_SOURCES })

  if (!found) {
    return (
      <div className="search-loading">
        <LoaderCircle className="animate-spin accent" />
        <span>正在搜索国内视频网站（爱奇艺、芒果TV、哔哩哔哩、央视网）…</span>
      </div>
    )
  }

  const counts = new Map<string, number>()
  for (const show of found.shows) {
    counts.set(show.source, (counts.get(show.source) ?? 0) + 1)
  }

  const activeSource =
    selection.result === found && counts.has(selection.source) ? selection.source : ALL_SOURCES

  const filters =
    counts.size >= 2
      ? [
          { name: ALL_SOURCES, count: found.shows.length },
          ...Array.from(counts, ([name, count]) => ({ name, count }))
        ]
      : []

  const visible =
    activeSource === ALL_SOURCES
      ? found.shows
      : found.shows.filter((show) => show.source === activeSource)

  return (
    <>
      {!found.shows.length ? (
        <p className="hint">未找到与“{query}”相关的视频。可换个片名重试，或直接粘贴视频链接。</p>
      ) : (
        <>
          {filters.length > 0 && (
            <div className="search-filters">
              {filters.map((item) => (
                <button
                  key={item.name}
                  className={'filter-pill' + (activeSource === item.name ? ' on' : '')}
                  onClick={() => setSelection({ result: found, source: item.name })}
                >
                  {item.name} <span>{item.count}</span>
                </button>
              ))}
            </div>
          )}
          <div className="show-list">
            {visible.map((show) => {
              const list = playbackList(show)
              const first = list[0]
              if (!first) return null
              const key = show.source + '\0' + first.url
              if (show.episodes.length === 1) {
                return (
                  <button
                    key={key}
                    className="record show-single"
                    title={show.title}
                    onClick={() => onPlay(first, list)}
                  >
                    <span className="truncate grow min-w-0">{show.title}</span>
                    <span className="source-tag">{show.source}</span>
                    <Play />
                  </button>
                )
              }
              return (
                <div key={key} className="show-card">
                  <div className="show-head">
                    <strong className="truncate">{show.title}</strong>
                    <span className="source-tag">{show.source}</span>
                    <span className="hint">可选 {list.length} 集</span>
                    <button className="show-play" onClick={() => onPlay(first, list)}>
                      <Play fill="currentColor" />
                      播放
                    </button>
                  </div>
                  <div className="ep-grid">
                    {show.episodes.map((ep, index) => (
                      <button
                        key={ep.url}
                        className="ep-chip record"
                        title={ep.title}
                        onClick={() => onPlay(list[index], list)}
                      >
                        <span className="truncate">{ep.title}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}
      {found.errors.length > 0 && (
        <div className="search-errors">
          {found.errors.map((err) => (
            <p className="hint" key={err}>
              {err}
            </p>
          ))}
        </div>
      )}
    </>
  )
}
