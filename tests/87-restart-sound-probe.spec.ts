// 87：重开音效探针（`tests/helpers/restartSoundProbe.ts`）的自测。
//
// 探针按样本身份认重开音效（解码自重开兜底 WAV 的 buffer），不按 180 ms 时长认。这里在页内手动起播，证明两件事：
//   ① 起播一个 180 ms 的非重开 buffer（造得与 `uiSamples.ts` 的 dialogPopIn 同款：`createBuffer` 直接造的 180 ms 单声道）计数不增加，只进「混进来的 180 ms」取证表；
//   ② 解码重开兜底 WAV 字节再起播，计数 +1；同一份字节解码起播两次 = +2（探针数的是起播次数，不是去重后的样本）。
// 旧探针（按 0.17–0.19 s 时长）在 ① 里会 +1，这是它偶发读到 2 的来由。

import { expect, test } from '@playwright/test'
import { installRestartSoundProbe, restartSoundCount, restartSoundFallbackBytes, untaggedShortStarts } from './helpers/restartSoundProbe'
import { collectPageErrors } from './helpers/pageErrors'

test('87 重开音效探针：180 ms 的非重开 buffer 不计数；重开兜底 WAV 解码后起播计数 +1', async ({ page }) => {
  const errors = collectPageErrors(page)
  await installRestartSoundProbe(page)
  await page.goto('/')
  expect(await restartSoundCount(page), '前提：探针装上了，起点是 0').toBe(0)

  // ① 页内造一个 180 ms 的非重开 buffer 起播（旧探针按时长会数它）。
  await page.evaluate(() => {
    // 对照：旧判据（时长落在 (0.17, 0.19) s）装在新探针外面，同一次起播它会数到 1。
    const w = window as unknown as { __ow87OldStyle?: number }
    w.__ow87OldStyle = 0
    const wrapped = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...args: Parameters<AudioBufferSourceNode['start']>): void {
      const duration = this.buffer?.duration ?? 0
      if (duration > 0.17 && duration < 0.19) w.__ow87OldStyle! += 1
      wrapped.apply(this, args)
    }
    const ctx = new AudioContext()
    const buffer = ctx.createBuffer(1, Math.round(0.18 * ctx.sampleRate), ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.sin((2 * Math.PI * 260 * i) / ctx.sampleRate) * 0.4
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.connect(ctx.destination)
    source.start()
  })
  expect(await page.evaluate(() => (window as unknown as { __ow87OldStyle?: number }).__ow87OldStyle), '对照：旧的按时长判据把它数成了 1（这就是「读数多 1」）').toBe(1)
  expect(await restartSoundCount(page), '180 ms 的非重开 buffer：计数不增加').toBe(0)
  const untagged = await untaggedShortStarts(page)
  expect(untagged, '它只进「混进来的 180 ms」取证表').toHaveLength(1)
  expect(untagged[0]!.decoded, '它不是经 decodeAudioData 来的').toBe(false)

  // ② 解码重开兜底 WAV 字节再起播。
  const wav = restartSoundFallbackBytes()
  await page.evaluate(async (bytes) => {
    const ctx = new AudioContext()
    const play = async (): Promise<void> => {
      const buffer = await ctx.decodeAudioData(new Uint8Array(bytes).buffer)
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.connect(ctx.destination)
      source.start()
    }
    await play()
  }, wav)
  expect(await restartSoundCount(page), '重开兜底 WAV 解码起播：+1').toBe(1)

  // 解码自别的 180 ms WAV（字节不同）不算：改一个字节（数据区），仍是合法 WAV。
  await page.evaluate(async (bytes) => {
    const ctx = new AudioContext()
    const copy = new Uint8Array(bytes)
    copy[copy.length - 1] = copy[copy.length - 1]! ^ 0x01
    const buffer = await ctx.decodeAudioData(copy.buffer)
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.connect(ctx.destination)
    source.start()
  }, wav)
  expect(await restartSoundCount(page), '字节不同的 180 ms WAV 不算重开音效').toBe(1)
  expect(await untaggedShortStarts(page), '它也进取证表，且标记为经 decodeAudioData 来的').toHaveLength(2)
  expect(errors).toEqual([])
})
