// 235：界面音效预合成的 Worker 协议与纯逻辑。`uiSynthWorker.ts`（线程入口）与单测共用这一份：
// 单测里的假 Worker 直接调 `runUiSynthRequest`，跑的和真线程里是同一段代码，只是没有真线程。
// 合成本身仍是 `synthSoundSamples(uiSampleSpec(id))`，参数与输出不变；这里只多了「按 id 逐个算、把采样的 `ArrayBuffer` 交出去」。

import { synthSoundSamples } from '../../skin/audio/wavSynth.ts'
import { uiSampleSpec, type UiSampleId } from './uiSamples.ts'

/** 主线程 → Worker：按序合成这些样本。 */
export interface UiSynthRequest {
  readonly ids: readonly UiSampleId[]
}

/** Worker → 主线程：每个样本一条。成功时 `buffer` 是 16-bit 单声道采样的底层 `ArrayBuffer`（转移，不拷贝）。 */
export type UiSynthResponse = { readonly id: UiSampleId; readonly ok: true; readonly buffer: ArrayBuffer } | { readonly id: UiSampleId; readonly ok: false; readonly error: string }

/** 逐个合成并交出结果；某个样本抛错只让它自己得到 `ok: false`，不拦着后面的。 */
export function runUiSynthRequest(request: UiSynthRequest, post: (response: UiSynthResponse, transfer: ArrayBuffer[]) => void): void {
  for (const id of request.ids) {
    try {
      const buffer = synthSoundSamples(uiSampleSpec(id)).buffer as ArrayBuffer
      post({ id, ok: true, buffer }, [buffer])
    } catch (err) {
      post({ id, ok: false, error: err instanceof Error ? err.message : String(err) }, [])
    }
  }
}
