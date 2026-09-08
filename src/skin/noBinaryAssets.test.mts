// 14 号票验收条件：「默认皮肤目录下无任何二进制文件（有一条测试扫描并断言）」。
//
// 这里递归扫描整个 `src/skin/`（本票的文件所有权范围），断言：(1) 每个文件的扩展名都在允许的
// 纯文本源码/文档白名单里；(2) 文件内容本身确实是合法 UTF-8 文本、不含空字节——双重校验，
// 防止"有人把一张 .png 改名成 .ts 塞进来"这种绕过扩展名检查的情况。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const skinDir = fileURLToPath(new URL('.', import.meta.url))

// `.ini` 补于 15 号票（skin.ini 解析）：`src/skin/fixtures/skin-ini/` 下的官方测试夹具本身就是
// 纯文本 `key: value` 配置片段（ppy 自造的合成夹具，MIT，随仓库可提交，CLAUDE.md 已明确允许），
// 不是这条规则要拦的"二进制资源"——第二个测试仍然会校验它们是合法 UTF-8、不含空字节。
const ALLOWED_EXTENSIONS = new Set(['.ts', '.mts', '.md', '.ini'])

function listFilesRecursive(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) out.push(...listFilesRecursive(full))
    else out.push(full)
  }
  return out
}

test('src/skin/ 下每个文件的扩展名都是纯文本源码（.ts/.mts）、文档（.md）或纯文本夹具（.ini）', () => {
  const files = listFilesRecursive(skinDir)
  assert.ok(files.length > 0, '扫描到 0 个文件，路径可能不对')
  const offenders = files.filter((f) => !ALLOWED_EXTENSIONS.has(path.extname(f)))
  assert.deepEqual(offenders, [], `发现非白名单扩展名的文件：\n${offenders.join('\n')}`)
})

test('src/skin/ 下每个文件的字节内容都是合法 UTF-8 文本，且不含空字节（防止改扩展名伪装成源码的二进制文件）', () => {
  const files = listFilesRecursive(skinDir)
  const offenders: string[] = []
  for (const file of files) {
    const buffer = readFileSync(file)
    if (buffer.includes(0)) {
      offenders.push(`${file}：含空字节`)
      continue
    }
    const text = buffer.toString('utf8')
    const roundTrip = Buffer.from(text, 'utf8')
    if (!roundTrip.equals(buffer)) {
      offenders.push(`${file}：不是合法 UTF-8（decode→encode 往返字节不一致）`)
    }
  }
  assert.deepEqual(offenders, [])
})
