// 23c：变速不变调的时间伸缩（官方 `AdjustableProperty.Tempo` 那一档）。
//
// 官方的 Tempo 通道是 BASS_FX 的 tempo 流（osu-framework `osu.Framework/Audio/Track/TrackBass.cs:180-189`），算法是 SoundTouch 的
// 时域重叠相加（WSOLA 一类）。本文件按 WSOLA 的公开描述（Verhelst & Roelands 1993）从零写，不读也不搬任何 SoundTouch 代码
// （LGPL，本仓禁止 copyleft）；参数取官方：
//   - 序列长 30 ms、重叠 4 ms、快速搜索：`TrackBass.cs:184-186` 显式设定；
//   - 搜索窗 28 ms：`TrackBass.cs` 没有设，取 BASS_FX 2.4.12 头文件写明的默认值（`BASS_ATTRIB_TEMPO_OPTION_SEEKWINDOW_MS`，28）。
//
// 做法：输出按「序列」一段一段拼。每段输出 `hop = 序列 − 重叠` 个样本，开头 `重叠` 个样本与上一段在输入里的自然延续做线性交叉淡化。
// 每段从输入的名义位置起取，名义位置让这一段的**中点**正好落在「输出位置 × tempo」上，再在 ±搜索窗/2 内找与上一段延续最相似的
// 偏移（归一化互相关），让波形接得上。所以：
//   - 输出时长 = 输入时长 / tempo；
//   - 输出里 t 处的内容来自输入 t × tempo 附近，误差 = 偏移 + (段内位置 − hop/2)·(1 − tempo)，有界（±搜索窗/2 ± hop/2·|1 − tempo|），
//     不累积，段与段之间均值为零——判定时钟据此把伸缩后的播放位置 × tempo 当作原始位置（`AudioClock.useTimeStretchedTrack`）；
//   - 每段内部是输入的原样拷贝，频率不变，所以音高不变。
//
// 快速搜索：先在 4 倍抽取的声道平均上按 4 样本步长粗扫整个搜索窗，再在原采样率上于最佳点 ±3 样本内细找。

/** 官方 tempo 流的参数（毫秒），出处见文件头。 */
export const OFFICIAL_TEMPO_PARAMS = { sequenceMs: 30, overlapMs: 4, seekWindowMs: 28 } as const

/** 粗扫的抽取倍数（也是粗扫步长，单位样本）。 */
const DECIMATION = 4

/**
 * 把多声道 PCM 按 `tempo` 做时间伸缩：输出时长 = 输入 / tempo，音高不变。`tempo` 必须为正；为 1 时原样拷贝。
 * 各声道共用同一组拼接点（相关在声道平均上算），声道之间的相位关系保持不变。
 */
export function timeStretch(channels: readonly Float32Array[], sampleRate: number, tempo: number): Float32Array[] {
  const inLen = channels[0]?.length ?? 0
  const outLen = Math.round(inLen / tempo)
  if (tempo === 1) return channels.map((c) => c.slice())

  const seq = Math.max(2, Math.round((OFFICIAL_TEMPO_PARAMS.sequenceMs * sampleRate) / 1000))
  const overlap = Math.max(DECIMATION, Math.round((OFFICIAL_TEMPO_PARAMS.overlapMs * sampleRate) / 1000))
  const halfSeek = Math.round((OFFICIAL_TEMPO_PARAMS.seekWindowMs * sampleRate) / 2000)
  const hop = seq - overlap
  // 名义位置可越出输入两端（首段 tempo < 1 时为负，末段可超出尾部约一段），补零区再留出搜索窗与相关长度。
  const pad = Math.ceil((halfSeek + 2 * seq) / DECIMATION) * DECIMATION
  const search = new OffsetSearch(channels, inLen, overlap, halfSeek, pad)

  const outs = channels.map(() => new Float32Array(outLen))
  /** 上一段在输入里的自然延续的起点（下一段交叉淡化的淡出源，也是互相关的参照）。 */
  let prevTail = 0
  for (let k = 0; k * hop < outLen; k++) {
    const outStart = k * hop
    const nominal = Math.round((outStart + hop / 2) * tempo - hop / 2)
    const seg = k === 0 ? nominal : nominal + search.bestOffset(prevTail, nominal)
    const n = Math.min(hop, outLen - outStart)
    const fade = k === 0 ? 0 : Math.min(overlap, n)
    for (let ch = 0; ch < channels.length; ch++) {
      const x = channels[ch]!
      const y = outs[ch]!
      for (let i = 0; i < fade; i++) {
        const a = prevTail + i
        const b = seg + i
        const w = i / overlap
        y[outStart + i] = (a >= 0 && a < inLen ? x[a]! : 0) * (1 - w) + (b >= 0 && b < inLen ? x[b]! : 0) * w
      }
      for (let i = fade; i < n; i++) {
        const b = seg + i
        y[outStart + i] = b >= 0 && b < inLen ? x[b]! : 0
      }
    }
    prevTail = seg + hop
  }
  return outs
}

/** 互相关搜索。声道平均与它的抽取版本都两端补零，下标整体右移 `pad`，内层循环不做越界判断。 */
class OffsetSearch {
  readonly #mono: Float32Array
  readonly #dec: Float32Array
  readonly #pad: number
  readonly #len: number
  readonly #halfSeek: number

  constructor(channels: readonly Float32Array[], inLen: number, len: number, halfSeek: number, pad: number) {
    const mono = new Float32Array(inLen + 2 * pad)
    for (const c of channels) for (let i = 0; i < inLen; i++) mono[pad + i]! += c[i]! / channels.length
    const dec = new Float32Array(Math.ceil(mono.length / DECIMATION))
    for (let i = 0; i < dec.length; i++) {
      let s = 0
      for (let j = 0; j < DECIMATION; j++) s += mono[i * DECIMATION + j] ?? 0
      dec[i] = s / DECIMATION
    }
    this.#mono = mono
    this.#dec = dec
    this.#pad = pad
    this.#len = len
    this.#halfSeek = halfSeek
  }

  /** 在 [nominal − halfSeek, nominal + halfSeek] 里找与 `[ref, ref + len)` 归一化互相关最大的起点，返回相对 `nominal` 的偏移。
   *  相关全为 0（静音）时偏移取 0：扫描从 0 向两侧展开，只在严格更大时替换。越出补零区的位置（极长的越界）按静音处理。 */
  bestOffset(ref: number, nominal: number): number {
    const halfSeek = this.#halfSeek
    const pad = this.#pad
    if (ref + pad < 0 || nominal + pad - halfSeek < 0 || ref + pad + this.#len > this.#mono.length || nominal + pad + halfSeek + this.#len > this.#mono.length) return 0
    const dLen = Math.floor(this.#len / DECIMATION)
    const dRef = Math.floor((ref + pad) / DECIMATION)
    const dNominal = Math.floor((nominal + pad) / DECIMATION)
    const dHalf = Math.floor(halfSeek / DECIMATION)
    let best = 0
    let bestScore = score(this.#dec, dRef, dNominal, dLen)
    for (let d = 1; d <= dHalf; d++) {
      const up = score(this.#dec, dRef, dNominal + d, dLen)
      if (up > bestScore) {
        bestScore = up
        best = d * DECIMATION
      }
      const down = score(this.#dec, dRef, dNominal - d, dLen)
      if (down > bestScore) {
        bestScore = down
        best = -d * DECIMATION
      }
    }
    const coarse = best
    best = coarse
    bestScore = score(this.#mono, ref + pad, nominal + pad + coarse, this.#len)
    for (let o = coarse - DECIMATION + 1; o < coarse + DECIMATION; o++) {
      if (o === coarse || o > halfSeek || o < -halfSeek) continue
      const s = score(this.#mono, ref + pad, nominal + pad + o, this.#len)
      if (s > bestScore) {
        bestScore = s
        best = o
      }
    }
    return best
  }
}

/** `x[a ..)` 与 `x[b ..)` 的归一化互相关（按候选段 `b` 的能量归一）。 */
function score(x: Float32Array, a: number, b: number, len: number): number {
  let dot = 0
  let energy = 0
  for (let i = 0; i < len; i++) {
    const v = x[b + i]!
    dot += x[a + i]! * v
    energy += v * v
  }
  return energy > 0 ? dot / Math.sqrt(energy) : 0
}
