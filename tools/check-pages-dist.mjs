#!/usr/bin/env node
// 80 号票：`npm run build:pages` 产物的验收检查（发布到公开仓之前跑一遍）。
//
//   node tools/check-pages-dist.mjs [目录=dist-pages] [前缀=/osu-next/]
//
// 检查：没有 .map 文件、JS / CSS 里没有 sourceMappingURL 注释、JS / CSS / HTML 里没有 `__ow*` 测试钩子（issue #4）；根目录有 LICENSE、THIRD-PARTY-NOTICES.md、空的 .nojekyll；
// index.html 与 CSS 里每一处站内资源路径都带前缀；JS 里没有以 `/assets/` 开头（漏了前缀）的字符串。
// 最后打印总大小与最大的 10 个文件。有任何一条不满足就非零退出。

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { extname, join, relative, resolve } from 'node:path'

const dir = resolve(process.argv[2] ?? 'dist-pages')
const prefix = process.argv[3] ?? '/osu-next/'
if (!existsSync(join(dir, 'index.html'))) {
  console.error(`${dir} 里没有 index.html（先 npm run build:pages）`)
  process.exit(2)
}

/** @type {{ path: string; size: number }[]} */
const files = []
;(function walk(d) {
  for (const entry of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, entry.name)
    if (entry.isDirectory()) walk(p)
    else files.push({ path: relative(dir, p).split('\\').join('/'), size: statSync(p).size })
  }
})(dir)

const problems = []
const fail = (msg) => problems.push(msg)

const maps = files.filter((f) => f.path.endsWith('.map'))
if (maps.length) fail(`有 source map 文件 ${maps.length} 个：${maps.slice(0, 5).map((f) => f.path).join('、')}`)

// issue #4：测试钩子（`window.__ow*`）不得进发布产物。它们由 vite.config.ts 的 __OW_TEST_HOOKS__ 在默认构建与 Pages 构建里整段剥掉；
// 这里按名字查 JS、CSS、HTML，任何一处出现都不通过。
for (const f of files) {
  if (!['.js', '.mjs', '.css', '.html'].includes(extname(f.path))) continue
  const hooks = readFileSync(join(dir, f.path), 'utf8').match(/__ow[A-Za-z0-9_]*/g)
  if (hooks) fail(`${f.path} 里有 ${hooks.length} 处测试钩子 ${[...new Set(hooks)].slice(0, 3).join('、')} …（发布产物不得含 __ow*，见 vite.config.ts）`)
}

for (const f of files) {
  const ext = extname(f.path)
  if (ext !== '.js' && ext !== '.mjs' && ext !== '.css') continue
  const text = readFileSync(join(dir, f.path), 'utf8')
  if (/[/*]#\s*sourceMappingURL=/.test(text)) fail(`${f.path} 里有 sourceMappingURL 注释`)
  if (ext === '.css') {
    for (const m of text.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)) {
      const u = m[2]
      if (/^(data:|#|https?:)/.test(u)) continue
      if (!u.startsWith(prefix)) fail(`${f.path} 的 CSS url(${u}) 没带前缀 ${prefix}`)
    }
  } else {
    // 构建器把资源地址写成 base + 相对路径，漏了前缀的会以 "/assets/ 开头的字符串出现。
    const bad = text.match(/["'`]\/assets\/[^"'`]*/g)
    if (bad) fail(`${f.path} 里有没带前缀的 /assets/ 字符串：${[...new Set(bad)].slice(0, 3).join('、')}`)
  }
}

for (const name of ['LICENSE', 'THIRD-PARTY-NOTICES.md', '.nojekyll']) {
  if (!files.some((f) => f.path === name)) fail(`根目录缺 ${name}`)
}
const nojekyll = files.find((f) => f.path === '.nojekyll')
if (nojekyll && nojekyll.size !== 0) fail(`.nojekyll 应为空文件，实际 ${nojekyll.size} 字节`)

const html = readFileSync(join(dir, 'index.html'), 'utf8')
const refs = [...html.matchAll(/\b(?:src|href)\s*=\s*(["'])([^"']+)\1/g)].map((m) => m[2])
if (refs.length === 0) fail('index.html 里没有任何 src / href')
for (const u of refs) {
  if (/^(data:|#|https?:|mailto:)/.test(u)) continue
  if (!u.startsWith(prefix)) fail(`index.html 的引用 ${u} 没带前缀 ${prefix}`)
  else if (!existsSync(join(dir, u.slice(prefix.length)))) fail(`index.html 引用的 ${u} 在产物里不存在`)
}

const total = files.reduce((sum, f) => sum + f.size, 0)
const mb = (n) => `${(n / 1024 / 1024).toFixed(2)} MB`
console.log(`${dir}：${files.length} 个文件，共 ${mb(total)}（${total} 字节）`)
console.log('最大的 10 个文件：')
for (const f of [...files].sort((a, b) => b.size - a.size).slice(0, 10)) console.log(`  ${mb(f.size).padStart(9)}  ${f.path}`)
console.log(`index.html 引用 ${refs.length} 处：${refs.join('、')}`)

if (problems.length) {
  console.error(`\n不通过（${problems.length} 条）：`)
  for (const p of problems) console.error(`  - ${p}`)
  process.exit(1)
}
console.log('\n产物检查通过：无 .map、无 sourceMappingURL，LICENSE / THIRD-PARTY-NOTICES.md / .nojekyll 在位，index.html 与 CSS 的资源路径都带前缀。')
