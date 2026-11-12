import { test } from 'node:test'
import assert from 'node:assert/strict'
import { KNOWN_SAMPLE_NAMES, resolveSampleUrl, specFor } from './hitSounds.ts'
import { decodeWavDataUri, synthSoundDataUri, zeroCrossingHz, zeroCrossingToleranceHz, type SoundSpec } from './wavSynth.ts'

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

// 51 R2（P3-51）：谱面 `.osu` 里的自定义采样文件名现在也作为候选名走到这里；它是用户数据，不能撞上 `Object.prototype` 的成员。
test('Object.prototype 上的成员名（constructor、toString、__proto__）不是采样名：解析为 null，不抛', () => {
  for (const name of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) {
    assert.equal(specFor(name), null, name)
    assert.equal(resolveSampleUrl(name), null, name)
  }
})

// ---------------------------------------------------------------------
// 28d：扫频的过零率读数、噪声的确定性（逐个 KNOWN_SAMPLE_NAMES 核对声明，不只看合成出来的字节）
// ---------------------------------------------------------------------

// 量法：窗口 W = 20 ms（882 个采样，端点取在采样点上）。每个带 sweepToHz 的层单独合成（去掉同音的其它层），
// 测头段 [0, W]、中段 [D/2 − W/2, D/2 + W/2]、尾段 [D − W, D]。头段与尾段是端点窗口：线性扫频在窗口内的平均频率
// 偏离端点 |Δf|·(W/2)/D，这一项计入容差；中段窗口对称，平均频率恰为 (f0 + f1)/2，不计。单层音上线的字节与单独合成
// 的这一层逐字相同（下面有断言），所以量的就是上线的音。
test('KNOWN_SAMPLE_NAMES 中每一个带 sweepToHz 的层：头段与尾段的过零率读数落在声明的起点与终点附近，中段落在中点附近', () => {
  const W = 20
  let swept = 0
  for (const name of KNOWN_SAMPLE_NAMES) {
    const spec = specFor(name)!
    for (const layer of spec.layers) {
      if (layer.sweepToHz === undefined) continue
      swept++
      const f0 = layer.freqHz ?? 440
      const f1 = layer.sweepToHz
      const D = spec.durationMs
      const alone: SoundSpec = { ...spec, layers: [layer] }
      if (spec.layers.length === 1) {
        assert.equal(synthSoundDataUri(alone), resolveSampleUrl(name), `${name} 是单层音，单独合成的字节应与上线的相同`)
      }
      const { samples, sampleRate } = decodeWavDataUri(synthSoundDataUri(alone))
      const head = zeroCrossingHz(samples, sampleRate, 0, W)
      const mid = zeroCrossingHz(samples, sampleRate, D / 2 - W / 2, D / 2 + W / 2)
      const tail = zeroCrossingHz(samples, sampleRate, D - W, D)
      const maxHz = Math.max(f0, f1)
      const tolEnd = zeroCrossingToleranceHz(W, sampleRate, maxHz, (Math.abs(f1 - f0) * (W / 2)) / D)
      const tolMid = zeroCrossingToleranceHz(W, sampleRate, maxHz)
      assert.ok(Math.abs(head - f0) <= tolEnd, `${name} 头段 ${head.toFixed(1)} Hz 应在 ${f0} ± ${tolEnd.toFixed(1)} Hz 内`)
      assert.ok(
        Math.abs(mid - (f0 + f1) / 2) <= tolMid,
        `${name} 中段 ${mid.toFixed(1)} Hz 应在 ${((f0 + f1) / 2).toFixed(1)} ± ${tolMid.toFixed(1)} Hz 内`,
      )
      assert.ok(Math.abs(tail - f1) <= tolEnd, `${name} 尾段 ${tail.toFixed(1)} Hz 应在 ${f1} ± ${tolEnd.toFixed(1)} Hz 内`)
    }
  }
  // 下限是防止空跑：3 组 hitwhistle、3 组 sliderwhistle、spinnerspin 共 7 个带扫频的层。
  assert.ok(swept >= 7, `带 sweepToHz 的层应至少有 7 个，实际 ${swept}`)
})

test('KNOWN_SAMPLE_NAMES 中每一个含噪声层的音：两次直接合成字节相同（不走 resolveSampleUrl，它的缓存会把差异藏起来）', () => {
  let noisy = 0
  for (const name of KNOWN_SAMPLE_NAMES) {
    const spec = specFor(name)!
    if (!spec.layers.some((layer) => layer.waveform === 'noise')) continue
    noisy++
    assert.equal(synthSoundDataUri(spec), synthSoundDataUri(spec), `${name} 两次合成的字节不同`)
  }
  // 下限是防止空跑：hitfinish 与 hitclap 各 3 组。
  assert.ok(noisy >= 6, `含噪声层的音应至少有 6 个，实际 ${noisy}`)
})
