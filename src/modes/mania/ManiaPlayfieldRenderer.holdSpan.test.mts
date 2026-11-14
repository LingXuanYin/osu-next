// 48h：长条头只在「头已命中、开始之后没松过手」时停在判定线（官方 `DrawableHoldNote.cs:255-271`、`DrawableHoldNoteHead.cs:56-64`）。
// 真实的 `ManiaPlayfieldRenderer` 与真实的 `ManiaRuleset`（按键走 `applyInput`），断言读 `window.__owManiaScroll` 里渲染器写进 Pixi 的头、尾、身的位置。
// 内置外观（Argon）与导入旧版皮肤两条绘制路径各跑三种情形：头漏判、一直按住、按到一半松手。
//
// 期望值手写：
//   内置（Argon，画布 1024×768，缩放 1）：判定线 628，滚动长度 598，时间跨度 T = 11485 / 8 × 658 / 643.2 = 1468.6586 ms；y = 628 − 598 × (物件时刻 − 当前) / T。
//   旧版（同一画布，皮肤带 mania-key1 → 旧版舞台组件启用，舞台 0..768）：判定线 = 768 − 124.8 = 643.2（官方旧版缺省 HitPosition (480 − 402) × 1.6），
//   滚动长度 643.2，时间跨度 11485 / 8 × (768 − 124.8) / 643.2 = 1435.625 ms；y = 643.2 − 643.2 × (物件时刻 − 当前) / 1435.625。
// 长条在列 1：头 2250、尾 2625；OD 5 的 meh 窗 136.5，头不按时在 2386.5 之后被动判 Miss。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { ManiaRuleset } from './ManiaRuleset.ts'
import type { ManiaScrollReading } from './ManiaPlayfieldRenderer.ts'
import { createManiaRenderer, fakePng, installComputedStyleStub, installManiaStubs, settleTextures, withManiaSkin } from './maniaRendererTestKit.mts'
import { resetSettingsStoreForTest } from '../../settings/store.ts'

const HEAD = 2250
const TAIL = 2625

interface PathGeometry {
  readonly label: string
  readonly hitLine: number
  readonly scrollLength: number
  readonly timeRange: number
}
const ARGON: PathGeometry = { label: '内置', hitLine: 628, scrollLength: 598, timeRange: (11485 / 8) * (658 / 643.2) }
const LEGACY: PathGeometry = { label: '旧版', hitLine: 643.2, scrollLength: 643.2, timeRange: 1435.625 }
const yAt = (g: PathGeometry, objectMs: number, nowMs: number): number => g.hitLine - (g.scrollLength * (objectMs - nowMs)) / g.timeRange

function near(actual: number, expected: number, label: string, tol = 1e-3): void {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: got ${actual}, want ${expected}`)
}

function rulesetWithHold(): ManiaRuleset {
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
192,192,${HEAD},128,0,${TAIL}:0:0:0:0:
448,192,9000,1,0,0:0:0:0:
`
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(parseBeatmap(text, { onWarning: () => {} }))
  return ruleset
}

function readHold(): ManiaScrollReading['holds'][number] {
  const fn = (globalThis as unknown as { window?: { __owManiaScroll?: () => ManiaScrollReading } }).window?.__owManiaScroll
  assert.ok(fn, '渲染器应当已经把 __owManiaScroll 装到 window 上')
  const hold = fn().holds.find((h) => h.index === 0)
  assert.ok(hold, '长条应在场')
  return hold
}

async function setup(t: TestContext, path: PathGeometry) {
  const kit = installManiaStubs(t)
  t.after(() => resetSettingsStoreForTest())
  installComputedStyleStub(t)
  if (path === LEGACY) {
    const png = fakePng()
    const names = ['mania-note1', 'mania-note2', 'mania-key1', 'mania-key2', 'mania-note1H', 'mania-note1T', 'mania-note1L', 'mania-note2H', 'mania-note2T', 'mania-note2L']
    await withManiaSkin(kit.onCleanup, Object.fromEntries(names.map((n) => [`${n}.png`, png])), '[Mania]\nKeys: 4\n')
  }
  const renderer = await createManiaRenderer(1024, 768)
  kit.onCleanup(() => renderer.dispose())
  const ruleset = rulesetWithHold()
  // 导入皮肤时先渲染一帧催解码（与 39h 的测试同一套写法）。
  renderer.render(ruleset, 1000)
  await settleTextures()
  /** 推进到 `t` 再画这一帧（与游玩循环同序：ruleset 先走，渲染器读它的状态）。 */
  const frame = (t: number): ManiaScrollReading['holds'][number] => {
    ruleset.advance(t)
    renderer.render(ruleset, t)
    return readHold()
  }
  return { ruleset, frame }
}

for (const path of [ARGON, LEGACY]) {
  test(`${path.label}：头漏判后头越过判定线，位置 = 按头时刻算的滚动位置；身子长度不随时间缩短`, async (t) => {
    const { ruleset, frame } = await setup(t, path)
    frame(2100)
    const samples = [2450, 2500, 2550].map((now) => ({ now, h: frame(now) }))
    assert.equal(ruleset.columnObjects[0]!.kind === 'hold' && ruleset.columnObjects[0]!.headJudged, true, '夹具前提：头已被动判完')
    for (const { now, h } of samples) {
      near(h.headY, yAt(path, HEAD, now), `t=${now} 头`)
      near(h.tailY, yAt(path, TAIL, now), `t=${now} 尾`)
      assert.ok(h.headY > path.hitLine + 10, `t=${now} 头在判定线之下（${h.headY}）`)
      assert.equal(h.headHit, false, `t=${now} 读数：头没命中`)
      assert.equal(h.droppedAtMs, null, `t=${now} 读数：没松过手`)
    }
    near(samples[2]!.h.bodyHeight, samples[0]!.h.bodyHeight, '身长不变')
  })

  test(`${path.label}：头命中、一直按住：头停在判定线上（回归）`, async (t) => {
    const { ruleset, frame } = await setup(t, path)
    frame(2240)
    ruleset.applyInput({ column: 1, action: 'press', timeMs: HEAD })
    for (const now of [2300, 2450]) {
      const h = frame(now)
      near(h.headY, path.hitLine, `t=${now} 头在判定线`)
      assert.equal(h.headHit, true, `t=${now} 读数：头已命中`)
      assert.equal(h.droppedAtMs, null, `t=${now} 读数：没松过手`)
    }
    near(frame(2450).tailY, yAt(path, TAIL, 2450), '尾照常滚')
  })

  test(`${path.label}：按到一半松手：松手之后头逐帧离开判定线，位移 = 从松手时刻起按滚动速度走过的距离`, async (t) => {
    const { ruleset, frame } = await setup(t, path)
    frame(2240)
    ruleset.applyInput({ column: 1, action: 'press', timeMs: HEAD })
    near(frame(2390).headY, path.hitLine, '松手前在判定线')
    ruleset.applyInput({ column: 1, action: 'release', timeMs: 2400 })
    let previous = path.hitLine
    for (const now of [2420, 2450, 2500]) {
      const h = frame(now)
      near(h.headY, path.hitLine + (path.scrollLength * (now - 2400)) / path.timeRange, `t=${now} 头`)
      near(h.tailY, yAt(path, TAIL, now), `t=${now} 尾`)
      assert.ok(h.headY > previous, `t=${now} 头逐帧离开判定线`)
      previous = h.headY
    }
    // 再按住也不回到判定线（官方 DroppedHoldAfter 只问有没有松过）。
    ruleset.applyInput({ column: 1, action: 'press', timeMs: 2510 })
    near(frame(2530).headY, path.hitLine + (path.scrollLength * 130) / path.timeRange, '再按住：头仍随长条滚走')
  })
}
