// 18d 的 taiko 渲染器单测共用件（只给 `TaikoPlayfieldRenderer.drumRoll.test.mts` 与 `TaikoPlayfieldRenderer.entry.test.mts` 用，
// 不是产品代码、不含任何被测常量）。真实的 `TaikoPlayfieldRenderer`（`create()` → 构造函数、`resize()`、`render()`、钩子 `__owVisibility`）在 Node 里跑，
// 三处桩（同 `TaikoPlayfieldRenderer.trackWidth.test.mts`）：
//   1. `globalThis.Image` / `HTMLImageElement`：皮肤纹理桥 `decodeImage` 要 `new Image()`。这里的桩比 trackWidth 那份多做一件事——
//      **按 data URI 读出真实的图像尺寸**（SVG 读 `width/height` 属性，PNG 读 IHDR），所以内置胶囊在这里与浏览器里一样是 576×288，
//      导入皮肤的尾盖贴图可以指定任意长宽比。
//   2. `globalThis.window = {}`：钩子装到这个对象上。
//   2b. `globalThis.indexedDB`：`applyImportedSkin` / `clearImportedSkin`（`currentSkin.ts`）会顺手写生产 IndexedDB store，
//       Node 里没有这个全局时 `getDB()` **同步**抛 ReferenceError，连它们自己的 try/catch 都进不去。这里装一个一调就失败的假实现：
//       两条路径都只为「刷新后仍生效」持久化，失败本来就是可以接受的（同上注释），内存里的皮肤状态已经生效。
//   3. `render()` 的 ruleset 只读 `objectStates`，用最小的状态数组代替真实的 `TaikoRuleset`。
// 没有 WebGL：断言读的是 Pixi 场景图的几何（容器 `position`、精灵的 `getBounds()`、九宫格切片宽 × 缩放），不读像素；像素由
// `tests/18d-taiko-drumroll-entry.spec.ts` 覆盖。
//
// **预期值纪律**：下面的 `official*` 全是从官方源码手写的公式（出处写在各自注释里），不 import `layout.ts` 或 `taikoPreempt.ts`。

import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { applyImportedSkin, clearImportedSkin } from '../../skin/currentSkin.ts'
import { LegacySkinLayer } from '../../skin/import/LegacySkinLayer.ts'
import { TaikoPlayfieldRenderer } from './TaikoPlayfieldRenderer.ts'
import { ControlPointInfo } from '../../beatmap/controlPoints.ts'
import type { TaikoBarLineDef } from './convert.ts'
import type { TaikoDrumRollState, TaikoHitState, TaikoRuleset, TaikoSwellState } from './TaikoRuleset.ts'
import type { VisibilitySnapshot } from '../shared/visibilityHook.ts'
import type { TaikoEffectsSnapshot } from './effectsHook.ts'
import type { RendererOptions } from '../shared/visibilityWiring.ts'

export type TaikoHook = VisibilitySnapshot & { readonly hitTargetX: number; readonly trackRightEdgePx: number; readonly barRightEdgePx: number }

// ---------------------------------------------------------------------------------------------------------------------------------
// 桩
// ---------------------------------------------------------------------------------------------------------------------------------

/** data URI → 图像像素尺寸。认不出的类型回 64×64。 */
function imageSizeOfDataUri(url: string): { width: number; height: number } {
  const comma = url.indexOf(',')
  const head = url.slice(0, comma)
  const bytes = Buffer.from(url.slice(comma + 1), 'base64')
  if (head.includes('image/svg+xml')) {
    const m = /<svg [^>]*width="(\d+)" height="(\d+)"/.exec(bytes.toString('latin1'))
    if (m) return { width: Number(m[1]), height: Number(m[2]) }
  }
  if (head.includes('image/png') && bytes.length >= 24) return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
  return { width: 64, height: 64 }
}

/** 只有 PNG 头（签名 + IHDR）的最小「图片」：桩只读尺寸，从不解码。`LegacySkinLayer` 只把字节原样编成 data URI。 */
export function pngOfSize(width: number, height: number): Uint8Array {
  const out = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(out, 0)
  out.writeUInt32BE(13, 8)
  out.write('IHDR', 12, 'latin1')
  out.writeUInt32BE(width, 16)
  out.writeUInt32BE(height, 20)
  out[24] = 8 // bit depth
  out[25] = 6 // colour type RGBA
  return new Uint8Array(out)
}

class FakeImage {
  width = 64
  height = 64
  naturalWidth = 64
  naturalHeight = 64
  complete = true
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  set src(url: string) {
    const size = imageSizeOfDataUri(url)
    this.width = this.naturalWidth = size.width
    this.height = this.naturalHeight = size.height
    queueMicrotask(() => this.onload?.())
  }
}

type StubbedGlobals = { Image?: unknown; HTMLImageElement?: unknown; window?: unknown; indexedDB?: unknown; document?: unknown }

/** 18e（D250）：鼓面的亮色圆盘用 Pixi 的 `FillGradient`，`Graphics.fill(gradient)` 当场建一张 canvas 纹理（`FillGradient.buildLinearGradient`），Node 里没有 `document`。
 *  只给到「建得出来」的最小桩：`createElement('canvas')` 返回带宽高与 2d 上下文桩的对象。渲染从不发生，纹理内容无意义。 */
/** 39j：载入时转灰阶的贴图（`greyscaleTextureFromImage`）要 `drawImage` + `getImageData`。桩把像素读成不透明白，并数被取过像素的次数（`greyscaleReads`）——Node 里没有真的解码，像素内容由浏览器端到端覆盖。 */
export const greyscaleReads = { count: 0 }
const canvasContextStub = new Proxy(
  {},
  {
    get: (_t, prop) => {
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => ({ addColorStop() {} })
      // 17f：Pixi 的 `GlProgram` 构造（任何 `Filter`，如 osu 滑条体淡入用的 `AlphaFilter`）要读 `getShaderPrecisionFormat(...).precision`；桩给「高精度」。
      if (prop === 'getShaderPrecisionFormat') return () => ({ precision: 23, rangeMin: 127, rangeMax: 127 })
      if (prop === 'getImageData') {
        return (_x: number, _y: number, w: number, h: number) => {
          greyscaleReads.count++
          return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(255) }
        }
      }
      return () => undefined
    },
    set: () => true,
  },
)
export const fakeDocument = { createElement: () => ({ width: 1, height: 1, getContext: () => canvasContextStub }) }

/** 一调就失败的 IndexedDB：`open()` 返回的请求在下一个微任务触发 `onerror`，`idb-keyval` 的 `promisifyRequest` 据此 reject，调用方的 `.catch` 吞掉
 *  （与真实浏览器里「隐私模式 / 配额满」的失败形状一致）。 */
const failingIndexedDb = {
  open(): { error: Error; result: undefined; onerror: (() => void) | null; onsuccess: (() => void) | null; onupgradeneeded: (() => void) | null } {
    const request = { error: new Error('taikoRendererTestKit: indexedDB is stubbed out (node --test)'), result: undefined, onerror: null as (() => void) | null, onsuccess: null as (() => void) | null, onupgradeneeded: null as (() => void) | null }
    queueMicrotask(() => request.onerror?.())
    return request
  },
}

/** 装三处桩，`t.after` 里还原。 */
export function installBrowserStubs(t: TestContext): { readHook: () => TaikoHook; readEffects: () => TaikoEffectsSnapshot; onCleanup: (fn: () => void) => void } {
  const g = globalThis as StubbedGlobals
  const saved: StubbedGlobals = { Image: g.Image, HTMLImageElement: g.HTMLImageElement, window: g.window, indexedDB: g.indexedDB, document: g.document }
  const had = { Image: 'Image' in g, HTMLImageElement: 'HTMLImageElement' in g, window: 'window' in g, indexedDB: 'indexedDB' in g, document: 'document' in g }
  // `window` 是真的 `EventTarget`：18e（D250）的单测要经 `attachInput` 派发真实的键盘 / 指针事件（见 `TaikoPlayfieldRenderer.drum.test.mts`）。
  const fakeWindow = new EventTarget() as EventTarget & { __owVisibility?: () => TaikoHook; __owTaikoEffects?: () => TaikoEffectsSnapshot }
  g.Image = FakeImage
  g.HTMLImageElement = FakeImage
  g.window = fakeWindow
  g.indexedDB = failingIndexedDb
  g.document = fakeDocument
  // `onCleanup` 登记的清理在桩还装着时先跑（`clearImportedSkin` 要用 `indexedDB` 桩），再还原全局。
  const cleanups: (() => void)[] = []
  t.after(() => {
    for (const fn of cleanups.reverse()) fn()
    for (const k of ['Image', 'HTMLImageElement', 'window', 'indexedDB', 'document'] as const) {
      if (had[k]) g[k] = saved[k]
      else delete g[k]
    }
  })
  return {
    readHook: () => {
      const fn = fakeWindow.__owVisibility
      assert.ok(fn, '渲染器应当已经把 __owVisibility 装到 window 上')
      return fn()
    },
    readEffects: () => {
      const fn = fakeWindow.__owTaikoEffects
      assert.ok(fn, '渲染器应当已经把 __owTaikoEffects 装到 window 上')
      return fn()
    },
    onCleanup: (fn) => {
      cleanups.push(fn)
    },
  }
}

export async function createRenderer(width: number, height: number, options?: RendererOptions): Promise<TaikoPlayfieldRenderer> {
  return TaikoPlayfieldRenderer.create(new Container(), width, height, options)
}

/** 把一组「文件名 → 字节」当导入皮肤装上（`installBrowserStubs` 返回的 `onCleanup` 登记清理，桩还装着时先 `clearImportedSkin`）。必须在 `createRenderer` 之前调：渲染器构造时就定下走哪条皮肤路径。 */
export async function withImportedSkin(onCleanup: (fn: () => void) => void, files: Record<string, Uint8Array>, name = 'taiko-fixture'): Promise<void> {
  const layer = new LegacySkinLayer({ files: new Map(Object.entries(files)), ini: null, comboColours: null })
  await applyImportedSkin(new Uint8Array(0), layer, name)
  onCleanup(() => clearImportedSkin())
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 官方公式（手写，`pinned-b11b274d`）
// ---------------------------------------------------------------------------------------------------------------------------------

/** `TaikoPlayfieldAdjustmentContainer.ComputeTimeRange`（:62-90）。`VELOCITY_MULTIPLIER` 是官方 `float 1.4f`，与 double 相除时提升成 1.39999997615814…，取 `Math.fround(1.4)`。 */
export function officialTimeRangeMs(width: number, height: number): number {
  const aspect = Math.min(16 / 9, Math.max(5 / 4, width / height))
  const inLength = aspect * 480 - 160
  return ((inLength / 100) * 1000) / Math.fround(1.4)
}

/** `TaikoPlayfieldAdjustmentContainer.cs:36-56`：相对高度（宽高比夹紧、封顶 1/3）× 画布高 = barHeight（= 200 个局部单位）。 */
export function officialBarHeight(width: number, height: number): number {
  let relativeHeight = 200 / 768
  const aspect = width / height
  if (aspect > 16 / 9) relativeHeight *= aspect / (16 / 9)
  else if (aspect < 5 / 4) relativeHeight *= aspect / (5 / 4)
  return height * Math.min(relativeHeight, 1 / 3)
}

/** `TaikoPlayfieldAdjustmentContainer` 构造函数 `Y = 135f / 480f`（相对父级高）。 */
export function officialBarTop(height: number): number {
  return (height * 135) / 480
}

/** 轨道中线 y = playfield 中线（`DrawableTaikoHitObject` 的 `Anchor = CentreLeft`，playfield 高 200 单位，中线在 100）。 */
export function officialLaneCentreY(width: number, height: number): number {
  return officialBarTop(height) + officialBarHeight(width, height) / 2
}

/** 判定线 x = 256 个局部单位（`TaikoPlayfield.cs:32,95,57-58,138`），1 单位 = barHeight/200 px。 */
export function officialHitTargetX(width: number, height: number): number {
  return (officialBarHeight(width, height) * 256) / 200
}

/** 出场余量（px）：保守包围盒 `Inflate(100)` 的 100 个局部单位（`ScrollingHitObjectContainer.cs:208`）= barHeight/2。 */
export function officialEntryMarginPx(width: number, height: number): number {
  return officialBarHeight(width, height) / 2
}

/** 屏上滚速（px/ms）：Multiplier 1（本仓 0.1）的物件在 `timeRange` 内走完轨道（画布宽 − 判定线 x）。18h（D258）：绝对标度，不再以第一个物件为基准。 */
export function officialPxPerMs(width: number, height: number): number {
  return (width - officialHitTargetX(width, height)) / officialTimeRangeMs(width, height)
}

/** 速度为基准的 `ratio` 倍的物件，第一次在场比物件时刻早多少 ms：`timeRange/ratio · (1 + 余量/轨道宽)`（`OverlappingScrollAlgorithm.cs:21-27`）。 */
export function officialAppearLeadMs(width: number, height: number, ratio = 1): number {
  const trackWidth = width - officialHitTargetX(width, height)
  return (officialTimeRangeMs(width, height) / ratio) * (1 + officialEntryMarginPx(width, height) / trackWidth)
}

/** HD 淡出起点比物件时刻早多少 ms：`preempt = timeRange / multiplier`（`TaikoModHidden.cs:51-52`）。 */
export function officialPreemptMs(width: number, height: number, ratio = 1): number {
  return officialTimeRangeMs(width, height) / ratio
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 状态夹具
// ---------------------------------------------------------------------------------------------------------------------------------

export function hitState(time: number, index: number, scrollPxPerMs: number, overrides: Partial<TaikoHitState> = {}): TaikoHitState {
  return {
    kind: 'hit',
    index,
    time,
    hitType: 'centre',
    isStrong: false,
    scrollPxPerMs,
    judged: false,
    result: null,
    strongJudged: false,
    strongResult: null,
    heldAction: null,
    firstHitTimeMs: null,
    samples: [],
    ...overrides,
  }
}

export function drumRollState(time: number, endTime: number, index: number, scrollPxPerMs: number, overrides: Partial<TaikoDrumRollState> = {}): TaikoDrumRollState {
  return { kind: 'drumroll', index, time, endTime, isStrong: false, scrollPxPerMs, ticks: [], containerJudged: false, samples: [], ...overrides }
}

export function swellState(time: number, endTime: number, index: number, scrollPxPerMs: number): TaikoSwellState {
  return { kind: 'swell', index, time, endTime, requiredHits: 10, scrollPxPerMs, hitsSoFar: 0, lastWasCentre: null, judged: false, result: null, pressLog: [], samples: [] }
}

/**
 * 渲染器 `render()` 读 ruleset 的四样东西：`objectStates`；18b 起另有 `barLineStates`、`controlPointInfo`（kiai 拍）与 `getGameplayRate()`（命中弹跳时长随倍速）。
 * 默认值是「没有小节线、没有控制点（计时点取框架默认 1000 ms、非 kiai）、倍速 1」，只想看物件的测试照旧只传物件。
 */
export interface RulesetExtras {
  readonly barLines?: readonly TaikoBarLineDef[]
  readonly controlPoints?: ControlPointInfo
  readonly rate?: number
}

export function rulesetOf(objects: readonly (TaikoHitState | TaikoDrumRollState | TaikoSwellState)[], extras: RulesetExtras = {}): TaikoRuleset {
  const controlPointInfo = extras.controlPoints ?? new ControlPointInfo()
  const rate = extras.rate ?? 1
  return { objectStates: objects, barLineStates: extras.barLines ?? [], controlPointInfo, getGameplayRate: () => rate } as unknown as TaikoRuleset
}

/** 钩子里按物件时刻取读数；不在场返回 null。 */
export function readingOf(snap: TaikoHook, time: number): TaikoHook['objects'][number] | null {
  return snap.objects.find((o) => o.time === time) ?? null
}
