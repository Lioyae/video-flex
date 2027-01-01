export interface TrendingItem {
  title: string
  source: string
  cover?: string
  banner?: string
  subtitle?: string
}

export interface Trending {
  titles: string[]
  sources: string[]
  snapshot: boolean
  items?: TrendingItem[]
}

export const savedTrending: Trending = {
  titles: [
    '心诉',
    '芳名三九',
    '我们生活在南京',
    '古乐风华录',
    '云初令',
    '新聊斋',
    '紫色大丽花',
    '今天是太阳雨'
  ],
  sources: ['爱奇艺', '腾讯视频', '优酷', '芒果TV'],
  snapshot: true
}

function cleanTitle(raw: string) {
  const title = raw.replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
  return title && title.length <= 30 && !/[<>\\/:]|预约/.test(title) ? title : ''
}

function safeImageUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  let url = raw.replace(/&amp;/g, '&').trim()
  if (url.startsWith('//')) url = 'https:' + url
  if (!/^https:\/\//i.test(url)) return undefined
  return url
}

const sources = [
  {
    name: '爱奇艺',
    url: 'https://www.iqiyi.com/ranks1/2/0',
    extract(text: string): TrendingItem[] {
      const out: TrendingItem[] = []
      const pattern = /<div\b(?=[^>]*\bclass="rvi__tit1")(?=[^>]*\btitle="([^"]+)")[^>]*>/gi
      for (const match of text.matchAll(pattern)) {
        const title = cleanTitle(match[1] ?? '')
        if (!title) continue
        const before = text.slice(Math.max(0, (match.index ?? 0) - 1800), match.index ?? 0)
        const imgs = [...before.matchAll(/<img\b[^>]*\bsrc="((?:https?:)?\/\/[^"]*iqiyipic\.com\/image\/[^"]+)"/gi)]
        const cover = safeImageUrl(imgs.at(-1)?.[1])
        out.push({ title, source: '爱奇艺', cover })
      }
      return out
    }
  },
  {
    name: '腾讯视频',
    url: 'https://v.qq.com/channel/tv',
    extract(text: string): TrendingItem[] {
      const out: TrendingItem[] = []
      const pattern = /mzTitle:"([^"]{1,100})"(?:(?!mzTitle:)[\s\S]){0,320}?btnText:"立即播放"/g
      for (const match of text.matchAll(pattern)) {
        const title = cleanTitle(match[1] ?? '')
        if (!title) continue
        const before = text.slice(Math.max(0, (match.index ?? 0) - 1400), match.index ?? 0)
        const coverPic = [...before.matchAll(/coverPic:"(https:\/\/[^"]+)"/g)].at(-1)?.[1]
        const vertPic = [...before.matchAll(/previewVerticalPic:"(https:\/\/[^"]+)"/g)].at(-1)?.[1]
        const reason = [...before.matchAll(/recNormalReason:"([^"]{1,60})"/g)].at(-1)?.[1]
        out.push({
          title,
          source: '腾讯视频',
          cover: safeImageUrl(vertPic || coverPic),
          banner: safeImageUrl(coverPic),
          subtitle: reason?.trim() || undefined
        })
      }
      return out
    }
  },
  {
    name: '优酷',
    url: 'https://www.youku.com/ku/webtv',
    extract(text: string): TrendingItem[] {
      const out: TrendingItem[] = []
      const pattern =
        /<a\b[^>]*class="swiper_a_\d+[^"]*"[^>]*aria-label="([^"]+)"[^>]*>[\s\S]{0,400}?<img\b[^>]*src="([^"]+)"/gi
      for (const match of text.matchAll(pattern)) {
        const label = match[1].replace(/&amp;/g, '&').trim()
        if (!label || /^广告(?:\s|$)|预约/.test(label)) continue
        const subMatch = label.match(/(?:更新至\d+集|限免\d+集|\d+集全)/)
        const stripped = label
          .replace(/^(?:独播|VIP|限免中|首播|热播|新上线|限时免费)\s+/i, '')
          .replace(/^(?:更新至\d+集|限免\d+集|\d+集全)\s+/i, '')
        const title = cleanTitle(stripped)
        if (!title) continue
        const img = safeImageUrl(match[2])
        out.push({
          title,
          source: '优酷',
          cover: img,
          banner: img,
          subtitle: subMatch?.[0]
        })
      }
      return out
    }
  },
  {
    name: '芒果TV',
    url: 'https://pianku.api.mgtv.com/rider/list/pcweb/v3?platform=pcweb&channelId=2&pn=1&pc=10&hudong=1&_support=10000000&kind=a1&area=a1&year=all&chargeInfo=a1&sort=c2',
    extract(text: string): TrendingItem[] {
      try {
        const json = JSON.parse(text) as {
          data?: { hitDocs?: Array<{ title?: unknown; img?: unknown; updateInfo?: unknown }> }
        }
        const out: TrendingItem[] = []
        for (const item of json.data?.hitDocs ?? []) {
          if (typeof item.title !== 'string') continue
          const title = cleanTitle(item.title)
          if (!title) continue
          out.push({
            title,
            source: '芒果TV',
            cover: safeImageUrl(typeof item.img === 'string' ? item.img : undefined),
            subtitle: typeof item.updateInfo === 'string' ? item.updateInfo.trim() : undefined
          })
        }
        return out
      } catch {
        return []
      }
    }
  }
]

const PER_SOURCE = 3

async function fetchTrending(read: (url: string) => Promise<string>): Promise<Trending> {
  const entries = await Promise.all(
    sources.map(async (source) => {
      const body = await read(source.url).catch(() => '')
      const byTitle = new Map<string, TrendingItem>()
      for (const item of source.extract(body)) {
        if (byTitle.has(item.title)) continue
        byTitle.set(item.title, item)
        if (byTitle.size === PER_SOURCE) break
      }
      return { source: source.name, items: [...byTitle.values()] }
    })
  )
  const items: TrendingItem[] = []
  const seen = new Set<string>()
  for (let i = 0; i < PER_SOURCE; i++) {
    for (const entry of entries) {
      const item = entry.items[i]
      if (!item || seen.has(item.title)) continue
      seen.add(item.title)
      items.push(item)
    }
  }
  const live = entries.filter((e) => e.items.length).map((e) => e.source)
  return items.length
    ? { titles: items.map((x) => x.title), items, sources: live, snapshot: false }
    : savedTrending
}

export function createTrendingLoader(read: (url: string) => Promise<string>) {
  let pending: Promise<Trending> | undefined
  let expires = 0
  return () => {
    if (!pending || Date.now() >= expires) {
      expires = Date.now() + 3600_000
      pending = fetchTrending(read).then((data) => {
        if (data.snapshot) expires = Date.now() + 60_000
        return data
      })
    }
    return pending
  }
}
