// 87：重开音效的起播计数探针（16d 与 48m 共用）。
//
// 旧探针把「`AudioBufferSourceNode.start()` 且 buffer 时长落在 (0.17, 0.19) s」都当成重开音效，而 `src/audio/ui/uiSamples.ts` 里有五条 UI 样本
// （dialogPopIn、dialogPopOut、menuLogoDownbeat、wedgePopOut、resultsTopAppear）和重开音效同为 180 ms，它们一起被数进去，读数偶发多 1。
// 现在按身份认：产品只有 `SamplePlayer.playRestartSound()` 一个调用点，音源是玩家皮肤的 `pause-retry-click`，没有时用 `restartSoundFallbackSpec()` 合成的 WAV
// （`synthSoundDataUri`，同一份 spec 恒得同一段字节），经 `decodeAudioData` 解码；UI 样本是 `uiSounds.ts` 直接 `createBuffer` 造的，不经 `decodeAudioData`。
// 所以：包住 `decodeAudioData`，输入字节与重开兜底 WAV 逐字节相等的，把解码出的 `AudioBuffer` 记进 WeakSet；`start()` 时只数 WeakSet 里的 buffer。
// 这两处用例里玩家皮肤没有导入 `pause-retry-click`，重开音效恒走合成兜底；换了皮肤带这个文件时，探针认不出它，计数会是 0，用例会红（不会静默放过）。
//
// 取证用：每次 180 ms 左右、但不是重开音效的起播另记一份（`untaggedShort`），随用例写进 annotation，下次再见到「多 1」时能看到多出来的是什么。
// 产品代码一个字节都不为探针改（16d 头注释）。

import type { Page, TestInfo } from '@playwright/test'
import { restartSoundFallbackSpec } from '../../src/audio/SamplePlayer.ts'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'

export interface RestartProbeWindow {
  __owRestartProbe?: {
    /** 重开音效（身份命中的 buffer）的起播时刻（`performance.now()`）。 */
    restart: number[]
    /** 时长落在 (0.17, 0.19) s、但不是重开音效的起播：时刻、时长、前 64 个采样绝对值之和（指纹）、是否经 `decodeAudioData`。 */
    untaggedShort: Array<{ t: number; duration: number; fingerprint: number; decoded: boolean }>
  }
}

/** 重开兜底音效的 WAV 字节（`data:audio/wav;base64,…` 解出来），与产品 `restartSoundFallbackUrl()` 同一份 spec。 */
export function restartSoundFallbackBytes(): number[] {
  const uri = synthSoundDataUri(restartSoundFallbackSpec())
  const comma = uri.indexOf(',')
  return [...Buffer.from(uri.slice(comma + 1), 'base64')]
}

/** 页内安装函数（会被序列化进浏览器，不能引用外部标识符）。`wav` 是重开兜底 WAV 的字节。 */
function installInPage(wav: number[]): void {
  const w = window as unknown as RestartProbeWindow
  const probe = { restart: [] as number[], untaggedShort: [] as Array<{ t: number; duration: number; fingerprint: number; decoded: boolean }> }
  w.__owRestartProbe = probe
  const restartBuffers = new WeakSet<AudioBuffer>()
  const decodedBuffers = new WeakSet<AudioBuffer>()
  const reference = new Uint8Array(wav)
  const same = (data: ArrayBuffer): boolean => {
    if (data.byteLength !== reference.length) return false
    const view = new Uint8Array(data)
    for (let i = 0; i < reference.length; i++) if (view[i] !== reference[i]) return false
    return true
  }
  const proto = BaseAudioContext.prototype as unknown as { decodeAudioData: (...args: unknown[]) => Promise<AudioBuffer> }
  const originalDecode = proto.decodeAudioData
  proto.decodeAudioData = function (this: BaseAudioContext, ...args: unknown[]): Promise<AudioBuffer> {
    // 先比字节：`decodeAudioData` 会让传入的 ArrayBuffer 失效（detached）。只包 Promise 形式（产品用的是它）；回调形式原样放行。
    const input = args[0]
    const isRestart = input instanceof ArrayBuffer && same(input)
    const result = originalDecode.apply(this, args)
    if (typeof args[1] === 'function' || !(result instanceof Promise)) return result
    return result.then((buffer) => {
      decodedBuffers.add(buffer)
      if (isRestart) restartBuffers.add(buffer)
      return buffer
    })
  }
  const originalStart = AudioBufferSourceNode.prototype.start
  AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...args: Parameters<AudioBufferSourceNode['start']>): void {
    const buffer = this.buffer
    if (buffer) {
      if (restartBuffers.has(buffer)) probe.restart.push(performance.now())
      else if (buffer.duration > 0.17 && buffer.duration < 0.19) {
        const head = buffer.getChannelData(0).subarray(0, 64)
        let fingerprint = 0
        for (const v of head) fingerprint += Math.abs(v)
        probe.untaggedShort.push({ t: performance.now(), duration: buffer.duration, fingerprint: Math.round(fingerprint * 1000) / 1000, decoded: decodedBuffers.has(buffer) })
      }
    }
    originalStart.apply(this, args)
  }
}

/** `page.addInitScript` 的封装：每次导航之前装上探针。 */
export async function installRestartSoundProbe(page: Page): Promise<void> {
  await page.addInitScript(installInPage, restartSoundFallbackBytes())
}

/** 到现在为止重开音效起播的次数；探针没装 = -1。 */
export async function restartSoundCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as RestartProbeWindow).__owRestartProbe?.restart.length ?? -1)
}

/** 取证：时长约 180 ms、但不是重开音效的起播（UI 样本）。 */
export async function untaggedShortStarts(page: Page): Promise<NonNullable<RestartProbeWindow['__owRestartProbe']>['untaggedShort']> {
  return page.evaluate(() => [...((window as unknown as RestartProbeWindow).__owRestartProbe?.untaggedShort ?? [])])
}

/** 把「混进来的 180 ms UI 起播」写进 annotation（用例收尾处调用）。 */
export async function noteUntaggedShortStarts(page: Page, info: TestInfo): Promise<void> {
  const rows = await untaggedShortStarts(page).catch(() => [])
  info.annotations.push({ type: 'restart-probe-untagged-short', description: `n=${rows.length} ${JSON.stringify(rows.map((r) => ({ t: Math.round(r.t), fp: r.fingerprint, decoded: r.decoded })))}` })
}
