// 36c 2a：`evaluateElementInto`（写入式求值）与 `evaluateElementAt` 的差分单测。
// 两份实现共享一份契约（见 `evaluate.ts` 里 `evaluateElementInto` 上方的说明），改任何一份的语义这里必须红。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compileSprite, createElementStateBuffer, evaluateElementAt, evaluateElementInto } from './evaluate.ts'
import type { Command, CommandGroup, StoryboardSprite } from './types.ts'

function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

function randCommands<T>(rand: () => number, make: () => T, canBe: boolean): Command<T>[] {
  if (!canBe) return []
  const n = Math.floor(rand() * 4)
  const out: Command<T>[] = []
  let t = Math.floor(rand() * 2000)
  for (let i = 0; i < n; i++) {
    const start = t + Math.floor(rand() * 500)
    const end = rand() < 0.2 ? start : start + 1 + Math.floor(rand() * 1500)
    out.push({ easing: Math.floor(rand() * 35), startTime: start, endTime: end, startValue: make(), endValue: make() })
    t = end
  }
  return out
}

function randomSprite(rand: () => number): StoryboardSprite {
  const num = () => (rand() - 0.3) * 600
  const commands: CommandGroup = {
    x: randCommands(rand, num, rand() < 0.8),
    y: randCommands(rand, num, rand() < 0.8),
    scale: randCommands(rand, () => rand() * 3, rand() < 0.6),
    vectorScale: randCommands(rand, () => ({ x: (rand() - 0.3) * 3, y: (rand() - 0.3) * 3 }), rand() < 0.5),
    rotation: randCommands(rand, () => rand() * 360, rand() < 0.5),
    colour: randCommands(rand, () => ({ r: rand() * 255, g: rand() * 255, b: rand() * 255 }), rand() < 0.5),
    alpha: randCommands(rand, () => rand() * 2.5, rand() < 0.8),
    additive: randCommands(rand, () => rand() < 0.5, rand() < 0.4),
    flipH: randCommands(rand, () => rand() < 0.5, rand() < 0.4),
    flipV: randCommands(rand, () => rand() < 0.5, rand() < 0.4),
  }
  return {
    kind: 'sprite',
    layer: 'Foreground',
    origin: 'Centre',
    path: 'a.png',
    initialPosition: { x: rand() * 640, y: rand() * 480 },
    commands,
    loops: [],
    frameCount: 1,
    frameDelayMs: 0,
    loopType: 'LoopForever',
  }
}

test('evaluateElementInto 与 evaluateElementAt 逐字段全等（300 个随机精灵 × 随机时刻，含乱序与命令边界）', () => {
  const rand = lcg(36)
  const buf = createElementStateBuffer()
  let checked = 0
  for (let s = 0; s < 300; s++) {
    const compiled = compileSprite(randomSprite(rand))
    const times = [-100, 0, 1, 500, 999, 1000, 1500, 2500, 4000, 9000]
    for (let k = 0; k < 10; k++) times.push(Math.floor(rand() * 6000))
    for (const t of times) {
      const expected = evaluateElementAt(compiled.compiled, t, compiled.sprite.initialPosition)
      evaluateElementInto(buf, compiled.compiled, t, compiled.sprite.initialPosition)
      assert.deepEqual(
        {
          x: buf.x, y: buf.y, scale: buf.scale, rotation: buf.rotation, alpha: buf.alpha,
          additive: buf.additive, flipH: buf.flipH, flipV: buf.flipV, visible: buf.visible,
          vectorScale: { ...buf.vectorScale }, colour: { ...buf.colour },
        },
        { ...expected, vectorScale: { ...expected.vectorScale }, colour: { ...expected.colour } },
        `sprite ${s} t=${t}`,
      )
      checked++
    }
  }
  assert.equal(checked, 300 * 20)
})

test('evaluateElementInto：没有任何命令时的默认值（alpha=1、scale=1、白色、初始位置），且同一缓冲复用不残留上一个精灵的值', () => {
  const buf = createElementStateBuffer()
  const rich = compileSprite({
    ...randomSprite(lcg(7)),
    commands: {
      x: [], y: [], scale: [{ easing: 0, startTime: 0, endTime: 0, startValue: 4, endValue: 4 }], vectorScale: [{ easing: 0, startTime: 0, endTime: 0, startValue: { x: 2, y: 3 }, endValue: { x: 2, y: 3 } }],
      rotation: [], colour: [{ easing: 0, startTime: 0, endTime: 0, startValue: { r: 1, g: 2, b: 3 }, endValue: { r: 1, g: 2, b: 3 } }],
      alpha: [{ easing: 0, startTime: 0, endTime: 0, startValue: 0.25, endValue: 0.25 }], additive: [], flipH: [], flipV: [],
    },
  })
  evaluateElementInto(buf, rich.compiled, 10, { x: 1, y: 2 })
  assert.equal(buf.scale, 4)
  assert.deepEqual({ ...buf.vectorScale }, { x: 2, y: 3 })
  assert.deepEqual({ ...buf.colour }, { r: 1, g: 2, b: 3 })
  const bare = compileSprite({ ...randomSprite(lcg(8)), commands: { x: [], y: [], scale: [], vectorScale: [], rotation: [], colour: [], alpha: [], additive: [], flipH: [], flipV: [] }, loops: [] })
  evaluateElementInto(buf, bare.compiled, 10, { x: 11, y: 22 })
  assert.equal(buf.x, 11)
  assert.equal(buf.y, 22)
  assert.equal(buf.scale, 1)
  assert.equal(buf.alpha, 1)
  assert.deepEqual({ ...buf.vectorScale }, { x: 1, y: 1 })
  assert.deepEqual({ ...buf.colour }, { r: 255, g: 255, b: 255 })
  assert.equal(buf.visible, true)
})

test('evaluateElementInto：alpha 恰为 0 时 visible=false，恰为极小正数时 visible=true（与 evaluateElementAt 相同的 `> 0` 边界）', () => {
  const buf = createElementStateBuffer()
  for (const [alpha, visible] of [[0, false], [1e-9, true], [-1, false]] as const) {
    const c = compileSprite({
      ...randomSprite(lcg(9)),
      commands: { x: [], y: [], scale: [], vectorScale: [], rotation: [], colour: [], alpha: [{ easing: 0, startTime: 0, endTime: 10, startValue: alpha, endValue: alpha }], additive: [], flipH: [], flipV: [] },
    })
    evaluateElementInto(buf, c.compiled, 5, { x: 0, y: 0 })
    assert.equal(buf.visible, visible, `alpha=${alpha}`)
    assert.equal(evaluateElementAt(c.compiled, 5, { x: 0, y: 0 }).visible, visible)
  }
})
