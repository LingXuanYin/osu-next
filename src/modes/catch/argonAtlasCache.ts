// Argon 图集的落盘缓存（203）。图集与谱面、皮肤、CS 都无关且确定（`argonAtlasBake.ts` 文件头），烘一次要 1–2 s（空闲）到 9 s（CPU 争用），
// 此前每个页面会话（新标签页、每次刷新）的第一局 catch 都要付一次。这里把烘好的数据存进这台浏览器的 IndexedDB，之后的会话直接读。
//
// 存的是**单通道**：烘焙产物是 R=G=B=A=coverage（`argonAtlas.ts` 的 `runArgonBakeJob` 对四个通道写同一个值），所以只存一个通道（约 12 MiB，
// 整张 RGBA 是约 49 MiB），读回来再展开成四通道，逐字节还原。产物不是四通道相等时不落盘（`planeFromRgba` 返回 null），不会存出错的数据。
//
// 失效靠**指纹**：调用方（worker）传烘焙代码的版本标识——生产构建里 worker 的文件名带内容哈希，烘焙代码（它打进了这个自包含的 worker 包）一变文件名就变；
// 开发服务器的地址不带哈希，指纹为 `null`，那时不碰存储、永远现烘（改烘焙代码不会读到旧数据）。存储里只留当前指纹的一条，换版本时覆盖。
//
// 存储读写出错、记录损坏都当「没有缓存」：缓存只会让载入更快，不会让载入失败。这个文件不 import DOM / pixi，worker 与 node 单测里都能跑；
// 真正的 IndexedDB 实现在 `argonAtlasWorker.ts`（只有 worker 里有）。

import { argonAtlasLayout, bakeArgonAtlas, type AtlasLayout } from './argonAtlas.ts'

export type AtlasCacheStatus = 'hit' | 'miss' | 'off'

export interface AtlasCacheRecord {
  readonly fingerprint: string
  readonly width: number
  readonly height: number
  /** 覆盖度单通道，`width * height` 字节。 */
  readonly plane: ArrayBuffer
}

export interface AtlasCacheStore {
  read(): Promise<AtlasCacheRecord | null>
  write(record: AtlasCacheRecord): Promise<void>
}

export interface LoadOrBakeOptions {
  readonly store: AtlasCacheStore
  /** 烘焙代码的版本标识；`null` = 不用缓存。 */
  readonly fingerprint: string | null
  readonly tileScale: number
  /** 默认就是 `bakeArgonAtlas`；单测注入。 */
  readonly bake?: (tileScale: number) => { layout: AtlasLayout; data: Uint8Array }
}

export interface LoadOrBakeResult {
  /** RGBA8 整张图集，独占一块 ArrayBuffer（可转移）。 */
  readonly buffer: ArrayBuffer
  readonly cache: AtlasCacheStatus
  /** 数据交出去（转移 `buffer`）之后再调：冷烘焙的结果落盘（命中 / 关闭时什么也不做；出错吞掉）。 */
  persist(): Promise<void>
}

/** 四通道相等的 RGBA → 单通道；有任何一个像素四通道不等就返回 null。 */
export function planeFromRgba(rgba: Uint8Array): Uint8Array | null {
  const pixels = rgba.length >> 2
  const plane = new Uint8Array(pixels)
  const words = new Uint32Array(rgba.buffer, rgba.byteOffset, pixels)
  for (let i = 0; i < pixels; i++) {
    const w = words[i]
    const v = w & 0xff
    if (w !== v * 0x01010101) return null
    plane[i] = v
  }
  return plane
}

/** 单通道 → RGBA（四通道同值）。 */
export function rgbaFromPlane(plane: Uint8Array): Uint8Array {
  const out = new Uint8Array(plane.length * 4)
  const words = new Uint32Array(out.buffer)
  for (let i = 0; i < plane.length; i++) words[i] = plane[i] * 0x01010101
  return out
}

/**
 * 烘焙代码的版本标识：生产构建里这个 worker 是自包含的一个文件，文件名带内容哈希（`argonAtlasWorker-By43jr-s.js`），烘焙代码一变它就变。
 * 开发服务器 / 没有哈希的地址返回 `null`（不用缓存，改了烘焙代码立即生效）。
 */
export function workerFingerprint(url: string): string | null {
  const file = url.split(/[?#]/)[0].split('/').pop() ?? ''
  return /-[A-Za-z0-9_-]{8}\.js$/.test(file) ? file : null
}

export async function loadOrBakeArgonAtlas(options: LoadOrBakeOptions): Promise<LoadOrBakeResult> {
  const { store, fingerprint, tileScale } = options
  const bake = options.bake ?? bakeArgonAtlas
  if (fingerprint === null) {
    const { data } = bake(tileScale)
    return { buffer: data.buffer as ArrayBuffer, cache: 'off', persist: async () => undefined }
  }

  const expected = argonAtlasLayout(tileScale)
  try {
    const record = await store.read()
    if (record && record.fingerprint === fingerprint && record.width === expected.width && record.height === expected.height && record.plane.byteLength === expected.width * expected.height) {
      return { buffer: rgbaFromPlane(new Uint8Array(record.plane)).buffer as ArrayBuffer, cache: 'hit', persist: async () => undefined }
    }
  } catch {
    // 读不了就当没有
  }

  const { layout, data } = bake(tileScale)
  // 单通道在这里就取出来：调用方交出 `buffer`（转移）之后原数组就读不了了。
  const plane = planeFromRgba(data)
  const persist = async (): Promise<void> => {
    try {
      if (!plane) return
      await store.write({ fingerprint, width: layout.width, height: layout.height, plane: plane.buffer as ArrayBuffer })
    } catch {
      // 写不进去（配额、隐私模式）不影响这一局
    }
  }
  return { buffer: data.buffer as ArrayBuffer, cache: 'miss', persist }
}
