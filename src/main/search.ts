import { episodes, type Show, type SearchResponse } from '../shared/api'
import { mergeShows } from './sites-parse'

export interface SearchAdapter {
  name: string
  search(query: string, signal: AbortSignal): Promise<Show[]>
}

export const localAdapter: SearchAdapter = {
  name: '本地样片',
  async search(query) {
    const title = '山海之间'
    if (
      [title, '本地样片', '示例', '风景', '山水', ...episodes.map((e) => e.title)].some((s) =>
        s.includes(query)
      )
    )
      return [{ title, source: this.name, episodes }]
    return []
  }
}

const adapters: SearchAdapter[] = [localAdapter]

export async function search(
  query: string,
  sources = adapters,
  timeout = 10000,
  signal?: AbortSignal
): Promise<SearchResponse> {
  if (signal?.aborted) return { shows: [], errors: [] }

  const results = await Promise.allSettled(
    sources.map(async (source) => {
      const controller = new AbortController()
      let timer: ReturnType<typeof setTimeout> | undefined
      let onExternalAbort: (() => void) | undefined
      try {
        return await Promise.race([
          source.search(query, controller.signal),
          new Promise<Show[]>((resolve, reject) => {
            timer = setTimeout(() => {
              controller.abort()
              reject(Error('超时'))
            }, timeout)
            if (signal) {
              onExternalAbort = () => {
                controller.abort()
                resolve([])
              }
              if (signal.aborted) onExternalAbort()
              else signal.addEventListener('abort', onExternalAbort, { once: true })
            }
          })
        ])
      } finally {
        clearTimeout(timer)
        if (signal && onExternalAbort) signal.removeEventListener('abort', onExternalAbort)
      }
    })
  )

  if (signal?.aborted) return { shows: [], errors: [] }

  const response: SearchResponse = { shows: [], errors: [] }
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') response.shows.push(...r.value)
    else response.errors.push(sources[i].name + ' 搜索失败或超时')
  })
  response.shows = mergeShows(response.shows)
  return response
}
