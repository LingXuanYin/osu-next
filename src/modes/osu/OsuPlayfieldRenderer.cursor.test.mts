// 17c 段 B：osu 光标层（光标精灵、拖尾、涟漪、边框）经真实 `OsuPlayfieldRenderer` + 真实 `OsuRuleset` 在 Node 里渲染（不读像素，断言读 Pixi 场景图的真实状态，经钩子 `__owOsuCursorLayer`）。
// 桩同 `OsuPlayfieldRenderer.feedback.test.mts`。期望值全是手算的字面数字或测试内抄写的官方公式（出处写在旁边），不 import 被测模块的常数；
// 画布像素的换算用 `createOsuPlayfieldTransform`（全仓唯一的换算点）。
//
// 出处（`pinned-b11b274d`，framework `pinned-framework-2026.629.0`）：
//   光标尺寸 `OsuCursor.cs:25`（28）、`:103-114`、`:133-134`；按下放大 / 收回 `SkinnableCursor.cs:11-23`；叠层淡出 / 淡入 `OsuCursorContainer.cs:129-139`；
//   缓动 framework `DefaultEasingFunction.cs:13-25`、`:84-85`、`:129-130`；拖尾 `CursorTrail.cs:201`、`ArgonCursorTrail.cs:14-26`；涟漪 `CursorRippleVisualiser.cs:78-90`、`:102-105`；
//   边框 `PlayfieldBorder.cs:24-27`、`:96-112`、`OsuPlayfield.cs:170-172`、`LegacyRulesetExtensions.cs:46-58`。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { ModeRenderer } from '../../engine/ModeRenderer.ts'
import { createOsuPlayfieldTransform } from '../../engine/PlayfieldTransform.ts'
import { buildVisibilityConfig } from '../../mods/visibility.ts'
import { resetSettingsStoreForTest, setSetting } from '../../settings/store.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { fakeDocument, installBrowserStubs } from '../taiko/taikoRendererTestKit.mts'
import { OsuPlayfieldRenderer } from './OsuPlayfieldRenderer.ts'
import { OsuRuleset } from './OsuRuleset.ts'
import type { OsuFeedbackStatsSnapshot } from './osuFeedbackStats.ts'
import type { OsuCursorReading } from './osuCursorLayer.ts'
import { cursorBlockedFlashTintAt } from './cursorVisuals.ts'

const WIDTH = 1280
const HEIGHT = 720

function mapWithCs(cs: number): string {
  return `osu file format v14

[General]
Mode: 0
StackLeniency: 0.7

[Difficulty]
HPDrainRate:5
CircleSize:${cs}
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,1,100,1,0

[HitObjects]
50,50,60000,5,0,0:0:0:0:
`
}

interface Rig {
  readonly stage: Container
  readonly renderer: OsuPlayfieldRenderer
  readonly ruleset: OsuRuleset
  /** 墙钟（毫秒），测试手动推进；光标层的淡出、拖尾老化、边框过渡走它。 */
  wall: number
}

async function setup(t: TestContext, options?: { cs?: number; flashlight?: boolean }): Promise<Rig> {
  resetSettingsStoreForTest()
  t.after(() => resetSettingsStoreForTest())
  installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  const stage = new Container()
  const rig: Rig = { stage, renderer: null as never, ruleset: null as never, wall: 10_000 }
  const visibility = options?.flashlight ? buildVisibilityConfig('osu', ['FL']) : undefined
  const renderer = await OsuPlayfieldRenderer.create(stage, WIDTH, HEIGHT, visibility ? { visibility } : undefined, { cursor: { clock: () => rig.wall } })
  t.after(() => renderer.dispose())
  const ruleset = new OsuRuleset()
  ruleset.loadBeatmap(parseBeatmap(mapWithCs(options?.cs ?? 5), { onWarning: () => {} }))
  return Object.assign(rig, { renderer, ruleset })
}

function cursorHook(): OsuCursorReading {
  const read = (globalThis as unknown as { window: { __owOsuCursorLayer?: () => OsuCursorReading } }).window.__owOsuCursorLayer
  assert.ok(read, '渲染器应当已经把 __owOsuCursorLayer 装到 window 上')
  return read()
}

function statsHook(): OsuFeedbackStatsSnapshot {
  const read = (globalThis as unknown as { window: { __owOsuFeedbackStats?: () => OsuFeedbackStatsSnapshot } }).window.__owOsuFeedbackStats
  assert.ok(read)
  return read()
}

function assertClose(actual: number, expected: number, label: string, tolerance = 1e-6): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}：期望 ${expected}，实际 ${actual}（容差 ${tolerance}）`)
}

const K = createOsuPlayfieldTransform(WIDTH, HEIGHT)

/** 官方 `Easing.OutElasticHalf`（`DefaultEasingFunction.cs:129-130`）与它的常量（`:13-25`），测试内抄写。 */
function outElasticHalf(t: number): number {
  const c = (2 * Math.PI) / 0.3
  const c2 = 0.3 / 4
  const offset = Math.pow(2, -10) * Math.sin((0.5 - c2) * c)
  return Math.pow(2, -10 * t) * Math.sin((0.5 * t - c2) * c) + 1 - offset * t
}

/** 官方 `Easing.OutQuint`（`DefaultEasingFunction.cs:84-85`）。 */
const outQuint = (t: number): number => 1 - Math.pow(1 - t, 5)

test('层次：边框在最底（`OsuPlayfield.cs:62-65`），光标层在判定层之上、FL 之下（`Playfield.cs:146`、`DrawableRuleset.cs:184-188`）', async (t) => {
  const { stage } = await setup(t, { flashlight: true })
  const labels = stage.children.map((c) => c.label)
  assert.equal(labels[0], 'osu-playfield-border', `边框是舞台的第一个子节点：${labels.join(', ')}`)
  const cursorIndex = labels.indexOf('osu-cursor')
  assert.ok(cursorIndex > labels.indexOf('osu-judgement-above'), '光标层在判定文字层之上')
  assert.ok(cursorIndex > labels.indexOf('osu-objects'), '光标层在物件层之上')
  assert.equal(cursorIndex, labels.length - 2, 'FL 层是最后一个，光标层紧挨在它下面')
  assert.equal(labels[labels.length - 1], 'flashlight')
})

test('osu 的玩法区提供用户光标，悬停区是整块舞台（DrawableOsuRuleset.cs:62「always show the gameplay cursor」；17e）', async (t) => {
  const { renderer } = await setup(t)
  assert.equal(renderer.providesCursor, true)
  assert.equal((renderer as ModeRenderer).cursorProviderContains, undefined, '不给悬停区限定：整块舞台都算')
})

test('光标精灵：没有位置样本时不画；有样本后落在 toCanvas(样本位置)，外环屏上直径 = 28 osu px × 画布缩放', async (t) => {
  const { renderer, ruleset } = await setup(t)
  renderer.render(ruleset, 1000)
  assert.equal(cursorHook().cursor.visible, false, '没收到过指针事件：光标精灵不画')
  ruleset.applyInput({ kind: 'move', x: 100, y: 200, timeMs: 1000 })
  renderer.render(ruleset, 1000)
  const reading = cursorHook()
  const at = K.toCanvas(100, 200)
  assert.equal(reading.cursor.visible, true)
  assertClose(reading.cursor.x, at.x, '光标 x')
  assertClose(reading.cursor.y, at.y, '光标 y')
  assertClose(reading.cursor.ringWidthPx, 28 * K.scale, '外环直径（OsuCursor.SIZE = 28）')
  assertClose(reading.cursor.dotWidthPx, 6 * K.scale, '中心点显示尺寸 6 osu px（直径 28 × 0.2 = 5.6 取整画布）')
  ruleset.applyInput({ kind: 'move', x: 300, y: 50, timeMs: 1100 })
  renderer.render(ruleset, 1100)
  const moved = K.toCanvas(300, 50)
  assertClose(cursorHook().cursor.x, moved.x, '移动后的光标 x')
  assertClose(cursorHook().cursor.y, moved.y, '移动后的光标 y')
})

test('光标尺寸：用户尺寸 × mod 缩放；自动尺寸开且有谱面时再乘 0.9 × (1 − 0.14 × (CS − 5))（CS 7 → 0.648）', async (t) => {
  const { renderer, ruleset } = await setup(t, { cs: 7 })
  ruleset.applyInput({ kind: 'move', x: 100, y: 100, timeMs: 1000 })
  renderer.render(ruleset, 1000)
  assertClose(cursorHook().cursor.cursorScale, 1, '默认尺寸 1.0、自动尺寸关')
  setSetting(SETTINGS_SCHEMA.gameplayCursorSize, 1.5)
  renderer.render(ruleset, 1001)
  assertClose(cursorHook().cursor.cursorScale, 1.5, '用户尺寸 1.5')
  assertClose(cursorHook().cursor.ringWidthPx, 28 * 1.5 * K.scale, '外环直径随之放大')
  setSetting(SETTINGS_SCHEMA.autoCursorSize, true)
  renderer.render(ruleset, 1002)
  // 手算（官方 latest-20261126 OsuCursor.cs:133，1.8 × CalculateScaleFromCircleSize）：0.9 × (1 − 0.14 × 2) = 0.648；× 1.5 = 0.972。
  assertClose(cursorHook().cursor.cursorScale, 0.972, 'CS 7 的自动尺寸')
})

test('按下放大：每次按下从 1 起 400 ms OutElasticHalf 到 1.2；全部松开后 400 ms OutQuad 收回 1；外环随之放大、中心点不变', async (t) => {
  const { renderer, ruleset } = await setup(t)
  ruleset.applyInput({ kind: 'move', x: 100, y: 100, timeMs: 900 })
  renderer.render(ruleset, 900)
  assertClose(cursorHook().cursor.expandScale, 1, '没按下：1')
  renderer.onRulesetInput({ type: 'press', action: 'primary', timeMs: 1000 })
  // 手算：t = 100/400 = 0.25 → 1 + 0.2 × OutElasticHalf(0.25)（OutElasticHalf 先越过 1，这是官方行为）。
  renderer.render(ruleset, 1100)
  assertClose(cursorHook().cursor.expandScale, 1 + 0.2 * outElasticHalf(0.25), '按下后 100 ms', 1e-9)
  assert.ok(cursorHook().cursor.expandScale > 1.2, '0.25 处 OutElasticHalf 越过终点')
  renderer.render(ruleset, 1400)
  assertClose(cursorHook().cursor.expandScale, 1.2, '按下后 400 ms')
  assertClose(cursorHook().cursor.ringWidthPx, 28 * 1.2 * K.scale, '外环 28 × 1.2')
  assertClose(cursorHook().cursor.dotWidthPx, 6 * K.scale, '中心点不随外环放大')
  // 两个键：第二个键再按一次重新从 1 放大；松开一个键仍保持放大；全部松开才收回。
  renderer.onRulesetInput({ type: 'press', action: 'secondary', timeMs: 1500 })
  renderer.render(ruleset, 1500)
  assertClose(cursorHook().cursor.expandScale, 1, '第二次按下：scale 先回到 1 再放大（官方 Expand 先 ScaleTo(1)）')
  renderer.onRulesetInput({ type: 'release', action: 'primary', timeMs: 2000 })
  renderer.render(ruleset, 2000 + 400)
  assertClose(cursorHook().cursor.expandScale, 1.2, '还有一个键按着：不收回')
  renderer.onRulesetInput({ type: 'release', action: 'secondary', timeMs: 3000 })
  // 手算：松开那一刻 scale = 1.2（放大早已走完）；OutQuad(0.5) = 0.75 → 1.2 + (1 − 1.2) × 0.75 = 1.05。
  renderer.render(ruleset, 3200)
  assertClose(cursorHook().cursor.expandScale, 1.05, '松开后 200 ms')
  renderer.render(ruleset, 3400)
  assertClose(cursorHook().cursor.expandScale, 1, '松开后 400 ms')
})

test('叠层盖住：光标层淡到 0.05、光标缩到 0.8（450 ms OutQuint）；移开后淡回 1、缩回 1（300 / 400 ms OutQuint）；走墙钟', async (t) => {
  const rig = await setup(t)
  const { renderer, ruleset } = rig
  ruleset.applyInput({ kind: 'move', x: 100, y: 100, timeMs: 1000 })
  renderer.render(ruleset, 1000)
  assertClose(cursorHook().cursor.alpha, 1, '默认显示')
  renderer.setCursorVisible(false)
  renderer.render(ruleset, 1000) // 暂停：游玩时间不动，墙钟照走
  rig.wall += 225
  renderer.render(ruleset, 1000)
  // 手算：t = 225/450 = 0.5；OutQuint(0.5) = 1 − 0.5^5 = 0.96875；alpha = 1 − 0.95 × 0.96875，scale = 1 − 0.2 × 0.96875。
  assertClose(cursorHook().cursor.alpha, 1 - 0.95 * outQuint(0.5), '淡出 225 ms 的 alpha')
  assertClose(cursorHook().cursor.popScale, 1 - 0.2 * outQuint(0.5), '淡出 225 ms 的缩放')
  rig.wall += 225
  renderer.render(ruleset, 1000)
  assertClose(cursorHook().cursor.alpha, 0.05, '淡出完成')
  assertClose(cursorHook().cursor.popScale, 0.8, '缩小完成')
  renderer.setCursorVisible(true)
  renderer.render(ruleset, 1000)
  rig.wall += 150
  renderer.render(ruleset, 1000)
  // 手算：淡入 300 ms：t = 0.5 → alpha = 0.05 + 0.95 × 0.96875；缩放 400 ms：t = 150/400 = 0.375 → 0.8 + 0.2 × OutQuint(0.375)。
  assertClose(cursorHook().cursor.alpha, 0.05 + 0.95 * outQuint(0.5), '淡入 150 ms 的 alpha')
  assertClose(cursorHook().cursor.popScale, 0.8 + 0.2 * outQuint(0.375), '淡入 150 ms 的缩放')
  rig.wall += 300
  renderer.render(ruleset, 1000)
  assertClose(cursorHook().cursor.alpha, 1, '淡入完成')
  assertClose(cursorHook().cursor.popScale, 1, '缩放完成')
})

test('恢复门的游玩光标（128，`OsuResumeOverlay.cs:82-83`）：给了实时位置就跟着它走，不读游玩时间上的样本、也不往 ruleset 里记任何输入', async (t) => {
  const { renderer, ruleset } = await setup(t)
  ruleset.applyInput({ kind: 'move', x: 100, y: 200, timeMs: 1000 })
  renderer.render(ruleset, 1000)
  const sample = K.toCanvas(100, 200)
  assertClose(cursorHook().cursor.x, sample.x, '前提：光标在样本位置')
  // 暂停：游玩时间不走；指针在画布像素 (640, 100) 处。
  renderer.setLiveCursorPosition(640, 100)
  renderer.render(ruleset, 1000)
  assert.equal(cursorHook().cursor.visible, true)
  assertClose(cursorHook().cursor.x, 640, '实时位置 x')
  assertClose(cursorHook().cursor.y, 100, '实时位置 y')
  renderer.setLiveCursorPosition(300, 500)
  renderer.render(ruleset, 1000)
  assertClose(cursorHook().cursor.x, 300, '指针再动：光标跟着，游玩时间仍是 1000')
  assertClose(cursorHook().cursor.y, 500, '指针再动 y')
  const track = ruleset.cursorPositionAt(1000)!
  assertClose(track.x, 100, 'ruleset 的样本没被改（x）')
  assertClose(track.y, 200, 'ruleset 的样本没被改（y）')
})

test('恢复门放行之后：光标留在指针处，直到 ruleset 收到下一个真实样本再交还给它（不弹回暂停前的样本位置）', async (t) => {
  const { renderer, ruleset } = await setup(t)
  ruleset.applyInput({ kind: 'move', x: 100, y: 200, timeMs: 1000 })
  renderer.render(ruleset, 1000)
  renderer.setLiveCursorPosition(300, 500)
  renderer.render(ruleset, 1000)
  renderer.setLiveCursorPosition(null) // 门放行
  renderer.render(ruleset, 1000)
  assertClose(cursorHook().cursor.x, 300, '放行当帧：仍在指针处（x）')
  assertClose(cursorHook().cursor.y, 500, '放行当帧：仍在指针处（y）')
  renderer.render(ruleset, 1016)
  assertClose(cursorHook().cursor.x, 300, '时钟重新走起、指针没动：仍在指针处')
  ruleset.applyInput({ kind: 'move', x: 150, y: 250, timeMs: 1030 })
  renderer.render(ruleset, 1030)
  const next = K.toCanvas(150, 250)
  assertClose(cursorHook().cursor.x, next.x, '下一个真实样本到了：交还给 ruleset（x）')
  assertClose(cursorHook().cursor.y, next.y, '下一个真实样本到了：交还给 ruleset（y）')
  // 之后不再回到实时位置。
  renderer.render(ruleset, 1046)
  assertClose(cursorHook().cursor.x, next.x, '之后一直跟样本')
})

test('恢复门的游玩光标：没有任何样本时（暂停前没动过指针）也画；进入实时位置时拖尾清空、不把样本与指针之间连成一道', async (t) => {
  const rig = await setup(t)
  const { renderer, ruleset } = rig
  renderer.render(ruleset, 1000)
  assert.equal(cursorHook().cursor.visible, false, '前提：没有样本不画')
  renderer.setLiveCursorPosition(200, 200)
  renderer.render(ruleset, 1000)
  assert.equal(cursorHook().cursor.visible, true, '有实时位置就画')
  renderer.setLiveCursorPosition(null)
  renderer.render(ruleset, 1000)
  // 有样本的情形：样本在远处，进入实时位置时拖尾不能把两处连起来。
  const end = sweepRight(rig, 2000, 6)
  assert.ok(cursorHook().trail.parts.length > 0, '前提：拖尾有片')
  rig.wall += 16
  renderer.setLiveCursorPosition(1000, 600)
  renderer.render(ruleset, end)
  assert.equal(cursorHook().trail.parts.length, 0, '进入实时位置：拖尾清空')
  rig.wall += 16
  renderer.setLiveCursorPosition(1040, 600)
  renderer.render(ruleset, end)
  const parts = cursorHook().trail.parts
  assert.ok(parts.length > 0, '实时位置移动之后拖尾跟着出片')
  for (const p of parts) assert.ok(p.x >= 1000 - 1e-6, `拖尾只在实时路径上：x = ${p.x}`)
})

/** 沿 y = 100 从 x = 50 起每帧右移 40 osu 像素，一共 `frames` 帧，每帧游玩时间与墙钟各走 16 ms。返回最后一帧的游玩时间。 */
function sweepRight(rig: Rig, startMs: number, frames: number, y = 100): number {
  let t = startMs
  for (let i = 0; i < frames; i++) {
    rig.ruleset.applyInput({ kind: 'move', x: 50 + 40 * i, y, timeMs: t })
    rig.renderer.render(rig.ruleset, t)
    if (i < frames - 1) {
      t += 16
      rig.wall += 16
    }
  }
  return t
}

test('拖尾：沿路径每 6.144 osu px 一片（间距 = 48 / 2.5 × 0.4 = 7.68 局部单位，× 拖尾缩放 0.8），片宽 = 48 × 0.8 = 38.4 osu px；总数 = ⌊250 / 7.68⌋ = 32', async (t) => {
  const rig = await setup(t)
  sweepRight(rig, 1000, 6) // x：50 → 250，路径长 200 osu px = 250 局部单位
  const trail = cursorHook().trail
  assert.equal(trail.parts.length, 32, `片数：${trail.parts.length}`)
  const k = K.scale
  const first = trail.parts[0]!
  assertClose(first.x, K.toCanvas(50 + 6.144, 100).x, '第一片的 x（起点 + 一个间距）', 1e-6)
  assertClose(first.y, K.toCanvas(50, 100).y, '第一片的 y')
  for (let i = 1; i < trail.parts.length; i++) {
    assertClose(trail.parts[i]!.x - trail.parts[i - 1]!.x, 6.144 * k, `第 ${i} 片与上一片的间距`, 1e-6)
  }
  assertClose(first.widthPx, 38.4 * k, '片宽 48 × 0.8')
  assertClose(first.heightPx, 38.4 * k, '片高')
})

test('拖尾的透明度随片龄（墙钟）：0.8 × (1 − 片龄 / 300)^4；300 ms 之后片消失；最新一片的片龄是 0', async (t) => {
  const rig = await setup(t)
  const end = sweepRight(rig, 1000, 6)
  assertClose(cursorHook().trail.parts.at(-1)!.ageMs, 0, '最新一片刚出生')
  assertClose(cursorHook().trail.parts.at(-1)!.alpha, 0.8, '片龄 0 的 alpha')
  rig.wall += 150
  rig.renderer.render(rig.ruleset, end) // 光标没动：游玩时间不变，不再加片
  const aged = cursorHook().trail.parts
  assert.equal(aged.length, 32, '150 ms 后片都还在')
  for (const p of aged) {
    // 手算：片龄 a → 0.8 × (1 − a/300)^4（段 A 的裁定 H）；最新一片 150 ms → 0.8 × 0.5^4 = 0.05。
    assertClose(p.alpha, 0.8 * Math.pow(1 - p.ageMs / 300, 4), `片龄 ${p.ageMs} 的 alpha`, 1e-9)
  }
  assertClose(aged.at(-1)!.alpha, 0.05, '最新一片 150 ms 后', 1e-9)
  rig.wall += 150
  rig.renderer.render(rig.ruleset, end)
  assert.equal(cursorHook().trail.parts.length, 0, '300 ms 之后全部消失')
})

test('拖尾的间距取光标尺寸（setting 2.0 → 间距与片宽翻倍），片宽另乘按下放大（官方两个量不是同一个：`OsuCursorContainer.cs:74`、`:93`）', async (t) => {
  const rig = await setup(t)
  setSetting(SETTINGS_SCHEMA.gameplayCursorSize, 2)
  rig.ruleset.applyInput({ kind: 'move', x: 50, y: 100, timeMs: 900 })
  rig.renderer.render(rig.ruleset, 900)
  rig.renderer.onRulesetInput({ type: 'press', action: 'primary', timeMs: 1000 })
  rig.wall += 500
  rig.renderer.render(rig.ruleset, 1500) // 按下后 500 ms：放大早已走完，scale 1.2
  rig.ruleset.applyInput({ kind: 'move', x: 150, y: 100, timeMs: 1516 })
  rig.wall += 16
  rig.renderer.render(rig.ruleset, 1516)
  const parts = cursorHook().trail.parts
  const k = K.scale
  assert.ok(parts.length >= 3, `有片：${parts.length}`)
  // 手算：间距 = 48 × 2 / 2.5 × 0.4 × 0.8 = 12.288 osu px（不含按下放大）；片宽 = 48 × 1.2 × 2 × 0.8 = 92.16 osu px。
  assertClose(parts[1]!.x - parts[0]!.x, 12.288 * k, '间距只随光标尺寸', 1e-6)
  assertClose(parts[0]!.widthPx, 92.16 * k, '片宽 = 48 × 按下放大 1.2 × 光标尺寸 2 × 0.8', 1e-6)
})

test('拖尾开关：关掉后 200 ms 线性淡到 0，开回来淡回 1（`OsuCursorContainer.cs:60`）', async (t) => {
  const rig = await setup(t)
  rig.ruleset.applyInput({ kind: 'move', x: 100, y: 100, timeMs: 1000 })
  rig.renderer.render(rig.ruleset, 1000)
  assertClose(cursorHook().trail.alpha, 1, '默认开')
  setSetting(SETTINGS_SCHEMA.cursorTrailEnabled, false)
  rig.renderer.render(rig.ruleset, 1000)
  assertClose(cursorHook().trail.alpha, 1, '刚关的那一帧还是 1')
  rig.wall += 100
  rig.renderer.render(rig.ruleset, 1000)
  assertClose(cursorHook().trail.alpha, 0.5, '100 ms 线性到 0.5')
  rig.wall += 100
  rig.renderer.render(rig.ruleset, 1000)
  assertClose(cursorHook().trail.alpha, 0, '200 ms 到 0')
  setSetting(SETTINGS_SCHEMA.cursorTrailEnabled, true)
  rig.renderer.render(rig.ruleset, 1000)
  rig.wall += 100
  rig.renderer.render(rig.ruleset, 1000)
  assertClose(cursorHook().trail.alpha, 0.5, '开回来 100 ms 到 0.5')
})

test('涟漪：默认关（`OsuRulesetConfigManager.cs:23`）；打开后每次按下一圈，直径 128 × 光标尺寸 × (0.1 + 0.9 × OutQuad)，alpha 0.1 线性到 0，700 ms 后消失', async (t) => {
  const rig = await setup(t)
  const { renderer, ruleset } = rig
  ruleset.applyInput({ kind: 'move', x: 100, y: 200, timeMs: 1000 })
  renderer.onRulesetInput({ type: 'press', action: 'primary', timeMs: 1000 })
  renderer.render(ruleset, 1000)
  assert.equal(cursorHook().ripples.length, 0, '默认关：按下不出涟漪')

  setSetting(SETTINGS_SCHEMA.cursorRippleEnabled, true)
  renderer.onRulesetInput({ type: 'release', action: 'primary', timeMs: 1050 })
  renderer.onRulesetInput({ type: 'press', action: 'primary', timeMs: 1100 })
  renderer.render(ruleset, 1100)
  let ripples = cursorHook().ripples
  assert.equal(ripples.length, 1, '松开不出涟漪，按下出一圈')
  const at = K.toCanvas(100, 200)
  assertClose(ripples[0]!.x, at.x, '涟漪位置 x')
  assertClose(ripples[0]!.y, at.y, '涟漪位置 y')
  assertClose(ripples[0]!.widthPx, 12.8 * K.scale, '起始直径 128 × 0.1')
  assertClose(ripples[0]!.alpha, 0.1, '起始 alpha 0.1')
  renderer.render(ruleset, 1100 + 350)
  ripples = cursorHook().ripples
  // 手算：t = 350/700 = 0.5；OutQuad(0.5) = 0.75 → 128 × (0.1 + 0.9 × 0.75) = 99.2；alpha = 0.1 × (1 − 0.5) = 0.05。
  assertClose(ripples[0]!.widthPx, 99.2 * K.scale, '350 ms 的直径')
  assertClose(ripples[0]!.alpha, 0.05, '350 ms 的 alpha')
  renderer.render(ruleset, 1100 + 700)
  assert.equal(cursorHook().ripples.length, 0, '700 ms 后消失')
})

test('涟漪：位置取按下那一刻的光标，直径乘光标尺寸；追帧时早于 700 ms 的按下不再出涟漪', async (t) => {
  const rig = await setup(t)
  const { renderer, ruleset } = rig
  setSetting(SETTINGS_SCHEMA.cursorRippleEnabled, true)
  setSetting(SETTINGS_SCHEMA.gameplayCursorSize, 2)
  ruleset.applyInput({ kind: 'move', x: 100, y: 200, timeMs: 1000 })
  renderer.onRulesetInput({ type: 'press', action: 'primary', timeMs: 1000 })
  ruleset.applyInput({ kind: 'move', x: 300, y: 50, timeMs: 1100 })
  renderer.onRulesetInput({ type: 'press', action: 'secondary', timeMs: 1100 })
  renderer.render(ruleset, 1100)
  const ripples = cursorHook().ripples
  assert.equal(ripples.length, 2)
  assertClose(ripples[0]!.x, K.toCanvas(100, 200).x, '第一圈在第一次按下的位置')
  assertClose(ripples[1]!.x, K.toCanvas(300, 50).x, '第二圈在第二次按下的位置')
  assertClose(ripples[1]!.widthPx, 128 * 2 * 0.1 * K.scale, '起始直径 128 × 光标尺寸 2 × 0.1')

  renderer.onRulesetInput({ type: 'press', action: 'primary', timeMs: 1200 })
  renderer.render(ruleset, 1200 + 700) // 这一下按下到被消化时已满 700 ms
  assert.equal(cursorHook().ripples.length, 0, '早已过期的按下不出涟漪，上两圈也已过期')
})

test('倒带（回放 seek）：拖尾与涟漪清空，按下状态按落点那一刻重算', async (t) => {
  const rig = await setup(t)
  const { renderer, ruleset } = rig
  setSetting(SETTINGS_SCHEMA.cursorRippleEnabled, true)
  const end = sweepRight(rig, 2000, 6)
  renderer.onRulesetInput({ type: 'press', action: 'primary', timeMs: end })
  renderer.render(ruleset, end)
  assert.equal(cursorHook().trail.parts.length, 32)
  assert.equal(cursorHook().ripples.length, 1)
  renderer.render(ruleset, 1000) // 倒带到 1000（落点之前没有任何输入样本）
  assert.equal(cursorHook().trail.parts.length, 0, '倒带之后拖尾清空')
  assert.equal(cursorHook().ripples.length, 0, '倒带之后涟漪清空')
  assertClose(cursorHook().cursor.expandScale, 1, '落点那一刻没按着：不放大')
})

test('输入拦截闪红（P1-43，`InputBlockingMod.cs:27`、`:98`）：被拦下的按下（blocked）让整个光标容器染红，1000 ms OutQuint 回到白；走游玩时间；再被拦一次从红重来；倒带清掉', async (t) => {
  const rig = await setup(t)
  const { renderer, ruleset } = rig
  ruleset.applyInput({ kind: 'move', x: 100, y: 100, timeMs: 900 })
  renderer.render(ruleset, 900)
  assert.equal(cursorHook().cursor.flashTint, 0xffffff, '没被拦过：无着色')
  // 没被拦下的按下不闪。
  renderer.onRulesetInput({ type: 'press', action: 'primary', timeMs: 1000 })
  renderer.render(ruleset, 1000)
  assert.equal(cursorHook().cursor.flashTint, 0xffffff, '正常按下不闪红')
  // 被拦下的按下：这一帧就是纯红。
  renderer.onRulesetInput({ type: 'press', action: 'secondary', timeMs: 1500, blocked: true })
  renderer.render(ruleset, 1500)
  assert.equal(cursorHook().cursor.flashTint, 0xff0000, '拦下那一刻纯红')
  // 手算：100 ms → OutQuint(0.1) = 0.40951，线性空间 G = B = 0.40951 → sRGB 0.6722 → 171。
  renderer.render(ruleset, 1600)
  assert.equal(cursorHook().cursor.flashTint, 0xffabab, '100 ms 后')
  // 暂停（游玩时间不动）：墙钟再走也不褪（光标在帧稳定容器里）。
  rig.wall += 5000
  renderer.render(ruleset, 1600)
  assert.equal(cursorHook().cursor.flashTint, 0xffabab, '游玩时间不动，颜色不动')
  // 再拦一次：从红重来。
  renderer.onRulesetInput({ type: 'press', action: 'primary', timeMs: 1700, blocked: true })
  renderer.render(ruleset, 1700)
  assert.equal(cursorHook().cursor.flashTint, 0xff0000, '第二次被拦：重新染红')
  renderer.render(ruleset, 2700)
  assert.equal(cursorHook().cursor.flashTint, 0xffffff, '1000 ms 后回白')
  // 倒带：清掉。
  renderer.onRulesetInput({ type: 'press', action: 'primary', timeMs: 2800, blocked: true })
  renderer.render(ruleset, 2800)
  assert.equal(cursorHook().cursor.flashTint, 0xff0000)
  renderer.render(ruleset, 1000)
  assert.equal(cursorHook().cursor.flashTint, 0xffffff, '倒带后清掉')
})

// 66 号票：seek 通知（`ModeRenderer.onSeek`，游玩屏的 `requestSeek` 在 ruleset 时间线真的被搬动之后调）。光标层当场按落点重置，通知之后、下一帧之前到达的输入按自己的时刻生效，
// 不再被下一帧才发现的跳变清掉（官方的闪红是游玩时钟上的 transform、seek 不移除它，`InputBlockingMod.cs:98`；按下即放大，`OsuCursorContainer.cs:98-125`，没有待处理队列）。

/** 先把游玩时间推到 5000（光标层的 `lastTrackMs` 在 5000），让「seek 到 1000」是一次真的倒退。 */
function renderTo5000(rig: Rig): void {
  rig.ruleset.applyInput({ kind: 'move', x: 100, y: 100, timeMs: 900 })
  rig.renderer.render(rig.ruleset, 5000)
}

test('seek 通知之后、下一帧之前到达的被拦下的按下照常闪红：从它自己的时刻起，1000 ms OutQuint 回白（`InputBlockingMod.cs:27`、`:98`）', async (t) => {
  const rig = await setup(t)
  const { renderer, ruleset } = rig
  renderTo5000(rig)
  renderer.onSeek(ruleset, 1000)
  renderer.onRulesetInput({ type: 'press', action: 'secondary', timeMs: 1000, blocked: true })
  renderer.render(ruleset, 1031)
  const tint = cursorHook().cursor.flashTint
  assert.notEqual(tint, 0xffffff, '闪红没有被 seek 吞掉')
  assert.equal((tint >> 16) & 0xff, 0xff, '红通道恒 255')
  assert.equal(tint, cursorBlockedFlashTintAt(31), '31 ms 处的颜色（OutQuint）')
  renderer.render(ruleset, 2000)
  assert.equal(cursorHook().cursor.flashTint, 0xffffff, '1000 ms 后回白')
})

test('seek 通知之后到达的普通按下照常计数、放大、出涟漪（`OsuCursorContainer.cs:98-125`）', async (t) => {
  const rig = await setup(t)
  const { renderer, ruleset } = rig
  setSetting(SETTINGS_SCHEMA.cursorRippleEnabled, true)
  renderTo5000(rig)
  renderer.onSeek(ruleset, 1000)
  ruleset.applyInput({ kind: 'move', x: 100, y: 100, timeMs: 1000 })
  renderer.onRulesetInput({ type: 'press', action: 'primary', timeMs: 1000 })
  renderer.render(ruleset, 1031)
  assert.equal(cursorHook().ripples.length, 1, '按下出一圈涟漪')
  // 手算：放大从按下那一刻起算，31 ms = 0.0775 × 400 ms → 1 + 0.2 × OutElasticHalf(0.0775)。
  assertClose(cursorHook().cursor.expandScale, 1 + 0.2 * outElasticHalf(31 / 400), '放大 31 ms 处的值', 1e-9)
  // 松开只有一次：downCount 是 1，不是被重置后又重算出的 2（松开之后要收回）。
  renderer.onRulesetInput({ type: 'release', action: 'primary', timeMs: 1100 })
  renderer.render(ruleset, 1600)
  assertClose(cursorHook().cursor.expandScale, 1, '松开 500 ms 后收回到 1，没有残留的按下计数')
})

test('seek 之前排队、还没被任何一帧消化的记录属于旧时间线：通知时丢掉，不补闪红也不补涟漪', async (t) => {
  const rig = await setup(t)
  const { renderer, ruleset } = rig
  setSetting(SETTINGS_SCHEMA.cursorRippleEnabled, true)
  renderTo5000(rig)
  renderer.onRulesetInput({ type: 'press', action: 'secondary', timeMs: 5000, blocked: true }) // 旧时间线上的，还没渲染
  renderer.onSeek(ruleset, 1000)
  renderer.render(ruleset, 1031)
  assert.equal(cursorHook().cursor.flashTint, 0xffffff, '不闪红')
  assert.equal(cursorHook().ripples.length, 0, '不出涟漪')
})

test('seek 之前已经开始的闪红不被 seek 清掉：落点在起点之后、1000 ms 之内仍是红；起点在落点之后的才清掉', async (t) => {
  const rig = await setup(t)
  const { renderer, ruleset } = rig
  ruleset.applyInput({ kind: 'move', x: 100, y: 100, timeMs: 800 })
  renderer.render(ruleset, 800)
  renderer.onRulesetInput({ type: 'press', action: 'secondary', timeMs: 900, blocked: true })
  renderer.render(ruleset, 1500)
  // 落点 1200 在起点 900 之后：颜色按 1200 − 900 = 300 ms 算（改前是白）。
  renderer.onSeek(ruleset, 1200)
  renderer.render(ruleset, 1200)
  assert.equal(cursorHook().cursor.flashTint, cursorBlockedFlashTintAt(300), '落点 300 ms 处的颜色')
  assert.notEqual(cursorHook().cursor.flashTint, 0xffffff)
  // 落点在起点之前（向回 seek 越过了它）：清掉。
  renderer.onSeek(ruleset, 500)
  renderer.render(ruleset, 500)
  assert.equal(cursorHook().cursor.flashTint, 0xffffff, '起点 900 在落点 500 之后：清掉')
  renderer.render(ruleset, 1000)
  assert.equal(cursorHook().cursor.flashTint, 0xffffff, '之后推过 900 也不会又红起来')
})

/** 官方 `CalculateScaleFromCircleSize(cs, applyFudge: true)`（`LegacyRulesetExtensions.cs:46-58`）× `OBJECT_RADIUS` 64 = 边框外扩量（`OsuPlayfield.cs:170-172`），测试内抄写。
 *  官方全程是 float（`OBJECT_RADIUS` 是 const float，`MarginPadding` 是 float），所以逐步 fround（51 R1 / P1-41）。 */
function officialBorderOutset(cs: number): number {
  const f = Math.fround
  const inner = f(1 - f(f(0.7) * f((f(cs) - 5) / 5)))
  return f(64 * f(f(inner / 2) * f(1.00041)))
}

test('边框：默认无；角落档 500 ms OutQuint 长出四个角（臂长 0.05 × 边框宽 / 高，线宽 2）；完整档臂长 0.5；回到无档收起', async (t) => {
  const rig = await setup(t) // CS 5
  const { renderer, ruleset } = rig
  ruleset.applyInput({ kind: 'move', x: 100, y: 100, timeMs: 1000 })
  renderer.render(ruleset, 1000)
  assert.equal(cursorHook().border.visible, false, '默认无边框')

  setSetting(SETTINGS_SCHEMA.playfieldBorderStyle, 'corners')
  renderer.render(ruleset, 1000)
  rig.wall += 250
  renderer.render(ruleset, 1000)
  // 手算：t = 250/500 = 0.5；OutQuint(0.5) = 0.96875；alpha 0 → 1，臂长比例 0 → 0.05。
  assertClose(cursorHook().border.alpha, 0.96875, '过渡 250 ms 的 alpha')
  assertClose(cursorHook().border.armRatio, 0.05 * 0.96875, '过渡 250 ms 的臂长比例')
  rig.wall += 250
  renderer.render(ruleset, 1000)

  // CS 5：外扩量 r = f(64 × f(0.5 × 1.00041f)) = 32.013118743896484；边框 = [−r, 512 + r] × [−r, 384 + r]，宽 576.026237487793、高 448.02623748779297。
  const r = officialBorderOutset(5)
  assertClose(r, 32.013118743896484, '前提：CS 5 的外扩量', 1e-9)
  const left = -r
  const top = -r
  const right = 512 + r
  const bottom = 384 + r
  const k = K.scale
  const expectLines = (ratio: number): Array<[number, number, number, number]> => {
    const armH = ratio * (right - left)
    const armV = ratio * (bottom - top)
    const px = (x: number, y: number): { x: number; y: number } => K.toCanvas(x, y)
    return [
      [px(left, top).x, px(left, top).y, armH * k, 2 * k], // 横：左上
      [px(right - armH, top).x, px(right - armH, top).y, armH * k, 2 * k], // 右上
      [px(left, bottom - 2).x, px(left, bottom - 2).y, armH * k, 2 * k], // 左下
      [px(right - armH, bottom - 2).x, px(right - armH, bottom - 2).y, armH * k, 2 * k], // 右下
      [px(left, top).x, px(left, top).y, 2 * k, armV * k], // 竖：左上
      [px(right - 2, top).x, px(right - 2, top).y, 2 * k, armV * k], // 右上
      [px(left, bottom - armV).x, px(left, bottom - armV).y, 2 * k, armV * k], // 左下
      [px(right - 2, bottom - armV).x, px(right - 2, bottom - armV).y, 2 * k, armV * k], // 右下
    ]
  }
  const check = (ratio: number, label: string): void => {
    const border = cursorHook().border
    assert.equal(border.visible, true, `${label}：可见`)
    assertClose(border.alpha, 1, `${label}：alpha`)
    expectLines(ratio).forEach((want, i) => {
      const got = border.lines[i]!
      assertClose(got.x, want[0], `${label}：线 ${i} x`, 1e-6)
      assertClose(got.y, want[1], `${label}：线 ${i} y`, 1e-6)
      assertClose(got.width, want[2], `${label}：线 ${i} 宽`, 1e-6)
      assertClose(got.height, want[3], `${label}：线 ${i} 高`, 1e-6)
    })
  }
  check(0.05, '角落档')
  // 手算：臂长 = 0.05 × 576.026237487793 = 28.80131187438965（横）、0.05 × 448.02623748779297 = 22.40131187438965（竖）。
  assertClose(cursorHook().border.lines[0]!.width, 28.80131187438965 * k, '横臂 28.8 osu px', 1e-6)
  assertClose(cursorHook().border.lines[4]!.height, 22.40131187438965 * k, '竖臂 22.4 osu px', 1e-6)

  setSetting(SETTINGS_SCHEMA.playfieldBorderStyle, 'full')
  renderer.render(ruleset, 1000)
  rig.wall += 500
  renderer.render(ruleset, 1000)
  check(0.5, '完整档')
  assertClose(cursorHook().border.lines[0]!.width, 288.0131187438965 * k, '完整档横臂 = 半条边', 1e-6)

  setSetting(SETTINGS_SCHEMA.playfieldBorderStyle, 'none')
  renderer.render(ruleset, 1000)
  rig.wall += 500
  renderer.render(ruleset, 1000)
  assert.equal(cursorHook().border.visible, false, '回到无档：收起')
})

test('边框的外扩量随谱面 CS 变（CS 4：r = 64 × 0.57 × 1.00041 = 36.495）', async (t) => {
  const rig = await setup(t, { cs: 4 })
  setSetting(SETTINGS_SCHEMA.playfieldBorderStyle, 'corners')
  rig.ruleset.applyInput({ kind: 'move', x: 100, y: 100, timeMs: 1000 })
  rig.renderer.render(rig.ruleset, 1000)
  rig.wall += 500
  rig.renderer.render(rig.ruleset, 1000)
  const r = officialBorderOutset(4)
  assertClose(r, 36.4950, '前提：CS 4 的外扩量', 1e-3)
  assertClose(cursorHook().border.lines[0]!.x, K.toCanvas(-r, -r).x, '左上线 x', 1e-6)
  assertClose(cursorHook().border.lines[0]!.y, K.toCanvas(-r, -r).y, '左上线 y', 1e-6)
})

test('池化：同一段操作做第二遍，光标层不新建任何 Pixi 节点；涟漪同时超过 20 个时池增长一次、之后不再新建', async (t) => {
  const rig = await setup(t)
  const { renderer, ruleset } = rig
  setSetting(SETTINGS_SCHEMA.cursorRippleEnabled, true)
  setSetting(SETTINGS_SCHEMA.playfieldBorderStyle, 'full')
  const script = (startMs: number): void => {
    const end = sweepRight(rig, startMs, 6)
    for (let i = 0; i < 25; i++) renderer.onRulesetInput({ type: 'press', action: i % 2 === 0 ? 'primary' : 'secondary', timeMs: end })
    renderer.render(ruleset, end)
    rig.wall += 800
    renderer.render(ruleset, end + 800)
  }
  const before = statsHook().created
  script(2000)
  assert.equal(cursorHook().ripples.length, 0, '前提：涟漪都已过期')
  const first = statsHook().created
  assert.equal(first.Sprite - before.Sprite, 5, '25 圈同时在场：涟漪池从 20 长到 25，新建 5 个精灵')
  script(10_000)
  const second = statsHook().created
  assert.deepEqual(second, first, '第二遍：拖尾、涟漪、边框、光标都没有新建节点')
})

test('销毁：舞台上的光标层与边框都摘干净，钩子卸载', async (t) => {
  const stubs = await setup(t)
  const { stage, renderer } = stubs
  renderer.dispose()
  assert.equal(stage.children.length, 0, `舞台应已清空：${stage.children.map((c) => c.label).join(', ')}`)
  const w = (globalThis as unknown as { window: { __owOsuCursorLayer?: unknown } }).window
  assert.equal(w.__owOsuCursorLayer, undefined)
})

const MAP_SNAKE = `osu file format v14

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
100,100,3000,6,0,B|200:50|300:50|400:100,1,300
`

test('滑条 snaking in（D362）：设置 sliderSnakingIn 关掉后，淡入期间整条体一次画全；默认开时只画到进度那一段', async (t) => {
  const rig = await setup(t)
  rig.ruleset.loadBeatmap(parseBeatmap(MAP_SNAKE, { onWarning: () => {} }))
  const bodyWidth = (): number => {
    const objects = rig.stage.children.find((c) => c.label === 'osu-objects') as Container
    const bodyContainer = objects.children.find((c) => c.label === 'osu-slider-body') as Container
    const shake = bodyContainer.children[0] as Container
    // 173：滑条体是平滑路径（`body.root` 按画布比例缩放、内部是 osu!px），量画布上的包围盒。
    return (shake.children[0] as Container).getBounds().width
  }
  // AR 5：preempt 1200、淡入 400（官方 `400 × min(1, preempt / 450)`）；t = 2100 时淡入进度 (2100 − 1800) / 400 = 0.75。
  rig.renderer.render(rig.ruleset, 2100)
  const snaking = bodyWidth()
  setSetting(SETTINGS_SCHEMA.sliderSnakingIn, false)
  rig.renderer.render(rig.ruleset, 2100)
  const full = bodyWidth()
  // 路径长 300 osu px（三次贝塞尔 (100,100)→(400,100)，x 单调）：淡入进度 0.75 少画最后 25% 的弧长，x 方向约 70–75 osu px（路径点取整、曲线末端略斜，留 ±20）。
  // 直线滑条只有两个路径点，snaking 是「全画或不画」，所以这里要用曲线。
  const missing = (full - snaking) / K.scale
  assert.ok(missing >= 55 && missing <= 95, `关掉 snaking 后体长多出 ${missing.toFixed(1)} osu px（应在 55–95）：${snaking} → ${full}`)
})
