// 48u：四个模式纹理桥「游玩中换层」单测的共用件（不是产品代码）。
// 桥在 Node 里跑真实的生产单例（`currentSkin` 与它的两段式换层），三处桩只为让桥能走到解码：
//   1. `globalThis.Image` / `HTMLImageElement`：桥的 `decodeImage` 要 `new Image()`；桩记下 data URI（`src` 读得回来）、按 PNG 的 IHDR 给尺寸、下一个微任务 onload。
//      Pixi 的 `Texture.from(img)` 把这个对象当资源，所以从纹理上读得回它来自哪个 data URI（`sourceUrlOf`）——断言「取到的是哪一层的图」靠它。
//   2. `globalThis.window`：`EventTarget`（有的桥顺带装测试钩子）。
//   3. `globalThis.document`：最小 canvas 桩（taiko 的灰阶转换要建 canvas，这里的用例不走那条路，装上只为万一）。
// 收尾：离开游玩、开关回默认、清掉谱面层与玩家层，再还原全局。

import type { TestContext } from 'node:test'
import type { Texture } from 'pixi.js'
import { DEFAULT_COMPOSED_SKIN_SWITCHES } from '../../skin/import/ComposedSkin.ts'
import { LegacySkinLayer } from '../../skin/import/LegacySkinLayer.ts'
import { applyImportedSkin, clearImportedSkin, setBeatmapSkinLayer, setSkinApplyDeferred, setSkinSwitches, whenSkinSwapSettled } from '../../skin/currentSkin.ts'

/** 只有 PNG 头（签名 + IHDR）的最小图：`LegacySkinLayer` 只把字节编成 data URI，桩只读尺寸。尺寸不同 ⇒ data URI 不同（用来区分是哪一层的图）。 */
export function fakePng(width: number, height: number): Uint8Array {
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
  #url = ''
  get src(): string {
    return this.#url
  }
  set src(url: string) {
    this.#url = url
    const comma = url.indexOf(',')
    const bytes = Buffer.from(url.slice(comma + 1), 'base64')
    if (url.slice(0, comma).includes('image/png') && bytes.length >= 24) {
      this.width = this.naturalWidth = bytes.readUInt32BE(16)
      this.height = this.naturalHeight = bytes.readUInt32BE(20)
    }
    queueMicrotask(() => this.onload?.())
  }
}

const canvasContextStub = new Proxy({}, { get: (_t, prop) => (prop === 'createLinearGradient' || prop === 'createRadialGradient' ? () => ({ addColorStop() {} }) : () => undefined), set: () => true })
const fakeDocument = { createElement: () => ({ width: 1, height: 1, getContext: () => canvasContextStub }) }

type StubbedGlobals = { Image?: unknown; HTMLImageElement?: unknown; window?: unknown; document?: unknown }

/** 装桩，`t.after` 里先把皮肤状态收回（离开游玩、开关默认、清层），再还原全局。 */
export function installSkinSwapStubs(t: TestContext): void {
  const g = globalThis as StubbedGlobals
  const keys = ['Image', 'HTMLImageElement', 'window', 'document'] as const
  const saved = Object.fromEntries(keys.map((k) => [k, g[k]])) as StubbedGlobals
  const had = Object.fromEntries(keys.map((k) => [k, k in g])) as Record<(typeof keys)[number], boolean>
  g.Image = FakeImage
  g.HTMLImageElement = FakeImage
  g.window = new EventTarget()
  g.document = fakeDocument
  t.after(() => {
    setSkinApplyDeferred(false)
    setSkinSwitches({ ...DEFAULT_COMPOSED_SKIN_SWITCHES })
    setBeatmapSkinLayer(null)
    clearImportedSkin()
    for (const k of keys) {
      if (had[k]) g[k] = saved[k]
      else delete g[k]
    }
  })
}

/** 谱面层（与 `buildBeatmapSkinLayer` 同一组选项：不探测 @2x、不答 mania 配置与 Version）。 */
export function beatmapLayerOf(files: Record<string, Uint8Array>): LegacySkinLayer {
  return new LegacySkinLayer({ files: new Map(Object.entries(files)), ini: null, comboColours: null, allowHighResolutionSprites: false, allowManiaConfigLookups: false, allowVersionLookups: false })
}

/** 玩家层：一份导入皮肤，装上（只改内存）。 */
export async function applyUserLayer(files: Record<string, Uint8Array>): Promise<LegacySkinLayer> {
  const layer = new LegacySkinLayer({ files: new Map(Object.entries(files)), ini: null, comboColours: null })
  await applyImportedSkin(new Uint8Array(0), layer, 'user-fixture')
  return layer
}

/** 纹理来自哪个 data URI（桩记下的 `src`）。 */
export function sourceUrlOf(texture: Texture): string {
  return (texture.source.resource as { src: string }).src
}

/** 进游玩屏（`App.svelte` 切到游玩屏之前调的那一下）后改开关——游玩屏挂着时的改动走两段式换层。 */
export function changeSwitchesDuringPlay(switches: Parameters<typeof setSkinSwitches>[0]): void {
  setSkinApplyDeferred(true)
  setSkinSwitches(switches)
}

export { whenSkinSwapSettled }
