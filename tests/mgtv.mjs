import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { _electron as electron } from 'playwright-core'
import { normalizeCards } from '../src/main/sites-parse.ts'
import { siteSpecs } from '../src/shared/sites.ts'

test('芒果 TV 搜索合并分段选集，展开综艺并排除预告、彩蛋和导航链接', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'vf-mgtv-'))
  let app
  t.after(async () => {
    await app?.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  })
  const main = join(dir, 'main.cjs')
  await writeFile(
    main,
    `const { app, BrowserWindow } = require('electron')
     app.whenReady().then(() => new BrowserWindow({ show: false }).loadURL('about:blank'))`
  )
  app = await electron.launch({ args: ['--user-data-dir=' + dir, main], timeout: 10000 })
  const page = await app.firstWindow({ timeout: 8000 })
  page.setDefaultTimeout(5000)
  const spec = siteSpecs.find((s) => s.id === 'mgtv')
  await page.setContent(`
    <div class="m-search-serial">
      <p class="m-serach-title"><a href="https://www.mgtv.com/b/1/3.html">长剧</a></p>
      <div class="u-unit"></div>
    </div>`)
  assert.equal((await page.evaluate(spec.extractScript)).ready, false)
  await page.locator('.u-unit').evaluate((list) => {
    list.innerHTML = '<a href="https://www.mgtv.com/b/1/1.html"><span>1</span></a>'
  })
  const loaded = await page.evaluate(spec.extractScript)
  assert.equal(normalizeCards(loaded.cards, spec.name)[0].episodes[0].title, '第 1 集')

  await page.setContent(`
    <base href="https://www.mgtv.com/">
    <div class="m-search-serial">
      <p class="m-serach-title"><a href="/b/1/1.html">长剧</a></p>
      <div class="m-episode-wrap">
        <div class="episode-item current">1-2</div>
        <div class="episode-item" onclick="
          this.previousElementSibling.classList.remove('current')
          this.classList.add('current')
          document.getElementById('list').replaceChildren(document.getElementById('tail').content.cloneNode(true))
        ">3-5</div>
      </div>
      <div class="u-unit" id="list">
        <a href="/b/1/1.html"><span>1</span></a>
        <a href="javascript:;" onclick="this.replaceWith(document.getElementById('more').content.cloneNode(true))">全部</a>
      </div>
      <template id="more"><a href="/b/1/2.html"><span>2</span><sup class="hitv-badge-content">SVIP</sup></a></template>
      <template id="tail">
        <a href="/b/1/3.html"><span>3</span></a>
        <a href="/b/1/4.html"><span>4</span><sup class="hitv-badge-content">预</sup></a>
        <a href="/b/1/5.html"><span>彩蛋1</span></a>
      </template>
    </div>
    <div class="m-search-program">
      <p class="m-serach-title"><a href="/h/2.html">综艺</a></p>
      <span class="i-v">
        <a href="/b/2/3.html"><div class="txt-t1">第三期</div><span class="corner">预</span></a>
        <a href="/b/2/2.html"><div class="txt-t1">第二期</div><span class="corner">VIP</span></a>
        <a href="javascript:;" onclick="this.replaceWith(document.getElementById('older').content.cloneNode(true))">展开更多</a>
      </span>
      <template id="older">
        <a href="/b/2/1.html"><div class="txt-t1">第一期</div></a>
        <a href="/b/2/0.html"><span>全部</span></a>
      </template>
    </div>
    <div class="m-search-serial">
      <p class="m-serach-title"><a href="/b/3/1.html">只有预告</a></p>
      <div class="u-unit">
        <a href="/b/3/1.html"><span>1</span><sup class="hitv-badge-content">预</sup></a>
      </div>
    </div>`)
  for (let i = 0; i < 8; i++) {
    const result = await page.evaluate(spec.extractScript)
    if (!result.ready) continue
    const shows = normalizeCards(result.cards, spec.name)
    assert.deepEqual(
      shows.map((s) => [s.title, ...s.episodes.map((ep) => ep.title)]),
      [
        ['长剧', '第 1 集', '第 2 集', '第 3 集'],
        ['综艺', '第二期', '第一期']
      ]
    )
    assert.equal(shows[0].episodes[2].url, 'https://www.mgtv.com/b/1/3.html')
    return
  }
  assert.fail('芒果 TV 搜索未返回结果')
})
