// 主菜单 Triangles 开场动画（Intro）的纯时间轴——移植自官方
// `osu.Game/Screens/Menu/IntroTriangles.cs` 的 `TrianglesIntroSequence.LoadComplete()`
// （`$OW_REF_ROOT/osu` @ `pinned-b11b274d`，2026-07-17；该文件第 185–260 行，MIT）。
//
// 官方把整条时间轴写成一串 `using (BeginDelayedSequence(绝对时间点))`，到点触发一批动画
// （第 195 行的 `BeginAbsoluteSequence(0)` 是整条时间轴的零时刻）。本文件把同一个结构搬成一个
// **纯函数**：`introFrameAt(elapsedMs)` 接受「Intro 开始以来经过的毫秒数」，返回该瞬间整个 Intro
// 应该呈现的状态；所有 `BeginDelayedSequence(T)` 都退化成 `t >= T` 的判定（到点即视为已经进入
// 该阶段），与官方「到点触发」语义一致。
//
// 照抄的是**结构与绝对时序**（形状、时间点逐字一致），图形一律自绘。逐字搬运的官方常量写在
// `IntroTriangles.cs` 第 171–183 行（常量名沿用官方的 `text_1`…`logo_2` 语义）。
//
// 版权边界（CLAUDE.md「素材版权边界」，硬约束）：官方原版还带语音与主题曲音频——
//   - `Intro/welcome`（`IntroTriangles.cs` 第 49 行 `audio.Samples.Get(@"Intro/welcome")`）
//   - `Intro/seeya`（`IntroScreen.cs` 第 69 行 `SeeyaSampleName`）
//   以及该 Intro 自己的主题曲 `triangles.osz` / `IntroTriangles.BeatmapHash`（第 29–31 行）。
// 这些采样名/谱面哈希指向 `ppy.osu.Game.Resources`（贴图名/音效名永不可抄），因此本移植**只做
// 纯视觉时间轴，不含任何音频**——本文件不出现上述任何资源名，也不读取任何音频。

/** 官方 `text_1`（`IntroTriangles.cs` 第 171 行）。 */
export const INTRO_TEXT_1_MS = 200
/** 官方 `text_2`（第 172 行）。 */
export const INTRO_TEXT_2_MS = 400
/** 官方 `text_3`（第 173 行）。 */
export const INTRO_TEXT_3_MS = 700
/** 官方 `text_4`（第 174 行）。 */
export const INTRO_TEXT_4_MS = 900
/** 官方 `text_glitch`（第 175 行）。三角故障层开始淡入。 */
export const INTRO_TEXT_GLITCH_MS = 1060
/** 官方 `rulesets_1`（第 177 行）。欢迎文字/三角层在此淡出，模式图标行在此淡入并缩到 0.8。 */
export const INTRO_RULESETS_1_MS = 1450
/** 官方 `rulesets_2`（第 178 行）。模式图标行缩到 2。 */
export const INTRO_RULESETS_2_MS = 1650
/** 官方 `rulesets_3`（第 179 行）。模式图标行缩到 4。 */
export const INTRO_RULESETS_3_MS = 1850
/** 官方 `logo_scale_duration`（第 181 行）。lazer logo 剪影的缩放/进度动画总时长。 */
export const INTRO_LOGO_SCALE_DURATION_MS = 920
/** 官方 `logo_1`（第 182 行）。lazer logo 剪影淡入，模式图标行淡出。 */
export const INTRO_LOGO_1_MS = 2080
/** 官方 `logo_2 = logo_1 + logo_scale_duration`（第 183 行）= 3000：官方 `LoadMenu()` 在这一刻
 *  触发（第 246–259 行），调用方应结束 Intro、切到主菜单。 */
export const INTRO_LOGO_2_MS = INTRO_LOGO_1_MS + INTRO_LOGO_SCALE_DURATION_MS
/** Intro 的总时长：到达这一刻即 `complete`。 */
export const INTRO_TOTAL_MS = INTRO_LOGO_2_MS

/**
 * 欢迎文字的四段赋值（官方第 198/201/204/208 行的 `welcomeText.Text` 字面量），
 * 以及第 219 行 `welcomeText.FadeOut()` 之后「不再显示」的空态。
 */
export type IntroWelcomeText = '' | 'wel' | 'welcome' | 'welcome to' | 'welcome to osu!next'

export interface IntroFrame {
  /** 欢迎文字当前应显示的完整字符串（逐字对应官方 welcomeText.Text 在四个时间点的赋值）。 */
  readonly welcomeText: IntroWelcomeText
  /** 官方 rulesets_1(1450ms) 时 welcomeText/triangles 淡出——从这一刻起欢迎文字不再显示。 */
  readonly welcomeTextVisible: boolean
  /** 官方 text_glitch(1060ms) 淡入、rulesets_1(1450ms) 淡出的三角形故障层。 */
  readonly trianglesVisible: boolean
  /** 欢迎文字字距（px）：官方 :195 起始 Spacing 5，text_4 起 5000 ms 线性到 50（:208 `TransformTo(Spacing, (50,0), 5000)`）。 */
  readonly welcomeSpacing: number
  /** 官方 rulesets_1(1450ms) 淡入、logo_1(2080ms) 淡出的模式图标行。 */
  readonly rulesetsVisible: boolean
  /** 图标行自身的 Scale，**瞬切**（不是过渡）：rulesets_1 → 1、rulesets_2(1650ms) → 2、rulesets_3(1850ms) → 4
   *  （官方 :217、:225、:230 `rulesets.ScaleTo(n)` 无时长）；不可见时 0。 */
  readonly rulesetsScale: 0 | 1 | 2 | 4
  /** 图标行的 Spacing（官方 `TransformSpacingTo` 无时长，同样瞬切）：200 → 30 → 10；不可见时 0。 */
  readonly rulesetsSpacing: 0 | 200 | 30 | 10
  /** 外层容器 `rulesetsScale` 的缩放（线性）：1450 起 1000 ms 向 0.8；1850 起以当时的值（0.92）用 1000 ms 向 1.3，
   *  后一段顶掉前一段（osu-framework `TargetGroupingTransformTracker.UpdateTransforms` 的同成员覆盖）。 */
  readonly rulesetsOuterScale: number
  /** 官方 logo_1(2080ms) 起淡入的 lazer logo 剪影，logo_2(3000ms) 淡出并让位给真正的 osu! logo。 */
  readonly lazerLogoVisible: boolean
  /** lazer logo 的总缩放 = 内层（出现即 1.2，停 644 ms，再 InQuint 276 ms 收到 0.4）× 外层容器（1.2 → 1.0，InQuad 920 ms）；
   *  官方 :233-240。不可见时 0。 */
  readonly lazerLogoScale: number
  /** lazer logo 描画进度 0→1，logo_scale_duration 内线性（官方 :238 `Progress`）；不可见时 0。 */
  readonly lazerLogoProgress: number
  /** true = 已经到达/超过 INTRO_TOTAL_MS，调用方应该结束 Intro、切到主菜单。 */
  readonly complete: boolean
}

/**
 * 纯函数：给定「Intro 开始播放以来经过的毫秒数」，返回这一刻应呈现的状态。elapsedMs 为负数按 0 处理。
 * 每个阶段的判定用">="（到达该时间点即视为已经进入该阶段），与官方 BeginDelayedSequence 的"到点触发"语义一致。
 */
const inQuad = (x: number): number => x * x
const inQuint = (x: number): number => x * x * x * x * x
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x)
const lerp = (a: number, b: number, k: number): number => a + (b - a) * k

/** 官方 :208：Spacing 5 → 50，5000 ms，默认 Easing.None。 */
const WELCOME_SPACING_FROM = 5
const WELCOME_SPACING_TO = 50
const WELCOME_SPACING_MS = 5000
/** 官方 :215、:230：外层 rulesetsScale。 */
const RULESETS_OUTER_MS = 1000
/** 官方 :185-186。 */
const LOGO_SCALE_START = 1.2
const LOGO_SCALE_ADJUST = 0.8

export function introFrameAt(elapsedMs: number): IntroFrame {
  const t = Math.max(0, elapsedMs)

  // 官方第 197–208 行四段 `welcomeText.FadeIn().OnComplete(t => t.Text = ...)`。文字是**一次性赋值**
  // （不是逐字打字机），所以每个区间内是常量；区间左端点触发，用 `<` 上半界实现左闭右开。
  let welcomeText: IntroWelcomeText
  if (t < INTRO_TEXT_1_MS) welcomeText = ''
  else if (t < INTRO_TEXT_2_MS) welcomeText = 'wel'
  else if (t < INTRO_TEXT_3_MS) welcomeText = 'welcome'
  else if (t < INTRO_TEXT_4_MS) welcomeText = 'welcome to'
  // 官方第 208 行是 "welcome to osu!"；本仓显示名是 osu!next（347），这里换成本仓的名字，其余时序照官方。
  else welcomeText = 'welcome to osu!next'

  // 官方第 234 行 logo_1 的 `rulesets.FadeOut()`：模式图标行三级放大后，在 logo_1 时归零（已淡出）。
  let rulesetsScale: IntroFrame['rulesetsScale']
  let rulesetsSpacing: IntroFrame['rulesetsSpacing']
  if (t < INTRO_RULESETS_1_MS) [rulesetsScale, rulesetsSpacing] = [0, 0]
  else if (t < INTRO_RULESETS_2_MS) [rulesetsScale, rulesetsSpacing] = [1, 200]
  else if (t < INTRO_RULESETS_3_MS) [rulesetsScale, rulesetsSpacing] = [2, 30]
  else if (t < INTRO_LOGO_1_MS) [rulesetsScale, rulesetsSpacing] = [4, 10]
  else [rulesetsScale, rulesetsSpacing] = [0, 0]

  // 外层容器：1450 起 1 → 0.8（1000 ms 线性）；1850 起 0.92 → 1.3（1000 ms 线性，取代前一段）。
  let rulesetsOuterScale: number
  if (t < INTRO_RULESETS_3_MS) {
    rulesetsOuterScale = lerp(1, 0.8, clamp01((t - INTRO_RULESETS_1_MS) / RULESETS_OUTER_MS))
  } else {
    const from = lerp(1, 0.8, (INTRO_RULESETS_3_MS - INTRO_RULESETS_1_MS) / RULESETS_OUTER_MS)
    rulesetsOuterScale = lerp(from, 1.3, clamp01((t - INTRO_RULESETS_3_MS) / RULESETS_OUTER_MS))
  }

  const lazerLogoVisible = t >= INTRO_LOGO_1_MS && t < INTRO_LOGO_2_MS
  let lazerLogoScale = 0
  let lazerLogoProgress = 0
  if (lazerLogoVisible) {
    const x = (t - INTRO_LOGO_1_MS) / INTRO_LOGO_SCALE_DURATION_MS
    const holdMs = INTRO_LOGO_SCALE_DURATION_MS * 0.7
    const shrinkMs = INTRO_LOGO_SCALE_DURATION_MS * 0.3
    const inner =
      t - INTRO_LOGO_1_MS < holdMs
        ? LOGO_SCALE_START
        : LOGO_SCALE_START - LOGO_SCALE_ADJUST * inQuint(clamp01((t - INTRO_LOGO_1_MS - holdMs) / shrinkMs))
    const outer = LOGO_SCALE_START - LOGO_SCALE_ADJUST * 0.25 * inQuad(x)
    lazerLogoScale = inner * outer
    lazerLogoProgress = x
  }

  return {
    welcomeText,
    // 官方第 219 行：rulesets_1 时 `welcomeText.FadeOut().Expire()`。
    welcomeTextVisible: t < INTRO_RULESETS_1_MS,
    // 官方第 213 行淡入、第 220 行 `triangles.FadeOut().Expire()`。
    trianglesVisible: t >= INTRO_TEXT_GLITCH_MS && t < INTRO_RULESETS_1_MS,
    // 官方第 218 行 `rulesets.FadeIn()`、第 236 行 `rulesets.FadeOut()`。
    welcomeSpacing: lerp(WELCOME_SPACING_FROM, WELCOME_SPACING_TO, clamp01((t - INTRO_TEXT_4_MS) / WELCOME_SPACING_MS)),
    rulesetsVisible: t >= INTRO_RULESETS_1_MS && t < INTRO_LOGO_1_MS,
    rulesetsScale,
    rulesetsSpacing,
    rulesetsOuterScale,
    // 官方第 239 行 `lazerLogo.FadeIn()`、第 248 行 `lazerLogo.FadeOut()`。
    lazerLogoVisible,
    lazerLogoScale,
    lazerLogoProgress,
    // 官方第 246–259 行 logo_2 那一刻的 `LoadMenu()`。
    complete: t >= INTRO_TOTAL_MS,
  }
}
