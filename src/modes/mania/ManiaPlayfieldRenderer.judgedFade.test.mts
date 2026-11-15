// 77：物件判定之后照官方处理（`DrawableManiaHitObject.UpdateHitStateTransforms`，pinned-b11b274d，`DrawableManiaHitObject.cs:73-85`）：
//   - 命中（`ArmedState.Hit`）：`FadeOut()`，时长 0——从判定时刻起当即不再画；
//   - Miss（`ArmedState.Miss`）：`FadeOut(150, Easing.In)`——不透明度 1 − (Δ/150)²，Δ = 现在 − 判定时刻；
//   - 起点是 `HitStateUpdateTime = Result.TimeAbsolute`（`DrawableHitObject.cs:688`），不是物件自己的时刻；
//   - 长条整条（头、头帽、身、尾、尾灯、按住高光）跟长条本身的结果走（`DrawableHoldNote.cs:278-293`：尾命中则长条命中，否则强制 Miss；
//     `DrawableHoldNoteHead.cs:56-65`：头压掉自己的变换、随父）；长条判定之前没有任何不透明度变化。
// 真实的 `ManiaPlayfieldRenderer` 与真实的 `ManiaRuleset`（按键走 `applyInput`），断言读 `window.__owManiaScroll` 里渲染器写进 Pixi 的不透明度。
// 内置外观（Argon）与导入旧版皮肤两条绘制路径各跑一遍；OD 5，4K。
//
// 期望值手写：OD 5 的 Meh 窗 136.5：被动判 Miss 的第一个整数毫秒帧 = 物件时刻 + 137；长条尾被动判 Miss 的边界是 1.5 × 136.5 = 204.75，第一个整数帧 = 尾时刻 + 205。
// Miss 的不透明度 = 1 − (Δ/150)²：Δ = 0 → 1，75 → 0.75，149 → 1 − (149/150)² = 0.01332…，150 起为 0（不再画）。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { ManiaRuleset } from './ManiaRuleset.ts'
import type { ManiaScrollReading } from './ManiaPlayfieldRenderer.ts'
import { createManiaRenderer, fakePng, installComputedStyleStub, installManiaStubs, settleTextures, withManiaSkin } from './maniaRendererTestKit.mts'
import { resetSettingsStoreForTest } from '../../settings/store.ts'

type Tap = ManiaScrollReading['taps'][number]
type Hold = ManiaScrollReading['holds'][number]

const PATHS = [{ label: '内置', legacy: false }, { label: '旧版', legacy: true }] as const
type PathSpec = (typeof PATHS)[number]

function near(actual: number, expected: number, label: string, tol = 1e-6): void {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: got ${actual}, want ${expected}`)
}

const missAlpha = (elapsedMs: number): number => 1 - (elapsedMs / 150) ** 2

function beatmapOf(hitObjectLines: string) {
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

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
${hitObjectLines}
`
  return parseBeatmap(text, { onWarning: () => {} })
}

function scroll(): ManiaScrollReading {
  const fn = (globalThis as unknown as { window?: { __owManiaScroll?: () => ManiaScrollReading } }).window?.__owManiaScroll
  assert.ok(fn, '渲染器应当已经把 __owManiaScroll 装到 window 上')
  return fn()
}

async function setup(t: TestContext, path: PathSpec, hitObjectLines: string) {
  const kit = installManiaStubs(t)
  t.after(() => resetSettingsStoreForTest())
  installComputedStyleStub(t)
  if (path.legacy) {
    const png = fakePng()
    const names = ['mania-note1', 'mania-note2', 'mania-key1', 'mania-key2', 'mania-note1H', 'mania-note1T', 'mania-note1L', 'mania-note2H', 'mania-note2T', 'mania-note2L']
    await withManiaSkin(kit.onCleanup, Object.fromEntries(names.map((n) => [`${n}.png`, png])), '[Mania]\nKeys: 4\n')
  }
  const renderer = await createManiaRenderer(1024, 768)
  kit.onCleanup(() => renderer.dispose())
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(beatmapOf(hitObjectLines))
  // 导入皮肤时先渲染一帧催解码（与 48h 的测试同一套写法）。
  renderer.render(ruleset, 0)
  await settleTextures()
  /** 推进到 `now` 再画这一帧（与游玩循环同序：ruleset 先走，渲染器读它的状态），返回这一帧的读数。 */
  const frame = (now: number): ManiaScrollReading => {
    ruleset.advance(now)
    renderer.render(ruleset, now)
    return scroll()
  }
  /** 重画当前状态（不推进 ruleset）：`seekTo` 之后用。 */
  const redraw = (now: number): ManiaScrollReading => {
    renderer.render(ruleset, now)
    return scroll()
  }
  /** 按整数毫秒逐帧推进，直到 `done()` 为真，返回那一帧的时刻（判定落定的第一帧）。 */
  const stepUntil = (from: number, limit: number, done: () => boolean): number => {
    for (let now = from; now <= limit; now++) {
      frame(now)
      if (done()) return now
    }
    assert.fail(`到 ${limit} 仍未判定`)
  }
  return { ruleset, frame, redraw, stepUntil }
}

const tapOf = (r: ManiaScrollReading, index: number): Tap | undefined => r.taps.find((x) => x.index === index)
const holdOf = (r: ManiaScrollReading, index: number): Hold | undefined => r.holds.find((x) => x.index === index)

for (const path of PATHS) {
  test(`${path.label}：单点比音符时刻早 30 ms 命中：判定那一帧起不再画；判定前一帧不透明度为 1`, async (t) => {
    const { ruleset, frame } = await setup(t, path, '64,192,1000,1,0,0:0:0:0:0:')
    frame(900)
    const before = frame(969)
    near(tapOf(before, 0)!.alpha, 1, '判定前一帧')
    ruleset.applyInput({ column: 0, action: 'press', timeMs: 970 })
    assert.equal((ruleset.columnObjects[0] as { judged: boolean }).judged, true, '夹具前提：按下已命中')
    for (const now of [970, 985, 1000, 1100]) {
      assert.equal(tapOf(frame(now), 0), undefined, `t=${now} 命中之后当即不再画（不等音符自己的时刻）`)
    }
  })

  test(`${path.label}：单点被动 Miss：判 Miss 那一帧 J 的不透明度为 1，J+75 为 0.75，J+149 为 1 − (149/150)²，J+150 起不再画`, async (t) => {
    const { ruleset, frame, stepUntil } = await setup(t, path, '64,192,1000,1,0,0:0:0:0:0:')
    frame(900)
    near(tapOf(frame(1100), 0)!.alpha, 1, '窗口之内、未判')
    const judged = (): boolean => (ruleset.columnObjects[0] as { judged: boolean }).judged
    const J = stepUntil(1101, 1300, judged)
    assert.equal(J, 1137, '第一个整数毫秒帧：1000 + 136.5 之后')
    near(tapOf(frame(J), 0)!.alpha, 1, 'J')
    near(tapOf(frame(J + 75), 0)!.alpha, 0.75, 'J+75')
    near(tapOf(frame(J + 149), 0)!.alpha, missAlpha(149), 'J+149')
    assert.equal(tapOf(frame(J + 150), 0), undefined, 'J+150 起不再画')
    assert.equal(tapOf(frame(J + 400), 0), undefined, 'J+400')
  })

  test(`${path.label}：note lock 强制 Miss：被强制 Miss 的单点从那次按键的时刻起按 Miss 淡出，按中的那个当即消失`, async (t) => {
    const { ruleset, frame } = await setup(t, path, '64,192,1000,1,0,0:0:0:0:0:\n64,192,1080,1,0,0:0:0:0:0:')
    frame(900)
    near(tapOf(frame(1079), 0)!.alpha, 1, '按键之前：两个音符都未判')
    ruleset.applyInput({ column: 0, action: 'press', timeMs: 1080 })
    const first = ruleset.columnObjects[0] as { judged: boolean }
    const second = ruleset.columnObjects[1] as { judged: boolean }
    assert.equal(first.judged && second.judged, true, '夹具前提：后一个按中，前一个被强制 Miss')
    const at = frame(1080)
    near(tapOf(at, 0)!.alpha, 1, '强制 Miss 的单点在按键那一刻不透明度为 1（官方起点是 Result.TimeAbsolute，不是它自己的时刻 1000）')
    assert.equal(tapOf(at, 1), undefined, '按中的单点当即消失')
    near(tapOf(frame(1155), 0)!.alpha, 0.75, '按键 + 75')
    near(tapOf(frame(1229), 0)!.alpha, missAlpha(149), '按键 + 149')
    assert.equal(tapOf(frame(1230), 0), undefined, '按键 + 150 起不再画')
  })

  test(`${path.label}：往回 seek 到判定时刻之前：判定被撤销，单点重新画出，不透明度为 1（命中与 Miss 各一遍）`, async (t) => {
    const { ruleset, frame, redraw } = await setup(t, path, '64,192,1000,1,0,0:0:0:0:0:\n192,192,3000,1,0,0:0:0:0:0:')
    frame(900)
    ruleset.applyInput({ column: 0, action: 'press', timeMs: 970 })
    assert.equal(tapOf(frame(1000), 0), undefined, '命中之后不画')
    ruleset.seekTo(960)
    near(tapOf(redraw(960), 0)!.alpha, 1, '命中被撤销：回到 960，重新画出，不透明度 1')

    // Miss：先走到淡出中间，再回到判定之前。
    frame(1100)
    frame(1137)
    assert.equal((ruleset.columnObjects[0] as { judged: boolean }).judged, true, '夹具前提：1137 判了 Miss')
    near(tapOf(frame(1212), 0)!.alpha, 0.75, '淡出中')
    ruleset.seekTo(1100)
    near(tapOf(redraw(1100), 0)!.alpha, 1, 'Miss 被撤销：回到 1100，不透明度 1')
  })

  test(`${path.label}：长条头命中、在尾时刻松手：尾判定那一帧起整条不再画；按住期间不透明度为 1`, async (t) => {
    const { ruleset, frame } = await setup(t, path, '192,192,2250,128,0,2625:0:0:0:0:')
    frame(2240)
    ruleset.applyInput({ column: 1, action: 'press', timeMs: 2250 })
    for (const now of [2300, 2500, 2624]) {
      const h = holdOf(frame(now), 0)!
      for (const [label, alpha] of [['头', h.headAlpha], ['身', h.bodyAlpha], ['尾', h.tailAlpha]] as const) near(alpha, 1, `t=${now} 按住中 ${label}`)
      assert.equal(h.headHit, true)
    }
    ruleset.applyInput({ column: 1, action: 'release', timeMs: 2625 })
    const hold = ruleset.columnObjects[0] as { tailJudged: boolean; tailResult: number | null }
    assert.equal(hold.tailJudged, true, '夹具前提：尾已判')
    for (const now of [2625, 2640, 2700]) assert.equal(holdOf(frame(now), 0), undefined, `t=${now} 尾命中：整条当即不再画`)
  })

  test(`${path.label}：长条整条不按：长条得到结果的那一帧 J 头、身、尾（和头帽）不透明度都是 1，J+75 都是 0.75，J+150 起不再画；判定前恒为 1`, async (t) => {
    const { ruleset, frame, stepUntil } = await setup(t, path, '192,192,2250,128,0,2625:0:0:0:0:')
    frame(2100)
    // 判定之前：没按住也恒为 1（头被动 Miss 之后、尾判定之前）。
    for (const now of [2100, 2300, 2400, 2700]) {
      const h = holdOf(frame(now), 0)!
      for (const [label, alpha] of [['头', h.headAlpha], ['身', h.bodyAlpha], ['尾', h.tailAlpha]] as const) near(alpha, 1, `t=${now} 未判、没按住 ${label}`)
    }
    const judged = (): boolean => (ruleset.columnObjects[0] as { tailJudged: boolean }).tailJudged
    const J = stepUntil(2701, 3000, judged)
    assert.equal(J, 2830, '尾被动判 Miss 的第一个整数毫秒帧：2625 + 1.5 × 136.5 = 2829.75 之后')
    const check = (now: number, expected: number): void => {
      const h = holdOf(frame(now), 0)
      assert.ok(h, `t=${now} 应在场`)
      for (const [label, alpha] of [['头', h.headAlpha], ['身', h.bodyAlpha], ['尾', h.tailAlpha]] as const) near(alpha, expected, `t=${now}（J+${now - J}）${label}`)
      if (h.headCap !== null) near(h.headCap.alpha, expected, `t=${now}（J+${now - J}）头帽`)
      if (!path.legacy) near(h.highlight.alpha, 0, `t=${now} 没按过，高光不亮`)
    }
    check(J, 1)
    check(J + 75, 0.75)
    check(J + 149, missAlpha(149))
    assert.equal(holdOf(frame(J + 150), 0), undefined, 'J+150 起不再画')
  })
}

// 内置外观：按住高光与尾灯也跟长条本身的结果走（`ArgonHoldBodyPiece` 与 `ArgonHoldNoteTailPiece` 的 hittingLayer 都是长条的子件）。
// 头命中、按住，随后被 note lock 强制 Miss（同列后一个音符被按中）：按住在这一下结束（`DrawableHoldNote.cs:301`），高光沿 80 ms 淡出的同时，整条按 Miss 淡出。
test('内置：按住中被后一个音符的命中强制 Miss：高光不透明度 = 0.3 × 层 alpha × 长条不透明度（整条一起变）', async (t) => {
  const { ruleset, frame } = await setup(t, PATHS[0], '192,192,1000,128,0,1400:0:0:0:0:\n192,192,1450,1,0,0:0:0:0:0:')
  frame(990)
  ruleset.applyInput({ column: 1, action: 'press', timeMs: 1000 })
  // 按住一会儿，让高光爬起来（官方：起点等到 160 ms 的倍数，之后每段 80 ms）。
  for (const now of [1100, 1200, 1300]) frame(now)
  const before = holdOf(frame(1349), 0)!
  assert.ok(before.highlight.layerAlpha > 0.4, `夹具前提：高光已亮（层 alpha ${before.highlight.layerAlpha}）`)
  near(before.headAlpha, 1, '强制之前整条不透明度 1')
  // 1450 的音符被按中（offset 0），长条（尾 1400 < 1450 的起点）被强制 Miss，按下时刻 1450 是长条得到结果的时刻 J。
  ruleset.applyInput({ column: 1, action: 'press', timeMs: 1450 })
  const hold = ruleset.columnObjects[0] as { tailJudged: boolean; isHolding: boolean }
  assert.equal(hold.tailJudged, true, '夹具前提：长条被强制判掉')
  assert.equal(hold.isHolding, false)
  // 1450 时刻：Δ = 0，整条不透明度 1；之后 75 ms 整条 0.75。高光只比较「乘上长条不透明度」：layerAlpha 是层自己的（松手 80 ms 线性淡出）。
  const j = holdOf(frame(1450), 0)!
  near(j.headAlpha, 1, 'J 整条')
  near(j.highlight.alpha, 0.3 * j.highlight.layerAlpha * 1, 'J 高光 = 0.3 × 层 alpha × 1')
  const later = holdOf(frame(1475), 0)!
  near(later.headAlpha, missAlpha(25), 'J+25 整条')
  near(later.bodyAlpha, missAlpha(25), 'J+25 身')
  near(later.tailAlpha, missAlpha(25), 'J+25 尾')
  assert.ok(later.highlight.layerAlpha > 0, '夹具前提：层 alpha 还没淡完（松手 80 ms 线性）')
  near(later.highlight.alpha, 0.3 * later.highlight.layerAlpha * missAlpha(25), 'J+25 高光 = 0.3 × 层 alpha × 长条不透明度')
})
