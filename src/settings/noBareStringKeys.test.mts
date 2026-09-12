// 32 号票：机械核对 CLAUDE.md「设置键一律经常量访问，全仓无裸字符串键」与 `schema.ts` 头注释的
// 访问方式约束（`store.ts` 的 API 一律接整个 `SETTINGS_SCHEMA.xxx` 定义对象，不接字符串字面量）。
//
// 做法：`schema.ts` 是唯一允许出现设置键字符串字面量的文件；扫描仓库里其余全部 `.ts`/`.mts`/
// `.svelte` 文件（剥掉块注释与行注释后），任何一处被引号（`'`/`"`/`` ` ``）包住、且与某个设置键
// 完全同名的字符串字面量都判定为违规——正确写法永远是 `SETTINGS_SCHEMA.xxx` 属性访问，从不需要
// 手写这串字符本身。
//
// 已核实的一处潜在混淆点：`src/mods/panelSettings.ts`（22 号票、本票不拥有）用的是它自己独立的
// 存储键 `'hotkeyStyle'`/`'textSearchStartsActive'`，与本文件 `SETTINGS_SCHEMA` 里登记的镜像键
// `modSelectHotkeyStyle`/`modSelectTextSearchStartsActive`（`schema.ts` 头注释已说明"登记同名同
// 默认值的镜像键，但不迁移读写路径"）是两串不同的字符串，不会被这条扫描误伤，也确实互不相通——
// 这是已知的、写在 `schema.ts` 里的跨票缺口，见本票最终报告。

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, relative, extname } from 'node:path'
import { SETTINGS_SCHEMA } from './schema.ts'

const repoRoot = fileURLToPath(new URL('../../', import.meta.url))
const schemaFile = fileURLToPath(new URL('./schema.ts', import.meta.url))

const SCAN_DIRS = ['src', 'tests']
const SCAN_EXTENSIONS = new Set(['.ts', '.mts', '.svelte'])
const SKIP_DIR_NAMES = new Set(['node_modules', 'dist', '.git'])

function walk(dir: string, out: string[]): void {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return // 目录不存在（比如仓库当前还没有 tests/ 下某子目录）不是本测试要核实的事。
  }
  for (const entry of entries) {
    if (SKIP_DIR_NAMES.has(entry)) continue
    const full = join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) {
      walk(full, out)
    } else if (SCAN_EXTENSIONS.has(extname(full))) {
      out.push(full)
    }
  }
}

/** 剥掉块注释与行注释——只是为了减少"文档里提到键名"这类误报，不追求处理字符串内含
 *  `//`/`` /* ``（本仓风格未见这种写法）等边角场景的完美正确性。 */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

test('全仓（schema.ts 之外）不出现裸字符串设置键', () => {
  const keys = Object.keys(SETTINGS_SCHEMA)
  assert.ok(keys.length > 0, 'SETTINGS_SCHEMA 不应该是空的，测试本身的前提条件不成立')
  const pattern = new RegExp(`(['"\`])(${keys.join('|')})\\1`, 'g')

  const files: string[] = []
  for (const dir of SCAN_DIRS) walk(join(repoRoot, dir), files)
  assert.ok(files.length > 10, '扫描到的文件数过少，说明 walk() 的路径可能不对')

  const violations: string[] = []
  for (const file of files) {
    if (file === schemaFile) continue
    const text = stripComments(readFileSync(file, 'utf8'))
    const matches = text.match(pattern)
    if (matches) {
      violations.push(`${relative(repoRoot, file).replace(/\\/g, '/')}: ${[...new Set(matches)].join(', ')}`)
    }
  }

  assert.deepEqual(
    violations,
    [],
    `以下文件出现了裸字符串设置键，应改用 SETTINGS_SCHEMA.xxx 属性访问：\n  ${violations.join('\n  ')}`,
  )
})
