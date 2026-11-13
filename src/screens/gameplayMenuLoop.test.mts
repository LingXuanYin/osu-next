// 44 段 D（E8）：暂停层 / 失败层的循环底噪的音量曲线。期望值取官方 `GameplayMenuOverlay.cs` 的常量与缓动：
//   目标音量 `windowActive && State == Visible ? 1 : 0`（:314）；出现 200 ms InQuint（:332-336、:37）；消失 200 ms OutQuad 后停止（:338-341）；
//   窗口失焦 / 回焦 1000 ms Out（:321）。InQuint(t) = t⁵，OutQuad(t) = Out(t) = t(2 − t)（框架 `DefaultEasingFunction.cs`），下面的期望值是手算的字面量。
// 输出端用假的：只记录交给它的音量序列，不碰 Web Audio。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { UiSoundHub, type ResolvedUiSound, type UiLoopVoice, type UiSoundOutput } from '../audio/ui/uiSoundHub.ts'
import { MENU_FADE_MS, PauseLoopController, WINDOW_FADE_MS, pauseLoopTarget } from './gameplayMenuLoop.ts'

class FakeOutput implements UiSoundOutput {
  loops: Array<{ sample: string; volumes: number[]; stopped: boolean }> = []
  canPlay(): boolean {
    return true
  }
  play(_req: ResolvedUiSound): void {}
  startLoop(sample: string, volume: number): UiLoopVoice {
    const rec = { sample, volumes: [volume], stopped: false }
    this.loops.push(rec)
    return { setVolume: (v) => rec.volumes.push(v), stop: () => (rec.stopped = true) }
  }
}

function setup() {
  const output = new FakeOutput()
  const clock = { now: 10_000 }
  const hub = new UiSoundHub(output, () => clock.now)
  const controller = new PauseLoopController(hub, 'pause-loop')
  const loop = (): { sample: string; volumes: number[]; stopped: boolean } => output.loops[0]!
  const last = (): number => loop().volumes[loop().volumes.length - 1]!
  /** 把时钟推进 ms 毫秒再走一步（官方 Update 每帧推进一次）。 */
  const advance = (ms: number): boolean => {
    clock.now += ms
    return controller.step()
  }
  return { controller, output, clock, loop, last, advance }
}

const near = (actual: number, expected: number): void => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`)

test('常量：菜单进出 200 ms、窗口焦点变化 1000 ms（GameplayMenuOverlay.cs:37、:321）', () => {
  assert.equal(MENU_FADE_MS, 200)
  assert.equal(WINDOW_FADE_MS, 1000)
})

test('目标音量：窗口聚焦且菜单可见才是 1，其余都是 0（:314）', () => {
  assert.equal(pauseLoopTarget(true, true), 1)
  assert.equal(pauseLoopTarget(false, true), 0)
  assert.equal(pauseLoopTarget(true, false), 0)
  assert.equal(pauseLoopTarget(false, false), 0)
})

test('出现：循环以音量 0 起播（:88-91），200 ms InQuint 升到 1：100 ms 时是 0.5⁵ = 0.03125，200 ms 时正好 1 并且不再继续渐变', () => {
  const { controller, loop, last, advance } = setup()
  controller.show(true)
  assert.equal(loop().sample, 'pauseLoop')
  assert.deepEqual(loop().volumes, [0])
  assert.equal(advance(100), true)
  near(last(), 0.03125)
  assert.equal(advance(100), false)
  assert.equal(last(), 1)
  assert.equal(loop().stopped, false)
})

test('出现时窗口已失焦：目标是 0，音量全程保持 0', () => {
  const { controller, loop, advance } = setup()
  controller.show(false)
  advance(100)
  advance(100)
  assert.ok(loop().volumes.every((v) => v === 0))
})

test('失焦：1000 ms Out 降到 0（500 ms 时是 1 − 0.75 = 0.25）；回焦且菜单仍可见：1000 ms Out 升回 1（500 ms 时是 0.75）', () => {
  const { controller, last, advance } = setup()
  controller.show(true)
  advance(200)
  assert.equal(last(), 1)

  controller.setWindowActive(false)
  advance(500)
  near(last(), 0.25)
  advance(500)
  assert.equal(last(), 0)

  controller.setWindowActive(true)
  advance(500)
  near(last(), 0.75)
  assert.equal(advance(500), false)
  assert.equal(last(), 1)
})

test('出现的渐变进行到一半时失焦：从当前音量（0.03125）起渐变到 0，不跳回起点也不跳到 1', () => {
  const { controller, loop, last, advance } = setup()
  controller.show(true)
  advance(100)
  near(last(), 0.03125)
  controller.setWindowActive(false)
  advance(500)
  near(last(), 0.03125 * 0.25)
  advance(500)
  assert.equal(last(), 0)
  assert.ok(Math.max(...loop().volumes) < 0.04)
})

test('消失：200 ms OutQuad 降到目标（此时菜单不可见，目标是 0），100 ms 时是 1 − 0.75 = 0.25，渐变走完才停止（:338-341）', () => {
  const { controller, loop, last, advance } = setup()
  controller.show(true)
  advance(200)
  controller.hide()
  assert.equal(advance(100), true)
  near(last(), 0.25)
  assert.equal(loop().stopped, false)
  assert.equal(advance(100), false)
  assert.equal(last(), 0)
  assert.equal(loop().stopped, true)
})

test('停止之后窗口焦点再变不再产生任何音量变化', () => {
  const { controller, loop, advance } = setup()
  controller.show(true)
  advance(200)
  controller.hide()
  advance(200)
  const count = loop().volumes.length
  controller.setWindowActive(false)
  controller.setWindowActive(true)
  advance(1000)
  assert.equal(loop().volumes.length, count)
})

test('dispose：立即停止（组件被整个卸载而没有走消失渐变时）', () => {
  const { controller, loop } = setup()
  controller.show(true)
  controller.dispose()
  assert.equal(loop().stopped, true)
})

test('dispose 落在消失渐变中途（Svelte 的 200 ms 出场过渡与 16 ms 轮询错开，组件先于渐变终点卸载）：停止之前把音量落到 0，不停在渐变的中间值', () => {
  const { controller, loop, last, advance } = setup()
  controller.show(true)
  advance(200)
  controller.hide()
  advance(197.5)
  assert.ok(last() > 0 && last() < 0.001, `渐变还没走完：${last()}`)
  controller.dispose()
  assert.equal(last(), 0)
  assert.equal(loop().stopped, true)
})

test('触发日志：loopStart（音量 0）→ loopGain … → loopStop，都带同一个来源标记', () => {
  const output = new FakeOutput()
  const clock = { now: 0 }
  const hub = new UiSoundHub(output, () => clock.now)
  const controller = new PauseLoopController(hub, 'pause-loop')
  controller.show(true)
  clock.now += 200
  controller.step()
  controller.hide()
  clock.now += 200
  controller.step()
  const kinds = hub.events().map((e) => e.kind)
  assert.equal(kinds[0], 'loopStart')
  assert.equal(kinds[kinds.length - 1], 'loopStop')
  assert.ok(kinds.slice(1, -1).every((k) => k === 'loopGain'))
  assert.ok(hub.events().every((e) => e.tag === 'pause-loop'))
  assert.equal(hub.events()[0]!.volume, 0)
})
