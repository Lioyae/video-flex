import test from 'node:test'
import assert from 'node:assert/strict'
import { createTrendingLoader, savedTrending } from '../src/shared/trending'

test('交替展示四站热播，提取海报，排除广告、预约与链接，合并并发请求', async () => {
  let calls = 0
  const load = createTrendingLoader(async (url) => {
    calls++
    if (url.includes('iqiyi'))
      return '<img src="//pic6.iqiyipic.com/image/1.jpg"><div title="甲" class="rvi__tit1"></div><div class="rvi__tit1" title="乙"></div>'
    if (url.includes('qq.com'))
      return 'mzTitle:"未播",btnText:"预约",coverPic:"https://tv.puui.qpic.cn/b.jpg",mzTitle:"丙",btnText:"立即播放",mzTitle:"https://bad",btnText:"立即播放",mzTitle:"甲",btnText:"立即播放"'
    if (url.includes('youku.com'))
      return '<a class="swiper_a_1" aria-label="广告 某游戏"><img src="https://img/ad.jpg"></a><a class="swiper_a_2" aria-label="独播 更新至3集 丁"><img src="https://img/d.jpg"></a>'
    return JSON.stringify({
      data: {
        hitDocs: [
          { title: '戊', img: 'https://img/e.jpg', updateInfo: '全40集' },
          { title: '己' }
        ]
      }
    })
  })
  const [a, b] = await Promise.all([load(), load()])
  assert.deepEqual(a.titles, ['甲', '丙', '丁', '戊', '乙', '己'])
  assert.equal(a.items?.[0].cover, 'https://pic6.iqiyipic.com/image/1.jpg')
  assert.equal(a.items?.[1].banner, 'https://tv.puui.qpic.cn/b.jpg')
  assert.equal(a.items?.[2].subtitle, '更新至3集')
  assert.equal(a.items?.[3].cover, 'https://img/e.jpg')
  assert.deepEqual(a.sources, ['爱奇艺', '腾讯视频', '优酷', '芒果TV'])
  assert.equal(a.snapshot, false)
  assert.deepEqual(a, b)
  await load()
  assert.equal(calls, 4)
})

test('单站失败保留其他站，全部不可用则展示标记过的快照', async () => {
  const partial = createTrendingLoader(async (url) => {
    if (url.includes('iqiyi') || url.includes('youku') || url.includes('mgtv'))
      throw new Error('timeout')
    return 'mzTitle:"剧名",btnText:"立即播放"'
  })
  assert.deepEqual(await partial(), {
    titles: ['剧名'],
    items: [{ title: '剧名', source: '腾讯视频', cover: undefined, banner: undefined, subtitle: undefined }],
    sources: ['腾讯视频'],
    snapshot: false
  })
  assert.deepEqual(await createTrendingLoader(async () => '<html></html>')(), savedTrending)
})
