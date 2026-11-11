// 22g：catch 的 Relax——鼠标横坐标换算成接盘位置（真实 `CatchPlayfieldRenderer`，Node 里构造，桩同 `CatchPlayfieldRenderer.cursorProvider.test.mts`）。
//
// 官方（`CatchModRelax.cs:62-65`）：`catcherArea.SetCatcherPosition(e.MousePosition.X / DrawSize.X * CatchPlayfield.WIDTH)`，
// `DrawSize.X` 是接盘区（覆盖整个玩法区，宽 512 osu px）的宽度，`MousePosition.X` 相对它的左边。所以位置 = (画布 x − 玩法区左边) / 缩放。
// 没有开 RX 时，`toModelInput` 对 catch 恒为 `null`（真正的按键输入走 `input.ts`，不与它赛跑，见 `CatchPlayfieldRenderer.toModelInput` 注释）。
//
// 接缝：`ModeRenderer.toModelInput`（画布坐标 → ruleset 输入）+ `attachCatchInput`（RX 时键盘不再派发）。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { fakeDocument, installBrowserStubs } from '../taiko/taikoRendererTestKit.mts'
import { CatchPlayfieldRenderer, computeTransform } from './CatchPlayfieldRenderer.ts'
import { CatchRuleset } from './CatchRuleset.ts'
import { attachCatchInput } from './input.ts'
import { resetSettingsStoreForTest } from '../../settings/store.ts'

const WIDTH = 1280
const HEIGHT = 720

const MAP = `osu file format v14

[General]
Mode: 2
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
100,100,3000,1,0,0:0:0:0:
`

async function setup(t: TestContext): Promise<CatchPlayfieldRenderer> {
  installBrowserStubs(t)
  const g = globalThis as unknown as Record<string, unknown>
  g.document = { createElement: fakeDocument.createElement, fonts: { load: async () => [] }, documentElement: {} }
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    delete g.getComputedStyle
  })
  const renderer = await CatchPlayfieldRenderer.create(new Container(), WIDTH, HEIGHT)
  t.after(() => renderer.dispose())
  return renderer
}

function loaded(mods: readonly string[]): CatchRuleset {
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(parseBeatmap(MAP, { onWarning: () => {} }), { mods })
  return ruleset
}

test('没开 RX：toModelInput 恒为 null（与原来一致）', async (t) => {
  const renderer = await setup(t)
  renderer.render(loaded([]), 0)
  assert.equal(renderer.toModelInput(640, 300, 10, 'move'), null)
  assert.equal(renderer.toModelInput(640, 300, 10, 'down'), null)
})

test('开 RX：鼠标的画布横坐标换算成玩法区位置（左边 → 0，右边 → 512，中线 → 256）', async (t) => {
  const renderer = await setup(t)
  renderer.render(loaded(['RX']), 0)
  const k = computeTransform(WIDTH, HEIGHT)
  assert.deepEqual(renderer.toModelInput(k.originX, 300, 10, 'move'), { action: 'position', x: 0, timeMs: 10 })
  assert.deepEqual(renderer.toModelInput(k.originX + 512 * k.scale, 300, 11, 'move'), { action: 'position', x: 512, timeMs: 11 })
  const mid = renderer.toModelInput(k.originX + 256 * k.scale, 300, 12, 'move') as { x: number }
  assert.ok(Math.abs(mid.x - 256) < 1e-9)
})

test('开 RX：按下与松开也带位置（鼠标位置不依赖按键）；画布尺寸变了换算跟着变', async (t) => {
  const renderer = await setup(t)
  renderer.render(loaded(['RX']), 0)
  renderer.resize(800, 800)
  const k = computeTransform(800, 800)
  const down = renderer.toModelInput(k.originX + 100 * k.scale, 10, 5, 'down') as { action: string; x: number }
  assert.equal(down.action, 'position')
  assert.ok(Math.abs(down.x - 100) < 1e-9)
  assert.equal((renderer.toModelInput(k.originX + 100 * k.scale, 10, 6, 'up') as { action: string }).action, 'position')
})

test('RX 开着时键盘不再派发（官方 MouseInputHelper 的 OnPressed 吃掉所有 catch 动作）；没开时照常', (t) => {
  t.after(() => {
    delete (globalThis as { window?: unknown }).window
    resetSettingsStoreForTest()
  })
  const fakeTarget = Object.assign(new EventTarget(), { getBoundingClientRect: () => ({ left: 0, top: 0 }) as DOMRect }) as unknown as HTMLElement
  const fakeWindow = new EventTarget()
  ;(globalThis as { window?: unknown }).window = fakeWindow
  const key = (type: string, code: string): Event => {
    const e = new Event(type)
    Object.defineProperty(e, 'code', { value: code })
    Object.defineProperty(e, 'key', { value: code === 'KeyZ' ? 'z' : code })
    Object.defineProperty(e, 'repeat', { value: false })
    Object.defineProperty(e, 'timeStamp', { value: 1 })
    return e
  }
  const clock = { getCurrentTimeMs: () => 0, currentRate: 1 } as never

  const relaxCalls: unknown[] = []
  const relaxRuleset = { relaxMouse: true, applyInput: (e: unknown) => relaxCalls.push(e) } as unknown as CatchRuleset
  const relaxHandle = attachCatchInput(fakeTarget, clock, relaxRuleset)
  fakeWindow.dispatchEvent(key('keydown', 'KeyZ'))
  fakeWindow.dispatchEvent(key('keyup', 'KeyZ'))
  relaxHandle.detach()
  assert.deepEqual(relaxCalls, [])

  const plainCalls: unknown[] = []
  const plainRuleset = { relaxMouse: false, applyInput: (e: unknown) => plainCalls.push(e) } as unknown as CatchRuleset
  const plainHandle = attachCatchInput(fakeTarget, clock, plainRuleset)
  fakeWindow.dispatchEvent(key('keydown', 'KeyZ'))
  plainHandle.detach()
  assert.equal(plainCalls.length, 1, '对照：没开 RX，Z 键照常派发 moveLeft')
})
