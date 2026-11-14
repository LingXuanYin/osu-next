// 16c 号票 S3：起播时刻的端到端——官方 `MasterGameplayClockContainer.findEarliestStartTime`（`pinned-b11b274d`，`:79-100`）
// 与各模式 `GameplayStartTime`（`DrawableRuleset.cs:64`、`DrawableOsuRuleset.cs:82-91`）。规则表、逐条出处、旧值的算法见
// `.scratch/rebuild/lane-reports-2026-10-01/16c-evidence/phase1-design.md` ① ⑤，票面 `.scratch/rebuild/issues/16c-gameplay-start-time.md`「裁定」。
// 这里只写本文件自己的东西：怎样读起播值、怎样算容差、每个用例的手算期望。
//
// ## 两条互相独立的证据
//
// 1. 捕获还原：`tests/helpers/trackTime.ts` 的 `window.__owTrackTimeCapture` 记下主音轨 `AudioBufferSourceNode.start(when, offset)`。
//    `AudioClock.play(t, rate)` 送给 buffer 的位置是 `t + totalOffsetMs × rate`（D352：偏移是真实毫秒，按起播速率换成谱面毫秒），
//    在它 < 0 时把出声推迟到 `whenSec = nowSec + (-(t + totalOffsetMs × rate) / 1000) / rate`（`AudioClock.ts` `play`），
//    所以在 `start()` 被调用的那一刻（`capture.contextTimeAtStartSec`）对捕获求值，`trackTimeMsFromCapture` 给出的就是 `t` 本身。这条证据不经过产品里任何一个
//    「起播值」变量，只看真正送给音频线程的东西，head（16c 之前，没有钩子）上也读得出来。
// 2. 钩子：`window.__owGameplayStartTimeMs`（S2 加；数值，`clock.play` 同步调用之后才有），产品这一局传给 `clock.play` 的值。
//
// **断言顺序**：先断言捕获还原值 = 手算期望，再断言钩子值 = 手算期望，最后断言两者互相吻合。head 上这个钩子不存在，所以 head 的红必须红在第一条断言上、
// 读到每个用例的 `oldMs`（16c 之前的实现给的值）；只有 `oldMs === expectedMs` 的用例才会在第二条红（本文件没有这样的用例）。
//
// ## 还原用 AudioClock 自己读到的延迟与时刻
//
// 捕获记下的是 `start(when, offset)` 的参数，要还原 `t` 还得知道两个量：`AudioClock.play` 减掉的 `outputLatency`，和它读 `currentTime`（`nowSec`）的那一刻。拦截器（`trackTime.ts`）
// 也各读了一次，但读的是**几微秒之后**的另一次，两个量都可能与时钟读到的不同：
// - `AudioContext.outputLatency` 是个会抖的估计值，本机 headless 读到过 0.040 到 0.072 s，步长 8 ms；相隔微秒的两次读取可以差一个步长。
//   16c S3 第二段第一次完整跑里实测一次：时钟读 0.048、拦截器读 0.056，用捕获自己的延迟还原得 -808 ms，而钩子与期望都是 -800 ms；
// - `AudioContext.currentTime` 按渲染量子（128 帧，44.1 kHz 下 2.9 ms）前进，音频线程不等主线程：`play()` 里 `nowSec` 与拦截器的读取之间若主线程被挂起（GC、`source.start` 与音频线程的锁），
//   两次读取之间就差整段挂起时间。同一轮的 m8 拔线跑里实测过 0.7 ms 与 11.6 ms 两次（钩子 -1000，用拦截器的时刻还原得 -988.39）。
// 所以还原必须用 `AudioClock` 自己读到的那两个值。做法：`installClockReadLog` 在 `installTrackTimeCapture` 之前装，给 `AudioContext.prototype.outputLatency` 与
// `BaseAudioContext.prototype.currentTime` 的 getter 各记最近几次读取，并在 `AudioBufferSourceNode.prototype.start` 上包一层**比拦截器更靠里**的包装（拦截器先跑、先读，再调到这里）；
// 主音轨 `start()` 到这里时，时刻日志的最后一项是拦截器的读取、倒数第二项是 `AudioClock.play` 的读取；延迟日志的最后**两**项是拦截器的读取（`trackTime.ts` 的 `typeof ctx.outputLatency === 'number' ? ctx.outputLatency : null` 读两次），倒数第三项是 `AudioClock.play` 的读取（`play()` 里先 `refreshOutputLatency()` 读延迟，再读 `nowSec`，
// 然后 `source.start()`，其间再没有这两个属性的读取；`AudioClock.ts` 里其余读取点是构造、`statechange` 与 `getCurrentTimeMs`，都不在这一段）。
// 「最后一项确实是拦截器的」用相等核对：日志最后一项必须与捕获里存的 `outputLatencySec`、`contextTimeAtStartSec` 逐位相同；不相同或没记到就退回拦截器的读数，
// 并在读数记录里标 `latencySource` / `timeSource` 为 `capture-fallback`（不静默）。倒数第三项延迟 <= 0 时 `AudioClock` 沿用上一次的值，同样退回。（第二段第三次完整跑里 m7 拔线的一条读数暴露过只留末两项的写法错了：钩子 -1700、拦截器的两次读数都是 0.056、还原得 -1708，说明时钟读到的是另一个值。）
// 还原式：延迟起播（捕获的 `trackOffsetMs` 为 0，真正的负值编码在 `whenSec` 里）在 `nowSec` 求值，`t = (nowSec - whenSec) × 1000 × rate - (延迟 + 用户偏移) × rate`；
// 立即起播（`trackOffsetMs > 0`）时 `offset` 就是 `AudioClock` 的 raw，`t = offset - (延迟 + 用户偏移) × rate`，与读 `currentTime` 的时刻无关。
// 偏移项乘 rate 对应官方：开局 `GameplayClockContainer.Reset()` → `Seek(StartTime)`（`GameplayClockContainer.cs:106-110`、`:145-157`）→
// `FramedBeatmapClock.Seek()` 把音轨挪到 `position - TotalAppliedOffset`（`FramedBeatmapClock.cs:213-222`），后者是各层 `OffsetCorrectionClock` 的
// `RateAdjustedOffset = Offset × Rate`（`FramedBeatmapClock.cs:174-185`、`OffsetCorrectionClock.cs:26`、`:39-43`）。D352 之前本仓按谱面毫秒直接减偏移，
// 这里也只减 `延迟`，只在 rate = 1 时与产品一致；1.5x 下差 `延迟 × 0.5`（门禁 S17a：延迟 32 ms，还原得 -984）。
// 用户偏移从游玩屏钩子 `__owGameplayClockOffsets().userOffsetMs` 读（夹具里是 0，读出来而不是假设）；延迟仍用上面时钟自己读到的那一次。
//
// ## 容差（谱面时间 ms）——数值没有放宽
//
// `toleranceMs = 2 × (RENDER_QUANTUM_FRAMES / sampleRate × 1000) × rate`，44.1 kHz、1.0x 时约 5.8 ms，与第一段写下的一字不差。上面两项读数都对齐之后，残差只剩浮点舍入（读数里 < 1e-9 ms），
// 这个容差是余量；各用例新旧值的最小差是 200 ms（osu AR0），差两个数量级。
//
// 夹具自造、纯 ASCII：两个物件（第二个晚 6000 ms，整个读数窗口里不会结算）、静音 8 kHz 音轨、可选的 `.osb`。不 import 产品模块；期望值在每个用例里手算。

import { test, expect, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { gotoSongSelect } from './helpers/navigation'
import { collectPageErrors } from './helpers/pageErrors'
import { openSongSelectMods, closeSongSelectMods } from './helpers/songSelect43d'
import { installTrackTimeCapture, rawTrackTimeMsFromAnchors, type TrackTimeCapture } from './helpers/trackTime'
import { waitForGameplayPlaying, waitUntilTrackTime } from './helpers/gameplayReady'
import { buildSolidColorPng } from './helpers/pngTools'
import { parkPointerOffLoaderColumn } from './helpers/loaderPointer'

test.setTimeout(60000)

/** Web Audio 规范的渲染量子（帧）。 */
const RENDER_QUANTUM_FRAMES = 128
/** 第二个物件比第一个晚多久：读数窗口内这一局不会结算（结算会卸载游玩屏、清掉钩子）。 */
const SECOND_OBJECT_GAP_MS = 6000
const TRACK_SAMPLE_RATE_HZ = 8000
/** 官方 `GameplayStartTime` 的缺省提前量（`DrawableRuleset.cs:64`），只用来在下面的算式里写出手算过程。 */
const LEAD = 2000
/** taiko 旧实现的提前量上界（`computeTaikoMaxPreemptMs`，16c 之前，HEAD 上的 `layout.ts`）：`(16/9 × 480 - 160) / 100 × 1000 / fround(1.4)` ≈ 4952.38。只用来写 `oldMs`，不参与任何断言。 */
const OLD_TAIKO_PREEMPT_MS = ((((16 / 9) * 480 - 160) / 100) * 1000) / Math.fround(1.4)

type Mode = 'osu' | 'taiko' | 'catch' | 'mania'
const MODE_NUMBER: Record<Mode, number> = { osu: 0, taiko: 1, catch: 2, mania: 3 }

/** 一个用例：夹具参数 + 手算期望 + 16c 之前的读数（只进失败信息）。 */
interface StartCase {
  readonly name: string
  readonly mode: Mode
  readonly approachRate: number
  /** 第一个物件的时刻（谱面时间，ms）。 */
  readonly firstObjectMs: number
  /** `[General]` 的 `AudioLeadIn`；`null` 表示不写这一行。 */
  readonly audioLeadIn: number | null
  /** `fixture.osb` 的 `[Events]` 正文；`null` 表示不带 `.osb`。 */
  readonly osbEvents: string | null
  /** 点「开始」之前要点亮的 mod 芯片（`mod-chip-<id>`）。 */
  readonly mods?: readonly string[]
  /** 起播时刻的手算期望（谱面时间，ms）。 */
  readonly expectedMs: number
  /** 16c 之前的实现在同一个夹具上给的值（`getRecommendedStartTimeMs`）。 */
  readonly oldMs: number
  /** 夹具要求主音轨以这个速率起播（DT = 1.5）；缺省 1。 */
  readonly rate?: number
}

// ---- 故事板夹具（`.osb` 的 `[Events]` 正文）----------------------------------------------------------------------

/** 一个精灵，两条 alpha 命令：先是 -4000..-3500 的 0->0 空转，再是 -2500..-2000 的 0->1。
 *  官方 `StoryboardSprite.StartTime`（`StoryboardSprite.cs:28-71`）：alpha 命令里第一条「起点或终点 > 0」的（-2500）是真正的出现时刻，
 *  空转的那条只用来确认「最早的 alpha 起点是 0」，所以精灵的 StartTime = -2500；朴素的「最早命令时刻」会读到 -4000。 */
const OSB_NEGATIVE_SPRITE = `Sprite,Foreground,Centre,"sb-neg.png",320,240
 F,0,-4000,-3500,0,0
 F,0,-2500,-2000,0,1`
/** 一条采样，-800 ms。官方 `StoryboardSampleInfo.StartTime` 就是它的 `time`（`StoryboardSample.cs`）。 */
const OSB_SAMPLE_AT_NEGATIVE = `Sample,-800,Foreground,"sb-hit.wav",80`
/** 只有一条 Video 事件，-5000 ms。官方 `Storyboard.EarliestEventTime` 过滤 `StoryboardVideo`（`Storyboard.cs:40-42`），所以这个故事板「没有最早事件」。 */
const OSB_VIDEO_ONLY = `Video,-5000,"v.mp4",0,0`

const CASES: readonly StartCase[] = [
  {
    name: 'osu AR9，第一个物件 1000',
    mode: 'osu',
    approachRate: 9,
    firstObjectMs: 1000,
    audioLeadIn: null,
    osbEvents: null,
    // GameplayStartTime = 1000 - max(2000, preempt(AR9)=600) = -1000；min(0, -1000) = -1000。
    expectedMs: 1000 - Math.max(LEAD, 600),
    // 旧：min(0, 1000 - 600) = 0。
    oldMs: Math.min(0, 1000 - 600),
  },
  {
    name: 'osu AR0（preempt 1800 < 2000），第一个物件 300',
    mode: 'osu',
    approachRate: 0,
    firstObjectMs: 300,
    audioLeadIn: null,
    osbEvents: null,
    // preempt(AR0) = 1800；GameplayStartTime = 300 - max(2000, 1800) = -1700。官方下限 2000 起作用。
    expectedMs: 300 - Math.max(LEAD, 1800),
    // 旧：min(0, 300 - 1800) = -1500。
    oldMs: Math.min(0, 300 - 1800),
  },
  {
    name: 'catch AR9，第一个物件 1000',
    mode: 'catch',
    approachRate: 9,
    firstObjectMs: 1000,
    audioLeadIn: null,
    osbEvents: null,
    // catch 没有覆盖：GameplayStartTime = 1000 - 2000 = -1000。
    expectedMs: 1000 - LEAD,
    // 旧：min(0, 1000 - preempt(AR9)=600) = 0。
    oldMs: Math.min(0, 1000 - 600),
  },
  {
    name: 'mania，第一个物件 1000',
    mode: 'mania',
    approachRate: 5,
    firstObjectMs: 1000,
    audioLeadIn: null,
    osbEvents: null,
    // mania 没有覆盖：1000 - 2000 = -1000。
    expectedMs: 1000 - LEAD,
    // 旧：min(0, 1000 - 1500) = -500。
    oldMs: Math.min(0, 1000 - 1500),
  },
  {
    name: 'taiko，第一个物件 3000',
    mode: 'taiko',
    approachRate: 9,
    firstObjectMs: 3000,
    audioLeadIn: null,
    osbEvents: null,
    // taiko 没有覆盖：GameplayStartTime = 3000 - 2000 = 1000；min(0, 1000) = 0（起播不晚于 0）。
    expectedMs: Math.min(0, 3000 - LEAD),
    // 旧：min(0, 3000 - 4952.38) = -1952.38。
    oldMs: Math.min(0, 3000 - OLD_TAIKO_PREEMPT_MS),
  },
  {
    name: 'taiko，第一个物件 1000（小 S）',
    mode: 'taiko',
    approachRate: 9,
    firstObjectMs: 1000,
    audioLeadIn: null,
    osbEvents: null,
    // 1000 - 2000 = -1000。
    expectedMs: 1000 - LEAD,
    // 旧：min(0, 1000 - 4952.38) = -3952.38。
    oldMs: Math.min(0, 1000 - OLD_TAIKO_PREEMPT_MS),
  },
  {
    name: 'AudioLeadIn 8000 起作用（第三项最小）',
    mode: 'osu',
    approachRate: 9,
    firstObjectMs: 5000,
    audioLeadIn: 8000,
    osbEvents: null,
    // 第一项 min(0, 5000 - 2000 = 3000) = 0；第三项 AudioLeadIn > 0：5000 - 8000 = -3000；取最小 -3000。
    expectedMs: Math.min(0, 5000 - LEAD, 5000 - 8000),
    // 旧：AudioLeadIn 没有任何读者；min(0, 5000 - 600) = 0。
    oldMs: Math.min(0, 5000 - 600),
  },
  {
    name: 'AudioLeadIn 0 不参与',
    mode: 'osu',
    approachRate: 9,
    firstObjectMs: 1000,
    audioLeadIn: 0,
    osbEvents: null,
    // AudioLeadIn 不大于 0，第三项不参与（官方 `:95` 的 `> 0`）：只剩 min(0, 1000 - 2000) = -1000。
    expectedMs: Math.min(0, 1000 - LEAD),
    oldMs: Math.min(0, 1000 - 600),
  },
  {
    name: 'AudioLeadIn -4000 不参与',
    mode: 'osu',
    approachRate: 9,
    firstObjectMs: 1000,
    audioLeadIn: -4000,
    osbEvents: null,
    // 负值不参与（不是 1000 + 4000）：-1000。
    expectedMs: Math.min(0, 1000 - LEAD),
    oldMs: Math.min(0, 1000 - 600),
  },
  {
    name: '负时间故事板精灵（空转 alpha 命令在前）',
    mode: 'osu',
    approachRate: 9,
    firstObjectMs: 5000,
    audioLeadIn: null,
    osbEvents: OSB_NEGATIVE_SPRITE,
    // 精灵 StartTime = -2500（见 OSB_NEGATIVE_SPRITE 的注释）；第一项 min(0, 3000) = 0；取最小 -2500。
    expectedMs: Math.min(0, 5000 - LEAD, -2500),
    oldMs: Math.min(0, 5000 - 600),
  },
  {
    name: '故事板只有一条视频：不算最早事件',
    mode: 'osu',
    approachRate: 9,
    firstObjectMs: 1000,
    audioLeadIn: null,
    osbEvents: OSB_VIDEO_ONLY,
    // 视频被过滤，故事板没有最早事件：只剩 min(0, 1000 - 2000) = -1000（不是 -5000）。
    expectedMs: Math.min(0, 1000 - LEAD),
    oldMs: Math.min(0, 1000 - 600),
  },
  {
    name: '故事板采样 -800 就是最早事件',
    mode: 'osu',
    approachRate: 9,
    firstObjectMs: 5000,
    audioLeadIn: null,
    osbEvents: OSB_SAMPLE_AT_NEGATIVE,
    // 采样的 StartTime = time = -800；第一项 min(0, 3000) = 0；取最小 -800。
    expectedMs: Math.min(0, 5000 - LEAD, -800),
    oldMs: Math.min(0, 5000 - 600),
  },
  {
    name: 'DT：起播值是谱面时间，不随速率变',
    mode: 'osu',
    approachRate: 9,
    firstObjectMs: 1000,
    audioLeadIn: null,
    osbEvents: null,
    mods: ['dt'],
    rate: 1.5,
    // 起播值、GameplayStartTime、AudioLeadIn 全是谱面时间；DT 只改播放速率（`MasterGameplayClockContainer.cs:202-213`）：-1000。
    // 墙钟前奏 = |起播值| / 速率 − 偏移（偏移是真实毫秒）；捕获还原式里的两个 `rate` 项就是它，所以这条用例同时核对了还原式在 1.5x 下的口径。
    expectedMs: 1000 - LEAD,
    oldMs: Math.min(0, 1000 - 600),
  },
]

// ---- 夹具 -------------------------------------------------------------------------------------------------------

function objectLine(mode: Mode, timeMs: number, first: boolean): string {
  // osu / catch / taiko 都放在屏幕中央（taiko 是一个 don），mania 是 4K 第 0 列。同 `tests/helpers/hitch19cFixtures.ts` 的写法。
  if (mode === 'mania') return `64,192,${timeMs},1,0,0:0:0:0:`
  return `256,192,${timeMs},${first ? 5 : 1},0,0:0:0:0:`
}

/** 单声道 16 位、`TRACK_SAMPLE_RATE_HZ` 的静音 WAV（44 字节头 + 全 0 的数据）。自己写，不借产品里的编码器：夹具与被测物不共用代码。 */
function silentWav(durationMs: number): Uint8Array {
  const dataBytes = Math.round((TRACK_SAMPLE_RATE_HZ * durationMs) / 1000) * 2
  const bytes = new Uint8Array(44 + dataBytes)
  const view = new DataView(bytes.buffer)
  const ascii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
  }
  ascii(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  view.setUint32(16, 16, true) // fmt 块长度
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // 单声道
  view.setUint32(24, TRACK_SAMPLE_RATE_HZ, true)
  view.setUint32(28, TRACK_SAMPLE_RATE_HZ * 2, true) // 字节率
  view.setUint16(32, 2, true) // 块对齐
  view.setUint16(34, 16, true) // 位深
  ascii(36, 'data')
  view.setUint32(40, dataBytes, true)
  return bytes
}

function buildOsz(c: StartCase, beatmapSetId: number): Buffer {
  const audioLeadInLine = c.audioLeadIn === null ? '' : `AudioLeadIn: ${c.audioLeadIn}\n`
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
${audioLeadInLine}Mode: ${MODE_NUMBER[c.mode]}
StackLeniency: 0.7

[TimingPoints]
0,500,4,1,0,100,1,0

[Metadata]
Title:16c start time ${c.mode} ${beatmapSetId}
TitleUnicode:16c start time ${c.mode} ${beatmapSetId}
Artist:16c-agent
ArtistUnicode:16c-agent
Creator:16c-agent
Version:startTime
Tags:
BeatmapID:0
BeatmapSetID:${beatmapSetId}

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:5
ApproachRate:${c.approachRate}
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${objectLine(c.mode, c.firstObjectMs, true)}
${objectLine(c.mode, c.firstObjectMs + SECOND_OBJECT_GAP_MS, false)}
`
  const files: Record<string, Uint8Array> = {
    'fixture.osu': new TextEncoder().encode(osuText),
    'audio.wav': silentWav(Math.max(12000, c.firstObjectMs + SECOND_OBJECT_GAP_MS + 6000)),
  }
  if (c.osbEvents !== null) {
    // 48t：官方只读文件名等于「艺术家 - 标题 (谱师).osb」的独立故事板（`WorkingBeatmapCache.cs:306-312`、`:354-361`），文件名照上面 [Metadata] 手写。
    files[`16c-agent - 16c start time ${c.mode} ${beatmapSetId} (16c-agent).osb`] = new TextEncoder().encode(`osu file format v14\n\n[Events]\n${c.osbEvents}\n`)
    files['sb-neg.png'] = buildSolidColorPng(4, 4, [255, 0, 0, 255])
    files['sb-hit.wav'] = silentWav(100)
  }
  return Buffer.from(zipSync(files))
}

// ---- 进游玩 + 读数 -----------------------------------------------------------------------------------------------

/**
 * 给 `AudioContext.prototype.outputLatency` 与 `BaseAudioContext.prototype.currentTime` 的 getter 各记最近几次读取，并在主音轨 `start()` 时把延迟日志的末三项、时刻日志的末两项留在
 * `window.__owMainStartClockReads`（见头注释「还原用 AudioClock 自己读到的延迟与时刻」）。
 * **必须在 `installTrackTimeCapture` 之前装**：这样拦截器 patch `start` 时拿到的「原生 start」就是这里的包装，拦截器先跑（先读），再调到这里。
 */
async function installClockReadLog(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as {
      __owClockReadLogInstalled?: boolean
      __owMainStartClockReads?: { latency: number[]; time: number[] }
    }
    const KEEP = 4
    const logGetter = (proto: object, name: string): number[] | null => {
      const desc = Object.getOwnPropertyDescriptor(proto, name)
      if (!desc || !desc.get) return null
      const nativeGet = desc.get
      const reads: number[] = []
      Object.defineProperty(proto, name, {
        configurable: true,
        enumerable: desc.enumerable,
        get(this: unknown) {
          const value = nativeGet.call(this) as number
          reads.push(value)
          if (reads.length > KEEP) reads.shift()
          return value
        },
      })
      return reads
    }
    const latencyReads = logGetter(AudioContext.prototype, 'outputLatency')
    const timeReads = logGetter(BaseAudioContext.prototype, 'currentTime')
    if (!latencyReads || !timeReads) return
    const nativeStart = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...args: Parameters<AudioBufferSourceNode['start']>) {
      // 主音轨：时长 >= 1 s（一次性采样最长 260 ms，同 `trackTime.ts` 的判据）。
      if (this.buffer && this.buffer.duration >= 1) w.__owMainStartClockReads = { latency: latencyReads.slice(-3), time: timeReads.slice(-2) }
      return nativeStart.apply(this, args)
    }
    w.__owClockReadLogInstalled = true
  })
}
/** 导入夹具、点亮 mod、从真实入口进游玩，返回时 `data-play-state` 已是 `playing`（`clock.play()` 与钩子赋值都已同步执行过）。 */
async function startGameplay(page: Page, c: StartCase, beatmapSetId: number): Promise<void> {
  await installClockReadLog(page) // 必须排在 installTrackTimeCapture 之前
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  await page.getByTestId('osz-file-input').setInputFiles({
    name: 'start16c.osz',
    mimeType: 'application/octet-stream',
    buffer: buildOsz(c, beatmapSetId),
  })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })

  const mods = c.mods ?? []
  if (mods.length > 0) await openSongSelectMods(page)
  for (const mod of mods) {
    const chip = page.getByTestId(`mod-chip-${mod}`)
    await chip.click()
    await expect(chip).toHaveClass(/active/)
  }

  // 跨局边界：必须在点「开始」之前重置起播捕获（`trackTime.ts` 的 `__owResetTrackTimeCapture` 头注释）：选歌页的试听音也是长 buffer。
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture: () => void }).__owResetTrackTimeCapture())
  if (mods.length > 0) await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)
}

/** 容差：见文件头「容差」一节。 */
function toleranceMs(sampleRateHz: number, rate: number): number {
  return 2 * ((RENDER_QUANTUM_FRAMES / sampleRateHz) * 1000) * rate
}

interface StartEvidence {
  /** 从捕获还原的起播值（谱面时间，ms）。 */
  readonly restoredMs: number
  /** `window.__owGameplayStartTimeMs`；钩子不存在时为 `undefined`。 */
  readonly hookMs: unknown
  /** 捕获里主音轨第一段的速率。 */
  readonly rate: number
  readonly toleranceMs: number
}

async function readStartEvidence(page: Page): Promise<StartEvidence> {
  const raw = await page.evaluate(() => {
    const w = window as unknown as {
      __owTrackTimeCapture?: TrackTimeCapture
      __owGameplayStartTimeMs?: unknown
      __owAudioContext?: { sampleRate: number; outputLatency?: number; baseLatency?: number; currentTime: number }
      __owTrackTimeCaptureLastError?: string
      __owClockReadLogInstalled?: boolean
      __owMainStartClockReads?: { latency: number[]; time: number[] }
      __owGameplayClockOffsets?: () => { userOffsetMs: number; outputLatencyMs: number; totalOffsetMs: number } | null
    }
    return {
      capture: w.__owTrackTimeCapture ?? null,
      hookMs: w.__owGameplayStartTimeMs,
      sampleRateHz: w.__owAudioContext?.sampleRate ?? Number.NaN,
      // 现场值，只进读数记录（给「延迟与时钟是否同源」的诊断用），不进任何断言。
      live: {
        outputLatencySec: w.__owAudioContext?.outputLatency ?? null,
        baseLatencySec: w.__owAudioContext?.baseLatency ?? null,
        currentTimeSec: w.__owAudioContext?.currentTime ?? null,
      },
      captureError: w.__owTrackTimeCaptureLastError,
      clockReadLogInstalled: w.__owClockReadLogInstalled === true,
      mainStartClockReads: w.__owMainStartClockReads ?? null,
      clockOffsets: w.__owGameplayClockOffsets?.() ?? null,
    }
  })
  expect(raw.capture, `主音轨的起播捕获应该已经就绪（捕获器的诊断：${raw.captureError ?? '无'}）`).not.toBeNull()
  const capture = raw.capture!
  const rate = capture.rateAnchors[0]!.rate
  // 还原用 `AudioClock` 自己读到的延迟与 `nowSec`（头注释「还原用 AudioClock 自己读到的延迟与时刻」）：时刻日志的末两项是 [时钟的读取, 拦截器的读取]，延迟日志的末三项是 [时钟的读取, 拦截器的第一次读取, 拦截器的第二次读取]；
  // 拦截器的最后一次读取必须与捕获里存的值逐位相同，才认定前面那一项是时钟的。
  const clockReads = raw.mainStartClockReads
  const captureLatencySec = capture.outputLatencySec ?? capture.baseLatencySec
  const latencyPair = clockReads !== null && clockReads.latency.length === 3 && clockReads.latency[2] === capture.outputLatencySec ? clockReads.latency : null
  const timePair = clockReads !== null && clockReads.time.length === 2 && clockReads.time[1] === capture.contextTimeAtStartSec ? clockReads.time : null
  const clockLatencySec = latencyPair !== null && latencyPair[0]! > 0 ? latencyPair[0]! : null
  const clockNowSec = timePair !== null ? timePair[0]! : null
  const latencySource = clockLatencySec !== null ? 'clock-read' : 'capture-fallback'
  const timeSource = clockNowSec !== null ? 'clock-read' : 'capture-fallback'
  const latencyUsedSec = clockLatencySec ?? captureLatencySec
  expect(raw.clockOffsets, '游玩屏应该暴露时钟偏移钩子 `__owGameplayClockOffsets`（还原要用这一局的用户偏移）').not.toBeNull()
  const userOffsetMs = raw.clockOffsets!.userOffsetMs
  // 立即起播（offset > 0）：offset 就是 `AudioClock` 的 raw，在锚点 `whenSec` 求值；延迟起播（offset 为 0）：在时钟读 `currentTime` 的那一刻 `nowSec` 求值，
  // 读不到 `nowSec` 时退回拦截器读的 `contextTimeAtStartSec`。
  const evalAtSec = capture.trackOffsetMs > 0 ? capture.whenSec : (clockNowSec ?? capture.contextTimeAtStartSec)
  // 偏移（延迟 + 用户偏移，真实毫秒）乘起播速率才是谱面毫秒（头注释「还原式」，D352）。
  const rawAtEvalMs = rawTrackTimeMsFromAnchors(capture.rateAnchors, evalAtSec)
  const restoredMs = rawAtEvalMs - (latencyUsedSec * 1000 + userOffsetMs) * rate
  // 对照：拦截器自己的两个读数（`trackTimeMsFromCapture` 的口径），只进读数记录，不进断言。
  const restoredNaiveMs = rawTrackTimeMsFromAnchors(capture.rateAnchors, capture.trackOffsetMs > 0 ? capture.whenSec : capture.contextTimeAtStartSec) - (captureLatencySec * 1000 + userOffsetMs) * rate
  // 对照：D352 之前的还原式（偏移不乘速率），只进读数记录；rate ≠ 1 时它与 `restoredMs` 差 (延迟 + 用户偏移) × (rate − 1)。
  const restoredPreD352Ms = rawAtEvalMs - (latencyUsedSec * 1000 + userOffsetMs)
  // 读数记录：每条用例的两路读数与现场延迟、时钟读数，进 Playwright JSON 的 annotations（通过时也留下，不靠失败信息才看得到）。
  test.info().annotations.push({
    type: 'start-time-readout',
    description: JSON.stringify({
      restoredMs,
      restoredNaiveMs,
      restoredPreD352Ms,
      clockOffsets: raw.clockOffsets,
      latencyUsedMs: latencyUsedSec * 1000,
      latencySource,
      timeSource,
      clockReadLogInstalled: raw.clockReadLogInstalled,
      clockReadsLatencyThenCapture: clockReads?.latency ?? null,
      clockReadsTimeThenCapture: clockReads?.time ?? null,
      hookMs: raw.hookMs ?? null,
      rate,
      toleranceMs: toleranceMs(raw.sampleRateHz, rate),
      sampleRateHz: raw.sampleRateHz,
      captureOutputLatencySec: capture.outputLatencySec,
      captureBaseLatencySec: capture.baseLatencySec,
      captureContextTimeAtStartSec: capture.contextTimeAtStartSec,
      captureWhenSec: capture.whenSec,
      liveOutputLatencySec: raw.live.outputLatencySec,
      liveBaseLatencySec: raw.live.baseLatencySec,
      liveCurrentTimeSec: raw.live.currentTimeSec,
    }),
  })
  return {
    restoredMs,
    hookMs: raw.hookMs,
    rate,
    toleranceMs: toleranceMs(raw.sampleRateHz, rate),
  }
}

/** 三条断言，顺序固定：捕获还原值 = 手算期望，钩子值 = 手算期望，两者互相吻合。 */
async function expectStartTime(page: Page, c: StartCase): Promise<StartEvidence> {
  const ev = await readStartEvidence(page)

  // 1. 捕获还原值 = 手算期望。head 的红必须红在这一条，读到 `oldMs`。
  expect(
    Math.abs(ev.restoredMs - c.expectedMs),
    `「${c.name}」：从捕获还原的起播值 ${ev.restoredMs.toFixed(2)} ms，手算期望 ${c.expectedMs} ms，容差 ${ev.toleranceMs.toFixed(2)} ms` +
      `（= 2 个渲染量子 × 速率 ${ev.rate}）。16c 之前的实现在这个夹具上给 ${c.oldMs} ms。`,
  ).toBeLessThanOrEqual(ev.toleranceMs)

  // 2. 钩子值 = 手算期望（钩子是产品传给 `clock.play` 的那个数，没有音频线程的量化，用 6 位小数比）。
  expect(typeof ev.hookMs, '`window.__owGameplayStartTimeMs` 应该是数值（S2 加的钩子；`clock.play` 同步调用之后才有）').toBe('number')
  expect(ev.hookMs as number, `「${c.name}」：钩子读到 ${String(ev.hookMs)} ms，手算期望 ${c.expectedMs} ms`).toBeCloseTo(c.expectedMs, 6)

  // 3. 两条证据互相核对：钩子值与捕获还原值相差不超过容差。
  expect(
    Math.abs((ev.hookMs as number) - ev.restoredMs),
    `「${c.name}」：钩子 ${String(ev.hookMs)} ms 与捕获还原 ${ev.restoredMs.toFixed(2)} ms 不吻合（容差 ${ev.toleranceMs.toFixed(2)} ms）`,
  ).toBeLessThanOrEqual(ev.toleranceMs)

  if (c.rate !== undefined) expect(ev.rate, `「${c.name}」：夹具要求主音轨以 ${c.rate}x 起播，捕获里是 ${ev.rate}x（mod 没有生效？）`).toBeCloseTo(c.rate, 6)
  return ev
}

// ---- 用例 -------------------------------------------------------------------------------------------------------

for (const [index, c] of CASES.entries()) {
  test(`起播时刻：${c.name} → ${c.expectedMs} ms（16c 之前 ${c.oldMs} ms）`, async ({ page }) => {
    const errors = collectPageErrors(page)
    await startGameplay(page, c, 1_600_000 + index)
    await expectStartTime(page, c)
    expect(errors, `「${c.name}」有页面错误:\n${errors.join('\n')}`).toEqual([])
  })
}

// 起播时刻的故事板采样响一次（票面「裁定」第 4 条）：故事板最早事件就是这条采样，起播时刻因此恰好等于采样时刻。
// 官方里它会响（物件的生存期从这一刻开始）；游标初值等于起播时刻、区间半开 `(cursor, now]` 时会把它丢掉。
// 只读钩子 `window.__owStoryboardSampleTriggerCount()`（用法见 `tests/36b-storyboard-gameplay.spec.ts` 的采样用例）数 `StoryboardSamplePlayer.trigger()` 收到的触发个数。
// 起播值断言排在前面：拔掉「起播采样」这一根时，上面的起播值用例照常绿，红只出在这里的计数上。
test('起播时刻的故事板采样：恰好响一次（起播 -800，采样 -800）', async ({ page }) => {
  const c = CASES.find((x) => x.osbEvents === OSB_SAMPLE_AT_NEGATIVE)!
  const errors = collectPageErrors(page)
  await startGameplay(page, c, 1_600_100)
  await expectStartTime(page, c)

  const count = (): Promise<number> =>
    page.evaluate(() => (window as unknown as { __owStoryboardSampleTriggerCount: () => number }).__owStoryboardSampleTriggerCount())
  // 响了：起播值是 -800，采样在 -800；第一帧的谱面时间 ≥ 起播值，`(prev(-800), now]` 包含它。
  await expect.poll(count, { timeout: 5000, message: '起播时刻（-800 ms）的故事板采样应该响，触发计数应为 1' }).toBe(1)
  // 只响一次：等谱面时间越过 200 ms（起播后约 1 秒、晚于采样 1000 ms），游标早已越过它，计数仍是 1。
  await waitUntilTrackTime(page, 200)
  expect(await count(), '起播时刻的采样只应该响一次，之后游标越过它不再重复').toBe(1)
  expect(errors, `有页面错误:\n${errors.join('\n')}`).toEqual([])
})
