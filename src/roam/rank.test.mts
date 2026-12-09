// 打分：上游 RecommendationEngine.cs:155 的公式逐项对绝对值（#218 起熟悉度三项的权重是本仓的，见 rank.ts 文件头）。random 注入成常数 / 已知序列。夹具手写。
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildProfile, EMPTY_PROFILE, type ProfileHistoryEntry, type RoamProfile } from './profile.ts'
import {
  appendOnly,
  EXPLORATION_WEIGHT,
  FAMILIARITY_DROP,
  favoriteMappers,
  LENGTH_WEIGHT,
  MAPPER_WEIGHT,
  rankCandidates,
  rerankTail,
  seededRandom,
  SKIP_MAPPER_CAP,
  SKIP_MAPPER_PENALTY,
  STAR_WEIGHT,
  TAG_WEIGHT,
  type RankContext,
} from './rank.ts'
import { diff, filters, set } from './fixtures.mts'
import type { RoamCard } from './types.ts'

const near = (a: number, b: number): void => assert.ok(Math.abs(a - b) < 1e-9, `${a} !~ ${b}`)
const ctx = (over: Partial<RankContext> = {}): RankContext => ({
  filters: filters({ stars: [3, 5], exploration: 0 }),
  profile: EMPTY_PROFILE,
  excludeSetIds: new Set(),
  spentSetIds: new Set(),
  random: () => 0.5,
  ...over,
})
const profile = (over: Partial<RoamProfile> = {}): RoamProfile => ({ ...EMPTY_PROFILE, ...over })
const one = (s = set(), c = ctx()): RoamCard => {
  const r = rankCandidates([s], c)
  assert.equal(r.length, 1)
  return r[0]!
}

test('#218 权重：星级 0.2、时长 0.3、谱师 0.5（熟悉度三项合计仍是 1），tag 0.12、探索 0.55 照上游；熟悉度 1 − 探索度（上游 1 − 0.55·探索度）', () => {
  assert.deepEqual([STAR_WEIGHT, LENGTH_WEIGHT, MAPPER_WEIGHT, TAG_WEIGHT, EXPLORATION_WEIGHT, FAMILIARITY_DROP], [0.2, 0.3, 0.5, 0.12, 0.55, 1])
  near(STAR_WEIGHT + LENGTH_WEIGHT + MAPPER_WEIGHT, 1)
})

test('星级贴合：中心 4、半径 1。4 星满分 0.2；3.5 星 0.5 * 0.2 = 0.1；边上 3 星是 0（只有星级项，探索度 0，没有画像）', () => {
  near(one(set({ difficulties: [diff({ stars: 4 })] })).score, 0.2)
  near(one(set({ difficulties: [diff({ stars: 3.5 })] })).score, 0.1)
  near(one(set({ difficulties: [diff({ stars: 3 })] })).score, 0)
})

test('探索项：探索度 0.45、random 恒 0.5：熟悉权重 1 - 0.45 = 0.55；4 星得 0.55*0.2 + 0.45*0.55*0.5 = 0.23375', () => {
  const c = ctx({ filters: filters({ stars: [3, 5], exploration: 0.45 }) })
  near(one(set(), c).score, 0.23375)
})

test('全部分项（探索度 0.2、random 0）：星级 1、时长贴合 1-30/180、谱师 3 次（封顶 3 -> 1）、tag 命中 1/2 -> 0.8*(0.2 + 0.8333..*0.3 + 1*0.5) + 0.5*0.12 = 0.82', () => {
  const c = ctx({
    filters: filters({ stars: [3, 5], exploration: 0.2, includeTags: ['a', 'b'] }),
    profile: profile({ preferredLengthSec: 150, mapperFrequency: new Map([['mapper', 3], ['other', 6]]) }),
    random: () => 0,
  })
  const card = one(set({ tags: ['a'], creator: 'MAPPER', difficulties: [diff({ stars: 4, lengthSec: 120 })] }), c)
  near(card.score, 0.82)
  assert.equal(card.reason, 'tags')
  near(card.starFit, 1)
})

test('#218 理由：tag 命中 > 常打的谱师（画像里 ≥ 2 次）> 换换口味（探索项压过口味项）> 合你的曲长偏好（时长贴合 ≥ 0.85）> 星级贴合', () => {
  const p = profile({ mapperFrequency: new Map([['mapper', 2], ['x', 40]]), preferredLengthSec: 120 })
  assert.equal(one(set(), ctx({ profile: p })).reason, 'mapper', '2 次就算常打，不再被「次数 / 最大频次 > 0.3」卡住（2/40 = 0.05）')
  assert.equal(one(set(), ctx({ profile: p, relaxTags: true, filters: filters({ stars: [3, 5], exploration: 0, includeTags: ['a'] }) })).reason, 'mapper', 'tag 没命中时 tagFit 为 0，不是 tags')
  assert.equal(one(set({ tags: ['a'] }), ctx({ profile: p, filters: filters({ stars: [3, 5], exploration: 0, includeTags: ['a'] }) })).reason, 'tags')
  assert.equal(one(set({ creator: 'Stranger', difficulties: [diff({ lengthSec: 140 })] }), ctx({ profile: p })).reason, 'length', '差 20 s：1 - 20/180 = 0.89')
  assert.equal(one(set({ creator: 'Stranger', difficulties: [diff({ lengthSec: 160 })] }), ctx({ profile: p })).reason, 'stars', '差 40 s：0.78，不够')
  assert.equal(one(set()).reason, 'stars')
  const far = ctx({ profile: p, filters: filters({ stars: [3, 5], exploration: 1 }), random: () => 0.9 })
  assert.equal(one(set({ creator: 'Stranger', difficulties: [diff({ lengthSec: 125 })] }), far).reason, 'explore', '探索度 1：口味项归零，只剩随机项')
  assert.equal(one(set(), far).reason, 'mapper', '常打的谱师照实标')
})

test('#218 探索度 0 时永远不标「换换口味」：星级贴合很低、没有任何口味信号的卡也是「星级贴合」（反正在区间里）', () => {
  assert.equal(one(set({ difficulties: [diff({ stars: 3.2 })] })).reason, 'stars') // 上游：星级分 0.2 < 0.5 -> 探索
  assert.equal(one(set({ difficulties: [diff({ stars: 3 })] }), ctx({ random: () => 1 })).reason, 'stars')
  const low = ctx({ filters: filters({ stars: [3, 5], exploration: 0.1 }), random: () => 0.1 })
  assert.equal(one(set({ difficulties: [diff({ stars: 4 })] }), low).reason, 'stars', '探索度 0.1：0.055*0.1 远小于口味项')
})

test('#218 谱师分：次数 / min(最大频次, 3)，封顶 1（上游次数 / 最大频次）', () => {
  const p = profile({ mapperFrequency: new Map([['once', 1], ['twice', 2], ['fav', 30]]) })
  const at = (creator: string): number => one(set({ creator, difficulties: [diff({ stars: 3 })] }), ctx({ profile: p })).score // 星级项 0
  near(at('fav'), MAPPER_WEIGHT)
  near(at('twice'), (2 / 3) * MAPPER_WEIGHT)
  near(at('once'), (1 / 3) * MAPPER_WEIGHT)
  near(at('nobody'), 0)
  const small = profile({ mapperFrequency: new Map([['a', 1], ['b', 2]]) })
  // 最大频次不到 3 时按最大频次。
  near(one(set({ creator: 'a', difficulties: [diff({ stars: 3 })] }), ctx({ profile: small })).score, MAPPER_WEIGHT / 2)
})

/** 合成画像：100 条官方 Best（4.0–5.0★，120 s），其中 30 条是同一位谱师 fav（占 30%），其余 70 位各一次。 */
function bestProfile(): RoamProfile {
  const official = Array.from({ length: 100 }, (_, i) => ({ md5: `b${i}`, beatmapId: i + 1, stars: 4 + (i % 11) / 10, lengthMs: 120_000, creator: i < 30 ? 'fav' : `s${i}` }))
  return buildProfile([], [], 'osu', null, [], official)
}

test('#218 量化（常打谱师占 Best 30%，探索度 0）：fav 的谱面排进前几，区间边上的也压过正中的陌生谱师；同星级同时长的陌生谱师低 0.5', () => {
  const p = bestProfile()
  assert.equal(p.mapperFrequency.get('fav'), 30)
  const [lo, hi] = p.suggestedStars!
  const mid = (lo + hi) / 2
  const f = filters({ stars: [lo, hi], exploration: 0 })
  const d = (id: number, stars: number, lengthSec = 125) => [diff({ beatmapId: id, md5: `x${id}`, stars, lengthSec })]
  const sets = [
    ...Array.from({ length: 10 }, (_, i) => set({ setId: 10 + i, creator: `x${i}`, difficulties: d(100 + i, mid + (i - 5) * 0.05, 120 + i * 5) })),
    set({ setId: 1, creator: 'fav', difficulties: d(1, mid) }),
    set({ setId: 2, creator: 'Stranger', difficulties: d(2, mid) }),
    set({ setId: 3, creator: 'FAV', difficulties: d(3, lo + 0.05) }),
    set({ setId: 4, creator: 'fav', difficulties: d(4, hi - 0.05, 200) }),
  ]
  const ranked = rankCandidates(sets, ctx({ filters: f, profile: p }))
  assert.deepEqual(ranked.slice(0, 3).map((c) => c.set.setId).sort(), [1, 3, 4], 'fav 的三张占前三（上游权重下区间边上那张排倒数第二）')
  assert.ok(ranked.slice(0, 3).every((c) => c.reason === 'mapper'))
  const score = (id: number): number => ranked.find((c) => c.set.setId === id)!.score
  near(score(1) - score(2), MAPPER_WEIGHT) // 上游权重下只差 0.15
  assert.ok(score(3) - score(2) > 0.25, `区间边上的 fav ${score(3)} 压过正中的陌生谱师 ${score(2)}`)
  assert.ok(ranked.slice(3).every((c) => c.reason !== 'explore'), '探索度 0：其余的卡没有一张标「换换口味」')
})

test('#218 探索度 100%：口味项归零，常打谱师的谱面不再压过随机项（上游熟悉度还留 0.45，口味项最多 0.36 压在少数几集上）', () => {
  const p = profile({ mapperFrequency: new Map([['fav', 9]]), preferredLengthSec: 120 })
  const seq = [0.3, 0.6]
  let i = 0
  const c = ctx({ profile: p, filters: filters({ stars: [3, 5], exploration: 1 }), random: () => seq[i++]! })
  const ranked = rankCandidates([set({ setId: 1, creator: 'fav', difficulties: [diff({ beatmapId: 1, lengthSec: 120 })] }), set({ setId: 2, creator: 'other', difficulties: [diff({ beatmapId: 2, lengthSec: 300 })] })], c)
  assert.deepEqual(ranked.map((x) => [x.set.setId, x.reason]), [[2, 'explore'], [1, 'mapper']], '只看随机：0.33 > 0.165')
})

test('#218 跳过不再拉低星级中心：本模式连跳四张正中星级的谱面之后，正中的谱面分数不变、仍排在区间边上的前面', () => {
  const skip = (i: number): ProfileHistoryEntry => ({ setId: 900 + i, md5: `s${i}`, stars: 4, mode: 'osu', outcome: 'skipped', at: 1000 + i, creator: `skipped${i}`, lengthSec: 120, keys: 0 })
  const before = buildProfile([], [], 'osu', null, [])
  const after = buildProfile([], [], 'osu', null, [0, 1, 2, 3].map(skip))
  const sets = [set({ setId: 1, creator: 'edge', difficulties: [diff({ beatmapId: 1, stars: 4.8 })] }), set({ setId: 2, creator: 'centre', difficulties: [diff({ beatmapId: 2, stars: 4 })] })]
  const a = rankCandidates(sets, ctx({ profile: before }))
  const b = rankCandidates(sets, ctx({ profile: after }))
  assert.deepEqual(b.map((c) => c.set.setId), [2, 1])
  near(b[0]!.score, a[0]!.score)
})

test('每个集合只取分数最高的那张难度；不合格的难度不参与（星级区间外）', () => {
  const s = set({ difficulties: [diff({ beatmapId: 1, stars: 3.2 }), diff({ beatmapId: 2, stars: 4 }), diff({ beatmapId: 3, stars: 4.9 }), diff({ beatmapId: 4, stars: 6 })] })
  assert.equal(one(s).diff.beatmapId, 2)
})

test('同一集合里分数并列，取先出现的那张（上游 > 严格大于）', () => {
  const s = set({ difficulties: [diff({ beatmapId: 1, stars: 3.5 }), diff({ beatmapId: 2, stars: 4.5 })] })
  assert.equal(one(s).diff.beatmapId, 1)
})

test('fresh 排在 spent 前：即使 spent 分数更高；玩过的难度（md5 在画像里）也算 spent，同集合里 fresh 的难度优先', () => {
  const fresh = set({ setId: 1, difficulties: [diff({ beatmapId: 11, stars: 3.5 })] })
  const spent = set({ setId: 2, difficulties: [diff({ beatmapId: 21, stars: 4 })] })
  const played = set({ setId: 3, difficulties: [diff({ beatmapId: 31, stars: 4, md5: 'played' })] })
  const ranked = rankCandidates([spent, played, fresh], ctx({ spentSetIds: new Set([2]), profile: profile({ playedMd5: new Set(['played']) }) }))
  assert.deepEqual(ranked.map((c) => [c.set.setId, c.tier]), [[1, 'fresh'], [2, 'spent'], [3, 'spent']])
  const mixed = set({ setId: 4, difficulties: [diff({ beatmapId: 41, stars: 4, md5: 'played' }), diff({ beatmapId: 42, stars: 3.5, md5: 'new' })] })
  const card = rankCandidates([mixed], ctx({ profile: profile({ playedMd5: new Set(['played']) }) }))[0]!
  assert.equal(card.diff.beatmapId, 42)
  assert.equal(card.tier, 'fresh')
})

test('md5 为空（镜像没给 checksum）的难度不会因为「玩过的空串」被判 spent', () => {
  const card = one(set({ difficulties: [diff({ md5: '' })] }), ctx({ profile: profile({ playedMd5: new Set(['']) }) }))
  assert.equal(card.tier, 'fresh')
})

test('excludeSetIds 里的集合不出现；不合格的集合也不出现', () => {
  const sets = [set({ setId: 1 }), set({ setId: 2 }), set({ setId: 3, status: 'pending' })]
  assert.deepEqual(rankCandidates(sets, ctx({ excludeSetIds: new Set([1]) })).map((c) => c.set.setId), [2])
})

test('同分时保持输入顺序（排序稳定）', () => {
  const sets = [7, 3, 9, 1].map((id) => set({ setId: id }))
  assert.deepEqual(rankCandidates(sets, ctx()).map((c) => c.set.setId), [7, 3, 9, 1])
})

test('random 只在合格难度上按输入顺序消耗：探索度 1，序列 0.2、0.8：熟悉度 0，0.55*r -> 0.11 / 0.44，后者排前面', () => {
  const seq = [0.2, 0.8]
  let i = 0
  const c = ctx({ filters: filters({ stars: [3, 5], exploration: 1 }), random: () => seq[i++]! })
  const sets = [set({ setId: 1 }), set({ setId: 9, status: 'pending' }), set({ setId: 2 })]
  const ranked = rankCandidates(sets, c)
  assert.equal(i, 2, '不合格的集合不消耗随机数')
  assert.deepEqual(ranked.map((x) => x.set.setId), [2, 1])
  near(ranked[0]!.score, 0.44)
  near(ranked[1]!.score, 0.11)
})

test('星级上限「不限」：贴合度的区间退到画像的建议区间；没有画像就取 [下限, 下限 + 2]', () => {
  const f = filters({ stars: [3, null], exploration: 0 })
  near(one(set({ difficulties: [diff({ stars: 4 })] }), ctx({ filters: f })).score, STAR_WEIGHT) // [3,5]：中心 4
  const p = profile({ suggestedStars: [4, 5] })
  near(one(set({ difficulties: [diff({ stars: 4.5 })] }), ctx({ filters: f, profile: p })).score, STAR_WEIGHT) // 中心 4.5 半径 0.5
  near(one(set({ difficulties: [diff({ stars: 4 })] }), ctx({ filters: f, profile: p })).score, 0)
})

test('星级区间很窄时半径下限 0.2（上游 Math.Max(0.2, …)）：[4, 4.1] 中心 4.05，4 星偏 0.05 -> 1 - 0.05/0.2 = 0.75', () => {
  const c = ctx({ filters: filters({ stars: [4, 4.1], exploration: 0 }) })
  near(one(set({ difficulties: [diff({ stars: 4 })] }), c).score, 0.75 * STAR_WEIGHT)
})

test('放宽包含 tag：没命中的集合只有放宽时才入选，并标 relaxed；命中的不标', () => {
  const f = filters({ stars: [3, 5], exploration: 0, includeTags: ['x'] })
  const sets = [set({ setId: 1, tags: ['x'] }), set({ setId: 2, tags: [] })]
  assert.deepEqual(rankCandidates(sets, ctx({ filters: f })).map((c) => c.set.setId), [1])
  const relaxed = rankCandidates(sets, ctx({ filters: f, relaxTags: true }))
  assert.deepEqual(relaxed.map((c) => [c.set.setId, c.relaxed]), [[1, false], [2, true]])
})

test('seededRandom：同种子同序列、落在 [0,1)；不同种子序列不同', () => {
  const a = seededRandom(42)
  const b = seededRandom(42)
  const seqA = Array.from({ length: 5 }, a)
  assert.deepEqual(seqA, Array.from({ length: 5 }, b))
  assert.ok(seqA.every((v) => v >= 0 && v < 1))
  assert.notDeepEqual(seqA, Array.from({ length: 5 }, seededRandom(43)))
})

// ---- appendOnly：已上屏的卡只加不换 ----

const card = (setId: number, beatmapId = setId * 10): RoamCard => ({ set: set({ setId }), diff: diff({ beatmapId }), score: 1, starFit: 1, reason: 'stars', tier: 'fresh', relaxed: false })

test('appendOnly：已有的卡顺序与对象身份都不变，只从尾部补到 limit；ranked 里已在列表的集合被跳过', () => {
  const current = [card(1), card(2)]
  const out = appendOnly(current, [card(2, 99), card(3), card(4), card(5)], 4)
  assert.deepEqual(out.map((c) => c.set.setId), [1, 2, 3, 4])
  assert.equal(out[0], current[0])
  assert.equal(out[1], current[1], '同集合的另一张难度不换掉已上屏的卡')
})

test('appendOnly：不超过 limit；ranked 里重复的集合只补一次；列表已满或超过 limit（设置调小）时一张不撤、一张不补', () => {
  assert.deepEqual(appendOnly([], [card(1), card(1, 11), card(2)], 5).map((c) => c.set.setId), [1, 2])
  const full = [card(1), card(2), card(3)]
  assert.deepEqual(appendOnly(full, [card(4)], 3), full)
  assert.deepEqual(appendOnly(full, [card(4)], 2), full)
  assert.deepEqual(appendOnly(full, [], 5), full)
})

test('appendOnly 返回新数组，不改传入的', () => {
  const current = [card(1)]
  const out = appendOnly(current, [card(2)], 3)
  assert.notEqual(out, current)
  assert.equal(current.length, 1)
})

// ---- #120：口味（历史与本会话）进排序 -----------------------------------------------------------------------------------------

test('#120 星级口味中心：在过滤区间之内把分数往口味中心拉，拉的份量 = 0.5 × 权重（权重按样本数渐进）', () => {
  // 区间 [3,5]：中心 4、半径 1。口味中心 4.8。
  const at = (stars: number, tasteWeight: number): number =>
    one(set({ difficulties: [diff({ stars })] }), ctx({ profile: profile({ tasteStars: 4.8, tasteWeight }) })).score
  // 权重 0.4：份量 0.2。4.8 星：区间贴合 0.2、口味贴合 1 -> 0.2*0.8 + 1*0.2 = 0.36；4 星：1*0.8 + 0.2*0.2 = 0.84。
  near(at(4.8, 0.4), 0.36 * STAR_WEIGHT)
  near(at(4, 0.4), 0.84 * STAR_WEIGHT)
  // 权重 1：份量 0.5。
  near(at(4.8, 1), 0.6 * STAR_WEIGHT)
  near(at(4, 1), 0.6 * STAR_WEIGHT)
  // 没有口味中心：照旧只看区间。
  near(one(set({ difficulties: [diff({ stars: 4.8 })] })).score, 0.2 * STAR_WEIGHT)
})

test('#120 时长与谱师两项乘口味权重（少样本时轻一些）：权重 0.5 -> 0.2 + 0.5*(1-30/180)*0.3 + 0.5*1*0.5 = 0.575', () => {
  const c = ctx({ profile: profile({ preferredLengthSec: 150, mapperFrequency: new Map([['mapper', 3], ['other', 6]]), tasteWeight: 0.5 }) })
  near(one(set({ creator: 'MAPPER', difficulties: [diff({ stars: 4, lengthSec: 120 })] }), c).score, 0.575)
})

test('#120 跳过的负反馈：同一位谱师扣一点（轻），有上限；扣完照样按分数排（#218 起星级不扣）', () => {
  near(SKIP_MAPPER_PENALTY, 0.08)
  const p = profile({ skipMappers: new Map([['mapper', 1]]) })
  const c = ctx({ profile: p })
  near(one(set({ creator: 'Mapper', difficulties: [diff({ stars: 4 })] }), c).score, STAR_WEIGHT - 0.08)
  near(one(set({ creator: 'Other', difficulties: [diff({ stars: 4 })] }), c).score, STAR_WEIGHT)
  // 上限
  const heavy = profile({ skipMappers: new Map([['mapper', 9]]) })
  near(one(set({ creator: 'Mapper', difficulties: [diff({ stars: 4 })] }), ctx({ profile: heavy })).score, STAR_WEIGHT - SKIP_MAPPER_CAP)
  // 排序：两位谱师星级一样，跳过过的那位排到后面
  const ranked = rankCandidates([set({ setId: 1, creator: 'Mapper' }), set({ setId: 2, creator: 'Other' })], c)
  assert.deepEqual(ranked.map((x) => x.set.setId), [2, 1])
})

test('#120 历史里玩过 / 跳过的集合（avoidSetIds）算 spent：排在没给过的之后', () => {
  const ranked = rankCandidates([set({ setId: 1 }), set({ setId: 2, difficulties: [diff({ stars: 3.5 })] })], ctx({ profile: profile({ avoidSetIds: new Set([1]) }) }))
  assert.deepEqual(ranked.map((c) => [c.set.setId, c.tier]), [[2, 'fresh'], [1, 'spent']])
})

test('#120 rerankTail：钉住的卡原位不动；其余位置按新的排名重填（同一张难度、分数理由没变时沿用原来的卡对象）；排名不够时用原来没钉住的卡补；张数不变', () => {
  const current = [card(1), card(2), card(3), card(4), card(5)]
  const pinned = (_c: RoamCard, i: number): boolean => i === 0 || i === 2
  const out = rerankTail(current, [card(7), card(4), card(9)], pinned)
  assert.deepEqual(out.map((c) => c.set.setId), [1, 7, 3, 4, 9])
  assert.equal(out[0], current[0])
  assert.equal(out[2], current[2])
  assert.equal(out[3], current[3], '同一张难度：沿用已上屏的卡对象')
  const short = rerankTail(current, [card(8)], pinned)
  assert.deepEqual(short.map((c) => c.set.setId), [1, 8, 3, 2, 4], '排名只给了一张：剩下的位置按原顺序用原来没钉住的卡')
  assert.deepEqual(rerankTail(current, [card(1), card(3)], pinned).map((c) => c.set.setId), [1, 2, 3, 4, 5], '排名里是已钉住的集合：跳过')
  assert.equal(rerankTail([], [card(1)], pinned).length, 0)
})

test('#218 rerankTail：保留下来的卡换成这次算出的分数、星级贴合与理由（调回探索度 0 之后不再标着「换换口味」）', () => {
  const stale: RoamCard = { ...card(4), score: 0.9, starFit: 0.1, reason: 'explore' }
  const current = [card(1), stale, card(5)]
  const fresh: RoamCard = { ...card(4), score: 0.3, starFit: 0.1, reason: 'stars' }
  const out = rerankTail(current, [fresh, card(5)], (_c, i) => i === 0)
  assert.deepEqual(out.map((c) => [c.set.setId, c.reason, c.score]), [[1, 'stars', 1], [4, 'stars', 0.3], [5, 'stars', 1]])
  assert.equal(out[1], fresh, '分数与理由变了：用新卡')
  assert.equal(out[2], current[2], '没变：沿用旧对象，界面不重建')
})

test('#218 favoriteMappers：画像里至少 2 次的谱师，次数多的在前（同次数按名字），最多 limit 位', () => {
  const p = profile({ mapperFrequency: new Map([['once', 1], ['b', 4], ['a', 4], ['top', 9], ['two', 2]]) })
  assert.deepEqual(favoriteMappers(p, 3), ['top', 'a', 'b'])
  assert.deepEqual(favoriteMappers(p, 10), ['top', 'a', 'b', 'two'])
  assert.deepEqual(favoriteMappers(EMPTY_PROFILE, 3), [])
})
