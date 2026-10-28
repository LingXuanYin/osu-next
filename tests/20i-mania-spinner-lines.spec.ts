// 20i：mania 转盘行照官方转成长条（时长 ≥ 100 ms）。只写、只过类型检查；浏览器那一段由 20i 第二阶段放行后跑。
//
// 夹具与读法见 `helpers/maniaSpinnerLines20i.ts`：四个转盘，官方列 0 / 0 / 1 / 3，时长 3333、1190、1190、1429 ms，全部长条。
// 每条用例末尾的「拔线」写明改哪一处会让它红；本段没开浏览器，拔线结论是读代码推出来的，未跑。

import { test, expect } from '@playwright/test'
import { collectPageErrors } from './helpers/pageErrors'
import { installTrackTimeCapture } from './helpers/trackTime'
import { waitUntilTrackTime } from './helpers/gameplayReady'
import { loadExpectedSpinners, readColumnObjects, readVisibleObjects, startSpinnerLinesFixture } from './helpers/maniaSpinnerLines20i'

/** 起止刻允许的误差（官方 `ManiaBeatmapConversionTest` 的 `conversion_lenience`）。 */
const LENIENCE_MS = 2

test('F1：四个转盘在判定核心里都是长条，列与起止等于官方期望（列精确，起止 ±2 ms）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await startSpinnerLinesFixture(page)

  const expected = loadExpectedSpinners()
  const ours = await readColumnObjects(page)
  expect(ours.length, '物件数等于官方映射数').toBe(expected.length)
  expected.forEach((e, i) => {
    const o = ours[i]!
    expect(o.kind, `#${i} 应为长条`).toBe('hold')
    expect(o.column, `#${i} 列`).toBe(e.column)
    expect(Math.abs((o.headTime ?? Number.NaN) - e.startMs), `#${i} 起 ${o.headTime} 对官方 ${e.startMs}`).toBeLessThanOrEqual(LENIENCE_MS)
    expect(Math.abs((o.tailTime ?? Number.NaN) - e.endMs), `#${i} 止 ${o.tailTime} 对官方 ${e.endMs}`).toBeLessThanOrEqual(LENIENCE_MS)
  })
  expect(errors, `F1 有页面错误:\n${errors.join('\n')}`).toEqual([])
  // 拔线：`toColumnObjects` 的转盘分支改回单点（`spinnerToColumnObject` 直接返回 tap）⇒ 上面的 kind 断言红；
  //       列恒为中间列（`spinnerColumn` 返回值换掉）⇒ 列断言红。
})

test('F2：第一个转盘（列 0，11783 ms）在进场时屏上是可见的长条', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installTrackTimeCapture(page)
  await startSpinnerLinesFixture(page)

  const first = loadExpectedSpinners()[0]!
  // 时刻取在头之前 200 ms：长条已经在屏上（approach 范围内），还没有判定，读数里 visible 不会因为判 miss 被收起。
  await waitUntilTrackTime(page, first.startMs - 200)
  const visible = await readVisibleObjects(page)
  expect(visible, '钩子 __owVisibility 应存在').not.toBeNull()
  const onScreen = (visible ?? []).find((o) => o.kind === 'hold' && o.column === first.column)
  expect(onScreen, `屏上没有列 ${first.column} 的长条`).toBeDefined()
  expect(onScreen?.visible, '屏上的长条不可见').toBe(true)
  expect(errors, `F2 有页面错误:\n${errors.join('\n')}`).toEqual([])
  // 拔线：转盘分支改回单点 ⇒ 屏上的 kind 是 tap，`kind === 'hold'` 找不到，本条红。
})

test('F3：转盘转成的长条不发滑行音（playSlidingSamples 为假，官方 HoldNote 默认值；滑行音只属于滑条行）', async ({ page }) => {
  const errors = collectPageErrors(page)
  await startSpinnerLinesFixture(page)

  const ours = await readColumnObjects(page)
  expect(ours.length, '前提：四个物件').toBe(loadExpectedSpinners().length)
  ours.forEach((o, i) => {
    expect(o.playSlidingSamples, `#${i} 转盘长条应为 false`).toBe(false)
  })
  expect(errors, `F3 有页面错误:\n${errors.join('\n')}`).toEqual([])
  // 拔线：`columnSamples` 的转盘分支把 playSlidingSamples 写成 true ⇒ 本条红。
})
