// 候选资格：上游 CandidateFilter.cs 的判定逐条钉住。夹具手写。
import test from 'node:test'
import assert from 'node:assert/strict'
import { diagnose, eligible, hasTag, lnRatio } from './filter.ts'
import { diff, filters, set } from './fixtures.mts'

const ok = (d = diff(), s = set(), f = filters()) => eligible(s, d, f)

test('基线：默认条件下，4 星 120 s 的 osu 难度合格', () => {
  assert.equal(ok(), true)
})

test('模式不同不合格', () => {
  assert.equal(ok(diff({ mode: 'taiko' })), false)
  assert.equal(ok(diff({ mode: 'taiko' }), set(), filters({ mode: 'taiko' })), true)
})

test('mania 键数：只比难度自己的键数（round(cs)）；maniaKeys 为 null = 不限；非 mania 不看键数', () => {
  const m4 = diff({ mode: 'mania', keys: 4 })
  assert.equal(ok(m4, set(), filters({ mode: 'mania', maniaKeys: 4 })), true)
  assert.equal(ok(m4, set(), filters({ mode: 'mania', maniaKeys: 7 })), false)
  assert.equal(ok(m4, set(), filters({ mode: 'mania', maniaKeys: null })), true)
  assert.equal(ok(diff({ keys: 0 }), set(), filters({ mode: 'osu', maniaKeys: 7 })), true)
})

test('星级：闭区间两端都算；上限 null 不限', () => {
  const f = filters({ stars: [3, 5] })
  assert.equal(ok(diff({ stars: 3 }), set(), f), true)
  assert.equal(ok(diff({ stars: 5 }), set(), f), true)
  assert.equal(ok(diff({ stars: 2.99 }), set(), f), false)
  assert.equal(ok(diff({ stars: 5.01 }), set(), f), false)
  assert.equal(ok(diff({ stars: 12 }), set(), filters({ stars: [3, null] })), true)
  assert.equal(ok(diff({ stars: 2.9 }), set(), filters({ stars: [3, null] })), false)
})

test('时长：闭区间；上限 null 不限', () => {
  const f = filters({ lengthSec: [60, 180] })
  assert.equal(ok(diff({ lengthSec: 60 }), set(), f), true)
  assert.equal(ok(diff({ lengthSec: 180 }), set(), f), true)
  assert.equal(ok(diff({ lengthSec: 59 }), set(), f), false)
  assert.equal(ok(diff({ lengthSec: 181 }), set(), f), false)
  assert.equal(ok(diff({ lengthSec: 9999 }), set(), filters({ lengthSec: [60, null] })), true)
})

test('年份：取集合的 ranked_date ?? submitted_date 年份，闭区间；没有日期按 0 年处理（上游 ?.Year ?? 0），被挡掉', () => {
  const f = filters({ years: [2015, 2020] })
  assert.equal(ok(diff(), set({ year: 2015 }), f), true)
  assert.equal(ok(diff(), set({ year: 2020 }), f), true)
  assert.equal(ok(diff(), set({ year: 2014 }), f), false)
  assert.equal(ok(diff(), set({ year: 2021 }), f), false)
  assert.equal(ok(diff(), set({ year: null }), f), false)
})

test('状态：由类别决定（leaderboard = ranked/approved/qualified/loved；ranked = ranked/approved；any 全收）', () => {
  assert.equal(ok(diff(), set({ status: 'pending' })), false)
  assert.equal(ok(diff(), set({ status: 'loved' })), true)
  assert.equal(ok(diff(), set({ status: 'loved' }), filters({ category: 'ranked' })), false)
  assert.equal(ok(diff(), set({ status: 'approved' }), filters({ category: 'ranked' })), true)
  assert.equal(ok(diff(), set({ status: 'graveyard' }), filters({ category: 'any' })), true)
  assert.equal(ok(diff(), set({ status: 'graveyard' }), filters({ category: 'graveyard' })), true)
})

test('排除 tag 是硬条件，不分大小写；包含 tag 至少命中一个；不填包含 tag 不限', () => {
  const tagged = set({ tags: ['Stream', 'jump'] })
  assert.equal(ok(diff(), tagged, filters({ excludeTags: ['stream'] })), false)
  assert.equal(ok(diff(), tagged, filters({ excludeTags: ['gimmick'] })), true)
  assert.equal(ok(diff(), tagged, filters({ includeTags: ['JUMP', 'tech'] })), true)
  assert.equal(ok(diff(), tagged, filters({ includeTags: ['tech'] })), false)
  assert.equal(ok(diff(), set({ tags: [] }), filters({ includeTags: ['tech'] })), false)
})

test('relaxIncludeTags 只放宽「包含」，不放宽「排除」', () => {
  const tagged = set({ tags: ['stream'] })
  const f = filters({ includeTags: ['tech'], excludeTags: ['stream'] })
  assert.equal(eligible(tagged, diff(), f, { relaxIncludeTags: true }), false)
  const g = filters({ includeTags: ['tech'] })
  assert.equal(eligible(tagged, diff(), g), false)
  assert.equal(eligible(tagged, diff(), g, { relaxIncludeTags: true }), true)
})

test('hasTag：多词 tag 按连续词匹配（上游用复合 tag 表，这里不搬表），不分大小写，下划线当空格', () => {
  assert.equal(hasTag(['stream', 'practice', 'jump'], 'Stream Practice'), true)
  assert.equal(hasTag(['stream', 'practice'], 'stream_practice'), true)
  assert.equal(hasTag(['practice', 'stream'], 'stream practice'), false)
  assert.equal(hasTag(['stream', 'jump', 'practice'], 'stream practice'), false)
  assert.equal(hasTag(['streams'], 'stream'), false, '不做子串匹配')
  assert.equal(hasTag(['a'], '   '), false)
})

test('lnRatio：长条数 / max(1, 圆圈数 + 长条数)', () => {
  assert.equal(lnRatio(diff({ circles: 60, sliders: 40 })), 0.4)
  assert.equal(lnRatio(diff({ circles: 0, sliders: 0 })), 0)
  assert.equal(lnRatio(diff({ circles: 0, sliders: 5 })), 1)
  assert.equal(lnRatio(diff({ circles: 3, sliders: 1 })), 0.25)
})

test('LN 比例区间：只有 mania 生效，闭区间；null = 不限', () => {
  const m = diff({ mode: 'mania', keys: 4, circles: 60, sliders: 40 }) // 0.4
  const base = { mode: 'mania' as const, maniaKeys: 4 }
  assert.equal(ok(m, set(), filters({ ...base, lnRatio: [0.4, 0.5] })), true)
  assert.equal(ok(m, set(), filters({ ...base, lnRatio: [0.3, 0.4] })), true)
  assert.equal(ok(m, set(), filters({ ...base, lnRatio: [0.41, 1] })), false)
  assert.equal(ok(m, set(), filters({ ...base, lnRatio: [0, 0.39] })), false)
  assert.equal(ok(m, set(), filters({ ...base, lnRatio: null })), true)
  // 非 mania：圆圈 / 滑条的比例不是长条，区间不生效
  assert.equal(ok(diff({ circles: 1, sliders: 99 }), set(), filters({ lnRatio: [0, 0.1] })), true)
})

test('一个集合里只有部分难度合格时，按难度判：同一个集合，这张过，那张不过', () => {
  const s = set({ difficulties: [diff({ beatmapId: 1, stars: 2 }), diff({ beatmapId: 2, stars: 4 }), diff({ beatmapId: 3, stars: 7 })] })
  assert.deepEqual(s.difficulties.filter((d) => eligible(s, d, filters())).map((d) => d.beatmapId), [2])
})

test('在线号 ≤ 0 的难度或集合（数据不全）不合格', () => {
  assert.equal(ok(diff({ beatmapId: 0 })), false)
  assert.equal(ok(diff(), set({ setId: 0 })), false)
})

test('diagnose：漏斗数字——集合数、合格难度数、状态不符的集合数、tag 不符的集合数（状态先判，判掉的不再算 tag）', () => {
  const sets = [
    set({ setId: 1, difficulties: [diff({ beatmapId: 11, stars: 4 }), diff({ beatmapId: 12, stars: 9 })] }), // 1 个合格
    set({ setId: 2, status: 'pending', tags: ['x'] }), // 状态不符
    set({ setId: 3, tags: ['bad'] }), // tag 不符（排除）
    set({ setId: 4, difficulties: [diff({ beatmapId: 41, stars: 4 }), diff({ beatmapId: 42, stars: 3.5 })] }), // 2 个合格
  ]
  assert.deepEqual(diagnose(sets, filters({ excludeTags: ['bad'] })), { sets: 4, eligibleDiffs: 3, statusMissed: 1, tagMissed: 1 })
  assert.deepEqual(diagnose([set({ tags: ['a'] })], filters({ includeTags: ['b'] })), { sets: 1, eligibleDiffs: 0, statusMissed: 0, tagMissed: 1 })
})
