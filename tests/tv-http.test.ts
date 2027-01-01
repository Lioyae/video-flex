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

test('长篇剧集按分页标签拉取完整选集且不被 30 或 120 集截断', async () => {
  const makeItems = (start: number, end: number) =>
    Array.from({ length: end - start + 1 }, (_, i) => ({
      item_params: { title: String(start + i), vid: `vid_${start + i}`, is_trailer: '0' }
    }))
  const tabs = [
    { begin: 1, end: 30, selected: true, page_context: 'cid=longshow&page_num=0&episode_begin=1&episode_end=30' },
    { begin: 31, end: 60, selected: false, page_context: 'cid=longshow&page_num=1&episode_begin=31&episode_end=60' },
    { begin: 61, end: 90, selected: false, page_context: 'cid=longshow&page_num=2&episode_begin=61&episode_end=90' },
    { begin: 91, end: 120, selected: false, page_context: 'cid=longshow&page_num=3&episode_begin=91&episode_end=120' },
    { begin: 121, end: 150, selected: false, page_context: 'cid=longshow&page_num=4&episode_begin=121&episode_end=150' }
  ]
  const episodes = await fetchPlatformEpisodes('https://v.qq.com/x/cover/longshow.html', {
    getText: async () => '',
    postJson: async (_url, body) => {
      const parsed = JSON.parse(body) as { page_params: { page_num?: string } }
      const pageNum = parsed.page_params.page_num === '' ? 0 : Number(parsed.page_params.page_num)
      const tab = tabs[pageNum]
      const module = {
        module_params: { tabs: JSON.stringify(tabs) },
        item_data_lists: { item_datas: makeItems(tab.begin, tab.end) }
      }
      return responseText({
        status: 200,
        data: { data: { module_list_datas: [{ module_datas: [module] }] } }
      })
    }
  })
  assert.equal(episodes.length, 150)
  assert.equal(episodes[0]?.episodeTitle, '第 1 集')
  assert.equal(episodes[149]?.episodeTitle, '第 150 集')
})

test('芒果多页选集按 total_page 完整合并', async () => {
  const episodes = await fetchPlatformEpisodes('https://www.mgtv.com/b/999/1.html', {
    getText: async (url) => {
      const page = Number(new URL(url).searchParams.get('page') || '1')
      const data = {
        code: 200,
        data: {
          total_page: 2,
          list: [{ t1: String(page), isIntact: '1', url: `/b/999/${page}.html` }]
        }
      }
      return responseText({ status: 200, data })
    },
    postJson: async () => ''
  })
  assert.equal(episodes.length, 2)
  assert.equal(episodes[1]?.episodeTitle, '第 2 集')
})
