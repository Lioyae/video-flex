import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Line } from '../shared/types'
import type { Operation, Config, Entry } from '../shared/api'
import { episodes } from '../shared/api'

export function isHttp(value: string) {
  if (!/^https?:\/\//i.test(value) || /[\s\\]/.test(value)) return false
  try {
    const u = new URL(value)
    return !!u.hostname && !u.username && !u.password
  } catch {
    return false
  }
}

const address = z.string().trim().max(8192)
export const target = address.refine(
  (s) => isHttp(s) || episodes.some((ep) => ep.url === s),
  '请输入有效的视频链接'
)
const label = z.string().trim().min(1).max(256)
const fields = z.object({
  name: label,
  prefix: address.refine(isHttp, '线路必须是 HTTP(S) 地址'),
  note: z.string().trim().max(500).default(''),
  enabled: z.boolean().default(true)
})
const count = z.number().int().nonnegative().default(0)
const imported = fields
  .extend({ attempts: count, successes: count, totalMs: count })
  .refine((l) => l.successes <= l.attempts, '成功次数不能大于探测次数')
const id = z.string().uuid()
const entry = z.object({
  url: target,
  title: label,
  cover: z
    .string()
    .trim()
    .max(2048)
    .refine((s) => /^https?:\/\//i.test(s), '封面链接无效')
    .optional(),
  showKey: z.string().trim().max(256).optional(),
  episodeTitle: z.string().trim().max(128).optional(),
  lastLineId: z.string().trim().max(128).optional(),
  lastSubLineId: z.string().trim().max(128).optional(),
  lastSubLineName: z.string().trim().max(64).optional()
})
const domain = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(
    /^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)*[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/,
    '黑名单每行填写一个域名'
  )
export const operation = z.discriminatedUnion('type', [
  z.object({ type: z.literal('save'), line: fields, id: id.optional() }),
  z.object({ type: z.literal('move'), id, offset: z.union([z.literal(-1), z.literal(1)]) }),
  z.object({ type: z.literal('remove'), id }),
  z.object({ type: z.literal('import'), text: z.string().max(1_000_000) }),
  z.object({
    type: z.literal('policy'),
    policy: z.object({ blocked: z.array(domain).max(500), noReferer: z.boolean() })
  }),
  z.object({ type: z.literal('favorite'), entry }),
  z.object({ type: z.literal('watch'), entry }),
  z.object({
    type: z.literal('progress'),
    key: z.string().trim().min(1).max(512),
    value: z
      .object({
        time: z.number().finite().nonnegative(),
        duration: z.number().finite().positive().optional(),
        updatedAt: z.number().finite().nonnegative()
      })
      .nullable()
  }),
  z.object({ type: z.literal('clearHistory') })
])

export function parseLines(input: string): Line[] {
  const text = input.trim()
  let rows: unknown[] = []
  if (/^[\[{]/.test(text)) {
    const data = JSON.parse(text)
    rows = z.array(z.unknown()).parse(Array.isArray(data) ? data : data?.lines)
  } else {
    let previous = ''
    for (const raw of text.split(/\r?\n/)) {
      const row = raw.trim()
      if (!row) continue
      const match = /https?:\/\/\S+/i.exec(row)
      if (!match) {
        previous = row === '解析接口地址' ? '' : row
        continue
      }
      const prefix = match[0].replace(/[\p{Script=Han}，。；！？、）】]+$/u, '')
      const description = row.slice(0, match.index).replace(/[\s：:|,，]+$/, '') || previous
      previous = ''
      if (!isHttp(prefix)) continue
      const parts = /^(.+?)[（(](.*)[）)]$/.exec(description)
      rows.push({
        name: parts?.[1] || description || new URL(prefix).hostname,
        note: parts?.[2] || '',
        prefix
      })
    }
  }
  if (!rows.length) throw Error('未找到有效线路')
  const unique = new Map<string, Line>()
  for (const row of rows) {
    const line = imported.parse(
      typeof row === 'string' ? { prefix: row, name: new URL(row).hostname } : row
    )
    if (!unique.has(line.prefix)) unique.set(line.prefix, { ...line, id: randomUUID() })
  }
  return [...unique.values()]
}

export function resolvePrefix(prefix: string, url: string) {
  if (prefix.includes('{url}')) return prefix.replaceAll('{url}', encodeURIComponent(url))
  if (prefix.includes('{raw}')) return prefix.replaceAll('{raw}', () => url)
  return prefix + url
}

export function updateConfig(config: Config, op: Operation) {
  const lines = config.lines
  switch (op.type) {
    case 'save': {
      if (lines.some((l) => l.id !== op.id && l.prefix === op.line.prefix))
        throw Error('该线路已存在')
      const old = lines.find((l) => l.id === op.id)
      if (op.id && !old) throw Error('线路不存在')
      const stats = { attempts: 0, successes: 0, totalMs: 0 }
      if (old) Object.assign(old, old.prefix === op.line.prefix ? {} : stats, op.line)
      else lines.push({ ...op.line, id: randomUUID(), ...stats })
      break
    }
    case 'import': {
      const known = new Set(lines.map((l) => l.prefix))
      lines.push(...parseLines(op.text).filter((l) => !known.has(l.prefix)))
      break
    }
    case 'remove':
      config.lines = lines.filter((l) => l.id !== op.id)
      break
    case 'move': {
      const i = lines.findIndex((l) => l.id === op.id),
        j = i + op.offset
      if (lines[i] && lines[j]) [lines[i], lines[j]] = [lines[j], lines[i]]
      break
    }
    case 'policy':
      config.policy = op.policy
      break
    case 'watch': {
      const prev = config.history.find(
        (h) => (op.entry.showKey && h.showKey === op.entry.showKey) || h.url === op.entry.url
      )
      const merged: Entry = { url: op.entry.url, title: op.entry.title }
      const cover = op.entry.cover ?? prev?.cover
      const showKey = op.entry.showKey ?? prev?.showKey
      const episodeTitle = op.entry.episodeTitle ?? prev?.episodeTitle
      const lastLineId = op.entry.lastLineId ?? prev?.lastLineId
      const sameLine = !op.entry.lastLineId || !prev?.lastLineId || op.entry.lastLineId === prev.lastLineId
      const lastSubLineId = op.entry.lastSubLineId ?? (sameLine ? prev?.lastSubLineId : undefined)
      const lastSubLineName = op.entry.lastSubLineName ?? (sameLine ? prev?.lastSubLineName : undefined)
      if (cover) merged.cover = cover
      if (showKey) merged.showKey = showKey
      if (episodeTitle) merged.episodeTitle = episodeTitle
      if (lastLineId) merged.lastLineId = lastLineId
      if (lastSubLineId) merged.lastSubLineId = lastSubLineId
      if (lastSubLineName) merged.lastSubLineName = lastSubLineName
      config.history = [
        merged,
        ...config.history.filter(
          (h) => h.url !== op.entry.url && !(merged.showKey && h.showKey === merged.showKey)
        )
      ].slice(0, 100)
      break
    }
    case 'favorite': {
      const remaining = config.favorites.filter((h) => h.url !== op.entry.url)
      config.favorites =
        remaining.length === config.favorites.length ? [op.entry, ...remaining] : remaining
      break
    }
    case 'progress': {
      const next = { ...(config.progress ?? {}) }
      if (!op.value) delete next[op.key]
      else next[op.key] = op.value
      const entries = Object.entries(next).sort((a, b) => b[1].updatedAt - a[1].updatedAt)
      config.progress = Object.fromEntries(entries.slice(0, 200))
      break
    }
    case 'clearHistory':
      config.history = []
  }
  if (config.lines.length > 200) throw Error('最多保存 200 条线路')
  return config
}
