// 14 号票验收条件：「全仓只有一处构造默认外观实例」（CLAUDE.md「四条接缝」：各处各自 new 一份会让
// getTextureUrl/getSampleUrl 的内部缓存实际失效）。
//
// 扫描范围刻意排除 `*.test.mts`——单元测试需要各自 `new DefaultSkin()` 来获得互不共享缓存状态的
// 实例（`DefaultSkin.test.mts` 就是这么做的，见该文件顶部注释），这是测试基础设施的合理需要，
// 这条规则约束的是**生产代码**只应该有一个真正被应用消费的单例，不是"整个进程生命周期里只准调用
// 一次构造函数"。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const srcDir = fileURLToPath(new URL('../', import.meta.url))

function listFilesRecursive(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) out.push(...listFilesRecursive(full))
    else if (/\.(ts|svelte)$/.test(entry) && !entry.endsWith('.test.mts') && !entry.endsWith('.test.ts')) {
      out.push(full)
    }
  }
  return out
}

test('全仓（排除测试文件）只有一处 `new DefaultSkin(`，且落在 src/skin/index.ts', () => {
  const files = listFilesRecursive(srcDir)
  assert.ok(files.length > 0)

  const hits: Array<{ file: string; line: number }> = []
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    const lines = text.split('\n')
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes('new DefaultSkin(')) hits.push({ file, line: i + 1 })
    }
  }

  assert.equal(hits.length, 1, `期望全仓恰好 1 处 \`new DefaultSkin(\`，实际找到 ${hits.length} 处：\n${hits.map((h) => `${h.file}:${h.line}`).join('\n')}`)
  assert.ok(hits[0].file.endsWith(path.join('skin', 'index.ts')), `唯一的构造点应该在 src/skin/index.ts，实际在 ${hits[0].file}`)
})
