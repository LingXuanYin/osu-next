import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseStoryboard } from './parser.ts'
import { compiledSpritesFor, createElementStateBuffer, evaluateElementInto, isLayerVisible, isSpriteAlive, type CompiledCommandGroup } from './evaluate.ts'
import { applyEasing } from './easing.ts'
import type { Command, StoryboardSprite, Vec2 } from './types.ts'

/** 单次求值：每次一个新缓冲（51 R2 T3-36 删掉了分配版 `evaluateElementAt`，求值只剩写入式一份实现）。 */
function evaluateElementAt(compiled: CompiledCommandGroup, t: number, initialPosition: Vec2) {
  const buffer = createElementStateBuffer()
  evaluateElementInto(buffer, compiled, t, initialPosition)
  return buffer
}

function osuWithEvents(eventsBody: string): string {
  return `osu file format v14\n\n[Events]\n${eventsBody}\n`
}

function firstSprite(osu: string): StoryboardSprite {
  const sb = parseStoryboard(osu, null)
  const el = sb.layers.flatMap((l) => l.elements).find((e): e is StoryboardSprite => e.kind === 'sprite' || e.kind === 'animation')
  if (!el) throw new Error('expected a sprite')
  return el
}

function compiledFor(sprite: StoryboardSprite) {
  return compiledEntryFor(sprite).compiled
}

function compiledEntryFor(sprite: StoryboardSprite) {
  const sb = parseStoryboard(osuWithEvents(''), null)
  // 直接构造一份只含这一个精灵的假图层——避免每个测试都重新拼一份完整 .osu 文本。
  const layer = { ...sb.layers[0], elements: [sprite] }
  return compiledSpritesFor([layer]).get(layer.name)![0]
}

test('evaluate: before the first command, value equals the first command startValue', () => {
  const sprite = firstSprite(osuWithEvents(['Sprite,Foreground,TopLeft,"a.png",10,20', ' F,0,1000,2000,0,1'].join('\n')))
  const compiled = compiledFor(sprite)
  const state = evaluateElementAt(compiled, 0, sprite.initialPosition)
  assert.equal(state.alpha, 0)
  assert.equal(state.visible, false)
})

test('evaluate: within [start,end], the value is eased-interpolated', () => {
  const sprite = firstSprite(osuWithEvents(['Sprite,Foreground,TopLeft,"a.png",0,0', ' F,0,0,1000,0,1'].join('\n')))
  const compiled = compiledFor(sprite)
  const at250 = evaluateElementAt(compiled, 250, sprite.initialPosition).alpha
  const expected = applyEasing(0, 0.25) // easing None, progress 0.25
  assert.ok(Math.abs(at250 - expected) < 1e-9)
})

test('evaluate: at/after the end time, value holds at endValue', () => {
  const sprite = firstSprite(osuWithEvents(['Sprite,Foreground,TopLeft,"a.png",0,0', ' F,0,0,1000,0,1'].join('\n')))
  const compiled = compiledFor(sprite)
  assert.equal(evaluateElementAt(compiled, 1000, sprite.initialPosition).alpha, 1)
  assert.equal(evaluateElementAt(compiled, 999999, sprite.initialPosition).alpha, 1)
})

test('evaluate: a gap between two commands holds the previous endValue', () => {
  const sprite = firstSprite(
    osuWithEvents(['Sprite,Foreground,TopLeft,"a.png",0,0', ' F,0,0,100,0,1', ' F,0,500,600,1,0'].join('\n')),
  )
  const compiled = compiledFor(sprite)
  assert.equal(evaluateElementAt(compiled, 300, sprite.initialPosition).alpha, 1)
})

test('evaluate: is a pure function of time — repeated/out-of-order queries give identical results (seek-safe)', () => {
  const sprite = firstSprite(
    osuWithEvents(['Sprite,Foreground,TopLeft,"a.png",0,0', ' F,0,0,100,0,1', ' M,0,0,500,0,0,300,400'].join('\n')),
  )
  const compiled = compiledFor(sprite)
  const times = [0, 50, 100, 250, 500, 250, 50, 0, 1000]
  const seenFirst = new Map<number, number>()
  for (const t of times) {
    const alpha = evaluateElementAt(compiled, t, sprite.initialPosition).alpha
    if (seenFirst.has(t)) assert.equal(alpha, seenFirst.get(t))
    else seenFirst.set(t, alpha)
  }
})

test('evaluate: loop group repeats every "period" (span of its own commands) for totalIterations, then holds the final iteration', () => {
  const sprite = firstSprite(
    osuWithEvents(['Sprite,Foreground,TopLeft,"a.png",0,0', ' L,1000,3', '  F,0,0,100,0,1'].join('\n')),
  )
  const compiled = compiledFor(sprite)
  // 循环体自身 span = 100（唯一命令 0..100），loopStartTime=1000，totalIterations=3（L,1000,3）。
  // 第 0 次迭代：[1000,1100)；第 1 次：[1100,1200)；第 2 次（最后一次）：[1200,1300)，此后保持结束值。
  assert.equal(evaluateElementAt(compiled, 999, sprite.initialPosition).alpha, 0) // 循环开始前
  assert.ok(evaluateElementAt(compiled, 1050, sprite.initialPosition).alpha > 0) // 第一次迭代中途
  assert.equal(evaluateElementAt(compiled, 1099, sprite.initialPosition).visible, true)
  assert.equal(evaluateElementAt(compiled, 1100, sprite.initialPosition).alpha, 0) // 第二次迭代刚开始，跳回起始值
  assert.equal(evaluateElementAt(compiled, 1300, sprite.initialPosition).alpha, 1) // 最后一次迭代结束，定格
  assert.equal(evaluateElementAt(compiled, 5000, sprite.initialPosition).alpha, 1) // 循环结束后一直保持
})

test('evaluate: flip/additive boolean commands hold startValue during [start,end) and endValue at/after end', () => {
  const sprite = firstSprite(osuWithEvents(['Sprite,Foreground,TopLeft,"a.png",0,0', ' P,0,100,200,H'].join('\n')))
  const compiled = compiledFor(sprite)
  assert.equal(evaluateElementAt(compiled, 50, sprite.initialPosition).flipH, false)
  assert.equal(evaluateElementAt(compiled, 150, sprite.initialPosition).flipH, true)
  assert.equal(evaluateElementAt(compiled, 200, sprite.initialPosition).flipH, false)
})

test('evaluate: colour lerp is linear per-channel', () => {
  const sprite = firstSprite(osuWithEvents(['Sprite,Foreground,TopLeft,"a.png",0,0', ' C,0,0,1000,0,0,0,255,255,255'].join('\n')))
  const compiled = compiledFor(sprite)
  const mid = evaluateElementAt(compiled, 500, sprite.initialPosition).colour
  assert.ok(Math.abs(mid.r - 127.5) < 1e-6)
  assert.ok(Math.abs(mid.g - 127.5) < 1e-6)
  assert.ok(Math.abs(mid.b - 127.5) < 1e-6)
})

test('evaluate: isLayerVisible follows Fail/Pass semantics', () => {
  const sb = parseStoryboard(osuWithEvents(''), null)
  const fail = sb.layers.find((l) => l.name === 'Fail')!
  const pass = sb.layers.find((l) => l.name === 'Pass')!
  const foreground = sb.layers.find((l) => l.name === 'Foreground')!
  assert.equal(isLayerVisible(fail, true), false) // 通过中不显示 Fail 图层
  assert.equal(isLayerVisible(fail, false), true) // 正在失败区间显示 Fail 图层
  assert.equal(isLayerVisible(pass, true), true)
  assert.equal(isLayerVisible(pass, false), false)
  assert.equal(isLayerVisible(foreground, true), true)
  assert.equal(isLayerVisible(foreground, false), true)
})

/** 值相同、读 `startTime` 时计数的命令列表：二分查找只读这个字段，读数就是它的复杂度。 */
function withStartTimeReadCounter<T>(list: readonly Command<T>[], counter: { reads: number }): Command<T>[] {
  return list.map((c) => ({
    easing: c.easing,
    get startTime() {
      counter.reads++
      return c.startTime
    },
    endTime: c.endTime,
    startValue: c.startValue,
    endValue: c.endValue,
  }))
}

test('evaluate: binary search does not degrade near the end of a long command timeline (perf/complexity smoke test)', () => {
  const N = 20000
  const lines = ['Sprite,Foreground,TopLeft,"a.png",0,0']
  for (let i = 0; i < N; i++) lines.push(` F,0,${i * 10},${i * 10 + 5},0,1`)
  const sprite = firstSprite(osuWithEvents(lines.join('\n')))
  const compiled = compiledFor(sprite)

  // 用读取次数代替墙钟（全程不读任何时钟，负载再高结果也只取决于算法）：一次求值读 startTime 的次数
  // 应为 O(log N)，上限 4·⌈log₂N⌉。线性前缀扫描在时间轴末尾要读约 N 次，一定超出上限。
  const counter = { reads: 0 }
  const counted: CompiledCommandGroup = { ...compiled, alpha: withStartTimeReadCounter(compiled.alpha, counter) }
  const readsAt = (t: number): number => {
    counter.reads = 0
    evaluateElementAt(counted, t, sprite.initialPosition)
    return counter.reads
  }
  const bound = 4 * Math.ceil(Math.log2(N))
  const earlyReads = readsAt(100)
  const lateReads = readsAt(N * 10 - 100)
  assert.ok(earlyReads <= bound, `early query read startTime ${earlyReads} times, bound ${bound}`)
  assert.ok(lateReads <= bound, `late query read startTime ${lateReads} times, bound ${bound} (a linear prefix scan reads ~${N})`)
})

test('evaluate: numeric command list is well-formed input for the binary search helper (sanity on Command<T> shape)', () => {
  const cmd: Command<number> = { easing: 0, startTime: 0, endTime: 100, startValue: 0, endValue: 1 }
  assert.equal(cmd.startTime, 0)
})

// ---------------------------------------------------------------------------
// Lifetime gating (36 号票追加验证)：对齐官方 `StoryboardSprite.StartTime`/`EndTimeForDisplay`
// 与 `DrawableStoryboardSprite` 构造函数里的 `LifetimeStart`/`LifetimeEnd`——精灵在这个区间之外
// 根本不在场景树里，不只是"算出来的 alpha 是 0"。
// ---------------------------------------------------------------------------

test('lifetime: a sprite whose only alpha command starts invisible (0) and only becomes visible later is not alive before that', () => {
  // F,easing,start,end,startValue,endValue — startValue=0,endValue=0（整条命令本身就是 0→0 的
  // no-op），紧接着才是真正让它出现的那条命令,从 5000ms 开始。
  const sprite = firstSprite(
    osuWithEvents(['Sprite,Foreground,TopLeft,"a.png",0,0', ' F,0,0,0,0,0', ' F,0,5000,6000,0,1'].join('\n')),
  )
  const entry = compiledEntryFor(sprite)
  assert.equal(entry.lifetimeStart, 5000, 'lifetime should start at the first genuinely-visible alpha command, not at t=0')
  assert.equal(isSpriteAlive(entry, 0), false)
  assert.equal(isSpriteAlive(entry, 4999), false)
  assert.equal(isSpriteAlive(entry, 5000), true)
})

test('lifetime: a sprite whose first alpha command is already visible (startValue>0) is alive from t=0 via EarliestTransformTime', () => {
  const sprite = firstSprite(osuWithEvents(['Sprite,Foreground,TopLeft,"a.png",0,0', ' F,0,1000,2000,1,1'].join('\n')))
  const entry = compiledEntryFor(sprite)
  // firstAlpha.startValue !== 0 ⇒ 官方不做"跳过隐形淡入"的特殊处理,退化成 EarliestTransformTime
  // （所有命令里最早的开始时间，这里就是这条 F 命令自己的 1000）。
  assert.equal(entry.lifetimeStart, 1000)
})

test('lifetime: a sprite with no alpha command at all falls back to EarliestTransformTime across all properties', () => {
  const sprite = firstSprite(osuWithEvents(['Sprite,Foreground,TopLeft,"a.png",0,0', ' M,0,2000,3000,10,10,50,50'].join('\n')))
  const entry = compiledEntryFor(sprite)
  assert.equal(entry.lifetimeStart, 2000)
})

test('lifetime: EndTimeForDisplay = last non-loop command end, or later if a loop group ends after it', () => {
  const sprite = firstSprite(
    osuWithEvents(['Sprite,Foreground,TopLeft,"a.png",0,0', ' F,0,0,1000,1,1', ' L,2000,3', '  F,0,0,100,1,0'].join('\n')),
  )
  const entry = compiledEntryFor(sprite)
  // L,2000,3 → totalIterations=3（官方 repeatCount-1 再 +1，净效果=Math.max(1,repeatCount)）,
  // 循环体只有一条 F 命令(相对时间 0..100),所以 duration=100、loop.StartTime=2000+0=2000,
  // EndTimeForDisplay(loop) = 2000 + 100*3 = 2300 > 非循环命令的 1000。
  assert.equal(entry.lifetimeEnd, 2300)
  assert.equal(isSpriteAlive(entry, 2299.999), true)
  assert.equal(isSpriteAlive(entry, 2300), false)
})

test('lifetime: a loop body that does not start at relative time 0 offsets both StartTime and EndTimeForDisplay', () => {
  const sprite = firstSprite(
    osuWithEvents(['Sprite,Foreground,TopLeft,"a.png",0,0', ' L,1000,2', '  F,0,200,300,1,1'].join('\n')),
  )
  const entry = compiledEntryFor(sprite)
  // 循环体唯一命令相对时间 [200,300]，minRelStart=200 ⇒ l.StartTime = 1000+200 = 1200,
  // duration = 300-200 = 100，totalIterations = Math.max(1,2) = 2 ⇒ end = 1200 + 100*2 = 1400。
  assert.equal(entry.lifetimeEnd, 1400)
})

test('lifetime: earliestTransformTime feeds animation frame timing and is distinct from lifetimeStart when the sprite has an invisible warm-up', () => {
  const sprite = firstSprite(
    osuWithEvents(['Animation,Foreground,TopLeft,"a.png",0,0,4,100', ' F,0,0,0,0,0', ' F,0,5000,6000,0,1'].join('\n')),
  )
  const entry = compiledEntryFor(sprite)
  assert.equal(entry.earliestTransformTime, 0, 'earliestTransformTime counts the invisible warm-up command too')
  assert.equal(entry.lifetimeStart, 5000, 'lifetimeStart skips past it — the two quantities diverge here')
})

test('没有任何 F 命令的精灵默认全不透明——官方 Drawable.alpha 初值是 1.0f，不是 0', () => {
  // 回归：此前 fallback 写成 0，这类精灵（只写 M/S、不写 F，真实故事板里很常见）
  // 在整个生命周期里 alpha 恒为 0、visible 恒 false，永远画不出来。
  const sprite = firstSprite(
    osuWithEvents('Sprite,Background,Centre,"bg.png",320,240\n M,0,1000,2000,320,240,320,200'),
  )
  const entry = compiledEntryFor(sprite)
  const state = evaluateElementAt(entry.compiled, 1500, sprite.initialPosition)
  assert.equal(state.alpha, 1, '没有 F 命令时 alpha 应为 1')
  assert.equal(state.visible, true, '没有 F 命令的精灵应该可见')
})

test('compiledSpritesFor：视频不进精灵编译——带命令的 Video 行，Video 层没有编译出的精灵；同一故事板里的 Foreground 精灵照常编译（对照）', () => {
  // 官方视频由 DrawableStoryboardVideo 单独画（DrawableStoryboardVideo.cs:50-59），不走 StoryboardSprite 的贴图路径。
  const sb = parseStoryboard(
    osuWithEvents(['Video,0,"v.mp4"', ' F,0,0,1000,0,1', 'Sprite,Foreground,Centre,"a.png",0,0', ' F,0,0,1000,0,1'].join('\n')),
    null,
  )
  const compiled = compiledSpritesFor(sb.layers)
  assert.equal(compiled.get('Video')!.length, 0, 'Video 层不编译任何精灵')
  assert.equal(compiled.get('Foreground')!.length, 1, '对照：Foreground 精灵照常编译')
})
