// 故事板求值：把 `Storyboard`（含循环组）编译成"每个属性一条按 startTime 升序排列的扁平命令
// 数组"，再用二分查找对某个时刻求值——这是 36 号票两条硬约束的落地：
//
//   1. **求值必须是时间的纯函数、无累积状态**：`evaluateElementAt(compiled, t)` 只读
//      `compiled`（编译产物，构造后不再变化）与 `t`，不读也不写任何"上一帧"状态，所以
//      seek 到任意时刻、或者重开整个播放器，结果都只取决于 `t` 本身。
//   2. **命令时间轴按开始时间升序 + 二分查找**：`compileElement` 是唯一做"遍历/排序"这种
//      随数据量增长变慢的工作的地方，且只做一次（懒缓存在 `compileStoryboard` 里，用
//      `WeakMap` 挂在 `Storyboard` 对象上——不是"每帧状态"，是"从不变的源数据推导出的、
//      同样不变的加速结构"）；求值本身是 `activeIndexAt` 的 O(log n) 二分查找，
//      不随 seek 位置线性变慢（官方 `SortedList`/`BinarySearch` 的等价物，
//      参照 `beatmap/controlPoints.ts` 的 `binarySearchByTime`）。
//
// 循环组展开：把循环体内每一类命令按 `loopStartTime + iteration*period + 相对时间` 展开成
// `totalIterations` 份绝对时间副本，与同属性的非循环命令合并排序——这precisely 对应官方
// `StoryboardSprite.ApplyTransforms` 里"把 `Commands.AllCommands` 与所有
// `LoopingGroups[].AllCommands` 拼在一起、按 StartTime 排序后逐条套用"的可观察效果
// （循环内命令的绝对时间就是 `StoryboardLoopingGroup` 内部类 `StoryboardLoopingCommand`
// 构造时算出的 `loopStartTime + command.StartTime`）。展开份数按
// `MAX_LOOP_EXPANSIONS_PER_COMMAND` 封顶，防止病态谱面（数千次迭代）吃爆内存——
// 官方本身也没有这个上限，这是本项目的显式简化，写在这里而不是悄悄截断。

import { binarySearchByTime } from '../beatmap/controlPoints.ts'
import { applyEasing } from './easing.ts'
import type { Colour, Command, CommandGroup, LoopGroup, StoryboardElement, StoryboardLayer, StoryboardSprite, Vec2 } from './types.ts'

// 4000 → 60000：实测部分真实谱面的循环体周期短到 50ms 量级（逐拍闪烁），5 分钟歌曲需要
// 6000 次迭代才能铺满全曲，旧上限会在歌曲中段悄悄停止闪烁。60000 次×10 属性×每属性几个命令
// 仍然只是几十万个小对象，内存代价可忽略；上限本身依然保留（见下方注释），只是抬高到
// 明显覆盖真实谱面的量级。
const MAX_LOOP_EXPANSIONS_PER_COMMAND = 60000

function expandLoopCommands<T>(commands: readonly Command<T>[], loop: LoopGroup): Command<T>[] {
  const iterations = Math.min(loop.totalIterations, MAX_LOOP_EXPANSIONS_PER_COMMAND)
  // 循环周期 = 该循环体内所有属性、所有命令共同的时间跨度（对齐官方 `StoryboardCommandGroup.Duration`，
  // 见文件头引用的 `StoryboardLoopingCommand` 构造逻辑：`.Loop(loopingGroupDuration - Duration, iterations)`
  // 的净效果就是"每隔 `loopingGroupDuration` 重复一次"）。
  const period = groupSpan(loop.commands)
  if (period === null) return []
  const out: Command<T>[] = []
  for (let i = 0; i < iterations; i++) {
    const offset = loop.loopStartTime + i * period
    for (const c of commands) out.push({ ...c, startTime: c.startTime + offset, endTime: c.endTime + offset })
  }
  return out
}

function groupSpan(group: CommandGroup): number | null {
  let min: number | null = null
  let max: number | null = null
  const consider = (list: readonly Command<unknown>[]): void => {
    for (const c of list) {
      if (min === null || c.startTime < min) min = c.startTime
      if (max === null || c.endTime > max) max = c.endTime
    }
  }
  consider(group.x)
  consider(group.y)
  consider(group.scale)
  consider(group.vectorScale)
  consider(group.rotation)
  consider(group.colour)
  consider(group.alpha)
  consider(group.additive)
  consider(group.flipH)
  consider(group.flipV)
  if (min === null || max === null) return null
  return Math.max(0, max - min)
}

function byStart<T>(a: Command<T>, b: Command<T>): number {
  return a.startTime - b.startTime || a.endTime - b.endTime
}

function compileProperty<T>(base: readonly Command<T>[], loops: readonly LoopGroup[], pick: (g: CommandGroup) => readonly Command<T>[]): Command<T>[] {
  let merged: Command<T>[] = base.slice()
  for (const loop of loops) {
    const loopCommands = pick(loop.commands)
    if (loopCommands.length > 0) merged = merged.concat(expandLoopCommands(loopCommands, loop))
  }
  merged.sort(byStart)
  return merged
}

export interface CompiledCommandGroup {
  x: Command<number>[]
  y: Command<number>[]
  scale: Command<number>[]
  vectorScale: Command<Vec2>[]
  rotation: Command<number>[]
  colour: Command<Colour>[]
  alpha: Command<number>[]
  additive: Command<boolean>[]
  flipH: Command<boolean>[]
  flipV: Command<boolean>[]
}

export interface CompiledSprite {
  readonly sprite: StoryboardSprite
  readonly compiled: CompiledCommandGroup
  /** 对应官方 `DrawableStoryboardSprite`/`DrawableStoryboardAnimation` 构造函数里的
   *  `LifetimeStart = sprite.StartTime` / `LifetimeEnd = sprite.EndTimeForDisplay`——
   *  精灵在这个区间之外根本不在场景树里，不是"alpha 算出来是 0"，是"压根不存在"，
   *  两者的可观察效果在大多数情况下一致，但当第一条 alpha 命令的 startValue>0 时不一致
   *  （见 `spriteLifetimeStart` 的文档）。渲染层用 `isSpriteAlive` 做这层门控。 */
  readonly lifetimeStart: number
  readonly lifetimeEnd: number
  /** 对应官方 `StoryboardSprite.EarliestTransformTime`——所有命令（含循环，按迭代 0 的绝对时间）
   *  里最早的那个,与 `lifetimeStart` 是两个不同的量（`lifetimeStart` 会因为"忽略开头的隐形 alpha
   *  过渡"而晚于它）。动画播放位点用这个而不是 `lifetimeStart`,对齐 `DrawableStoryboardAnimation.
   *  LoadComplete` 里 `PlaybackPosition = clock.CurrentTime - Animation.EarliestTransformTime`。 */
  readonly earliestTransformTime: number
}

export interface CompiledStoryboard {
  readonly sprites: CompiledSprite[]
}

function groupEarliestStart(group: CommandGroup): number | null {
  let min: number | null = null
  const consider = (list: readonly Command<unknown>[]): void => {
    for (const c of list) if (min === null || c.startTime < min) min = c.startTime
  }
  consider(group.x)
  consider(group.y)
  consider(group.scale)
  consider(group.vectorScale)
  consider(group.rotation)
  consider(group.colour)
  consider(group.alpha)
  consider(group.additive)
  consider(group.flipH)
  consider(group.flipV)
  return min
}

function groupLatestEnd(group: CommandGroup): number | null {
  let max: number | null = null
  const consider = (list: readonly Command<unknown>[]): void => {
    for (const c of list) if (max === null || c.endTime > max) max = c.endTime
  }
  consider(group.x)
  consider(group.y)
  consider(group.scale)
  consider(group.vectorScale)
  consider(group.rotation)
  consider(group.colour)
  consider(group.alpha)
  consider(group.additive)
  consider(group.flipH)
  consider(group.flipV)
  return max
}

/** 对应官方 `StoryboardSprite.EarliestTransformTime`：自身命令组的最早开始时间,与每个循环组
 *  "loopStartTime + 循环体内最早的相对开始时间"取最小值。没有任何命令时退化成 0——官方这种
 *  情况下精灵 `IsDrawable=false`,根本不会构造 Drawable,这里只是给个不影响判空的兜底。 */
function earliestTransformTime(sprite: StoryboardSprite): number {
  let earliest = groupEarliestStart(sprite.commands)
  for (const loop of sprite.loops) {
    const relStart = groupEarliestStart(loop.commands)
    if (relStart === null) continue
    const abs = loop.loopStartTime + relStart
    if (earliest === null || abs < earliest) earliest = abs
  }
  return earliest ?? 0
}

/** 对应官方 `StoryboardSprite.StartTime` getter：默认精灵从"第一条 alpha 命令"开始就该出现在
 *  场景树里,但如果那条命令的 startValue 恰好是 0（"从透明淡入"的常见写法）,就一路找到第一条
 *  "起点或终点非透明"的 alpha 命令,把 lifetime 起点推迟到那里——避免为一段完全不可见的淡入
 *  预热浪费渲染。循环体内的 alpha 命令只看**第一次迭代**（`loop.loopStartTime + 相对时间`）,
 *  逐字对应官方对 `LoopingGroups[].Alpha` 的遍历方式（那些命令本身就是"模板",迭代由
 *  `TransformSequence.Loop()` 在运行期展开,时间戳只烘了第一次迭代的偏移）。 */
export function spriteLifetimeStart(sprite: StoryboardSprite): number {
  interface AlphaCandidate {
    readonly startTime: number
    readonly startValue: number
    readonly endValue: number
  }
  const visible = (c: AlphaCandidate): boolean => c.startValue > 0 || c.endValue > 0

  const candidates: AlphaCandidate[] = []
  for (const c of sprite.commands.alpha) {
    candidates.push(c)
    if (visible(c)) break
  }
  for (const loop of sprite.loops) {
    for (const c of loop.commands.alpha) {
      const abs: AlphaCandidate = { startTime: loop.loopStartTime + c.startTime, startValue: c.startValue, endValue: c.endValue }
      candidates.push(abs)
      if (visible(abs)) break
    }
  }

  if (candidates.length > 0) {
    let firstAlpha = candidates[0]
    for (const c of candidates) if (c.startTime < firstAlpha.startTime) firstAlpha = c
    const real = candidates.filter(visible)
    if (firstAlpha.startValue === 0 && real.length > 0) {
      let firstReal = real[0]
      for (const c of real) if (c.startTime < firstReal.startTime) firstReal = c
      return firstReal.startTime
    }
  }
  return earliestTransformTime(sprite)
}

/** 对应官方 `StoryboardSprite.EndTimeForDisplay`：自身命令组的最晚结束时间,与每个循环组
 *  "循环起点（含循环体内最早相对开始时间的偏移）+ 循环体自身跨度×总迭代数"取最大值——
 *  循环体如果不是从相对时间 0 开始（例如第一条命令在 loop 内相对 200ms 才起步）,
 *  这个偏移不能省略,否则算出的收尾时间会系统性偏晚。 */
function spriteLifetimeEnd(sprite: StoryboardSprite): number {
  let latest = groupLatestEnd(sprite.commands) ?? -Infinity
  for (const loop of sprite.loops) {
    const relStart = groupEarliestStart(loop.commands)
    const relEnd = groupLatestEnd(loop.commands)
    if (relStart === null || relEnd === null) continue
    const loopStart = loop.loopStartTime + relStart
    const duration = relEnd - relStart
    const end = loopStart + duration * loop.totalIterations
    if (end > latest) latest = end
  }
  return Number.isFinite(latest) ? latest : 0
}

/**
 * 把一个命令组（顶层命令 + 循环组）编译成"每个属性一条按 startTime 升序的扁平数组"。精灵与视频共用
 * （视频在官方也走同一个 `StoryboardSprite.ApplyTransforms`，`StoryboardVideo : StoryboardSprite`，37b 段 B）。
 */
export function compileCommandGroup(commands: CommandGroup, loops: readonly LoopGroup[]): CompiledCommandGroup {
  return {
    x: compileProperty(commands.x, loops, (g) => g.x),
    y: compileProperty(commands.y, loops, (g) => g.y),
    scale: compileProperty(commands.scale, loops, (g) => g.scale),
    vectorScale: compileProperty(commands.vectorScale, loops, (g) => g.vectorScale),
    rotation: compileProperty(commands.rotation, loops, (g) => g.rotation),
    colour: compileProperty(commands.colour, loops, (g) => g.colour),
    alpha: compileProperty(commands.alpha, loops, (g) => g.alpha),
    additive: compileProperty(commands.additive, loops, (g) => g.additive),
    flipH: compileProperty(commands.flipH, loops, (g) => g.flipH),
    flipV: compileProperty(commands.flipV, loops, (g) => g.flipV),
  }
}

function compileSprite(sprite: StoryboardSprite): CompiledSprite {
  const compiled = compileCommandGroup(sprite.commands, sprite.loops)
  return {
    sprite,
    compiled,
    lifetimeStart: spriteLifetimeStart(sprite),
    lifetimeEnd: spriteLifetimeEnd(sprite),
    earliestTransformTime: earliestTransformTime(sprite),
  }
}

/** `t` 是否落在精灵的场景树在场区间内——门在渲染层,不影响 `evaluateElementAt` 本身的纯粹性
 *  （那个函数不管"该不该画",只管"这一刻属性值是多少"）。半开区间 `[lifetimeStart,lifetimeEnd)`
 *  对齐官方 `LifetimeManagementContainer` 的惯例（"以 EndTime 为界,含头不含尾"）。 */
export function isSpriteAlive(compiledSprite: CompiledSprite, t: number): boolean {
  return t >= compiledSprite.lifetimeStart && t < compiledSprite.lifetimeEnd
}

const compiledCache = new WeakMap<StoryboardLayer, CompiledSprite[]>()

/** 懒缓存：同一个（不可变的）`Storyboard` 反复求值不用重新展开循环——缓存键是图层对象本身
 *  （`Storyboard` 解析一次后不会变），不是任何"这一帧"相关的东西，所以不违反"无累积状态"。
 *  只有精灵与动画进这里：采样（`sample`）是音效，不画；视频（`video`）由段 B 的视频实体单独画，不走精灵的贴图路径（37b）。 */
function compiledSpritesForLayer(layer: StoryboardLayer): CompiledSprite[] {
  let cached = compiledCache.get(layer)
  if (!cached) {
    cached = layer.elements.filter((e): e is StoryboardSprite => e.kind === 'sprite' || e.kind === 'animation').map(compileSprite)
    compiledCache.set(layer, cached)
  }
  return cached
}

export function compiledSpritesFor(layers: readonly StoryboardLayer[]): Map<string, CompiledSprite[]> {
  const map = new Map<string, CompiledSprite[]>()
  for (const layer of layers) map.set(layer.name, compiledSpritesForLayer(layer))
  return map
}

// ---------------------------------------------------------------------------
// 二分求值
// ---------------------------------------------------------------------------

/** 对齐 `beatmap/controlPoints.ts` 里同名私有函数的组合方式：rightmost 二分 + 找不到时回退一格,
 *  得到"当前生效的那一条"。 */
function activeIndexAt<T>(list: readonly Command<T>[], time: number): number {
  let index = binarySearchByTime(list, time, (c) => c.startTime, 'rightmost')
  if (index < 0) index = ~index - 1
  return index
}

function lerp(a: number, b: number, f: number): number {
  return a + (b - a) * f
}

function numberAt(list: readonly Command<number>[], t: number, fallback: number): number {
  if (list.length === 0) return fallback
  const idx = activeIndexAt(list, t)
  if (idx < 0) return list[0].startValue
  const cmd = list[idx]
  if (t >= cmd.endTime) return cmd.endValue
  if (t <= cmd.startTime) return cmd.startValue
  const duration = cmd.endTime - cmd.startTime
  const f = duration <= 0 ? 1 : applyEasing(cmd.easing, (t - cmd.startTime) / duration)
  return lerp(cmd.startValue, cmd.endValue, f)
}

function vec2At(list: readonly Command<Vec2>[], t: number, fallback: Vec2): Vec2 {
  if (list.length === 0) return fallback
  const idx = activeIndexAt(list, t)
  if (idx < 0) return list[0].startValue
  const cmd = list[idx]
  if (t >= cmd.endTime) return cmd.endValue
  if (t <= cmd.startTime) return cmd.startValue
  const duration = cmd.endTime - cmd.startTime
  const f = duration <= 0 ? 1 : applyEasing(cmd.easing, (t - cmd.startTime) / duration)
  return { x: lerp(cmd.startValue.x, cmd.endValue.x, f), y: lerp(cmd.startValue.y, cmd.endValue.y, f) }
}

function colourAt(list: readonly Command<Colour>[], t: number, fallback: Colour): Colour {
  if (list.length === 0) return fallback
  const idx = activeIndexAt(list, t)
  if (idx < 0) return list[0].startValue
  const cmd = list[idx]
  if (t >= cmd.endTime) return cmd.endValue
  if (t <= cmd.startTime) return cmd.startValue
  const duration = cmd.endTime - cmd.startTime
  const f = duration <= 0 ? 1 : applyEasing(cmd.easing, (t - cmd.startTime) / duration)
  return { r: lerp(cmd.startValue.r, cmd.endValue.r, f), g: lerp(cmd.startValue.g, cmd.endValue.g, f), b: lerp(cmd.startValue.b, cmd.endValue.b, f) }
}

function boolAt(list: readonly Command<boolean>[], t: number, fallback: boolean): boolean {
  if (list.length === 0) return fallback
  const idx = activeIndexAt(list, t)
  // 对齐官方 `StoryboardFlipHCommand`/`StoryboardFlipVCommand`/`StoryboardBlendingParametersCommand`
  // 的 `ApplyInitialValue`：布尔命令**只在 StartTime===EndTime（瞬时）时才在加载期无条件把值定成
  // StartValue**；非瞬时命令要等到真正的 StartTime 才会把值切过去，在那之前保持 Drawable 的默认值
  // （FlipH/FlipV/Additive 均默认 false）。这与数值命令（F/M/S/R/C/V）的
  // `ApplyInitialValue` 总是无条件套用 StartValue 不同——不要类比过去。
  if (idx < 0) return list[0].startTime === list[0].endTime ? list[0].startValue : fallback
  const cmd = list[idx]
  return t < cmd.endTime ? cmd.startValue : cmd.endValue
}

export interface ElementState {
  x: number
  y: number
  scale: number
  vectorScale: Vec2
  rotation: number
  colour: Colour
  alpha: number
  additive: boolean
  flipH: boolean
  flipV: boolean
  /** alpha<=0 时没有必要画出来——纯粹的渲染优化标记,不影响求值本身。 */
  visible: boolean
}

const WHITE: Colour = { r: 255, g: 255, b: 255 }
const ONE: Vec2 = { x: 1, y: 1 }

/** 对某个已编译精灵在时刻 `t` 求值——纯函数：同一 `compiled` 同一 `t` 永远得到同一结果,
 *  多次调用（含乱序 seek）互不影响。 */
export function evaluateElementAt(compiled: CompiledCommandGroup, t: number, initialPosition: Vec2): ElementState {
  const x = numberAt(compiled.x, t, initialPosition.x)
  const y = numberAt(compiled.y, t, initialPosition.y)
  const scale = numberAt(compiled.scale, t, 1)
  const vectorScale = vec2At(compiled.vectorScale, t, ONE)
  const rotation = numberAt(compiled.rotation, t, 0)
  const colour = colourAt(compiled.colour, t, WHITE)
  // ⚠️ **没有任何 F（alpha）命令时的默认值是 1，不是 0。**
  // 官方 osu-framework `Drawable.alpha` 的字段初值就是 `1.0f`
  // （pinned-framework-2026.629.0:osu.Framework/Graphics/Drawable.cs），而
  // `StoryboardAlphaCommand.ApplyInitialValue` **只有在该精灵确实写了 F 命令时才会跑**去覆盖它。
  // ⇒ 只写 M/S 之类命令、不写 F 的精灵（真实故事板里非常常见）在官方是**全不透明正常显示**的。
  // 此前这里 fallback 写成 0，配合 `StoryboardView` 的 `state.visible` 门控，
  // 会让这类精灵在整个生命周期里**永远画不出来**。
  const alpha = numberAt(compiled.alpha, t, 1)
  const additive = boolAt(compiled.additive, t, false)
  const flipH = boolAt(compiled.flipH, t, false)
  const flipV = boolAt(compiled.flipV, t, false)
  return { x, y, scale, vectorScale, rotation, colour, alpha, additive, flipH, flipV, visible: alpha > 0 }
}

// ---------------------------------------------------------------------------
// 写入式求值（36c 2a）：与 `evaluateElementAt` 同一份契约，但把结果写进调用方持有的缓冲，
// 不分配 `ElementState` / `vectorScale` / `colour` 三个临时对象。
//
// 为什么要有第二份实现：Pixi 渲染器每帧对每个在场精灵求值一次，数千个精灵 × 60 fps 会产生
// 每秒数十 MB 的短命对象，年轻代回收的停顿会直接变成掉帧。`evaluateElementAt` 的行为一字不改
// （既有单测继续用它，36c 删除 DOM 版 `StoryboardView` 后无生产调用方）；两份实现的一致性由 `evaluate.into.test.mts`
// 的差分单测（随机命令 × 随机时刻，逐字段全等）看住——改任何一份的求值语义必须同步改另一份。
// ---------------------------------------------------------------------------

export interface MutableVec2 {
  x: number
  y: number
}
export interface MutableColour {
  r: number
  g: number
  b: number
}
export interface ElementStateBuffer {
  x: number
  y: number
  scale: number
  vectorScale: MutableVec2
  rotation: number
  colour: MutableColour
  alpha: number
  additive: boolean
  flipH: boolean
  flipV: boolean
  visible: boolean
}

export function createElementStateBuffer(): ElementStateBuffer {
  return {
    x: 0,
    y: 0,
    scale: 1,
    vectorScale: { x: 1, y: 1 },
    rotation: 0,
    colour: { r: 255, g: 255, b: 255 },
    alpha: 1,
    additive: false,
    flipH: false,
    flipV: false,
    visible: true,
  }
}

function vec2AtInto(out: MutableVec2, list: readonly Command<Vec2>[], t: number, fallback: Vec2): void {
  if (list.length === 0) {
    out.x = fallback.x
    out.y = fallback.y
    return
  }
  const idx = activeIndexAt(list, t)
  if (idx < 0) {
    out.x = list[0].startValue.x
    out.y = list[0].startValue.y
    return
  }
  const cmd = list[idx]
  if (t >= cmd.endTime) {
    out.x = cmd.endValue.x
    out.y = cmd.endValue.y
    return
  }
  if (t <= cmd.startTime) {
    out.x = cmd.startValue.x
    out.y = cmd.startValue.y
    return
  }
  const duration = cmd.endTime - cmd.startTime
  const f = duration <= 0 ? 1 : applyEasing(cmd.easing, (t - cmd.startTime) / duration)
  out.x = lerp(cmd.startValue.x, cmd.endValue.x, f)
  out.y = lerp(cmd.startValue.y, cmd.endValue.y, f)
}

function colourAtInto(out: MutableColour, list: readonly Command<Colour>[], t: number, fallback: Colour): void {
  if (list.length === 0) {
    out.r = fallback.r
    out.g = fallback.g
    out.b = fallback.b
    return
  }
  const idx = activeIndexAt(list, t)
  if (idx < 0) {
    out.r = list[0].startValue.r
    out.g = list[0].startValue.g
    out.b = list[0].startValue.b
    return
  }
  const cmd = list[idx]
  if (t >= cmd.endTime) {
    out.r = cmd.endValue.r
    out.g = cmd.endValue.g
    out.b = cmd.endValue.b
    return
  }
  if (t <= cmd.startTime) {
    out.r = cmd.startValue.r
    out.g = cmd.startValue.g
    out.b = cmd.startValue.b
    return
  }
  const duration = cmd.endTime - cmd.startTime
  const f = duration <= 0 ? 1 : applyEasing(cmd.easing, (t - cmd.startTime) / duration)
  out.r = lerp(cmd.startValue.r, cmd.endValue.r, f)
  out.g = lerp(cmd.startValue.g, cmd.endValue.g, f)
  out.b = lerp(cmd.startValue.b, cmd.endValue.b, f)
}

/** `evaluateElementAt` 的写入式变体，语义逐字段相同（见上方说明）。 */
export function evaluateElementInto(out: ElementStateBuffer, compiled: CompiledCommandGroup, t: number, initialPosition: Vec2): void {
  out.x = numberAt(compiled.x, t, initialPosition.x)
  out.y = numberAt(compiled.y, t, initialPosition.y)
  out.scale = numberAt(compiled.scale, t, 1)
  vec2AtInto(out.vectorScale, compiled.vectorScale, t, ONE)
  out.rotation = numberAt(compiled.rotation, t, 0)
  colourAtInto(out.colour, compiled.colour, t, WHITE)
  // 没有 F 命令时的默认值是 1，不是 0——理由见 `evaluateElementAt` 里同一处注释。
  out.alpha = numberAt(compiled.alpha, t, 1)
  out.additive = boolAt(compiled.additive, t, false)
  out.flipH = boolAt(compiled.flipH, t, false)
  out.flipV = boolAt(compiled.flipV, t, false)
  out.visible = out.alpha > 0
}

/** Fail/Pass 图层可见性——对齐官方 `DrawableStoryboard.updateLayerVisibility`：不是"是否已经
 *  失败"的一次性判定，是**当前血量是否 >= 0.5** 的连续状态（`passing.BindValueChanged` 绑的是
 *  `health >= 0.5`），所以这也是时间的纯函数（血量本身已经是"当前时刻"的量）。 */
export function isLayerVisible(layer: StoryboardLayer, passing: boolean): boolean {
  return passing ? layer.visibleWhenPassing : layer.visibleWhenFailing
}

export { compileSprite }
