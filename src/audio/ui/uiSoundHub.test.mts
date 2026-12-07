// 44 段 A：界面音效层（hub）的单测——触发记录、effect 为 0 无声、全局悬停时间戳、悬停 / 点击基础件的行为。
// 输出端用假的：只记录被要求播放的请求，不碰 Web Audio；断言落在触发记录与节流上，不测音质。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { UiSoundHub, type ResolvedUiSound, type UiLoopVoice, type UiOneShotVoice, type UiSoundOutput } from './uiSoundHub.ts'
import { HoverBehavior } from './hoverBehavior.ts'

class FakeOutput implements UiSoundOutput {
  audible = true
  played: ResolvedUiSound[] = []
  /** #198：每次 `play` 收到的触发来源（输出端按它认 stable 皮肤音效，`stableUiSampleMap.ts`）。 */
  tags: string[] = []
  loops: Array<{ sample: string; volumes: number[]; stopped: boolean }> = []

  canPlay(): boolean {
    return this.audible
  }

  /** 每次 `play` 起的一次性音：`stops` 记它们各被停了几次（按起播的先后）。 */
  stops: number[] = []

  play(req: ResolvedUiSound, tag: string): UiOneShotVoice {
    this.played.push(req)
    this.tags.push(tag)
    const at = this.stops.push(0) - 1
    return {
      stop: () => {
        this.stops[at]! += 1
      },
    }
  }

  startLoop(sample: string, volume: number): UiLoopVoice {
    const rec = { sample, volumes: [volume], stopped: false }
    this.loops.push(rec)
    return {
      setVolume: (v) => rec.volumes.push(v),
      stop: () => {
        rec.stopped = true
      },
    }
  }
}

function makeHub(options?: { rng?: () => number }) {
  const output = new FakeOutput()
  const clock = { now: 1000 }
  const hub = new UiSoundHub(output, () => clock.now, options?.rng ?? (() => 0.5))
  return { hub, output, clock }
}

test('play：缺省音高 1、音量 1、声像 0、延迟 0，记一条触发并交给输出端', () => {
  const { hub, output } = makeHub()
  hub.play({ sample: 'error', tag: 'x' })
  assert.equal(hub.events().length, 1)
  const e = hub.events()[0]!
  assert.deepEqual([e.kind, e.sample, e.pitch, e.volume, e.pan, e.delayMs, e.tag, e.audible], ['play', 'error', 1, 1, 0, 0, 'x', true])
  assert.equal(output.played.length, 1)
  assert.equal(hub.startedCount(), 1)
})

test('#198：触发来源也交给输出端（缺省空串）；悬停与点击基础件带的来源同样传过去', () => {
  const { hub, output } = makeHub()
  hub.play({ sample: 'error', tag: 'x' })
  hub.play({ sample: 'error' })
  hub.playHover('tab', { buttonsPressed: false, enabled: true, tag: 'screen-back:footer-back' })
  hub.playClick('default', { button: 0, enabled: true, tag: 'carousel-panel:set' })
  assert.deepEqual(output.tags, ['x', '', 'screen-back:footer-back', 'carousel-panel:set'])
})

test('输出端不可播（effect 音量为 0 / 上下文没起来）：照样记触发，但不交给输出端，也不计入 started', () => {
  const { hub, output } = makeHub()
  output.audible = false
  hub.play({ sample: 'error' })
  assert.equal(hub.events().length, 1)
  assert.equal(hub.events()[0]!.audible, false)
  assert.equal(output.played.length, 0)
  assert.equal(hub.startedCount(), 0)
})

test('clearEvents 清空记录与 started 计数；记录有上限，只留最近的', () => {
  const { hub } = makeHub()
  hub.play({ sample: 'error' })
  hub.clearEvents()
  assert.equal(hub.events().length, 0)
  assert.equal(hub.startedCount(), 0)
  for (let i = 0; i < 700; i++) hub.play({ sample: 'error', tag: String(i) })
  assert.ok(hub.events().length <= 500)
  assert.equal(hub.events().at(-1)!.tag, '699')
})

test('悬停：全局共用一个时间戳——任意两个控件的悬停音互相计入 20 ms 节流', () => {
  const { hub, clock } = makeHub()
  const a = new HoverBehavior(hub, () => ({ set: 'default', click: false, tag: 'a' }))
  const b = new HoverBehavior(hub, () => ({ set: 'button', click: false, tag: 'b' }))
  a.pointerEnter(0)
  clock.now += 10
  b.pointerEnter(0)
  assert.deepEqual(hub.events().map((e) => e.tag), ['a'])
  clock.now += 10 // 距 a 已 20 ms
  b.pointerEnter(0)
  assert.deepEqual(hub.events().map((e) => e.tag), ['a', 'b'])
})

test('悬停：节流内的第二次不播也不顺延时间戳', () => {
  const { hub, clock } = makeHub()
  const a = new HoverBehavior(hub, () => ({ set: 'default', click: false, tag: 'a' }))
  a.pointerEnter(0) // t=1000 播
  clock.now += 19
  a.pointerEnter(0) // 被拦，不更新
  clock.now += 1 // 距第一次 20 ms：播
  a.pointerEnter(0)
  assert.equal(hub.events().length, 2)
})

test('悬停：按着鼠标键进入不播（拖动、滚动）', () => {
  const { hub } = makeHub()
  const a = new HoverBehavior(hub, () => ({ set: 'default', click: true }))
  a.pointerEnter(1)
  assert.equal(hub.events().length, 0)
})

test('悬停：音高随机落在 ±2%，样本取该样本集的悬停音', () => {
  const lo = makeHub({ rng: () => 0 })
  new HoverBehavior(lo.hub, () => ({ set: 'tab', click: false })).pointerEnter(0)
  assert.equal(lo.hub.events()[0]!.sample, 'hover:tab')
  assert.equal(lo.hub.events()[0]!.pitch, 0.98)
  const hi = makeHub({ rng: () => 0.999999 })
  new HoverBehavior(hi.hub, () => ({ set: 'tab', click: false })).pointerEnter(0)
  assert.ok(hi.hub.events()[0]!.pitch < 1.02 && hi.hub.events()[0]!.pitch > 1.0199)
})

test('悬停：禁用态不出声，但占用时间戳（紧随其后的启用控件被节流）', () => {
  const { hub, clock } = makeHub()
  const off = new HoverBehavior(hub, () => ({ set: 'default', click: true, enabled: false }))
  const on = new HoverBehavior(hub, () => ({ set: 'default', click: true }))
  off.pointerEnter(0)
  clock.now += 5
  on.pointerEnter(0)
  assert.equal(hub.events().length, 0)
})

test('点击：左键播该样本集的点击音，音高落在 ±1%；右键不播', () => {
  const lo = makeHub({ rng: () => 0 })
  const hb = new HoverBehavior(lo.hub, () => ({ set: 'dialogOk', click: true, tag: 'ok' }))
  hb.click(0)
  hb.click(2)
  assert.equal(lo.hub.events().length, 1)
  assert.equal(lo.hub.events()[0]!.sample, 'select:dialogOk')
  assert.equal(lo.hub.events()[0]!.pitch, 0.99)
  assert.equal(lo.hub.events()[0]!.tag, 'ok')
})

test('点击：禁用态用禁用样本；只悬停的基础件（click: false）完全不响应点击', () => {
  const { hub } = makeHub()
  new HoverBehavior(hub, () => ({ set: 'default', click: true, enabled: false })).click(0)
  assert.equal(hub.events()[0]!.sample, 'selectDisabled')
  hub.clearEvents()
  new HoverBehavior(hub, () => ({ set: 'default', click: false })).click(0)
  assert.equal(hub.events().length, 0)
})

test('点击不受悬停节流影响（官方点击没有时间戳）', () => {
  const { hub } = makeHub()
  const hb = new HoverBehavior(hub, () => ({ set: 'default', click: true }))
  hb.click(0)
  hb.click(0)
  assert.equal(hub.events().length, 2)
})

test('gate：含等号与不含等号两种节流，通过即记时间戳', () => {
  const { hub, clock } = makeHub()
  const inclusive = hub.gate(20, true)
  assert.equal(inclusive.attempt(), true)
  clock.now += 19
  assert.equal(inclusive.attempt(), false)
  clock.now += 1
  assert.equal(inclusive.attempt(), true)
  const exclusive = hub.gate(20, false)
  assert.equal(exclusive.attempt(), true)
  clock.now += 20
  assert.equal(exclusive.attempt(), false)
  clock.now += 1
  assert.equal(exclusive.attempt(), true)
})

test('useHoverStamp：与悬停音共用一个时间戳，各自的阈值（E11 提示条 20 ms、E14 mod 开关 30 ms）', () => {
  const { hub, clock } = makeHub()
  const hover = new HoverBehavior(hub, () => ({ set: 'default', click: false, tag: 'hover' }))
  hover.pointerEnter(0) // t=1000，时间戳 = 1000
  clock.now += 25
  assert.equal(hub.useHoverStamp(30, true), false) // 25 < 30
  clock.now += 5
  assert.equal(hub.useHoverStamp(30, true), true) // 30，通过并更新时间戳
  clock.now += 10
  hover.pointerEnter(0) // 距上一次只有 10 ms，被节流
  assert.equal(hub.events().length, 1)
})

test('startLoop：开始、改音量、停止各记一条，并转给输出端的循环句柄', () => {
  const { hub, output } = makeHub()
  const loop = hub.startLoop('pauseLoop', { volume: 0, tag: 'pause' })
  loop.setVolume(1)
  loop.stop()
  assert.deepEqual(hub.events().map((e) => [e.kind, e.volume]), [['loopStart', 0], ['loopGain', 1], ['loopStop', 0]])
  assert.deepEqual(output.loops[0], { sample: 'pauseLoop', volumes: [0, 1], stopped: true })
})

test('startLoop：输出端不可播时记录 audible=false，不创建循环音源', () => {
  const { hub, output } = makeHub()
  output.audible = false
  const loop = hub.startLoop('pauseLoop')
  loop.setVolume(1)
  loop.stop()
  assert.equal(output.loops.length, 0)
  assert.ok(hub.events().every((e) => e.audible === false))
})

// 47a：一次性音返回可停的句柄（官方 `ResultsScreen.OnExiting` 的 `rankApplauseSound?.Stop()`）。
test('play 的句柄：stop 转给输出端并记一条 playStop（带起播时的来源标记与样本），只停这一次起播的音', () => {
  const { hub, output } = makeHub()
  hub.play({ sample: 'resultsSwooshUp', tag: 'other' })
  const voice = hub.play({ sample: 'resultsApplauseS', volume: 0.8, tag: 'results-applause' })
  voice.stop()
  assert.deepEqual(output.stops, [0, 1], '只停了第二次起播的那个')
  const stop = hub.events().at(-1)!
  assert.deepEqual([stop.kind, stop.sample, stop.tag, stop.audible], ['playStop', 'resultsApplauseS', 'results-applause', true])
  assert.equal(hub.events().filter((e) => e.kind === 'playStop').length, 1)
})

test('play 的句柄：重复 stop 只停一次、只记一条', () => {
  const { hub, output } = makeHub()
  const voice = hub.play({ sample: 'resultsApplauseS', tag: 'results-applause' })
  voice.stop()
  voice.stop()
  assert.deepEqual(output.stops, [1])
  assert.equal(hub.events().filter((e) => e.kind === 'playStop').length, 1)
})

test('play 的句柄：输出端不可播（effect 为 0 / 上下文没起来）时 stop 是空操作、不抛错，日志仍记 audible=false', () => {
  const { hub, output } = makeHub()
  output.audible = false
  const voice = hub.play({ sample: 'resultsApplauseS', tag: 'results-applause' })
  assert.doesNotThrow(() => voice.stop())
  assert.deepEqual(output.stops, [])
  const stop = hub.events().at(-1)!
  assert.deepEqual([stop.kind, stop.tag, stop.audible], ['playStop', 'results-applause', false])
})

test('play 的句柄：输出端的 play 没返回句柄（旧式输出端）时 stop 也不抛错', () => {
  const output: UiSoundOutput = {
    canPlay: () => true,
    play: () => undefined,
    startLoop: (): UiLoopVoice => ({ setVolume: () => undefined, stop: () => undefined }),
  }
  const hub = new UiSoundHub(output, () => 0, () => 0.5)
  const voice = hub.play({ sample: 'error' })
  assert.doesNotThrow(() => voice.stop())
})
