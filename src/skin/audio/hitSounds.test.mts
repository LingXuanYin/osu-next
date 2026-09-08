import { test } from 'node:test'
import assert from 'node:assert/strict'
import { KNOWN_SAMPLE_NAMES, resolveSampleUrl } from './hitSounds.ts'
import { decodeWavDataUri } from './wavSynth.ts'

test('12 元打击音矩阵（{normal,soft,drum} × {hitnormal,hitwhistle,hitfinish,hitclap}）全部可解析', () => {
  for (const set of ['normal', 'soft', 'drum']) {
    for (const type of ['hitnormal', 'hitwhistle', 'hitfinish', 'hitclap']) {
      const url = resolveSampleUrl(`${set}-${type}`)
      assert.ok(url, `${set}-${type} 应该能解析出一个音效`)
      assert.ok(url!.startsWith('data:audio/wav;base64,'))
    }
  }
})

test('KNOWN_SAMPLE_NAMES 列出的每个名字都真的能被 resolveSampleUrl 解析（穷举一致性）', () => {
  for (const name of KNOWN_SAMPLE_NAMES) {
    assert.ok(resolveSampleUrl(name), `${name} 在 KNOWN_SAMPLE_NAMES 里但解析不出音效`)
  }
})

test('未知采样名返回 null（不是错误，也不是抛异常）', () => {
  assert.equal(resolveSampleUrl('menuclick'), null)
  assert.equal(resolveSampleUrl('applause'), null)
  assert.equal(resolveSampleUrl(''), null)
})

test('soft 组比 normal 组安静（音量设计依据：soft 语义是更轻更闷）', () => {
  const normal = decodeWavDataUri(resolveSampleUrl('normal-hitnormal')!)
  const soft = decodeWavDataUri(resolveSampleUrl('soft-hitnormal')!)
  const peak = (s: Int16Array) => Math.max(...[...s].map(Math.abs))
  assert.ok(peak(soft.samples) < peak(normal.samples), 'soft-hitnormal 峰值应低于 normal-hitnormal')
})

test('drum 组音高比 normal 组更低（音量设计依据：drum 组基频整体下移营造鼓感）', () => {
  const countZeroCrossings = (s: Int16Array) => {
    let n = 0
    for (let i = 1; i < s.length; i++) if (s[i - 1] < 0 && s[i] >= 0) n++
    return n
  }
  const normal = decodeWavDataUri(resolveSampleUrl('normal-hitnormal')!)
  const drum = decodeWavDataUri(resolveSampleUrl('drum-hitnormal')!)
  // 同样时长下，基频越低，波形完成的整周期数越少 → 零交叉次数越少。
  assert.ok(countZeroCrossings(drum.samples) < countZeroCrossings(normal.samples))
})

test('hitwhistle 比 hitnormal 时长更长（设计依据：滑移上扬需要足够时长才能听出音高变化）', () => {
  const normal = decodeWavDataUri(resolveSampleUrl('normal-hitnormal')!)
  const whistle = decodeWavDataUri(resolveSampleUrl('normal-hitwhistle')!)
  assert.ok(whistle.samples.length > normal.samples.length)
})

test('hitclap 是纯噪声（无稳定音高）：零交叉间隔应该比 hitnormal 的正弦波不规则得多', () => {
  const gaps = (s: Int16Array) => {
    const crossings: number[] = []
    for (let i = 1; i < s.length; i++) if (s[i - 1] < 0 && s[i] >= 0) crossings.push(i)
    const out: number[] = []
    for (let i = 1; i < crossings.length; i++) out.push(crossings[i] - crossings[i - 1])
    return out
  }
  const stddev = (arr: number[]) => {
    if (arr.length === 0) return 0
    const mean = arr.reduce((a, b) => a + b, 0) / arr.length
    return Math.sqrt(arr.reduce((a, b) => a + (b - mean) ** 2, 0) / arr.length) / (mean || 1)
  }
  const normal = decodeWavDataUri(resolveSampleUrl('normal-hitnormal')!)
  const clap = decodeWavDataUri(resolveSampleUrl('normal-hitclap')!)
  assert.ok(stddev(gaps(clap.samples)) > stddev(gaps(normal.samples)) * 1.5)
})

test('相同名字重复解析返回同一个 data URI 字符串（内部缓存生效，未知名字每次都判定一致返回 null）', () => {
  const a = resolveSampleUrl('normal-hitnormal')
  const b = resolveSampleUrl('normal-hitnormal')
  assert.equal(a, b)
  assert.equal(resolveSampleUrl('does-not-exist'), null)
  assert.equal(resolveSampleUrl('does-not-exist'), null)
})
