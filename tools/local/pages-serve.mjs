#!/usr/bin/env node
// 80 号票：在本机把 `dist-pages/` 当 GitHub Pages 项目站点来服务（子路径、无跨源隔离头、缺文件真 404）。
//
//   node tools/local/pages-serve.mjs [目录=dist-pages] [端口=42790] [--prefix /osu-next/]
//   → http://127.0.0.1:<端口>/osu-next/
//
// 不用 `vite preview --mode pages`：它是 SPA 回落（缺文件也回 index.html、状态 200），会把「产物里有一处引用没带前缀」读成没事；
// Pages 上同一处是 404。这里只服务 `<前缀>/` 之下的文件，别处一律 404；`<前缀>`（缺末尾斜杠）跳转到带斜杠的地址，目录回 index.html，
// 与 Pages 一致。不发 COOP / COEP（Pages 设不了这两个头），所以页面里 `crossOriginIsolated === false`。
// 也导出给 `pages-shot.mjs` 在进程内起（不留子进程，没有 PID 要收）。

import { createServer } from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.md': 'text/markdown; charset=utf-8',
}

/** 返回 `{ server, url, close }`。`dir` 是产物目录，`prefix` 形如 `/osu-next/`。 */
export function startPagesServer({ dir, port, prefix = '/osu-next/', host = '127.0.0.1' }) {
  const root = resolve(dir)
  if (!existsSync(join(root, 'index.html'))) throw new Error(`${root} 里没有 index.html（先 npm run build:pages）`)
  const server = createServer((req, res) => {
    const send = (status, body, type = 'text/plain; charset=utf-8', extra = {}) => {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-cache', ...extra })
      res.end(body)
    }
    let pathname
    try {
      pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname)
    } catch {
      return send(400, 'bad request')
    }
    if (pathname === prefix.slice(0, -1)) return send(301, '', 'text/plain', { Location: prefix })
    if (!pathname.startsWith(prefix)) return send(404, `404 not under ${prefix}\n`)
    let file = normalize(join(root, pathname.slice(prefix.length)))
    if (file !== root && !file.startsWith(root + sep)) return send(403, 'forbidden')
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
    if (!existsSync(file)) return send(404, '404 not found\n')
    send(200, readFileSync(file), MIME[extname(file).toLowerCase()] ?? 'application/octet-stream')
  })
  return new Promise((resolveStart, rejectStart) => {
    server.once('error', rejectStart)
    // 端口传 0 时由系统分配；地址要按实际绑定的端口写。
  server.listen(port, host, () => {
    const addr = server.address()
    const bound = addr && typeof addr === 'object' ? addr.port : port
    resolveStart({ server, url: `http://${host}:${bound}${prefix}`, close: () => new Promise((r) => server.close(() => r())) })
  })
  })
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const args = process.argv.slice(2)
  const p = args.indexOf('--prefix')
  const prefix = p >= 0 ? args.splice(p, 2)[1] : '/osu-next/'
  const [dir = 'dist-pages', port = '42790'] = args
  const { url } = await startPagesServer({ dir, port: Number(port), prefix })
  console.log(`serving ${resolve(dir)} at ${url}（Ctrl+C 结束）`)
}
