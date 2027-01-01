import type { Entry } from './api'

const EXTRA_EP_RE =
  /(?:花絮|预告|彩蛋|专访|采访|片花|特辑|幕后|先导|概念片|看点|抢先看|加更版?|陪看|纯享|精剪|(?<![A-Za-z])(?:cut|MV|PV)(?![A-Za-z])|特报|访谈|解读|解说|番外花絮|围炉|拜年)/i

const MAX_EPISODES = 2000
const MAX_TENCENT_TABS = 40
const MAX_MGTV_PAGES = 20
const FETCH_CONCURRENCY = 4

export interface EpisodeHttpClient {
  getText(url: string): Promise<string>
  postJson(url: string, body: string, headers: Record<string, string>): Promise<string>
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  async function run() {
    while (next < items.length) {
      const idx = next++
      results[idx] = await worker(items[idx], idx)
    }
  }
  const count = Math.min(limit, items.length)
  await Promise.all(Array.from({ length: count }, () => run()))
  return results
}

function cleanEpTitle(showTitle: string | undefined, epLabel: string, extra?: string) {
  const label = epLabel.replace(/\s+/g, ' ').trim()
  const sub = extra?.replace(/\s+/g, ' ').trim()
  const numOnly = /^\d+$/.test(label) ? `第 ${label} 集` : label
  const body = sub && !numOnly.includes(sub) ? `${numOnly} ${sub}` : numOnly
  const prefix = showTitle?.trim()
  return (prefix && !body.startsWith(prefix) ? `${prefix} · ${body}` : body).slice(0, 256)
}

function dedupe(entries: Entry[]): Entry[] {
  const seen = new Set<string>()
  const out: Entry[] = []
  for (const e of entries) {
    if (!e.url || seen.has(e.url)) continue
    seen.add(e.url)
    out.push(e)
  }
  return out.slice(0, MAX_EPISODES)
}

async function fetchBili(url: URL, http: EpisodeHttpClient): Promise<Entry[]> {
  const epId = url.pathname.match(/\/bangumi\/play\/ep(\d+)/i)?.[1]
  if (!epId) return []
  const raw = await http.getText(`https://api.bilibili.com/pgc/view/web/season?ep_id=${epId}`)
  if (!raw) return []
  const json = JSON.parse(raw) as {
    code?: number
    result?: {
      title?: string
      episodes?: Array<{ ep_id?: number; title?: string; long_title?: string; link?: string }>
    }
  }
  if (json.code !== 0 || !json.result?.episodes?.length) return []
  const showTitle = json.result.title
  return dedupe(
    json.result.episodes
      .filter((ep) => ep.ep_id && !EXTRA_EP_RE.test(ep.title ?? ''))
      .map((ep) => ({
        url: ep.link || `https://www.bilibili.com/bangumi/play/ep${ep.ep_id}`,
        title: cleanEpTitle(showTitle, String(ep.title ?? ''), ep.long_title),
        episodeTitle: /^\d+$/.test(String(ep.title ?? ''))
          ? `第 ${ep.title} 集`
          : String(ep.title ?? '').trim()
      }))
  )
}

interface MgtvEpisodeItem {
  t1?: string
  t2?: string
  isIntact?: string
  url?: string
}

interface MgtvResponse {
  code?: number
  data?: {
    total_page?: number
    info?: { title?: string }
    list?: MgtvEpisodeItem[]
  }
}

function parseMgtvList(showTitle: string | undefined, list: MgtvEpisodeItem[] | undefined): Entry[] {
  return (list ?? [])
    .filter((ep) => ep.url && ep.isIntact === '1' && !EXTRA_EP_RE.test(ep.t1 ?? ''))
    .map((ep) => ({
      url: ep.url!.startsWith('http') ? ep.url! : `https://www.mgtv.com${ep.url}`,
      title: cleanEpTitle(showTitle, String(ep.t1 ?? ''), ep.t2),
      episodeTitle: /^\d+$/.test(String(ep.t1 ?? ''))
        ? `第 ${ep.t1} 集`
        : String(ep.t1 ?? '').trim()
    }))
}

async function fetchMgtv(url: URL, http: EpisodeHttpClient): Promise<Entry[]> {
  const cid = url.pathname.match(/\/b\/(\d+)\/\d+\.html/)?.[1]
  if (!cid) return []
  const pageUrl = (page: number) =>
    `https://pcweb.api.mgtv.com/episode/list?collection_id=${cid}&page=${page}&size=100&_support=10000000`
  const raw = await http.getText(pageUrl(1))
  if (!raw) return []
  const json = JSON.parse(raw) as MgtvResponse
  if (json.code !== 200 || !json.data?.list?.length) return []
  const showTitle = json.data.info?.title
  const first = parseMgtvList(showTitle, json.data.list)
  const totalPages = Math.min(MAX_MGTV_PAGES, Math.max(1, Number(json.data.total_page ?? 1) || 1))
  if (totalPages <= 1) return dedupe(first)
  const extraPageNums = Array.from({ length: totalPages - 1 }, (_, i) => i + 2)
  const rest = await mapWithConcurrency(extraPageNums, FETCH_CONCURRENCY, async (page) => {
    try {
      const text = await http.getText(pageUrl(page))
      if (!text) return []
      const parsed = JSON.parse(text) as MgtvResponse
      return parsed.code === 200 ? parseMgtvList(showTitle, parsed.data?.list) : []
    } catch {
      return []
    }
  })
  return dedupe([...first, ...rest.flat()])
}

const TENCENT_ENDPOINT =
  'https://pbaccess.video.qq.com/trpc.universal_backend_service.page_server_rpc.PageServer/GetPageData?video_appid=3000010&vplatform=2&vversion_name=8.2.96'
const TENCENT_HEADERS = { 'Content-Type': 'application/json', Referer: 'https://v.qq.com/' }

interface TencentModuleData {
  module_params?: {
    tabs?: string
  }
  item_data_lists?: {
    item_datas?: Array<{
      item_params?: { title?: string; vid?: string; is_trailer?: string; union_title?: string }
    }>
  }
}

interface TencentResponse {
  data?: {
    module_list_datas?: Array<{
      module_datas?: TencentModuleData[]
    }>
  }
}

interface TencentTab {
  selected?: boolean
  page_context?: string
}

function parseTencentModule(cid: string, mod: TencentModuleData | undefined): Entry[] {
  const items = mod?.item_data_lists?.item_datas ?? []
  return items
    .map((item) => item.item_params)
    .filter((p): p is NonNullable<typeof p> => !!p?.vid && p.is_trailer !== '1')
    .filter((p) => !EXTRA_EP_RE.test(p.title ?? ''))
    .map((p) => {
      const label = p.title || p.union_title || p.vid!
      return {
        url: `https://v.qq.com/x/cover/${cid}/${p.vid}.html`,
        title: cleanEpTitle(undefined, label),
        episodeTitle: /^\d+$/.test(label) ? `第 ${label} 集` : label
      }
    })
}

async function fetchTencentPage(
  pageParams: Record<string, string>,
  http: EpisodeHttpClient
): Promise<TencentModuleData | undefined> {
  const raw = await http.postJson(
    TENCENT_ENDPOINT,
    JSON.stringify({ page_params: pageParams, has_cache: 1 }),
    TENCENT_HEADERS
  )
  if (!raw) return undefined
  const json = JSON.parse(raw) as TencentResponse
  return json.data?.module_list_datas?.[0]?.module_datas?.[0]
}

async function fetchTencent(url: URL, http: EpisodeHttpClient): Promise<Entry[]> {
  const cid = url.pathname.match(/\/x\/cover\/([a-z0-9]+)(?:\/|\.)/i)?.[1]
  if (!cid) return []
  const firstMod = await fetchTencentPage(
    {
      req_from: 'web_vsite',
      page_id: 'vsite_episode_list',
      page_type: 'detail_operation',
      id_type: '1',
      cid,
      page_num: '',
      page_size: '100',
      detail_page_type: '1'
    },
    http
  )
  if (!firstMod) return []
  const firstEntries = parseTencentModule(cid, firstMod)
  let tabs: TencentTab[] = []
  if (typeof firstMod.module_params?.tabs === 'string' && firstMod.module_params.tabs.startsWith('[')) {
    try {
      const parsed = JSON.parse(firstMod.module_params.tabs)
      if (Array.isArray(parsed)) tabs = parsed.slice(0, MAX_TENCENT_TABS)
    } catch {
      tabs = []
    }
  }
  if (tabs.length <= 1) return dedupe(firstEntries)

  const selectedIndex = Math.max(
    0,
    tabs.findIndex((t) => t.selected)
  )
  const slots: Entry[][] = Array.from({ length: tabs.length }, () => [])
  slots[selectedIndex] = firstEntries

  const pending = tabs
    .map((tab, index) => ({ tab, index }))
    .filter(({ tab, index }) => index !== selectedIndex && typeof tab.page_context === 'string' && tab.page_context.length > 0)

  await mapWithConcurrency(pending, FETCH_CONCURRENCY, async ({ tab, index }) => {
    try {
      const params = Object.fromEntries(new URLSearchParams(tab.page_context))
      params.page_id = 'vsite_episode_list'
      params.page_type = 'detail_operation'
      params.req_from = params.req_from || 'web_vsite'
      params.id_type = params.id_type || '1'
      params.cid = params.cid || cid
      params.detail_page_type = params.detail_page_type || '1'
      const mod = await fetchTencentPage(params, http)
      slots[index] = parseTencentModule(cid, mod)
    } catch {
      slots[index] = []
    }
  })

  return dedupe(slots.flat())
}

async function fetchYouku(url: URL, http: EpisodeHttpClient): Promise<Entry[]> {
  const showId = url.searchParams.get('s')
  const vid = url.searchParams.get('vid') || url.pathname.match(/\/id_([A-Za-z0-9=]+)\.html/)?.[1]
  const pageUrl = showId
    ? `https://v.youku.com/video?s=${encodeURIComponent(showId)}`
    : vid
      ? `https://v.youku.com/v_show/id_${encodeURIComponent(vid)}.html`
      : ''
  if (!pageUrl) return []
  const html = await http.getText(pageUrl)
  const match =
    html.match(/__INITIAL_DATA__\s*=\s*(\{[\s\S]*?\});\s*<\/script>/) ||
    html.match(/__INITIAL_DATA__\s*=\s*(\{[\s\S]*?\});/)
  if (!match) return []
  const data = JSON.parse(match[1]) as {
    moduleList?: Array<{
      components?: Array<{
        type?: number
        itemList?: Array<{
          title?: string
          videoType?: string
          action_value?: string
          episodeInfo?: { isZp?: boolean }
          action?: { value?: string; extra?: { showId?: string } }
        }>
      }>
    }>
  }
  const components = data.moduleList?.[0]?.components ?? []
  const anthology = components.find((c) => c.type === 10013 && Array.isArray(c.itemList))
  if (!anthology?.itemList?.length) return []
  return dedupe(
    anthology.itemList
      .filter((item) => {
        const id = item.action_value || item.action?.value
        if (!id || !/^X[A-Za-z0-9=]+$/.test(id)) return false
        return item.episodeInfo?.isZp === true || item.videoType === '正片'
      })
      .map((item) => {
        const id = (item.action_value || item.action?.value)!
        const sid = item.action?.extra?.showId || showId
        const epUrl = sid
          ? `https://v.youku.com/v_show/id_${id}.html?s=${encodeURIComponent(sid)}`
          : `https://v.youku.com/v_show/id_${id}.html`
        const title = String(item.title ?? id).trim()
        return {
          url: epUrl,
          title: cleanEpTitle(undefined, title),
          episodeTitle: title.match(/^第\s*\d+\s*集/)?.[0] || title
        }
      })
      .filter((ep) => !EXTRA_EP_RE.test(ep.title))
  )
}

export async function fetchPlatformEpisodes(
  rawUrl: string,
  http: EpisodeHttpClient
): Promise<Entry[]> {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return []
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return []
  const host = parsed.hostname.toLowerCase()
  try {
    if (host.endsWith('bilibili.com')) return await fetchBili(parsed, http)
    if (host.endsWith('mgtv.com')) return await fetchMgtv(parsed, http)
    if (host.endsWith('v.qq.com')) return await fetchTencent(parsed, http)
    if (host.endsWith('youku.com')) return await fetchYouku(parsed, http)
  } catch {
    return []
  }
  return []
}
