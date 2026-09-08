// `design/_tokens.css` 与 `src/app.css` 必须**逐字同步**——前者驱动 `design/` 下的静态设计稿，
// 后者驱动真实应用，两边是同一套令牌的两份副本。多张票的验收条都写着「两处必须同步」，
// 但在 2026-09-09 之前**没有任何东西检查它**。
//
// 结果是它真的漂了：`design/_tokens.css` 里留着一处 `Menu/*.cs` 路径通配（那个 `/*` 会让
// `check-style-blocks` 的两条检查同时失效），而 `src/app.css` 那份早已修掉。两份文件不同步、
// 且没有任何机制会发现——07 号票是靠**手动**对着 `design/` 跑一次门禁才偶然揪出来的。
//
// 这条测试把「靠人记得」换成「改错了就红」。

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const repoRoot = new URL('../', import.meta.url)

/** 抽出一份 CSS 里所有自定义属性声明。值按空白折叠后比较，避免纯排版差异造成假失败。 */
function readTokens(relativePath: string): Map<string, string> {
  const text = readFileSync(fileURLToPath(new URL(relativePath, repoRoot)), 'utf8')
  // 先剥掉块注释：注释里出现的 `--foo: bar;` 只是说明文字，不是声明。
  const withoutComments = text.replace(/\/\*[\s\S]*?\*\//g, '')
  const out = new Map<string, string>()
  for (const match of withoutComments.matchAll(/(--[a-zA-Z0-9-]+)\s*:\s*([^;]+);/g)) {
    out.set(match[1], match[2].replace(/\s+/g, ' ').trim())
  }
  return out
}

test('design/_tokens.css 与 src/app.css 的令牌集合完全一致（名字不多不少）', () => {
  const design = readTokens('design/_tokens.css')
  const app = readTokens('src/app.css')

  assert.ok(design.size > 0, 'design/_tokens.css 没解析出任何令牌，正则或路径可能不对')

  const onlyInDesign = [...design.keys()].filter((k) => !app.has(k)).sort()
  const onlyInApp = [...app.keys()].filter((k) => !design.has(k)).sort()

  assert.deepEqual(
    { onlyInDesign, onlyInApp },
    { onlyInDesign: [], onlyInApp: [] },
    '两份令牌文件的令牌名不一致。新增令牌必须同时写进两份文件——' +
      '只改一份会让设计稿与真实应用悄悄长成两个样子。'
  )
})

test('design/_tokens.css 与 src/app.css 里同名令牌的取值也一致', () => {
  const design = readTokens('design/_tokens.css')
  const app = readTokens('src/app.css')

  const mismatched = [...design.entries()]
    .filter(([name, value]) => app.has(name) && app.get(name) !== value)
    .map(([name, value]) => `${name}\n    design/_tokens.css: ${value}\n    src/app.css:        ${app.get(name)}`)

  assert.deepEqual(
    mismatched,
    [],
    `以下令牌两处取值不同：\n  ${mismatched.join('\n  ')}\n` +
      '设计稿与应用必须用同一个数值，否则设计稿验收过的观感在应用里不成立。'
  )
})
