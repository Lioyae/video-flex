import { _electron as electron } from 'playwright-core'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const dir = await mkdtemp(join(tmpdir(), 'vf-test-'))
await mkdir('.audit', { recursive: true })
const app = await electron.launch({ args: ['--user-data-dir=' + dir, '.'], timeout: 12000 })
try {
  const page = await app.firstWindow({ timeout: 8000 })
  page.setDefaultTimeout(6500)
  page.on('pageerror', console.error)
  await page.locator('.search input').waitFor()
  assert.deepEqual((await page.evaluate(() => window.videoFlex.read())).lines, [])
  assert.deepEqual(await page.evaluate(() => window.videoFlex.prepare('https://video.test/watch')), [])
  assert.equal(await page.locator('.route').count(), 0)
  await page.screenshot({ path: '.audit/home.png' })
  await page.getByTitle('播放设置').click()
  for (const name of ['鸢尾紫', '珊瑚红', '薄荷青']) {
    const theme = page.getByRole('button', { name })
    await theme.click()
    assert.equal(await theme.getAttribute('aria-pressed'), 'true')
  }
  await page.reload()
  await page.locator('.search input').waitFor()
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'mint')
  await page.getByTitle('播放设置').click()
  await page.getByText('晴空蓝').click()
  await page.keyboard.press('Escape')
  const homeText = await page.locator('main').innerText()
  assert.doesNotMatch(homeText, /爱奇艺|腾讯视频|优酷|芒果TV|哔哩哔哩|央视网/)
  await page.locator('.search input').focus()
  await page.locator('.trending-pop').getByText('最近热播').waitFor()
  const popText = await page.locator('.trending-pop').innerText()
  assert.doesNotMatch(popText, /爱奇艺|腾讯视频|优酷|芒果TV|哔哩哔哩|央视网/)
  assert.ok((await page.locator('.trending-words button').count()) > 0)
  await page.keyboard.press('Escape')
  // 搜索页在独立分区内使用固定测试内容，离线也能检查取消和折叠选集。
  await app.evaluate(({ session }) => {
    for (const id of ['iqiyi', 'mgtv', 'bilibili', 'cctv']) {
      session
        .fromPartition('vf-search-' + id, { cache: false })
        .protocol.handle('https', (request) => {
          let html = '未找到 暂无相关 没有相关数据 没有找到'
          if (request.url.includes('cancel-test')) html = '等待加载'
          else if (id === 'iqiyi')
            html = `
          <div class="search-item-box">
            <div class="image-zone"><a href="/tvg/to_page_url?album_id=test">测试</a></div>
            <div class="content-zone"><a>测试剧</a></div>
            <div class="episode-container">
              <a href="/v_a.html">1</a>
              <div class="search-episode-item ellipsis"><span onclick="this.parentElement.replaceWith(document.getElementById('extra').content.cloneNode(true))">...</span></div>
              <template id="extra"><a href="/v_b.html">2</a></template>
              <a href="/v_c.html">3</a>
            </div>
          </div>`
          return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
        })
    }
  })
  await page.locator('.search input').fill('cancel-test')
  await page.locator('.go').click()
  await page.locator('.search-loading').waitFor()
  assert.equal((await page.locator('.search-loading').innerText()).trim(), '正在搜索视频…')
  const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)
  for (let step = 0; step < 40 && (await windows()) === 1; step++) await page.waitForTimeout(50)
  assert.ok((await windows()) > 1)
  await page.keyboard.press('Escape')
  for (let step = 0; step < 40 && (await windows()) > 1; step++) await page.waitForTimeout(50)
  assert.equal(await windows(), 1)
  await page.locator('.search input').fill('山海')
  await page.locator('.go').click()
  const drama = page.locator('.show-card').filter({ hasText: '测试剧' })
  await drama.getByText('第 2 集', { exact: true }).waitFor()
  assert.equal(await drama.locator('.ep-chip').count(), 3)
  await page.locator('.show-card').filter({ hasText: '山海之间' }).getByText('蓝调时刻').click()
  await page.locator('webview').waitFor()
  await page.waitForFunction(() => document.querySelectorAll('.ready').length === 2)
  await page.locator('.current .badge').filter({ hasText: '已解码' }).waitFor()
  await page.screenshot({ path: '.audit/player.png' })
  const check = await app.evaluate(async ({ BrowserWindow, webContents }) => {
    const guest = webContents.getAllWebContents().find((w) => w.getType() === 'webview')
    return {
      windows: BrowserWindow.getAllWindows().length,
      playing: await guest?.executeJavaScript("document.querySelector('video')?.currentTime>0"),
      isolated: await guest?.executeJavaScript("typeof require==='undefined'&&!window.videoFlex"),
      popup: await guest?.executeJavaScript("window.open('about:blank')===null")
    }
  })
  console.log(check)
  assert.deepEqual(check, { windows: 1, playing: true, isolated: true, popup: true })
  await page.locator('.route:not(.current)').first().click()
  assert.equal(await page.locator('.switch').getAttribute('aria-checked'), 'false')
  await page.locator('.like').click()
  await page.locator('.liked').waitFor()
  const state = await page.evaluate(() => window.videoFlex.read())
  assert.equal(state.favorites[0].title, '蓝调时刻')
  assert.equal(state.history[0].title, '蓝调时刻')
  await page.getByRole('button', { name: '管理', exact: true }).click()
  await page.getByRole('button', { name: '批量导入' }).click()
  await page.locator('textarea').fill('测试线路 https://example.test/?url=\nhttps://example.test/?url=')
  await page.getByRole('button', { name: '确认导入' }).click()
  await page.getByText(/新增 1 条线路/).waitFor()
  const lines = await page.evaluate(async () => (await window.videoFlex.read()).lines)
  assert.equal(lines.length, 1)
  assert.equal(lines[0].name, '测试线路')
  assert.equal(lines[0].prefix, 'https://example.test/?url=')
  console.log('搜索、选集、探测、播放、切线、历史与收藏通过')
} finally {
  await app.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 3 })
}
