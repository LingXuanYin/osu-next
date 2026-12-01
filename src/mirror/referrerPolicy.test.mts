// 守卫：页面不得设 `no-referrer`（#31）。镜像站（Mino 的下载）靠浏览器默认的 `Referer` 认出这个站点，没有它会返回 403；
// 浏览器默认 `strict-origin-when-cross-origin` 跨源时只发源站，够用。浏览器侧的实测在 `tests/31-mirror-listing.spec.ts`（读真实请求的 Referer）。
// 这里是静态一半：页面壳、构建配置、静态托管的响应头文件、源码里都不出现 Referrer-Policy 的设置。
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8')

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}

/** 设 Referrer-Policy 的几种写法：meta、响应头、`referrerpolicy` 属性、fetch 的 `referrerPolicy` / `referrer` 选项。 */
const POLICY_SETTING = /name\s*=\s*["']referrer["']|referrer-policy|referrerpolicy|no-referrer/i

test('页面壳、构建配置、静态托管的头文件里没有 Referrer-Policy 设置', () => {
  const files = ['index.html', 'vite.config.ts', ...['public/_headers', 'public/_redirects', 'public/headers.json'].filter((p) => existsSync(join(ROOT, p)))]
  for (const f of files) assert.doesNotMatch(read(f), POLICY_SETTING, `${f} 设了 Referrer-Policy`)
})

test('源码里没有设 Referrer-Policy 的写法（镜像模块的注释除外：它们在说明为什么不能设）', () => {
  const srcRoot = join(ROOT, 'src')
  const offenders = walk(srcRoot)
    .filter((f) => /\.(svelte|ts)$/.test(f) && !f.endsWith('.d.ts'))
    .filter((f) => !relative(srcRoot, f).split(sep).includes('mirror'))
    .filter((f) => POLICY_SETTING.test(readFileSync(f, 'utf8')))
    .map((f) => relative(ROOT, f))
  assert.deepEqual(offenders, [])
})

test('镜像请求只传 signal：不写 headers / referrerPolicy / referrer / credentials（自定义头会触发 CORS 预检）', () => {
  const code = read('src/mirror/mirrorClient.ts').replace(/\/\/.*$/gm, '')
  const fetchCalls = [...code.matchAll(/deps\.fetch\(.*\)$/gm)].map((m) => m[0])
  assert.ok(fetchCalls.length >= 2, '搜索与下载各一处 deps.fetch')
  for (const call of fetchCalls) assert.match(call, /\{ signal: scope\.signal \}\)$/, call)
})
