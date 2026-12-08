// #87 漫游台的纯逻辑：调谐分段 ↔ 过滤条件、自动星级的折叠态、摘要、数值一栏只列真有的字段、本趟统计、回程路由、库里认难度。
import test from 'node:test'
import assert from 'node:assert/strict'
import { diff, filters, set } from '../../roam/fixtures.mts'
import type { RoamCard } from '../../roam/types.ts'
import {
  DURATION_RANGES,
  DURATION_SEGMENTS,
  KEY_SEGMENTS,
  LN_RANGES,
  LN_SEGMENTS,
  autoStarsPatch,
  backTargetAfterPlay,
  durationSegmentOf,
  formatClock,
  formatLength,
  libraryDifficultyOf,
  lnSegmentOf,
  metricsOf,
  modePatch,
  roamHookApplies,
  roamSaveStateOf,
  stageCardsOf,
  starRowOf,
  tripLogOf,
  tripResultOf,
  tripSummaryOf,
  tuningSummaryOf,
} from './roamStageModel.ts'
import type { RoamHistoryEntry } from '../../roam/history.ts'

const card = (d = diff(), s = set()): RoamCard => ({ set: s, diff: d, score: 1, starFit: 1, reason: 'stars', tier: 'fresh', relaxed: false })

test('时长分段：短曲 ≤ 2:00、2–4 分钟、长曲 ≥ 4:00、不限；每段写进去再读回是同一段', () => {
  assert.deepEqual(DURATION_RANGES.short, [0, 120])
  assert.deepEqual(DURATION_RANGES.mid, [120, 240])
  assert.deepEqual(DURATION_RANGES.long, [240, null])
  assert.deepEqual(DURATION_RANGES.any, [0, null])
  for (const seg of DURATION_SEGMENTS) assert.equal(durationSegmentOf(DURATION_RANGES[seg]), seg)
})

test('时长分段：缺省过滤落在「不限」；旧设置的自定义区间不对应任何一段（null，界面不高亮）', () => {
  assert.equal(durationSegmentOf(filters().lengthSec), 'any')
  assert.equal(durationSegmentOf([45, 360]), null)
})

test('长条分段：不限 / 面谱 ≥ 20% / 少长条 ≤ 30%，往返一致；别的区间是 null', () => {
  for (const seg of LN_SEGMENTS) assert.equal(lnSegmentOf(LN_RANGES[seg]), seg)
  assert.equal(lnSegmentOf([0.1, 0.5]), null)
})

test('键数分段：第一个是不限（null），其余是整数键数', () => {
  assert.equal(KEY_SEGMENTS[0], null)
  assert.ok(KEY_SEGMENTS.slice(1).every((k) => Number.isInteger(k)))
  assert.ok(KEY_SEGMENTS.includes(4) && KEY_SEGMENTS.includes(7))
})

test('自动星级开着：折成只读一行，取本地成绩的建议；没有建议时停在现有区间并标「样本不足」；关掉是手动区间', () => {
  assert.deepEqual(starRowOf({ autoStars: true, stars: [3, 5] }, [3.8, 4.8]), { kind: 'auto', lo: 3.8, hi: 4.8, noSample: false })
  assert.deepEqual(starRowOf({ autoStars: true, stars: [3, 5] }, null), { kind: 'auto', lo: 3, hi: 5, noSample: true })
  assert.deepEqual(starRowOf({ autoStars: false, stars: [2, null] }, [3.8, 4.8]), { kind: 'manual', lo: 2, hi: null, noSample: false })
})

test('自动星级写回：只在开着、有建议、且与现有区间不同时给新区间（两位小数）', () => {
  assert.deepEqual(autoStarsPatch({ autoStars: true, stars: [3, 5] }, [3.804, 4.8]), [3.8, 4.8])
  assert.equal(autoStarsPatch({ autoStars: true, stars: [3.8, 4.8] }, [3.8, 4.8]), null)
  assert.equal(autoStarsPatch({ autoStars: true, stars: [3, 5] }, null), null)
  assert.equal(autoStarsPatch({ autoStars: false, stars: [3, 5] }, [3.8, 4.8]), null)
})

test('调谐摘要：星级区间（不限上限写 +）、自动标记；mania 才带键数与长条分段，不限的项不写', () => {
  assert.deepEqual(tuningSummaryOf(filters({ stars: [3.8, 4.8], autoStars: true })), { stars: '★ 3.8–4.8', auto: true, keys: null, ln: null })
  assert.deepEqual(tuningSummaryOf(filters({ stars: [2, null], autoStars: false })).stars, '★ 2.0+')
  const mania = tuningSummaryOf(filters({ mode: 'mania', maniaKeys: 4, lnRatio: [0.2, 1] }))
  assert.equal(mania.keys, '4K')
  assert.equal(mania.ln, 'heavy')
  assert.equal(tuningSummaryOf(filters({ mode: 'osu', maniaKeys: 4, lnRatio: [0.2, 1] })).keys, null, '非 mania 不带键数')
})

test('数值一栏：osu! 有 CS / AR / OD / HP 才列；镜像没给的一项都不列（不编数）', () => {
  assert.deepEqual(metricsOf(card(diff({ cs: 4, ar: 9.3, od: 8.5, hp: 6 }))), [
    { key: 'cs', value: '4.0' },
    { key: 'ar', value: '9.3' },
    { key: 'od', value: '8.5' },
    { key: 'hp', value: '6.0' },
  ])
  assert.deepEqual(metricsOf(card(diff())), [], '旧快照 / 镜像没给：一行都不列')
  assert.deepEqual(metricsOf(card(diff({ od: 7 }))), [{ key: 'od', value: '7.0' }])
})

test('数值一栏：mania 列键数与长条占比（镜像物件计数），不列 CS / AR；计数都是 0 时不写假的 0%', () => {
  const m = metricsOf(card(diff({ mode: 'mania', keys: 4, circles: 62, sliders: 38, od: 8, cs: 4, ar: 5 })))
  assert.deepEqual(m, [
    { key: 'keys', value: '4K' },
    { key: 'ln', value: '38%' },
    { key: 'od', value: '8.0' },
  ])
  assert.deepEqual(metricsOf(card(diff({ mode: 'mania', keys: 7, circles: 0, sliders: 0 }))), [{ key: 'keys', value: '7K' }])
})

test('数值一栏：taiko 不列 CS / AR', () => {
  assert.deepEqual(metricsOf(card(diff({ mode: 'taiko', cs: 5, ar: 5, od: 6 }))), [{ key: 'od', value: '6.0' }])
})

test('时间格式：试听 m:ss、时长 mm:ss', () => {
  assert.equal(formatClock(42.9), '0:42')
  assert.equal(formatClock(-1), '0:00')
  assert.equal(formatLength(194), '03:14')
  assert.equal(formatLength(61.6), '01:02')
})

test('本趟统计：首数与平均准确率；一首都没打完时平均是 null', () => {
  assert.deepEqual(tripSummaryOf([]), { played: 0, averageAccuracy: null })
  const s = tripSummaryOf([1, 0.9646])
  assert.equal(s.played, 2)
  assert.ok(Math.abs(s.averageAccuracy! - 0.9823) < 1e-12)
})

test('#87 Q9：电台自动接过手的一局（null）算一首，不进平均', () => {
  const s = tripSummaryOf([1, null, 0.9646])
  assert.equal(s.played, 3)
  assert.ok(Math.abs(s.averageAccuracy! - 0.9823) < 1e-12)
  assert.deepEqual(tripSummaryOf([null]), { played: 1, averageAccuracy: null })
})

test('#120 本趟只记亲手打完的局：真人局记准确率；电台接过手、最后由人打完的记 null（算一首，不进平均）；结束时自动在手的不记', () => {
  assert.equal(tripResultOf(undefined, 0.97), 0.97)
  assert.equal(tripResultOf({ everAuto: false, endedUnderAuto: false }, 0.97), 0.97)
  assert.equal(tripResultOf({ everAuto: true, endedUnderAuto: false }, 0.97), null)
  assert.equal(tripResultOf({ everAuto: true, endedUnderAuto: true }, 0.97), undefined)
  assert.equal(tripResultOf({ everAuto: true, endedUnderAuto: false, kind: 'auto' }, 0.97), undefined, '一个物件都没手打的纯自动局，结束时裁决恰好回到人手上也不算')
})

test('#121 回退过、由人打完的一局：算一首、列进巡航记录，不进平均（null）；结束时自动在手的照旧不记', () => {
  assert.equal(tripResultOf({ everAuto: false, endedUnderAuto: false, rewound: true }, 0.97), null)
  assert.equal(tripResultOf({ everAuto: true, endedUnderAuto: false, rewound: true }, 0.97), null)
  assert.equal(tripResultOf({ everAuto: true, endedUnderAuto: true, rewound: true }, 0.97), undefined)
  assert.equal(tripResultOf({ everAuto: false, endedUnderAuto: false, rewound: false }, 0.97), 0.97)
})

const historyEntry = (beatmapId: number, outcome: RoamHistoryEntry['outcome'], over: Partial<RoamHistoryEntry> = {}): RoamHistoryEntry => ({
  id: String(beatmapId),
  beatmapId,
  setId: beatmapId * 10,
  md5: `md5-${beatmapId}`,
  title: 'T',
  artist: 'A',
  version: 'V',
  stars: 4,
  mode: 'osu',
  at: 1000 - beatmapId,
  outcome,
  viaRoam: true,
  ...over,
})

test('#120 巡航记录只列亲手打完的局：真人局与最后由人打完的混合局；自动打完的（含纯自动）、跳过、听过、只推荐过的都不列，顺序不变', () => {
  const entries = [
    historyEntry(1, 'played'),
    historyEntry(2, 'skipped'),
    historyEntry(3, 'assisted'),
    historyEntry(4, 'assisted', { endedUnderAuto: true }),
    historyEntry(5, 'auto', { endedUnderAuto: true }),
    historyEntry(6, 'listened'),
    historyEntry(7, 'recommended'),
    historyEntry(8, 'played', { endedUnderAuto: true }),
    historyEntry(9, 'auto'),
  ]
  assert.deepEqual(tripLogOf(entries).map((e) => e.beatmapId), [1, 3])
})

test('舞台的卡：列表第一张是当前，第二张是「下一首」', () => {
  const a = card(diff({ beatmapId: 1 }))
  const b = card(diff({ beatmapId: 2 }))
  assert.deepEqual(stageCardsOf([a, b, card()]), { current: a, next: b })
  assert.deepEqual(stageCardsOf([a]), { current: a, next: null })
  assert.deepEqual(stageCardsOf([]), { current: null, next: null })
})

test('回程路由：漫游台开的局退出来回漫游台，选歌页开的回选歌页；呈现谱面的请求一律去选歌页', () => {
  assert.equal(backTargetAfterPlay('roam', 'back'), 'roam')
  assert.equal(backTargetAfterPlay('select', 'back'), 'select')
  assert.equal(backTargetAfterPlay('roam', 'present'), 'select')
})

test('库里认难度：先按在线难度号，号认不出按 md5；都认不出 undefined', () => {
  const diffs = [
    { beatmapId: 0, beatmapMd5: 'aaa', difficultyFilename: 'a.osu' },
    { beatmapId: 42, beatmapMd5: 'bbb', difficultyFilename: 'b.osu' },
  ]
  assert.equal(libraryDifficultyOf(diffs, 42, 'zzz')?.difficultyFilename, 'b.osu')
  assert.equal(libraryDifficultyOf(diffs, 99, 'aaa')?.difficultyFilename, 'a.osu')
  assert.equal(libraryDifficultyOf(diffs, 99, ''), undefined)
  assert.equal(libraryDifficultyOf(diffs, 0, 'nope'), undefined)
})

test('工具栏换模式：过滤条件跟着换；同一模式不写', () => {
  assert.deepEqual(modePatch({ mode: 'osu' }, 'mania'), { mode: 'mania' })
  assert.equal(modePatch({ mode: 'mania' }, 'mania'), null)
})

test('手动星级 ↔ 斜切双柄滑条：上限不限对应滑条的 10.1（∞），往返一致', async () => {
  const { sliderRangeOf, starsOfSliderRange, SLIDER_UNBOUNDED_UPPER } = await import('./roamStageModel.ts')
  assert.deepEqual(sliderRangeOf([3, null]), { lower: 3, upper: SLIDER_UNBOUNDED_UPPER })
  assert.deepEqual(sliderRangeOf([3, 5]), { lower: 3, upper: 5 })
  assert.deepEqual(starsOfSliderRange({ lower: 3, upper: SLIDER_UNBOUNDED_UPPER }), [3, null])
  assert.deepEqual(starsOfSliderRange(sliderRangeOf([2.5, 6.1])), [2.5, 6.1])
})

test('#170 舞台封面的回退链：本地背景图 → fullsize → cover@2x → 镜像背景图；官方 card 地址的查询串照带', async () => {
  const { stageCoverCandidates } = await import('./roamStageModel.ts')
  assert.deepEqual(stageCoverCandidates({ setId: 7, coverUrl: 'https://assets.ppy.sh/beatmaps/7/covers/card.jpg' }, null), [
    'https://assets.ppy.sh/beatmaps/7/covers/fullsize.jpg',
    'https://assets.ppy.sh/beatmaps/7/covers/cover@2x.jpg',
    'https://osu.direct/api/media/background/set/7',
  ])
  assert.deepEqual(stageCoverCandidates({ setId: 7, coverUrl: 'https://assets.ppy.sh/beatmaps/7/covers/card@2x.jpg?123' }, 'blob:local-7'), [
    'blob:local-7',
    'https://assets.ppy.sh/beatmaps/7/covers/fullsize.jpg?123',
    'https://assets.ppy.sh/beatmaps/7/covers/cover@2x.jpg?123',
    'https://osu.direct/api/media/background/set/7',
  ])
  // 不是官方 card 形状的地址（镜像给的别的官方图）原样排在镜像背景图之前；空串跳过。
  assert.deepEqual(stageCoverCandidates({ setId: 7, coverUrl: 'https://assets.ppy.sh/beatmaps/7/covers/list.jpg' }, null), [
    'https://assets.ppy.sh/beatmaps/7/covers/list.jpg',
    'https://osu.direct/api/media/background/set/7',
  ])
  assert.deepEqual(stageCoverCandidates({ setId: 7, coverUrl: '' }, null), ['https://osu.direct/api/media/background/set/7'])
})

test('#170 舞台封面：每个地址最多试一次，失败的记下来按链往下走；全失败为 null（只剩石墨底）', async () => {
  const { stageCoverUrl } = await import('./roamStageModel.ts')
  const card = { setId: 7, coverUrl: 'https://assets.ppy.sh/beatmaps/7/covers/card.jpg' }
  const failed = new Set<string>()
  const tried: string[] = []
  for (let url = stageCoverUrl(card, 'blob:local-7', failed); url !== null; url = stageCoverUrl(card, 'blob:local-7', failed)) {
    tried.push(url)
    failed.add(url)
  }
  assert.deepEqual(tried, [
    'blob:local-7',
    'https://assets.ppy.sh/beatmaps/7/covers/fullsize.jpg',
    'https://assets.ppy.sh/beatmaps/7/covers/cover@2x.jpg',
    'https://osu.direct/api/media/background/set/7',
  ])
  // 换卡再换回来：失败记录按地址记（地址里有集合号），不重试。
  assert.equal(stageCoverUrl(card, null, failed), null)
  assert.equal(stageCoverUrl({ setId: 8, coverUrl: 'https://assets.ppy.sh/beatmaps/8/covers/card.jpg' }, null, failed), 'https://assets.ppy.sh/beatmaps/8/covers/fullsize.jpg')
})

test('#199 本地曲库来的卡（set.local）：回退链只有本地背景，不放任何网络地址；没有本地背景时链为空（没有封面的兜底）', async () => {
  const { stageCoverCandidates, stageCoverUrl } = await import('./roamStageModel.ts')
  const card = { setId: 7, coverUrl: 'https://assets.ppy.sh/beatmaps/7/covers/card.jpg', local: true } as const
  assert.deepEqual(stageCoverCandidates(card, 'blob:local-7'), ['blob:local-7'])
  assert.deepEqual(stageCoverCandidates(card, null), [])
  assert.deepEqual(stageCoverCandidates({ setId: 7, coverUrl: '', local: true }, null), [])
  assert.equal(stageCoverUrl(card, 'blob:local-7', new Set(['blob:local-7'])), null)
})

test('#199 本地曲库来的卡：状态位置显示「本地」，不显示占位的 ranked', async () => {
  const { stageStatusKey } = await import('./roamStageModel.ts')
  assert.equal(stageStatusKey({ status: 'ranked', local: true }), 'local')
  assert.equal(stageStatusKey({ status: 'ranked' }), 'ranked')
  assert.equal(stageStatusKey({ status: 'loved' }), 'loved')
})

test('#170 舞台封面的本地背景：库里有这一集时优先取同一难度的背景，没有就取集里第一个有背景的难度；都没有为 null', async () => {
  const { localBackgroundPick } = await import('./roamStageModel.ts')
  const metas = [
    { id: 'lib-a', sets: [{ beatmapSetId: 5, beatmapId: 50, backgroundFile: 'a.jpg' }] },
    {
      id: 'lib-b',
      sets: [
        { beatmapSetId: 7, beatmapId: 70, backgroundFile: null },
        { beatmapSetId: 7, beatmapId: 71, backgroundFile: 'bg71.png' },
        { beatmapSetId: 7, beatmapId: 72, backgroundFile: 'bg72.jpg' },
      ],
    },
  ]
  assert.deepEqual(localBackgroundPick(metas, 7, 72), { librarySetId: 'lib-b', file: 'bg72.jpg' })
  assert.deepEqual(localBackgroundPick(metas, 7, 70), { librarySetId: 'lib-b', file: 'bg71.png' })
  assert.deepEqual(localBackgroundPick(metas, 7, 999), { librarySetId: 'lib-b', file: 'bg71.png' })
  assert.equal(localBackgroundPick(metas, 9, 90), null)
  assert.equal(localBackgroundPick([{ id: 'lib-c', sets: [{ beatmapSetId: 9, beatmapId: 90, backgroundFile: null }] }], 9, 90), null)
  assert.equal(localBackgroundPick(metas, 0, 0), null)
})

test('#87 漫游引擎的钩子：实况局与 Autoplay 局接（流前进、预下载），看回放不接', () => {
  assert.equal(roamHookApplies('live'), true)
  assert.equal(roamHookApplies('autoplay'), true)
  assert.equal(roamHookApplies('watch'), false)
  assert.equal(roamHookApplies(undefined), false)
})

test('#87 保存到曲库的按钮状态：已在曲库优先；在搬；在缓存里可以存；哪儿都没有不显示', () => {
  const lib = new Set([1])
  const cache = new Set([1, 2])
  assert.equal(roamSaveStateOf(1, lib, cache, true), 'already')
  assert.equal(roamSaveStateOf(2, lib, cache, true), 'saving')
  assert.equal(roamSaveStateOf(2, lib, cache, false), 'save')
  assert.equal(roamSaveStateOf(3, lib, cache, false), 'none')
})

test('#135 中段接续、由人打完的一局：算一首、列进巡航记录，不进平均（null）；结束时自动在手的照旧不记', () => {
  assert.equal(tripResultOf({ everAuto: true, endedUnderAuto: false, kind: 'mixed', resumed: true }, 0.97), null)
  assert.equal(tripResultOf({ everAuto: false, endedUnderAuto: false, resumed: true }, 0.97), null, '显式查 resumed，不靠「接续必然先交给自动」推断')
  assert.equal(tripResultOf({ everAuto: true, endedUnderAuto: true, resumed: true }, 0.97), undefined)
  assert.equal(tripSummaryOf([0.9, null]).averageAccuracy, 0.9, '接续局（null）算一首、不进平均')
  assert.equal(tripSummaryOf([0.9, null]).played, 2)
})
