import { Capacitor, CapacitorHttp } from '@capacitor/core'
import type { Entry } from '../../src/shared/api'
import { fetchPlatformEpisodes } from '../../src/shared/episodes-core'
import { responseText } from './http'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'

export function fetchTvEpisodes(rawUrl: string): Promise<Entry[]> {
  if (!Capacitor.isNativePlatform()) return Promise.resolve([])
  return fetchPlatformEpisodes(rawUrl, {
    async getText(url) {
      const res = await CapacitorHttp.get({
        url,
        connectTimeout: 5000,
        readTimeout: 7000,
        responseType: 'text',
        headers: { 'User-Agent': UA }
      })
      return responseText(res)
    },
    async postJson(url, body, headers) {
      const res = await CapacitorHttp.post({
        url,
        connectTimeout: 5000,
        readTimeout: 7000,
        data: body,
        responseType: 'text',
        headers: { 'User-Agent': UA, ...headers }
      })
      return responseText(res)
    }
  })
}
