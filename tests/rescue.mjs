import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron } from 'playwright-core'

const clip = await readFile('resources/0.mp4')
const server = createServer((req, res) => {
  if (req.url.startsWith('/sample.mp4')) {
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': clip.length })
    return res.end(clip)
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
  res.end(`<div id="route-options">
    <button data-interface="" class="active">默认</button>
    <button data-interface="second" onclick="playClip(2)">备用</button>
    <button data-interface="third" onclick="playClip(3)">第三条</button>
    </div><video muted autoplay loop></video>
    <script>function playClip(id) {
      document.querySelector('video').src = '/sample.mp4?id=' + id
    }</script>`)
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const dir = await mkdtemp(join(tmpdir(), 'vf-rescue-'))
const prefix = 'http://127.0.0.1:' + server.address().port + '/?url='
let app
try {
  app = await electron.launch({ args: ['--user-data-dir=' + dir, '.'] })
  const page = await app.firstWindow()
  page.setDefaultTimeout(30000)
  await page.getByRole('button', { name: '管理', exact: true }).click()
  await page.getByRole('button', { name: '添加线路' }).click()
  await page.getByLabel('线路名称').fill('本地测试')
  await page.getByLabel('URL 前缀或模板').fill(prefix)
  await page.getByText('保存线路').click()
  await page.getByText('本地测试', { exact: true }).last().waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.search input').fill('https://video.test/show')
  await page.locator('.go').click()
  await page.locator('.sub-route').filter({ hasText: '备用' }).waitFor()
  await page.locator('.current .badge').filter({ hasText: '已解码' }).waitFor()
  const active = () => app.evaluate(async ({ webContents }) => {
    const guest = webContents.getAllWebContents().find((w) => w.getType() === 'webview')
    return guest?.executeJavaScript("document.querySelector('video')?.currentSrc")
  })
  assert.match(await active(), /id=2$/)
  assert.equal(await page.locator('.sub-route.active .sub-name').innerText(), '备用')
  await page.locator('.sub-route').filter({ hasText: '第三条' }).click()
  await page.waitForFunction(async () => (await window.videoFlex.read()).history[0].lastSubLineName === '第三条')
  for (let n = 0; n < 50 && !(await active())?.endsWith('id=3'); n++) await page.waitForTimeout(100)
  assert.match(await active(), /id=3$/)
  assert.equal(await page.locator('.sub-route.active .sub-name').innerText(), '第三条')
  console.log('默认线路超时，备用线路自动解码，手动切换到第三条通过')
} finally {
  await app?.close()
  server.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 3 })
}
