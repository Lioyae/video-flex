import type { Entry } from '../shared/api'
import { fetchPlatformEpisodes } from '../shared/episodes-core'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

export function fetchEpisodes(rawUrl: string): Promise<Entry[]> {
  return fetchPlatformEpisodes(rawUrl, {
    async getText(url) {
      const res = await fetch(url, { signal: AbortSignal.timeout(7000), headers: { 'User-Agent': UA } })
      return res.ok ? res.text() : ''
    },
    async postJson(url, body, headers) {
      const res = await fetch(url, {
        method: 'POST',
        signal: AbortSignal.timeout(7000),
        headers: { 'User-Agent': UA, ...headers },
        body
      })
      return res.ok ? res.text() : ''
    }
  })
}
