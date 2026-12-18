import './work.mjs'
import { createServer } from 'node:http'
import { readFileSync, readdirSync } from 'node:fs'
import { extname, join, relative } from 'node:path'
import { gzipSync } from 'node:zlib'
const types = {
  '.js': 'text/javascript',
  '.html': 'text/html;charset=utf-8',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.avif': 'image/avif',
  '.webp': 'image/webp',
  '.jpeg': 'image/jpeg',
  '.data': 'text/x-script',
}
export const sites = ['nike', 'bank', 'ui']
export const modes =
  process.env.VRS_RESPONSIVE === '1'
    ? ['images', 'webp', 'avif', 'images-zero', 'webp-zero', 'avif-zero']
    : process.env.VRS_IMAGES === '1'
      ? ['hydrate', 'images', 'zero', 'images-zero']
      : ['vite', 'router', 'hydrate', 'zero', 'router-static']
export const flags = [
  '--disable-background-networking',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
]
export async function serve() {
  const files = new Map()
  const servers = []
  const origins = {}
  const requests = []
  for (const site of sites)
    for (const mode of modes) {
      const key = site + '/' + mode,
        base = 'out/' + key
      for (const f of readdirSync(base, { recursive: true, withFileTypes: true })) {
        if (!f.isFile()) continue
        const full = join(f.parentPath, f.name),
          path = '/' + relative(base, full)
        const ext = extname(path)
        const raw = readFileSync(full)
        const zip = ['.js', '.html', '.svg', '.css', '.data'].includes(ext)
        const body = zip ? gzipSync(raw) : raw
        files.set(key + path, {
          body,
          headers: {
            'Content-Length': body.length,
            'Content-Type': types[ext] || 'application/octet-stream',
            'Cache-Control': 'no-cache',
            ...(zip ? { 'Content-Encoding': 'gzip' } : {}),
          },
        })
      }
      const server = createServer((req, res) => {
        const path = new URL(req.url, 'http://127.0.0.1/').pathname
        const data = files.get(key + (path === '/' ? '/index.html' : decodeURIComponent(path)))
        if (path === '/favicon.ico' && !data) {
          res.writeHead(204)
          res.end()
          return
        }
        requests.push({ key, path, status: data ? 200 : 404, bytes: data?.body.length ?? 0 })
        if (!data) {
          res.writeHead(404)
          res.end()
          return
        }
        res.writeHead(200, data.headers)
        res.end(data.body)
      })
      await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
      servers.push(server)
      origins[key] = 'http://127.0.0.1:' + server.address().port + '/'
    }
  return {
    origins,
    requests,
    close() {
      for (const s of servers) {
        s.close()
        s.closeAllConnections()
      }
    },
  }
}
