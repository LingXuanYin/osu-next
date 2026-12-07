// #198「对齐 stable」：界面音效换成皮肤里的文件——解码与查找（不碰 Web Audio 与 DOM，当前层与解码函数注入）。
//
// - `sync()`：当前生效的 stable 皮肤层（`activeStableLegacyLayer()`）换了，就丢掉旧层的表，把映射表里出现过、这一层又真有的文件全部预解码。
//   换皮肤、切开关时由接线处调用；`lookup` 发现层换了也会自己调一次。
// - `lookup(样本, 来源)`：
//   - 没有生效的层、没映射、皮肤里没有这个文件、还没解码完：返回 `null`，调用方播原生合成音。
//     解码是异步的，所以刚换上皮肤的头几十毫秒里点击仍是原生音。
//   - 解码好且有内容：`{ kind: 'skin' }`，播皮肤的。
//   - 皮肤里有这个文件，但解码失败或解码出来短于 `STABLE_UI_SILENT_MAX_MS`：`{ kind: 'silent' }`，静音。
//     stable 皮肤放一个空文件就是要关掉这个音效，stable 读不出这种文件时也不出声；「缺了回退原生」只管皮肤里根本没有这个文件的情况。
// - 解码失败经 `reportError`（生产是带上下文的 `console.error`）报，静音经 `reportSilenced`（生产是 `console.warn`，写明文件名与原因）报；
//   同一层的同一个音效名只各报一次（切 lazer 再切回同一份皮肤会重新解码，但不再重复报）。失败的不重试。

import { STABLE_UI_SAMPLE_NAMES, stableSampleNameFor } from './stableUiSampleMap.ts'
import type { UiSampleId } from './uiSamples.ts'

/** 只用到皮肤层的这一个方法（`LegacySkinLayer.getSampleUrl`：按名字探测 wav / ogg / mp3，返回 data URI 或 `null`）。 */
export interface StableSampleLayer {
  getSampleUrl(name: string): string | null
}

/** 解码出来短于这个时长（毫秒）就当作空文件，按静音处理。 */
export const STABLE_UI_SILENT_MAX_MS = 10

export type StableUiSilentReason = 'decode-failed' | 'empty'

export interface StableUiSampleBankDeps<B> {
  /** 当前生效的 stable 皮肤层；内置皮肤或设置为 lazer 时为 `null`。 */
  activeLayer(): StableSampleLayer | null
  decode(url: string): Promise<B>
  durationMs(buffer: B): number
  reportError(name: string, error: unknown): void
  reportSilenced(name: string, url: string, reason: StableUiSilentReason): void
}

export type StableUiSampleHit<B> =
  /** `name`：stable 皮肤里的文件名（不含扩展名）。 */
  | { readonly kind: 'skin'; readonly buffer: B; readonly name: string; readonly url: string }
  | { readonly kind: 'silent'; readonly name: string; readonly url: string; readonly reason: StableUiSilentReason }

type Entry<B> = { state: 'pending' } | { state: 'ready'; buffer: B; url: string } | { state: 'silent'; url: string; reason: StableUiSilentReason }

export class StableUiSampleBank<B> {
  readonly #deps: StableUiSampleBankDeps<B>
  #layer: StableSampleLayer | null = null
  #entries = new Map<string, Entry<B>>()
  #inflight = new Set<Promise<void>>()
  /** 每一层已经报过的「音效名 + 种类」，切走再切回同一层时不重复报。 */
  readonly #reported = new WeakMap<StableSampleLayer, Set<string>>()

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
            if (this.#deps.durationMs(buffer) < STABLE_UI_SILENT_MAX_MS) {
              entries.set(name, { state: 'silent', url, reason: 'empty' })
              this.#reportOnce(layer, name, 'silenced', () => this.#deps.reportSilenced(name, url, 'empty'))
            } else {
              entries.set(name, { state: 'ready', buffer, url })
            }
          },
          (error: unknown) => {
            entries.set(name, { state: 'silent', url, reason: 'decode-failed' })
            // 旧层的解码迟到失败同样要报：那是这份皮肤里的真问题。
            this.#reportOnce(layer, name, 'error', () => this.#deps.reportError(name, error))
            this.#reportOnce(layer, name, 'silenced', () => this.#deps.reportSilenced(name, url, 'decode-failed'))
          },
        )
        .finally(() => this.#inflight.delete(job))
      this.#inflight.add(job)
    }
  }

  #reportOnce(layer: StableSampleLayer, name: string, kind: string, report: () => void): void {
    let seen = this.#reported.get(layer)
    if (seen === undefined) {
      seen = new Set()
      this.#reported.set(layer, seen)
    }
    const key = `${kind}:${name}`
    if (seen.has(key)) return
    seen.add(key)
    report()
  }

  /** 这次界面音效该播什么（见文件头）；`null` = 播原生。 */
  lookup(sample: UiSampleId, tag: string): StableUiSampleHit<B> | null {
    this.sync()
    if (this.#layer === null) return null
    const name = stableSampleNameFor(sample, tag)
    if (name === null) return null
    const entry = this.#entries.get(name)
    if (entry?.state === 'ready') return { kind: 'skin', buffer: entry.buffer, name, url: entry.url }
    if (entry?.state === 'silent') return { kind: 'silent', name, url: entry.url, reason: entry.reason }
    return null
  }

  /** 等进行中的解码都落定（单测与测试钩子用）。 */
  async settled(): Promise<void> {
    while (this.#inflight.size > 0) await Promise.all([...this.#inflight])
  }
}
