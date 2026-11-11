/**
 * `timeStretch.ts` 的单测（23c）：变速不变调的时间伸缩，在纯函数接缝上验三件事。
 *  1. 长度：输出时长 = 输入时长 / tempo（谱面时间按 tempo 走，播放器以原速播伸缩后的缓冲）。
 *  2. 不变调：输出的基频与输入相同（票面验收 3 的客观判据：基频在容差内，不用「听起来对」）。
 *  3. 内容的时间位置：输入里 T 处的内容出现在输出的 T / tempo 处，误差有界、均值为零——判定时钟按
 *     「原始位置 = 伸缩后位置 × tempo」换算，这一条是它在音频内容上的前提。
 * 期望值来自时间伸缩的定义与官方参数（序列 30 ms、重叠 4 ms：osu-framework `TrackBass.cs:185-186`；
 * 搜索窗 28 ms：BASS_FX 2.4.12 头文件的默认值），不从实现里读。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { timeStretch } from './timeStretch.ts'

const SR = 48000

function sine(freqHz: number, seconds: number, amp = 0.5): Float32Array {
  const n = Math.round(seconds * SR)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * freqHz * i) / SR)
  return out
}

/** 在 [lo, hi] Hz 里按 0.25 Hz 步进扫 DFT 幅度（单点 DFT），取峰值所在频率。只看信号中段，避开首尾。 */
function peakFrequencyHz(x: Float32Array, lo: number, hi: number): number {
  const start = Math.floor(x.length * 0.25)
  const len = Math.min(Math.floor(x.length * 0.5), SR) // 至多 1 秒：分辨率约 1 Hz，0.25 Hz 步进再细找
  let bestF = lo
  let bestMag = -1
  for (let f = lo; f <= hi; f += 0.25) {
    let re = 0
    let im = 0
    const w = (2 * Math.PI * f) / SR
    for (let i = 0; i < len; i++) {
      const v = x[start + i]!
      re += v * Math.cos(w * i)
      im -= v * Math.sin(w * i)
    }
    const mag = re * re + im * im
    if (mag > bestMag) {
      bestMag = mag
      bestF = f
    }
  }
  return bestF
}

for (const tempo of [1.5, 0.75]) {
  test(`tempo ${tempo}：输出长度 = 输入 / tempo，440 Hz 正弦的基频不变（±1%）`, () => {
    const input = sine(440, 4)
    const [out] = timeStretch([input], SR, tempo)
    assert.equal(out!.length, Math.round(input.length / tempo))
    const f = peakFrequencyHz(out!, 400, 700)
    assert.ok(Math.abs(f - 440) <= 4.4, `基频 ${f} Hz，应在 440 ± 4.4 Hz 内`)
  })
}

/** 1 kHz 正弦，幅度在 `stepsMs` 各处在 0.1 与 0.6 之间来回切换。 */
function amplitudeSteps(stepsMs: readonly number[], seconds: number): Float32Array {
  const n = Math.round(seconds * SR)
  const out = new Float32Array(n)
  let s = 0
  for (let i = 0; i < n; i++) {
    while (s < stepsMs.length && i >= (stepsMs[s]! * SR) / 1000) s++
    out[i] = (s % 2 === 0 ? 0.1 : 0.6) * Math.sin((2 * Math.PI * 1000 * i) / SR)
  }
  return out
}

/** 2 ms 窗的 RMS 越过两档中值（0.1 与 0.6 的正弦 RMS 的中点）的时刻（毫秒），只在 `aroundMs` ± 80 ms 内找，取离它最近的一次。 */
function crossingNearMs(x: Float32Array, aroundMs: number): number | null {
  const win = Math.round(0.002 * SR)
  const threshold = ((0.1 + 0.6) / 2) * Math.SQRT1_2
  const rmsAt = (start: number): number => {
    let sum = 0
    for (let i = 0; i < win; i++) sum += (x[start + i] ?? 0) ** 2
    return Math.sqrt(sum / win)
  }
  const step = Math.round(0.0005 * SR)
  const lo = Math.max(0, Math.round(((aroundMs - 80) * SR) / 1000))
  const hi = Math.min(x.length - win - step, Math.round(((aroundMs + 80) * SR) / 1000))
  let best: number | null = null
  for (let i = lo; i < hi; i += step) {
    if (rmsAt(i) < threshold !== rmsAt(i + step) < threshold) {
      const t = ((i + step + win / 2) * 1000) / SR
      if (best === null || Math.abs(t - aroundMs) < Math.abs(best - aroundMs)) best = t
    }
  }
  return best
}

for (const tempo of [1.5, 0.75, 2, 0.5]) {
  test(`tempo ${tempo}：输入 T 处的内容出现在输出 T / tempo 处，误差不超过官方参数给出的界、不随时间累积`, () => {
    const stepsMs = [700, 1730, 2400, 3650, 4210, 5530, 7020, 8890]
    const [out] = timeStretch([amplitudeSteps(stepsMs, 9.5)], SR, tempo)
    // 界：搜索窗的一半 + 段内位置相对段中点的漂移（hop/2 · |1 − tempo|）+ 交叉淡化长度 + 检测窗 2 ms。
    const { sequenceMs, overlapMs, seekWindowMs } = { sequenceMs: 30, overlapMs: 4, seekWindowMs: 28 }
    const boundMs = seekWindowMs / 2 + ((sequenceMs - overlapMs) / 2) * Math.abs(1 - tempo) + overlapMs + 2
    for (const t of stepsMs) {
      const expected = t / tempo
      const found = crossingNearMs(out!, expected)
      assert.ok(found !== null, `输入 ${t} ms 处的幅度切换在输出 ${expected.toFixed(1)} ms 附近找不到`)
      assert.ok(Math.abs(found - expected) <= boundMs, `输入 ${t} ms → 输出 ${found.toFixed(1)} ms，应为 ${expected.toFixed(1)} ± ${boundMs} ms`)
    }
  })
}
