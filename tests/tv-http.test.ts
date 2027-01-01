import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchPlatformEpisodes } from '../src/shared/episodes-core'
import { createTrendingLoader } from '../src/shared/trending'
import { responseText } from '../tv/src/http'

test('电视端热播同时保留芒果 TV 的 JSON 对象和其他站点的 HTML', async () => {
  const load = createTrendingLoader(async (url) => {
    if (url.includes('mgtv.com')) {
      return responseText({ status: 200, data: { data: { hitDocs: [{ title: '芒果新剧' }] } } })
    }
    if (url.includes('iqiyi.com')) {
      return responseText({ status: 200, data: '<div class="rvi__tit1" title="爱奇艺新剧">' })
    }
    return ''
  })
  const result = await load()
  assert.deepEqual(result.titles, ['爱奇艺新剧', '芒果新剧'])
  assert.deepEqual(result.sources, ['爱奇艺', '芒果TV'])
})

test('电视端解析芒果 TV 返回的选集对象', async () => {
  const data = { code: 200, data: { list: [{ t1: '2', isIntact: '1', url: '/b/123/456.html' }] } }
  const episodes = await fetchPlatformEpisodes('https://www.mgtv.com/b/123/455.html', {
    getText: async () => responseText({ status: 200, data }),
    postJson: async () => ''
  })
  assert.deepEqual(episodes, [
    { title: '第 2 集', episodeTitle: '第 2 集', url: 'https://www.mgtv.com/b/123/456.html' }
  ])
})

test('电视端保留原始 JSON 文本，忽略 HTTP 错误和空响应', () => {
  const text = '{"code": 200}'
  assert.equal(responseText({ status: 200, data: text }), text)
  assert.equal(responseText({ status: 500, data: { code: 200 } }), '')
  assert.equal(responseText({ status: 404, data: text }), '')
  assert.equal(responseText({ status: 200, data: null }), '')
  assert.equal(responseText({ status: 200, data: undefined }), '')
})

test('电视端仍能解析腾讯视频 POST 返回的选集对象', async () => {
  const item = { item_params: { title: '1', vid: 'vid1' } }
  const module = { item_data_lists: { item_datas: [item] } }
  const data = { data: { module_list_datas: [{ module_datas: [module] }] } }
  const episodes = await fetchPlatformEpisodes('https://v.qq.com/x/cover/show1.html', {
    getText: async () => '',
    postJson: async () => responseText({ status: 200, data })
  })
  assert.equal(episodes[0]?.url, 'https://v.qq.com/x/cover/show1/vid1.html')
})
