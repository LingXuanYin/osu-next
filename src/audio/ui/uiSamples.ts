// 44 段 A：界面音效的原创合成样本表。
//
// 版权：官方 `UI/*`、`SongSelect/*`、`Menu/*`、`Results/*` 等样本属于 `ppy.sh/osu-resources`，不是 MIT，永不可抄，样本名也不进代码
// （CLAUDE.md「素材版权边界」）。这里每一条都是用 `wavSynth` 逐样本算出来的原创音色：只按「这个出声点在听感上该是什么角色」设计
// （悬停是轻而短的点，点击比悬停实一点，开是上扬、关是下沉，弹出是上扫、收起是下扫，错误是低沉的方波……），不对照任何官方样本的波形，
// 也不追求听起来像它。官方的出声点与参数（什么时候响、音高、音量、节流）在 `uiSoundRules.ts` 与各接线处，不在这里。
//
// 命名是本项目自己的语义名（驼峰），不沿用官方的资源名。仓库里不新增任何二进制音频：合成在第一次用到时才算，结果缓存。
//
// 音量：`volume` 是样本自己的峰值（0..1），都压在 0.6 以内，让界面音比打击音含蓄；播放时的音量比例（光标松开 0.8、成绩面板等）由调用方再乘。

import { synthSoundSamples, type SoundSpec, type ToneLayer } from '../../skin/audio/wavSynth.ts'

/** 官方 `HoverSampleSet` 的七个样本集（`HoverSampleSet.cs:8-30`）：每个集合各有悬停音与点击音。 */
export type HoverSet = 'default' | 'button' | 'sidebar' | 'tab' | 'dialogCancel' | 'dialogOk' | 'menuOpen'
export const HOVER_SETS: readonly HoverSet[] = ['default', 'button', 'sidebar', 'tab', 'dialogCancel', 'dialogOk', 'menuOpen']

const sine = (freqHz: number, weight = 1, sweepToHz?: number): ToneLayer => ({ waveform: 'sine', freqHz, weight, sweepToHz })
const tri = (freqHz: number, weight = 1, sweepToHz?: number): ToneLayer => ({ waveform: 'triangle', freqHz, weight, sweepToHz })
const square = (freqHz: number, weight = 1, sweepToHz?: number): ToneLayer => ({ waveform: 'square', freqHz, weight, sweepToHz })
const noise = (noiseFilter: number, weight = 1): ToneLayer => ({ waveform: 'noise', weight, noiseFilter })

/** 切换音的时长（ms）。压低音乐的时长在 `shell/rulesetSwitchSound.ts` 里按它加余量算。 */
export const RULESET_SWITCH_SAMPLE_MS = 110

function tone(durationMs: number, volume: number, decayRate: number, layers: ToneLayer[], attackMs?: number): SoundSpec {
  return { durationMs, volume, decayRate, layers, attackMs }
}

/** 悬停音：轻而短的一点。每个样本集各取一个基频，让不同控件在听感上有差别但同属一族。 */
const SET_BASE_HZ: Record<HoverSet, number> = {
  default: 1100,
  button: 1250,
  sidebar: 900,
  tab: 1500,
  dialogCancel: 700,
  dialogOk: 1400,
  menuOpen: 1000,
}

function hoverSpec(set: HoverSet): SoundSpec {
  return tone(30, 0.22, 7, [sine(SET_BASE_HZ[set])])
}

/** 点击音：比悬停实一点（低八度的主音加一层三角波泛音），时长更长。 */
function selectSpec(set: HoverSet): SoundSpec {
  const base = SET_BASE_HZ[set]
  return tone(70, 0.5, 6, [sine(base * 0.8), tri(base * 1.6, 0.4)])
}

const STATIC_SPECS = {
  // ---- 通用 ----
  /** 点击禁用的控件：低沉、下滑的三角波。 */
  selectDisabled: tone(110, 0.4, 5, [tri(180, 1, 150)]),
  /** 通用错误提示（随机没有可选、冲突弹层等）：低沉的方波下滑。 */
  error: tone(220, 0.35, 4, [square(220, 1, 160)]),
  /** 复选 / 开关：开是上扬的明亮双层，关是更低更暗的单层。 */
  checkOn: tone(60, 0.45, 7, [sine(880), tri(1320, 0.4)]),
  checkOff: tone(60, 0.4, 7, [sine(660)]),
  /** 滑条与音量条刻度音：极短的高频点，密集触发时不糊。 */
  notchTick: tone(22, 0.4, 9, [sine(1500)]),
  /** 浮层 / 弹层：弹出上扫，收起下扫。大号浮层更长，带一点气声。 */
  overlayPopIn: tone(130, 0.4, 4, [sine(400, 1, 700)], 8),
  overlayPopOut: tone(130, 0.35, 4, [sine(700, 1, 400)], 8),
  overlayBigPopIn: tone(220, 0.4, 4, [sine(300, 1, 600), noise(0.8, 0.15)], 10),
  overlayBigPopOut: tone(220, 0.35, 4, [sine(600, 1, 300), noise(0.8, 0.15)], 10),
  settingsPopIn: tone(170, 0.4, 4, [sine(350, 1, 650), tri(700, 0.25, 1300)], 8),
  dialogPopIn: tone(180, 0.4, 4, [sine(260, 1, 520)], 8),
  dialogPopOut: tone(180, 0.35, 4, [sine(520, 1, 260)], 8),
  /** 下拉菜单的打开与关闭。 */
  dropdownOpen: tone(90, 0.4, 5, [sine(500, 1, 740)]),
  dropdownClose: tone(90, 0.35, 5, [sine(740, 1, 500)]),
  /** 工具栏全局模式切换（301）：短促的上扬双层，原创合成；官方 `UI/ruleset-select-*` 是 osu-resources 的样本，不抄。 */
  rulesetSwitch: tone(RULESET_SWITCH_SAMPLE_MS, 0.42, 6, [sine(440, 1, 660), tri(660, 0.45, 990)]),
  /** 右键菜单：打开（含一个点击感的短音）、子菜单展开、关闭。 */
  contextMenuOpen: tone(80, 0.4, 5, [tri(580, 1, 700)]),
  contextMenuClick: tone(60, 0.45, 7, [sine(1000), tri(1500, 0.35)]),
  contextMenuSubOpen: tone(70, 0.35, 5, [sine(800, 1, 900)]),
  contextMenuClose: tone(80, 0.35, 5, [tri(700, 1, 520)]),
  screenBack: tone(100, 0.4, 5, [sine(600, 1, 400)]),
  itemSwap: tone(40, 0.35, 7, [sine(700)]),
  /** 确认对话框的危险钮：按住时的上升刻度音，与按住完成的确认音。 */
  dialogDangerTick: tone(25, 0.5, 8, [sine(1200)]),
  dialogDangerConfirm: tone(200, 0.6, 4, [tri(400), noise(0.5, 0.3)]),

  // ---- 光标 ----
  cursorTap: tone(20, 0.4, 9, [sine(1700)]),

  // ---- 通知与屏显 ----
  notificationDefault: tone(130, 0.45, 5, [tri(700), sine(1050, 0.5)]),
  notificationError: tone(200, 0.4, 4, [square(300, 0.7, 220), tri(450, 0.4)]),
  notificationDone: tone(220, 0.45, 4, [sine(800), sine(1200, 0.6)]),
  notificationCancel: tone(140, 0.35, 5, [sine(500, 1, 350)]),
  osdOn: tone(80, 0.4, 6, [sine(900)]),
  osdOff: tone(80, 0.4, 6, [sine(600)]),
  osdChange: tone(70, 0.4, 7, [sine(750)]),

  // ---- 主菜单 ----
  menuButtonHover: tone(55, 0.3, 5, [sine(640)]),
  /** 主菜单「开始游玩」按钮的专属点击音：比通用点击更厚、更长。 */
  menuButtonPlay: tone(300, 0.55, 3, [tri(440), sine(880, 0.5)]),
  menuLogoSelect: tone(420, 0.6, 3, [sine(330), tri(660, 0.5), sine(990, 0.3)]),
  menuBackToLogo: tone(200, 0.5, 4, [sine(700, 1, 330)]),
  /** #87：Play 子菜单「返回」的触发音（官方样本名 `back-to-top`，`ButtonSystem.cs:116`）：比「回到 logo」短、下滑得少。 */
  menuBackToTop: tone(150, 0.45, 5, [sine(620, 1, 420)]),
  /** #87：Play 子菜单 Solo / Roam 的触发音（官方样本名 `button-default-select`，`ButtonSystem.cs:152`）：比「开始游玩」轻一档。 */
  menuButtonDefault: tone(220, 0.5, 4, [tri(520), sine(1040, 0.4)]),
  menuLogoSwoosh: tone(380, 0.45, 3, [noise(0.75), sine(250, 0.3, 700)], 40),
  menuReappearSwoosh: tone(300, 0.4, 3, [noise(0.7), sine(600, 0.3, 250)], 30),
  menuLogoHeartbeat: tone(140, 0.6, 5, [sine(90), noise(0.9, 0.2)]),
  menuLogoDownbeat: tone(180, 0.65, 4, [sine(70), noise(0.9, 0.25)]),

  // ---- 选歌 ----
  /** 随机的转盘声：上扬的扫频加气声；调用方用播放速率把它整体抬高（音高随跨过的面板数）。 */
  carouselSpin: tone(450, 0.35, 3, [sine(380, 1, 900), noise(0.8, 0.2)], 15),
  carouselRandom: tone(140, 0.5, 5, [tri(880), sine(1320, 0.5)]),
  carouselGroup: tone(90, 0.45, 6, [tri(520)]),
  carouselExpand: tone(100, 0.45, 6, [tri(660)]),
  carouselDifficulty: tone(70, 0.45, 7, [sine(780)]),
  leaderboardSwish: tone(160, 0.3, 4, [noise(0.6), sine(400, 0.2, 800)], 20),
  confirmSelection: tone(260, 0.55, 3.5, [tri(523), sine(784, 0.8)]),
  wedgePopIn: tone(200, 0.3, 4, [noise(0.7), sine(300, 0.5, 600)], 15),
  wedgePopOut: tone(180, 0.3, 4, [noise(0.7), sine(600, 0.5, 300)], 15),
  modColumnPopIn: tone(120, 0.4, 5, [sine(600, 1, 800)]),
  modOverlayPopOut: tone(160, 0.35, 4, [sine(700, 1, 300)]),

  // ---- 游玩 ----
  /** 暂停层 / 失败层的循环底噪：平包络、整数周期（110 Hz 与 165 Hz 在 2 s 内各是 220、330 个周期），首尾相接不爆音。 */
  pauseLoop: tone(2000, 0.25, 0, [sine(110, 0.5), sine(165, 0.3)], 1),
  skipConfirm: tone(150, 0.5, 5, [tri(600), sine(900, 0.6)]),
  resumeCountdown: tone(70, 0.4, 7, [sine(800)]),
  rankUp: tone(120, 0.4, 5, [sine(700, 1, 1000)]),
  rankDown: tone(120, 0.4, 5, [sine(700, 1, 450)]),

  // ---- 结算 ----
  resultsPopIn: tone(130, 0.4, 4, [sine(400, 1, 700)], 8),
  resultsPanelFocus: tone(150, 0.4, 5, [sine(500, 1, 800)]),
  resultsTopAppear: tone(180, 0.45, 5, [tri(900), sine(1350, 0.5)]),
  resultsSwooshUp: tone(450, 0.4, 2.5, [noise(0.7), sine(200, 0.4, 900)], 60),
  /** 填环期间的打点音（`AccuracyCircle` 的 score tick）：极短的高频点，间隔最短 18 ms 时仍不糊；调用方用播放速率把它整体抬高（音高 1 → 1 + 准确率）。 */
  resultsScoreTick: tone(24, 0.4, 9, [sine(1500), tri(3000, 0.25)], 1),
  resultsBadgeDink: tone(90, 0.45, 6, [sine(1200)]),
  resultsBadgeDinkMax: tone(140, 0.5, 4, [sine(1500), tri(2250, 0.5)]),
  resultsRankImpactFailD: tone(400, 0.55, 3, [sine(90), noise(0.9, 0.4)]),
  resultsRankImpactFail: tone(420, 0.55, 3, [sine(120), noise(0.9, 0.35)]),
  resultsRankImpactPass: tone(450, 0.6, 3, [sine(150), tri(300, 0.4), noise(0.9, 0.3)]),
  resultsRankImpactPassSS: tone(550, 0.6, 2.5, [sine(165), tri(330, 0.5), tri(660, 0.3), noise(0.9, 0.35)]),
  resultsApplauseD: tone(900, 0.4, 2, [noise(0.5)], 150),
  resultsApplauseC: tone(1200, 0.45, 1.8, [noise(0.45)], 150),
  resultsApplauseB: tone(1500, 0.5, 1.6, [noise(0.4)], 150),
  resultsApplauseA: tone(1800, 0.5, 1.5, [noise(0.35)], 150),
  resultsApplauseS: tone(2200, 0.55, 1.4, [noise(0.3)], 150),

  // ---- 文本框的打字反馈 ----
  keyPress1: tone(18, 0.3, 8, [noise(0.5), sine(1700, 0.2)]),
  keyPress2: tone(18, 0.3, 8, [noise(0.45), sine(1900, 0.2)]),
  keyPress3: tone(18, 0.3, 8, [noise(0.55), sine(2100, 0.2)]),
  keyPress4: tone(18, 0.3, 8, [noise(0.5), sine(1800, 0.2)]),
  keyCaps: tone(28, 0.35, 7, [noise(0.4), sine(900, 0.4)]),
  keyDelete: tone(26, 0.35, 7, [sine(800, 1, 500)]),
  keyConfirm: tone(60, 0.4, 6, [tri(1000), sine(1500, 0.5)]),
  keyInvalid: tone(80, 0.35, 5, [square(200)]),
  keyMove: tone(10, 0.2, 9, [sine(2200)]),
  keySelectChar: tone(16, 0.3, 8, [sine(1600)]),
  keySelectWord: tone(25, 0.3, 7, [sine(1400)]),
  keySelectAll: tone(60, 0.35, 6, [sine(1200, 1, 1800)]),
  keyDeselect: tone(50, 0.3, 6, [sine(1800, 1, 1200)]),
} satisfies Record<string, SoundSpec>

export type StaticSampleId = keyof typeof STATIC_SPECS
export type UiSampleId = StaticSampleId | `hover:${HoverSet}` | `select:${HoverSet}`

const staticSpecs: Record<string, SoundSpec> = STATIC_SPECS

/** 全部样本 id（单测穷举用）。 */
export const UI_SAMPLE_IDS: readonly UiSampleId[] = [
  ...(Object.keys(STATIC_SPECS) as StaticSampleId[]),
  ...HOVER_SETS.map((s): UiSampleId => `hover:${s}`),
  ...HOVER_SETS.map((s): UiSampleId => `select:${s}`),
]

export function uiSampleSpec(id: UiSampleId): SoundSpec {
  if (id.startsWith('hover:')) return hoverSpec(id.slice('hover:'.length) as HoverSet)
  if (id.startsWith('select:')) return selectSpec(id.slice('select:'.length) as HoverSet)
  return staticSpecs[id]!
}

/** 样本缓存：第一次取某个 id 时合成，之后返回同一段数据。`synthesize` 默认是 `uiSampleSpec` 接 `synthSoundSamples`；单测注入计数的假的。 */
export interface UiSampleCache {
  samples(id: UiSampleId): Int16Array
  has(id: UiSampleId): boolean
  /** 235：把别处（预合成的 Worker）算好的采样放进缓存；已经有了就保持原来那段，返回缓存里实际的那段。 */
  put(id: UiSampleId, samples: Int16Array): Int16Array
}

export function createUiSampleCache(synthesize: (id: UiSampleId) => Int16Array = (id) => synthSoundSamples(uiSampleSpec(id))): UiSampleCache {
  const cache = new Map<UiSampleId, Int16Array>()
  return {
    samples(id) {
      const cached = cache.get(id)
      if (cached) return cached
      const samples = synthesize(id)
      cache.set(id, samples)
      return samples
    },
    has: (id) => cache.has(id),
    put(id, samples) {
      const cached = cache.get(id)
      if (cached) return cached
      cache.set(id, samples)
      return samples
    },
  }
}

/** 进程内共享的一份缓存：界面音效播放（`uiSampleSamples`）与空闲期预合成（`uiSamplePrewarm.ts`）用的是同一份。 */
export const sharedUiSampleCache: UiSampleCache = createUiSampleCache()

/** 合成（第一次用到时才算，之后返回缓存）：16-bit 单声道，采样率 `SYNTH_SAMPLE_RATE`。 */
export function uiSampleSamples(id: UiSampleId): Int16Array {
  return sharedUiSampleCache.samples(id)
}
