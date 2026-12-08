// 玩家皮肤对界面音效的覆盖（#198）：只覆盖官方 lazer 会从旧皮肤读的两处。
//
// 官方（pinned-b11b274d）：
//   · 暂停层 / 失败层的循环底噪：`GameplayMenuOverlay.cs:88` 的 `new SkinnableSound(new SampleInfo("Gameplay/pause-loop"))`。
//     `SkinnableSound` 向皮肤链问样本，旧皮肤的查找（`LegacySkin.GetSample` 的 `getFallbackNames`）会先试完整名、再试去掉目录的文件名，
//     所以皮肤包里的 `pause-loop.wav / .mp3 / .ogg` 命中；没有就落到内置资源。
//   · 结算掌声：`ResultsScreen.cs:259-301`（tag 2026.1117.0-lazer） 的 `PlayApplause`。评级在 B 及以上时，查找名列表是 `[applause, Results/applause-x]`，第一个找到的算数，
//     所以旧皮肤带 `applause` 就用它，不叠在内置掌声前面；D 与 C 档列表里没有 `applause`。
//
// 其余界面音效（菜单点击、check-on、倒数、sectionpass 等）官方不从旧皮肤读（工单第 3 条），这里没有查找名，永远不去问皮肤。
//
// 本模块不碰 Web Audio：查找链与解码缓存是纯逻辑，解码函数、皮肤与换皮肤通知都由调用方注入（`uiSounds.ts` 接浏览器的 `decodeAudioData`），单测可以钉死。

import type { SkinSource } from '../skin/types.ts'
import type { UiSampleId } from './ui/uiSamples.ts'

const APPLAUSE_LOOKUP: readonly string[] = ['applause']

/** 哪些内置样本 id 有皮肤查找名。B / A / S 三档掌声共用 `applause`（`rank >= B`，`S` 档已含 SH、X、XH）。 */
const SKIN_LOOKUPS: Readonly<Partial<Record<UiSampleId, readonly string[]>>> = {
  pauseLoop: ['pause-loop'],
  resultsApplauseB: APPLAUSE_LOOKUP,
  resultsApplauseA: APPLAUSE_LOOKUP,
  resultsApplauseS: APPLAUSE_LOOKUP,
}

/** 这个样本向玩家皮肤问哪些名字（按优先级）；没有查找名返回 `null`。 */
export function uiSkinSampleNames(id: UiSampleId): readonly string[] | null {
  return Object.hasOwn(SKIN_LOOKUPS, id) ? (SKIN_LOOKUPS[id] ?? null) : null
}

/** 皮肤里这个样本的文件（`data:` URI）；皮肤没有，或这个样本本来就不问皮肤，返回 `null`（调用方用内置合成）。 */
export function resolveUiSkinSampleUrl(skin: Pick<SkinSource, 'getSampleUrl'>, id: UiSampleId): string | null {
  const names = uiSkinSampleNames(id)
  return names === null ? null : skin.getSampleUrl(names)
}

/** `data:` URI 的 base64 本体 → 字节（`decodeAudioData` 会 detach 传入的 buffer，所以每次现解一份新的）。 */
export function dataUriToBytes(uri: string): Uint8Array<ArrayBuffer> {
  const comma = uri.indexOf(',')
  const binary = atob(comma >= 0 ? uri.slice(comma + 1) : uri)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export interface UiSkinSampleSourceOptions<B> {
  /** 此刻的皮肤；没有（测试、尚未就绪）返回 `null`。 */
  getSkin(): Pick<SkinSource, 'getSampleUrl'> | null
  /** 把皮肤文件（`data:` URI）解成缓冲；解不出返回 `null`。 */
  decode(url: string): Promise<B | null>
  /** 订阅「换皮肤」，返回取消订阅函数。换皮肤后缓存作废。 */
  onSkinChanged(listener: () => void): () => void
  /** 解码失败的上报（生产里是 `console.error`）。 */
  reportError(message: string, ...detail: unknown[]): void
}

/**
 * 界面音效的皮肤缓冲源。`bufferFor(id)`：
 *   · `null`：皮肤没有这个文件（或这个样本不问皮肤）——调用方立刻用内置合成，同步；
 *   · `Promise`：皮肤有这个文件——解码完成时得到缓冲；解码失败得到 `null`（已上报一次，同一个坏文件不再重试），调用方此时退回内置合成。
 * 官方是 `LoadComponentAsync` 之后再播（`ResultsScreen.cs:301-310`），所以「等解码再起播」与官方一致。
 */
export class UiSkinSampleSource<B> {
  readonly #options: UiSkinSampleSourceOptions<B>
  readonly #decoded = new Map<string, Promise<B | null>>()

  constructor(options: UiSkinSampleSourceOptions<B>) {
    this.#options = options
    options.onSkinChanged(() => this.#decoded.clear())
  }

  bufferFor(id: UiSampleId): Promise<B | null> | null {
    const skin = this.#options.getSkin()
    if (skin === null) return null
    const url = resolveUiSkinSampleUrl(skin, id)
    if (url === null) return null
    let pending = this.#decoded.get(url)
    if (pending === undefined) {
      pending = this.#options.decode(url).then((buffer) => {
        if (buffer === null) this.#options.reportError(`UI sound ${id} from the imported skin failed to decode, falling back to the built-in sample`)
        return buffer
      })
      this.#decoded.set(url, pending)
    }
    return pending
  }
}
