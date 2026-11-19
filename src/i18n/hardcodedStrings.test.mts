// 33 段 A：硬编码中文扫描（票面验收「无硬编码的界面文案（有测试或扫描）」）。
//
// 两件事：
//   1. 扫描器自己的行为（夹具）：字符串 / 模板字符串 / `.svelte` 的模板文字、属性值、表达式、`<style>` 里的 CJK 字面量要报；
//      注释、纯拉丁文字、转义写法不报。
//   2. 全仓棘轮：扫 `src/**/*.svelte` 与 `src/**/*.ts`（`src/i18n/` 与 `.mts` 除外），
//      「有 CJK 字面量的文件」必须恰好等于 `src/i18n/unmigrated/*.txt` 里登记的名单——
//      · 名单之外出现新的硬编码文件 ⇒ 红（新代码不许写硬编码文案，走 `src/i18n/strings/`）；
//      · 名单里的文件已经没有硬编码 ⇒ 红（迁移完的区域删掉自己的行）。
//      名单按区域分文件（B 选歌 / C 设置与 mods / D 游玩链与其余），各段只改自己的那份，互不冲突。**关票时全部名单必须为空**
//      （每份里不剩一行路径；空文件可以删）。
//
// 规则（brief「扫描规则」）：注释以外的 CJK 字面量一律不许留。可能到达界面的（含经通知、toast、错误卡显示的错误文案）进 `*Strings`；
// 到不了界面的（内部异常、console）改写成英文。确需在代码里放 CJK 字符且不是文案（如检测 CJK 的正则范围）时写 `\uXXXX` 转义。

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, relative, extname } from 'node:path'
import { findCjkLiterals } from './hardcodedScan.mts'

test('扫描器 .ts：字符串、模板字符串、正则里的 CJK 要报；注释与转义不报', () => {
  // 一个带插值的模板字符串是头、尾两段字面量，各报一次；这里只比报到的行号（去重）。
  const lines = (text: string): number[] => [...new Set(findCjkLiterals('x.ts', text).map((hit) => hit.line))]
  assert.deepEqual(lines(`const a = '设置'`), [1])
  assert.deepEqual(lines('const a = `已导入 ${n} 项`'), [1])
  assert.deepEqual(lines('const a = `${n} 项`'), [1])
  assert.deepEqual(lines('const a = "かな"\nconst b = "한글"'), [1, 2])
  assert.deepEqual(lines('const re = /[一-龥]/'), [1])
  assert.deepEqual(lines(`// 设置\n/* 设置 */\nconst a = 'Settings' // 设置`), [])
  assert.deepEqual(lines(`const a = '\\u8bbe\\u7f6e'`), [])
  assert.deepEqual(lines(`const url = 'https://example.com/a' // 注释里有 // 和中文`), [])
})

test('扫描器 .svelte：模板文字、属性值、表达式里的字面量、<script>、<style> 里的 CJK 要报；HTML 注释与脚本注释不报', () => {
  const lines = (text: string): number[] => [...new Set(findCjkLiterals('x.svelte', text).map((hit) => hit.line))]
  assert.deepEqual(lines('<button>设置</button>'), [1])
  assert.deepEqual(lines('<button aria-label="设置">x</button>'), [1])
  assert.deepEqual(lines(`<p>{ok ? '开' : 'on'}</p>`), [1])
  assert.deepEqual(lines('<p>{`共 ${n} 项`}</p>'), [1])
  assert.deepEqual(lines(`<script lang="ts">\n  const label: string = '设置'\n</script>`), [2])
  assert.deepEqual(lines(`<style>\n  .a::after { content: '中'; }\n</style>`), [2])
  assert.deepEqual(lines('<!-- 设置 -->\n<p>Settings</p>'), [])
  assert.deepEqual(lines(`<script lang="ts">\n  // 设置\n  /* 设置 */\n  const a = 'Settings'\n</script>\n<style>\n  /* 设置 */\n  p { color: red; }\n</style>`), [])
})

const repoRoot = fileURLToPath(new URL('../../', import.meta.url))
const srcRoot = join(repoRoot, 'src')
const unmigratedDir = join(srcRoot, 'i18n', 'unmigrated')

function walk(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      if (full === join(srcRoot, 'i18n')) continue
      walk(full, out)
    } else if (['.ts', '.svelte'].includes(extname(full))) {
      out.push(full)
    }
  }
}

const rel = (file: string): string => relative(repoRoot, file).replace(/\\/g, '/')

/** 读 `unmigrated/*.txt`：每行一个仓库相对路径，`#` 开头与空行忽略。返回 路径 → 它所在的名单文件。 */
function readUnmigrated(): Map<string, string> {
  const owner = new Map<string, string>()
  let names: string[] = []
  try {
    names = readdirSync(unmigratedDir).filter((name) => name.endsWith('.txt'))
  } catch {
    names = [] // 目录删光意味着全部迁移完
  }
  for (const name of names) {
    for (const raw of readFileSync(join(unmigratedDir, name), 'utf8').split('\n')) {
      const line = raw.trim()
      if (line === '' || line.startsWith('#')) continue
      const earlier = owner.get(line)
      assert.equal(earlier, undefined, `${line} 同时出现在 ${earlier} 与 ${name}：一个文件只属于一个段`)
      owner.set(line, name)
    }
  }
  return owner
}

test('全仓棘轮：有硬编码 CJK 字面量的文件恰好等于「未迁移」名单', () => {
  const files: string[] = []
  walk(srcRoot, files)
  assert.ok(files.length > 100, '扫描到的文件数过少，walk() 的路径可能不对')

  const hardcoded = new Map<string, number>()
  for (const file of files) {
    const hits = findCjkLiterals(file, readFileSync(file, 'utf8'))
    if (hits.length > 0) hardcoded.set(rel(file), hits.length)
  }
  const listed = readUnmigrated()

  const newViolations = [...hardcoded.keys()].filter((path) => !listed.has(path))
  const staleRows = [...listed.keys()].filter((path) => !hardcoded.has(path))

  assert.deepEqual(
    newViolations,
    [],
    `这些文件有硬编码中文字面量且不在 src/i18n/unmigrated/ 名单里：把文案迁进 src/i18n/strings/（可能到达界面）或改成英文（到不了界面）：\n  ${newViolations.join('\n  ')}`,
  )
  assert.deepEqual(
    staleRows,
    [],
    `这些文件已经没有硬编码中文字面量（或已删除），从 src/i18n/unmigrated/ 名单里删掉它们的行：\n  ${staleRows.join('\n  ')}`,
  )
})
