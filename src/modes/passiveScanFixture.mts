// 328：被动判定游标（taiko、mania 的 `passivePass`）的等价性夹具。
//
// 单测（`src/modes/taiko/TaikoRuleset.passiveScan.test.mts`、`src/modes/mania/ManiaRuleset.passiveScan.test.mts`）与对拍脚本共用：
// 合成谱、玩家输入模型、推进 / 跳转 / 回跳的驱动、检查点快照。运行时不 import 任何 ruleset：调用方把实例和快照函数传进来，
// 同一份夹具可以对拍不同的源码树（改前、改后）。

import type { ManiaInputEvent, ManiaRuleset } from './mania/ManiaRuleset.ts'
import type { TaikoAction, TaikoInputEvent, TaikoRuleset } from './taiko/TaikoRuleset.ts'

/** mulberry32：同一个种子，任何源码树看到的谱面与输入都一样。 */
export function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface TaikoSceneObject {
  kind: 'circle' | 'slider' | 'spinner'
  time: number
  endTime: number
  rim: boolean
  strong: boolean
}

export interface TaikoScene {
  text: string
  objects: TaikoSceneObject[]
}

const TAIKO_HEADER = [
  'osu file format v14',
  '',
  '[General]',
  'Mode: 1',
  'StackLeniency: 0.7',
  '',
  '[Difficulty]',
  'HPDrainRate:5',
  'CircleSize:5',
  'OverallDifficulty:8',
  'ApproachRate:9',
  'SliderMultiplier:1.4',
  'SliderTickRate:2',
  '',
  '[TimingPoints]',
  '0,500,4,2,0,50,1,0',
  '',
  '[HitObjects]',
].join('\n')

/**
 * 合成 taiko 谱：圆（咚咔、强弱随机）、滑条（鼓卷，tick 由谱面的 tickRate 决定）、转盘（摇铃）、和弦（同一时刻两个圆）。
 * 物件间距最短 60 ms，所以会重叠。
 */
export function taikoScene(seed: number, durationMs: number): TaikoScene {
  const r = rng(seed)
  const lines: string[] = []
  const objects: TaikoSceneObject[] = []
  let t = 1000
  while (t < durationMs) {
    const pick = r()
    const hitSound = [0, 2, 4, 6, 8, 12][Math.floor(r() * 6)]!
    const rim = (hitSound & 10) !== 0
    const strong = (hitSound & 4) !== 0
    if (pick < 0.68) {
      lines.push(`256,192,${t},1,${hitSound},0:0:0:0:`)
      objects.push({ kind: 'circle', time: t, endTime: t, rim, strong })
    } else if (pick < 0.88) {
      const length = 120 + Math.floor(r() * 500)
      lines.push(`256,192,${t},2,${hitSound},L|${300 + Math.floor(r() * 60)}:192,1,${length},0,0:0:0:0:`)
      objects.push({ kind: 'slider', time: t, endTime: t + Math.round(length * 7.14), rim, strong })
    } else if (pick < 0.94) {
      const endTime = t + 300 + Math.floor(r() * 1200)
      lines.push(`256,192,${t},12,${hitSound},${endTime},0:0:0:0:`)
      objects.push({ kind: 'spinner', time: t, endTime, rim, strong })
    } else {
      const second = [0, 2, 4, 8][Math.floor(r() * 4)]!
      lines.push(`256,192,${t},1,${hitSound},0:0:0:0:`, `128,192,${t},1,${second},0:0:0:0:`)
      objects.push({ kind: 'circle', time: t, endTime: t, rim, strong }, { kind: 'circle', time: t, endTime: t, rim: (second & 10) !== 0, strong: (second & 4) !== 0 })
    }
    t += 60 + Math.floor(r() * 300)
  }
  return { text: `${TAIKO_HEADER}\n${lines.join('\n')}\n`, objects }
}

/**
 * 玩家输入模型：大部分物件有一次按下（偶尔偏早 35–47 ms，落在强击二击的 30 ms 窗口之外，使二击过期）；强击常有第二击；
 * 鼓卷中间有随机按下；转盘按间隔交替咚咔；另有随机误按。按下和松开按时间升序返回。
 */
export function taikoInputs(scene: TaikoScene, seed: number, durationMs: number): TaikoInputEvent[] {
  const r = rng(seed * 7919 + 1)
  const out: TaikoInputEvent[] = []
  const side = (rim: boolean): TaikoAction => {
    const wantRim = r() < 0.2 ? !rim : rim
    if (wantRim) return r() < 0.5 ? 'rimLeft' : 'rimRight'
    return r() < 0.5 ? 'centreLeft' : 'centreRight'
  }
  const tap = (timeMs: number, action: TaikoAction): void => {
    out.push({ type: 'press', action, timeMs })
    out.push({ type: 'release', action, timeMs: timeMs + 25 + Math.floor(r() * 90) })
  }
  for (const o of scene.objects) {
    if (o.kind === 'circle') {
      if (r() >= 0.85) continue
      const early = o.strong && r() < 0.35
      const first = Math.round(o.time + (early ? -(35 + r() * 12) : (r() * 2 - 1) * 75))
      tap(first, side(o.rim))
      if (o.strong && r() < 0.6) tap(first + 5 + Math.floor(r() * 45), side(o.rim))
    } else if (o.kind === 'slider') {
      for (let x = o.time + 40; x < o.endTime; x += 60 + r() * 90) if (r() < 0.6) tap(Math.round(x), side(o.rim))
    } else {
      let alt = false
      for (let x = o.time; x < o.endTime; x += 90 + r() * 60) {
        if (r() < 0.85) tap(Math.round(x), side(alt))
        alt = !alt
      }
    }
  }
  for (let x = 1000; x < durationMs; x += 400) if (r() < 0.25) tap(Math.round(x + r() * 400), side(r() < 0.5))
  out.sort((a, b) => a.timeMs - b.timeMs)
  return out
}

export interface ManiaSceneObject {
  kind: 'tap' | 'hold'
  column: number
  time: number
  endTime: number
}

export interface ManiaScene {
  text: string
  cols: number
  objects: ManiaSceneObject[]
}

/**
 * 合成 mania 谱：点击与长条（约三成长条），随机列；同一列的物件互不重叠（列内至少隔 40 ms），多列同时出现是常态。
 */
export function maniaScene(seed: number, durationMs: number, cols: number, shortHolds = false): ManiaScene {
  const r = rng(seed)
  const lines: string[] = []
  const objects: ManiaSceneObject[] = []
  const freeAt = Array.from({ length: cols }, () => 0)
  let t = 1000
  while (t < durationMs) {
    const count = r() < 0.25 ? 2 : 1
    for (let k = 0; k < count; k++) {
      const column = Math.floor(r() * cols)
      if (t < freeAt[column]!) continue
      const hold = r() < 0.3
      // `shortHolds`：长条短于 meh 窗（OD 8 时约 127.5 ms），只有这样 NR 下"头到尾之前就到了 tail 判定"的路径才会走到。
      const endTime = hold ? t + (shortHolds ? 20 + Math.floor(r() * 90) : 120 + Math.floor(r() * 700)) : t
      freeAt[column] = endTime + 40
      const x = Math.floor(((column + 0.5) * 512) / cols)
      lines.push(hold ? `${x},192,${t},128,0,${endTime}:0:0:0:0:` : `${x},192,${t},1,0,0:0:0:0:`)
      objects.push({ kind: hold ? 'hold' : 'tap', column, time: t, endTime })
    }
    t += 70 + Math.floor(r() * 260)
  }
  const header = [
    'osu file format v14',
    '',
    '[General]',
    'Mode: 3',
    '',
    '[Difficulty]',
    'HPDrainRate:5',
    `CircleSize:${cols}`,
    'OverallDifficulty:8',
    'ApproachRate:5',
    'SliderMultiplier:1.4',
    'SliderTickRate:1',
    '',
    '[TimingPoints]',
    '0,500,4,1,1,100,1,0',
    '',
    '[HitObjects]',
  ].join('\n')
  return { text: `${header}\n${lines.join('\n')}\n`, cols, objects }
}

/**
 * 玩家输入模型：点击与长条头按下（±60 ms），长条多数正常松开，少数提前松开（断体）；另有随机误按。按时间升序返回。
 */
export function maniaInputs(scene: ManiaScene, seed: number, durationMs: number): ManiaInputEvent[] {
  const r = rng(seed * 104729 + 3)
  const jitter = (): number => Math.round((r() * 2 - 1) * 60)
  const out: ManiaInputEvent[] = []
  for (const o of scene.objects) {
    if (r() < 0.9) out.push({ column: o.column, action: 'press', timeMs: o.time + jitter() })
    if (o.kind === 'hold') {
      if (r() < 0.85) out.push({ column: o.column, action: 'release', timeMs: o.endTime + jitter() })
      else out.push({ column: o.column, action: 'release', timeMs: o.time + 40 + Math.floor(r() * Math.max(1, (o.endTime - o.time) * 0.6)) })
    }
  }
  for (let x = 1000; x < durationMs; x += 300) if (r() < 0.2) out.push({ column: Math.floor(r() * scene.cols), action: 'press', timeMs: Math.round(x + r() * 300) })
  out.sort((a, b) => a.timeMs - b.timeMs)
  return out
}

export interface DrivePlan {
  /** 每次推进的步长（毫秒）。 */
  step: number
  /** 每 `jumpEvery` 步改成前跳 `jumpMs`（大跨度前跳）。 */
  jumpEvery?: number
  jumpMs?: number
  /** 推进到 `seekAt` 之后回跳到 `seekTo`，然后继续（只做一次）。 */
  seekAt?: number
  seekTo?: number
  /** 检查点间隔（步数），默认 300。 */
  checkEvery?: number
}

interface Driven<I> {
  advance(trackTimeMs: number): void
  seekTo(targetMs: number): number
  applyInput(input: I): void
}

/**
 * 驱动：输入按时间喂进去，且总在推进到它之前喂，所以输入的时刻晚于上一次推进（走的是 `sweepPassiveBefore` 这条路）；
 * 每个检查点与结束时调用 `snapshot`。回跳后，输入从回跳时刻之后重新喂（与 `gameplaySeek` 的做法一致）。
 */
export function drive<I extends { timeMs: number }, R extends Driven<I>>(r: R, inputs: readonly I[], plan: DrivePlan, endMs: number, snapshot: (r: R) => string): string[] {
  const out: string[] = []
  const checkEvery = plan.checkEvery ?? 300
  let now = 0
  let next = 0
  let steps = 0
  let seeked = plan.seekAt === undefined
  // 抛错也是状态的一部分：两边在同一步抛出同样的错，才算等价。
  const attempt = (op: () => void): boolean => {
    try {
      op()
      return true
    } catch (e) {
      out.push(`THROW@${steps}: ${(e as Error).message}`)
      return false
    }
  }
  while (now < endMs) {
    steps++
    const jump = plan.jumpEvery !== undefined && plan.jumpMs !== undefined && steps % plan.jumpEvery === 0
    const to = Math.min(endMs, now + (jump ? plan.jumpMs! : plan.step))
    const ok = attempt(() => {
      while (next < inputs.length && inputs[next]!.timeMs <= to) r.applyInput(inputs[next++]!)
      r.advance(to)
    })
    if (!ok) return out
    now = to
    if (!seeked && now >= plan.seekAt!) {
      seeked = true
      now = plan.seekTo!
      if (!attempt(() => r.seekTo(now))) return out
      next = inputs.findIndex((i) => i.timeMs > now)
      if (next < 0) next = inputs.length
      out.push(snapshot(r))
    }
    if (steps % checkEvery === 0) out.push(snapshot(r))
  }
  out.push(snapshot(r))
  return out
}

/** 完整状态的 JSON：Map 展开成数组，免得 `JSON.stringify` 把它吞成 `{}`。 */
const replacer = (_key: string, value: unknown): unknown => (value instanceof Map ? [...value.entries()] : value)

/** taiko 的完整状态：计分（含 `hitEvents`）与每个物件的判定、各个 `*AtMs` 时刻。 */
export function snapshotTaiko(r: TaikoRuleset): string {
  return JSON.stringify({ score: r.getScoreState(), objects: r.objectStates }, replacer)
}

/** mania 的完整状态：计分（含 `hitEvents`）、每列的物件，以及判定栈里的每一条。 */
export function snapshotMania(r: ManiaRuleset): string {
  const judgements = Array.from({ length: r.judgementCount }, (_, i) => r.judgementAt(i))
  return JSON.stringify({ score: r.getScoreState(), columns: r.columnObjects, judgements }, replacer)
}
