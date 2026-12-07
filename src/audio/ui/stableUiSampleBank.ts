// #198「对齐 stable」：界面音效换成皮肤里的文件——解码与查找（不碰 Web Audio 与 DOM，当前层与解码函数注入）。
//
// - `sync()`：当前生效的 stable 皮肤层（`activeStableLegacyLayer()`）换了，就丢掉旧层的表，把映射表里出现过、这一层又真有的文件全部预解码。
//   换皮肤、切开关时由接线处调用；`lookup` 发现层换了也会自己调一次。
// - `lookup(样本, 来源)`：映射到的文件已经解码好就返回它；没有生效的层、没映射、皮肤没有这个文件、还没解码完、解码失败，一律返回 `null`，调用方播原生合成音。
//   解码是异步的，所以刚换上皮肤的头几十毫秒里点击仍是原生音，不会静音。
// - 解码失败：经 `reportError`（生产是带上下文的 `console.error`）报一次，之后这个文件一直回退原生，不重试。

import { STABLE_UI_SAMPLE_NAMES, stableSampleNameFor } from './stableUiSampleMap.ts'
import type { UiSampleId } from './uiSamples.ts'

/** 只用到皮肤层的这一个方法（`LegacySkinLayer.getSampleUrl`：按名字探测 wav / ogg / mp3，返回 data URI 或 `null`）。 */
export interface StableSampleLayer {
  getSampleUrl(name: string): string | null
}

export interface StableUiSampleBankDeps<B> {
  /** 当前生效的 stable 皮肤层；内置皮肤或设置为 lazer 时为 `null`。 */
  activeLayer(): StableSampleLayer | null
  decode(url: string): Promise<B>
  reportError(name: string, error: unknown): void
}

export interface StableUiSampleHit<B> {
  readonly buffer: B
  /** stable 皮肤里的文件名（不含扩展名）。 */
  readonly name: string
  readonly url: string
}

type Entry<B> = { state: 'pending' } | { state: 'ready'; buffer: B; url: string } | { state: 'failed' }

export class StableUiSampleBank<B> {
  readonly #deps: StableUiSampleBankDeps<B>
  #layer: StableSampleLayer | null = null
  #entries = new Map<string, Entry<B>>()
  #inflight = new Set<Promise<void>>()

  constructor(deps: StableUiSampleBankDeps<B>) {
    this.#deps = deps
  }

  /** 当前层换了就重建表并开始预解码；没换什么也不做。 */
  sync(): void {
    const layer = this.#deps.activeLayer()
    if (layer === this.#layer) return
    this.#layer = layer
    const entries = new Map<string, Entry<B>>()
    this.#entries = entries
    if (layer === null) return
    for (const name of STABLE_UI_SAMPLE_NAMES) {
      const url = layer.getSampleUrl(name)
      if (url === null) continue
      entries.set(name, { state: 'pending' })
      const job = this.#deps
        .decode(url)
        .then(
          (buffer) => {
            entries.set(name, { state: 'ready', buffer, url })
          },
          (error: unknown) => {
            entries.set(name, { state: 'failed' })
            // 旧层的解码迟到失败同样要报：那是这份皮肤里的真问题。
            this.#deps.reportError(name, error)
          },
        )
        .finally(() => this.#inflight.delete(job))
      this.#inflight.add(job)
    }
  }

  /** 这次界面音效该播的皮肤音（见文件头）；`null` = 播原生。 */
  lookup(sample: UiSampleId, tag: string): StableUiSampleHit<B> | null {
    this.sync()
    if (this.#layer === null) return null
    const name = stableSampleNameFor(sample, tag)
    if (name === null) return null
    const entry = this.#entries.get(name)
    return entry?.state === 'ready' ? { buffer: entry.buffer, name, url: entry.url } : null
  }

  /** 等进行中的解码都落定（单测与测试钩子用）。 */
  async settled(): Promise<void> {
    while (this.#inflight.size > 0) await Promise.all([...this.#inflight])
  }
}
