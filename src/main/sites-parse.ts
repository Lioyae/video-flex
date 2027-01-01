import type { Entry, Show } from '../shared/api'

export interface RawEpisode {
  label: string
  href: string
}

export interface RawCard {
  title: string
  href?: string
  cover?: string
  episodes?: RawEpisode[]
}

function safeCoverUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  let url = raw.trim()
  if (url.startsWith('//')) url = 'https:' + url
  if (!/^https?:\/\//i.test(url) || url.length > 2048) return undefined
  return url.replace(/^http:\/\//i, 'https://')
}

interface RedirectRule {
  matchHost: (host: string) => boolean
  pathname: string
  param: string
}

interface VideoDomainRule {
  matchHost: (host: string) => boolean
  pathPatterns: RegExp[]
  stripTrailingSlash?: boolean
}

const MAX_REDIRECT_DEPTH = 3
const MAX_EPISODES_PER_SHOW = 60
const MAX_TITLE_LENGTH = 120

function hostMatches(host: string, domain: string): boolean {
  return host === domain || host.endsWith('.' + domain)
}

function hostIn(host: string, allowed: readonly string[]): boolean {
  return allowed.includes(host)
}

const REDIRECT_RULES: readonly RedirectRule[] = [
  {
    matchHost: (h) => hostMatches(h, 'iqiyi.com'),
    pathname: '/common/redirect.html',
    param: 'url'
  },
  {
    matchHost: (h) => h === 'search.cctv.com',
    pathname: '/link_p.php',
    param: 'targetpage'
  }
]

const VIDEO_DOMAIN_RULES: readonly VideoDomainRule[] = [
  {
    matchHost: (h) => hostMatches(h, 'iqiyi.com'),
    pathPatterns: [/^\/v_[\w-]+\.html$/i]
  },
  {
    matchHost: (h) => hostMatches(h, 'mgtv.com'),
    pathPatterns: [/^\/b\/\d+\/\d+\.html$/i]
  },
  {
    matchHost: (h) => hostIn(h, ['v.qq.com', 'm.v.qq.com']),
    pathPatterns: [/^\/x\/(?:cover|page)\/[\w/-]+(?:\.html)?$/i]
  },
  {
    matchHost: (h) => hostMatches(h, 'bilibili.com'),
    pathPatterns: [/^\/video\/BV[\w]+\/?$/i, /^\/bangumi\/play\/(?:ep|ss)\d+\/?$/i],
    stripTrailingSlash: true
  },
  {
    matchHost: (h) => h === 'v.youku.com',
    pathPatterns: [/^\/v_show\/id_[\w=]+\.html$/i]
  },
  {
    matchHost: (h) => hostIn(h, ['tv.cctv.com', 'v.cctv.com', 'edu.cctv.com']),
    pathPatterns: [/^\/\d{4}\/\d{2}\/\d{2}\/[\w-]+\.shtml$/i]
  },
  {
    matchHost: (h) => hostIn(h, ['tv.sohu.com', 'film.sohu.com']),
    pathPatterns: [/^\/v\/[\w=-]+\.html$/i, /^\/\d{8}\/n\d+\.shtml$/i]
  }
]

const SOURCE_DOMAINS: readonly [domain: string, label: string][] = [
  ['qq.com', '腾讯视频'],
  ['iqiyi.com', '爱奇艺'],
  ['mgtv.com', '芒果TV'],
  ['bilibili.com', '哔哩哔哩'],
  ['cctv.com', '央视网'],
  ['youku.com', '优酷'],
  ['sohu.com', '搜狐视频']
]

function safeParseUrl(raw: string): URL | null {
  try {
    return new URL(raw)
  } catch {
    return null
  }
}

export function unwrapVideoUrl(raw: string, depth = 0): string | null {
  if (depth > MAX_REDIRECT_DEPTH) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const candidate = trimmed.startsWith('//') ? 'https:' + trimmed : trimmed
  const parsed = safeParseUrl(candidate)
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) return null
  if (!parsed.hostname || parsed.username || parsed.password) return null

  const host = parsed.hostname.toLowerCase().replace(/\.$/, '')

  for (const redirect of REDIRECT_RULES) {
    if (redirect.matchHost(host) && parsed.pathname === redirect.pathname) {
      const target = parsed.searchParams.get(redirect.param)
      return target ? unwrapVideoUrl(target, depth + 1) : null
    }
  }

  const rule = VIDEO_DOMAIN_RULES.find(
    (entry) => entry.matchHost(host) && entry.pathPatterns.some((re) => re.test(parsed.pathname))
  )
  if (!rule) return null

  parsed.protocol = 'https:'
  parsed.search = ''
  parsed.hash = ''
  if (rule.stripTrailingSlash && parsed.pathname.length > 1) {
    parsed.pathname = parsed.pathname.replace(/\/+$/, '')
  }
  return parsed.toString()
}

export function sourceFromUrl(url: string, fallback: string): string {
  const parsed = safeParseUrl(url)
  if (!parsed || !parsed.hostname) return fallback
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '')
  const matched = SOURCE_DOMAINS.find(([domain]) => hostMatches(host, domain))
  return matched ? matched[1] : fallback
}

const BADGE_WORD = '(?:VIP|会员|限免|付费|预告|独播|超前|新)'
const STANDALONE_BADGE = new RegExp(`(^|\\s)${BADGE_WORD}(?=\\s|$)`, 'gi')
const DIGIT_ATTACHED_BADGE = new RegExp(
  `(?<=\\d)${BADGE_WORD}+(?=$|\\s)|(?<=^|\\s)${BADGE_WORD}+(?=\\d)`,
  'gi'
)
const TRAILING_LONG_BADGE = /(?:VIP|会员|限免|付费|预告|独播|超前)$/i

export function formatEpisodeLabel(rawLabel: string, fallbackTitle: string): string {
  let text = rawLabel.replace(/\s+/g, ' ').trim()
  let previous = ''
  while (text !== previous) {
    previous = text
    text = text
      .replace(STANDALONE_BADGE, '$1')
      .replace(DIGIT_ATTACHED_BADGE, '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(TRAILING_LONG_BADGE, '')
      .trim()
  }
  if (/^0*[1-9]\d*$/.test(text)) {
    return '第 ' + Number(text) + ' 集'
  }
  return text || fallbackTitle
}

const CCTV_TIMESTAMP = /\s+\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}$/

export function cleanShowTitle(raw: string): string {
  const collapsed = raw.replace(/\s+/g, ' ').trim().replace(CCTV_TIMESTAMP, '').trim()
  return collapsed.slice(0, MAX_TITLE_LENGTH).trim()
}

function normalizeTitleKey(title: string): string {
  return title.toLowerCase().replace(/\.{2,}|…+|·{2,}|\s+/g, '')
}

function isTruncatedTitle(title: string): boolean {
  return /(?:\.{2,}|…)$/.test(title.trim())
}

function isBetterShow(candidate: Show, existing: Show): boolean {
  if (candidate.episodes.length !== existing.episodes.length) {
    return candidate.episodes.length > existing.episodes.length
  }
  const candTruncated = isTruncatedTitle(candidate.title)
  const existTruncated = isTruncatedTitle(existing.title)
  if (candTruncated !== existTruncated) return !candTruncated
  return candidate.title.length > existing.title.length
}

function qqCoverId(url: string): string | null {
  const parsed = safeParseUrl(url)
  if (!parsed) return null
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '')
  if (!hostIn(host, ['v.qq.com', 'm.v.qq.com'])) return null
  const match = /^\/x\/cover\/([\w-]+)(?:\/|\.html|$)/i.exec(parsed.pathname)
  return match ? match[1].toLowerCase() : null
}

const NEWS_TAG_EXACT =
  /^\[(?:新闻直播间|朝闻天下|中国新闻|中国电影报道|今日环球|午夜新闻|新闻联播|焦点访谈|CBA|共同关注|东方时空|新闻周刊|环球视线|财经频道)\]/i
const NEWS_TAG_GENERIC = /^\[[^\]]{1,24}\]/
const DATED_COLUMN_CLIP_RE = /^《[^》]{1,20}》\s+\d{8}\b/
const EXTRA_SHOW_TITLE_RE =
  /(?:花絮|预告|片花|特辑|幕后|彩蛋|专访|采访|先导片?|概念片|围炉|陪看|拜年礼|首展|主视觉|拍摄艰辛|搬上荧屏|剧版.*很成功|解读|解说|混剪|速看版?|精剪|纯享|原声带|OST|直播\s*合集|一口气看完|观影团|超前观影|放映礼|见面会|发布会|反应|reaction|二创|歌曲《|演唱[：:]|表演[：:]|MV(?![A-Za-z]))/i
const EXTRA_EPISODE_LABEL_RE =
  /(?:花絮|预告|彩蛋|专访|采访|片花|特辑|幕后|先导|概念片|看点|抢先看|加更版?|陪看|纯享|精剪|(?<![A-Za-z])(?:cut|MV|PV)(?![A-Za-z])|特报|访谈|解读|解说|番外花絮|围炉|拜年)/i

export function isExtraShowTitle(title: string): boolean {
  const trimmed = title.trim()
  if (!trimmed) return false
  return (
    NEWS_TAG_EXACT.test(trimmed) ||
    NEWS_TAG_GENERIC.test(trimmed) ||
    DATED_COLUMN_CLIP_RE.test(trimmed) ||
    EXTRA_SHOW_TITLE_RE.test(trimmed)
  )
}

export function isExtraEpisodeLabel(rawLabel: string): boolean {
  const trimmed = rawLabel.replace(/\s+/g, ' ').trim()
  if (!trimmed) return false
  return EXTRA_EPISODE_LABEL_RE.test(trimmed)
}

export function normalizeCards(cards: RawCard[], defaultSource: string, maxShows = 10): Show[] {
  const deduped: Show[] = []
  const byUrl = new Map<string, number>()
  const byTitle = new Map<string, number>()

  for (const card of cards) {
    const title = cleanShowTitle(card.title)
    if (!title || isExtraShowTitle(title)) continue

    const rawEpisodes = card.episodes ?? []
    const episodes: Entry[] = []
    const seenUrls = new Set<string>()
    for (const ep of rawEpisodes) {
      if (isExtraEpisodeLabel(ep.label)) continue
      const url = unwrapVideoUrl(ep.href)
      if (!url || seenUrls.has(url)) continue
      seenUrls.add(url)
      episodes.push({ url, title: formatEpisodeLabel(ep.label, title) })
      if (episodes.length >= MAX_EPISODES_PER_SHOW) break
    }

    if (episodes.length === 0 && rawEpisodes.length === 0 && card.href) {
      const url = unwrapVideoUrl(card.href)
      if (url) episodes.push({ url, title })
    }
    if (episodes.length === 0) continue

    const source = sourceFromUrl(episodes[0].url, defaultSource)
    const cover = safeCoverUrl(card.cover)
    const show: Show = cover ? { title, source, episodes, cover } : { title, source, episodes }
    const urlKey = episodes[0].url
    const titleKey = normalizeTitleKey(title)
    const scopedTitleKey = titleKey ? source + '\0' + titleKey : ''

    const existingIndex =
      byUrl.get(urlKey) ?? (scopedTitleKey ? byTitle.get(scopedTitleKey) : undefined)

    if (existingIndex !== undefined) {
      const prev = deduped[existingIndex]
      if (isBetterShow(show, prev)) {
        deduped[existingIndex] = show.cover || !prev.cover ? show : { ...show, cover: prev.cover }
      } else if (!prev.cover && show.cover) {
        deduped[existingIndex] = { ...prev, cover: show.cover }
      }
      byUrl.set(urlKey, existingIndex)
      if (scopedTitleKey) byTitle.set(scopedTitleKey, existingIndex)
    } else {
      const index = deduped.length
      deduped.push(show)
      byUrl.set(urlKey, index)
      if (scopedTitleKey) byTitle.set(scopedTitleKey, index)
    }
  }

  return deduped.slice(0, maxShows)
}

export function mergeShows(shows: Show[]): Show[] {
  const merged: Show[] = []
  const byUrl = new Map<string, number>()
  const byCover = new Map<string, number>()

  for (const show of shows) {
    const firstUrl = show.episodes[0]?.url
    if (!firstUrl) {
      merged.push(show)
      continue
    }

    const canonicalUrl = unwrapVideoUrl(firstUrl) ?? firstUrl
    const coverId = qqCoverId(canonicalUrl)
    const titleKey = normalizeTitleKey(show.title)
    const coverKey = coverId && titleKey ? `${show.source}\0${titleKey}\0${coverId}` : ''

    const existingIndex = byUrl.get(canonicalUrl) ?? (coverKey ? byCover.get(coverKey) : undefined)

    if (existingIndex !== undefined) {
      const prev = merged[existingIndex]
      if (isBetterShow(show, prev)) {
        merged[existingIndex] = show.cover || !prev.cover ? show : { ...show, cover: prev.cover }
      } else if (!prev.cover && show.cover) {
        merged[existingIndex] = { ...prev, cover: show.cover }
      }
      byUrl.set(canonicalUrl, existingIndex)
      if (coverKey) byCover.set(coverKey, existingIndex)
    } else {
      const index = merged.length
      merged.push(show)
      byUrl.set(canonicalUrl, index)
      if (coverKey) byCover.set(coverKey, index)
    }
  }

  return merged
}
