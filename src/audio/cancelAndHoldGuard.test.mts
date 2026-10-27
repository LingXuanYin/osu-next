// 守卫（28e，DEBTS D278）：src/ 下只有 paramCurve.ts 的注释可以提到打断曲线的那个 API，代码里一处都不许用。
//
// 做法照 src/design/fontFaceSrc.test.mts：只读源文件，不跑浏览器。
// 空判据报错：扫到的文件数为 0 时失败，路径错了不能让它空过。
// 拔线：副本里把 paramCurve.ts 的函数体改回打断 API（tools/local/mut-copy.mjs 建的副本），本文件的用例必须红。
//
// 关键字在本文件里不写出来，由拼接得到，免得守卫扫到自己。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC_DIR = fileURLToPath(new URL('../', import.meta.url))
const SHARED_FILE = fileURLToPath(new URL('./paramCurve.ts', import.meta.url))
const FORBIDDEN = ['cancel', 'AndHoldAtTime'].join('')
const TEXT_FILE = /\.(ts|mts|js|mjs|svelte|css|html|json|md|svg)$/

function walk(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else if (TEXT_FILE.test(name)) out.push(full)
  }
  return out
}

test('守卫：src/ 下除了 paramCurve.ts 的注释，没有任何地方提到打断曲线的那个 API（判据非空）', () => {
  const files = walk(SRC_DIR)
  assert.ok(files.length > 0, `守卫扫到的文件数为 0（${SRC_DIR}），判据是空的`)
  assert.ok(files.includes(SHARED_FILE), '守卫没有扫到 paramCurve.ts')

  const offenders: string[] = []
  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/)
    lines.forEach((line, index) => {
      if (!line.includes(FORBIDDEN)) return
      const isComment = /^\s*(\/\/|\/\*|\*)/.test(line)
      if (file === SHARED_FILE && isComment) return
      offenders.push(`${relative(SRC_DIR, file)}:${index + 1}: ${line.trim()}`)
    })
  }
  assert.deepEqual(offenders, [], `以下位置出现了不许用的打断曲线 API：\n  ${offenders.join('\n  ')}`)
})
