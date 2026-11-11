// 37c（D177）：故事板采样在加载期解码（`StoryboardSamplePlayer.warm`）。
// 官方依据：采样随故事板一起加载（`StoryboardSample.cs` + `DrawableStoryboardSample.cs` 的 `[BackgroundDependencyLoadable]` 取样），
// 所以第一次 `Play()` 同步响；这里的 `trigger()` 原先才开始解码，首个采样要等解码回来才响。
// 接缝：`warm(triggers)` 返回的 Promise 兑现时，每个不同路径都已解码完成（`decodeAudioData` 已经 resolve），之后 `trigger()` 不再解码。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { BeatmapArchive } from '../beatmap/osz.ts'
import { StoryboardSamplePlayer, type StoryboardSampleTrigger } from './audio.ts'

function makeArchive(names: string[]): BeatmapArchive {
  const files = new Map<string, Uint8Array>()
  for (const n of names) files.set(n, new Uint8Array([1, 2, 3, 4]))
  return { files, difficulties: new Map() }
}

interface FakeContext {
  context: AudioContext
  started: string[]
  decodeCalls: number
  decodeDone: number
}

/** `decodeAudioData` 在宏任务之后才兑现；字节全是 1,2,3,4 时按调用顺序给 buffer，字节首位为 9 的当作损坏文件拒绝。 */
function makeContext(): FakeContext {
  const fake: FakeContext = { context: null as unknown as AudioContext, started: [], decodeCalls: 0, decodeDone: 0 }
  const ctx = {
    decodeAudioData(data: ArrayBuffer): Promise<AudioBuffer> {
      fake.decodeCalls++
      const first = new Uint8Array(data)[0]
      return new Promise((resolve, reject) => {
        setTimeout(() => {
          fake.decodeDone++
          if (first === 9) reject(new Error('EncodingError'))
          else resolve({ duration: 1 } as AudioBuffer)
        }, 5)
      })
    },
    createBufferSource() {
      const listeners: Record<string, () => void> = {}
      return {
        buffer: null,
        connect() {},
        addEventListener(name: string, cb: () => void) {
          listeners[name] = cb
        },
        start() {
          fake.started.push('start')
        },
        stop() {},
      }
    },
    createGain() {
      return { gain: { value: 1 }, connect() {}, disconnect() {} }
    },
  }
  fake.context = ctx as unknown as AudioContext
  return fake
}

const destination = {} as AudioNode

function trig(path: string, time = 0): StoryboardSampleTrigger {
  return { time, path, volume: 100 }
}

test('warm: 兑现时每个不同路径都已解码完成，重复路径只解一次', async () => {
  const fake = makeContext()
  const player = new StoryboardSamplePlayer(fake.context, destination)
  player.setArchive(makeArchive(['a.wav', 'b.wav']))
  await player.warm([trig('a.wav', 100), trig('b.wav', 200), trig('a.wav', 300)])
  assert.equal(fake.decodeCalls, 2)
  assert.equal(fake.decodeDone, 2, '兑现时两次解码都已完成')
})

test('warm 之后 trigger 不再解码，且同步（下一个微任务内）就起播', async () => {
  const fake = makeContext()
  const player = new StoryboardSamplePlayer(fake.context, destination)
  player.setArchive(makeArchive(['a.wav']))
  await player.warm([trig('a.wav')])
  const callsAfterWarm = fake.decodeCalls
  player.trigger([trig('a.wav')])
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(fake.decodeCalls, callsAfterWarm, 'trigger 复用解码缓存')
  assert.equal(fake.started.length, 1, '不必等任何宏任务，微任务内就起播')
})

test('warm 从不拒绝：损坏的与缺失的文件跳过并留一条告警，其余照常解码', async () => {
  const fake = makeContext()
  const player = new StoryboardSamplePlayer(fake.context, destination)
  const archive = makeArchive(['ok.wav'])
  archive.files.set('bad.wav', new Uint8Array([9, 9, 9]))
  player.setArchive(archive)
  const warnings: unknown[][] = []
  const original = console.warn
  console.warn = (...args: unknown[]): void => {
    warnings.push(args)
  }
  try {
    await player.warm([trig('ok.wav'), trig('bad.wav'), trig('missing.wav')])
  } finally {
    console.warn = original
  }
  assert.equal(fake.decodeDone, 2, 'ok 与 bad 都走到了解码，missing 没有字节不解码')
  assert.equal(warnings.length, 1, '一条汇总告警')
  assert.match(String(warnings[0][0]), /bad\.wav/)
  assert.match(String(warnings[0][0]), /missing\.wav/)
})

test('warm: 没有归档或没有触发时直接兑现', async () => {
  const fake = makeContext()
  const player = new StoryboardSamplePlayer(fake.context, destination)
  await player.warm([trig('a.wav')])
  await player.warm([])
  assert.equal(fake.decodeCalls, 0)
})
