// 17f：内置转盘（Argon）接进真实 `OsuPlayfieldRenderer` + 真实 `OsuRuleset` 的接线。
//
// 数学在 `osuArgonSpinner.test.mts`（纯函数，期望值手算）；这里只证明渲染器把转盘状态正确地喂进去、又把结果读数写出来：
//   - 读数钩子 `window.__owOsuFeedback().spinners[].argon`（渲染器这一帧真正写进节点 / 画进 Graphics 的值），不读场景图内部；
//   - 转盘状态（`totalRotationDeg`、`completedAtMs`、`judged`…）直接写在 `ruleset.spinnerStates[0]` 上，同 `OsuPlayfieldRenderer.feedback.test.mts` 的做法。
// 期望值是手算的字面数，式子写在注释里；出处同 `osuArgonSpinner.test.mts`。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { currentSkin } from '../../skin/currentSkin.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { fakeDocument, installBrowserStubs } from '../taiko/taikoRendererTestKit.mts'
import { OsuPlayfieldRenderer } from './OsuPlayfieldRenderer.ts'
import { OsuRuleset } from './OsuRuleset.ts'
import type { OsuFeedbackSnapshot } from './osuFeedbackStats.ts'

const WIDTH = 1280
const HEIGHT = 720

/** CS 5、OD 5、AR 5（preempt 1200）：转盘 1000–4000，需要 7 圈（2.5 rps × 3 s = 7.5），最大加成 10 圈（19 − 7 − 2）。 */
const MAP_SPINNER = `osu file format v14

[General]
Mode: 0
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
256,192,1000,12,0,4000,0:0:0:0:
`

async function setup(t: TestContext): Promise<{ renderer: OsuPlayfieldRenderer; ruleset: OsuRuleset }> {
  installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  const renderer = await OsuPlayfieldRenderer.create(new Container(), WIDTH, HEIGHT)
  t.after(() => renderer.dispose())
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(parseBeatmap(MAP_SPINNER, { onWarning: () => {} }))
  const spinner = ruleset.spinnerStates[0]!
  assert.equal(spinner.spinsRequired, 7, '前提：需要 7 圈')
  assert.equal(spinner.maximumBonusSpins, 10, '前提：最大加成 10 圈')
  return { renderer, ruleset }
}

function feedback(): OsuFeedbackSnapshot {
  const read = (globalThis as unknown as { window: { __owOsuFeedback?: () => OsuFeedbackSnapshot } }).window.__owOsuFeedback
  assert.ok(read, '渲染器应当已经把 __owOsuFeedback 装到 window 上')
  return read()
}

function argonAt(): NonNullable<OsuFeedbackSnapshot['spinners'][number]['argon']> {
  const spinner = feedback().spinners[0]
  assert.ok(spinner, '转盘应当在场')
  assert.ok(spinner.argon, '内置外观的转盘应当有 Argon 读数')
  return spinner.argon
}

function near(actual: number, expected: number, eps: number, message: string): void {
  assert.ok(Math.abs(actual - expected) <= eps, `${message}：实际 ${actual}，期望 ${expected}（容差 ${eps}）`)
}

/** 以 16 ms 的帧间隔渲染 [from, to]，含两端。 */
function renderFrames(renderer: OsuPlayfieldRenderer, ruleset: OsuRuleset, from: number, to: number): void {
  for (let t = from; t <= to; t += 16) renderer.render(ruleset, t)
}

test('转盘接线：完成度到 1 时环弧一帧（16 ms）走 DampContinuously(40)，进度弧背景隐藏', async (t) => {
  const { renderer, ruleset } = await setup(t)
  const spinner = ruleset.spinnerStates[0]!
  renderFrames(renderer, ruleset, 1000, 1480)
  let a = argonAt()
  near(a.ringFill, 0.31, 1e-12, '没转之前环弧弧长')
  near(a.ringInnerRadius, 0.02, 1e-12, '没转之前环弧内径')
  assert.equal(a.progressBackgroundVisible, true)

  // 转够 7 圈（完成度 7 × 360 / 360 / 7 = 1）：下一帧 16 ms → 因子 1 − 0.5^(16/40) = 0.242141716744801。
  spinner.totalRotationDeg = 7 * 360
  renderer.render(ruleset, 1496)
  a = argonAt()
  near(a.ringFill, 0.3560069261815122, 1e-12, '0.31 + 0.19 × 0.2421417')
  near(a.ringInnerRadius, 0.025811401201875223, 1e-12, '0.02 + 0.024 × 0.2421417')
  assert.equal(a.progressBackgroundVisible, false, '背景当帧隐藏')
  near(a.ringThickness, 0.5 * a.ringInnerRadius * 368, 1e-9, '环弧描边宽 = 0.5 × 内径 × 368')

  // 再走 80 帧：收敛到 0.50 / 0.044。
  renderFrames(renderer, ruleset, 1512, 1512 + 16 * 80)
  a = argonAt()
  near(a.ringFill, 0.5, 1e-6, '收敛后的弧长')
  near(a.ringInnerRadius, 0.044, 1e-6, '收敛后的内径')
})

test('转盘接线：追踪（按着键且在转盘时间窗内）时填充圆透明度与中心环尺寸按 Damp(0.985) 过渡', async (t) => {
  const { renderer, ruleset } = await setup(t)
  renderFrames(renderer, ruleset, 1000, 1480)
  near(argonAt().fillAlpha, 0.2, 1e-12, '空闲透明度')
  near(argonAt().centreSize, 80, 1e-12, '空闲中心环尺寸')
  ruleset.applyInput({ kind: 'down', x: 256, y: 192, timeMs: 1490 })
  // 1496 起追踪（帧间隔 16 ms）；第 k 帧（k = 1…）后的插值 = 1 − 0.985^(16k)。k = 6：1 − 0.985^96。
  renderFrames(renderer, ruleset, 1496, 1496 + 16 * 5)
  const interp = 1 - Math.pow(0.985, 16 * 6)
  near(argonAt().fillAlpha, 0.2 + 0.2 * interp, 1e-9, '填充圆透明度')
  near(argonAt().centreSize, 80 - 40 * interp, 1e-9, '中心环尺寸')
})

test('转盘接线：转盘判定之后盘缩放走 Hit 1.2 / Miss 0.8（320 ms），转盘在这段时间里仍在场', async (t) => {
  const { renderer, ruleset } = await setup(t)
  const spinner = ruleset.spinnerStates[0]!
  renderFrames(renderer, ruleset, 1000, 3984)
  near(argonAt().discScale, 1, 1e-12, '转盘进行中盘缩放 1')
  spinner.judged = true
  spinner.result = HitResult.Great
  // 结束时刻 4000：Hit，160 ms 处 Out(0.5) = 0.75 → 1 + 0.2 × 0.75 = 1.15；320 ms 处 1.2。
  renderer.render(ruleset, 4160)
  near(argonAt().discScale, 1.15, 1e-9, 'Hit 160 ms')
  renderer.render(ruleset, 4320)
  near(argonAt().discScale, 1.2, 1e-9, 'Hit 320 ms')

  // Miss：160 ms 处 In(0.5) = 0.25 → 0.95；320 ms 处 0.8。
  spinner.result = HitResult.Miss
  renderer.render(ruleset, 4160)
  near(argonAt().discScale, 0.95, 1e-9, 'Miss 160 ms')
  renderer.render(ruleset, 4320)
  near(argonAt().discScale, 0.8, 1e-9, 'Miss 320 ms')
})

test('转盘接线：bonus 读数——bonus 分 ≤ 0 不显示；非满额显示整数分；满额显示 MAX', async (t) => {
  const { renderer, ruleset } = await setup(t)
  const spinner = ruleset.spinnerStates[0]!
  renderFrames(renderer, ruleset, 1000, 2480)
  // 整圈数 8（< 7 + 2）：bonus 圈数 0 → 分 0 → 不更新。
  spinner.completedFullSpins = 8
  spinner.lastFullSpinChangeMs = 2480
  renderer.render(ruleset, 2500)
  assert.equal(argonAt().bonusAlpha, 0, 'bonus 分 0：不可见')

  // 整圈数 12 = 7 + 2 + 3 → 分 150（< 最大 500）；变化时刻 2500，+250 ms 处：缩放 1.5 − 0.5 × OutQuint(0.25)，OutQuint(0.25) = 1 − 0.75^5 = 0.7626953125 → 1.11865234375；alpha = 1 − 250 / 1500。
  spinner.completedFullSpins = 12
  spinner.lastFullSpinChangeMs = 2500
  renderer.render(ruleset, 2750)
  let a = argonAt()
  assert.equal(a.bonusText, '150')
  near(a.bonusScale, 1.11865234375, 1e-9, '非满额缩放')
  near(a.bonusAlpha, 1 - 250 / 1500, 1e-9, '非满额透明度')

  // 整圈数 19 = 7 + 2 + 10 → 满额 500：MAX；+250 ms 处 alpha = 1 − 250 / 500 = 0.5，缩放 1.5 + 1.3 × 0.7626953125 = 2.49150390625。
  spinner.completedFullSpins = 19
  spinner.lastFullSpinChangeMs = 3000
  renderer.render(ruleset, 3250)
  a = argonAt()
  assert.equal(a.bonusText, 'MAX')
  near(a.bonusAlpha, 0.5, 1e-9, 'MAX 透明度')
  near(a.bonusScale, 2.49150390625, 1e-9, 'MAX 缩放')
})

test('转盘接线：转盘贴图来自导入皮肤时不画 Argon（读数为 null），回到内置外观再画', async (t) => {
  const { renderer, ruleset } = await setup(t)
  renderFrames(renderer, ruleset, 1000, 1500)
  assert.ok(argonAt(), '内置外观：有读数')
  const skin = currentSkin as unknown as { getTextureScale?: (name: string) => number | undefined }
  skin.getTextureScale = (name) => (name === 'spinnerdisc' ? 1 : undefined)
  t.after(() => {
    delete skin.getTextureScale
  })
  renderer.render(ruleset, 1516)
  assert.equal(feedback().spinners[0]!.argon, null, '导入皮肤：旧三张图，不画 Argon')
  delete skin.getTextureScale
  renderer.render(ruleset, 1532)
  assert.ok(feedback().spinners[0]!.argon, '回到内置外观')
})
