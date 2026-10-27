// 46d 修复（字体路径）的守卫单测：字体文件的引用不依赖 node_modules 位于哪一级。
//
// 直接证明的三件事，只读源文件与 Node 的解析，不跑浏览器：
//   1. src/app.css 与 design/_tokens.css 的 @font-face 都是 109 块（非零：判据不能是空的）。
//   2. src/app.css 的每个 src 都是包名形式（不以 . 或 / 开头），且 Node 从 src/ 出发能解析到一个存在的文件。
//      包名形式在任何目录布局下都能解析；相对路径只在 node_modules 恰好位于仓库根时才找得到。
//   3. design/_tokens.css 的块去掉 ../node_modules/ 前缀后，与 src/app.css 逐块相同。
//      design/ 保留相对路径：它的读者是磁盘上直接打开的 design/*.html 的浏览器，只认相对路径。
//
// 拔线：副本里把 src/app.css 的一个 url 改回 ../node_modules/…，第 2 条必须红。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const APP_CSS = new URL('../app.css', import.meta.url)
const DESIGN_TOKENS_CSS = new URL('../../design/_tokens.css', import.meta.url)
const EXPECTED_BLOCKS = 109
const PARENT_PREFIX = 'url(../node_modules/'

/** 一份 CSS 里全部 @font-face 块的正文（空白折叠）。先剥注释：注释里提到 @font-face 的不算。 */
function fontFaceBlocks(file: URL): string[] {
  const text = readFileSync(fileURLToPath(file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  return [...text.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1].replace(/\s+/g, ' ').trim())
}

/** 块里 src 的 url() 参数，去掉可能有的引号。 */
function srcOf(block: string): string {
  const m = block.match(/src:\s*url\(\s*(['"]?)([^'")]+)\1\s*\)/)
  assert.ok(m, `@font-face 块里找不到 src: url(...)：${block}`)
  return m[2].trim()
}

test('src/app.css 与 design/_tokens.css 的 @font-face 都是 109 块（非零）', () => {
  const app = fontFaceBlocks(APP_CSS)
  const design = fontFaceBlocks(DESIGN_TOKENS_CSS)
  assert.ok(app.length > 0, 'src/app.css 没解析出任何 @font-face，正则或路径可能不对')
  assert.equal(app.length, EXPECTED_BLOCKS, 'src/app.css 的 @font-face 块数不是 109；增删字体时同步改这里与 design/_tokens.css')
  assert.equal(design.length, EXPECTED_BLOCKS, 'design/_tokens.css 的 @font-face 块数不是 109')
})

test('src/app.css 的每个 src 都是包名形式，且 Node 从 src/ 能解析到存在的文件', () => {
  const fromSrc = createRequire(APP_CSS)
  const problems: string[] = []
  for (const block of fontFaceBlocks(APP_CSS)) {
    const spec = srcOf(block)
    if (spec.startsWith('.') || spec.startsWith('/')) {
      problems.push(`不是包名形式：${spec}`)
      continue
    }
    let resolved: string
    try {
      resolved = fromSrc.resolve(spec)
    } catch {
      problems.push(`从 src/ 解析不到：${spec}`)
      continue
    }
    if (!existsSync(resolved) || !statSync(resolved).isFile()) problems.push(`解析到的文件不存在：${spec} → ${resolved}`)
  }
  assert.deepEqual(problems, [], `以下 src 不是包名形式，或解析不到存在的文件：\n  ${problems.join('\n  ')}`)
})

test('design/_tokens.css 与 src/app.css 的 @font-face 块去掉 ../node_modules/ 前缀后逐块相同', () => {
  const strip = (block: string): string => block.split(PARENT_PREFIX).join('url(')
  const app = fontFaceBlocks(APP_CSS).map(strip)
  const design = fontFaceBlocks(DESIGN_TOKENS_CSS).map(strip)
  assert.deepEqual(design, app, 'design/_tokens.css 与 src/app.css 的 @font-face 块（去掉 ../node_modules/ 前缀后）不同')
})
