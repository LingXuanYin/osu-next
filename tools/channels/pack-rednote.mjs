#!/usr/bin/env node
// 把 `dist-rednote/`（`vite build --mode rednote` 的产物）打成小红书小工具上传用的 zip：`dist-rednote.zip`，index.html 在 zip 根。
// 打包前按小工具规范做一遍机械自检，任何一条不过就退出非 0、不出包：
//   - 入口：根目录有且只有一个 index.html；文件类型在白名单内；
//   - index.html：没有内联脚本、没有 type="module"、没有 http(s) 外链、没有 <base> / iframe / CSP meta；
//   - 脚本：没有 import / export 语句、没有模块 Worker、没有 eval / new Function / WebAssembly；
//   - 体积：zip ≤ 10 MiB（建议 ≤ 2 MiB，超了只提示）。
// 用法：node tools/channels/pack-rednote.mjs
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, extname } from 'node:path'
import { zipSync } from 'fflate'

const root = resolve(import.meta.dirname, '../..')
const dist = join(root, 'dist-rednote')
const out = join(root, 'dist-rednote.zip')
const MIB = 1024 * 1024
const ALLOWED = new Set(['.html', '.css', '.js', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.mp3', '.m4a', '.aac', '.wav', '.mp4', '.woff', '.woff2', '.json'])

const errors = []
const warnings = []

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]))
}

const files = walk(dist).map((f) => relative(dist, f).split('\\').join('/'))
if (!files.includes('index.html')) errors.push('index.html is not at the package root')
if (files.filter((f) => f.endsWith('.html')).length !== 1) errors.push('the package must contain exactly one .html file')
for (const f of files) if (!ALLOWED.has(extname(f).toLowerCase())) errors.push(`file type not allowed: ${f}`)

const html = readFileSync(join(dist, 'index.html'), 'utf8')
const htmlNoComments = html.replace(/<!--[\s\S]*?-->/g, '')
for (const m of htmlNoComments.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
  if (!/\bsrc=/.test(m[1]) || m[2].trim()) errors.push('index.html has an inline <script>')
  if (/type="module"/.test(m[1])) errors.push('index.html has a module script')
  if (/src="(\/|https?:)/.test(m[1])) errors.push('index.html script src is not relative')
}
if (/(src|href)="(https?:)?\/\//.test(htmlNoComments)) errors.push('index.html references an external URL')
if (/<base\b|<iframe\b|<object\b|http-equiv="Content-Security-Policy"/i.test(htmlNoComments)) errors.push('index.html has <base>, <iframe>, <object> or a CSP meta')
if (/\son[a-z]+="/.test(htmlNoComments)) errors.push('index.html has an inline event handler')
if (!/viewport-fit=cover/.test(html)) errors.push('viewport meta lacks viewport-fit=cover')

for (const f of files.filter((f) => f.endsWith('.js'))) {
  const code = readFileSync(join(dist, f), 'utf8')
  if (/(^|[;\n}])\s*(import\s*[{*\w][^;]*from\s*["']|export\s*\{)/.test(code)) errors.push(`${f}: has an ES module import / export statement`)
  if (/\bimport\.meta\b/.test(code)) errors.push(`${f}: uses import.meta`)
  if (/new Worker\(|new SharedWorker\(/.test(code)) errors.push(`${f}: constructs a Worker`)
  if (/\beval\(|new Function\(|WebAssembly\./.test(code)) errors.push(`${f}: uses eval / new Function / WebAssembly`)
  const size = statSync(join(dist, f)).size
  if (size > 2 * MIB) warnings.push(`${f}: ${(size / MIB).toFixed(2)} MiB of script (includes the ~1.3 MiB base64 bundled beatmap)`)
}

if (errors.length) {
  for (const e of errors) console.error(`ERROR: ${e}`)
  process.exit(1)
}

const entries = Object.fromEntries(files.map((f) => [f, readFileSync(join(dist, f))]))
const zip = zipSync(entries, { level: 9 })
writeFileSync(out, zip)
if (zip.length > 10 * MIB) {
  console.error(`ERROR: zip is ${(zip.length / MIB).toFixed(2)} MiB; hard limit is 10 MiB`)
  process.exit(1)
}
if (zip.length > 2 * MIB) warnings.push(`zip is ${(zip.length / MIB).toFixed(2)} MiB; recommended target is 2 MiB`)
for (const w of warnings) console.warn(`WARN: ${w}`)
console.log(`OK: ${relative(root, out)} (${files.length} files, ${(zip.length / MIB).toFixed(2)} MiB)`)
