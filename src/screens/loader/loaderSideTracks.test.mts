// 140（C-06 剩余）：过渡屏左列提示卡与右栏的滑入 / 淡入 / 退场写成合成器动画的关键帧。
// 期望值来自官方曲线的手算值（`PlayerLoader.cs:375-376,622-629,663-666`；OutQuint = 1 − (1 − x)^5，Out = 1 − (1 − x)^2），不从实现反推。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { metadataTrackKeyframes, sideTrackKeyframes, sideTrackSync } from './loaderSideTracks.ts'

type Frame = { offset: number; transform?: string; opacity: string }

/** 在关键帧序列上按线性插值取 `x`（0..1）处的值（合成器对相邻关键帧做线性插值，`easing: linear`）。 */
function valueAt(frames: readonly Frame[], x: number, pick: (f: Frame) => number): number {
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1]!
    const b = frames[i]!
    if (x <= b.offset) {
      const k = b.offset === a.offset ? 1 : (x - a.offset) / (b.offset - a.offset)
      return pick(a) + (pick(b) - pick(a)) * k
    }
  }
  return pick(frames[frames.length - 1]!)
}

const translate = (f: Frame): number => Number(/translateX\((-?[\d.]+)%\)/.exec(f.transform ?? '')![1]) / 100
const opacity = (f: Frame): number => Number(f.opacity)

test('首次进场：整段 0–1250 ms，750 ms 前左列在左侧屏外、右栏在右侧屏外且全透明', () => {
  const k = sideTrackKeyframes({}, { cardsTranslate: true })
  assert.equal(k.fromMs, 0)
  assert.equal(k.durationMs, 1250)
  assert.equal(valueAt(k.cards, 0, translate), -1)
  assert.equal(valueAt(k.cards, 700 / 1250, translate), -1)
  assert.equal(valueAt(k.cards, 700 / 1250, opacity), 0)
  assert.equal(valueAt(k.side, 700 / 1250, translate), 1)
  assert.equal(valueAt(k.side, 700 / 1250, opacity), 0)
})

test('首次进场：1000 ms（横移走了一半时长）左列 −(0.5)^5 = −0.03125、透明度 Out 1 − 0.25 = 0.75；右栏镜像', () => {
  const k = sideTrackKeyframes({}, { cardsTranslate: true })
  const x = 1000 / 1250
  assert.ok(Math.abs(valueAt(k.cards, x, translate) - -0.03125) < 0.002)
  assert.ok(Math.abs(valueAt(k.cards, x, opacity) - 0.75) < 0.002)
  assert.ok(Math.abs(valueAt(k.side, x, translate) - 0.03125) < 0.002)
  assert.ok(Math.abs(valueAt(k.side, x, opacity) - 0.75) < 0.002)
})

test('首次进场：OutQuint 起步最陡的一段（800 ms：−(0.9)^5 = −0.59049）线性插值误差也在 0.003 以内', () => {
  const k = sideTrackKeyframes({}, { cardsTranslate: true })
  for (const t of [755, 765, 800, 805, 851]) {
    const expected = -((1 - (t - 750) / 500) ** 5)
    assert.ok(Math.abs(valueAt(k.cards, t / 1250, translate) - expected) < 0.003, `@${t}: ${valueAt(k.cards, t / 1250, translate)} vs ${expected}`)
  }
})

test('首次进场：终点精确到位（横移 0、透明度 1）', () => {
  const k = sideTrackKeyframes({}, { cardsTranslate: true })
  const last = k.cards[k.cards.length - 1]!
  assert.equal(last.offset, 1)
  assert.equal(translate(last), 0)
  assert.equal(opacity(last), 1)
})

test('窄视口：左列不横移（纵向流里 `transform: none`），只淡入', () => {
  const k = sideTrackKeyframes({}, { cardsTranslate: false })
  assert.ok(k.cards.every((f) => f.transform === undefined))
  assert.ok(Math.abs(valueAt(k.cards, 1000 / 1250, opacity) - 0.75) < 0.002)
  // 右栏照样横移
  assert.ok(Math.abs(valueAt(k.side, 1000 / 1250, translate) - 0.03125) < 0.002)
})

test('退场：从放行那一刻的当前值起，600 ms OutQuint 移回屏外；左列透明度 300 ms Out、右栏 300 ms OutQuint', () => {
  // 放行在 2300 ms（入场早已到位）。
  const k = sideTrackKeyframes({ releaseAtMs: 2300 }, { cardsTranslate: true })
  assert.equal(k.fromMs, 2300)
  assert.equal(k.durationMs, 600)
  assert.equal(valueAt(k.cards, 0, translate), 0)
  // 300 ms：横移 OutQuint 走了一半 → −(1 − 0.5^5) = −0.96875；左列透明度 Out 走完 → 0；右栏透明度 OutQuint 走完 → 0。
  assert.ok(Math.abs(valueAt(k.cards, 0.5, translate) - -0.96875) < 0.002)
  assert.equal(valueAt(k.cards, 0.5, opacity), 0)
  assert.ok(Math.abs(valueAt(k.side, 0.5, translate) - 0.96875) < 0.002)
  assert.equal(valueAt(k.side, 0.5, opacity), 0)
  // 150 ms：左列透明度 Out 1 − (1 − 0.5)^2 → 0.25；右栏透明度 OutQuint → 0.5^5 = 0.03125。
  assert.ok(Math.abs(valueAt(k.cards, 0.25, opacity) - 0.25) < 0.002)
  assert.ok(Math.abs(valueAt(k.side, 0.25, opacity) - 0.03125) < 0.002)
  assert.equal(translate(k.cards[k.cards.length - 1]!), -1)
})

test('普通重开：0 延迟，500 ms 滑入；快速重开：卡片与右栏留在屏外不动', () => {
  const normal = sideTrackKeyframes({ restarted: true }, { cardsTranslate: true })
  assert.equal(normal.durationMs, 500)
  assert.ok(Math.abs(valueAt(normal.cards, 0.5, translate) - -0.03125) < 0.002)
  const quick = sideTrackKeyframes({ restarted: true, quickRestart: true }, { cardsTranslate: true })
  assert.ok(quick.cards.every((f) => translate(f) === -1 && opacity(f) === 0))
  assert.ok(quick.side.every((f) => translate(f) === 1 && opacity(f) === 0))
})

test('同步：注入了过渡屏时钟（测试的手动 / 快进时钟）→ 暂停，每帧定位到时钟给的时刻', () => {
  assert.deepEqual(sideTrackSync({ currentMs: 120, paused: false, targetMs: 900, injected: true }), { pause: true, play: false, seekMs: 900 })
  assert.deepEqual(sideTrackSync({ currentMs: 900, paused: true, targetMs: 900, injected: true }), { pause: false, play: false, seekMs: 900 })
})

test('同步：真实时钟 → 让动画在文档时间线上自己走（主线程卡住时合成器照走），只在偏差超过 50 ms 时重新定位', () => {
  assert.deepEqual(sideTrackSync({ currentMs: 905, paused: false, targetMs: 900, injected: false }), { pause: false, play: false, seekMs: null })
  assert.deepEqual(sideTrackSync({ currentMs: 700, paused: false, targetMs: 900, injected: false }), { pause: false, play: false, seekMs: 900 })
  assert.deepEqual(sideTrackSync({ currentMs: null, paused: false, targetMs: 900, injected: false }), { pause: false, play: false, seekMs: 900 })
  // 之前被测试时钟暂停过：恢复播放并定位。
  assert.deepEqual(sideTrackSync({ currentMs: 900, paused: true, targetMs: 900, injected: false }), { pause: false, play: true, seekMs: 900 })
})

// 266：元数据块（官方 `MetadataInfo`）的淡入也上合成器，与左右两列同一个时钟。`PlayerLoader.cs:380-382`：`Delay(500).FadeIn(500, OutQuint)`。
test('266 元数据：首次进场整段 0–1000 ms，500 ms 前全透明，之后 OutQuint 淡入，终点精确为 1', () => {
  const k = metadataTrackKeyframes({})
  assert.equal(k.fromMs, 0)
  assert.equal(k.durationMs, 1000)
  assert.equal(valueAt(k.frames, 0, opacity), 0)
  assert.equal(valueAt(k.frames, 0.5, opacity), 0)
  // 600 ms：x = 0.2 → 1 − 0.8^5 = 0.67232；750 ms：x = 0.5 → 0.96875；起步最陡处（520 ms：0.18463）插值误差 < 0.003。
  assert.ok(Math.abs(valueAt(k.frames, 0.6, opacity) - 0.67232) < 0.003)
  assert.ok(Math.abs(valueAt(k.frames, 0.75, opacity) - 0.96875) < 0.003)
  assert.ok(Math.abs(valueAt(k.frames, 0.52, opacity) - 0.18463) < 0.003)
  assert.equal(opacity(k.frames[k.frames.length - 1]!), 1)
  assert.ok(k.frames.every((f) => f.transform === undefined))
})

test('266 元数据：放行 / Esc 不打断它（官方退场只动内容层，元数据的过渡作用在自己身上）：Esc 在 600 ms 时，元数据仍按进场曲线走到 1', () => {
  const k = metadataTrackKeyframes({ releaseAtMs: 600 })
  assert.equal(k.fromMs, 0)
  assert.equal(k.durationMs, 1000)
  assert.ok(Math.abs(valueAt(k.frames, 0.75, opacity) - 0.96875) < 0.003)
  assert.equal(opacity(k.frames[k.frames.length - 1]!), 1)
})

test('266 元数据：普通与快速重开时它早已显示（`:380-382` 只在 `OnEntering` 排一次），恒为 1', () => {
  for (const opts of [{ restarted: true }, { restarted: true, quickRestart: true }]) {
    const k = metadataTrackKeyframes(opts)
    assert.ok(k.frames.length >= 2)
    assert.ok(k.frames.every((f) => opacity(f) === 1))
  }
})
