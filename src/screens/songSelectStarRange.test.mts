// 34d 第二阶段：星级范围滑块的纯逻辑（官方 `FilterControl.DifficultyRangeSlider` + `ShearedRangeSlider`，`pinned-b11b274d`）。
// 条件这一半（滑块区间写进筛选条件、与 `star` 关键字同时生效）在 `songSelectFilter.ts`，滑块自己的数值规则在 `songSelectStarRange.ts`。
// 期望值都是官方文件里写着的常数与规则，不用实现自己的公式再算一遍。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchesCriteria, parseSearchQuery, type SongSelectRow } from './songSelectFilter.ts'
import {
  STAR_RANGE_DEFAULT_LOWER,
  STAR_RANGE_DEFAULT_UPPER,
  boundFraction,
  pickBound,
  resetBound,
  setLower,
  setUpper,
  starRangeFilter,
  starRangeNubFillCss,
  starRangeNubText,
  starRangeNubTextBand,
  starRangeSpectrumCss,
  starRangeValueText,
  valueFromFraction,
  type StarRange,
} from './songSelectStarRange.ts'
import type { StoredBeatmapSetMeta, StoredDifficultyMeta } from '../storage/library.ts'

function makeDiff(starRating: number): StoredDifficultyMeta {
  return {
    difficultyFilename: 'diff.osu',
    title: 'Title',
    titleUnicode: 'Title',
    artist: 'Artist',
    artistUnicode: 'Artist',
    creator: 'Creator',
    version: 'Normal',
    tags: [],
    mode: 'osu',
    cs: 4,
    ar: 9,
    od: 8,
    hp: 5,
    bpmMin: 180,
    bpmMax: 180,
    lengthMs: 120_000,
    starRating,
    hasStoryboard: false,
    hasVideo: false,
    audioFilename: 'audio.mp3',
    previewTime: -1,
    backgroundFile: null,
    beatmapId: -1,
    beatmapSetId: -1,
    beatmapMd5: 'hash',
  }
}

function setOf(diffs: StoredDifficultyMeta[]): StoredBeatmapSetMeta {
  return { id: 's', addedAt: 0, filename: 's.osz', contentHash: 's', sets: diffs }
}

function rowOf(starRating: number): SongSelectRow {
  return { set: setOf([]), diff: makeDiff(starRating) }
}

/** 把滑块区间写进条件，再筛一遍：`stars` 里留下来的星级（与官方 `FilterControl.CreateCriteria` 同一条路：滑块 → `UserStarDifficulty`）。 */
function visibleStars(range: StarRange, stars: readonly number[], query = ''): number[] {
  const criteria = parseSearchQuery(query)
  criteria.userStar = starRangeFilter(range)
  return stars.filter((star) => matchesCriteria(rowOf(star), criteria))
}

const STARS = [0, 1.5, 2.99, 3, 3.01, 3.99, 4, 4.01, 6, 9.5, 10, 10.05, 12]

test('官方默认值：下界 0、上界 10.1（OsuConfigManager.cs:49-50）', () => {
  assert.equal(STAR_RANGE_DEFAULT_LOWER, 0)
  assert.equal(STAR_RANGE_DEFAULT_UPPER, 10.1)
})

test('两端都在默认值：不写进条件，什么都不筛（FilterControl.cs:313-317），12 星的谱面也在', () => {
  const range: StarRange = { lower: 0, upper: 10.1 }
  assert.equal(starRangeFilter(range), undefined)
  assert.deepEqual(visibleStars(range, STARS), STARS)
})

test('下界 3：星级 >= 3 的留下，3 本身在（UserStarDifficulty 两端闭，FilterCriteria.cs:40-44），2.99 不在', () => {
  assert.deepEqual(visibleStars({ lower: 3, upper: 10.1 }, STARS), [3, 3.01, 3.99, 4, 4.01, 6, 9.5, 10, 10.05, 12])
})

test('上界 4：星级 <= 4 的留下，4 本身在，4.01 不在；下界默认 0 不写进条件', () => {
  assert.deepEqual(visibleStars({ lower: 0, upper: 4 }, STARS), [0, 1.5, 2.99, 3, 3.01, 3.99, 4])
})

test('上界拉到顶（10.1）就是不限：10.05 与 12 星都留下；停在 10 则 10.05 被筛掉（IsDefault 只认 10.1）', () => {
  assert.deepEqual(visibleStars({ lower: 3, upper: 10.1 }, [10, 10.05, 12]), [10, 10.05, 12])
  assert.deepEqual(visibleStars({ lower: 3, upper: 10 }, [10, 10.05, 12]), [10])
})

test('两端都动：[3, 4] 闭区间', () => {
  assert.deepEqual(visibleStars({ lower: 3, upper: 4 }, STARS), [3, 3.01, 3.99, 4])
})

test('滑块区间与 star 关键字是两个区间，同时生效取交集（BeatmapCarouselFilterMatching.cs:81 与 :143）', () => {
  // 滑块 [3, 6]，关键字 star>3.5：交集是 (3.5, 6]。
  assert.deepEqual(visibleStars({ lower: 3, upper: 6 }, STARS, 'star>3.5'), [3.99, 4, 4.01, 6])
  // 关键字不改滑块：只有关键字时滑块是默认值，结果就是关键字自己的。
  assert.deepEqual(visibleStars({ lower: 0, upper: 10.1 }, STARS, 'star>9'), [9.5, 10, 10.05, 12])
})

test('滑块拉到一个不含任何难度的区间：全部筛掉', () => {
  assert.deepEqual(visibleStars({ lower: 7, upper: 8 }, STARS), [])
})

// ---- 两端联动（ShearedRangeSlider.cs:167-168：下界变动时上界 = max(下界 + 0.1, 上界)；上界变动时下界 = min(上界 - 0.1, 下界)）----

test('下界往上拖：没碰到上界就只动自己', () => {
  assert.deepEqual(setLower({ lower: 0, upper: 10.1 }, 5), { lower: 5, upper: 10.1 })
  assert.deepEqual(setLower({ lower: 3, upper: 4 }, 3.8), { lower: 3.8, upper: 4 })
})

test('下界拖到上界或更高：上界被顶到 下界 + 0.1（两端至少差 0.1，FilterControl.cs:155）', () => {
  assert.deepEqual(setLower({ lower: 3, upper: 4 }, 4), { lower: 4, upper: 4.1 })
  assert.deepEqual(setLower({ lower: 3, upper: 4 }, 6.5), { lower: 6.5, upper: 6.6 })
})

test('下界的最大值是 10：拖到顶时上界是 10.1，也就是「∞」（OsuConfigManager.cs:49-50）', () => {
  assert.deepEqual(setLower({ lower: 3, upper: 4 }, 10), { lower: 10, upper: 10.1 })
  assert.deepEqual(setLower({ lower: 3, upper: 4 }, 11), { lower: 10, upper: 10.1 }, '超出范围的值夹到 10')
})

test('上界往下拖到下界或更低：下界被顶到 上界 - 0.1', () => {
  assert.deepEqual(setUpper({ lower: 3, upper: 4 }, 3), { lower: 2.9, upper: 3 })
  assert.deepEqual(setUpper({ lower: 3, upper: 10.1 }, 6), { lower: 3, upper: 6 })
})

test('上界拖到 0：下界不得为负，夹到 0 后再由下界的联动把上界顶回 0.1（官方两个 ValueChanged 依次触发）；下界本来就是 0 时没有变化，上界停在 0', () => {
  assert.deepEqual(setUpper({ lower: 2, upper: 5 }, 0), { lower: 0, upper: 0.1 })
  assert.deepEqual(setUpper({ lower: 0, upper: 5 }, 0), { lower: 0, upper: 0 })
})

test('值取整到 0.1 的倍数、夹进各自的范围：下界 [0, 10]，上界 [0, 10.1]', () => {
  assert.deepEqual(setLower({ lower: 0, upper: 10.1 }, 3.14), { lower: 3.1, upper: 10.1 })
  assert.deepEqual(setLower({ lower: 3, upper: 10.1 }, -2), { lower: 0, upper: 10.1 })
  assert.deepEqual(setUpper({ lower: 0, upper: 4 }, 12), { lower: 0, upper: 10.1 })
  assert.deepEqual(setUpper({ lower: 0, upper: 4 }, 10.04), { lower: 0, upper: 10 })
})

// ---- 双击端点复位（49s：ShearedSliderBar.cs:107-111 `Current.SetDefault()`，ShearedNub.cs:216-221；默认值 OsuConfigManager.cs:49-50）----

test('双击下端点：下界回 0，上界不变（下界回默认 ⇒ 上界 = max(0.1, 上界)）', () => {
  assert.deepEqual(resetBound({ lower: 3, upper: 6 }, 'lower'), { lower: 0, upper: 6 })
  assert.deepEqual(resetBound({ lower: 10, upper: 10.1 }, 'lower'), { lower: 0, upper: 10.1 })
})

test('双击上端点：上界回 10.1（「∞」），下界不变（上界回默认 ⇒ 下界 = min(10.0, 下界)）', () => {
  assert.deepEqual(resetBound({ lower: 3, upper: 6 }, 'upper'), { lower: 3, upper: 10.1 })
  assert.deepEqual(resetBound({ lower: 0, upper: 0.1 }, 'upper'), { lower: 0, upper: 10.1 })
})

test('两端本来就在默认值：双击什么都不变（返回同一个对象，不触发 onchange）', () => {
  const range = { lower: STAR_RANGE_DEFAULT_LOWER, upper: STAR_RANGE_DEFAULT_UPPER }
  assert.equal(resetBound(range, 'lower'), range)
  assert.equal(resetBound(range, 'upper'), range)
})

test('复位后的两端与默认值逐位相同：不再写进筛选条件', () => {
  const lowerReset = resetBound({ lower: 3, upper: 10.1 }, 'lower')
  assert.equal(starRangeFilter(lowerReset), undefined)
  const upperReset = resetBound({ lower: 0, upper: 6 }, 'upper')
  assert.equal(starRangeFilter(upperReset), undefined)
})

test('取整后的上界 10.1 与默认值逐位相同（不是 10.100000000000001 之类）：不写进条件', () => {
  const range = setUpper({ lower: 0, upper: 4 }, 10.1)
  assert.equal(range.upper, STAR_RANGE_DEFAULT_UPPER)
  assert.equal(starRangeFilter(range), undefined)
})

test('值没变：原样返回', () => {
  const range: StarRange = { lower: 3, upper: 4 }
  assert.equal(setLower(range, 3), range)
  assert.equal(setUpper(range, 4), range)
})

// ---- 指针 ----

test('指针位置换成值：每个端点按自己的范围归一化（下界 / 10，上界 / 10.1），取整到 0.1', () => {
  assert.equal(valueFromFraction('lower', 0), 0)
  assert.equal(valueFromFraction('lower', 1), 10)
  assert.equal(valueFromFraction('lower', 0.31), 3.1)
  assert.equal(valueFromFraction('upper', 0), 0)
  assert.equal(valueFromFraction('upper', 1), 10.1)
  assert.equal(valueFromFraction('upper', 0.4), 4) // 0.4 × 10.1 = 4.04
  assert.equal(valueFromFraction('lower', 1.5), 10, '拖出轨道的右端夹住')
  assert.equal(valueFromFraction('upper', -0.2), 0, '拖出轨道的左端夹住')
})

test('端点在轨道上的位置：值 / 各自的最大值（官方 NormalizedValue）', () => {
  assert.equal(boundFraction({ lower: 3, upper: 4 }, 'lower'), 0.3)
  assert.equal(boundFraction({ lower: 3, upper: 10.1 }, 'upper'), 1)
  assert.equal(boundFraction({ lower: 0, upper: 10.1 }, 'lower'), 0)
})

test('点按落在哪个端点：两个端点中心的中点及左侧归下界，右侧归上界（ShearedRangeSlider.cs:252-256）', () => {
  assert.equal(pickBound(10, 30, 70), 'lower')
  assert.equal(pickBound(50, 30, 70), 'lower', '正好在中点：官方是 <=，归下界')
  assert.equal(pickBound(50.5, 30, 70), 'upper')
  assert.equal(pickBound(90, 30, 70), 'upper')
})

// ---- 文字 ----

test('端点上的字：N1 格式一位小数；上界在默认值时写「∞」，下界在默认值时仍写 0.0（DefaultStringLowerBound 没设）', () => {
  assert.equal(starRangeNubText({ lower: 0, upper: 10.1 }, 'lower'), '0.0')
  assert.equal(starRangeNubText({ lower: 3, upper: 4 }, 'lower'), '3.0')
  assert.equal(starRangeNubText({ lower: 3, upper: 4 }, 'upper'), '4.0')
  assert.equal(starRangeNubText({ lower: 3, upper: 10 }, 'upper'), '10.0')
  assert.equal(starRangeNubText({ lower: 3, upper: 10.1 }, 'upper'), '∞')
})

test('读屏用的当前值：上界在默认值时说「无上限」（官方提示 UserInterfaceStrings.NoLimit），其余是「N 星」，0.## 格式', () => {
  assert.equal(starRangeValueText({ lower: 3, upper: 10.1 }, 'upper'), '无上限')
  assert.equal(starRangeValueText({ lower: 3, upper: 4.5 }, 'upper'), '4.5 星')
  assert.equal(starRangeValueText({ lower: 3, upper: 4.5 }, 'lower'), '3 星')
  assert.equal(starRangeValueText({ lower: 0, upper: 10.1 }, 'lower'), '0 星')
})

// ---- 颜色（FilterControl.DifficultyRangeSlider.cs:34-36 底色色谱；:165-183 端点颜色） ----

test('底色色谱：官方 STAR_DIFFICULTY_SPECTRUM 去掉第 0 项、最前面补一个 (0, 第 1 项的颜色)，位置 ÷ 10 铺满整条轨道（DifficultyRangeSlider.cs:34-36、:60-69）', () => {
  // 位置列取自 OsuColour.cs:33-48：0.1 0.1 1.25 2.0 2.5 3.3 4.2 4.9 5.8 6.7 7.7 9.0 10.0；去掉第 0 项后补 (0.0, 第 1 项色)。
  assert.equal(
    starRangeSpectrumCss(),
    'linear-gradient(in srgb-linear to right, var(--star-1) 0%, var(--star-1) 1%, var(--star-2) 12.5%, var(--star-3) 20%, var(--star-4) 25%, var(--star-5) 33%, ' +
      'var(--star-6) 42%, var(--star-7) 49%, var(--star-8) 58%, var(--star-9) 67%, var(--star-10) 77%, var(--star-11) 90%, var(--star-12) 100%)',
  )
})

test('端点底色：取星级色谱上的颜色；7.5 起向灰过渡，8.0 起整个是灰（官方 :170-173，颜色和谐的边缘情况）', () => {
  // 7.5 以下：与星级色同一份取色（songSelectStarColour.ts，官方 OsuColour.ForStarDifficulty）。
  assert.equal(starRangeNubFillCss(0), 'var(--star-0)', '0 星在第一个断点（0.1）之前：取第一档')
  assert.equal(starRangeNubFillCss(2), 'var(--star-3)', '2.0 正好是第 3 个断点')
  assert.equal(starRangeNubFillCss(7.4), 'color-mix(in srgb-linear, var(--star-10) 70%, var(--star-9))')
  // 7.5 与 8.0 之间：灰按 (值 - 7.5) / 0.5 的比例混进去。
  assert.equal(starRangeNubFillCss(7.5), 'color-mix(in srgb-linear, var(--gray-500) 0%, color-mix(in srgb-linear, var(--star-10) 80%, var(--star-9)))')
  assert.equal(starRangeNubFillCss(7.8), 'color-mix(in srgb-linear, var(--gray-500) 60%, color-mix(in srgb-linear, var(--star-11) 7.6923%, var(--star-10)))')
  // 8.0 起整个是灰，包括「∞」所在的 10.1。
  assert.equal(starRangeNubFillCss(8), 'var(--gray-500)')
  assert.equal(starRangeNubFillCss(10.1), 'var(--gray-500)')
})

test('端点上字的深浅：浅字落在 [3.1, 3.4) 与 [7.8, ∞)，其余用深字（逐档对比度另有 songSelectStarRangeContrast 核对）', () => {
  for (const [value, band] of [
    [0, 'dark'],
    [3, 'dark'],
    [3.1, 'light'],
    [3.3, 'light'],
    [3.4, 'dark'],
    [7.7, 'dark'],
    [7.8, 'light'],
    [10.1, 'light'],
  ] as const) {
    assert.equal(starRangeNubTextBand(value), band, String(value))
  }
})
