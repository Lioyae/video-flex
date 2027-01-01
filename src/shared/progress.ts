export type PlaybackProgress = {
  time: number
  duration?: number
  updatedAt: number
}

export type ProgressMap = Record<string, PlaybackProgress>

export function canonicalProgressKey(rawUrl: string): string {
  const input = rawUrl.trim()
  if (input.startsWith('sample:')) return input
  let u: URL
  try {
    u = new URL(input)
  } catch {
    return input
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, '')
  if (host === 'v.youku.com') {
    const vid = u.searchParams.get('vid') || u.pathname.match(/\/id_([A-Za-z0-9=]+)\.html/)?.[1]
    if (vid) return `youku:${vid}`
    const showId = u.searchParams.get('s')
    if (showId) return `youku-show:${showId}`
  }
  if (host === 'v.qq.com') {
    const coverVid = u.pathname.match(/\/x\/cover\/([a-z0-9]+)\/([a-z0-9]+)\.html/i)
    if (coverVid) return `qq:${coverVid[1]}:${coverVid[2]}`
    const cover = u.pathname.match(/\/x\/cover\/([a-z0-9]+)\.html/i)
    if (cover) return `qq-cover:${cover[1]}`
  }
  if (host === 'bilibili.com' || host === 'm.bilibili.com') {
    const ep = u.pathname.match(/\/bangumi\/play\/(ep\d+)/i)
    if (ep) return `bili:${ep[1].toLowerCase()}`
    const bv = u.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/)
    if (bv) {
      const p = u.searchParams.get('p')
      return p ? `bili:${bv[1]}:p${p}` : `bili:${bv[1]}`
    }
  }
  if (host === 'mgtv.com') {
    const mg = u.pathname.match(/\/b\/(\d+)\/(\d+)\.html/)
    if (mg) return `mgtv:${mg[1]}:${mg[2]}`
  }
  u.hash = ''
  return `${host}${u.pathname}`
}

export function canonicalShowKey(rawUrl: string, title?: string): string {
  const input = rawUrl.trim()
  if (input.startsWith('sample:')) return 'sample:shanhai'
  try {
    const u = new URL(input)
    const host = u.hostname.toLowerCase().replace(/^www\./, '')
    if (host === 'v.youku.com') {
      const s = u.searchParams.get('s')
      if (s) return `youku-show:${s}`
    }
    if (host === 'v.qq.com') {
      const cover = u.pathname.match(/\/x\/cover\/([a-z0-9]+)(?:\/|\.)/i)?.[1]
      if (cover) return `qq-cover:${cover}`
    }
    if (host === 'mgtv.com') {
      const cid = u.pathname.match(/\/b\/(\d+)\/\d+\.html/)?.[1]
      if (cid) return `mgtv-col:${cid}`
    }
  } catch {
    // Fall back to normalized title key.
  }
  const base = (title ?? '').split('·')[0].replace(/\s+/g, '').toLowerCase()
  return base ? `title:${base}` : canonicalProgressKey(input)
}
