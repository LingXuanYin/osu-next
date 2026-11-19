// 255：按键计数器的显隐淡入淡出（`keyCounterFade.ts`）。
// 预期值照官方读：`KeyCounterDisplay.cs:41`（duration = 100）、`:70-80`（FadeTo(visible ? 1 : 0, 100)，缺省缓动线性；隐藏后 AlwaysPresent 为假）；
// 新的 FadeTo 替换未完成的旧变换、从当前值起算（框架 `TargetGroupingTransformTracker.cs:121-157`）。
// 这里用假的节点与假的时钟：`animate` 记下关键帧、时长、缓动与起点，计算样式读此刻这条动画算出的不透明度。
// 淡出与淡出中途改向在游玩中没有能走到的 UI 路径（设置抽屉在游玩相位里打不开），所以由这里直接测 action。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { KEY_COUNTER_FADE_MS, keyCounterFade } from './keyCounterFade.ts'

interface Frame {
  opacity: number
}

interface FakeAnimation {
  keyframes: Frame[]
  options: { duration: number; easing: string; fill: string }
  startTime: number
  cancelled: boolean
  finished: boolean
  onfinish: (() => void) | null
  effect: {
    getTiming(): { fill: string }
    updateTiming(timing: { fill: string }): void
  }
  cancel(): void
}

interface FakeNode {
  animations: FakeAnimation[]
  getAnimations(): FakeAnimation[]
  animate(keyframes: Frame[], options: FakeAnimation['options']): FakeAnimation
}

// 假时钟：`animateNow` 用 performance.now() 定起点，计算样式也按它算。
let clock = 0
Object.defineProperty(performance, 'now', { value: () => clock, configurable: true })

/** 计算样式读到的不透明度：最近一条未取消的动画在此刻的值（线性，夹在 0 到 1 的进度里）。没有动画时是 1。 */
function opacityAt(node: FakeNode): number {
  const live = node.animations.filter((a) => !a.cancelled)
  const a = live[live.length - 1]
  if (!a) return 1
  const from = a.keyframes[0]!.opacity
  const to = a.keyframes[1]!.opacity
  const p = Math.min(1, Math.max(0, (clock - a.startTime) / a.options.duration))
  return from + (to - from) * p
}

;(globalThis as unknown as { getComputedStyle: (el: unknown) => { opacity: string } }).getComputedStyle = (el) => ({
  opacity: String(opacityAt(el as FakeNode)),
})

function fakeNode(): FakeNode {
  const node: FakeNode = {
    animations: [],
    getAnimations: () => node.animations.filter((a) => !a.cancelled),
    animate(keyframes, options) {
      const anim: FakeAnimation = {
        keyframes,
        options,
        startTime: Number.NaN,
        cancelled: false,
        finished: false,
        onfinish: null,
        effect: {
          getTiming: () => ({ fill: anim.options.fill }),
          updateTiming: (timing) => {
            anim.options = { ...anim.options, fill: timing.fill }
          },
        },
        cancel() {
          anim.cancelled = true
        },
      }
      node.animations.push(anim)
      return anim
    },
  }
  return node
}

/** 时间前进 ms：走完的动画触发 onfinish（已取消的不触发，与浏览器一致）。 */
function advance(node: FakeNode, ms: number): void {
  clock += ms
  for (const a of node.animations) {
    if (a.cancelled || a.finished) continue
    if (clock >= a.startTime + a.options.duration) {
      a.finished = true
      a.onfinish?.()
    }
  }
}

const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9

test('官方 100 ms：KEY_COUNTER_FADE_MS 是 KeyCounterDisplay.cs:41 的 duration', () => {
  assert.equal(KEY_COUNTER_FADE_MS, 100)
})

test('开局挂上且可见：从 0 线性淡入到 1，100 ms；淡入走完不调 onHidden（官方 Content 初值 Alpha = 0，LoadComplete 时 FadeTo(1, 100)）', () => {
  clock = 1000
  const node = fakeNode()
  let hidden = 0
  keyCounterFade(node as unknown as HTMLElement, {
    visible: true,
    onHidden: () => {
      hidden++
    },
  })
  assert.equal(node.animations.length, 1)
  const fadeIn = node.animations[0]!
  assert.deepEqual(fadeIn.keyframes, [{ opacity: 0 }, { opacity: 1 }])
  assert.equal(fadeIn.options.duration, 100)
  assert.equal(fadeIn.options.easing, 'linear')
  advance(node, 50)
  assert.ok(near(opacityAt(node), 0.5), `50 ms 时应为 0.5，实测 ${opacityAt(node)}`)
  advance(node, 60)
  assert.ok(near(opacityAt(node), 1), `走完应为 1，实测 ${opacityAt(node)}`)
  assert.equal(hidden, 0)
})

test('可见变为隐藏：从此刻的不透明度线性降到 0，走完才调 onHidden（官方 FadeTo(0, 100)，隐藏后 AlwaysPresent 为假）', () => {
  clock = 2000
  const node = fakeNode()
  let hidden = 0
  const fade = keyCounterFade(node as unknown as HTMLElement, {
    visible: true,
    onHidden: () => {
      hidden++
    },
  })
  advance(node, 100)
  fade.update({
    visible: false,
    onHidden: () => {
      hidden++
    },
  })
  const fadeOut = node.animations[node.animations.length - 1]!
  assert.deepEqual(fadeOut.keyframes, [{ opacity: 1 }, { opacity: 0 }])
  advance(node, 40)
  assert.ok(near(opacityAt(node), 0.6), `40 ms 时应为 0.6，实测 ${opacityAt(node)}`)
  assert.equal(hidden, 0, '淡出还没走完不摘')
  advance(node, 60)
  assert.equal(hidden, 1, '淡出走完调一次 onHidden')
})

test('淡出中途改向：从此刻的不透明度接着升，不从 0 重来；被替换的淡出不调 onHidden', () => {
  clock = 3000
  const node = fakeNode()
  let hidden = 0
  const fade = keyCounterFade(node as unknown as HTMLElement, {
    visible: true,
    onHidden: () => {
      hidden++
    },
  })
  advance(node, 100)
  fade.update({
    visible: false,
    onHidden: () => {
      hidden++
    },
  })
  advance(node, 40)
  fade.update({
    visible: true,
    onHidden: () => {
      hidden++
    },
  })
  const back = node.animations[node.animations.length - 1]!
  assert.ok(near(back.keyframes[0]!.opacity, 0.6), `改向时的起点应是此刻的 0.6，实测 ${back.keyframes[0]!.opacity}`)
  assert.deepEqual(back.keyframes[1], { opacity: 1 })
  assert.equal(node.animations[1]!.cancelled, true, '被替换的淡出取消')
  advance(node, 200)
  assert.equal(hidden, 0, '改向之后不再摘')
  assert.ok(near(opacityAt(node), 1), `走完应为 1，实测 ${opacityAt(node)}`)
})

test('destroy 取消正在走的动画，之后不再调 onHidden', () => {
  clock = 4000
  const node = fakeNode()
  let hidden = 0
  const fade = keyCounterFade(node as unknown as HTMLElement, {
    visible: true,
    onHidden: () => {
      hidden++
    },
  })
  advance(node, 100)
  fade.update({
    visible: false,
    onHidden: () => {
      hidden++
    },
  })
  fade.destroy()
  advance(node, 200)
  assert.equal(hidden, 0)
  assert.equal(node.animations[1]!.cancelled, true)
})

test('同一个可见值重复传入不另起动画', () => {
  clock = 5000
  const node = fakeNode()
  const fade = keyCounterFade(node as unknown as HTMLElement, { visible: true, onHidden: () => {} })
  fade.update({ visible: true, onHidden: () => {} })
  assert.equal(node.animations.length, 1)
})

test('272：起点取自己记的不透明度，不读 getAnimations / getComputedStyle（读了会强制样式与排版；官方 FadeTo 从自己的 Alpha 起）', () => {
  clock = 6000
  const node = fakeNode()
  let reads = 0
  node.getAnimations = () => {
    reads++
    return []
  }
  const g = globalThis as unknown as { getComputedStyle: unknown }
  const realComputed = g.getComputedStyle
  g.getComputedStyle = () => {
    reads++
    return { opacity: '1' }
  }
  try {
    const fade = keyCounterFade(node as unknown as HTMLElement, { visible: true, onHidden: () => {} })
    advance(node, 40) // 淡入到 0.4
    fade.update({ visible: false, onHidden: () => {} })
    const out = node.animations[node.animations.length - 1]!
    assert.ok(near(out.keyframes[0]!.opacity, 0.4), `淡入中途转淡出的起点应是记着的 0.4，实测 ${out.keyframes[0]!.opacity}`)
    advance(node, 30) // 淡出到 0.4 - 0.4 × 0.3 = 0.28
    fade.update({ visible: true, onHidden: () => {} })
    const back = node.animations[node.animations.length - 1]!
    assert.ok(near(back.keyframes[0]!.opacity, 0.28), `淡出中途转淡入的起点应是记着的 0.28，实测 ${back.keyframes[0]!.opacity}`)
    advance(node, 500) // 走完：终点 1
    fade.update({ visible: false, onHidden: () => {} })
    assert.ok(near(node.animations[node.animations.length - 1]!.keyframes[0]!.opacity, 1), '走完后再改向，起点是终点 1')
    assert.equal(reads, 0, `不该读 getAnimations / getComputedStyle，实际读了 ${reads} 次`)
  } finally {
    g.getComputedStyle = realComputed
  }
})
