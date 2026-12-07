// 漫游过滤条件的缺省值与读回校验。设置读回来是原样对象，被改坏的项要回到缺省而不是带进引擎。
import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_ROAM_FILTERS, sanitizeRoamFilters, type RoamFilters } from './types.ts'

const D = DEFAULT_ROAM_FILTERS

test('缺省值：上游 AppSettings 的探索度 0.45、池大小 5；时长不限（#87 PR-C：漫游台的时长分段缺省「不限」）；星级 3–5、自动匹配开；缺省类别是有排行榜的', () => {
  assert.equal(D.exploration, 0.45)
  assert.equal(D.listSize, 5)
  assert.deepEqual(D.lengthSec, [0, null])
  assert.equal(D.autoStars, true)
  assert.deepEqual(D.stars, [3, 5])
  assert.equal(D.category, 'leaderboard')
  assert.equal(D.maniaKeys, null)
  assert.equal(D.lnRatio, null)
})

test('缺省对象冻结：设置单例把它当缺省值直接返回，不能被原地改坏', () => {
  assert.ok(Object.isFrozen(D))
  assert.ok(Object.isFrozen(D.stars))
  assert.ok(Object.isFrozen(D.includeTags))
})

test('sanitize：不是对象、null、数组 -> 缺省', () => {
  for (const raw of [undefined, null, 5, 'x', [], true]) assert.deepEqual(sanitizeRoamFilters(raw), D)
})

test('sanitize：合法值原样通过（含不限的上限 null、mania 键数、LN 区间、tag 列表）', () => {
  const good: RoamFilters = {
    mode: 'mania',
    maniaKeys: 4,
    stars: [2.5, null],
    autoStars: false,
    years: [2015, 2024],
    lengthSec: [60, null],
    category: 'ranked',
    includeTags: ['stream', 'jump practice'],
    excludeTags: ['gimmick'],
    lnRatio: [0.2, 0.9],
    exploration: 0.7,
    listSize: 8,
    source: 'mixed',
  }
  assert.deepEqual(sanitizeRoamFilters(JSON.parse(JSON.stringify(good))), good)
})

test('#199 谱面来源：缺省在线；老设置里没有这一项、或值不认识，读回来都是在线（老用户行为不变）；三档原样通过', () => {
  assert.equal(D.source, 'online')
  const { source: _drop, ...legacy } = { ...D, mode: 'taiko' as const }
  void _drop
  assert.equal(sanitizeRoamFilters(legacy).source, 'online')
  assert.equal(sanitizeRoamFilters({ ...D, source: 'cloud' }).source, 'online')
  for (const source of ['online', 'mixed', 'local'] as const) assert.equal(sanitizeRoamFilters({ ...D, source }).source, source)
})

test('sanitize：坏的项各自回缺省，好的项保留', () => {
  const out = sanitizeRoamFilters({
    mode: 'banana',
    maniaKeys: 4.5,
    stars: 'x',
    autoStars: 'yes',
    years: [2024, 2010],
    lengthSec: [-5, 100],
    category: 'nope',
    includeTags: 'stream',
    excludeTags: ['ok', 3, '', '  '],
    lnRatio: [0.9, 0.1],
    exploration: 7,
    listSize: 0,
  })
  assert.equal(out.mode, D.mode)
  assert.equal(out.maniaKeys, null)
  assert.deepEqual(out.stars, D.stars)
  assert.equal(out.autoStars, D.autoStars, '不是布尔值回缺省')
  assert.deepEqual(out.years, [2010, 2024], '颠倒的区间交换，不丢')
  assert.deepEqual(out.lengthSec, [0, 100], '负数下限夹到 0')
  assert.equal(out.category, D.category)
  assert.deepEqual(out.includeTags, [])
  assert.deepEqual(out.excludeTags, ['ok'], '非字符串与空串丢掉')
  assert.deepEqual(out.lnRatio, [0.1, 0.9])
  assert.equal(out.exploration, 1, '探索度夹到 0..1')
  assert.equal(out.listSize, D.listSize)
})

test('sanitize：键数只认 1..18 的整数；NaN / Infinity 不进来；tag 去重（不分大小写）并限长', () => {
  assert.equal(sanitizeRoamFilters({ mode: 'mania', maniaKeys: 7 }).maniaKeys, 7)
  assert.equal(sanitizeRoamFilters({ maniaKeys: 0 }).maniaKeys, null)
  assert.equal(sanitizeRoamFilters({ maniaKeys: 19 }).maniaKeys, null)
  assert.deepEqual(sanitizeRoamFilters({ stars: [Number.NaN, 4] }).stars, D.stars)
  assert.deepEqual(sanitizeRoamFilters({ stars: [1, Infinity] }).stars, [1, null], '上限无穷大 = 不限')
  assert.equal(sanitizeRoamFilters({ exploration: Number.NaN }).exploration, D.exploration)
  assert.deepEqual(sanitizeRoamFilters({ includeTags: ['Stream', 'stream', ' STREAM '] }).includeTags, ['Stream'])
  assert.equal(sanitizeRoamFilters({ includeTags: ['x'.repeat(200)] }).includeTags[0]!.length, 40)
})
