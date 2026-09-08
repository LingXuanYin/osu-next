import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TEXTURE_CATALOGUE } from './catalogue.ts'
import { auditAchromatic } from './colourAudit.ts'

const DATA_URI_PREFIX = 'data:image/svg+xml;base64,'

test('总表非空，且每条 build() 都产出合法的 svg data URI', () => {
  const names = Object.keys(TEXTURE_CATALOGUE)
  assert.ok(names.length > 0)
  for (const name of names) {
    const uri = TEXTURE_CATALOGUE[name].build()
    assert.ok(uri.startsWith(DATA_URI_PREFIX), `${name} 没有产出 svg data URI`)
    const decoded = atob(uri.slice(DATA_URI_PREFIX.length))
    assert.match(decoded, /^<svg /, `${name} 解码后不是 <svg 开头`)
    assert.match(decoded, /<\/svg>$/, `${name} 解码后不是 </svg> 结尾`)
  }
})

test('每条纹理生成的 SVG 都是纯 ASCII（svgDataUri 内部已经 assertAscii，这里再从总表层面兜底一次，防止未来有生成器绕过 svgDataUri 直接拼字符串）', () => {
  for (const [name, entry] of Object.entries(TEXTURE_CATALOGUE)) {
    const uri = entry.build()
    for (let i = 0; i < uri.length; i++) {
      assert.ok(uri.charCodeAt(i) <= 0x7f, `${name} 的 data URI 含非 ASCII 字符`)
    }
  }
})

test('标记为 tintable 的纹理，其全部 fill/stroke/stop-color 都是无彩色', () => {
  const failures: string[] = []
  for (const [name, entry] of Object.entries(TEXTURE_CATALOGUE)) {
    if (!entry.tintable) continue
    const uri = entry.build()
    const decoded = atob(uri.slice(DATA_URI_PREFIX.length))
    const result = auditAchromatic(decoded)
    if (!result.ok) {
      failures.push(`${name}: ${result.offenders.map((o) => o.value).join(', ')}`)
    }
  }
  assert.deepEqual(failures, [], `以下 tintable 纹理含非无彩色 fill/stroke/stop-color：\n${failures.join('\n')}`)
})

test('总表里同时存在 tintable 与非 tintable 的纹理（不是形式主义地全标一个值）', () => {
  const values = Object.values(TEXTURE_CATALOGUE).map((e) => e.tintable)
  assert.ok(values.includes(true), '应该至少有一个 tintable 纹理')
  assert.ok(values.includes(false), '应该至少有一个非 tintable 纹理')
})

test('四个模式相关的逻辑名前缀都能在总表里找到至少一条', () => {
  const names = Object.keys(TEXTURE_CATALOGUE)
  assert.ok(names.some((n) => n === 'hitcircle'), 'osu!standard')
  assert.ok(names.some((n) => n.startsWith('taiko-')), 'taiko')
  assert.ok(names.some((n) => n.startsWith('catch-')), 'catch')
  assert.ok(names.some((n) => n.startsWith('mania-')), 'mania')
  assert.ok(names.some((n) => n.startsWith('cursor')), 'cursor（osu!/catch 共用）')
})
