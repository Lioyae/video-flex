import test from 'node:test'
import assert from 'node:assert/strict'
import {
  parseLines,
  resolvePrefix,
  updateConfig,
  operation
} from '../src/main/lines'
import { search } from '../src/main/search'
import {
  cleanShowTitle,
  formatEpisodeLabel,
  isExtraEpisodeLabel,
  isExtraShowTitle,
  mergeShows,
  normalizeCards,
  sourceFromUrl,
  unwrapVideoUrl
} from '../src/main/sites-parse'
import { episodes, playbackList, type Config, type Show } from '../src/shared/api'
import { canonicalProgressKey } from '../src/shared/progress'

test('选集保留剧名和真实集号，历史、收藏不会把不同剧的第 1 集混淆', () => {
  const [show] = normalizeCards(
    [
      {
        title: '测试剧',
        episodes: [
          { label: '1', href: 'https://www.iqiyi.com/v_a.html' },
          { label: '39 VIP', href: 'https://www.iqiyi.com/v_b.html' }
        ]
      }
    ],
    '爱奇艺'
  )
  const list = playbackList(show)
  assert.deepEqual(
    list.map((ep) => ep.title),
    ['测试剧 · 第 1 集', '测试剧 · 第 39 集']
  )
  assert.equal(show.episodes[1].title, '第 39 集')
  const config: Config = {
    lines: [],
    history: [],
    favorites: [],
    progress: {},
    policy: { blocked: [], noReferer: false }
  }
  for (const type of ['watch', 'favorite'])
    updateConfig(config, operation.parse({ type, entry: list[1] }))
  assert.deepEqual(config.history, [list[1]])
  assert.deepEqual(config.favorites, [list[1]])
  assert.deepEqual(playbackList({ title: '山海之间', source: '本地样片', episodes }), episodes)
})

test('从用户的 TXT 识别名称、备注和末尾干扰字符', () => {
  const lines = parseLines('线路甲 https://a.test/?url=\n线路乙（弹幕）\nhttps://b.test/?url=')
  assert.equal(lines.length, 2)
  assert.equal(lines[0].name, '线路甲')
  assert.match(lines[1].note, /弹幕/)
  assert.ok(lines.every((l) => l.prefix.endsWith('?url=')))
  assert.equal(parseLines(' https://a.test/?url=一键复制  ')[0].prefix, 'https://a.test/?url=')
  assert.throws(() => parseLines('[{"name":"X","prefix":"file:///secret"}]'))
})

test('导出后导入保留统计、去重，修改地址重置统计', () => {
  const lines = parseLines('https://a.test/\nhttps://b.test/')
  lines[0].attempts = 5
  const config: Config = {
    lines: [],
    history: [],
    favorites: [],
    progress: {},
    policy: { blocked: [], noReferer: false }
  }
  const op = operation.parse({ type: 'import', text: JSON.stringify(lines) })
  updateConfig(config, op)
  updateConfig(config, op)
  assert.equal(config.lines.length, 2)
  const first = config.lines[0]
  assert.equal(first.attempts, 5)
  updateConfig(config, { type: 'move', id: first.id, offset: 1 })
  assert.equal(config.lines[1].id, first.id)
  updateConfig(
    config,
    operation.parse({ type: 'save', id: first.id, line: { ...first, prefix: 'https://c.test/' } })
  )
  assert.equal(config.lines[1].attempts, 0)
})

test('模板区分原文和编码', () => {
  const url = 'https://movie.test/?a=1&b=2'
  assert.equal(resolvePrefix('https://a/?v=', url), 'https://a/?v=' + url)
  assert.equal(resolvePrefix('https://a/{url}', url), 'https://a/' + encodeURIComponent(url))
  assert.equal(resolvePrefix('https://a/{raw}', url), 'https://a/' + url)
})

test('搜索适配器异常与超时不会丢失其他结果', async () => {
  const { shows, errors } = await search(
    '山',
    [
      { name: '慢', search: () => new Promise(() => {}) },
      {
        name: '失败',
        async search() {
          throw Error()
        }
      },
      {
        name: '快',
        async search() {
          return (await search('山')).shows
        }
      }
    ],
    30
  )
  assert.equal(shows[0].episodes.length, 3)
  assert.equal(errors.length, 2)
})

test('unwrapVideoUrl 解包重定向、规范化各平台播放地址并过滤无效链接', () => {
  assert.equal(
    unwrapVideoUrl('//www.iqiyi.com/v_19rr7p3abc.html?vfrm=pcw#top'),
    'https://www.iqiyi.com/v_19rr7p3abc.html'
  )
  assert.equal(
    unwrapVideoUrl('http://www.mgtv.com/b/123456/7890123.html?fpa=1'),
    'https://www.mgtv.com/b/123456/7890123.html'
  )
  assert.equal(
    unwrapVideoUrl('https://v.qq.com/x/cover/mzc002007knmh3g/i0045u918s5.html?ptag=1'),
    'https://v.qq.com/x/cover/mzc002007knmh3g/i0045u918s5.html'
  )
  assert.equal(
    unwrapVideoUrl('https://m.v.qq.com/x/page/a123456bc'),
    'https://m.v.qq.com/x/page/a123456bc'
  )
  assert.equal(
    unwrapVideoUrl('https://www.bilibili.com/video/BV1xx411c7mD/?spm_id_from=333.337'),
    'https://www.bilibili.com/video/BV1xx411c7mD'
  )
  assert.equal(
    unwrapVideoUrl('https://www.bilibili.com/bangumi/play/ep123456/'),
    'https://www.bilibili.com/bangumi/play/ep123456'
  )
  assert.equal(
    unwrapVideoUrl('https://www.bilibili.com/bangumi/play/ss42516'),
    'https://www.bilibili.com/bangumi/play/ss42516'
  )
  assert.equal(
    unwrapVideoUrl('http://v.youku.com/v_show/id_XMTIzNDU2==.html?s=1'),
    'https://v.youku.com/v_show/id_XMTIzNDU2==.html'
  )
  assert.equal(
    unwrapVideoUrl('http://tv.cctv.com/2026/12/19/VIDE1234abcd.shtml?spm=1'),
    'https://tv.cctv.com/2026/12/19/VIDE1234abcd.shtml'
  )
  assert.equal(
    unwrapVideoUrl('https://tv.sohu.com/v/dXMvMTIzNDU=.html?fid=1'),
    'https://tv.sohu.com/v/dXMvMTIzNDU=.html'
  )
  assert.equal(
    unwrapVideoUrl('https://film.sohu.com/20260101/n987654321.shtml'),
    'https://film.sohu.com/20260101/n987654321.shtml'
  )

  const iqiyiRedirect =
    'https://www.iqiyi.com/common/redirect.html?url=' +
    encodeURIComponent('http://v.qq.com/x/cover/mzc002007knmh3g.html?from=iqiyi')
  assert.equal(unwrapVideoUrl(iqiyiRedirect), 'https://v.qq.com/x/cover/mzc002007knmh3g.html')

  const cctvRedirect =
    'https://search.cctv.com/link_p.php?targetpage=' +
    encodeURIComponent('https://v.cctv.com/2026/12/19/VIDE9999xyz.shtml?from=search')
  assert.equal(unwrapVideoUrl(cctvRedirect), 'https://v.cctv.com/2026/12/19/VIDE9999xyz.shtml')

  assert.equal(unwrapVideoUrl('https://www.iqiyi.com/tvg/to_page_url?id=1'), null)
  assert.equal(unwrapVideoUrl('https://www.iqiyi.com/appstore.html'), null)
  assert.equal(unwrapVideoUrl('https://www.iqiyi.com/so/q_%E4%B8%89%E4%BD%93'), null)
  assert.equal(unwrapVideoUrl('javascript:void(0)'), null)
  assert.equal(unwrapVideoUrl('file:///etc/passwd'), null)
  assert.equal(unwrapVideoUrl('https://example.com/v_123.html'), null)
  assert.equal(unwrapVideoUrl(''), null)
})

test('sourceFromUrl 按域名识别视频平台并回退默认值', () => {
  assert.equal(sourceFromUrl('https://v.qq.com/x/cover/abc.html', '默认'), '腾讯视频')
  assert.equal(sourceFromUrl('https://www.iqiyi.com/v_1.html', '默认'), '爱奇艺')
  assert.equal(sourceFromUrl('https://www.mgtv.com/b/1/2.html', '默认'), '芒果TV')
  assert.equal(sourceFromUrl('https://www.bilibili.com/video/BV1abc', '默认'), '哔哩哔哩')
  assert.equal(sourceFromUrl('https://tv.cctv.com/2026/01/01/VIDE1.shtml', '默认'), '央视网')
  assert.equal(sourceFromUrl('https://v.youku.com/v_show/id_abc.html', '默认'), '优酷')
  assert.equal(sourceFromUrl('https://tv.sohu.com/v/abc.html', '默认'), '搜狐视频')
  assert.equal(sourceFromUrl('sample:0', '本地样片'), '本地样片')
})

test('formatEpisodeLabel 与 cleanShowTitle 清理角标、集数与时间戳', () => {
  assert.equal(formatEpisodeLabel('1', '三体'), '第 1 集')
  assert.equal(formatEpisodeLabel(' 39\nVIP ', '三体'), '第 39 集')
  assert.equal(formatEpisodeLabel('12会员', '三体'), '第 12 集')
  assert.equal(formatEpisodeLabel('05 限免 新', '三体'), '第 5 集')
  assert.equal(formatEpisodeLabel('先导片 独播', '三体'), '先导片')
  assert.equal(formatEpisodeLabel('新闻联播', '央视'), '新闻联播')
  assert.equal(formatEpisodeLabel('VIP', '三体'), '三体')
  assert.equal(formatEpisodeLabel('   ', '三体'), '三体')

  assert.equal(cleanShowTitle('  《三体》  第1集   2026-12-19 23:22:54 '), '《三体》 第1集')
  assert.equal(cleanShowTitle('长'.repeat(150)).length, 120)
})

test('normalizeCards 去重、按实际链接定源、保留非截断完整标题并限制上限', () => {
  const manyEpisodes = Array.from({ length: 70 }, (_, i) => ({
    label: String(i + 1),
    href: `https://www.iqiyi.com/v_ep${i + 1}.html?t=${i}`
  }))

  const shows = normalizeCards(
    [
      { title: '   ', href: 'https://www.iqiyi.com/v_ignored.html' },
      { title: '无效卡片', href: 'https://www.iqiyi.com/appstore.html' },
      {
        title: '长剧',
        episodes: [
          ...manyEpisodes,
          { label: '1 VIP', href: 'https://www.iqiyi.com/v_ep1.html?dup=1' }
        ]
      },
      {
        title: '跨站三体',
        href:
          'https://www.iqiyi.com/common/redirect.html?url=' +
          encodeURIComponent('https://v.qq.com/x/cover/mzc002007knmh3g.html')
      },
      {
        title: '《纪录片》精彩片段...',
        href: 'https://tv.cctv.com/2026/12/19/VIDE1.shtml'
      },
      {
        title: '《纪录片》精彩片段完整版 2026-12-19 23:22:54',
        href: 'https://tv.cctv.com/2026/12/19/VIDE1.shtml?from=2'
      }
    ],
    '爱奇艺',
    10
  )

  assert.equal(shows.length, 3)
  assert.equal(shows[0].title, '长剧')
  assert.equal(shows[0].source, '爱奇艺')
  assert.equal(shows[0].episodes.length, 60)
  assert.equal(shows[0].episodes[0].title, '第 1 集')

  assert.equal(shows[1].title, '跨站三体')
  assert.equal(shows[1].source, '腾讯视频')
  assert.equal(shows[1].episodes[0].url, 'https://v.qq.com/x/cover/mzc002007knmh3g.html')

  assert.equal(shows[2].title, '《纪录片》精彩片段完整版')
  assert.equal(shows[2].source, '央视网')
})

test('mergeShows 跨来源合并相同链接与腾讯视频同 cover 剧集并保留更全选集', () => {
  const input: Show[] = [
    {
      title: '山海之间',
      source: '本地样片',
      episodes: [{ title: '落日回声', url: 'sample:0' }]
    },
    {
      title: '三体',
      source: '腾讯视频',
      episodes: [{ title: '三体', url: 'https://v.qq.com/x/cover/mzc002007knmh3g.html' }]
    },
    {
      title: '三体',
      source: '腾讯视频',
      episodes: [
        { title: '第 1 集', url: 'https://v.qq.com/x/cover/mzc002007knmh3g/i0045u918s5.html' },
        { title: '第 2 集', url: 'https://v.qq.com/x/cover/mzc002007knmh3g/j0045u918s6.html' }
      ]
    },
    {
      title: '三体 幕后花絮',
      source: '腾讯视频',
      episodes: [
        { title: '花絮', url: 'https://v.qq.com/x/cover/mzc002007knmh3g/k0045u918s7.html' }
      ]
    }
  ]

  const merged = mergeShows(input)
  assert.equal(merged.length, 3)
  assert.equal(merged[0].episodes[0].url, 'sample:0')
  assert.equal(merged[1].title, '三体')
  assert.equal(merged[1].episodes.length, 2)
  assert.equal(merged[2].title, '三体 幕后花絮')
})

test('search 支持外部 AbortSignal 取消并不产生残留错误', async () => {
  const controller = new AbortController()
  let adapterAborted = false

  const pending = search(
    '三体',
    [
      {
        name: '可取消源',
        search(_query, signal) {
          return new Promise((resolve) => {
            signal.addEventListener('abort', () => {
              adapterAborted = true
              resolve([])
            })
          })
        }
      }
    ],
    5000,
    controller.signal
  )

  controller.abort()
  const res = await pending
  assert.equal(adapterAborted, true)
  assert.deepEqual(res, { shows: [], errors: [] })

  let called = false
  const alreadyAborted = await search(
    '三体',
    [
      {
        name: '不应调用',
        async search() {
          called = true
          return []
        }
      }
    ],
    5000,
    controller.signal
  )
  assert.equal(called, false)
  assert.deepEqual(alreadyAborted, { shows: [], errors: [] })
})

test('isExtraShowTitle 过滤花絮、预告、新闻报道和二创，保留正片标题', () => {
  const rejected = [
    '《三体》拍摄花絮',
    '狂飙·速看版',
    '[新闻直播间]全释硬科技',
    '[中国新闻]日本“再军事化”狂飙',
    '[对话]人工智能是在“狂飙”吗？',
    '[精彩音乐汇]歌曲《去有风的地方》 表演：郁可唯',
    '《读书》 20211201 刘慈欣 《三体》',
    '深度解读《狂飙》',
    '三体动画北京首展',
    '《去有风的地方》摇篮谣MV'
  ]
  for (const title of rejected) {
    assert.equal(isExtraShowTitle(title), true, `应过滤标题: ${title}`)
  }

  const kept = [
    '三体',
    '狂飙',
    '去有风的地方',
    '流浪地球',
    '三体短篇集：平行之境',
    '我的三体 第四季',
    'F1：狂飙飞车',
    '夺路狂飙',
    '狂飙人生'
  ]
  for (const title of kept) {
    assert.equal(isExtraShowTitle(title), false, `应保留标题: ${title}`)
  }
})

test('isExtraEpisodeLabel 过滤非正片选集标签，保留正常集数', () => {
  const rejected = ['专访', '彩蛋9 付费', '4 预告', '花絮', '幕后']
  for (const label of rejected) {
    assert.equal(isExtraEpisodeLabel(label), true, `应过滤集标: ${label}`)
  }

  const kept = ['1', '2 会员', '3 VIP', '2 限免', '39', '落日回声']
  for (const label of kept) {
    assert.equal(isExtraEpisodeLabel(label), false, `应保留集标: ${label}`)
  }
})

test('normalizeCards 过滤衍生卡片、剔除花絮集，且全部被滤空时不回退 card.href', () => {
  const shows = normalizeCards(
    [
      {
        title: '《三体》拍摄花絮',
        href: 'https://v.qq.com/x/cover/mzc002007knmh3g/extra.html'
      },
      {
        title: '[新闻直播间]全释硬科技',
        href: 'https://tv.cctv.com/2026/12/19/VIDEnews1.shtml'
      },
      {
        title: '三体',
        href: 'https://v.qq.com/x/cover/mzc002007knmh3g.html',
        episodes: [
          { label: '1', href: 'https://v.qq.com/x/cover/mzc002007knmh3g/ep1.html' },
          { label: '4 预告', href: 'https://v.qq.com/x/cover/mzc002007knmh3g/trailer.html' },
          { label: '彩蛋9 付费', href: 'https://v.qq.com/x/cover/mzc002007knmh3g/egg.html' },
          { label: '2 会员', href: 'https://v.qq.com/x/cover/mzc002007knmh3g/ep2.html' }
        ]
      },
      {
        title: '狂飙',
        href: 'https://www.iqiyi.com/v_fallback_should_not_appear.html',
        episodes: [
          { label: '专访', href: 'https://www.iqiyi.com/v_interview.html' },
          { label: '幕后', href: 'https://www.iqiyi.com/v_bts.html' }
        ]
      }
    ],
    '腾讯视频',
    10
  )

  assert.equal(shows.length, 1)
  assert.equal(shows[0].title, '三体')
  assert.deepEqual(
    shows[0].episodes.map((ep) => ep.title),
    ['第 1 集', '第 2 集']
  )
})

test('canonicalProgressKey 跨参数与平台规范化播放记忆键，updateConfig 支持保存、清除和上限', () => {
  assert.equal(
    canonicalProgressKey('https://v.youku.com/v_show/id_XNjU4MDQ5MDA0OA==.html?s=abc&spm=1'),
    'youku:XNjU4MDQ5MDA0OA=='
  )
  assert.equal(
    canonicalProgressKey('https://v.youku.com/video?vid=XNjU4MDQ5MDA0OA==&s=abc'),
    'youku:XNjU4MDQ5MDA0OA=='
  )
  assert.equal(
    canonicalProgressKey('https://www.bilibili.com/bangumi/play/ep704473?from=search'),
    'bili:ep704473'
  )
  assert.equal(
    canonicalProgressKey('https://v.qq.com/x/cover/mzc002007knmh3g/s0045t8v509.html?ptag=1'),
    'qq:mzc002007knmh3g:s0045t8v509'
  )
  assert.equal(
    canonicalProgressKey('https://www.mgtv.com/b/801520/24931282.html?cxid=9'),
    'mgtv:801520:24931282'
  )
  const config: Config = {
    lines: [],
    history: [],
    favorites: [],
    progress: {},
    policy: { blocked: [], noReferer: false }
  }
  updateConfig(
    config,
    operation.parse({
      type: 'progress',
      key: 'bili:ep704473',
      value: { time: 548.2, duration: 2200, updatedAt: 100 }
    })
  )
  assert.equal(config.progress?.['bili:ep704473']?.time, 548.2)
  updateConfig(config, operation.parse({ type: 'progress', key: 'bili:ep704473', value: null }))
  assert.equal(config.progress?.['bili:ep704473'], undefined)
  for (let i = 0; i < 205; i++) {
    updateConfig(
      config,
      operation.parse({
        type: 'progress',
        key: 'k:' + i,
        value: { time: 10, updatedAt: i }
      })
    )
  }
  assert.equal(Object.keys(config.progress ?? {}).length, 200)
  assert.equal(config.progress?.['k:0'], undefined)
  assert.equal(config.progress?.['k:204']?.time, 10)
})

test('watch 历史按 showKey 去重并保留剧图、集数与最后使用的解析线路/子线', () => {
  const config: Config = {
    lines: [],
    history: [],
    favorites: [],
    progress: {},
    policy: { blocked: [], noReferer: false }
  }
  updateConfig(
    config,
    operation.parse({
      type: 'watch',
      entry: {
        url: 'https://v.youku.com/v_show/id_X1.html?s=showA',
        title: '我们生活在南京 · 第 1 集',
        cover: 'https://img.example/nj.jpg',
        showKey: 'youku-show:showA',
        episodeTitle: '第 1 集',
        lastLineId: 'lx',
        lastSubLineId: 'hd',
        lastSubLineName: '高清'
      }
    })
  )
  updateConfig(
    config,
    operation.parse({
      type: 'watch',
      entry: {
        url: 'https://v.youku.com/v_show/id_X4.html?s=showA',
        title: '我们生活在南京 · 第 4 集',
        showKey: 'youku-show:showA',
        episodeTitle: '第 4 集'
      }
    })
  )
  assert.equal(config.history.length, 1)
  assert.equal(config.history[0].cover, 'https://img.example/nj.jpg')
  assert.equal(config.history[0].episodeTitle, '第 4 集')
  assert.equal(config.history[0].lastLineId, 'lx')
  assert.equal(config.history[0].lastSubLineName, '高清')
  updateConfig(
    config,
    operation.parse({
      type: 'watch',
      entry: {
        url: 'https://v.youku.com/v_show/id_X4.html?s=showA',
        title: '我们生活在南京 · 第 4 集',
        showKey: 'youku-show:showA',
        lastLineId: 'custom',
        lastSubLineName: '官方A'
      }
    })
  )
  assert.equal(config.history.length, 1)
  assert.equal(config.history[0].episodeTitle, '第 4 集')
  assert.equal(config.history[0].lastLineId, 'custom')
  assert.equal(config.history[0].lastSubLineId, undefined)
  assert.equal(config.history[0].lastSubLineName, '官方A')
  updateConfig(
    config,
    operation.parse({
      type: 'watch',
      entry: {
        url: 'https://v.youku.com/v_show/id_X4.html?s=showA',
        title: '我们生活在南京 · 第 4 集',
        showKey: 'youku-show:showA',
        lastLineId: 'qige'
      }
    })
  )
  assert.equal(config.history.length, 1)
  assert.equal(config.history[0].lastLineId, 'qige')
  assert.equal(config.history[0].lastSubLineId, undefined)
  assert.equal(config.history[0].lastSubLineName, undefined)
})
