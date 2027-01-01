import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import { episodes } from '../shared/api'

export async function serveSamples() {
  const token = randomUUID()
  const files = episodes.map((_, index) =>
    readFileSync(join(app.getAppPath(), 'resources', index + '.mp4'))
  )
  const server = createServer((req, res) => {
    const path = req.url?.split('/') ?? []
    const [, key, route, file] = path
    const data = files[Number.parseInt(file)]
    if (path.length !== 4 || key !== token || !data || !['a', 'b'].includes(route)) {
      res.writeHead(404).end()
      return
    }
    if (file.endsWith('.html')) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; media-src 'self'; style-src 'unsafe-inline'"
      })
      res.end(
        '<style>body{margin:0;background:black}video{width:100%;height:100%}</style><video autoplay loop controls src="' +
          Number.parseInt(file) +
          '.mp4"></video>'
      )
      return
    }
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '')
    const start = Number(range?.[1] || 0),
      end = Math.min(data.length - 1, Number(range?.[2] || data.length - 1))
    if (start > end) {
      res.writeHead(416).end()
      return
    }
    if (range) res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + data.length)
    res.writeHead(range ? 206 : 200, {
      'Content-Type': 'video/mp4',
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1
    })
    res.end(data.subarray(start, end + 1))
  })
  await new Promise<void>((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve)
  )
  app.once('will-quit', () => server.close())
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw Error('无法启动本地样片')
  return (index: number) =>
    ['a', 'b'].map((route) => ({
      id: 'sample-' + route,
      url: 'http://127.0.0.1:' + addr.port + '/' + token + '/' + route + '/' + index + '.html'
    }))
}
