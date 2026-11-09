// 谱面背景/视频背景的 dim/blur 数值模型 —— 纯函数，不碰 DOM。
//
// 37 号票范围边界：本文件只回答"这一帧的暗化/模糊数值该是多少"，不负责创建 Blob URL、不负责
// <video>/<img> 元素本身（36c 之后背景图由 `src/engine/backdrop/` 画进 Pixi 帧缓冲，视频接入是 37b）。
//
// 官方参照（`pinned-b11b274d`，两个常量分别来自）：
//   - `osu.Game/Configuration/OsuConfigManager.cs`：
//       `SetDefault(OsuSetting.DimLevel, 0.7, 0, 1, 0.01)`
//       `SetDefault(OsuSetting.BlurLevel, 0, 0, 1, 0.01)`
//   - `osu.Game/Screens/Backgrounds/BackgroundScreenBeatmap.cs`：`USER_BLUR_FACTOR = 25`
//   - `osu.Game/Screens/Play/PlayerLoader.cs`：`BACKGROUND_BLUR = 15`（`protected const float`）
//   - `osu.Game/Graphics/Containers/UserDimContainer.cs`：`BACKGROUND_FADE_DURATION = 800`（毫秒）
//
// dim 的实现：官方 `UserDimContainer.UpdateVisuals()` 是
// `dimContent.FadeColour(OsuColour.Gray(1f - DimLevel), ...)` —— 把内容整体乘一个灰阶颜色。
// 对着色相乘 `C * g`（g 是灰阶标量）与"整体覆盖一层不透明度为 `1-g` 的黑色再做 normal 混合"
// 在数学上恒等：`C*(1-a) + 0*a = C*(1-a)`，取 `a = 1-g` 即得 `C*g`。所以 `a = dim` ——
// 一层 `opacity: dim` 的纯黑覆盖层，是"灰阶淡色叠加"在 CSS 里的精确等价实现，不是近似。
//
// blur 的实现：官方是 osu!framework 的高斯模糊 shader，输入是"sigma"，不是 CSS `filter: blur()`
// 的像素半径——两者不是同一个模糊核，本模块**不追求模糊半径的像素级 parity**（SPEC 与本票验收条
// 都没有把它列为数值 parity 目标，只列了"默认值与官方一致"+"可调"）。这里把官方的 sigma 数值
// 直接当 CSS `blur()` 的 px 参数用，量级合理、可调性与默认值语义一致，比自造一套换算更可核对。
//
// 关键的相位区分（`osu.Game/Screens/Play/PlayerLoader.cs` 与 `Player.cs`）：
//   - loading（对应 PlayerLoader 展示准备画面期间）：`IgnoreUserSettings = true`、
//     `BlurAmount = BACKGROUND_BLUR(15)`。`PlayerLoader.cs` 本身从未写过 `DimWhenUserSettingsIgnored`。
//     ⚠️ **已核实但本模块选择不复现的一层官方机制**：`BackgroundScreenStack.Push()`
//     （`osu.Game/Screens/BackgroundScreenStack.cs`）在新旧背景 `Equals`（同一份 beatmap）时
//     直接丢弃新实例、复用旧实例——所以官方真实序列是 SongSelect 先把
//     `DimWhenUserSettingsIgnored.Value = 0.1f`（`SongSelect.cs`）写在**同一个**背景实例上，
//     进 PlayerLoader 时这份状态被原样带过来，loading 期 dim 实际是 **0.1**，不是 0。
//     本仓库的 `Gameplay.svelte` 与选歌页是两个独立组件、没有跨屏幕持久化的背景实例，
//     不存在"选歌页先调过一次"的前置状态，于是取 `Bindable<float>` 的裸默认值 0——
//     这是**已知偏离**：loading 期本模块给 0，官方在"选歌后立即开始游玩"这条最常见路径上给
//     0.1。差值只影响一个持续通常不到一秒的过渡相位，不影响 playing 相位的 dim/blur（那部分
//     是本票真正的验收目标），故未跟着补一份跨屏幕状态机去复现它。
//   - playing（对应 `Player.OnEntering`）：`IgnoreUserSettings = false`、`BlurAmount = 0`，
//     dim = 用户 dim 值，blur = `0 + userBlurLevel * USER_BLUR_FACTOR(25)`。

export const DEFAULT_DIM_LEVEL = 0.7
export const DEFAULT_BLUR_LEVEL = 0
export const USER_BLUR_FACTOR = 25
export const LOADING_BLUR_AMOUNT = 15
/** = `UserDimContainer.BACKGROUND_FADE_DURATION`，dim/blur 过渡到位所用的时长（毫秒）。 */
export const BACKGROUND_FADE_DURATION_MS = 800

export type BackgroundPhase = 'loading' | 'playing'

// ---- 16b：游玩前过渡屏上的背景压暗 ------------------------------------------------------------------------------------
// 官方 `PlayerLoader.cs:123-134`：`BackgroundBrightnessReduction = true` 时 `background.FadeColour(OsuColour.Gray(0.8f), 200)`
// （缺省 easing = 线性）；放行 / Esc 时设回 false，再 200 ms 回到白（`:418,:442`）；`Player.OnEntering` 里还有一句
// `b.FadeColour(Color4.White, 250)`（`Player.cs:1127-1131`），实际接手的是这一句。
//
// 它与上面 dim 是**两个独立的颜色乘数**（官方一个是背景自己的 `FadeColour`，一个是 `UserDimContainer` 的灰阶），所以这里不并进
// `computeBackgroundVisual`（那里 loading 相位的 dim 0、σ15 按票面裁定 12 保持不变）：压暗是背景之上的另一层黑色
// （`playerEntryLayers.ts`），`(1 - dim) × 亮度` 恰好是两个乘数的乘积。亮度值与时间轴见 `src/screens/loader/loaderTimeline.ts`
// （加载页进场）与 `playerEntry.ts`（放行后回白），本函数只做「亮度 → 压暗层的不透明度」这一步换算。

/** 亮度乘数（1 = 原样，0.8 = 压暗）→ 黑色压暗层的不透明度。夹紧到 [0, 1]，NaN 当作不压暗。 */
export function loaderBackgroundDimAlpha(brightness: number): number {
  if (Number.isNaN(brightness)) return 0
  return 1 - Math.min(1, Math.max(0, brightness))
}

export interface BackgroundVisual {
  /** 黑色覆盖层的 `opacity`，恒落在 [0, 1]。 */
  dimOpacity: number
  /** `filter: blur(<blurPx>px)` 的参数，恒 >= 0。 */
  blurPx: number
}

function clamp01(value: number): number {
  if (Number.isNaN(value)) return 0
  return Math.min(1, Math.max(0, value))
}

/**
 * 给定相位与用户设置，算出这一帧该用的 dim/blur。`userDimLevel`/`userBlurLevel` 允许传入
 * 超出 [0,1] 的脏值（未来 32 号票的设置存储在校验之前可能给出任意数），本函数自己夹紧，
 * 不依赖调用方已经夹过。
 */
export function computeBackgroundVisual(
  phase: BackgroundPhase,
  userDimLevel: number = DEFAULT_DIM_LEVEL,
  userBlurLevel: number = DEFAULT_BLUR_LEVEL,
): BackgroundVisual {
  if (phase === 'loading') {
    return { dimOpacity: 0, blurPx: LOADING_BLUR_AMOUNT }
  }
  return {
    dimOpacity: clamp01(userDimLevel),
    blurPx: clamp01(userBlurLevel) * USER_BLUR_FACTOR,
  }
}

/**
 * 谱面允许的视频扩展名 → MIME（与 `src/beatmap/parser.ts` 的 `VIDEO_EXTENSIONS` 同一个集合，
 * 该文件属于 08 号票所有，本模块不 import 它、只在注释里保持同步以避免漂移）。
 *
 * 注意：`.avi`/`.flv`/`.wmv`/`.mpg` 是官方 stable 时代遗留的谱面视频格式，Chromium **没有**内建
 * 解码器——即便 MIME 猜对了，`<video>` 仍会触发 `error` 事件。这不是本模块的 bug，是浏览器沙箱
 * 与桌面播放器能力差异的真实边界；视频接入（37b）时对 `error` 事件的兜底处理正是为这个
 * 真实存在的失败面服务的，不是防御性冗余。
 */
const VIDEO_MIME_BY_EXT: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo',
  '.flv': 'video/x-flv',
  '.wmv': 'video/x-ms-wmv',
  '.mpg': 'video/mpeg',
}

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf('.')
  return dot < 0 ? '' : filename.slice(dot).toLowerCase()
}

/** 已知视频扩展名 → MIME；未知返回 `null`（提示调用方"这个文件名不该走视频渲染路径"）。 */
export function guessVideoMimeType(filename: string): string | null {
  return VIDEO_MIME_BY_EXT[extensionOf(filename)] ?? null
}

/**
 * 视频背景应该显示的时间点（秒），只读谱面时钟、绝不反向影响它——16/37 号票共同的约束
 * ("视频不影响判定时钟")。`videoOffsetMs` 是 `beatmap.videoOffsetMs`（[Events] 里 Video 事件
 * 自带的偏移量），谱面时间轴的 0 点对应视频时间轴的 `-videoOffsetMs`。
 *
 * 负数结果夹到 0——谱面时间还没追上视频起点时，视频停在第一帧（而不是让 `<video>.currentTime`
 * 收到负值报错）。
 */
export function videoTimeSecondsFor(trackTimeMs: number, videoOffsetMs: number): number {
  return Math.max(0, (trackTimeMs - videoOffsetMs) / 1000)
}

/** 判定当前 `<video>.currentTime` 是否已经偏离目标足够远、需要一次硬 seek 纠正，而不是让原生
 *  播放自己追。300ms 的阈值给原生播放的正常抖动留够余量，同时仍能在暂停/跳进度/慢速设备丢帧后
 *  的合理时间内纠正回来。 */
export const VIDEO_DRIFT_CORRECTION_THRESHOLD_SECONDS = 0.3

export function videoNeedsResync(currentTimeSeconds: number, targetTimeSeconds: number): boolean {
  return Math.abs(currentTimeSeconds - targetTimeSeconds) > VIDEO_DRIFT_CORRECTION_THRESHOLD_SECONDS
}

/**
 * 视频这一帧该不该处于播放状态。纯函数化是因为朴素的 `if (isPlaying && el.paused) play()`
 * 有两个真实存在的死循环/抖动面（都是本模块自己发现、不是假设）：
 *
 *   1. **视频比音轨短**：播到末尾浏览器把 `<video>` 自己置为 paused（"ended"）。下一帧
 *      `isPlaying && el.paused` 仍为真 → 调 `play()` → 规范规定对已结束的视频 `play()`
 *      会跳回 0 重新播放 → `currentTime≈0` 对着几十秒之后的 `targetTimeSeconds` → 判定为漂移
 *      → 硬 seek 回目标 → 立刻又落回结尾 → 循环重启/跳变，直到整首歌结束。
 *   2. **谱面时间还没追上视频起点**（`videoOffsetMs` 为正，或 16 号票追加条目里"每一局默认路径"
 *      的负数前奏）：`videoTimeSecondsFor` 把目标夹到 0，但视频仍在 `play()` 状态下自己往前跑，
 *      跑出 0.3s 阈值就被硬 seek 拉回 0——在追上之前反复"跑一点→拽回 0"抖动。
 *
 * 两种情形都是"目标时间点还没到（第2类）或已经过去（第1类，`ended`）"，用同一条判据收口：
 * 只有目标时间点落在视频的有效区间内、且视频没播完，才应该播放；否则暂停（画面停在当前帧，
 * 不是黑屏——`ended` 时定格在最后一帧，未到起点时定格在第一帧，`videoTimeSecondsFor` 已经把
 * 后者的 `currentTime` 钉在 0）。
 */
export function videoShouldPlay(isPlaying: boolean, trackTimeMs: number, videoOffsetMs: number, ended: boolean): boolean {
  if (!isPlaying || ended) return false
  return trackTimeMs - videoOffsetMs >= 0
}

// ---- 43q 段 0：选歌页背景的数值 ----------------------------------------------------------------------------------------
// 官方 `osu.Game/Screens/Select/SongSelect.cs` 的 `updateBackgroundDim()`（:841-854）：选歌页忽略用户的压暗与模糊
// 等级（`IgnoreUserSettings = true`，:844）；压暗固定 `DimWhenUserSettingsIgnored = 0.1f`（:846）；模糊 = 设置开关
// `OsuSetting.SongSelectBackgroundBlur`（默认关，`osu.Game/Configuration/OsuConfigManager.cs:68`）打开且未在揭示时为 20
// （:853）。dim/blur 的数值约定与上面一致。

/** 选歌页的压暗等级（`SongSelect.cs:846`）。压暗不随按住揭示变化。 */
export const SELECT_DIM_LEVEL = 0.1
/** 选歌页模糊开关打开、未揭示时的 sigma（`SongSelect.cs:853`），固定强度，不随用户设置变化。 */
export const SELECT_BLUR_SIGMA = 20

/** 过渡的缓动：`linear` 是官方 `Easing.None`（框架缺省），`outQuint` 是 `Easing.OutQuint`。 */
export type BackgroundEasing = 'linear' | 'outQuint'

// 换图（`osu.Game/Screens/Backgrounds/BackgroundScreenBeatmap.cs:104-118`）：旧图 `FadeOut(250)` 后 `Expire()`，
// 新图 `FadeInFromZero(500, Easing.OutQuint)`。`FadeOut` 的缺省缓动是 `Easing.None`
// （`osu.Framework/Graphics/TransformableExtensions.cs:307`）。`Expire()` 把生命周期结束设在最后一个 transform 结束时
// （`osu.Framework/Graphics/Drawable.cs:2561`），所以旧图淡完才移除。
export const BACKGROUND_SWAP_FADE_OUT_MS = 250
export const BACKGROUND_SWAP_FADE_OUT_EASING: BackgroundEasing = 'linear'
export const BACKGROUND_SWAP_FADE_IN_MS = 500
export const BACKGROUND_SWAP_FADE_IN_EASING: BackgroundEasing = 'outQuint'

export interface SelectBackgroundInput {
  /** 设置里的「背景模糊」开关（默认关）。 */
  blurEnabled: boolean
  /** 按住揭示已生效：官方 `backgroundRevealActive`，即揭示 delegate 处于 Running 或 Complete（`SongSelect.cs:852`）。 */
  revealActive: boolean
}

/** 选歌页这一帧的 dim/blur（`SongSelect.cs:846`、`:853`）。 */
export function selectBackgroundVisual({ blurEnabled, revealActive }: SelectBackgroundInput): BackgroundVisual {
  return {
    dimOpacity: SELECT_DIM_LEVEL,
    blurPx: blurEnabled && !revealActive ? SELECT_BLUR_SIGMA : 0,
  }
}

