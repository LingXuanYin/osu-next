// 玩家皮肤对界面音效的覆盖：只有官方会从旧皮肤读的两处（暂停层循环底噪、B 及以上的结算掌声）。
// 官方依据：`GameplayMenuOverlay.cs:88`（`SkinnableSound(new SampleInfo("Gameplay/pause-loop"))`）、
// `ResultsScreen.cs:259-301`（tag 2026.1117.0-lazer）（B 及以上时查找名列表把 `applause` 放在 `Results/applause-*` 前面，第一个找到的算数）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ComposedSkin } from '../skin/import/ComposedSkin.ts'
import { LegacySkinLayer } from '../skin/import/LegacySkinLayer.ts'
import { DefaultSkin } from '../skin/DefaultSkin.ts'
import { UI_SAMPLE_IDS, type UiSampleId } from './ui/uiSamples.ts'
import { SkinAwareUiOutput, type SkinVoiceBackend } from './uiSkinOutput.ts'
import type { ResolvedUiSound, UiLoopVoice, UiOneShotVoice, UiSoundOutput } from './ui/uiSoundHub.ts'
import { UiSkinSampleSource, dataUriToBytes, resolveUiSkinSampleUrl, uiSkinSampleNames } from './uiSkinSamples.ts'

function skinWith(names: readonly string[]): ComposedSkin {
  const files = new Map(names.map((name) => [name, new Uint8Array([1, 2, 3, 4])] as const))
  const composed = new ComposedSkin({ base: new DefaultSkin() })
  composed.setUserSkin(new LegacySkinLayer({ files, ini: null, comboColours: null }))
  return composed
}

test('查找名表：只有暂停底噪与 B / A / S 三档掌声有皮肤查找名，其余界面音效一律没有', () => {
  assert.deepEqual(uiSkinSampleNames('pauseLoop'), ['pause-loop'])
  for (const id of ['resultsApplauseB', 'resultsApplauseA', 'resultsApplauseS'] as const) assert.deepEqual(uiSkinSampleNames(id), ['applause'], id)
  // D / C 档官方不查 `applause`（`ResultsScreen.cs:270-272` 只在 `rank >= B` 时插入）。
  assert.equal(uiSkinSampleNames('resultsApplauseD'), null)
  assert.equal(uiSkinSampleNames('resultsApplauseC'), null)
  const withNames = UI_SAMPLE_IDS.filter((id) => uiSkinSampleNames(id) !== null)
  assert.deepEqual([...withNames].sort(), ['pauseLoop', 'resultsApplauseA', 'resultsApplauseB', 'resultsApplauseS'])
})

test('查找链：皮肤有 pause-loop 就用皮肤的（任一受支持扩展名），没有就返回 null（调用方走内置合成）', () => {
  for (const file of ['pause-loop.wav', 'pause-loop.mp3', 'pause-loop.ogg', 'Pause-Loop.OGG']) {
    const url = resolveUiSkinSampleUrl(skinWith([file]), 'pauseLoop')
    assert.ok(url !== null && url.startsWith('data:audio/'), file)
  }
  assert.equal(resolveUiSkinSampleUrl(skinWith(['cursor.png']), 'pauseLoop'), null)
  assert.equal(resolveUiSkinSampleUrl(new ComposedSkin({ base: new DefaultSkin() }), 'pauseLoop'), null, '没导入皮肤：内置默认皮肤没有这个文件')
})

test('查找链：applause 只在 B / A / S 档生效；D / C 档即使皮肤带了 applause 也不用', () => {
  const skin = skinWith(['applause.ogg'])
  for (const id of ['resultsApplauseB', 'resultsApplauseA', 'resultsApplauseS'] as const) assert.ok(resolveUiSkinSampleUrl(skin, id) !== null, id)
  for (const id of ['resultsApplauseD', 'resultsApplauseC'] as const) assert.equal(resolveUiSkinSampleUrl(skin, id), null, id)
  assert.equal(resolveUiSkinSampleUrl(skinWith(['cursor.png']), 'resultsApplauseS'), null)
})

test('查找链：没有查找名的样本（点击、悬停等）永远不去问皮肤，哪怕皮肤里有同名文件', () => {
  const skin = skinWith(['menuclick.wav', 'check-on.wav', 'pause-loop.wav', 'applause.wav'])
  for (const id of UI_SAMPLE_IDS) {
    if (['pauseLoop', 'resultsApplauseB', 'resultsApplauseA', 'resultsApplauseS'].includes(id)) continue
    assert.equal(resolveUiSkinSampleUrl(skin, id), null, id)
  }
})

test('dataUriToBytes：还原 base64 字节', () => {
  assert.deepEqual([...dataUriToBytes('data:audio/wav;base64,AQIDBA==')], [1, 2, 3, 4])
})

function makeSource(skin: ComposedSkin | null) {
  const decoded: string[] = []
  const errors: unknown[][] = []
  let currentSkin = skin
  let listener: (() => void) | null = null
  const source = new UiSkinSampleSource<{ url: string }>({
    getSkin: () => currentSkin,
    decode: async (url) => {
      decoded.push(url)
      return { url }
    },
    onSkinChanged: (l) => {
      listener = l
      return () => {
        listener = null
      }
    },
    reportError: (...args) => errors.push(args),
  })
  return {
    source,
    decoded,
    errors,
    setSkin: (next: ComposedSkin | null) => {
      currentSkin = next
      listener?.()
    },
  }
}

test('UiSkinSampleSource：皮肤没有这个文件（或没有皮肤）时返回 null，不解码', () => {
  const none = makeSource(null)
  assert.equal(none.source.bufferFor('pauseLoop'), null)
  const without = makeSource(skinWith(['cursor.png']))
  assert.equal(without.source.bufferFor('pauseLoop'), null)
  assert.equal(without.source.bufferFor('resultsApplauseS'), null)
  assert.deepEqual([none.decoded, without.decoded], [[], []])
})

test('UiSkinSampleSource：皮肤有文件就解码出缓冲，同一个文件只解码一次', async () => {
  const { source, decoded } = makeSource(skinWith(['pause-loop.wav']))
  const first = source.bufferFor('pauseLoop')
  const second = source.bufferFor('pauseLoop')
  assert.ok(first !== null && second !== null)
  const [a, b] = await Promise.all([first, second])
  assert.ok(a !== null)
  assert.equal(a, b)
  assert.equal(decoded.length, 1)
})

test('UiSkinSampleSource：换皮肤后缓存作废，新皮肤的文件重新解码；换成没有该文件的皮肤则回到 null', async () => {
  const ctx = makeSource(skinWith(['pause-loop.wav']))
  await ctx.source.bufferFor('pauseLoop')
  ctx.setSkin(skinWith(['pause-loop.ogg']))
  await ctx.source.bufferFor('pauseLoop')
  assert.equal(ctx.decoded.length, 2)
  ctx.setSkin(skinWith([]))
  assert.equal(ctx.source.bufferFor('pauseLoop'), null)
})

test('UiSkinSampleSource：解码器返回 null 时报一条错并回到 null', async () => {
  const errors: unknown[][] = []
  const source = new UiSkinSampleSource<object>({
    getSkin: () => skinWith(['pause-loop.wav']),
    decode: async () => null,
    onSkinChanged: () => () => {},
    reportError: (...args) => errors.push(args),
  })
  const pending = source.bufferFor('pauseLoop' satisfies UiSampleId)
  assert.ok(pending !== null)
  assert.equal(await pending, null)
  assert.equal(errors.length, 1)
  assert.match(String(errors[0]![0]), /pauseLoop/)
  // 再取一次：坏文件已经记下，不再解码也不再报错。
  assert.equal(await source.bufferFor('pauseLoop'), null)
  assert.equal(errors.length, 1)
})

// ---- 输出端包装：起播时机 ----

function makeOutput(bufferFor: (id: UiSampleId) => Promise<string | null> | null) {
  const log: string[] = []
  const inner: UiSoundOutput = {
    canPlay: () => true,
    play: (r: ResolvedUiSound): UiOneShotVoice => {
      log.push(`inner.play:${r.sample}`)
      return { stop: () => log.push(`inner.stop:${r.sample}`) }
    },
    startLoop: (sample, volume): UiLoopVoice => {
      log.push(`inner.loop:${sample}:${volume}`)
      return { setVolume: (v) => log.push(`inner.vol:${v}`), stop: () => log.push('inner.loopstop') }
    },
  }
  const backend: SkinVoiceBackend<string> = {
    playBuffer: (r, b) => {
      log.push(`skin.play:${b}:${r.volume}`)
      return { stop: () => log.push(`skin.stop:${b}`) }
    },
    loopBuffer: (b, v) => {
      log.push(`skin.loop:${b}:${v}`)
      return { setVolume: (x) => log.push(`skin.vol:${x}`), stop: () => log.push(`skin.loopstop:${b}`) }
    },
  }
  return { output: new SkinAwareUiOutput<string>(inner, { bufferFor }, backend), log }
}
const request = (sample: UiSampleId, volume = 1): ResolvedUiSound => ({ sample, pitch: 1, volume, pan: 0, delayMs: 0 })

test('输出端包装：皮肤没有文件就同步交给内置输出端', () => {
  const { output, log } = makeOutput(() => null)
  output.play(request('resultsApplauseS'), '')
  output.startLoop('pauseLoop', 0)
  assert.deepEqual(log, ['inner.play:resultsApplauseS', 'inner.loop:pauseLoop:0'])
})

test('输出端包装：皮肤有文件，解码完才起播；解码期间被停就不起播', async () => {
  const gate: Array<(b: string | null) => void> = []
  const { output, log } = makeOutput(() => new Promise((resolve) => gate.push(resolve)))
  const kept = output.play(request('resultsApplauseS', 0.8), '')
  const dropped = output.play(request('resultsApplauseS'), '')
  assert.deepEqual(log, [])
  dropped?.stop()
  gate[0]!('buf')
  gate[1]!('buf')
  await Promise.resolve()
  await Promise.resolve()
  assert.deepEqual(log, ['skin.play:buf:0.8'])
  kept?.stop()
  assert.deepEqual(log, ['skin.play:buf:0.8', 'skin.stop:buf'])
})

test('输出端包装：循环在解码期间记下最新音量，解完按它起播；之后音量与停止都转给皮肤的循环', async () => {
  let resolve!: (b: string | null) => void
  const { output, log } = makeOutput(() => new Promise((r) => (resolve = r)))
  const loop = output.startLoop('pauseLoop', 0)
  loop.setVolume(0.4)
  loop.setVolume(1)
  resolve('buf')
  await Promise.resolve()
  await Promise.resolve()
  assert.deepEqual(log, ['skin.loop:buf:1'])
  loop.setVolume(0.5)
  loop.stop()
  assert.deepEqual(log, ['skin.loop:buf:1', 'skin.vol:0.5', 'skin.loopstop:buf'])
})

test('输出端包装：解码失败（缓冲为 null）退回内置输出端，循环用最新音量', async () => {
  const { output, log } = makeOutput(() => Promise.resolve(null))
  const loop = output.startLoop('pauseLoop', 0)
  loop.setVolume(0.7)
  output.play(request('resultsApplauseB'), '')
  await Promise.resolve()
  await Promise.resolve()
  assert.deepEqual(log, ['inner.loop:pauseLoop:0.7', 'inner.play:resultsApplauseB'])
})
