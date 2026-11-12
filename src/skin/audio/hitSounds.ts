// 合成打击音音色库。官方真实采样在 `ppy.osu.Game.Resources` 里，既不能照搬文件也不能"听音临摹"
// （CLAUDE.md 版权判据：资源包内容一律不可抄）——这里是一套完全原创的音色设计，下面逐类说明
// 频率/波形/包络选取的听感依据。
//
// 命名沿用 .osu 谱面/皮肤格式本身公开的 12 元打击音矩阵：`{normal,soft,drum} × {hitnormal,
// hitwhistle,hitfinish,hitclap}`——这是文件格式规范的一部分（`src/beatmap/parser.ts` 的
// `SampleBankName`/`SOUND_WHISTLE` 等常量就是同一份规范），不是 ppy 资源包内部的贴图/着色器字符串，
// 按版权判据可以使用。
//
// ============================================================
// 音色设计依据
// ============================================================
// **音色组（sampleSet）先决定整体音高与力度**，四种打击类型（hitSound）在此基础上叠加各自的
// 波形/包络：
//   - normal：基准组，不做频移，音量给满（1.0 相对权重）。
//   - soft：官方语义是"更轻更闷"的备选组——这里把基频整体下移 25%（`PITCH = 0.75`）模拟音色
//     发闷，音量降到 0.6，让它在密集音符里明显比 normal 安静。
//   - drum：taiko 主用音色组，追求更"鼓"、更有攻击力的质感——基频下移 45%（`PITCH = 0.55`，
//     比 soft 更低）、起音时间比 normal 更短（`attackMs=1.5` vs 默认 3），换取更硬朗的鼓点手感，
//     音量给到 0.85（比 normal 略低，比 soft 更响）。
//
// **打击类型决定波形结构**（这一层不随音色组变化，只有频率/音量按上面的 PITCH/VOLUME 缩放）：
//   - hitnormal：短促正弦"点击"，基频 900Hz、时长 65ms、指数衰减速率 6（很快衰减）——单一正弦波
//     是最基础、听感最"干净"的打击音，作为四种类型里最高频出现的一种（几乎每个物件都会响），
//     刻意不加任何噪声层以免密集播放时糊成一片白噪声。
//   - hitwhistle：三角波的瞬时频率从 1200Hz 线性上滑到 1700Hz、时长 140ms、衰减速率 3.5——上扬的音高滑移
//     是合成"哨声"最基础的技巧（真实哨声的空气动力学振荡本就带一定的音高游移感），三角波比正弦波
//     多一点谐波、更"尖"，与 hitnormal 的纯正弦形成音色对比，便于耳朵区分。
//   - hitfinish：双层混音——140Hz 正弦"低音"（weight 0.7）+ 经一阶低通滤波（`noiseFilter=0.55`）
//     的噪声层（weight 0.5）模拟"框体共振"的短促噪声分量，时长 220ms、衰减速率 2.2（四种类型里
//     最慢，拖尾最长）——用于强调乐句结尾/重音，需要比其它三种更"重"、更有余韵。
//   - hitclap：单层噪声，经较强低通滤波（`noiseFilter=0.5`）避免全频白噪声的刺耳高频，起音比
//     hitnormal 稍慢（`attackMs=4`，模拟手掌拍击不是瞬时冲击而是有一点点"肉感"的短暂上升沿），
//     时长 90ms、衰减速率 4.5——纯噪声无音高分量，跟其余三种"以音高为主"的类型明确区分。
//
// 滑条/转盘的持续性音效（sliderslide、slidertick、spinnerspin、spinnerbonus）沿用同一套设计
// 语言（波形 + 包络），不单独另起一套音色体系。

import { synthSoundDataUri, type SoundSpec } from './wavSynth.ts'

type SampleSet = 'normal' | 'soft' | 'drum'
type HitType = 'hitnormal' | 'hitwhistle' | 'hitfinish' | 'hitclap'

const SAMPLE_SET_TUNING: Record<SampleSet, { pitch: number; volume: number; attackMs?: number }> = {
  normal: { pitch: 1, volume: 1 },
  soft: { pitch: 0.75, volume: 0.6 },
  drum: { pitch: 0.55, volume: 0.85, attackMs: 1.5 },
}

function hitSoundSpec(type: HitType, tuning: (typeof SAMPLE_SET_TUNING)['normal']): SoundSpec {
  const p = tuning.pitch
  switch (type) {
    case 'hitnormal':
      return {
        durationMs: 65,
        decayRate: 6,
        attackMs: tuning.attackMs,
        volume: tuning.volume,
        layers: [{ waveform: 'sine', freqHz: 900 * p, weight: 1 }],
      }
    case 'hitwhistle':
      return {
        durationMs: 140,
        decayRate: 3.5,
        attackMs: tuning.attackMs,
        volume: tuning.volume * 0.8,
        layers: [{ waveform: 'triangle', freqHz: 1200 * p, sweepToHz: 1700 * p, weight: 1 }],
      }
    case 'hitfinish':
      return {
        durationMs: 220,
        decayRate: 2.2,
        attackMs: tuning.attackMs,
        volume: tuning.volume,
        layers: [
          { waveform: 'sine', freqHz: 140 * p, weight: 0.7 },
          { waveform: 'noise', weight: 0.5, noiseFilter: 0.55 },
        ],
      }
    case 'hitclap':
      return {
        durationMs: 90,
        decayRate: 4.5,
        attackMs: tuning.attackMs ?? 4,
        volume: tuning.volume * 0.75,
        layers: [{ waveform: 'noise', weight: 1, noiseFilter: 0.5 }],
      }
  }
}

const EXTRA_SPECS: Record<string, SoundSpec> = {
  // 滑条循环音（沿路径持续播放）：低音量、中等音高的正弦，避免在整段滑条时长内持续轰炸耳朵。
  'normal-sliderslide': { durationMs: 300, decayRate: 0.5, volume: 0.25, layers: [{ waveform: 'sine', freqHz: 300, weight: 1 }] },
  'soft-sliderslide': { durationMs: 300, decayRate: 0.5, volume: 0.16, layers: [{ waveform: 'sine', freqHz: 225, weight: 1 }] },
  'drum-sliderslide': { durationMs: 300, decayRate: 0.5, volume: 0.22, layers: [{ waveform: 'sine', freqHz: 165, weight: 1 }] },
  // 滑条节点音：极短的高频正弦"哒"声，密集出现，时长必须很短才不会互相糊在一起。
  'normal-slidertick': { durationMs: 30, decayRate: 8, volume: 0.5, layers: [{ waveform: 'sine', freqHz: 1800, weight: 1 }] },
  'soft-slidertick': { durationMs: 30, decayRate: 8, volume: 0.32, layers: [{ waveform: 'sine', freqHz: 1350, weight: 1 }] },
  'drum-slidertick': { durationMs: 30, decayRate: 8, volume: 0.45, layers: [{ waveform: 'sine', freqHz: 990, weight: 1 }] },
  // 28b-fix 号：滑条 whistle 加成循环音（`HitObject.CreateSlidingSamples()` 的第二条,
  // `Slider.cs`/`HitObject.cs:205-217`——只在物件带 hitwhistle 加成时才会响,与 sliderslide
  // 同时叠放）。沿用 hitwhistle 的三角波"上扬"音色家族但压低音量、缩短扫频跨度，避免长时间循环
  // 时听感过于刺耳（一次性 hitwhistle 只响 140ms，这里要在整段滑条时长内反复循环）。
  'normal-sliderwhistle': { durationMs: 300, decayRate: 0.5, volume: 0.18, layers: [{ waveform: 'triangle', freqHz: 900, sweepToHz: 1050, weight: 1 }] },
  'soft-sliderwhistle': { durationMs: 300, decayRate: 0.5, volume: 0.12, layers: [{ waveform: 'triangle', freqHz: 675, sweepToHz: 787, weight: 1 }] },
  'drum-sliderwhistle': { durationMs: 300, decayRate: 0.5, volume: 0.16, layers: [{ waveform: 'triangle', freqHz: 495, sweepToHz: 577, weight: 1 }] },
  // 转盘旋转音：持续、音高随转速由渲染层（`SpinnerFrequencyModulate`）间接控制播放速率，
  // 这里只给出基准音色——上扬的正弦滑移暗示"转起来了"的加速感。
  spinnerspin: { durationMs: 300, decayRate: 0.3, volume: 0.3, layers: [{ waveform: 'sine', freqHz: 500, sweepToHz: 700, weight: 1 }] },
  // 转盘达到/超过满分时的加成音：短促、明亮的三角波，跟 hitwhistle 的音色家族呼应但更短更亮，
  // 传达"奖励"的听感。
  spinnerbonus: { durationMs: 150, decayRate: 4, volume: 0.65, layers: [{ waveform: 'triangle', freqHz: 1100, weight: 1 }] },
  'spinnerbonus-max': { durationMs: 180, decayRate: 3.5, volume: 0.75, layers: [{ waveform: 'triangle', freqHz: 1400, weight: 1 }] },
  // 28b-fix 号：catch 接住香蕉——官方用 `BananaHitSampleInfo` 固定覆写 `LookupNames` 成两个指向
  // `ppy.osu.Game.Resources` 内部资源的字符串（`Gameplay/metronomelow`/`Gameplay/catch-banana`），
  // 按 CLAUDE.md 版权判据不可抄（`docs/FORMATS.md` 逐条核对自官方公开 skinning wiki 的可覆盖
  // 打击音清单里没有这两个名字，不是"格式本身公开约定的文件名"）——`catch-banana-hit` 是本模块
  // 原创的内部逻辑名（`src/modes/catch/convert.ts` `BANANA_LOOKUP_NAME`），配一个短促、轻快、
  // 略带"叮"感的三角波+高频正弦混音，呼应"捡到彩蛋道具"的听感,与四大打击类型的音色都不同便于
  // 耳朵区分；实际播放音高还会被 `DrawableBanana.cs:78-82` 的 `0.77+BananaIndex*0.006` 逐个
  // 变调（`SamplePlayer.playbackRate`），这里给出的是变调前的基准音色。
  'catch-banana-hit': {
    durationMs: 110,
    decayRate: 5,
    volume: 0.55,
    layers: [
      { waveform: 'triangle', freqHz: 1500, weight: 0.6 },
      { waveform: 'sine', freqHz: 2400, weight: 0.4 },
    ],
  },
}

const HIT_NAME_RE = /^(normal|soft|drum)-(hitnormal|hitwhistle|hitfinish|hitclap)$/

/** 单个候选采样名 → `SoundSpec`，找不到已知模式时返回 `null`（未知名字，交给调用方当"没有这个
 *  音效"处理，不是错误）。导出给测试：逐层核对声明（扫频、噪声），而不只看合成出来的字节。 */
export function specFor(name: string): SoundSpec | null {
  // 候选名里有谱面自带的采样文件名（用户数据），`EXTRA_SPECS[name]` 不能落到 `Object.prototype` 的成员上。
  if (Object.hasOwn(EXTRA_SPECS, name)) return EXTRA_SPECS[name]!
  const match = HIT_NAME_RE.exec(name)
  if (!match) return null
  const [, set, type] = match
  return hitSoundSpec(type as HitType, SAMPLE_SET_TUNING[set as SampleSet])
}

/** 每个候选名各自独立合成、缓存（同一个名字重复请求返回同一个 data URI 字符串，不重复算 PCM）。 */
const cache = new Map<string, string | null>()

export function resolveSampleUrl(name: string): string | null {
  const cached = cache.get(name)
  if (cached !== undefined) return cached
  const spec = specFor(name)
  const url = spec ? synthSoundDataUri(spec) : null
  cache.set(name, url)
  return url
}

/** 已知的全部采样名，供测试穷举覆盖。 */
export const KNOWN_SAMPLE_NAMES: readonly string[] = Object.freeze([
  ...(['normal', 'soft', 'drum'] as const).flatMap((set) =>
    (['hitnormal', 'hitwhistle', 'hitfinish', 'hitclap'] as const).map((type) => `${set}-${type}`),
  ),
  ...Object.keys(EXTRA_SPECS),
])
