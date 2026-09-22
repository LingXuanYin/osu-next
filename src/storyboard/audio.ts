// 故事板音频：`Sample` 事件（`E,时间,图层,文件名[,音量]`）的收集 + 触发窗口查询 + 实际播放。
//
// 触发窗口查询（`getStoryboardSamplesInRange`）是纯函数：给定"上一帧时间"与"这一帧时间"两个
// 端点，二分查找该区间内该响的采样，不维护任何"已经放过哪些"的累积状态——`fromMs > toMs`
// （时间倒退，典型是用户 seek 回去）时直接返回空数组，已经播过的音效不会因为画面往回倒就
// 重新放一遍；这与"画面求值必须是时间的纯函数"（`evaluate.ts`）同一个原则，只是应用在音频上。
//
// 实际播放（`StoryboardSamplePlayer`）不复用 `src/audio/SamplePlayer.ts`——那个类的并发限流/
// 断连音特殊逻辑是打击音专属的（28 号票范围），故事板采样没有"连击"概念，硬塞进那套限流语义
// 只会文不对题。这里是一份更薄的独立播放器：解析归档字节 → 解码 → 接到调用方给的
// `AudioNode`（正式路径应该是 `audioManager.effectGain` 或它的子节点，由 leader 接线）。

import { binarySearchByTime } from '../beatmap/controlPoints.ts'
import { getArchiveFile, type BeatmapArchive } from '../beatmap/osz.ts'
import type { StoryboardLayer } from './types.ts'

export interface StoryboardSampleTrigger {
  readonly time: number
  readonly path: string
  /** 0-100，与谱面 HitSample 音量同一量纲。 */
  readonly volume: number
}

/** 收集全部图层的采样事件，按时间升序排好（`getStoryboardSamplesInRange` 的二分查找前提）。 */
export function collectStoryboardSamples(layers: readonly StoryboardLayer[]): StoryboardSampleTrigger[] {
  const list: StoryboardSampleTrigger[] = []
  for (const layer of layers) {
    for (const element of layer.elements) {
      if (element.kind === 'sample') list.push({ time: element.time, path: element.path, volume: element.volume })
    }
  }
  list.sort((a, b) => a.time - b.time)
  return list
}

/** 第一个 `time` 严格大于 `target` 的下标——`rightmost` 二分找到"最后一个 <= target"的位置后
 *  加一；没有任何 <= target 的元素时，`binarySearchByTime` 已经直接给出插入点（= 第一个更大的
 *  下标），不需要再 +1。 */
function firstIndexStrictlyAfter(list: readonly StoryboardSampleTrigger[], target: number): number {
  const idx = binarySearchByTime(list, target, (s) => s.time, 'rightmost')
  return idx >= 0 ? idx + 1 : ~idx
}

function lastIndexAtOrBefore(list: readonly StoryboardSampleTrigger[], time: number): number {
  const idx = binarySearchByTime(list, time, (s) => s.time, 'rightmost')
  return idx >= 0 ? idx : ~idx - 1
}

/**
 * 半开区间 `(fromMs, toMs]` 内该触发的采样——每次时钟推进（通常是一帧的量级）调用一次。
 * `toMs <= fromMs`（含 seek 回退）时返回空数组：时间没有向前走过任何一个新时刻，
 * 没有"新触发"可言。复杂度 `O(log n + k)`（`k` = 命中数量），不随 `fromMs` 增长而变慢。
 */
export function getStoryboardSamplesInRange(
  samples: readonly StoryboardSampleTrigger[],
  fromMs: number,
  toMs: number,
): StoryboardSampleTrigger[] {
  if (samples.length === 0 || toMs <= fromMs) return []
  const startIdx = firstIndexStrictlyAfter(samples, fromMs)
  const endIdx = lastIndexAtOrBefore(samples, toMs)
  if (endIdx < startIdx) return []
  return samples.slice(startIdx, endIdx + 1)
}

const SAMPLE_EXTENSIONS = ['', '.wav', '.mp3', '.ogg']

function resolveSampleBytes(archive: BeatmapArchive, path: string): Uint8Array | undefined {
  for (const ext of SAMPLE_EXTENSIONS) {
    const found = getArchiveFile(archive, path + ext)
    if (found) return found
  }
  return undefined
}

/** 薄封装：解码缓存 + 独立 GainNode 播放，不做打击音那一整套并发限流——故事板采样触发密度
 *  远低于命中音，没有那个需求。 */
export class StoryboardSamplePlayer {
  #context: AudioContext
  #destination: AudioNode
  #archive: BeatmapArchive | null = null
  #bufferCache = new Map<string, Promise<AudioBuffer | null>>()
  /** 修复轮：核实方证伪 #2——e2e 此前没有任何断言碰过"故事板采样真的送进了播放器"这条链路，
   *  只测了 `hasStoryboard` 一类的假形状断言。同 `SamplePlayer.getHitSoundBusConnectCount()`
   *  先例，暴露一个只读计数供测试观察真实调用（不是解码/播放是否成功——那要等异步 `#decode`，
   *  这里只数"`trigger()` 收到过几个触发"，与生产逻辑一致地在调用当下自增）。 */
  #triggeredCount = 0
  /** 修复轮 2：核实方证伪 #5——`#triggeredCount` 在 `trigger()` 入口无条件自增，与解码是否成功、
   *  是否真的 `connect()` 到效果总线完全无关；`setArchive(null)`（归档解析不到任何采样字节）的
   *  接线拔线场景下 `#triggeredCount` 照样增长，e2e 断言看不出来。这里镜像 `SamplePlayer` 里
   *  `#hitSoundBusConnectCount` 的先例（24b 号票），只在异步解码成功、`gain.connect(destination)`
   *  真的执行之后才自增，作为"采样真的送到了效果总线"这件事本身的只读观测点。 */
  #connectedCount = 0

  constructor(context: AudioContext, destination: AudioNode) {
    this.#context = context
    this.#destination = destination
  }

  setArchive(archive: BeatmapArchive | null): void {
    if (archive !== this.#archive) this.#bufferCache.clear()
    this.#archive = archive
  }

  #decode(path: string): Promise<AudioBuffer | null> {
    const cached = this.#bufferCache.get(path)
    if (cached) return cached
    const promise = (async (): Promise<AudioBuffer | null> => {
      const archive = this.#archive
      if (!archive) return null
      const bytes = resolveSampleBytes(archive, path)
      if (!bytes) return null
      try {
        const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
        return await this.#context.decodeAudioData(buffer)
      } catch {
        return null // 损坏/不支持的采样文件——总函数原则，跳过这一个不拖垮其余的
      }
    })()
    this.#bufferCache.set(path, promise)
    return promise
  }

  /** 触发一批采样（通常是 `getStoryboardSamplesInRange` 的结果）——异步解码,不阻塞调用方的
   *  主循环；解码失败/文件缺失静默跳过。 */
  trigger(triggers: readonly StoryboardSampleTrigger[]): void {
    for (const t of triggers) {
      this.#triggeredCount++
      void this.#decode(t.path).then((buffer) => {
        if (!buffer) return
        const source = this.#context.createBufferSource()
        source.buffer = buffer
        const gain = this.#context.createGain()
        gain.gain.value = Math.max(0, Math.min(1, t.volume / 100))
        source.connect(gain)
        gain.connect(this.#destination)
        source.start()
        this.#connectedCount++
      })
    }
  }

  /** 只读——见 `#triggeredCount` 字段头注释。 */
  getTriggeredCount(): number {
    return this.#triggeredCount
  }

  /** 只读——见 `#connectedCount` 字段头注释；只有解码成功且真的接上效果总线才计数。 */
  getConnectedCount(): number {
    return this.#connectedCount
  }

  dispose(): void {
    this.#bufferCache.clear()
    this.#archive = null
  }
}
