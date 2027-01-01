import type { Trending } from './trending'
import type { Line, Candidate, Policy, Progress } from './types'
import type { PlaybackProgress, ProgressMap } from './progress'

export type Entry = {
  url: string
  title: string
  cover?: string
  showKey?: string
  episodeTitle?: string
  lastLineId?: string
  lastSubLineId?: string
  lastSubLineName?: string
}
export type VideoMetrics = { width: number; height: number; frames: number }
export type PlayerSnapshot = {
  width: number
  height: number
  frames: number
  current: number
  duration: number
  paused: boolean
  volume: number
  muted: boolean
  rate: number
  hasDanmaku: boolean
  danmakuOn: boolean
  canPip: boolean
  hasVideo: boolean
}
export type PlayerAction =
  | { type: 'togglePlay' }
  | { type: 'seek'; time: number }
  | { type: 'seekBy'; delta: number }
  | { type: 'volume'; value: number }
  | { type: 'toggleMute' }
  | { type: 'rate'; value: number }
  | { type: 'toggleDanmaku'; on?: boolean }
  | { type: 'pip' }
export type PlayerActionResult = { ok: boolean; reason?: 'unsupported' | 'unavailable'; value?: boolean }
export type Show = { title: string; source: string; episodes: Entry[]; cover?: string }
export type SearchResponse = { shows: Show[]; errors: string[] }
export function playbackList(show: Show): Entry[] {
  if (show.source === '本地样片') return show.episodes
  return show.episodes.map(({ url, title, cover }) => ({
    url,
    title: (title.startsWith(show.title) ? title : show.title + ' · ' + title).slice(0, 256),
    ...(cover || show.cover ? { cover: cover || show.cover } : {})
  }))
}
export type Config = {
  lines: Line[]
  policy: Policy
  history: Entry[]
  favorites: Entry[]
  progress?: ProgressMap
}
export type Operation =
  | { type: 'save'; line: Pick<Line, 'name' | 'prefix' | 'note' | 'enabled'>; id?: string }
  | { type: 'move'; id: string; offset: 1 | -1 }
  | { type: 'remove'; id: string }
  | { type: 'import'; text: string }
  | { type: 'policy'; policy: Policy }
  | { type: 'favorite' | 'watch'; entry: Entry }
  | { type: 'progress'; key: string; value: PlaybackProgress | null }
  | { type: 'clearHistory' }

export interface Api {
  read(): Promise<Config>
  update(op: Operation): Promise<Config>
  search(q: string): Promise<SearchResponse>
  trending(): Promise<Trending>
  episodes(url: string): Promise<Entry[]>
  cancelSearch(): Promise<void>
  prepare(url: string): Promise<Candidate[]>
  start(run: string, url: string): Promise<Line[]>
  cancel(): Promise<void>
  videoMetrics(): Promise<VideoMetrics | null>
  playerSnapshot(): Promise<PlayerSnapshot | null>
  playerAction(action: PlayerAction): Promise<PlayerActionResult>
  setFullscreen(fullscreen: boolean): Promise<void>
  onProgress(handler: (update: Progress) => void): () => void
  onFullscreen(handler: (fullscreen: boolean) => void): () => void
}

export const episodes: Entry[] = ['落日回声', '蓝调时刻', '星海入夜'].map((title, i) => ({
  title,
  url: 'sample:' + i
}))
