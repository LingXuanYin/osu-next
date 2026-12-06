// #159：纵向轨道在真实渲染器上的效果（场景图的世界变换），与触屏鼓区进判定输入的路径（`attachInput` 返回的 `touch`）。
//
// 测的是真实的 `TaikoPlayfieldRenderer`（Node 里跑，桩同 `taikoRendererTestKit.mts`）：读 `__owTaikoTrack` 钩子（音符与判定圈的世界坐标取自 Pixi 场景图）、
// `__owVisibility` 钩子（横向的既有读数），以及真实 `TaikoRuleset` 的输入通知（与键盘同一个入口，`ruleset.setInputListener`）。
// 期望值：纵向的几何按 #159 规则手算（见 `trackFrame.test.mts` 头注释）；触摸的分区按官方 `DrumTouchInputArea.cs` 手算（见 `touchDrum.test.mts`）。

import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { installBrowserStubs, hitState, rulesetOf } from './taikoRendererTestKit.mts'
import { TaikoPlayfieldRenderer } from './TaikoPlayfieldRenderer.ts'
import { TaikoRuleset, type TaikoAction } from './TaikoRuleset.ts'
import { parseBeatmap } from '../../beatmap/parser.ts'
import type { RulesetInputEvent } from '../types.ts'
import type { TaikoTrackSnapshot } from './trackHook.ts'
import { resetSettingsStoreForTest, setSetting } from '../../settings/store.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { computeDrumTouchGeometry, drumTouchActionAt, drumTouchReservePx, DrumTouchTracker } from './touchDrum.ts'

const close = (a: number, b: number, msg: string, tol = 1e-6): void => assert.ok(Math.abs(a - b) < tol, `${msg}：${a} ≠ ${b}`)

type TrackWindow = { __owTaikoTrack?: () => TaikoTrackSnapshot; __owForceTaikoTouchDrum?: boolean }

async function setup(
  t: TestContext,
  width: number,
  height: number,
  opts: { vertical?: 'auto' | 'always' | 'never'; forceTouchDrum?: boolean } = {},
): Promise<{ renderer: TaikoPlayfieldRenderer; stage: Container; readTrack: () => TaikoTrackSnapshot; readHook: ReturnType<typeof installBrowserStubs>['readHook']; onCleanup: (fn: () => void) => void }> {
  const { readHook, onCleanup } = installBrowserStubs(t)
  onCleanup(() => resetSettingsStoreForTest())
  if (opts.vertical) setSetting(SETTINGS_SCHEMA.taikoVerticalTrack, opts.vertical)
  const win = (globalThis as unknown as { window: TrackWindow }).window
  if (opts.forceTouchDrum) win.__owForceTaikoTouchDrum = true
  const stage = new Container()
  const renderer = await TaikoPlayfieldRenderer.create(stage, width, height)
  onCleanup(() => renderer.dispose())
  return {
    renderer,
    stage,
    readHook,
    onCleanup,
    readTrack: () => {
      const fn = win.__owTaikoTrack
      assert.ok(fn, '渲染器应当已经装好 __owTaikoTrack')
      return fn()
    },
  }
}

const SCROLL = 0.1 // 本仓 Multiplier 1 的滚速（`TAIKO_BASE_SCROLL_PX_PER_MS`）

test('横向（缺省「自动」+ 桌面横屏）：各层仍直接挂在舞台上、没有轨道根容器；钩子读到的音符位置与既有 `__owVisibility` 的位置相同', async (t) => {
  const { renderer, stage, readTrack, readHook } = await setup(t, 1280, 720)
  assert.ok(!stage.children.some((c) => c.label === 'taiko-track'), '横向不建轨道根容器')
  assert.ok(stage.children.some((c) => c.label === 'taiko-objects'), '物件层直接在舞台上')
  renderer.render(rulesetOf([hitState(2000, 0, SCROLL)]), 1000)
  const track = readTrack()
  assert.equal(track.direction, 'horizontal')
  const vis = readHook().objects.find((o) => o.time === 2000)!
  close(track.hits[0]!.x, vis.x, '音符 x')
  close(track.hits[0]!.y, vis.y, '音符 y')
  close(track.hitTarget.x, readHook().hitTargetX, '判定圈 x')
  assert.equal(track.inputDrumVisible, true)
})

test('纵向（设置「总是」，390×844，无鼓区）：判定圈水平居中、在底部；音符随时间往下落（屏幕 y 增大）、x 不变；输入鼓面仍在、两半转回屏幕的左右', async (t) => {
  const { renderer, stage, readTrack } = await setup(t, 390, 844, { vertical: 'always' })
  assert.ok(stage.children[0]?.label === 'taiko-track', '纵向：轨道根容器在舞台最底层')
  const root = stage.children[0] as Container
  assert.ok(root.children.some((c) => c.label === 'taiko-objects'), '物件层挂进轨道根容器')
  const ruleset = rulesetOf([hitState(3000, 0, SCROLL)])
  renderer.render(ruleset, 1000)
  const a = readTrack()
  renderer.render(ruleset, 1500)
  const b = readTrack()
  renderer.render(ruleset, 3000)
  const c = readTrack()
  assert.equal(a.direction, 'vertical')
  close(a.hitTarget.x, 195, '判定圈水平居中')
  assert.ok(a.hitTarget.y > 844 * 0.75, `判定圈在屏幕下部：y = ${a.hitTarget.y}`)
  assert.ok(b.hits[0]!.y > a.hits[0]!.y, `音符往下落：${a.hits[0]!.y} → ${b.hits[0]!.y}`)
  close(a.hits[0]!.x, 195, '音符在车道中线')
  close(b.hits[0]!.x, 195, '音符在车道中线（之后）')
  close(c.hits[0]!.y, c.hitTarget.y, '物件时刻正好落在判定圈', 1e-3)
  assert.equal(a.inputDrumVisible, true)
  const drum = root.children.find((c) => c.label === 'taiko-drum') as Container
  close(drum.rotation + root.rotation, 0, '输入鼓面在屏幕上不转（左右两半仍是左右手）')
})

test('纵向 + 触屏鼓区：判定圈在鼓区顶边之上，输入鼓面不画', async (t) => {
  const { renderer, readTrack } = await setup(t, 390, 844, { vertical: 'auto', forceTouchDrum: true })
  // 节点环境的设备档案是「横屏桌面」缺省值，「自动」下应当是横向——这里先验证这条，再切「总是」。
  renderer.render(rulesetOf([]), 0)
  assert.equal(readTrack().direction, 'horizontal', '自动 + 横屏档案 → 横向')
  setSetting(SETTINGS_SCHEMA.taikoVerticalTrack, 'always')
  renderer.render(rulesetOf([]), 0)
  const s = readTrack()
  assert.equal(s.direction, 'vertical', '设置改了立即重排')
  const top = 844 - drumTouchReservePx(computeDrumTouchGeometry(390, 844, 'vertical'))
  assert.ok(s.hitTarget.y < top, `判定圈 ${s.hitTarget.y} 应在鼓区顶边 ${top} 之上`)
  assert.ok(s.hitTarget.y > top - s.laneWidth, '而且紧贴鼓区（不到一个车道宽）')
  assert.equal(s.inputDrumVisible, false)
  // 改回「从不」：各层回到舞台上，横向布局。
  setSetting(SETTINGS_SCHEMA.taikoVerticalTrack, 'never')
  renderer.render(rulesetOf([]), 0)
  assert.equal(readTrack().direction, 'horizontal')
  assert.equal(readTrack().inputDrumVisible, true)
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 触摸 → 判定输入（与键盘同一条路径）
// ---------------------------------------------------------------------------------------------------------------------------------

function realRuleset(): { ruleset: TaikoRuleset; notified: RulesetInputEvent<TaikoAction>[] } {
  const ruleset = new TaikoRuleset()
  ruleset.loadBeatmap(parseBeatmap('osu file format v14\n\n[General]\nMode: 1\n\n[Difficulty]\nHPDrainRate:5\nCircleSize:5\nOverallDifficulty:5\nApproachRate:5\nSliderMultiplier:1.4\nSliderTickRate:1\n\n[HitObjects]\n256,192,30000,1,0,0:0:0:0:\n', { onWarning: () => {} }))
  const notified: RulesetInputEvent<TaikoAction>[] = []
  ruleset.setInputListener((e) => notified.push(e))
  return { ruleset, notified }
}

function keyEvent(type: 'keydown' | 'keyup', code: string): Event {
  const e = new Event(type)
  Object.defineProperty(e, 'code', { value: code })
  Object.defineProperty(e, 'repeat', { value: false })
  Object.defineProperty(e, 'timeStamp', { value: performance.now() })
  return e
}

async function withTouchInput(t: TestContext) {
  const { renderer, onCleanup } = await setup(t, 390, 844)
  let clockMs = 0
  const clock = { getCurrentTimeMs: () => clockMs, currentRate: 0 }
  const target = Object.assign(new EventTarget(), { getBoundingClientRect: () => ({ left: 0, top: 0 }) as DOMRect }) as unknown as HTMLElement
  const { ruleset, notified } = realRuleset()
  const handle = renderer.attachInput(target, clock as never, ruleset)
  onCleanup(() => handle.detach())
  const win = (globalThis as unknown as { window: EventTarget }).window
  return {
    renderer,
    handle,
    notified,
    setClock: (ms: number) => {
      clockMs = ms
    },
    key: (type: 'keydown' | 'keyup', code: string) => win.dispatchEvent(keyEvent(type, code)),
  }
}

test('多指同时打中心与边：两根手指（左中心、右边）同一时刻按下 → 判定输入各收到一次按下，动作对、时间都是那一刻；抬起各一次松开', async (t) => {
  const { handle, notified, setClock } = await withTouchInput(t)
  const g = computeDrumTouchGeometry(390, 844, 'vertical')
  const fingers = new DrumTouchTracker((x, y) => drumTouchActionAt(g, x, y, 'KDDK'))
  setClock(5000)
  const downs = [...fingers.down(1, 150, 840, 0), ...fingers.down(2, 385, 300, 0)]
  for (const e of downs) handle.touch.press(e.action, e.time)
  assert.deepEqual(notified.map((e) => [e.type, e.action, e.timeMs]), [
    ['press', 'centreLeft', 5000],
    ['press', 'rimRight', 5000],
  ])
  setClock(5040)
  for (const e of [...fingers.up(1, 0), ...fingers.up(2, 0)]) handle.touch.release(e.action, e.time)
  assert.deepEqual(notified.slice(2).map((e) => [e.type, e.action, e.timeMs]), [
    ['release', 'centreLeft', 5040],
    ['release', 'rimRight', 5040],
  ])
})

test('Unique（官方 `SimultaneousBindingMode.Unique`）：动作按着时第二根手指不再触发；第一根抬起即松开，之后再按的手指重新触发；键盘按着同一动作时触摸不触发', async (t) => {
  const { handle, notified, setClock, key } = await withTouchInput(t)
  setClock(1000)
  handle.touch.press('centreLeft', 0) // 手指 A
  handle.touch.press('centreLeft', 0) // 手指 B（A 还按着）
  assert.deepEqual(notified.map((e) => e.type), ['press'], '第二根手指不触发')
  handle.touch.release('centreLeft', 0) // A 抬起：动作松开
  handle.touch.release('centreLeft', 0) // B 抬起：已经松开过，不再松
  assert.deepEqual(notified.map((e) => e.type), ['press', 'release'])
  handle.touch.press('centreLeft', 0) // 手指 C
  assert.deepEqual(notified.map((e) => e.type), ['press', 'release', 'press'], '松开之后再按重新触发')
  handle.touch.release('centreLeft', 0)
  notified.length = 0
  key('keydown', 'KeyF') // 键盘 F = centreLeft
  handle.touch.press('centreLeft', 0)
  assert.deepEqual(notified.map((e) => [e.type, e.action]), [['press', 'centreLeft']], '键盘按着时触摸不再触发')
  handle.touch.release('centreLeft', 0)
  assert.equal(notified.length, 1, '键盘还按着：手指抬起不松开')
  key('keyup', 'KeyF')
  assert.deepEqual(notified.map((e) => e.type), ['press', 'release'])
})

test('暂停闸门与 releaseAll：闸门关着时触摸不进判定；暂停前 releaseAll 给还按着的手指补发松开', async (t) => {
  const { renderer, handle, notified, setClock } = await withTouchInput(t)
  setClock(2000)
  renderer.setInputEnabled(false)
  handle.touch.press('rimLeft', 0)
  assert.equal(notified.length, 0, '闸门关着')
  handle.touch.release('rimLeft', 0)
  assert.equal(notified.length, 0)
  renderer.setInputEnabled(true)
  handle.touch.press('rimLeft', 0)
  handle.touch.press('centreRight', 0)
  handle.releaseAll()
  assert.deepEqual(notified.map((e) => [e.type, e.action]).sort(), [
    ['press', 'centreRight'],
    ['press', 'rimLeft'],
    ['release', 'centreRight'],
    ['release', 'rimLeft'],
  ])
  handle.touch.release('rimLeft', 0)
  assert.equal(notified.length, 4, 'releaseAll 之后抬起的手指不再松一次')
})

// ---------------------------------------------------------------------------------------------------------------------------------
// 挂不挂鼓区：只由游玩屏的 `setTouchLayout` 决定（同 mania：触屏设备上的真人游玩才开，回放与自动游玩不开，见 `screens/gameplayTouchLayer.ts`）
// ---------------------------------------------------------------------------------------------------------------------------------

/** 鼓区层只需要「建得出来、挂得上去」：一个最小的假 DOM，`attachInput` 的目标元素记下挂上来的子元素。 */
function fakeStageTarget(): { target: HTMLElement; mounted: () => number } {
  const children: { dataset: Record<string, string>; removed: boolean }[] = []
  const makeEl = (): Record<string, unknown> => {
    const el: Record<string, unknown> = {
      dataset: {},
      style: {},
      removed: false,
      setAttribute() {},
      appendChild() {},
      append() {},
      addEventListener() {},
      removeEventListener() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 390, height: 844 }),
      remove() {
        el.removed = true
      },
    }
    return el
  }
  const ownerDocument = { defaultView: null, createElement: makeEl, createElementNS: makeEl }
  const target = Object.assign(new EventTarget(), {
    ownerDocument,
    parentElement: null,
    getBoundingClientRect: () => ({ left: 0, top: 0 }) as DOMRect,
    appendChild: (c: { dataset: Record<string, string>; removed: boolean }) => children.push(c),
  }) as unknown as HTMLElement
  return { target, mounted: () => children.filter((c) => c.dataset.testid === 'taiko-touch-drum' && !c.removed).length }
}

async function attachWithLayout(t: TestContext, layout: readonly boolean[]) {
  const s = await setup(t, 390, 844, { vertical: 'always' })
  for (const on of layout) s.renderer.setTouchLayout(on)
  const { target, mounted } = fakeStageTarget()
  const handle = s.renderer.attachInput(target, { getCurrentTimeMs: () => 0, currentRate: 0 } as never, realRuleset().ruleset)
  s.onCleanup(() => handle.detach())
  s.renderer.render(rulesetOf([]), 0)
  return { ...s, handle, mounted }
}

test('回放、自动游玩（游玩屏不开触屏层，不调或调 setTouchLayout(false)）：不挂鼓区，纵向判定圈不给鼓区留位置，输入鼓面照画', async (t) => {
  for (const layout of [[], [false], [true, false]]) {
    await t.test(`setTouchLayout ${JSON.stringify(layout)}`, async (st) => {
      const { readTrack, mounted } = await attachWithLayout(st, layout)
      const s = readTrack()
      assert.equal(mounted(), 0, '没挂鼓区层')
      assert.equal(s.touchDrumMounted, false)
      assert.equal(s.inputDrumVisible, true)
      const top = 844 - drumTouchReservePx(computeDrumTouchGeometry(390, 844, 'vertical'))
      assert.ok(s.hitTarget.y > top, `判定圈 ${s.hitTarget.y} 不为鼓区留位（鼓区顶边会在 ${top}）`)
    })
  }
})

test('真人游玩（游玩屏开了触屏层，setTouchLayout(true)）：挂鼓区，纵向判定圈在鼓区顶边之上；detach 摘掉', async (t) => {
  const { readTrack, mounted, handle } = await attachWithLayout(t, [true])
  const s = readTrack()
  assert.equal(mounted(), 1)
  assert.equal(s.touchDrumMounted, true)
  assert.equal(s.inputDrumVisible, false)
  const top = 844 - drumTouchReservePx(computeDrumTouchGeometry(390, 844, 'vertical'))
  assert.ok(s.hitTarget.y < top, `判定圈 ${s.hitTarget.y} 应在鼓区顶边 ${top} 之上`)
  handle.detach()
  assert.equal(mounted(), 0)
  assert.equal(readTrack().touchDrumMounted, false)
})
