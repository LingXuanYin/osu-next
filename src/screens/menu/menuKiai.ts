// 菜单屏 kiai 演出计算核。三个官方文件的 TypeScript 移植，全部来自 `$OW_REF_ROOT/osu`
// @ pinned-b11b274d（2026-07-17，tag `pinned-b11b274d`）：
//   - `osu.Game/Screens/Menu/MenuSideFlashes.cs`（侧翼闪光：OnNewBeat 的左右触发条件
//     + flash() 的 alpha 内联公式 + 七个常量，见该文件 29/36-42/101-108/117 行）；
//   - `osu.Game/Screens/Menu/KiaiMenuFountains.cs`（喷泉触发时机：Update() 的
//     「进入 kiai 且距 effectPoint 小于 500ms」判定 + Shoot() 的左右方向映射，见 34-40/46-59/62-80 行）；
//   - `osu.Game/Screens/Menu/StarFountain.cs`（喷泉粒子运动学：GetCurrentAngle() 的横向初速
//     随 Shoot 后经过的时间线性衰减 + ±60 随机抖动，见 39-48/82-88/103 行）。
//
// 与 `src/shell/beatSync.ts` 一样，本文件只放**纯函数**：不碰 DOM、不碰计时器、不持可变状态，
// 所有时间/随机数都从参数注入，可离线单测。真正的 rAF 循环与粒子系统是另一个（命令式）模块的职责。
//
// 单位约定：本移植的 alpha 用 0..1（官方 Drawable.Alpha 同为 0..1），唯一例外是
// `SIDE_FLASH_BOX_MAX_ALPHA`——官方那是个 0..255 色彩通道语义的常量，此处仅作存档。

// -------------------------------------------------------------------------------------------
// 侧翼闪光（MenuSideFlashes.cs）
// -------------------------------------------------------------------------------------------

/** 官方 `amplitude_dead_zone = 0.25f`（MenuSideFlashes.cs:36）：通道振幅低于此值不产生额外亮度。 */
import { Easing, applyEasing } from '../../storyboard/easing.ts'

export const SIDE_FLASH_AMPLITUDE_DEAD_ZONE = 0.25
/** 官方 `alpha_multiplier = (1 - amplitude_dead_zone) / 0.55f`（MenuSideFlashes.cs:37）。 */
export const SIDE_FLASH_ALPHA_MULTIPLIER = (1 - SIDE_FLASH_AMPLITUDE_DEAD_ZONE) / 0.55
/** 官方 `kiai_multiplier = (1 - amplitude_dead_zone * 0.95f) / 0.8f`（MenuSideFlashes.cs:38）。 */
export const SIDE_FLASH_KIAI_MULTIPLIER = (1 - SIDE_FLASH_AMPLITUDE_DEAD_ZONE * 0.95) / 0.8
/** 官方 `box_max_alpha = 200`（MenuSideFlashes.cs:40）。官方是 0..255 色彩通道语义，
 *  本移植的 alpha 用 0..1，仅保留常量存档，不直接参与计算。 */
export const SIDE_FLASH_BOX_MAX_ALPHA = 200
/** 官方 `box_fade_in_time = 65`（MenuSideFlashes.cs:41，毫秒；也是 `EarlyActivationMilliseconds`）。 */
export const SIDE_FLASH_BOX_FADE_IN_MS = 65
/** 官方 `box_width = 200`（MenuSideFlashes.cs:42）：单侧盒子基准宽度，绘制宽度再乘 `Intensity`。 */
export const SIDE_FLASH_BOX_WIDTH = 200
/** 官方 `Intensity => 2`（MenuSideFlashes.cs:29，virtual，默认值）。 */
export const SIDE_FLASH_INTENSITY = 2

/**
 * 官方 flash() 内联公式（MenuSideFlashes.cs:117）：
 * `Math.Clamp(0.1 + (channelAmplitude - amplitude_dead_zone) / (kiai ? kiai_multiplier : alpha_multiplier), 0.1, 1)`。
 *
 * `Math.Clamp(v, min, max)` 在本移植里展开成 `Math.min(max, Math.max(min, v))`，
 * 边界行为与官方一致（NaN 输入在 C#/JS 下都不满足 clamp 分支，原样透传；调用方保证振幅非 NaN）。
 */
export function sideFlashAlpha(channelAmplitude: number, kiai: boolean): number {
  const multiplier = kiai ? SIDE_FLASH_KIAI_MULTIPLIER : SIDE_FLASH_ALPHA_MULTIPLIER
  const raw = 0.1 + (channelAmplitude - SIDE_FLASH_AMPLITUDE_DEAD_ZONE) / multiplier
  return Math.min(1, Math.max(0.1, raw))
}

/**
 * 修复轮 2（leader 裁定 2026-09-23 item 1）：`sideFlashAlpha` 只算"这次该闪到多亮"（`flash()`
 * 的 `FadeTo` 目标值），官方实际的完整包络是两段（`MenuSideFlashes.cs:117-121`）：
 * ```
 * d.FadeTo(target, box_fade_in_time)   // 线性（FadeTo 不传 easing，默认 Easing.None=线性）攻击
 *  .Then()
 *  .FadeOut(beatLength, Easing.In)     // 从 target 衰减到 0，Easing.In 是二次方 ease-in
 * ```
 * `Easing.In` 的公式（`osu.Framework/Graphics/Transforms/DefaultEasingFunction.cs`：
 * `case Easing.In: case Easing.InQuad: return time * time;`）应用到 `FadeOut` 上等价于
 * `alpha(p) = target * (1 - p^2)`（`p` 是衰减阶段的归一化进度 `elapsed / duration`，
 * `FadeOut` 是"从当前值到 0"，`Easing.In` 决定的是**插值进度**而非数值本身的曲线形状）。
 *
 * `elapsedMs` 是"距这次触发（攻击阶段起点）过去了多久"。攻击阶段（`[0, box_fade_in_time]`）
 * 线性升到 `target`；衰减阶段（`[box_fade_in_time, box_fade_in_time + beatLength]`）按上面的
 * 二次方公式落回 0；再往后恒为 0（`Then()` 链式动画不会无限循环，下一拍触发时才会重新起播）。
 * `elapsedMs < 0`（尚未触发过，例如刚挂载还没等到第一拍）视为 0（未开始）。
 */
export function sideFlashEnvelopeAlpha(target: number, elapsedMs: number, beatLength: number): number {
  if (elapsedMs <= 0) return 0
  if (elapsedMs <= SIDE_FLASH_BOX_FADE_IN_MS) {
    return target * (elapsedMs / SIDE_FLASH_BOX_FADE_IN_MS)
  }
  const decayElapsed = elapsedMs - SIDE_FLASH_BOX_FADE_IN_MS
  if (!(beatLength > 0) || decayElapsed >= beatLength) return 0
  const p = decayElapsed / beatLength
  return target * (1 - p * p)
}

/**
 * 修复轮 2（leader 裁定 2026-09-23 item 2，撤回修复轮 1 的 `analyserByteAverage`）：官方
 * `ChannelAmplitudes.LeftChannel`/`RightChannel`（`osu.Framework/Audio/Track/ChannelAmplitudes.cs`）
 * 是 BASS 混音器给出的**这个声道当前的峰值电平**（0..1 float，逐样本取绝对值最大者），不是频谱的
 * 字节均值——核实方证伪：字节均值在窄带/低电平音频下结构性地落在 `amplitude_dead_zone`（0.25）
 * 以下，导致 `sideFlashAlpha` 永远钳在 0.1 下限，kiai/非 kiai 强度、甚至左右声道都看不出差别。
 *
 * Web Audio 里与"峰值电平"语义最接近的是 `AnalyserNode.getFloatTimeDomainData()`——它返回的是
 * 原始波形样本（-1..1 浮点，不是频谱），取这批样本绝对值的最大者即为这一瞬间的峰值，与 BASS
 * `ChannelAmplitudes` 的定义直接对应（都是时域峰值，不经过 FFT/dB 变换）。调用方仍然必须给两个
 * **独立**的声道各自一个 `AnalyserNode`（`jukebox.getLeftAnalyser()`/`getRightAnalyser()`，经
 * `ChannelSplitterNode` 真正拆开的两路），道理与修复轮 1 头注释相同。
 */
export function analyserPeakAmplitude(samples: Float32Array | ArrayLike<number>): number {
  let peak = 0
  for (let i = 0; i < samples.length; i++) {
    const abs = Math.abs(samples[i] ?? 0)
    if (abs > peak) peak = abs
  }
  return peak
}

/**
 * 官方 OnNewBeat 左盒触发条件（MenuSideFlashes.cs:106）：
 * `effectPoint.KiaiMode ? beatIndex % 2 == 0 : beatIndex % timingPoint.TimeSignature.Numerator == 0`。
 *
 * 官方 `OnNewBeat` 在 `beatIndex < 0` 时提前 return、两个盒子都不闪（MenuSideFlashes.cs:103），
 * 本函数只负责「若允许闪，应闪哪个盒子」，那个门槛由调用方在 `beatIndex >= 0` 时才调用本函数。
 *
 * kiai 时：偶数 beatIndex 触发左；非 kiai 时：`beatIndex % timeSignatureNumerator === 0`（小节起点）触发左。
 */
export function shouldFlashLeft(beatIndex: number, kiai: boolean, timeSignatureNumerator: number): boolean {
  return kiai ? beatIndex % 2 === 0 : beatIndex % timeSignatureNumerator === 0
}

/**
 * 官方 OnNewBeat 右盒触发条件（MenuSideFlashes.cs:108）：
 * `effectPoint.KiaiMode ? beatIndex % 2 == 1 : beatIndex % timingPoint.TimeSignature.Numerator == 0`。
 *
 * kiai 时：奇数 beatIndex 触发右；非 kiai 时与左盒用的是**同一个条件**（官方即是两者都取
 * `% timeSignature.Numerator == 0`，所以非 kiai 时左右永远同闪），注意这不等于把左盒条件取反。
 */
export function shouldFlashRight(beatIndex: number, kiai: boolean, timeSignatureNumerator: number): boolean {
  return kiai ? beatIndex % 2 === 1 : beatIndex % timeSignatureNumerator === 0
}

/**
 * 纯函数：给定谱面时间轴上的毫秒数、当前生效 timingPoint 的起始时间与 beatLength，算出当前所在
 * 的整数拍序号（可能为负——尚未到达第一个 timingPoint 时）。对应官方 `BeatSyncedContainer`
 * 递给 `OnNewBeat` 的 `beatIndex`：`floor((time - timingPoint.time) / beatLength)`，
 * 负数保留符号（官方也是 `beatIndex < 0` 判负，所以这里不做取模规整）。
 *
 * `beatLength <= 0`（病态数据）时返回 0，不产出 NaN/Infinity（与 `beatSync.ts` 的
 * `beatPhase` 同款防御写法）。
 */
export function computeBeatIndex(trackTimeMs: number, timingPointTimeMs: number, beatLength: number): number {
  if (!(beatLength > 0)) return 0
  return Math.floor((trackTimeMs - timingPointTimeMs) / beatLength)
}

// -------------------------------------------------------------------------------------------
// logo 频谱环 kiai 拍 alpha 脉冲（OsuLogo.cs，修复轮 5 item 5，核实第 4 轮一·5/五·2）
// -------------------------------------------------------------------------------------------

/** 官方 `visualizer_default_alpha = 0.5f`（OsuLogo.cs:97）——频谱环静息时的基准 alpha，与
 *  `LogoVisualiser.svelte` 的 `.logo-visualiser { opacity: 0.5 }` 是同一个数（那条 CSS 静态值
 *  在本轮之后改由 `alpha` prop 驱动，见该文件）。导出成常量供下面两个函数共用同一份数字来源。 */
export const LOGO_VISUALISER_DEFAULT_ALPHA = 0.5

/** 官方 `early_activation = 60`（OsuLogo.cs:103，毫秒，同时也是 `OsuLogo` 自己的
 *  `EarlyActivationMilliseconds`）——**与侧翼闪光的 `SIDE_FLASH_BOX_FADE_IN_MS=65`
 *  是两个不同 Drawable 各自的常量，数值恰好接近但不能合并**：`MenuSideFlashes`/`OsuLogo` 是
 *  官方两个独立的 `BeatSyncedContainer` 子类，各自的 `EarlyActivationMilliseconds` 互不影响。
 *  本移植复用 `menuKiai.ts` 里已经用 `SIDE_FLASH_BOX_FADE_IN_MS` 算出的"新拍"判定（`MainMenu.svelte`
 *  的 `earlyBeatIndex`），只在攻击阶段的持续时长上使用这个独立常量——5ms 的早触发时刻差异在这个
 *  时间尺度上不可感知，不值得为频谱环再单独维护一份提前查询逻辑（两套状态、两次 controlPoints
 *  查询），见 `MainMenu.svelte` kiaiTick() 头注释。 */
export const LOGO_VISUALISER_ALPHA_PULSE_ATTACK_MS = 60

/** 官方 `amplitudes.Maximum`（osu-framework `ChannelAmplitudes.cs`：
 *  `Maximum => Math.Max(LeftChannel, RightChannel)`）代入 `OsuLogo.OnNewBeat()`：
 *  `amplitudeAdjust = Math.Min(1, 0.4f + amplitudes.Maximum)`（OsuLogo.cs:299）。 */
export function logoVisualiserAmplitudeAdjust(leftAmplitude: number, rightAmplitude: number): number {
  return Math.min(1, 0.4 + Math.max(leftAmplitude, rightAmplitude))
}

/** 官方 `visualizer.FadeTo(visualizer_default_alpha * 1.8f * amplitudeAdjust, ...)`
 *  （OsuLogo.cs:340）——脉冲攻击阶段要冲到的目标 alpha。 */
export function logoVisualiserAlphaPulseTarget(amplitudeAdjust: number): number {
  return LOGO_VISUALISER_DEFAULT_ALPHA * 1.8 * amplitudeAdjust
}

/**
 * 官方 `OsuLogo.OnNewBeat()`（OsuLogo.cs:335-341）在 `effectPoint.KiaiMode` 为真时：
 * ```
 * visualizer.ClearTransforms();
 * visualizer.FadeTo(visualizer_default_alpha * 1.8f * amplitudeAdjust, early_activation, Easing.Out)
 *   .Then().FadeTo(visualizer_default_alpha, beatLength)
 * ```
 * 修复轮 6（核实第 5 轮一·5/二·3，更正）：`ClearTransforms()` 只是清掉排队中的过渡动画，
 * **不会把 `visualizer.Alpha` 重置成基准值**——紧接着的 `FadeTo(peak, ...)` 是"从当前这一刻
 * 的 `Alpha` 插值到 `peak`"，不是"从 `visualizer_default_alpha` 插值到 `peak`"。上一版实现
 * （修复轮 5）攻击阶段固定从基准 0.5 起跳，导致上一拍还没衰减完时下一拍触发那一帧会精确塌回
 * 0.5 再重新爬升——核实方 A/A2 两组实测都抓到了这个断层（例如 0.864→**0.500**→0.720→0.838）。
 * 攻击阶段（`[0, LOGO_VISUALISER_ALPHA_PULSE_ATTACK_MS]`）现在从调用方传入的 `startAlpha`
 * （触发那一刻、这次 `FadeTo` 开始前的实际 alpha 值）按 `Easing.Out`（`time*(2-time)`，见
 * `App.svelte` GameWideFlash 同款推导）升到 `peak`；衰减阶段（`[attack, attack+beatLength]`）
 * 仍然线性（官方 `FadeTo` 不传 easing 参数默认 `Easing.None`=线性，与 `sideFlashEnvelopeAlpha`
 * 衰减阶段用 `Easing.In` 不同，这里官方原文就是没传）落回**固定基准** `LOGO_VISUALISER_DEFAULT_
 * ALPHA`（衰减目标不受 `startAlpha` 影响，官方 `.Then().FadeTo(visualizer_default_alpha, ...)`
 * 写死的就是这个基准）；再往后恒为基准，直到下一拍重新触发。`elapsedMs <= 0`（尚未触发过）
 * 原样返回 `startAlpha`（调用方在从未触发过时应该传基准值本身，见 `MainMenu.svelte` 初始化）。
 *
 * **本移植省略官方 `flashLayer.Alpha < 0.4f` 这条门槛，但这不改变持续 kiai 下的行为**（视觉
 * 验证轮 8 发现上一版"比官方更频繁"的推测是错的，回参照树查证后更正；本轮再次更正下面这一条
 * 关于门槛持续时长的推测）：`flashLayer` 在 `OnNewBeat()` 里的 kiai 驱动 `FadeTo` 目标是
 * `0.2f * amplitudeAdjust`（`OsuLogo.cs:335`，`amplitudeAdjust` ≤1），恒 ≤0.2、永远够不到 0.4
 * 这个门槛——`flashLayer.Alpha` 唯一能摸到 0.4 的地方是点击 logo 的"impact"动画（`OsuLogo.cs:
 * 402-403`：`flashLayer.Alpha = 0.4f` 后 `FadeOut(1500, Easing.OutExpo)`）。**这层门槛只在点击
 * 那一刻附近的极短时间内生效，不是 1500ms**（framework `DefaultEasingFunction.cs` 的
 * `OutExpo(t) = 1 - 2^(-10t) + expo_offset·t`，`expo_offset = 2^-10 ≈ 0.000977`，`t` 是
 * `[0,1]` 归一化进度；代入 `FadeOut(1500, OutExpo)` 的第一帧（约 16.7ms 后，`t≈0.0111`）算出
 * `alpha ≈ 0.4×(1-0.0747) ≈ 0.370`，已经跌破 0.4——门槛在点击后不到一帧就重新打开，不是维持
 * 1500ms）。本项目的 logo 点击 impact 动画由 `MenuLogo.svelte` 的 `flashFiring`/`impactFiring`
 * 独立实现（`.menu-logo-flash`/`.menu-logo-impact`），不经过这个函数，因此这里不需要、也没有
 * 复刻 `flashLayer.Alpha<0.4` 这层门槛——省略它对"持续 kiai 播放下多久 pulse 一次"没有影响。
 */
export function logoVisualiserAlphaPulse(startAlpha: number, peak: number, elapsedMs: number, beatLength: number): number {
  if (elapsedMs <= 0) return startAlpha
  if (elapsedMs <= LOGO_VISUALISER_ALPHA_PULSE_ATTACK_MS) {
    const p = elapsedMs / LOGO_VISUALISER_ALPHA_PULSE_ATTACK_MS
    const eased = applyEasing(Easing.OutQuad, p)
    return startAlpha + (peak - startAlpha) * eased
  }
  const decayElapsed = elapsedMs - LOGO_VISUALISER_ALPHA_PULSE_ATTACK_MS
  if (!(beatLength > 0) || decayElapsed >= beatLength) return LOGO_VISUALISER_DEFAULT_ALPHA
  const p = decayElapsed / beatLength
  return peak + (LOGO_VISUALISER_DEFAULT_ALPHA - peak) * p
}

// -------------------------------------------------------------------------------------------
// 星幕喷泉触发时机（KiaiMenuFountains.cs）
// -------------------------------------------------------------------------------------------

/** 官方 `Math.Abs(... ) < 500`（KiaiMenuFountains.cs:54）：距 kiai 区间起点多近才算「刚进入」。 */
export const FOUNTAIN_NEAR_EFFECT_POINT_MS = 500

/** `KiaiMenuFountains` 的 `private bool isTriggered`（KiaiMenuFountains.cs:46）的不可变快照。 */
export interface FountainTriggerState {
  readonly isTriggered: boolean
}

export const INITIAL_FOUNTAIN_TRIGGER_STATE: FountainTriggerState = { isTriggered: false }

export interface FountainTriggerResult {
  readonly state: FountainTriggerState
  readonly shouldShoot: boolean
}

/**
 * 官方 Update()（KiaiMenuFountains.cs:48-60）：
 * ```
 * if (EffectPoint.KiaiMode && !isTriggered) {
 *     bool isNearEffectPoint = Math.Abs(BeatSyncSource.Clock.CurrentTime - EffectPoint.Time) < 500;
 *     if (isNearEffectPoint) Shoot();
 * }
 * isTriggered = EffectPoint.KiaiMode;
 * ```
 * 即：只在「从非 kiai 变为 kiai 的这一帧」（`isTriggered` 从 false 变 true 的那一次判断，用的是
 * 变化前的 `isTriggered`）且该帧时刻与 kiai 区间起点（`effectPointTimeMs`）的距离小于 500ms 时
 * 才发射；kiai 保持期间后续帧不会重复发射（因为 `isTriggered` 已经在上一帧被设为 true）；
 * 从 kiai 区间中段 seek 进来（此时 `isTriggered` 初始为 false，但 `|now - effectPointTimeMs| >= 500`）
 * 不发射。
 *
 * 官方在同一个 `Update()` 里先判 `EffectPoint.KiaiMode` 再读 `BeatSyncSource.Clock.CurrentTime`；
 * 本移植把两者都做成了入参，返回值里的 `state` 即官方该帧末尾写回的 `isTriggered`，调用方
 * 拿着它喂下一帧即可复现完整时序。
 */
export function stepFountainTrigger(
  state: FountainTriggerState,
  kiaiNow: boolean,
  nowMs: number,
  effectPointTimeMs: number,
): FountainTriggerResult {
  const shouldShoot = kiaiNow && !state.isTriggered && Math.abs(nowMs - effectPointTimeMs) < FOUNTAIN_NEAR_EFFECT_POINT_MS
  return { state: { isTriggered: kiaiNow }, shouldShoot }
}

/** 官方 `StarFountain.Shoot(int direction)` 的 `direction`：-1 左倾 / 0 居中 / 1 右倾。 */
export type FountainDirection = -1 | 0 | 1

/**
 * 官方 `RNG.Next(-1, 2)`（KiaiMenuFountains.cs:64）：三选一（-1/0/1），均匀分布。
 * 注入 `rng` 便于确定性测试（`rng()` 期望返回 `[0,1)` 均匀分布，同 `Math.random` 契约）。
 */
export function pickFountainDirection(rng: () => number = Math.random): FountainDirection {
  return (Math.floor(rng() * 3) - 1) as FountainDirection
}

/**
 * 官方 `KiaiMenuFountains.Shoot()` 的 switch（KiaiMenuFountains.cs:66-81）：
 *   direction -1 → 左 `Shoot(1)` / 右 `Shoot(-1)`；
 *   direction  0 → 左 `Shoot(0)` / 右 `Shoot(0)`；
 *   direction  1 → 左 `Shoot(-1)` / 右 `Shoot(1)`。
 * 即两座喷泉的初速方向总是相反（0 除外），从左倾切换到右倾时两侧同时反号。
 */
export function fountainShootTargets(direction: FountainDirection): { left: FountainDirection; right: FountainDirection } {
  if (direction === -1) return { left: 1, right: -1 }
  if (direction === 1) return { left: -1, right: 1 }
  return { left: 0, right: 0 }
}

// -------------------------------------------------------------------------------------------
// 喷泉粒子运动学（StarFountain.StarFountainSpewer）
// -------------------------------------------------------------------------------------------

/** 官方 `particle_duration_min = 300`（StarFountain.cs:39，毫秒，粒子寿命下界）。 */
export const FOUNTAIN_PARTICLE_DURATION_MIN = 300
/** 官方 `particle_duration_max = 1000`（StarFountain.cs:40，毫秒，粒子寿命上界，同时是 spewer 的容量基数）。 */
export const FOUNTAIN_PARTICLE_DURATION_MAX = 1000
/** 官方 `ShootDuration => 800`（StarFountain.cs:48，毫秒）：一次 Shoot 的横向速度衰减窗口。 */
export const FOUNTAIN_SHOOT_DURATION = 800
/** 官方 `x_velocity_from_direction = 500`（StarFountain.cs:85）：横向初速基准。 */
export const FOUNTAIN_X_VELOCITY_FROM_DIRECTION = 500
/** 官方 `x_velocity_random_variance = 60`（StarFountain.cs:84）：横向速度的 ± 抖动幅度。 */
export const FOUNTAIN_X_VELOCITY_RANDOM_VARIANCE = 60
/** 官方 `ParticleGravity => 800`（StarFountain.cs:46）：粒子重力（纵向），本移植仅存档，运动学归粒子系统。 */
export const FOUNTAIN_PARTICLE_GRAVITY = 800
/** 官方左台 `X = 250`（Anchor.BottomLeft，KiaiMenuFountains.cs:34）/ 右台 `X = -250`
 *  （Anchor.BottomRight，KiaiMenuFountains.cs:40）：两座喷泉相对屏幕左下/右下的横向锚点。 */
export const FOUNTAIN_X_ANCHOR = 250

/**
 * 官方 `GetCurrentAngle()`（StarFountain.cs:82-88）：
 * ```
 * LastShootDirection * x_velocity_from_direction * (1 - 2 * (Clock.CurrentTime - lastShootTime) / ShootDuration)
 *   + getRandomVariance(x_velocity_random_variance)
 * ```
 * 其中 `getRandomVariance(v) = RNG.NextSingle(-v, v)`（StarFountain.cs:103），本移植写成
 * `rng() * 2 * v - v`——均匀分布在 `[-v, v]`，`rng` 注入以便确定性测试。
 *
 * 时间轴：`elapsedSinceShootMs = 0` 时速度是 `direction * 500`；到半程（`ShootDuration/2`）时衰减
 * 到 0；到 `ShootDuration` 时到达 `-direction * 500`（反向满速）。
 *
 * 注意官方在 `lastShootTime` 为 null（尚未 Shoot 过）时用 `!.Value` 直接解引用会抛异常；
 * 本移植不复制这条：调用方（粒子系统）保证先 `Shoot` 再逐帧求值，本函数对任意
 * `elapsedSinceShootMs` 都只做纯算术。
 */
export function fountainParticleVelocityX(
  shootDirection: FountainDirection,
  elapsedSinceShootMs: number,
  rng: () => number = Math.random,
): number {
  const base = shootDirection * FOUNTAIN_X_VELOCITY_FROM_DIRECTION * (1 - 2 * (elapsedSinceShootMs / FOUNTAIN_SHOOT_DURATION))
  const variance = rng() * 2 * FOUNTAIN_X_VELOCITY_RANDOM_VARIANCE - FOUNTAIN_X_VELOCITY_RANDOM_VARIANCE
  return base + variance
}

/** 官方 `Velocity = new Vector2(GetCurrentAngle(), -1400 + getRandomVariance(100))`
 *  （StarFountain.cs:74，纵向分量）：`-1400` 是发射时的向上初速基准（osuTK/screen 坐标 Y 向下为正，
 *  负值即"向上"），`100` 是抖动幅度。本移植单独拆成常量供纵向位移换算复用。 */
export const FOUNTAIN_Y_VELOCITY_BASE = -1400
export const FOUNTAIN_Y_VELOCITY_RANDOM_VARIANCE = 100

/** 官方 `getRandomVariance()` 同款注入 rng 的纵向初速（StarFountain.cs:74/103）。 */
export function fountainParticleVelocityY(rng: () => number = Math.random): number {
  return FOUNTAIN_Y_VELOCITY_BASE + (rng() * 2 * FOUNTAIN_Y_VELOCITY_RANDOM_VARIANCE - FOUNTAIN_Y_VELOCITY_RANDOM_VARIANCE)
}

/** 官方 `Duration = RNG.NextSingle(particle_duration_min, particle_duration_max)`（StarFountain.cs:74）：一颗粒子的寿命，取一次 `rng`。主菜单（DOM）与游玩内（Pixi）两座喷泉共用。 */
export function fountainParticleDurationMs(rng: () => number): number {
  return FOUNTAIN_PARTICLE_DURATION_MIN + rng() * (FOUNTAIN_PARTICLE_DURATION_MAX - FOUNTAIN_PARTICLE_DURATION_MIN)
}

/** 官方 `EndScale = 2.2f + getRandomVariance(0.4f)`（StarFountain.cs:77）：取一次 `rng`。主菜单与游玩内两座喷泉共用。 */
export function fountainParticleEndScale(rng: () => number): number {
  return 2.2 + (rng() * 2 * 0.4 - 0.4)
}

/**
 * 修复轮 2（leader 裁定 2026-09-23 item 7，撤回"官方是标准抛体运动"的错误说法）：官方
 * `ParticleSpewer.FallingParticle.PositionAtTime()`（`osu.Game/Graphics/ParticleSpewer.cs:236-242`）：
 * ```
 * float progress = Math.Clamp(timeSinceStart / Duration, 0, 1);
 * var currentGravity = new Vector2(0, gravity * Duration / maxDuration * progress);
 * return StartPosition + (Velocity + currentGravity) * timeSinceStart / maxDuration;
 * ```
 * 这**不是**标准抛体运动的 `0.5*g*t²`——位移是按 `timeSinceStart / maxDuration` 归一化的（`maxDuration`
 * 是 spewer 的固定容量常数 `particle_duration_max = 1000`，**不是**这颗粒子自己的随机寿命
 * `Duration`），而纵向的"重力项"本身还额外按 `Duration/maxDuration*progress` 再缩放一次。
 * 代入 `progress = timeSinceStart/Duration`（`FallingParticle` 内部的 `progressAtTime`）展开
 * `Y` 分量：
 * ```
 * Y(t) = Y0 + Velocity.Y * (t/maxDuration) + gravity * Duration/maxDuration * (t/Duration) * (t/maxDuration)
 *      = Y0 + Velocity.Y * (t/maxDuration) + gravity * (t/maxDuration)²        // Duration 项相消
 * ```
 * 令 `τ = t/maxDuration`（`maxDuration=1000ms`，`t` 单位毫秒时 `τ = t/1000`，与"秒"数值上恰好
 * 相同）：`Y(τ) = Y0 + velocityY·τ + gravity·τ²`——**没有 `0.5` 系数**。`X` 分量没有重力项，
 * `X(τ) = X0 + velocityX·τ`，与之前的实现一致（数值上没有变化，无需修正）。
 *
 * `durationMs` 是这颗粒子自己的寿命（`RNG.NextSingle(300,1000)` 的一次采样）；求值时把
 * `timeSinceStart` 取为这颗粒子寿命终点（`= durationMs`，即它消失前的最后一刻），得到它一生的
 * 总位移，供 CSS 单段位移动画取端点用——`τ = durationMs / 1000`，`1000` 是 `maxDuration` 这个
 * 固定常数（凑巧等于 `FOUNTAIN_PARTICLE_DURATION_MAX`，两者概念不同但数值相同，不是巧合套用
 * 错误常量）。
 *
 * **验证**（`velocityY=-1400`、`gravity=800`）：`durationMs=1000`（`τ=1`）时
 * `dy = -1400*1 + 800*1² = -600`（上升 600px）；旧的 `0.5*g*t²` 公式会算出 `-1000`（核实方截图
 * 对比出的具体数字）。抛物线顶点在 `dY/dτ=0 → τ = -velocityY/(2*gravity) = 1400/1600 = 0.875`
 * （= 875ms），**在**粒子最长寿命 1000ms 以内——寿命够长的粒子确实会在有生之年越过顶点回落，
 * 不是此前误判的"永远只在上升段"。
 */

/**
 * 沿粒子寿命取任意进度处的位移。
 *
 * `fountainParticleDisplacement()` 只给出粒子"一生终点"（`progress=1`）那一个端点的位移；
 * 渲染层若只在这一个端点和原点之间做单段插值（两个关键帧），画出来的永远是一条直线段——
 * `X`/`Y` 被迫共用同一条时间曲线，只是沿线速度不均匀，不是真实的抛物线弧。真实轨迹是
 * `X` 分量对时间线性、`Y` 分量对时间二次（重力项），**只有沿寿命多点采样、逐点摆位，形状
 * 才会对**。
 *
 * 官方 `ParticleSpewer.FallingParticle.PositionAtTime()`（`osu.Game/Graphics/ParticleSpewer.cs:236-242`）：
 * ```
 * public Vector2 PositionAtTime(float timeSinceStart, float gravity, float maxDuration)
 * {
 *     float progress = progressAtTime(timeSinceStart);
 *     var currentGravity = new Vector2(0, gravity * Duration / maxDuration * progress);
 *     return StartPosition + (Velocity + currentGravity) * timeSinceStart / maxDuration;
 * }
 * private float progressAtTime(float timeSinceStart) => Math.Clamp(timeSinceStart / Duration, 0, 1);
 * ```
 * 本函数入参 `progress` 就是官方公式里的 `timeSinceStart / Duration`（调用方保证落在 `[0,1]`，
 * 因此不需要官方那层 `Math.Clamp`）。代入 `timeSinceStart = progress * durationMs`、
 * `maxDuration = FOUNTAIN_PARTICLE_DURATION_MAX` 展开后，`Duration` 项相消，得到
 * `τ = progress * durationMs / FOUNTAIN_PARTICLE_DURATION_MAX`，于是
 * `X(progress) = velocityX·τ`（没有重力项）、`Y(progress) = velocityY·τ + gravity·τ²`。
 * 与 `fountainParticleDisplacement()` 在 `progress=1` 处的公式完全一致——那正是本函数在
 * `progress=1` 时的特例。
 */
export function fountainParticlePositionAtProgress(
  velocityX: number,
  velocityY: number,
  durationMs: number,
  progress: number,
): { dx: number; dy: number } {
  const tau = (progress * durationMs) / FOUNTAIN_PARTICLE_DURATION_MAX
  return {
    dx: velocityX * tau,
    dy: velocityY * tau + FOUNTAIN_PARTICLE_GRAVITY * tau * tau,
  }
}

/**
 * 官方 `ScaleAtTime`（`osu.Game/Graphics/ParticleSpewer.cs:230`）：
 * ```
 * public float ScaleAtTime(float timeSinceStart) => (float)Interpolation.Lerp(1, EndScale, progressAtTime(timeSinceStart));
 * ```
 * 即 `Lerp(1, EndScale, progress) = 1 + (EndScale - 1) * progress`——起点缩放固定是 `1`
 * （不是渲染层此前写死、找不到官方依据的 `0.3`），终点是这颗粒子自己的 `EndScale`
 * （`2.2f ± 0.4f`，见 `StarFountain.cs:76`）。
 */
export function fountainParticleScaleAtProgress(endScale: number, progress: number): number {
  return 1 + (endScale - 1) * progress
}

/**
 * 官方 `AlphaAtTime`（`osu.Game/Graphics/ParticleSpewer.cs:226`）：
 * ```
 * public float AlphaAtTime(float timeSinceStart) => 1 - progressAtTime(timeSinceStart);
 * ```
 * 线性淡出：进度 `0` 时不透明度 `1`，进度 `1`（寿命终点）时不透明度 `0`。
 */
export function fountainParticleAlphaAtProgress(progress: number): number {
  return 1 - progress
}

/**
 * 粒子"一生终点"（`progress=1`，即它消失前最后一刻）那一个端点的位移——薄封装，公式与推导见
 * 上面 `fountainParticlePositionAtProgress` 的 JSDoc（此前这段大段推导注释直接写在本函数头上，
 * 修复轮 3 把可复用的逐点求值拆成独立函数后一并挪了过去）。仍单独导出：`menuKiai.test.mts`
 * 与历史调用点习惯只要"终点位移"这一个值时不必多传一个 `progress=1`。
 */
export function fountainParticleDisplacement(
  velocityX: number,
  velocityY: number,
  durationMs: number,
): { dx: number; dy: number } {
  return fountainParticlePositionAtProgress(velocityX, velocityY, durationMs, 1)
}

/**
 * 修复轮 4（leader 裁定 2026-09-24 item 5，核实方核实第 3 轮「其余官方对照」次要偏差）：官方
 * `CreateParticle()`（`StarFountain.cs:69-77`）：
 * ```
 * StartPosition = new Vector2(0, 50),
 * ```
 * 每颗粒子出生位置不是原点，而是原点正下方 50px（osuTK/screen 坐标 Y 向下为正）——喷泉台面本身
 * 略低于锚点，粒子从台面下方"钻出来"再升空，不是凭空从锚点本身冒出。`PositionAtTime()` 把
 * `StartPosition` 与速度积分项相加（`osu.Game/Graphics/ParticleSpewer.cs:238-241`，见
 * `fountainParticlePositionAtProgress` 头注释引用的同一段源码），即所有 progress（含 0）处的
 * 位移都要叠加这个常量偏移，不是只在起点应用一次就消失。
 */
export const FOUNTAIN_START_POSITION_X = 0
export const FOUNTAIN_START_POSITION_Y = 50

/**
 * 官方 `StartAngle = getRandomVariance(4)`、`EndAngle = getRandomVariance(2)`
 * （`StarFountain.cs:72/73`，`getRandomVariance(v) = RNG.NextSingle(-v, v)`）——单位是弧度：
 * `ParticleSpewerDrawNode.transformPosition()`（`ParticleSpewer.cs`）直接把 `AngleAtTime()` 的
 * 返回值喂给 `MathF.Cos`/`MathF.Sin`，全程没有任何角度→弧度的换算步骤，因此这两个方差本身就是
 * 弧度制（±4 rad ≈ ±229°、±2 rad ≈ ±114°——幅度确实很夸张，但这是字面源码值，不是"看起来合理"
 * 的推断）。
 */
export const FOUNTAIN_START_ANGLE_VARIANCE_RAD = 4
export const FOUNTAIN_END_ANGLE_VARIANCE_RAD = 2

/** 官方 `getRandomVariance()` 同款注入 rng 的起始自转角（`StarFountain.cs:72/103`），弧度制。 */
export function fountainParticleStartAngleRad(rng: () => number = Math.random): number {
  return rng() * 2 * FOUNTAIN_START_ANGLE_VARIANCE_RAD - FOUNTAIN_START_ANGLE_VARIANCE_RAD
}

/** 官方 `getRandomVariance()` 同款注入 rng 的终止自转角（`StarFountain.cs:73/103`），弧度制。 */
export function fountainParticleEndAngleRad(rng: () => number = Math.random): number {
  return rng() * 2 * FOUNTAIN_END_ANGLE_VARIANCE_RAD - FOUNTAIN_END_ANGLE_VARIANCE_RAD
}

/**
 * 官方 `AngleAtTime`（`osu.Game/Graphics/ParticleSpewer.cs`）：
 * ```
 * public float AngleAtTime(float timeSinceStart) => (float)Interpolation.Lerp(StartAngle, EndAngle, progressAtTime(timeSinceStart));
 * ```
 * 与 `fountainParticleScaleAtProgress` 同款线性插值，入参 `progress` 语义同
 * `fountainParticlePositionAtProgress`（调用方保证落在 `[0,1]`）。返回弧度；渲染层（CSS
 * `rotate()`）需要角度，换算是渲染层的职责，不属于这个纯数值核。
 */
export function fountainParticleAngleAtProgressRad(startAngleRad: number, endAngleRad: number, progress: number): number {
  return startAngleRad + (endAngleRad - startAngleRad) * progress
}
