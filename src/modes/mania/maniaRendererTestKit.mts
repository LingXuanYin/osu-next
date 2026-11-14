// 39h 第一阶段：mania 渲染器单测共用件（只给 `ManiaPlayfieldRenderer.skinColumns.test.mts` 用，不是产品代码）。
// 照 `src/modes/taiko/taikoRendererTestKit.mts` 的桩写一份 mania 的：真实的 `ManiaPlayfieldRenderer`（`create()` →
// 构造函数、`render()`）在 Node 里跑，四处桩都是为了让产品代码能走到构造与绘制，不改变它的判定：
//   1. `globalThis.Image` / `HTMLImageElement`：皮肤纹理桥 `decodeImage` 要 `new Image()`；桩按 data URI 读 PNG 的 IHDR 尺寸。
//   2. `globalThis.window`：`EventTarget`，渲染器的测试钩子 `__owManiaColumns` 装在这里，`dispose()` 里删。
//   3. `globalThis.indexedDB`：`applyImportedSkin`/`clearImportedSkin` 会写生产 IndexedDB，Node 里没有；一调就失败，
//      两条路径都只为「刷新后仍生效」持久化，失败可以接受，内存里的皮肤状态已经生效（同 taiko kit 的说明）。
//   4. `globalThis.document`：Pixi 的 `Graphics.fill` 渐变路径要建 canvas；这里只给到「建得出来」的最小桩。
// 没有 WebGL：断言读的是渲染器写进 Pixi 的状态（钩子读数），不读像素；像素由 `tests/39h-mania-legacy-skin-columns.spec.ts` 覆盖。
//
// **预期值纪律**：测试里的期望值由官方规则手写（出处写在各自注释里），不 import `columns.ts` / `maniaColumnTextures.ts`
// 的私有计算去"算出"自己。

import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Container } from 'pixi.js'
import { applyImportedSkin, clearImportedSkin } from '../../skin/currentSkin.ts'
import { LegacySkinLayer } from '../../skin/import/LegacySkinLayer.ts'
import { parseManiaSkinIni } from '../../skin/ini/legacyManiaSkinDecoder.ts'
import { parseSkinIni } from '../../skin/ini/legacySkinDecoder.ts'
import { ManiaPlayfieldRenderer, type ManiaColumnReading } from './ManiaPlayfieldRenderer.ts'
import type { ManiaRuleset } from './ManiaRuleset.ts'

/** data URI / 字节 → 图像尺寸。桩只读尺寸，从不解码。认不出的类型回 8×8。 */
function imageSizeOfDataUri(url: string): { width: number; height: number } {
  const comma = url.indexOf(',')
  const head = url.slice(0, comma)
  const bytes = Buffer.from(url.slice(comma + 1), 'base64')
  if (head.includes('image/png') && bytes.length >= 24) return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
  return { width: 8, height: 8 }
}

/** 只有 PNG 头（签名 + IHDR）的最小「图片」。`LegacySkinLayer` 只把字节原样编成 data URI，桩读尺寸即可。 */
export function fakePng(width = 8, height = 8): Uint8Array {
  const out = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(out, 0)
  out.writeUInt32BE(13, 8)
  out.write('IHDR', 12, 'latin1')
  out.writeUInt32BE(width, 16)
  out.writeUInt32BE(height, 20)
  out[24] = 8
  out[25] = 6
  return new Uint8Array(out)
}

class FakeImage {
  width = 8
  height = 8
  naturalWidth = 8
  naturalHeight = 8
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

const canvasContextStub = new Proxy({}, { get: (_t, prop) => (prop === 'createLinearGradient' || prop === 'createRadialGradient' ? () => ({ addColorStop() {} }) : () => undefined), set: () => true })
const fakeDocument = { createElement: () => ({ width: 1, height: 1, getContext: () => canvasContextStub }) }

const failingIndexedDb = {
  open(): { error: Error; result: undefined; onerror: (() => void) | null; onsuccess: (() => void) | null; onupgradeneeded: (() => void) | null } {
    const request = { error: new Error('maniaRendererTestKit: indexedDB is stubbed out (node --test)'), result: undefined, onerror: null as (() => void) | null, onsuccess: null as (() => void) | null, onupgradeneeded: null as (() => void) | null }
    queueMicrotask(() => request.onerror?.())
    return request
  },
}

type StubbedGlobals = { Image?: unknown; HTMLImageElement?: unknown; window?: unknown; indexedDB?: unknown; document?: unknown }

/** 装四处桩，`t.after` 里还原（与 taiko kit 同一套写法）。返回 `onCleanup`：登记的清理在桩还装着时先跑。 */
export function installManiaStubs(t: TestContext): { onCleanup: (fn: () => void) => void } {
  const g = globalThis as StubbedGlobals
  const saved: StubbedGlobals = { Image: g.Image, HTMLImageElement: g.HTMLImageElement, window: g.window, indexedDB: g.indexedDB, document: g.document }
  const had = { Image: 'Image' in g, HTMLImageElement: 'HTMLImageElement' in g, window: 'window' in g, indexedDB: 'indexedDB' in g, document: 'document' in g }
  g.Image = FakeImage
  g.HTMLImageElement = FakeImage
  g.window = new EventTarget()
  g.indexedDB = failingIndexedDb
  g.document = fakeDocument
  const cleanups: (() => void)[] = []
  t.after(() => {
    for (const fn of cleanups.reverse()) fn()
    for (const k of ['Image', 'HTMLImageElement', 'window', 'indexedDB', 'document'] as const) {
      if (had[k]) g[k] = saved[k]
      else delete g[k]
    }
  })
  return {
    onCleanup: (fn) => {
      cleanups.push(fn)
    },
  }
}

/**
 * 把一组「文件名 → 字节」与一段 `skin.ini` 文本当导入皮肤装上。`[Mania]` 段走真实的 `parseManiaSkinIni`，
 * 与 `loadOsk` 的解析路径同一份代码。必须在 `createManiaRenderer` 之前调（渲染器构造时就定下皮肤路径）。
 * `options.version`：`[General] Version` 的值（如 `'2.5'`，走真实的 `parseSkinIni`）。不写时 `ini` 为 `null`，
 * `getConfig('Version')` 为 `undefined`，渲染器按缺省 1.0 处理（`LegacySkinDecoder.cs:66-72`）：没有 `Version >= 2.4`。
 */
export async function withManiaSkin(
  onCleanup: (fn: () => void) => void,
  files: Record<string, Uint8Array>,
  skinIni: string,
  name = 'mania-fixture',
  options: { readonly version?: string } = {},
): Promise<void> {
  const ini = options.version === undefined ? null : parseSkinIni(`[General]\nVersion: ${options.version}\n`)
  const layer = new LegacySkinLayer({
    files: new Map(Object.entries(files)),
    ini,
    comboColours: null,
    maniaConfigs: parseManiaSkinIni(skinIni),
  })
  await applyImportedSkin(new Uint8Array(0), layer, name)
  onCleanup(() => clearImportedSkin())
}


/**
 * 判定字读 `getComputedStyle` 取字族（谱面里有判定时渲染器会画）；Node 里没有，装一个什么令牌都答空串的桩，`t.after` 里还原。
 * 48h 起，「长条按住」的用例要真的命中头（按下），头的判定就会出判定字。
 */
export function installComputedStyleStub(t: TestContext): void {
  const g = globalThis as unknown as { getComputedStyle?: unknown }
  const had = 'getComputedStyle' in g
  const saved = g.getComputedStyle
  g.getComputedStyle = () => ({ getPropertyValue: () => '' })
  t.after(() => {
    if (had) g.getComputedStyle = saved
    else delete g.getComputedStyle
  })
}

export async function createManiaRenderer(width: number, height: number): Promise<ManiaPlayfieldRenderer> {
  return ManiaPlayfieldRenderer.create(new Container(), width, height)
}

/**
 * 最小的谱面状态：渲染器每帧只读 `stageSplit`、`beatmap`（`null` 时不画音符）、`columnObjects`（空）、
 * `currentCombo`、`isComplete()`。逐列贴图与列背景色不依赖音符，所以这里不造音符。
 */
export function stubRuleset(keys: number, stageCount: 1 | 2 = 1): ManiaRuleset {
  const perStageColumns = stageCount === 2 ? keys / 2 : keys
  const split = { perStageColumns, stageCount, effectiveTotalColumns: keys }
  return { stageSplit: split, beatmap: null, columnObjects: [], currentCombo: 0, isComplete: () => false, getGameplayRate: () => 1 } as unknown as ManiaRuleset
}

/** 读钩子 `window.__owManiaColumns`：渲染器挂上去的每列读数。没挂上则断言失败。 */
export function readColumnsHook(): readonly ManiaColumnReading[] {
  const fn = (globalThis as unknown as { window?: { __owManiaColumns?: () => readonly ManiaColumnReading[] } }).window?.__owManiaColumns
  assert.ok(fn, '渲染器应当已经把 __owManiaColumns 装到 window 上')
  return fn()
}

/** 让 `getSkinTexture` 的 `queueMicrotask` 解码完成：两轮宏任务足够。 */
export async function settleTextures(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve))
  await new Promise((resolve) => setImmediate(resolve))
}
