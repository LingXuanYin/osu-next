// 20g：mania 的 HP 拟合照官方，一个长条算一个顶层物件，休息段照官方 `Beatmap.Breaks` 传入。验收（票面「验收」一节）：
//   - 接线：`loadBeatmap` 传给 HP 处理器的顶层物件逐个核对个数、起止、满结果与嵌套满结果；同一开始时间保持谱面先后；
//     休息段与谱面的休息段一致（写法照 CatchRuleset.ts）；
//   - 拟合：`hpMultiplierNormal` 等于照官方结构手写顶层物件、直接喂给 `ManiaHealthProcessor` 得到的值，且与改动前
//     （每条描述符一个顶层物件）不同；只有长条的谱面也测一次；只有音符的谱面与改动前逐位相同；
//     休息段改变 `hpMultiplierNormal` 的谱面（构造见下方 BREAK_FLIP 一节）：传入休息段与不传各自等于官方结构的值；
//   - `maxHits`：等于判定总数（音符 1 次，长条的头、尾、身体、长条本身各 1 次），整局判完时 judgedHits === maxHits。
// 参照树（`pinned-b11b274d`）的测试文件里没有 `HpMultiplierNormal` 的数值向量（`git grep` 无命中），
// 所以拟合的期望值由这里照官方结构手写的顶层物件给出。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { ManiaRuleset } from './ManiaRuleset.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { LegacyDrainingHealthProcessor, ManiaHealthProcessor, type LegacyDrainObject } from '../../scoring/healthProcessor.ts'
import type { JudgementDescriptor } from '../../scoring/judgementResult.ts'

function maniaBeatmap(hitObjectLines: string, eventLines = '') {
  const text = `osu file format v14

[General]
Mode: 3

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[Events]
//Background and Video events
//Break Periods
${eventLines}

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${hitObjectLines}
`
  return parseBeatmap(text, { onWarning: () => {} })
}

// 4K 下 x=64→列0，192→列1，320→列2，448→列3。
// 音符与长条混排：列 0 音符 1000；列 1 长条 1500–2500；列 2 音符 3000；列 3 长条 3500–4500。
const MIXED = ['64,192,1000,1,0,0:0:0:0:', '192,192,1500,128,0,2500:0:0:0:0:', '320,192,3000,1,0,0:0:0:0:', '448,192,3500,128,0,4500:0:0:0:0:'].join('\n')

// BREAK_FLIP：编辑器自动放休息段的布局（`EditorBeatmapProcessor.cs:70-95`）：两物件之间至少 1300（`BreakPeriod.MIN_GAP_DURATION`）；
// 休息段开始 = 前物件结束 + 200（`GAP_BEFORE_BREAK`）；结束 = 后物件开始 − max(450, 2 拍)（mania 物件不实现 `IHasTimePreempt`，取后一项；本谱面 1 拍 = 500 ms）；
// 长度至少 650（`MIN_BREAK_DURATION`）。音符 1000，休息段 1200–2000（`2,1200,2000`），长条 3000–4100。
// 拟合只比较休息段的 EndTime（`LegacyDrainingHealthProcessor.cs:67`），所以 1000–3000 这段不掉血；1.01 的步数由 152 变为 151，
// `hpMultiplierNormal` 由 4.537836196240262（不传休息段）变为 4.492907124990358（传入休息段）。
const BREAK_FLIP_OBJECTS = ['64,192,1000,1,0,0:0:0:0:', '192,192,3000,128,0,4100:0:0:0:0:'].join('\n')
const BREAK_FLIP_EVENTS = '2,1200,2000'

/** 照官方结构手写的顶层物件（`Beatmap.HitObjects`）：音符一个，满结果 Perfect，无嵌套。 */
function officialNote(timeMs: number): LegacyDrainObject {
  return { startTimeMs: timeMs, endTimeMs: timeMs, maxResult: HitResult.Perfect }
}

/** 照官方结构手写的顶层物件：长条一个，起止是头、尾，满结果 IgnoreHit，嵌套满结果依次为头 Perfect、尾 Perfect、身体 IgnoreHit。 */
function officialHold(headMs: number, tailMs: number): LegacyDrainObject {
  return {
    startTimeMs: headMs,
    endTimeMs: tailMs,
    maxResult: HitResult.IgnoreHit,
    nestedMaxResults: [HitResult.Perfect, HitResult.Perfect, HitResult.IgnoreHit],
  }
}

/** 比较用：`nestedMaxResults` 缺省与 `[]` 同义（无嵌套）。 */
function normalize(objects: readonly LegacyDrainObject[]) {
  return objects.map((o) => ({ startTimeMs: o.startTimeMs, endTimeMs: o.endTimeMs, maxResult: o.maxResult, nested: [...(o.nestedMaxResults ?? [])] }))
}

/** 改动前的拟合输入：每条描述符一个顶层物件（`startTime = endTime =` 描述符的时刻，无嵌套）。等价于旧的 `applyBeatmap` 调用、不传 `topLevelObjects`。 */
function pointDescriptors(timesMs: readonly number[]): JudgementDescriptor[] {
  return timesMs.map((t) => ({ maxResult: HitResult.Perfect, hasHitWindows: true, endTimeMs: t, gameplayRate: 1 }))
}

/** 直接喂给 `ManiaHealthProcessor` 的拟合，返回 `hpMultiplierNormal`。描述符不影响拟合（只读顶层物件与休息段），此处用点描述符。 */
function fitMultiplier(
  drainStartMs: number,
  descriptors: readonly JudgementDescriptor[],
  topLevelObjects?: readonly LegacyDrainObject[],
  breaks?: ReadonlyArray<{ startTime: number; endTime: number }>,
): number {
  const hp = new ManiaHealthProcessor(drainStartMs, 0)
  hp.applyBeatmap(descriptors, { hpSetting: 5, ...(topLevelObjects ? { topLevelObjects } : {}), ...(breaks ? { breaks } : {}) })
  return hp.hpMultiplierNormal
}

/** `ManiaRuleset` 的 HP 处理器是私有字段，测试只读它的内部状态（`maxHits`/`judgedHits` 在 `HealthProcessor` 里是 protected）。 */
type HpInternals = { hpMultiplierNormal: number; maxHits: number; judgedHits: number }
function hpOf(ruleset: ManiaRuleset): HpInternals {
  return (ruleset as unknown as { healthProcessor: HpInternals }).healthProcessor
}

type ApplyOpts = Parameters<LegacyDrainingHealthProcessor['applyBeatmap']>[1]

/** 记下每次 `applyBeatmap` 收到的选项（`topLevelObjects`、`breaks`；`t.mock` 在测试结束时自动还原）。 */
function spyApplyOptions(t: TestContext): ApplyOpts[] {
  const seen: ApplyOpts[] = []
  const original = LegacyDrainingHealthProcessor.prototype.applyBeatmap
  t.mock.method(LegacyDrainingHealthProcessor.prototype, 'applyBeatmap', function (this: LegacyDrainingHealthProcessor, ...args: Parameters<typeof original>) {
    seen.push(args[1])
    return original.apply(this, args)
  })
  return seen
}

test('接线：音符 + 长条的谱面，传给 HP 处理器的顶层物件逐个一致（音符一个；长条一个，嵌套为头 Perfect、尾 Perfect、身体 IgnoreHit）', (t) => {
  const seen = spyApplyOptions(t)
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(MIXED))
  assert.equal(seen.length, 1, '`loadBeatmap` 只调用一次 HP 处理器的 applyBeatmap')
  const top = seen[0]?.topLevelObjects
  assert.ok(top, '传了 topLevelObjects（不传时退回描述符派生，长条会被拆成头、尾两个点物件）')
  assert.equal(top.length, 4, '2 个音符 + 2 个长条，每个长条一个顶层物件')
  assert.deepEqual(normalize(top), normalize([officialNote(1000), officialHold(1500, 2500), officialNote(3000), officialHold(3500, 4500)]))
})

test('接线：同一开始时间的音符与长条保持谱面里的先后（稳定排序）', (t) => {
  const seen = spyApplyOptions(t)
  const holdFirst = ['64,192,1000,128,0,2000:0:0:0:0:', '192,192,1000,1,0,0:0:0:0:'].join('\n')
  const noteFirst = ['192,192,1000,1,0,0:0:0:0:', '64,192,1000,128,0,2000:0:0:0:0:'].join('\n')
  new ManiaRuleset().loadBeatmap(maniaBeatmap(holdFirst))
  new ManiaRuleset().loadBeatmap(maniaBeatmap(noteFirst))
  assert.equal(seen.length, 2)
  assert.deepEqual(normalize(seen[0]?.topLevelObjects ?? []), normalize([officialHold(1000, 2000), officialNote(1000)]))
  assert.deepEqual(normalize(seen[1]?.topLevelObjects ?? []), normalize([officialNote(1000), officialHold(1000, 2000)]))
})

test('接线：休息段照 CatchRuleset 的写法传进 HP 处理器，与谱面的休息段一致', (t) => {
  const seen = spyApplyOptions(t)
  const beatmap = maniaBeatmap(BREAK_FLIP_OBJECTS, BREAK_FLIP_EVENTS)
  assert.deepEqual(beatmap.breaks, [{ startTime: 1200, endTime: 2000 }], '前提：谱面解析出一个休息段')
  new ManiaRuleset().loadBeatmap(beatmap)
  assert.equal(seen.length, 1)
  assert.deepEqual(seen[0]?.breaks, beatmap.breaks.map((b) => ({ startTime: b.startTime, endTime: b.endTime })))
})

test('拟合：音符 + 长条的谱面，hpMultiplierNormal 等于照官方结构手写顶层物件直接喂给 ManiaHealthProcessor 的值，且与改动前不同', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(MIXED))
  const official = fitMultiplier(1000, pointDescriptors([1000, 1500, 2500, 3000, 3500, 4500]), [
    officialNote(1000),
    officialHold(1500, 2500),
    officialNote(3000),
    officialHold(3500, 4500),
  ])
  const before = fitMultiplier(1000, pointDescriptors([1000, 1500, 2500, 3000, 3500, 4500]))
  assert.equal(hpOf(ruleset).hpMultiplierNormal, official)
  assert.notEqual(official, before)
})

test('拟合：只有长条的谱面，hpMultiplierNormal 等于照官方结构手写顶层物件的值，且与改动前不同', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(['64,192,1000,128,0,2000:0:0:0:0:', '320,192,1500,128,0,2500:0:0:0:0:'].join('\n')))
  const times = [1000, 1500, 2000, 2500]
  const official = fitMultiplier(1000, pointDescriptors(times), [officialHold(1000, 2000), officialHold(1500, 2500)])
  const before = fitMultiplier(1000, pointDescriptors(times))
  assert.equal(hpOf(ruleset).hpMultiplierNormal, official)
  assert.notEqual(official, before)
})

test('拟合：只有音符的谱面与改动前逐位相同（音符的顶层物件本来就是一个点）', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(['64,192,1000,1,0,0:0:0:0:', '192,192,1500,1,0,0:0:0:0:', '320,192,2000,1,0,0:0:0:0:'].join('\n')))
  assert.equal(hpOf(ruleset).hpMultiplierNormal, fitMultiplier(1000, pointDescriptors([1000, 1500, 2000])))
})

test('拟合：休息段改变 hpMultiplierNormal 的谱面，传入休息段时等于照官方结构手写顶层物件并传入同一休息段的值；不传时等于不传休息段的值，两者不同', () => {
  const official = [officialNote(1000), officialHold(3000, 4100)]
  const descriptors = pointDescriptors([1000, 3000])
  const withBreak = new ManiaRuleset()
  withBreak.loadBeatmap(maniaBeatmap(BREAK_FLIP_OBJECTS, BREAK_FLIP_EVENTS))
  const withoutBreak = new ManiaRuleset()
  withoutBreak.loadBeatmap(maniaBeatmap(BREAK_FLIP_OBJECTS))
  const expectedWithBreak = fitMultiplier(1000, descriptors, official, [{ startTime: 1200, endTime: 2000 }])
  const expectedWithoutBreak = fitMultiplier(1000, descriptors, official)
  assert.equal(hpOf(withBreak).hpMultiplierNormal, expectedWithBreak)
  assert.equal(hpOf(withoutBreak).hpMultiplierNormal, expectedWithoutBreak)
  assert.notEqual(expectedWithBreak, expectedWithoutBreak, '这个谱面上休息段确实改变了拟合结果')
})

test('maxHits：等于判定总数（音符 1 次，长条的头、尾、身体、长条本身各 1 次）；整局判完时 judgedHits === maxHits', () => {
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(maniaBeatmap(MIXED))
  const hp = hpOf(ruleset)
  // 2 个音符 + 2 个长条 × 4 次 = 10（改动前只有头、尾两次的 6）。
  assert.equal(hp.maxHits, 2 + 2 * 4)

  // 全中整局：音符按下即判，长条按住到尾、尾后松手。
  const steps: ReadonlyArray<readonly [kind: 'advance' | 'press' | 'release', t: number, column?: number]> = [
    ['advance', 1000],
    ['press', 1000, 0],
    ['advance', 1500],
    ['press', 1500, 1],
    ['advance', 2500],
    ['release', 2500, 1],
    ['advance', 3000],
    ['press', 3000, 2],
    ['advance', 3500],
    ['press', 3500, 3],
    ['advance', 4500],
    ['release', 4500, 3],
    ['advance', 5000],
  ]
  for (const [kind, t, column] of steps) {
    if (kind === 'advance') ruleset.advance(t)
    else ruleset.applyInput({ column: column!, action: kind, timeMs: t })
  }
  const s = ruleset.getScoreState()
  assert.equal(s.judgedCount, 6, '计数只含音符、头、尾')
  assert.equal(s.totalCount, 6)
  assert.equal(hp.judgedHits, hp.maxHits, '判完时 HP 实际收到的判定数等于 maxHits')
  assert.equal(
    [...s.maximumResultCounts.values()].reduce((a, b) => a + b, 0),
    hp.maxHits,
    '计分的满数与 HP 的 maxHits 是同一个判定总数',
  )
})
