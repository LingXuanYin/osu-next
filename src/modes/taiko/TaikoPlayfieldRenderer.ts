// taiko playfield 的 Pixi 渲染器：把 `TaikoRuleset.objectStates` 的只读快照画成通栏顶部条 +
// 咚/咔音符 + 鼓卷 + 摇铃 + 判定反馈。镜像 `src/modes/osu/OsuPlayfieldRenderer.ts` 的既有分层
// （纯渲染，不认识判定逻辑本身），布局换算见 `layout.ts` 头注释——taiko 不复用
// `src/engine/PlayfieldTransform.ts`，直接在真实屏幕像素里排版。
//
// **可视对象一律池化复用，稳态每帧零新分配**：`acquireHit`/`acquireDrumRoll`/`acquireSwell`/
// `acquireFloatingText` 是各自唯一会 `new` 出新 Pixi 对象的地方，只在各自池空时才发生；
// `release*` 把对象放回池前先做同步重置。销毁遵守"皮肤纹理共享、自烘几何自毁"：note/鼓面用的
// 是 `skinTextureBridge` 缓存的共享 Texture，`sprite.destroy()` 用默认参数（不销毁纹理本身）；
// 摇铃的扩张环、目标环、中心圆是本实例自己烘的 `Graphics`，必须显式销毁。
//
// **25b 号票收口了此前的输入接缝缺口**（原头注释描述的"两条并行通道、taiko 键盘监听整局只挂一次、
// 时间戳没有排队延迟修正"）：
//   1. `toModelInput()` 现在**恒返回 `null`**，与 `CatchPlayfieldRenderer.ts` 同一处理——不是
//      "降级后备"。原先的设计是"按点击落在鼓面内圈/外圈猜 centreLeft/rimLeft"，但
//      `TAIKO_DEFAULTS`（`keybinds.ts`）本身就把 `mouseleft`/`mouseright` 绑到了
//      `centreLeft`/`rimLeft`——`src/engine/InputCapture.ts` 固定用 osu! 作用域，而 osu!
//      默认键位同样把 `mouseleft`/`mouseright` 绑到 `leftButton`/`rightButton`
//      （两边都是"默认键位"，不是玩家改键后才冲突）。一次鼠标点击会同时触发这里的猜测式 fallback
//      与 `attachInput()` 的真实键位解析，对 `ruleset.applyInput()` 各调一次——同一次物理点击
//      判两次（`TaikoRuleset` 头注释"25b 号票文件头注释：本仓不区分具体按键"排除不了这种重复，
//      两次调用是完全独立的两次判定输入）。`attachInput()` 已经用真实键位覆盖了鼠标输入（含
//      `mouseleft`/`mouseright` 默认绑定），不再需要这条基于画布坐标猜测的后备。
//   2. 真正的四键（含鼠标左右键）输入是 `attachInput()`——由 `registry.ts` 的
//      `attachModeSpecificInput('taiko', ...)` 在每次装配/重开时调用，随 `Gameplay.svelte` 的
//      `input`/`modeInput` 生命周期一起 attach/detach（不再是"整局只挂一次"）。键位读 32 号票
//      `resolveRulesetBindings(taikoScope, overrides)` + `matchActions`（不再硬编码 D/F/J/K），
//      时间戳用 `InputCapture.ts` 导出的 `correctedTrackTimeMs(eventTimeStampMs, clock)`——与
//      `InputCapture.ts`/`modes/catch/input.ts`/`modes/mania/input.ts` 共用同一份公式，
//      不再是"用上一帧 `trackTimeMs` 近似"的至多一帧抖动。

import { BufferImageSource, Container, FillGradient, Graphics, GraphicsPath, NineSliceSprite, Sprite, Text, Texture } from 'pixi.js'
import { canvasFontFamily, loadCanvasTextFonts } from '../../design/canvasText.ts'
import { TaikoRuleset, type TaikoAction, type TaikoObjectState, type TaikoHitState, type TaikoDrumRollState, type TaikoSwellState } from './TaikoRuleset.ts'
import { getSkinTexture, getSkinTextureSync, getSkinTextureScale } from './skinTextureBridge.ts'
import { applyEasing } from '../../storyboard/easing.ts'
import { computeTaikoLayout, type TaikoLayout } from './layout.ts'
import { bakeDrumGlow, DRUM_GLOW_TEXELS } from './drumGlowBake.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import type { ModeRenderer } from '../../engine/ModeRenderer.ts'
import type { ModeRuleset } from '../types.ts'
import { correctedTrackTimeMs, HeldActionTracker, PointerButtonsTracker } from '../../engine/InputCapture.ts'
import type { AudioClock } from '../../engine/AudioClock.ts'
import type { TaikoSingleTapGate, TaikoGateAction } from '../../mods/taikoSingleTapGate.ts'

/**
 * 24b 号票修复轮：`checkAction` 第三参——逐字对应
 * `playfield.HitObjectContainer.AliveObjects.FirstOrDefault(h => h.Result?.HasResult != true)`
 * （`TaikoModSingleTap.cs:90-93`，`pinned-b11b274d`）。核实方 verify-24b 报告 §4 指出的两处偏差
 * 已按官方源码改正：
 *   1. **判定完成的定义**：官方看的是 `Result?.HasResult`（主判定是否已出），不要求强音符的第二击
 *      也定型——`TaikoHitState.judged` 就是主判定（对照 `TaikoRuleset.ts` 的 `TaikoHitState` 字段
 *      注释："第一次命中主音符……"），不再 `&& obj.strongJudged`。改了之后：强音符主判已出、
 *      第二击还没打时，官方已经把"下一个物件"推进到后面那个普通音符（锁键恢复），本仓现在同样如此。
 *   2. **Alive 与否**：官方只看"已经滚入 playfield"的物件，不是谱面剩余的全部物件。本仓没有
 *      `AliveObjects` 概念，但渲染器算物件"出现"时刻的公式已经有了（见 `renderHit` 里
 *      `appearAt = obj.time - taikoObjectAppearLeadMs(…)`，三处 `render*` 与本函数共用同一条公式；22h-2 之前是
 *      `obj.time - timeRangeMs`（D207），18d（D225）起再加官方保守包围盒的 100 单位出场余量——官方的 `AliveObjects`
 *      就是按含余量的 `LifetimeStart` 判的，不是按 HD 的淡出起点 `S − preempt`）——
 *      直接复用它当"是否已存活"的判据：`trackTimeMs < obj.time - preempt_i` 时视为还没滚入，
 *      按官方语义此时 `AliveObjects` 里没有它，`FirstOrDefault` 落空 ⇒ 直接放行任意键的通道不成立，
 *      落回下面的同键/换键锁判断——修的正是"谱面中段出现空档时官方仍锁键、本仓误放行"那条偏差。
 *      物件按 `time` 升序排列（`objectStates` 既有不变量），第一个未判定物件不存活时，后面的
 *      物件同样不存活，直接返回 `false` 是安全的。
 */
export function nextUnjudgedIsStrongNonDrumRoll(objects: readonly TaikoObjectState[], trackTimeMs: number, timeRangeMs: number, entryRatio: number): boolean {
  // 22h-2（D207）：存活起点与渲染器的出现时刻同一条公式（每个物件按自己的滚动速度算 preempt）。
  // 18h（D258）：滚速是绝对标度（`TAIKO_BASE_SCROLL_PX_PER_MS`），不再以第一个物件为基准。
  // 18d（D225）：`entryRatio` = 出场余量 / 轨道宽（`taikoEntryMarginPx(barHeight) / (画布宽 − hitTargetX)`），与渲染器同一个量。
  for (const obj of objects) {
    // `Result?.HasResult`：hit 用主判定 `judged`（不看 `strongJudged`），drumroll 用
    // `containerJudged`，swell 用 `judged`——与 `TaikoRuleset.ts` 的 `isFullyResolved` 不再同形状
    // 是刻意的，官方这里没有"强音符第二击"这层区分。
    const resolved = obj.kind === 'hit' ? obj.judged : obj.kind === 'drumroll' ? obj.containerJudged : obj.judged
    if (resolved) continue
    if (trackTimeMs < obj.time - taikoObjectAppearLeadMs(timeRangeMs, obj.scrollPxPerMs, entryRatio)) return false
    return obj.kind === 'hit' && obj.isStrong
  }
  return false
}
import { resolveRulesetBindings, type RulesetScope } from '../../settings/keybinds.ts'
import { physicalKeyFromKeyboardEvent, buttonIndexToButtonsBit } from '../../settings/inputEvents.ts'
import { getSetting, subscribeSetting } from '../../settings/store.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { flashlightShapeOf, flashlightSmoothness, taikoHdAlphaForObject, visibilityIsBreakTime, type VisibilityConfig } from '../../mods/visibility.ts'
import { FlashlightField } from '../shared/flashlightField.ts'
import { FlashlightSizeDriver } from '../shared/flashlightDriver.ts'
import { installVisibilityHook, type CirclePieceReading, type DrumRollPixelRect, type DrumRollReading, type DrumRollTickReading, type TaikoDrumReading, type TaikoHitTargetReading, type TaikoSwellReading, type VisibilityObjectReading, type VisibilitySnapshot } from '../shared/visibilityHook.ts'
import { NO_VISIBILITY, type RendererOptions } from '../shared/visibilityWiring.ts'
import { TAIKO_PLAYFIELD_BASE_HEIGHT, taikoEntryMarginPx, taikoObjectAppearLeadMs, taikoObjectPreemptMs } from './taikoPreempt.ts'
import { TAIKO_BASE_SCROLL_PX_PER_MS } from './convert.ts'
import { advanceSwellExpanding, swellBodyJudgementFade, swellExpandingAlphaTarget, swellExpandingTargetScale, swellHitAlphaBump, swellTargetRingScale, SWELL_EXPANDING_INNER_ALPHA, SWELL_TARGET_RING_THICK_ALPHA, SWELL_TARGET_RING_THICK_BORDER, SWELL_TARGET_RING_THIN_BORDER } from './swellRings.ts'
import { argonTickPieceDiameter, ARGON_ICON_SIZE, TICK_HIT_DURATION_MS, tickHitTransform } from './drumRollTick.ts'
import { ICONS } from '../../shell/icons.ts'
import { advanceSwellCentreRotation, swellCentreRotationTargetDeg } from './swellRings.ts'
// 21e 1b-B1：失败掉落（官方 `FailAnimationContainer.cs`）与它的测试钩子；公共部分见 `shared/failDrop.ts`、`shared/failDropHook.ts`。
import { FAIL_DROP_OFFSET_Y, FailDropBook, applyFailDropAtCentre, failDropPose, resetFailDropTarget } from '../shared/failDrop.ts'
import { installFailDropHook, readFailDropContainer, type FailDropObjectReading, type FailDropSnapshot } from '../shared/failDropHook.ts'

// ---------------------------------------------------------------------------------------------------------------------------------
// 18e（D230）：物件尺寸的唯一出处。官方全部以 playfield 高（200 个局部单位，= 本仓的 `barHeight`）的比例定尺寸：
//   `DrawableHit.cs:79` `Size = (IsStrong ? DEFAULT_STRONG_SIZE : DEFAULT_SIZE)`（`RelativeSizeAxes = Both` + `FillMode.Fit`：正方形，边长 = 比例 × 容器高）；
//   `DrawableDrumRoll.cs:91` `Height = (同上)`（`RelativeSizeAxes = Y`）；`DrawableSwell.cs:67` `Size = baseSize = DEFAULT_SIZE`（`Update` 里乘 `Parent.RelativeChildSize`，taiko 里恒 1）；
//   容器是 `HitObjectContainer`（`TaikoPlayfield.cs:136-141` 的 `"Masked hit objects content"`，`RelativeSizeAxes = Both`，高 = playfield 高）。
// 本仓之前一律写 `barHeight × 0.5`、转盘 `× 0.42`，比官方大约 5%。官方是 C# `float`（`0.475f`），这里是 double：差异 < 1e-5 px。
// ---------------------------------------------------------------------------------------------------------------------------------

/** `TaikoHitObject.DEFAULT_SIZE`（`osu.Game.Rulesets.Taiko/Objects/TaikoHitObject.cs:17`）：普通物件的边长 / playfield 高。 */
export const TAIKO_DEFAULT_SIZE = 0.475
/** `TaikoStrongableHitObject.STRONG_SCALE`（`Objects/TaikoStrongableHitObject.cs:20`，`1 / 0.65f`）：大音符比普通音符放大这个倍率。 */
export const TAIKO_STRONG_SCALE = 1 / 0.65
/** `TaikoStrongableHitObject.DEFAULT_STRONG_SIZE`（`:25`，`DEFAULT_SIZE * STRONG_SCALE`）：大音符的边长 / playfield 高。 */
export const TAIKO_DEFAULT_STRONG_SIZE = TAIKO_DEFAULT_SIZE * TAIKO_STRONG_SCALE

/** 打击音符 / 鼓卷（含头圆）/ 判定圈外圈 的边长占 `barHeight` 的比例；强（strong）物件取 `DEFAULT_STRONG_SIZE`。 */
export function taikoObjectSizeRatio(isStrong: boolean): number {
  return isStrong ? TAIKO_DEFAULT_STRONG_SIZE : TAIKO_DEFAULT_SIZE
}

/** 官方 LegacyCirclePiece.cs circle_piece_size.Y——底色/overlay 各自显示尺寸相对这个基准做统一缩放。 */
const CIRCLE_PIECE_BASE = 128

const DON_TINT = 0xe0334d
const KAT_TINT = 0x2f9fe0
/** 鼓卷主体（内置胶囊 / 导入皮肤的主体、尾盖、头圆）的染色：四者同一个出处（官方 `DrawableDrumRoll.cs:199-205`：主体与头圆同一个 `AccentColour`）。 */
const DRUM_ROLL_TINT = 0xffb84d

/** 判定圈（`ArgonHitTarget.cs`，pinned-b11b274d）：内圈相对外圈的比例（`:57`，`DEFAULT_SIZE * 0.85f`）。 */
const HIT_TARGET_INNER_SCALE = 0.85
/** `ArgonHitTarget.cs:23` `border_thickness = 4f`：上下短条的宽（局部单位）；上条 `Y = −4`、下条 `Y = +4`（`:32,66`），超出容器的部分被 `Masking` 裁掉。 */
const HIT_TARGET_BORDER_UNITS = 4
/** 判定圈外圈 / 内圈的透明度（`ArgonHitTarget.cs:44,56`，白色、加色混合）。 */
const HIT_TARGET_CIRCLE_ALPHA = 0.1

/** 18e：输入鼓面（Argon `ArgonInputDrum`）。官方鼓面是 `INPUT_DRUM_WIDTH = 180` 宽的 `AspectContainer`（`TaikoPlayfield.cs:32`、`ArgonInputDrum.cs:20`），
 *  内容整体 `Scale = 0.9`（`:53`），所以外圈直径 = 180 × 0.9 = 162 单位 = `0.81 × barHeight`；本仓的 `layout.drumWidth` 就是那 180 单位。 */
const INPUT_DRUM_SCALE = 0.9
/** `ArgonInputDrum.cs:36` `rim_size = 0.3f`：内盘（咚）直径 = 外圈（咔）直径 × `(1 − rim_size)`（`:173,187` `Size = 1 − rim_size`）。 */
const INPUT_DRUM_RIM_SIZE = 0.3

/** 官方 `TaikoPlayfield.INPUT_DRUM_WIDTH`（`TaikoPlayfield.cs:32`）：鼓面区域宽 = 180 个局部单位 = 本仓的 `layout.drumWidth`。 */
const INPUT_DRUM_WIDTH_UNITS = 180

// ---------------------------------------------------------------------------------------------------------------------------------
// 18e（D250）：鼓面照官方 Argon 的两半、中缝与象限闪光（`ArgonInputDrum.cs`，pinned-b11b274d）。下列单位都是「鼓面局部单位」：
// 1 单位 = `drumWidth / 180 × 0.9` 像素（先按 `INPUT_DRUM_WIDTH` 铺 180 单位，再乘整体 `Scale 0.9`，`:53`）。
// ---------------------------------------------------------------------------------------------------------------------------------

const rgb = (r: number, g: number, b: number): number => (r << 16) | (g << 8) | b

/** 静止底色（`OsuColour.Gray(n / 255f)`）：外圈（咔）Gray(51)（`:149`）、内盘（咚）Gray(64)（`:171`）。 */
const DRUM_RIM_GRAY = rgb(51, 51, 51)
const DRUM_CENTRE_GRAY = rgb(64, 64, 64)
/** 中缝（`:46` `middle_split = 6` 单位宽，`:74-99`）：外圈段 Gray(38)（`:86`），内盘段 Gray(48)（`:94`，高 `1 − rim_size`）。 */
const DRUM_SPLIT_UNITS = 6
const DRUM_SPLIT_OUTER_GRAY = rgb(38, 38, 38)
const DRUM_SPLIT_INNER_GRAY = rgb(48, 48, 48)
/** 亮色（`:22-34`）：水平渐变（左 → 右）+ 发光色。咔：(227,248,255) → (198,245,255)、发光 (126,215,253) × `Opacity(0.66)`（`:162`）；咚：(255,227,236) → (255,198,211)、发光 (255,147,199)（不透明，`:184`）。 */
const RIM_HIT_FROM = rgb(227, 248, 255)
const RIM_HIT_TO = rgb(198, 245, 255)
const RIM_HIT_GLOW = rgb(126, 215, 253)
const RIM_HIT_GLOW_ALPHA = 0.66
const CENTRE_HIT_FROM = rgb(255, 227, 236)
const CENTRE_HIT_TO = rgb(255, 198, 211)
const CENTRE_HIT_GLOW = rgb(255, 147, 199)
const CENTRE_HIT_GLOW_ALPHA = 1
/** 发光半径 50 单位（`:163,185` `EdgeEffectParameters.Radius`）。osu-framework 的 Glow 边缘效果：加色混合（`CompositeDrawable.DrawNode.cs:140`），
 *  离边缘距离 d 处 alpha = `(1 − d / Radius)²`（`:134-135` 线性混合区 + `AlphaExponent = 2`；`sh_Masking.h:110`），圈内不挖空（`Hollow` 缺省 false）。
 *  这条曲线烘成一张径向纹理（`drumGlowBake.ts`），一个精灵一次加色混合；圆半径 / 发光半径的两个固定比例（咔 90 : 50、咚 63 : 50 单位）各烘一张。
 *  （此前用 32 层同心加色圆叠：每层单独在 RGBA8 里四舍五入，外圈的层不到 0.5 级就整层丢掉，真机读到比官方曲线暗约 20% 且在 80% 半径处截断，差分图里有台阶。） */
const DRUM_GLOW_RADIUS_UNITS = 50
/** 外圈（咔）半径 = 180 单位区域的一半 = 90 单位；内盘（咚）半径 = 外圈 × `1 − rim_size` = 63 单位。发光纹理的平台比例 = 圆半径 / (圆半径 + 发光半径)。 */
const DRUM_RIM_RADIUS_UNITS = 90
const DRUM_CENTRE_RADIUS_UNITS = 63
/** 半鼓的遮罩范围（`:132-134`）：宽 = 鼓面区域宽（180 单位），高 = `Height = 2f`（相对父级高）= 360 单位，给发光留位；以鼓面圆心为界，左半在 x ≤ 0，右半在 x ≥ 0。 */
const DRUM_HALF_EXTENT_UNITS = 180
/** 闪光时序（`:206-215`）：`FadeTo(min(alpha + 0.5, 1), 40, OutQuint)` 接 `FadeOut(750, OutQuint)`；走游玩时钟（`DrawableRuleset.cs:177-187`，鼓面在 `FrameStabilityContainer` 之下）。 */
const DRUM_FLASH_ALPHA_STEP = 0.5
const DRUM_FLASH_DOWN_MS = 40
const DRUM_FLASH_UP_MS = 750
/** `storyboard/easing.ts` `EASING_FUNCTIONS` 的数组下标（逐字对应 `Easing` 枚举序号）：13 = OutQuint。 */
const EASING_OUT_QUINT = 13

/** 把一个平台比例烘成发光纹理（预乘白 RGBA8；与 `flashlightField.ts` / `coverMask.ts` 同一个 `BufferImageSource` + `'premultiplied-alpha'` 写法）。 */
function bakeGlowTexture(plateau: number): Texture {
  return new Texture({ source: new BufferImageSource({ resource: bakeDrumGlow(plateau), width: DRUM_GLOW_TEXELS, height: DRUM_GLOW_TEXELS, alphaMode: 'premultiplied-alpha' }) })
}

/** 一个象限（半鼓 × 咔 / 咚）的闪光：容器（alpha 就是官方 `rimHit / centreHit` 的 `Alpha`）里先是发光，再是亮色圆盘。 */
interface DrumQuadrant {
  readonly flash: Container
  readonly glow: Sprite
  readonly body: Graphics
  /** 最近一次按下的游玩时间、按下那一刻的 alpha（`FadeTo` 的起点）、本次升到的峰值（`min(起点 + 0.5, 1)`）；`active` = 还在时序内。 */
  startMs: number
  fromAlpha: number
  peakAlpha: number
  active: boolean
}
interface DrumHalf {
  readonly container: Container
  readonly mask: Graphics
  readonly rimBase: Graphics
  readonly centreBase: Graphics
}

/**
 * 一个象限在游玩时间 `nowMs` 的 alpha：升段 `from → peak`（40 ms，OutQuint），接降段 `peak → 0`（750 ms，OutQuint）。
 * `nowMs < startMs` 返回 0（调用方在回退时丢弃这次闪光）。后一次按下的 `FadeTo` 会顶掉前一次尚未开始的降段
 * （`TargetGroupingTransformTracker.AddTransform`：移除之后开始的同属性变换），起点取按下那一刻的当前 alpha，所以连按叠加、封顶 1。
 */
function drumFlashAlpha(startMs: number, fromAlpha: number, peakAlpha: number, nowMs: number): number {
  const elapsed = nowMs - startMs
  if (elapsed < 0) return 0
  if (elapsed < DRUM_FLASH_DOWN_MS) return fromAlpha + (peakAlpha - fromAlpha) * applyEasing(EASING_OUT_QUINT, elapsed / DRUM_FLASH_DOWN_MS)
  const fade = elapsed - DRUM_FLASH_DOWN_MS
  if (fade >= DRUM_FLASH_UP_MS) return 0
  return peakAlpha * (1 - applyEasing(EASING_OUT_QUINT, fade / DRUM_FLASH_UP_MS))
}

/** 18g（D245）：中心圆的星号颜色。`ArgonSwellCirclePiece.cs:23-31` 的 `SpriteIcon` 没设 `Colour`，取缺省的白色。 */
const SWELL_CENTRE_STAR_COLOUR = 0xffffff
/** 18g（D245）：中心圆强调色的竖直渐变（`ArgonSwellCirclePiece.cs:18-21`）：顶 (240,201,0)、底 (167,139,0)。 */
const SWELL_ACCENT_TOP = 0xf0c900
const SWELL_ACCENT_BOTTOM = 0xa78b00
/** `ArgonCirclePiece.cs:62` 黑底 `Color4(0, 0, 0, 190)`；`:64-65` 外圈 20/70、内圈 5/70（圆环的边框厚度 = 相对值 × DrawSize.Y，`RingPiece.cs:37`）；`:38` 外圈颜色为 accent × 0.5 alpha。 */
const ARGON_CENTRE_BASE_ALPHA = 190 / 255
const ARGON_RING_OUTER_RELATIVE = 20 / 70
const ARGON_RING_INNER_RELATIVE = 5 / 70
const ARGON_RING_OUTER_ALPHA = 0.5
/** `ArgonSwellCirclePiece.cs:30` 星号 `Scale = (0.8, 1)`（横向压窄，和 tick 的 `ArgonTickPiece.cs:62` 同一个比例）。 */
const ARGON_ICON_SCALE_X = 0.8
/** 18g（D245）：扩张环的颜色（`OsuColour.cs:330` `YellowLight`，`DefaultSwell.cs:118`）与目标环粗边框的颜色（`OsuColour.cs:332` `YellowDark`，`DefaultSwell.cs:119`）。 */
const SWELL_EXPANDING_COLOUR = 0xffdd55
const SWELL_TARGET_COLOUR = 0xeeaa00
/** 修复轮 2：导入皮肤的摇铃贴图（`taiko-swell`，即导入的 `spinner-osu`）按修复轮之前的画法：图标直径 = 本体半径 × 1.1（本仓自己的画法，18e 之前就是 1.1），tint 为修复轮之前的 `0xffe066`。 */
const SWELL_LEGACY_ICON_PER_RADIUS = 1.1
const SWELL_LEGACY_ICON_TINT = 0xffe066
/** 18g（D246）：鼓卷 tick 的颜色。`ArgonTickPiece.cs` 与 `DrawableDrumRoll.cs` 都没给 tick 设颜色，取 Drawable 缺省的白色。 */
const DRUM_ROLL_TICK_COLOUR = 0xffffff
/** 18g（D246）：`ArgonTickPiece.cs:62` 非首个 tick 的 angle-left 图标 `Scale = (0.8, 1)`（横向压窄）。 */
const TICK_CHEVRON_SCALE_X = 0.8

/** 命中反馈淡出时长（`HitAnimations` 开启时）——纯观感缓冲，判定早已由 `TaikoRuleset` 定型。 */
const HIT_FADE_MS = 260
/** `HitAnimations` 关闭时 miss 的淡出时长（2.10 节：100ms→60ms）。 */
const MISS_FADE_MS_ANIM_OFF = 60
const MISS_FADE_MS_ANIM_ON = 100
/** 飘字反馈存活时长。 */
const FLOATING_TEXT_MS = 600

const TAIKO_SCOPE: RulesetScope = { ruleset: 'taiko', variant: 1 }

export interface TaikoInputHandle {
  detach(): void
  /** 强制松开当前所有持有中的键位（暂停/失焦时用）——大音符第二击的"必须持续按住"语义如果不在
   *  暂停前补发松开，恢复后会一直算"仍按住"。 */
  releaseAll(): void
}

interface HitVisual {
  readonly container: Container
  readonly sprite: Sprite
  readonly overlaySprite: Sprite
}

/**
 * 鼓卷的可视对象（18d）。容器原点 = 头部圆心（物件时刻的位置、轨道中线）；三个子对象互斥地显示：
 *   - 内置皮肤：`capsule`（九宫格，两端半圆按屏上半高、中段拉伸；官方 `ArgonElongatedCirclePiece` 的胶囊）；
 *   - 导入皮肤（`taiko-roll-middle` 存在，对应官方 `TaikoLegacySkinTransformer.cs:115-117` 的门）：`legacyBody` 拉满
 *     `[0, L]`，`legacyTail` 是可选的 `taiko-roll-end` 尾盖（缺图时官方的 `tailCircle` 是空纹理，什么也不画，本仓同样隐藏）。
 * 18e（D241）：导入皮肤路径再加一个**头圆**（`headSprite` + 可选 `headOverlay`）：官方 `DrawableDrumRoll.cs:132` 的 `createHeadPiece`
 *   在 `taiko-roll-middle` 存在时是一个 `LegacyCirclePiece`（`TaikoLegacySkinTransformer.cs:109-113`），即与打击音符同一套 `taikohitcircle` /
 *   overlay 贴图与同一套尺寸规则；圆心在头心（物件时刻、轨道中线），画在主体与尾盖之上（`Depth = -2`）。内置外观（Argon）不画头圆
 *   （`TaikoArgonSkinTransformer.cs` 不处理 `DrumRollHead`，落到 `Empty()`）。
 * 各层的 alpha 都挂在 `container` 上（亮暗过渡与淡出一处写）。
 */
interface DrumRollVisual {
  readonly container: Container
  readonly capsule: NineSliceSprite
  readonly legacyBody: Sprite
  readonly legacyTail: Sprite
  readonly headSprite: Sprite
  readonly headOverlay: Sprite
  /** 18g（D246）：tick 的图层（官方 `tickContainer`，`Depth = -1`：画在主体之上、头圆之下）与这一鼓卷自己的 tick 图形池（与鼓卷同生命周期）。 */
  readonly ticksLayer: Container
  readonly ticks: TickVisual[]
}

/** 18g（D246）：一个 Argon tick 图形（首个 tick 是圆，其余是 angle-left 的 V 形）。`graphics` 承载位置、alpha 与命中变换（`tickHitTransform`），
 *  `glyph` 是它的子图形：字形按墨迹框适配（`drawTick`），两套变换分层，互不覆盖。`drawn*` 记录上一次画出来的尺寸与形状，变了才重画。 */
interface TickVisual {
  readonly graphics: Container
  readonly glyph: Graphics
  drawnDiameter: number
  drawnFirst: boolean
}

/** `LegacyCirclePiece`（打击音符与鼓卷头圆共用）一次排版的结果：贴图与每层的显示尺寸（画布像素）。渲染器里只有一份可复用的实例（稳态零新分配）。 */
interface CirclePieceLayout {
  baseTexture: Texture
  overlayTexture: Texture | null
  baseWidth: number
  baseHeight: number
  overlayWidth: number
  overlayHeight: number
}

/** 任一 Pixi 显示对象的世界包围盒（钩子读数：真实 Pixi 状态，不是公式副本）。 */
function worldRect(target: Container): DrumRollPixelRect {
  const b = target.getBounds()
  return { left: b.minX, right: b.maxX, top: b.minY, bottom: b.maxY }
}

/**
 * 18g（D245/D246）：把一个 SVG 字形画成以原点居中、按官方 `SpriteIcon` 规则适配进 `box` × `box` 方框的图形（`SpriteIcon.cs:154-158`）：
 * 字形的墨迹框（`g.bounds`，绘制后的几何，不是 em 格）按 `min(box/墨迹宽, box/墨迹高)` 等比缩放，墨迹中心落在原点；再乘 `scaleX`（官方 `Scale = (0.8, 1)`）。
 * `g` 必须是专用的子图形（不挂别的变换）：这里用 pivot 与 scale 实现，调用前先复位。
 */
function drawGlyphFitted(g: Graphics, svgPath: string, box: number, scaleX: number, colour: number): void {
  g.clear().path(new GraphicsPath(svgPath)).fill({ color: colour })
  g.pivot.set(0, 0)
  g.scale.set(1, 1)
  g.position.set(0, 0)
  const b = g.bounds
  const inkW = b.maxX - b.minX
  const inkH = b.maxY - b.minY
  if (!(inkW > 0) || !(inkH > 0)) return
  const s = Math.min(box / inkW, box / inkH)
  g.pivot.set((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2)
  g.scale.set(s * scaleX, s)
}

/**
 * 18g（D245）：摇铃的判定时刻（官方 `HitStateUpdateTime`，`DrawableHitObject.cs:688`）。`TaikoSwellState` 没有判定时刻字段，这里从现有状态读：
 *   - 成功：完成摇铃的那一次按键。`TaikoRuleset.handleSwellPress` 先写 `pressLog` 再 `finalizeSwell(obj, true, timeMs)`，所以 `pressLog` 末尾的 `timeMs` 就是判定时刻；
 *   - 失败：官方在 `endTime` 之后的第一帧判定（`DrawableSwell.cs:135-155`）。这里取 `endTime`，与真实判定时刻至多相差一帧。
 * 未判定返回 null。
 */
function swellJudgedAtMs(obj: TaikoSwellState): number | null {
  if (!obj.judged) return null
  if (obj.result === HitResult.LargeBonus) {
    const last = obj.pressLog[obj.pressLog.length - 1]
    if (last) return last.timeMs
  }
  return obj.endTime
}

/** 鼓卷的几何（画布像素）：`computeDrumRollShape` 的结果。 */
export interface DrumRollShape {
  /** 头部半圆圆心 x = 物件时刻的位置。 */
  readonly headX: number
  /** 头尾圆心距离，恒 ≥ 0。 */
  readonly length: number
  /** 半径 = 半高；与 `length` 无关（端头不随长度变形）。 */
  readonly radius: number
  /** 胶囊的左右缘与总宽（`length + 2·radius` = 官方主件宽 `Parent.DrawSize.X + DrawHeight`）。 */
  readonly capsuleLeft: number
  readonly capsuleRight: number
  readonly capsuleWidth: number
}

/**
 * 18d（D224）：鼓卷胶囊的几何。官方：`DrawableTaikoHitObject.cs:129` 的 `OriginPosition => (DrawHeight/2, DrawHeight/2)`、
 * `DrawableDrumRoll.cs:182` 的 `Content.X = DrawHeight/2`、`ArgonElongatedCirclePiece.cs:30` 的 `Width = Parent.DrawSize.X + DrawHeight`
 * 三者叠加后，胶囊 = `[X − H/2, X + L + H/2]`，头尾半圆的圆心恰为物件时刻 `X` 与结束时刻 `X + L`（逐行推导见交付报告 ①）。
 * 竖直方向由容器 y（轨道中线）与精灵锚点 `0.5` 各出一半——**不再**额外减 `height/2`（D224 的双扣）。
 */
export function computeDrumRollShape(headX: number, tailX: number, height: number): DrumRollShape {
  const radius = Math.max(0, height) / 2
  const length = Math.max(0, tailX - headX)
  return { headX, length, radius, capsuleLeft: headX - radius, capsuleRight: headX + length + radius, capsuleWidth: length + 2 * radius }
}

/** 导入皮肤尾盖（`LegacyDrumRoll.cs:49-56`：`FillMode.Fit`、`Anchor = CentreRight`、`Origin = CentreLeft`）的显示尺寸。
 *  `Fit` 在 `L × H` 的父盒里保持贴图长宽比 `ar`：宽 = `min(L, H·ar)`，高 = 宽 / `ar`（`Drawable.cs:920-927`）。尾盖的左缘落在 `x = L`（结束时刻）。 */
export function computeLegacyRollTailSize(length: number, height: number, textureAspect: number): { width: number; height: number } {
  if (!(textureAspect > 0) || !Number.isFinite(textureAspect)) return { width: 0, height: 0 }
  const width = Math.min(Math.max(0, length), height * textureAspect)
  return { width, height: width / textureAspect }
}

interface SwellVisual {
  readonly container: Container
  /** 18g（D245）：官方 `DefaultSwell` 的扩张环（底层）与目标环（中层）；本体的中心圆（`centre`）在最上层。 */
  readonly expandingRing: Graphics
  readonly targetRing: Graphics
  /** 扩张环的阻尼状态（官方 `expandingRing.Scale.X` / `Alpha`）：每帧按游玩时间的增量推进，回退时直接到目标。 */
  expandingScale: number
  expandingAlpha: number
  /** 已经折进 `expandingAlpha` 的命中数（官方 `animateSwellProgress` 每次按键加一次）。 */
  hitsSeen: number
  /** 两环上一次画出来的半径（局部像素）；半径变了（resize）才重画。 */
  drawnRadius: number
  /**
   * 18g（D245）：中心圆（官方 `ArgonSwellCirclePiece`，即 `ArgonCirclePiece` 加星号）。`centre` 的原点在本体中心，整体绕它旋转；
   * `centreRotationDeg` 是官方 `centreCircle.Rotation` 的度数（阻尼状态，`DefaultSwell.cs:145-146`，回退时直接到目标）。
   */
  readonly centre: Container
  readonly centreBase: Graphics
  readonly centreRingOuter: Graphics
  readonly centreRingInner: Graphics
  readonly centreStar: Graphics
  centreRotationDeg: number
  /** 修复轮 2：导入皮肤的摇铃贴图（`taiko-swell`）；内置皮肤为 null（画中心圆）。与 `centre` 二选一挂在 `container` 上，子节点数都是 3。 */
  readonly icon: Sprite | null
}

interface FloatingTextVisual {
  readonly text: Text
}

type FailDropKind = 'hit' | 'drumRoll' | 'swell'

/** 21e 1b-B1：一个顶层物件套过失败掉落之后的枢轴与复原用的数。`frozenX/Y` 在套用那一帧定下、之后不变（官方 `originalPosition`，`FailAnimationContainer.cs:209`）；
 *  `x/y`、`baseScale` 是这一帧不失败时的值（画布像素；命中的弹跳、摇铃判定后的缩放已经算在里面）。同一个键换了容器（池里回收的另一件视觉）时重新冻结。 */
interface FailDropPivot {
  readonly kind: FailDropKind
  readonly index: number
  container: Container
  x: number
  y: number
  baseScale: number
  frozenX: number
  frozenY: number
}

function judgementLabel(result: HitResult | null): string {
  switch (result) {
    case HitResult.Great:
      return 'GREAT'
    case HitResult.Ok:
      return 'OK'
    case HitResult.Miss:
      return 'MISS'
    default:
      return ''
  }
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0
  return Math.max(0, Math.min(1, v))
}

/** 场景图里的世界 alpha：沿父链连乘每一层的 alpha（不依赖 Pixi 何时刷新 `worldAlpha` 缓存；21e 1b-B1 的判定文字读数用）。 */
function worldAlphaOf(c: Container): number {
  let a = 1
  for (let n: Container | null = c; n; n = n.parent) a *= n.alpha
  return a
}

/** 39d 修复轮 2：overlay 与大鼓贴图都是可选的（很多导入皮肤不提供，本仓默认皮肤完全没有）——
 *  用 `getSkinTexture()` 的必得路径会在解析不到时抛错，这里包一层 try/catch，解析不到就返回
 *  `null`（不是编码错误，是官方"这张图不存在"的正常路径，见 `LegacyCirclePiece.cs:53-64`
 *  `getDrawableFor` 可能返回 `null` 的语义）。 */
async function tryLoadOptionalTexture(elementName: string): Promise<Texture | null> {
  try {
    return await getSkinTexture(elementName)
  } catch {
    return null
  }
}

export class TaikoPlayfieldRenderer implements ModeRenderer {
  private readonly stage: Container
  /** 22h-2：所有池化物件（音符、鼓卷、摇铃）挂在这一层，FL 层是它的兄弟、在其上（裁定第 8 条）。21e 1b-B1：失败时整层淡出。 */
  private readonly objectsLayer: Container
  /** 21e 1b-B1：判定文字（飘字）层。官方判定文字在 `judgementContainer`（`TaikoPlayfield.cs:157`），画在所有物件之上、不随物件层淡出，所以挂在物件层之后。 */
  private readonly judgementLayer: Container
  private readonly bar: Graphics
  /** 18e：判定圈（Argon `ArgonHitTarget` 的本仓对应物）——外圈、内圈、上下两条短条各一个 Graphics，挂在这个容器下（钩子分别读真实包围盒）。 */
  private readonly hitTarget: Container
  private readonly hitTargetOuter: Graphics
  private readonly hitTargetInner: Graphics
  private readonly hitTargetUpper: Graphics
  private readonly hitTargetLower: Graphics
  /** 18e（D250）：输入鼓面（Argon `ArgonInputDrum`）= 左右两个半鼓（遮罩裁成半边）+ 中缝；每个半鼓里有咔（外圈）与咚（内盘）的静止底色与各自的亮色闪光层。 */
  private readonly drumBody: Container
  private readonly drumLeft: DrumHalf
  private readonly drumRight: DrumHalf
  private readonly drumSplitOuter: Graphics
  private readonly drumSplitInner: Graphics
  private readonly drumQuadrants = {} as Record<TaikoAction, DrumQuadrant>
  private readonly drumQuadrantList: DrumQuadrant[] = []
  /** 亮色渐变（水平，左 → 右）。右半鼓的图形整体转了 π（见 `createDrumHalf`），所以右半用色标反过来的一份，转完之后看到的仍是 左 → 右 = 起色 → 止色。 */
  private readonly rimHitGradient: FillGradient
  private readonly centreHitGradient: FillGradient
  private readonly rimHitGradientRight: FillGradient
  private readonly centreHitGradientRight: FillGradient
  /** 18g（D245）：摇铃中心圆的强调色（`ArgonSwellCirclePiece.cs:18-21` 的竖直渐变，顶 → 底）。渲染器共用一份，dispose 时销毁。 */
  private readonly swellAccentFill: FillGradient
  /** 发光的径向纹理（`drumGlowBake.ts`）：咔、咚各一张（平台比例不同），四个象限里的发光精灵共用。 */
  private readonly rimGlowTexture: Texture
  private readonly centreGlowTexture: Texture

  private layout: TaikoLayout
  /** 画布宽度（CSS 像素）：构造与 `resize()` 传进来的值，是轨道右缘 `layoutStatic()`、音符进场位置 `render()` 的唯一来源。
   *  18c（D219）之前这个量靠 `bar` 图形的宽度「代表」，首次布局时图形为空、落到占位值 800，`resize()` 又从不更新它，轨道于是恒停在 x = 800。 */
  private canvasWidth: number

  private readonly hitPool: HitVisual[] = []
  private readonly hitAssigned = new Map<number, HitVisual>()
  /** 39d 修复轮 2：overlay/大鼓是可选贴图，解析不到时值是 `null`——跟 `hitAssigned`/`hitPool`
   *  这类"确定存在"的资源分开存，取值时要判空。只在 `create()` 里 await 一次，渲染帧内同步读。 */
  private readonly optionalTextures: Map<string, Texture | null>
  private readonly drumRollPool: DrumRollVisual[] = []
  private readonly drumRollAssigned = new Map<number, DrumRollVisual>()
  /** 18d：鼓卷是否走导入皮肤的 legacy 形态（`taiko-roll-middle` 存在）。皮肤在构造时就已定，游玩中不会换（换皮肤会让同步取纹理抛错，既有约束）。
   *  官方对应：`TaikoLegacySkinTransformer.cs:115-117`，`taiko-roll-middle` 存在才返回 `LegacyDrumRoll`，否则回落默认实现。 */
  private readonly legacyRoll: boolean
  /** 修复轮 2：摇铃是否画导入皮肤的贴图（`taiko-swell`，即导入的 `spinner-osu`）。有定义值时画贴图、不画 Argon 中心圆；判法与 `legacyRoll` 同一套（`getSkinTextureScale`），构造时定。 */
  private readonly legacySwell: boolean
  /** 18e（D241）：鼓卷是否画头圆。官方 `TaikoLegacySkinTransformer.cs:109-113`：`taiko-roll-middle` 存在 → `LegacyCirclePiece`（用 `taikohitcircle` 系贴图）。
   *  本仓没有官方的分层皮肤回落（导入皮肤缺 `taikohitcircle` 时 `taiko-don` 会解析到内置贴图），那种情形不画头圆，免得在导入皮肤的主体上拼一个内置圆。 */
  private readonly legacyHead: boolean
  /** 打击音符与鼓卷头圆共用的排版结果（`layoutCirclePiece` 每次覆写，稳态零新分配）。 */
  private readonly circleLayout: CirclePieceLayout = { baseTexture: Texture.EMPTY, overlayTexture: null, baseWidth: 0, baseHeight: 0, overlayWidth: 0, overlayHeight: 0 }
  /** 尾盖贴图（`taiko-roll-end`）；只在 `legacyRoll` 为真且皮肤带这张图时非空。缺图时官方的 `tailCircle` 是空纹理，什么也不画。 */
  private readonly rollEndTexture: Texture | null
  private readonly swellPool: SwellVisual[] = []
  private readonly swellAssigned = new Map<number, SwellVisual>()
  private readonly floatingTextPool: FloatingTextVisual[] = []
  private readonly floatingTextActive: { visual: FloatingTextVisual; spawnedAtMs: number; baseY: number }[] = []
  private readonly spawnedFloatingText = new Set<string>()

  /** D208：每帧复用的「本帧仍可见」集合（`render()` 开头 `.clear()`），不再每帧 `new Set`。 */
  private readonly stillVisibleHits = new Set<number>()
  private readonly stillVisibleRolls = new Set<number>()
  private readonly stillVisibleSwells = new Set<number>()
  /** 22h-2：可见性配置（HD / FL）；没有可见性类 mod 时是 `NO_VISIBILITY`，渲染行为与 22h-2 之前一致（D207 的出现时刻除外）。 */
  private readonly visibility: VisibilityConfig
  private readonly flField: FlashlightField | null
  private readonly flDriver: FlashlightSizeDriver | null
  /** 最近一次 `render()` 收到的 ruleset 与谱面时间，只供测试钩子读。 */
  private lastObjects: readonly TaikoObjectState[] = []
  private lastTrackTimeMs = 0
  /** 18g（D245）：上一次 `render()` 收到的游玩时间，用来算摇铃扩张环阻尼的帧间增量（官方 `Math.Abs(Time.Elapsed)`）。第一帧为 null（增量记 0）；暂停时两帧相等，增量为 0。 */
  private lastDampTrackTimeMs: number | null = null
  private readonly removeVisibilityHook: () => void
  /** 21e 1b-B1：失败掉落的状态簿（起点、终态、每个顶层物件的 θ 与起点）。见 `shared/failDrop.ts`。 */
  private readonly failBook = new FailDropBook()
  /** 21e 1b-B1：套过掉落的顶层物件的枢轴与复原数，键同 `failBook`（`hit:<序号>`、`drumRoll:<序号>`、`swell:<序号>`）。 */
  private readonly failPivots = new Map<string, FailDropPivot>()
  private readonly removeFailDropHook: () => void

  /** 2.10 节：命中动画总开关，默认开。关闭时 miss 淡出缩短、命中态跳过弹跳序列。 */
  hitAnimations = true

  /** 见 `ModeRenderer.setInputEnabled`。默认 true——`attachInput()` 装配的键盘监听不看
   *  `playState`（那不是它的职责，判定那一半由 `replay/patch.ts` 统一挡），这个闸门单独负责
   *  "暂停/重看期间按键不该把鼓面点亮"这个纯观感问题。 */
  private inputEnabled = true

  setInputEnabled(enabled: boolean): void {
    this.inputEnabled = enabled
  }

  /** 24b 号票：taiko Single Tap（SG）门——`Gameplay.svelte` 在装配/重开/关闭 mod 时调用，
   *  `null` 即关闭（`attachInput()` 里读到 `null` 直接放行，等价于未装 mod）。 */
  private singleTapGate: TaikoSingleTapGate | null = null
  private lastGateTrackTimeMs = -Infinity

  setSingleTapGate(gate: TaikoSingleTapGate | null): void {
    this.singleTapGate = gate
    this.lastGateTrackTimeMs = -Infinity
  }

  /**
   * 21e 1b-B1：失败开始 / 返回键终态 / 复原（见 `ModeRenderer.setFailDrop`）。第一次传非 null 时，失败那一刻已在场（最近一次渲染里分配到视觉）的顶层物件各记一条；
   * 之后才进场的，在它第一次被画出来的那一帧记。`null` 时物件层透明度回到 1，套过掉落的容器当场复原（旋转、缩放回恒等，位置回到这一帧的自然位置）。
   */
  setFailDrop(state: { failStartTrackMs: number; terminal: boolean } | null): void {
    if (state === null) {
      this.failBook.set(null)
      for (const pivot of this.failPivots.values()) {
        if (this.assignedContainerOf(pivot.kind, pivot.index) !== pivot.container) continue
        pivot.container.position.set(pivot.x, pivot.y)
        pivot.container.rotation = 0
        pivot.container.scale.set(pivot.baseScale)
      }
      this.failPivots.clear()
      this.objectsLayer.alpha = 1
      return
    }
    this.failBook.set(state, this.failBook.active ? undefined : this.presentFailKeys())
  }

  private constructor(stage: Container, initialWidth: number, initialHeight: number, optionalTextures: Map<string, Texture | null>, visibility: VisibilityConfig = NO_VISIBILITY) {
    this.stage = stage
    this.canvasWidth = initialWidth
    this.layout = computeTaikoLayout(initialWidth, initialHeight)
    this.optionalTextures = optionalTextures
    this.visibility = visibility
    this.legacyRoll = getSkinTextureScale('taiko-rollbody') !== undefined
    this.legacySwell = getSkinTextureScale('taiko-swell') !== undefined
    this.legacyHead = this.legacyRoll && getSkinTextureScale('taiko-don') !== undefined
    this.rollEndTexture = this.legacyRoll ? optionalTextures.get('taiko-roll-end') ?? null : null

    this.bar = new Graphics()
    this.hitTarget = new Container()
    this.hitTarget.label = 'taiko-hit-target'
    this.hitTargetOuter = new Graphics()
    this.hitTargetInner = new Graphics()
    this.hitTargetUpper = new Graphics()
    this.hitTargetLower = new Graphics()
    // 官方 `ArgonHitTarget`：只有外圈 / 内圈是 `BlendingParameters.Additive` + `Alpha = 0.1`、白色（`:42-44,55-56`）；
    // 两条短条（`Circle`，`:26-35,61-69`）没设 `Blending`（framework 缺省 `Inherit`，父级一路到根是普通混合）、也没设 `Alpha` / `Colour`：不透明白色。
    // 短条保持 Pixi 的默认混合模式 'inherit'（同样继承父级，根是普通混合）。
    for (const circle of [this.hitTargetOuter, this.hitTargetInner]) circle.blendMode = 'add'
    this.hitTarget.addChild(this.hitTargetUpper, this.hitTargetOuter, this.hitTargetInner, this.hitTargetLower)
    // 18e（D250）：鼓面纯色几何，不再用 `taiko-don` / `taiko-kat` 贴图（它们仍是打击音符的贴图，见 `layoutCirclePiece`）。
    // 官方 `ArgonInputDrum.cs:56-99`：左半、右半（各自 `Masking`）→ 中缝（圆形遮罩里的两条竖条）；半鼓里按官方顺序是 咔底（Gray 51）、咔亮、咚底（Gray 64）、咚亮（`:146-189`）。
    this.drumBody = new Container()
    this.drumBody.label = 'taiko-drum'
    this.rimHitGradient = new FillGradient({ type: 'linear', start: { x: 0, y: 0 }, end: { x: 1, y: 0 }, colorStops: [{ offset: 0, color: RIM_HIT_FROM }, { offset: 1, color: RIM_HIT_TO }] })
    this.centreHitGradient = new FillGradient({ type: 'linear', start: { x: 0, y: 0 }, end: { x: 1, y: 0 }, colorStops: [{ offset: 0, color: CENTRE_HIT_FROM }, { offset: 1, color: CENTRE_HIT_TO }] })
    this.rimHitGradientRight = new FillGradient({ type: 'linear', start: { x: 0, y: 0 }, end: { x: 1, y: 0 }, colorStops: [{ offset: 0, color: RIM_HIT_TO }, { offset: 1, color: RIM_HIT_FROM }] })
    this.centreHitGradientRight = new FillGradient({ type: 'linear', start: { x: 0, y: 0 }, end: { x: 1, y: 0 }, colorStops: [{ offset: 0, color: CENTRE_HIT_TO }, { offset: 1, color: CENTRE_HIT_FROM }] })
    this.swellAccentFill = new FillGradient({ type: 'linear', start: { x: 0, y: 0 }, end: { x: 0, y: 1 }, colorStops: [{ offset: 0, color: SWELL_ACCENT_TOP }, { offset: 1, color: SWELL_ACCENT_BOTTOM }] })
    this.rimGlowTexture = bakeGlowTexture(DRUM_RIM_RADIUS_UNITS / (DRUM_RIM_RADIUS_UNITS + DRUM_GLOW_RADIUS_UNITS))
    this.centreGlowTexture = bakeGlowTexture(DRUM_CENTRE_RADIUS_UNITS / (DRUM_CENTRE_RADIUS_UNITS + DRUM_GLOW_RADIUS_UNITS))
    this.drumLeft = this.createDrumHalf('rimLeft', 'centreLeft', false)
    this.drumRight = this.createDrumHalf('rimRight', 'centreRight', true)
    this.drumSplitOuter = new Graphics()
    this.drumSplitInner = new Graphics()
    this.drumBody.addChild(this.drumLeft.container, this.drumRight.container, this.drumSplitOuter, this.drumSplitInner)

    this.objectsLayer = new Container()
    this.objectsLayer.label = 'taiko-objects'
    this.judgementLayer = new Container()
    this.judgementLayer.label = 'taiko-judgement'
    // 21e 1b-B1：判定文字层紧跟物件层之后（FL 层仍由 `FlashlightField` 追加在最后，在其上）。
    this.stage.addChild(this.bar, this.hitTarget, this.drumBody, this.objectsLayer, this.judgementLayer)
    const fl = visibility.flashlight
    if (fl) {
      this.flField = new FlashlightField(this.stage, flashlightShapeOf('taiko'), flashlightSmoothness('taiko'), initialWidth, initialHeight)
      this.flDriver = new FlashlightSizeDriver('taiko', fl)
    } else {
      this.flField = null
      this.flDriver = null
    }

    this.layoutStatic()
    this.removeVisibilityHook = installVisibilityHook(() => this.visibilitySnapshot())
    this.removeFailDropHook = installFailDropHook(() => this.failDropSnapshot())
  }

  static async create(stage: Container, initialWidth: number, initialHeight: number, options?: RendererOptions): Promise<TaikoPlayfieldRenderer> {
    // 46d 2b（D249）：判定词与其数字是画布文字，栅格化前等字体加载完成（见 design/canvasText.ts）。
    await Promise.all([
      loadCanvasTextFonts('0123456789 PERFECT GREAT GOOD OK MEH MISS'),
      getSkinTexture('taiko-don'),
      getSkinTexture('taiko-kat'),
      getSkinTexture('taiko-rollbody'),
      getSkinTexture('taiko-swell'),
    ])
    // `taiko-roll-end`：导入皮肤的鼓卷尾盖（`LegacyDrumRoll.cs:54`），内置皮肤没有这张图——解析不到就是 `null`。
    const optionalNames = ['taiko-hit-overlay', 'taiko-big', 'taiko-big-overlay', 'taiko-roll-end']
    const optionalTextures = new Map<string, Texture | null>()
    await Promise.all(
      optionalNames.map(async (name) => {
        optionalTextures.set(name, await tryLoadOptionalTexture(name))
      }),
    )
    return new TaikoPlayfieldRenderer(stage, initialWidth, initialHeight, optionalTextures, options?.visibility)
  }

  resize(width: number, height: number): void {
    this.canvasWidth = width
    this.layout = computeTaikoLayout(width, height)
    this.layoutStatic()
    this.flField?.resize(width, height)
  }

  /** 降级通道（见文件头注释）：只有光标位置，按落在鼓面的内圈/外圈分类，永远只有 `'down'`。
   *  非 `'down'` 的 `kind` 恒返回 `null`（这条通道天生没有"松开"语义，见 `ModeRenderer.ts` 头注释）。 */
  /** 恒返回 `null`——见文件头注释"25b 号票收口"第 1 条：`attachInput()` 已经用真实键位覆盖鼠标
   *  输入（`TAIKO_DEFAULTS` 默认绑了 `mouseleft`/`mouseright`），这里如果还猜一次会造成同一次
   *  物理点击判两次。参数保留完整签名只是满足 `ModeRenderer` 接口形状，不使用。 */
  toModelInput(_canvasX: number, _canvasY: number, _timeMs: number, _kind: 'down' | 'move' | 'up'): null {
    return null
  }

  /**
   * 真实四键输入——由 `registry.ts` 的 `attachModeSpecificInput('taiko', ...)` 调用，随
   * `Gameplay.svelte` 的装配/重开/卸载生命周期 attach/detach（见文件头注释"25b 号票收口"）。
   * 键位读 `resolveRulesetBindings(TAIKO_SCOPE, overrides)`，覆盖值跟随
   * `SETTINGS_SCHEMA.rulesetKeyBindingOverrides` 的变化；一个动作可能绑多个物理键时的按下/松开
   * 语义见 `InputCapture.ts` `HeldActionTracker` 类头注释。返回的 handle 与
   * `InputCaptureHandle`/`CatchInputHandle`/`ManiaInputHandle` 同形状。
   */
  attachInput(target: HTMLElement, clock: AudioClock, ruleset: TaikoRuleset, onAction?: (actionId: string) => void): TaikoInputHandle {
    const tracker = new HeldActionTracker()
    let bindings = resolveRulesetBindings(TAIKO_SCOPE, getSetting(SETTINGS_SCHEMA.rulesetKeyBindingOverrides))
    const unsubscribeOverrides = subscribeSetting(SETTINGS_SCHEMA.rulesetKeyBindingOverrides, (overrides) => {
      bindings = resolveRulesetBindings(TAIKO_SCOPE, overrides)
    })

    // 修复轮 3（核实方 F2）：`mouseButtonsEnabledInGameplay`——官方 `RulesetInputManager.Handle()`
    // （`osu.Game/Rulesets/UI/RulesetInputManager.cs:140-146`，逐行核对）对 `MouseDownEvent` 整个拦下、
    // 不下发，四 ruleset 共用同一基类。`InputCapture.ts`（osu! 模式）已经镜像了这一门，taiko 的默认
    // 键位含鼠标左右键（见上方 25c 号票注释）却完全没读这个设置——关掉开关后鼠标点击照样触发
    // "和弦"判定。这里镜像同一形状：设置关闭时鼠标来源的按键不进入 `pressableBits`，键盘路径
    // （`onKeyDown`/`onKeyUp`）不受影响。
    let mouseButtonsEnabled = getSetting(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay)
    const unsubscribeMouseButtons = subscribeSetting(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay, (v) => {
      mouseButtonsEnabled = v
    })

    const dispatch = (action: string, type: 'press' | 'release', timeStampMs: number): void => {
      ruleset.applyInput({ type, action: action as TaikoAction, timeMs: correctedTrackTimeMs(timeStampMs, clock) })
    }

    const handlePress = (key: string | null, timeStampMs: number): void => {
      if (key === null || !this.inputEnabled) return
      const newlyActive = tracker.press(bindings, key)
      for (const action of newlyActive) {
        // 24b 号票：SG（taiko）——门挡在判定与视觉反馈之前，逐字对应官方 `InputInterceptor` 返回
        // `true` 即整次按下被吞掉（`TaikoModSingleTap.checkCorrectAction` 命中即拦，`OnPressed`
        // 不再往下传播）。拦下时不 `flashDrum`、不 `dispatch`、不喂 `onAction`——回放天然不会看到
        // 被拦的按键（`recordingPatch` 补在 `applyInput` 本身上，这里根本不调用它）。
        if (this.singleTapGate) {
          const correctedTimeMs = correctedTrackTimeMs(timeStampMs, clock)
          const gateAction = action as TaikoGateAction
          if (!this.singleTapGate.checkAction(gateAction, correctedTimeMs, nextUnjudgedIsStrongNonDrumRoll(ruleset.objectStates, correctedTimeMs, this.layout.timeRangeMs, this.entryRatio()))) {
            continue
          }
        }
        // 18e（D250）：闪光从这次按下的游玩时间起算（与判定用的同一个 `correctedTrackTimeMs`），之后只随渲染收到的 `trackTimeMs` 推进。
        this.flashDrum(action as TaikoAction, correctedTrackTimeMs(timeStampMs, clock))
        dispatch(action, 'press', timeStampMs)
        onAction?.(action)
      }
    }

    const handleRelease = (key: string | null, timeStampMs: number): void => {
      if (key === null) return
      const released = tracker.release(bindings, key)
      for (const action of released) dispatch(action, 'release', timeStampMs)
    }

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.repeat) return
      handlePress(physicalKeyFromKeyboardEvent(e), e.timeStamp)
    }
    const onKeyUp = (e: KeyboardEvent): void => {
      handleRelease(physicalKeyFromKeyboardEvent(e), e.timeStamp)
    }

    // 25c 号票第 1 条：默认键位含鼠标左右键（`TAIKO_DEFAULTS`：`centreLeft`=[f,mouseleft]，
    // `rimLeft`=[d,mouseright]）——同时按住两者是"和弦"，浏览器不会为第二个键单独发
    // `pointerdown`/`pointerup`（`InputCapture.ts` 头注释同一条 W3C 出处），改用
    // `PointerButtonsTracker`（`InputCapture.ts` 导出，三处共用）对比 `buttons` 位掩码。
    const pointerButtons = new PointerButtonsTracker()
    const handleButtonsDiff = (diff: { pressed: string[]; released: string[] }, timeStampMs: number): void => {
      for (const key of diff.released) handleRelease(key, timeStampMs)
      for (const key of diff.pressed) handlePress(key, timeStampMs)
    }

    // 挂在 `target` 而不是 `window`，与 `InputCapture.ts` 的 `pointerdown` 同一约定（按下只认发生在
    // 画布内的点击）；松开挂 `window`，画布外松手也要闭合状态。
    // `e.buttons` 兜底 `e.button`——见 `inputEvents.ts` `buttonIndexToButtonsBit` 头注释：
    // 真实 `pointerdown` 的 `buttons` 不可能是 0，兜底只为兼容历史上"只填 `button`"的合成事件。
    const onPointerDown = (e: PointerEvent): void => {
      // `mouseButtonsEnabled` 为假时 `pressableBits` 恒 0——镜像官方"整个 MouseDownEvent 被拦，
      // 不是按动作过滤"（同 `InputCapture.ts` 同名设置的处理）。
      handleButtonsDiff(pointerButtons.update(e.buttons !== 0 ? e.buttons : buttonIndexToButtonsBit(e.button), mouseButtonsEnabled ? buttonIndexToButtonsBit(e.button) : 0), e.timeStamp)
    }
    // target 内的 pointermove：本模式不需要光标位置，只用来发现"和弦"按下/松开。
    // 只放行这次事件本身变化的那一个按键的位（`buttonIndexToButtonsBit(e.button)`，`button`=-1 时为 0）
    // ——见 `InputCapture.ts` 的 `onPointerMove` 同一处注释：拖入 target 的那次 `pointermove` 不携带
    // 按键状态变化，不能认成按下；随后在 target 内按下另一个键时，也不能把 target 外按下的键顺带认下。
    const onPointerMove = (e: PointerEvent): void => {
      handleButtonsDiff(pointerButtons.update(e.buttons, mouseButtonsEnabled ? buttonIndexToButtonsBit(e.button) : 0), e.timeStamp)
    }
    const onPointerUp = (e: PointerEvent): void => {
      handleButtonsDiff({ pressed: [], released: pointerButtons.update(e.buttons, 0).released }, e.timeStamp)
    }
    // window 级别：画布外发生的"和弦"松开也要认（`pressableBits=0`，绝不据此认定新按下）。
    const onWindowPointerMove = (e: PointerEvent): void => {
      handleButtonsDiff({ pressed: [], released: pointerButtons.update(e.buttons, 0).released }, e.timeStamp)
    }
    const onPointerCancel = (e: PointerEvent): void => {
      // 25c 号票第 4 条：cancel 等价于"全部按键已松开"，不读 e.buttons。
      handleButtonsDiff({ pressed: [], released: pointerButtons.update(0, 0).released }, e.timeStamp)
    }

    const forceReleaseAll = (timeStampMs: number): void => {
      const released = tracker.releaseAll()
      pointerButtons.reset()
      for (const action of released) dispatch(action, 'release', timeStampMs)
    }
    const onBlur = (): void => forceReleaseAll(performance.now())

    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    target.addEventListener('pointerdown', onPointerDown, true)
    target.addEventListener('pointermove', onPointerMove, true)
    window.addEventListener('pointermove', onWindowPointerMove, true)
    window.addEventListener('pointerup', onPointerUp, true)
    window.addEventListener('pointercancel', onPointerCancel, true)
    window.addEventListener('blur', onBlur)

    return {
      releaseAll(): void {
        forceReleaseAll(performance.now())
      },
      detach(): void {
        window.removeEventListener('keydown', onKeyDown, true)
        window.removeEventListener('keyup', onKeyUp, true)
        target.removeEventListener('pointerdown', onPointerDown, true)
        target.removeEventListener('pointermove', onPointerMove, true)
        window.removeEventListener('pointermove', onWindowPointerMove, true)
        window.removeEventListener('pointerup', onPointerUp, true)
        window.removeEventListener('pointercancel', onPointerCancel, true)
        window.removeEventListener('blur', onBlur)
        unsubscribeOverrides()
        unsubscribeMouseButtons()
      },
    }
  }

  render(ruleset: ModeRuleset, trackTimeMs: number): void {
    const taiko = ruleset as TaikoRuleset

    // 24b 号票：SG 门每帧推进——`render()` 是本渲染器唯一每帧必经的入口，逐字对应官方
    // `TaikoModSingleTap.Update()` 每帧调用一次（`taikoSingleTapGate.ts` 头注释）。`isRewinding`
    // 用本地记的上一帧时刻推导，与 `Gameplay.svelte` 的 `lastTrackTimeMsForGate` 同一手法。
    if (this.singleTapGate) {
      this.singleTapGate.update(trackTimeMs, trackTimeMs < this.lastGateTrackTimeMs)
      this.lastGateTrackTimeMs = trackTimeMs
    }

    const objects = taiko.objectStates
    this.lastObjects = objects
    this.lastTrackTimeMs = trackTimeMs

    // 滚动长度 = 轨道右缘 − 判定线：官方 `ScrollingHitObjectContainer.scrollLength` 是 HitObjectContainer 的 `DrawWidth`，
    // 容器左缘即判定线、右缘即 playfield 右缘（`ScrollingHitObjectContainer.cs:132`、`TaikoPlayfield.cs:134-141`）。
    // 18h（D258）：屏上位置 = `(time − currentTime) / timeRange × Multiplier × scrollLength`（`OverlappingScrollAlgorithm.cs:36-37`），
    // Multiplier_i = scrollPxPerMs_i / `TAIKO_BASE_SCROLL_PX_PER_MS`，所以 `screenPxPerOsuPxMs` 是绝对标度的常数，不依赖任何物件。
    const trackWidth = Math.max(1, this.currentCanvasWidth - this.layout.hitTargetX)
    const screenPxPerOsuPxMs = trackWidth / Math.max(1e-6, TAIKO_BASE_SCROLL_PX_PER_MS * this.layout.timeRangeMs)
    // 18d（D225）：出场余量占轨道宽的比例，三种物件共用（官方保守包围盒 `Inflate(100)`，见 `taikoPreempt.ts` 头注释）。
    const entryRatio = this.entryRatio()

    const stillVisibleHits = this.stillVisibleHits
    const stillVisibleRolls = this.stillVisibleRolls
    const stillVisibleSwells = this.stillVisibleSwells
    stillVisibleHits.clear()
    stillVisibleRolls.clear()
    stillVisibleSwells.clear()

    // 18g（D245）：阻尼的帧间增量（游玩时间）。暂停时 `trackTimeMs` 不走，增量为 0，阻尼不推进。
    const dampDeltaMs = this.lastDampTrackTimeMs === null ? 0 : trackTimeMs - this.lastDampTrackTimeMs
    this.lastDampTrackTimeMs = trackTimeMs

    for (const obj of objects) {
      if (obj.kind === 'hit') this.renderHit(obj, trackTimeMs, screenPxPerOsuPxMs, entryRatio, stillVisibleHits)
      else if (obj.kind === 'drumroll') this.renderDrumRoll(obj, trackTimeMs, screenPxPerOsuPxMs, entryRatio, stillVisibleRolls)
      else this.renderSwell(obj, trackTimeMs, screenPxPerOsuPxMs, entryRatio, stillVisibleSwells, dampDeltaMs)
    }

    for (const [index, visual] of this.hitAssigned) {
      if (stillVisibleHits.has(index)) continue
      this.hitAssigned.delete(index)
      this.releaseHit(visual)
    }
    for (const [index, visual] of this.drumRollAssigned) {
      if (stillVisibleRolls.has(index)) continue
      this.drumRollAssigned.delete(index)
      this.releaseDrumRoll(visual)
    }
    for (const [index, visual] of this.swellAssigned) {
      if (stillVisibleSwells.has(index)) continue
      this.swellAssigned.delete(index)
      this.releaseSwell(visual)
    }

    // 21e 1b-B1：物件层随失败淡出（官方 `FailAnimationContainer.cs:133`，1250 ms）；判定文字层、判定区、鼓面不淡。
    if (this.failBook.active) this.objectsLayer.alpha = this.failBook.layerAlpha(trackTimeMs)

    this.updateFloatingText(trackTimeMs)
    this.updateDrumFlash(trackTimeMs)
    this.updateFlashlight(taiko, trackTimeMs)
  }

  /** 22h-2：FL 层每帧一次。中心 = 判定目标中心（`TaikoModFlashlight.cs:67`），单位 = `barHeight/200`（官方 `TaikoPlayfield.BASE_HEIGHT`，
   *  报告 §2.2）。没有 FL 时整段不执行。 */
  private updateFlashlight(taiko: TaikoRuleset, trackTimeMs: number): void {
    const field = this.flField
    const driver = this.flDriver
    if (!field || !driver) return
    const isBreak = visibilityIsBreakTime(this.visibility.breaks, trackTimeMs, this.visibility.gameplayStartTimeMs, taiko.isComplete())
    const sizeUnits = driver.update(trackTimeMs, taiko.currentCombo, isBreak)
    const { barTop, barHeight, hitTargetX } = this.layout
    field.place(hitTargetX, barTop + barHeight / 2, (sizeUnits * barHeight) / TAIKO_PLAYFIELD_BASE_HEIGHT, 0)
  }

  dispose(): void {
    // 键盘监听现在挂在 `attachInput()` 返回的 handle 上，由 `registry.ts`/`Gameplay.svelte`
    // 自己 `detach()`（不再是本渲染器整局持有一份），这里不需要也不应该再摘除任何监听。

    for (const visual of this.hitAssigned.values()) this.releaseHit(visual)
    this.hitAssigned.clear()
    while (this.hitPool.length > 0) {
      const v = this.hitPool.pop()!
      v.container.destroy({ children: false })
      v.sprite.destroy()
      v.overlaySprite.destroy()
    }

    for (const visual of this.drumRollAssigned.values()) this.releaseDrumRoll(visual)
    this.drumRollAssigned.clear()
    while (this.drumRollPool.length > 0) {
      const v = this.drumRollPool.pop()!
      v.container.destroy({ children: false })
      v.capsule.destroy()
      v.legacyBody.destroy()
      v.legacyTail.destroy()
      v.headSprite.destroy()
      v.headOverlay.destroy()
      v.ticksLayer.destroy({ children: false })
      for (const t of v.ticks) t.graphics.destroy({ children: true }) // 自烘几何（外层与子字形），必须销毁
    }

    for (const visual of this.swellAssigned.values()) this.releaseSwell(visual)
    this.swellAssigned.clear()
    while (this.swellPool.length > 0) {
      const v = this.swellPool.pop()!
      v.container.destroy({ children: false })
      v.expandingRing.destroy() // 自烘几何，必须销毁
      v.targetRing.destroy() // 同上
      v.centre.destroy({ children: false })
      v.centreBase.destroy() // 同上：中心圆的各件
      v.centreRingOuter.destroy()
      v.centreRingInner.destroy()
      v.centreStar.destroy()
      v.icon?.destroy() // 贴图是共享的，`destroy()` 缺省不销毁纹理
    }

    for (const entry of this.floatingTextActive) this.floatingTextPool.push(entry.visual)
    this.floatingTextActive.length = 0
    while (this.floatingTextPool.length > 0) {
      const v = this.floatingTextPool.pop()!
      v.text.destroy()
    }
    this.spawnedFloatingText.clear()

    this.bar.destroy()
    this.hitTarget.destroy({ children: true })
    this.drumBody.destroy({ children: true })
    this.rimHitGradient.destroy()
    this.centreHitGradient.destroy()
    this.rimHitGradientRight.destroy()
    this.centreHitGradientRight.destroy()
    this.swellAccentFill.destroy()
    this.rimGlowTexture.destroy(true)
    this.centreGlowTexture.destroy(true)

    // 22h-2：钩子成对卸载；FL 层先销毁；物件层此时已空（上面逐个销毁的子节点销毁时已从它摘下）。21e 1b-B1：判定文字层同理（飘字池上面已全部销毁）。
    this.removeVisibilityHook()
    this.removeFailDropHook()
    this.failPivots.clear()
    this.flField?.dispose()
    this.objectsLayer.destroy({ children: false })
    this.judgementLayer.destroy({ children: false })
  }

  /** 22h-2 测试钩子 `window.__owVisibility()` 的读数（见 `visibilityHook.ts`）：真实 Pixi 状态，调用时才分配。
   *  taiko 额外报 `hitTargetX`、`trackRightEdgePx` 与 `barRightEdgePx`：`trackRightEdgePx` 是渲染器用来摆放音符的轨道右缘（D207 的 spec 用它判「出现在进场边缘」），
   *  `barRightEdgePx` 是轨道条图形**实际画出**的右缘（18c / D219：读真实 Pixi 图形的局部包围盒，不是 `canvasWidth` 字段的副本）。
   *  18e：物件读数另带尺寸（打击音符的 `taikoCircle`、摇铃的 `taikoSwell`、鼓卷头圆的 `drumRoll.head`），顶层带判定圈`hitTarget`——全部读真实 Pixi 世界包围盒。 */
  private visibilitySnapshot(): VisibilitySnapshot & { readonly hitTargetX: number; readonly trackRightEdgePx: number; readonly barRightEdgePx: number; readonly hitTarget: TaikoHitTargetReading; readonly drum: TaikoDrumReading } {
    const objects: VisibilityObjectReading[] = []
    for (const [index, v] of this.hitAssigned) {
      const o = this.lastObjects[index]
      if (!o) continue
      objects.push({ kind: 'hit', index, time: o.time, alpha: v.sprite.alpha, visible: v.container.visible, x: v.container.position.x, y: v.container.position.y, taikoCircle: this.circleReading(v.sprite, v.overlaySprite) })
    }
    for (const [index, v] of this.drumRollAssigned) {
      const o = this.lastObjects[index]
      if (!o) continue
      objects.push({ kind: 'drumroll', index, time: o.time, alpha: v.container.alpha, visible: v.container.visible, x: v.container.position.x, y: v.container.position.y, drumRoll: { ...this.drumRollReading(v), ticks: this.tickReadings(v, o) } })
    }
    for (const [index, v] of this.swellAssigned) {
      const o = this.lastObjects[index]
      if (!o) continue
      objects.push({ kind: 'swell', index, time: o.time, alpha: v.container.alpha, visible: v.container.visible, x: v.container.position.x, y: v.container.position.y, taikoSwell: this.swellReading(v) })
    }
    return {
      mode: 'taiko',
      trackTimeMs: this.lastTrackTimeMs,
      hidden: this.visibility.hidden,
      objects,
      flashlight: this.flField && this.flDriver ? { ...this.flField.snapshot(), targetSizeUnits: this.flDriver.target } : null,
      cover: null,
      hitTargetX: this.layout.hitTargetX,
      trackRightEdgePx: this.currentCanvasWidth,
      barRightEdgePx: this.bar.getLocalBounds().maxX,
      hitTarget: {
        outer: worldRect(this.hitTargetOuter),
        inner: worldRect(this.hitTargetInner),
        barUpper: worldRect(this.hitTargetUpper),
        barLower: worldRect(this.hitTargetLower),
        blend: { outer: this.hitTargetOuter.blendMode, inner: this.hitTargetInner.blendMode, barUpper: this.hitTargetUpper.blendMode, barLower: this.hitTargetLower.blendMode },
      },
      drum: this.drumReading(),
    }
  }

  /** 18e（D250）：鼓面读数。`rim` / `centre` 是咔底、咚底（整圆，左右两半各画一个同心同半径的圆，读左半那个）的世界包围盒；`halves` 是遮罩裁剪之后的半鼓包围盒
   *  （Pixi 的容器包围盒会算上遮罩；正在发光时含发光，静止时就是两个半圆）；`alpha` 是四个象限闪光层当前的 `Alpha`。 */
  private drumReading(): TaikoDrumReading {
    return {
      rim: worldRect(this.drumLeft.rimBase),
      centre: worldRect(this.drumLeft.centreBase),
      halves: { left: worldRect(this.drumLeft.container), right: worldRect(this.drumRight.container) },
      split: { outer: worldRect(this.drumSplitOuter), inner: worldRect(this.drumSplitInner) },
      alpha: {
        rimLeft: this.drumQuadrants.rimLeft.flash.alpha,
        centreLeft: this.drumQuadrants.centreLeft.flash.alpha,
        centreRight: this.drumQuadrants.centreRight.flash.alpha,
        rimRight: this.drumQuadrants.rimRight.flash.alpha,
      },
    }
  }

  /** 18e：一个 `LegacyCirclePiece` 形的圆（打击音符，或导入皮肤的鼓卷头圆）的底色与 overlay 的世界包围盒；overlay 没显示时为 null。 */
  private circleReading(base: Sprite, overlay: Sprite): CirclePieceReading {
    return { base: worldRect(base), overlay: overlay.visible ? worldRect(overlay) : null }
  }

  /** 18e：摇铃环的半径与图标直径。18g（D245）：环半径取中心圆黑底的局部包围盒半宽（黑底是本体半径的圆，`ArgonCirclePiece.cs:59-63`）；
   *  图标直径取星号墨迹的显示高（= `ICON_SIZE` × 本体直径）。另带两环的尺度 / alpha 与中心圆的旋转角（真实 Pixi 状态）。
   *  局部包围盒不受本体淡出的缩放影响，所以 `ringRadius` 不变。 */
  private swellReading(v: SwellVisual): TaikoSwellReading {
    const icon = v.icon
    if (icon !== null) {
      // 修复轮 2：导入皮肤画的是贴图，没有中心圆。环半径取本体半径（`drawnRadius`，与内置皮肤的黑底半径同义），图标直径取贴图的显示宽（修复轮之前的 `iconDiameter`），中心圆的旋转角为 0。
      return {
        ringRadius: v.drawnRadius,
        iconDiameter: icon.width,
        targetRingScale: v.targetRing.scale.x,
        targetRingAlpha: v.targetRing.alpha,
        expandingRingScale: v.expandingRing.scale.x,
        expandingRingAlpha: v.expandingRing.alpha,
        bodyScale: v.container.scale.x,
        centreRotationDeg: 0,
      }
    }
    const base = v.centreBase.getLocalBounds()
    const star = v.centreStar.getLocalBounds()
    return {
      ringRadius: (base.maxX - base.minX) / 2,
      iconDiameter: (star.maxY - star.minY) * v.centreStar.scale.y,
      targetRingScale: v.targetRing.scale.x,
      targetRingAlpha: v.targetRing.alpha,
      expandingRingScale: v.expandingRing.scale.x,
      expandingRingAlpha: v.expandingRing.alpha,
      bodyScale: v.container.scale.x,
      centreRotationDeg: (v.centre.rotation * 180) / Math.PI,
    }
  }

  /** 18g（D246）：可见的 tick 的读数。位置 = 鼓卷容器原点 + 图形的局部坐标；`alpha` 是图形自己的 alpha（HD 淡出），不含鼓卷容器的 alpha。 */
  private tickReadings(v: DrumRollVisual, o: TaikoObjectState): readonly DrumRollTickReading[] {
    if (o.kind !== 'drumroll') return []
    const out: DrumRollTickReading[] = []
    for (let i = 0; i < v.ticks.length && i < o.ticks.length; i++) {
      const tv = v.ticks[i]
      if (!tv.graphics.visible) continue
      out.push({
        time: o.ticks[i].time,
        x: v.container.position.x + tv.graphics.position.x,
        y: v.container.position.y + tv.graphics.position.y,
        alpha: tv.graphics.alpha,
        bounds: worldRect(tv.graphics),
        scale: tv.graphics.scale.x,
        judgedAtMs: o.ticks[i].judgedAtMs,
      })
    }
    return out
  }

  /** 18d 钩子读数：鼓卷主体与尾盖的真实 Pixi 世界包围盒、胶囊两端半圆的屏上半径（九宫格左右切片宽 × 缩放），不是公式副本。18e 起另带头圆（导入皮肤时）。 */
  private drumRollReading(v: DrumRollVisual): DrumRollReading {
    const head = v.headSprite.visible ? this.circleReading(v.headSprite, v.headOverlay) : null
    if (this.legacyRoll) {
      return { style: 'legacy', body: worldRect(v.legacyBody), capRadiusLeft: null, capRadiusRight: null, tail: v.legacyTail.visible ? worldRect(v.legacyTail) : null, head }
    }
    const k = Math.abs(v.capsule.scale.x)
    return { style: 'capsule', body: worldRect(v.capsule), capRadiusLeft: v.capsule.leftWidth * k, capRadiusRight: v.capsule.rightWidth * k, tail: null, head }
  }

  /** 18d：出场余量 / 轨道宽。余量是 `barHeight / 2` 像素（官方 100 局部单位），轨道宽 = 画布宽 − 判定线 x（与 `render()` 摆放物件的同一个轨道宽）。 */
  private entryRatio(): number {
    const trackWidth = Math.max(1, this.currentCanvasWidth - this.layout.hitTargetX)
    return taikoEntryMarginPx(this.layout.barHeight) / trackWidth
  }

  /** 物件第一次在场的谱面时刻（官方 `LifetimeStart` 的显示起点）。**不是** HD 淡出起点——后者仍是 `time − taikoObjectPreemptMs(…)`。 */
  private appearAtMs(obj: { readonly time: number; readonly scrollPxPerMs: number }, entryRatio: number): number {
    return obj.time - taikoObjectAppearLeadMs(this.layout.timeRangeMs, obj.scrollPxPerMs, entryRatio)
  }

  private get currentCanvasWidth(): number {
    // 轨道右缘 = 画布右缘：宽度由构造与 `resize()` 存进 `canvasWidth` 字段，`layout.ts` 的 `TaikoLayout` 不带宽度。
    // 官方对应：`TaikoPlayfieldAdjustmentContainer.cs:58-59` 缩放之后 `Width = 1 / Scale.X`，playfield 在父级空间里正好是满宽，
    // 物件在 `time − current = timeRange` 处恰好落在满宽的右缘（`OverlappingScrollAlgorithm.cs:36-37`）。
    return this.canvasWidth
  }

  private layoutStatic(): void {
    const { barTop, barHeight, drumWidth, hitTargetX } = this.layout
    const width = this.canvasWidth

    this.bar.clear()
    this.bar.rect(0, barTop, Math.max(width, 1), barHeight).fill({ color: 0x14141c, alpha: 0.92 })

    // 判定圈的圆心只有一个来源：`layout.hitTargetX`（物件摆放、闪光灯洞心、钩子读的都是它）。
    // 18e（D230）：此前这里是一根 4 px 宽、通高、alpha 0.6 的竖线，没有「圈」；改成官方 Argon 判定圈（`ArgonHitTarget.cs`，
    // 容器 = `hit_target_width × playfield 高` = 200 × 200 单位，圆心落在判定线上，`TaikoPlayfield.cs:98-119`）：
    //   外圈 = `DEFAULT_SIZE` 的圆（`:45`，与一个普通音符同大），内圈 = 外圈 × 0.85（`:57`），
    //   上下各一条宽 4 单位的短条（`:29-35,62-68`；长 = `1 − DEFAULT_STRONG_SIZE`，上条 `Y = −4`、下条 `Y = +4`，容器 `Masking` 把越界部分裁掉）。
    this.layoutHitTarget()

    this.layoutDrum()
  }

  /**
   * 18e：鼓面中心 = 官方 180 单位区域的中心（`drumWidth / 2`，不变）；画出来的直径照官方 `ArgonInputDrum`：外圈 = `drumWidth × 0.9`（0.81 × barHeight），
   * 内盘 = 外圈 × 0.7。此前外圈 = `drumWidth`（180 单位）、内盘 = `drumWidth × 0.62`。18e（D250）起鼓面由左右两个半鼓（圆被半平面遮罩裁开）+ 中缝组成。
   */
  private layoutDrum(): void {
    const { barTop, barHeight, drumWidth } = this.layout
    const unitPx = (drumWidth / INPUT_DRUM_WIDTH_UNITS) * INPUT_DRUM_SCALE // 一个鼓面局部单位的像素数
    const rimRadius = (drumWidth * INPUT_DRUM_SCALE) / 2
    const centreRadius = rimRadius * (1 - INPUT_DRUM_RIM_SIZE)
    this.drumBody.position.set(drumWidth / 2, barTop + barHeight / 2)

    const extent = DRUM_HALF_EXTENT_UNITS * unitPx
    for (const [half, side] of [[this.drumLeft, -1], [this.drumRight, 1]] as const) {
      half.mask.clear().rect(side < 0 ? -extent : 0, -extent, extent, extent * 2).fill(0xffffff)
      half.rimBase.clear().circle(0, 0, rimRadius).fill(DRUM_RIM_GRAY)
      half.centreBase.clear().circle(0, 0, centreRadius).fill(DRUM_CENTRE_GRAY)
    }
    const glowRadius = DRUM_GLOW_RADIUS_UNITS * unitPx
    this.layoutDrumFlash(this.drumQuadrants.rimLeft, rimRadius, glowRadius, this.rimHitGradient, RIM_HIT_GLOW, RIM_HIT_GLOW_ALPHA)
    this.layoutDrumFlash(this.drumQuadrants.rimRight, rimRadius, glowRadius, this.rimHitGradientRight, RIM_HIT_GLOW, RIM_HIT_GLOW_ALPHA)
    this.layoutDrumFlash(this.drumQuadrants.centreLeft, centreRadius, glowRadius, this.centreHitGradient, CENTRE_HIT_GLOW, CENTRE_HIT_GLOW_ALPHA)
    this.layoutDrumFlash(this.drumQuadrants.centreRight, centreRadius, glowRadius, this.centreHitGradientRight, CENTRE_HIT_GLOW, CENTRE_HIT_GLOW_ALPHA)
    this.drawDrumSplit(unitPx, rimRadius, centreRadius)
  }

  /** 一个象限的亮色圆盘（水平渐变，铺在圆自己的包围盒上，被半鼓遮罩裁成半边）与它下面的发光（见 `DRUM_GLOW_RADIUS_UNITS` 的曲线说明）。 */
  private layoutDrumFlash(quadrant: DrumQuadrant, radius: number, glowRadius: number, gradient: FillGradient, glowColour: number, glowAlpha: number): void {
    quadrant.body.clear().circle(0, 0, radius).fill(gradient)
    // 发光：一个精灵铺满 `[−(R + G), +(R + G)]`（纹理按 ρ = 距圆心 / (R + G) 烘，平台 = R / (R + G)，见 `drumGlowBake.ts`），颜色 = `tint`，发光不透明度 = `alpha`，加色混合。
    const extent = 2 * (radius + glowRadius)
    quadrant.glow.setSize(extent, extent)
    quadrant.glow.tint = glowColour
    quadrant.glow.alpha = glowAlpha
  }

  /** 中缝（`ArgonInputDrum.cs:74-99`）：圆形遮罩（鼓面外圈）里的两条竖条，宽 6 单位；外圈段通高（= 竖条 ∩ 外圈圆）Gray(38)，内盘段高 `1 − rim_size` Gray(48)。 */
  private drawDrumSplit(unitPx: number, rimRadius: number, centreRadius: number): void {
    const halfWidth = (DRUM_SPLIT_UNITS * unitPx) / 2
    const edge = Math.sqrt(rimRadius * rimRadius - halfWidth * halfWidth)
    this.drumSplitOuter
      .clear()
      .moveTo(-halfWidth, -edge)
      .arc(0, 0, rimRadius, Math.atan2(-edge, -halfWidth), Math.atan2(-edge, halfWidth))
      .lineTo(halfWidth, edge)
      .arc(0, 0, rimRadius, Math.atan2(edge, halfWidth), Math.atan2(edge, -halfWidth))
      .closePath()
      .fill(DRUM_SPLIT_OUTER_GRAY)
    this.drumSplitInner.clear().rect(-halfWidth, -centreRadius, halfWidth * 2, centreRadius * 2).fill(DRUM_SPLIT_INNER_GRAY)
  }

  /**
   * 一个半鼓：遮罩（半平面）+ 咔底 → 咔闪光 → 咚底 → 咚闪光（官方绘制顺序）。
   *
   * `mirrored`（右半）：圆形图形整体转 π。Pixi 的圆是以 (r, 0) 为起点的扇形三角剖分，起点那条半径（圆心 → 角度 0，即水平向右）上有一条 1 个设备像素以内的接缝，
   * 实测（2026-10-21，D3D11，DPR 2）静止内盘上 64 → 60、点亮的外圈上 142 → 133，肉眼在放大图里看得见一道水平细线。左半鼓的接缝落在被遮罩裁掉的右侧，右半鼓转 π 之后
   * 接缝落到被裁掉的左侧——两半都看不到。转了 π，图形里「左 → 右」的渐变在屏上变成「右 → 左」，所以右半用色标反过来的那份渐变（`layoutDrumFlash` 的调用处选）。
   */
  private createDrumHalf(rimAction: TaikoAction, centreAction: TaikoAction, mirrored: boolean): DrumHalf {
    const container = new Container()
    const mask = new Graphics()
    const rimBase = new Graphics()
    const centreBase = new Graphics()
    const rim = this.createDrumQuadrant(this.rimGlowTexture)
    const centre = this.createDrumQuadrant(this.centreGlowTexture)
    if (mirrored) for (const g of [rimBase, centreBase, rim.body, centre.body]) g.rotation = Math.PI
    container.addChild(rimBase, rim.flash, centreBase, centre.flash, mask)
    container.mask = mask
    this.drumQuadrants[rimAction] = rim
    this.drumQuadrants[centreAction] = centre
    return { container, mask, rimBase, centreBase }
  }

  private createDrumQuadrant(glowTexture: Texture): DrumQuadrant {
    const flash = new Container()
    const glow = new Sprite(glowTexture)
    glow.anchor.set(0.5)
    const body = new Graphics()
    glow.blendMode = 'add'
    flash.addChild(glow, body)
    flash.alpha = 0
    flash.visible = false
    const quadrant: DrumQuadrant = { flash, glow, body, startMs: 0, fromAlpha: 0, peakAlpha: 0, active: false }
    this.drumQuadrantList.push(quadrant)
    return quadrant
  }

  /** 判定圈的四件图形（见 `layoutStatic` 里的官方出处）。像素单位 = `barHeight / 200`（`TAIKO_PLAYFIELD_BASE_HEIGHT`）。 */
  private layoutHitTarget(): void {
    const { barTop, barHeight, hitTargetX } = this.layout
    const unit = barHeight / TAIKO_PLAYFIELD_BASE_HEIGHT
    const centreY = barTop + barHeight / 2
    const barBottom = barTop + barHeight

    const outerRadius = (barHeight * TAIKO_DEFAULT_SIZE) / 2
    this.hitTargetOuter.clear()
    this.hitTargetOuter.circle(hitTargetX, centreY, outerRadius).fill({ color: 0xffffff, alpha: HIT_TARGET_CIRCLE_ALPHA })
    this.hitTargetInner.clear()
    this.hitTargetInner.circle(hitTargetX, centreY, outerRadius * HIT_TARGET_INNER_SCALE).fill({ color: 0xffffff, alpha: HIT_TARGET_CIRCLE_ALPHA })

    // 短条是 `Circle`（两端全圆角），普通混合、不透明白色（见构造函数里的出处）。上条整根位于 [barTop − 4 单位, barTop − 4 单位 + 条长]，
    // 外层容器 `Masking = true`（`ArgonHitTarget.cs:21`）把 barTop 以上的部分裁掉：上端的圆头完全在 barTop 之上（半径 2 单位 < 偏移 4 单位），
    // 所以可见部分 = 一段矩形（上缘平切在 barTop）+ 下端的半圆头，可见长 = 条长 − 4 单位。下条镜像。只画可见部分，不用 Pixi 遮罩。
    const barWidth = HIT_TARGET_BORDER_UNITS * unit
    const barRadius = barWidth / 2
    const barLength = (1 - TAIKO_DEFAULT_STRONG_SIZE) * barHeight
    const upperEnd = barTop - barWidth + barLength
    this.hitTargetUpper.clear()
    this.hitTargetUpper.rect(hitTargetX - barRadius, barTop, barWidth, upperEnd - barRadius - barTop).circle(hitTargetX, upperEnd - barRadius, barRadius).fill(0xffffff)
    const lowerStart = barBottom + barWidth - barLength
    this.hitTargetLower.clear()
    this.hitTargetLower.circle(hitTargetX, lowerStart + barRadius, barRadius).rect(hitTargetX - barRadius, lowerStart + barRadius, barWidth, barBottom - (lowerStart + barRadius)).fill(0xffffff)
  }

  // --- 音符 ---

  private renderHit(obj: TaikoHitState, trackTimeMs: number, screenPxPerOsuPxMs: number, entryRatio: number, visible: Set<number>): void {
    // D207：时长按该物件自己的滚动速度算（`taikoPreempt.ts`），不再一律 `timeRangeMs`。
    // 18d（D225）：`preempt`（HD 的淡出起点 `S − preempt`，下面 `taikoHdAlphaForObject` 用）与 `appearAt`（第一次在场，含官方 100 单位出场余量）是两个量。
    const preempt = taikoObjectPreemptMs(this.layout.timeRangeMs, obj.scrollPxPerMs)
    const appearAt = this.appearAtMs(obj, entryRatio)
    const disappearAt = obj.time + HIT_FADE_MS + 100
    if (trackTimeMs < appearAt || trackTimeMs > disappearAt) return
    visible.add(obj.index)

    let visual = this.hitAssigned.get(obj.index)
    if (!visual) {
      visual = this.acquireHit()
      this.hitAssigned.set(obj.index, visual)
    }

    const x = this.layout.hitTargetX + (obj.time - trackTimeMs) * obj.scrollPxPerMs * screenPxPerOsuPxMs
    // 18e（D230）：边长 = 官方 `DEFAULT_SIZE` / `DEFAULT_STRONG_SIZE` × playfield 高（`taikoObjectSizeRatio` 的出处注释），不再是 `barHeight × 0.5`。
    const diameter = this.layout.barHeight * taikoObjectSizeRatio(obj.isStrong)
    const circle = this.layoutCirclePiece(obj.hitType === 'centre' ? 'taiko-don' : 'taiko-kat', obj.isStrong, diameter)
    visual.sprite.texture = circle.baseTexture
    visual.sprite.tint = obj.hitType === 'centre' ? DON_TINT : KAT_TINT
    const drumBaseWidth = circle.baseWidth
    const drumBaseHeight = circle.baseHeight
    const overlayWidth = circle.overlayWidth
    const overlayHeight = circle.overlayHeight
    if (circle.overlayTexture) {
      visual.overlaySprite.texture = circle.overlayTexture
      visual.overlaySprite.visible = true
    } else {
      visual.overlaySprite.visible = false
    }

    visual.container.position.set(x, this.layout.barTop + this.layout.barHeight / 2)

    // 22h-2：HD 只改物件 alpha（`TaikoModHidden.cs:49-57`）；第一个物件在增强可见下永不淡出（`:40-43`）。命中飘字在本函数末尾，
    // 不因 alpha 为 0 提前返回。非 HD 恒 1。
    const hdAlpha = this.visibility.hidden ? taikoHdAlphaForObject(trackTimeMs, obj.time, preempt, this.visibility.increaseFirstObjectVisibility && obj.index === 0) : 1

    if (!obj.judged) {
      visual.sprite.alpha = hdAlpha
      visual.sprite.width = drumBaseWidth
      visual.sprite.height = drumBaseHeight
      visual.overlaySprite.alpha = hdAlpha
      visual.overlaySprite.width = overlayWidth
      visual.overlaySprite.height = overlayHeight
    } else {
      const fadeMs = this.hitAnimations ? HIT_FADE_MS : obj.result === HitResult.Miss ? MISS_FADE_MS_ANIM_OFF : HIT_FADE_MS * 0.4
      const progress = clamp01((trackTimeMs - obj.time) / fadeMs)
      visual.sprite.alpha = (1 - progress) * hdAlpha
      visual.overlaySprite.alpha = (1 - progress) * hdAlpha
      const bounce = this.hitAnimations && obj.result !== HitResult.Miss ? 1 + 0.25 * Math.sin(progress * Math.PI) : 1
      visual.sprite.width = drumBaseWidth * bounce
      visual.sprite.height = drumBaseHeight * bounce
      visual.overlaySprite.width = overlayWidth * bounce
      visual.overlaySprite.height = overlayHeight * bounce
      if (this.hitAnimations && obj.result !== HitResult.Miss) {
        visual.container.position.y = this.layout.barTop + this.layout.barHeight / 2 - 24 * Math.sin(progress * Math.PI)
      }
    }

    // 21e 1b-B1：失败掉落在本物件画面写完之后套（弹跳已经算进了这一帧的枢轴，见 `applyFailDrop`）。
    if (this.failBook.active) this.applyFailDrop('hit', obj.index, visual.container, 1, trackTimeMs)

    this.maybeSpawnFloatingText(`hit:${obj.index}`, obj.judged, obj.result, x, this.layout.barTop - 8, trackTimeMs, obj.time)
  }

  /**
   * `LegacyCirclePiece` 的贴图选择与每层显示尺寸——打击音符（`renderHit`）与导入皮肤的鼓卷头圆（`renderDrumRoll`，D241）共用这一份，结果写进 `this.circleLayout`。
   * `diameter` 是 `DrawHeight`（边长）。
   *
   * 39d 修复轮 2：大鼓（strong）优先用 'taiko-big'/'taiko-big-overlay'，可选贴图缺失时回落普通尺寸的 `normalBaseName`/'taiko-hit-overlay'
   * （`LegacyCirclePiece.cs:53-64` "fallback to regular size if big version doesn't exist"）。
   * 39d 修复轮 3：官方 `c.Scale = DrawHeight/128`（`:106-107`）是同一个缩放系数统一乘到每一层，但缩放前的基准尺寸是这一层贴图自己的宽/高
   * （可以不相等），不是强制正方形。内置皮肤（`getSkinTextureScale` 为 `undefined`）整层就是 `diameter` 的正方形。
   */
  private layoutCirclePiece(normalBaseName: string, isStrong: boolean, diameter: number): CirclePieceLayout {
    const out = this.circleLayout
    const bigBaseTexture = isStrong ? this.optionalTextures.get('taiko-big') ?? null : null
    const baseElementName = bigBaseTexture ? 'taiko-big' : normalBaseName
    const baseTexture = bigBaseTexture ?? getSkinTextureSync(normalBaseName)

    const overlayElementName = isStrong ? 'taiko-big-overlay' : 'taiko-hit-overlay'
    let overlayTexture = this.optionalTextures.get(overlayElementName) ?? null
    // 大鼓的 overlay 也缺失时，跟底色同一条回落链：退到普通尺寸的 overlay。
    if (isStrong && !overlayTexture) overlayTexture = this.optionalTextures.get('taiko-hit-overlay') ?? null
    const overlayElementNameForScale = isStrong && this.optionalTextures.get('taiko-big-overlay') ? 'taiko-big-overlay' : 'taiko-hit-overlay'

    const scaleFactor = diameter / CIRCLE_PIECE_BASE
    const drumScale = getSkinTextureScale(baseElementName)
    const baseWidth = drumScale === undefined ? diameter : (baseTexture.width / drumScale) * scaleFactor
    const baseHeight = drumScale === undefined ? diameter : (baseTexture.height / drumScale) * scaleFactor

    let overlayWidth = baseWidth
    let overlayHeight = baseHeight
    if (overlayTexture) {
      const overlayScale = getSkinTextureScale(overlayElementNameForScale)
      overlayWidth = overlayScale === undefined ? baseWidth : (overlayTexture.width / overlayScale) * scaleFactor
      overlayHeight = overlayScale === undefined ? baseHeight : (overlayTexture.height / overlayScale) * scaleFactor
    }

    out.baseTexture = baseTexture
    out.overlayTexture = overlayTexture
    out.baseWidth = baseWidth
    out.baseHeight = baseHeight
    out.overlayWidth = overlayWidth
    out.overlayHeight = overlayHeight
    return out
  }

  private renderDrumRoll(obj: TaikoDrumRollState, trackTimeMs: number, screenPxPerOsuPxMs: number, entryRatio: number, visible: Set<number>): void {
    const appearAt = this.appearAtMs(obj, entryRatio)
    const disappearAt = obj.endTime + 200
    if (trackTimeMs < appearAt || trackTimeMs > disappearAt) return
    visible.add(obj.index)

    let visual = this.drumRollAssigned.get(obj.index)
    if (!visual) {
      visual = this.acquireDrumRoll()
      this.drumRollAssigned.set(obj.index, visual)
    }

    const startX = this.layout.hitTargetX + (obj.time - trackTimeMs) * obj.scrollPxPerMs * screenPxPerOsuPxMs
    const endX = this.layout.hitTargetX + (obj.endTime - trackTimeMs) * obj.scrollPxPerMs * screenPxPerOsuPxMs
    // 18e（D230）：鼓卷高 = 官方 `DrawableDrumRoll.cs:91` 的 `DEFAULT_SIZE` / `DEFAULT_STRONG_SIZE` × playfield 高，与同一时刻的打击音符同高。
    const height = this.layout.barHeight * taikoObjectSizeRatio(obj.isStrong)
    const shape = computeDrumRollShape(startX, endX, height)
    // 18d（D224）：容器原点 = 头部圆心 = (物件时刻的 x, 轨道中线)——与同一时刻的打击音符同一中线。竖直居中只由精灵锚点 `0.5` 出，
    // 不再额外 `− height/2`（旧写法扣了两次，鼓卷比音符高半个 height）。
    visual.container.position.set(shape.headX, this.layout.barTop + this.layout.barHeight / 2)

    if (this.legacyRoll) {
      // 导入皮肤（`LegacyDrumRoll.cs:57-61`）：`taiko-roll-middle` 拉满 `[头心, 尾心]`，不额外加半径（官方 `Content.X = H/2` 抵掉了原点偏移）。
      visual.legacyBody.width = shape.length
      visual.legacyBody.height = height
      const tail = visual.legacyTail
      const endTexture = this.rollEndTexture
      if (endTexture) {
        // `LegacyDrumRoll.cs:49-56`：`CentreRight` 锚点 + `CentreLeft` 原点 + `FillMode.Fit`——左缘在结束时刻、保持贴图长宽比、不超过 `L × H` 的父盒。
        const size = computeLegacyRollTailSize(shape.length, height, endTexture.width / endTexture.height)
        tail.visible = true
        tail.position.x = shape.length
        tail.width = size.width
        tail.height = size.height
      } else {
        tail.visible = false
      }
    } else {
      // 内置胶囊：九宫格精灵整体等比放大到屏上高度 `height`（缩放 `k = height / 贴图高`），两端各 `贴图高 / 2` 的半圆因此在屏上恰为半高；
      // 中段在局部坐标里补足长度，使屏上总宽 = `length + height`。局部高度恒为贴图高，端头不随长度变形。
      const capsule = visual.capsule
      const k = height / Math.max(1, capsule.texture.height)
      capsule.scale.set(k)
      capsule.position.x = -shape.radius
      capsule.width = shape.capsuleWidth / Math.max(1e-6, k)
    }

    if (this.legacyHead) {
      // 18e（D241）：头圆 = 官方 `createHeadPiece`（`DrawableDrumRoll.cs:132`）里的 `LegacyCirclePiece`（`TaikoLegacySkinTransformer.cs:109-113`）：
      // 与打击音符同一套贴图选择与尺寸规则（`layoutCirclePiece`，边长 = 鼓卷高），圆心在容器原点 = 头心；颜色与主体同一个出处（`DRUM_ROLL_TINT`），overlay 不染色。
      // 官方 `DrawableTaikoHitObject.cs:129` 的 `OriginPosition` 与 `DrawableDrumRoll.cs:182` 的 `Content.X` 相互抵消，头部 `SkinnableDrawable`（`CentreComponent`）的圆心落在物件时刻。
      // 只有「导入皮肤带 taiko-roll-middle 与 taikohitcircle」才走到这里（`legacyHead` 的定义）；内置胶囊不画头圆。
      const circle = this.layoutCirclePiece('taiko-don', obj.isStrong, height)
      const head = visual.headSprite
      head.texture = circle.baseTexture
      head.width = circle.baseWidth
      head.height = circle.baseHeight
      const headOverlay = visual.headOverlay
      if (circle.overlayTexture) {
        headOverlay.texture = circle.overlayTexture
        headOverlay.width = circle.overlayWidth
        headOverlay.height = circle.overlayHeight
        headOverlay.visible = true
      } else {
        headOverlay.visible = false
      }
    }

    const hitCount = obj.ticks.filter((t) => t.judged && t.result !== HitResult.IgnoreMiss).length
    const ratio = obj.ticks.length > 0 ? hitCount / obj.ticks.length : 0
    // 故事 5：命中速度是否跟得上节奏，在暗色/亮色之间过渡——用已命中比例近似"当前打得够不够快"。
    visual.container.alpha = obj.containerJudged ? Math.max(0, 1 - clamp01((trackTimeMs - obj.endTime) / 200)) : 0.45 + 0.55 * ratio
    this.renderDrumRollTicks(obj, visual, trackTimeMs, screenPxPerOsuPxMs, entryRatio)
    // 21e 1b-B1：枢轴是头心（容器原点，见 `applyFailDrop`）；tick 在鼓卷容器里，跟着转，不单独套。
    if (this.failBook.active) this.applyFailDrop('drumRoll', obj.index, visual.container, 1, trackTimeMs)
  }

  /**
   * 18g（D246）：鼓卷的 tick。官方 `DrawableDrumRoll` 把 tick 挂在 `tickContainer` 里（`DrawableDrumRoll.cs:60-64`，`Depth = -1`），
   * 位置由滚动布局按 tick 自己的时刻定：嵌套物件以父物件的时刻为原点，斜率与主物件相同（`ScrollingHitObjectContainer.cs:271-276,281-288`，
   * `OverlappingScrollAlgorithm.cs:36-37`）。所以容器原点就是头心（物件时刻），tick 的局部 x = (tick.time − obj.time) × 屏上滚速。
   * 可见窗口：tick 的入场（`appearAtMs` 按 tick 自己的时刻）到 `tick.time + HitWindow`——未命中的判定发生在这一刻（`DrawableDrumRollTick.cs:58-59`），之后原样移除（`DrawableHitObject.cs:487-488`）。
   * HD：`TaikoModHidden.cs:47-57`，与 hit 同一条规则（`taikoHdAlphaForObject`，preempt 取鼓卷的滚速）。
   * **未接**：命中后的 200 ms 变换（`DrawableDrumRollTick.cs:81-83`，`tickHitTransform`）需要判定时刻，`TaikoDrumRollTickState` 没有这个字段，本次不改 `TaikoRuleset.ts`，命中的 tick 暂按未命中的规则画（见交付报告的阻塞项）。
   */
  private renderDrumRollTicks(obj: TaikoDrumRollState, visual: DrumRollVisual, trackTimeMs: number, screenPxPerOsuPxMs: number, entryRatio: number): void {
    const preempt = taikoObjectPreemptMs(this.layout.timeRangeMs, obj.scrollPxPerMs)
    const tickDiameter = this.layout.barHeight * taikoObjectSizeRatio(obj.isStrong)
    const pieceDiameter = argonTickPieceDiameter(tickDiameter, TAIKO_DEFAULT_SIZE)
    const increased = this.visibility.increaseFirstObjectVisibility && obj.index === 0
    for (let i = 0; i < obj.ticks.length; i++) {
      const tick = obj.ticks[i]
      const tv = this.tickVisualAt(visual, i)
      const appearAt = this.appearAtMs({ time: tick.time, scrollPxPerMs: obj.scrollPxPerMs }, entryRatio)
      // 18g（D246）：命中的 tick 从判定时刻起 200 ms 内放大到 1.4 并淡出（`DrawableDrumRollTick.cs:81-83`，以 `HitStateUpdateTime` 为起点），
      // 这段时间它仍在场，窗口已过也要画完。未命中的照第一阶段：判定窗口内在场，窗口后隐藏，不做变换。
      const hitAt = tick.result === HitResult.SmallBonus && tick.judgedAtMs !== null ? tick.judgedAtMs : null
      const hitState = hitAt === null ? null : tickHitTransform(trackTimeMs - hitAt)
      const inWindow =
        hitAt === null
          ? trackTimeMs >= appearAt && trackTimeMs <= tick.time + tick.hitWindowMs
          : trackTimeMs >= appearAt && trackTimeMs < hitAt + TICK_HIT_DURATION_MS
      tv.graphics.visible = inWindow
      if (!inWindow) continue
      tv.graphics.position.set((tick.time - obj.time) * obj.scrollPxPerMs * screenPxPerOsuPxMs, 0)
      // 命中变换（缩放、alpha）挂在外层图形上，字形的适配缩放在子图形上，两者互不覆盖。HD 的 alpha 与命中的 alpha 相乘：
      // HD 下 tick 在命中前已淡到 0（`TaikoModHidden.cs:45-57`），命中之后仍是 0，不会因为命中而重新出现。
      const hdAlpha = this.visibility.hidden ? taikoHdAlphaForObject(trackTimeMs, tick.time, preempt, increased) : 1
      tv.graphics.scale.set(hitState ? hitState.scale : 1)
      tv.graphics.alpha = hdAlpha * (hitState ? hitState.alpha : 1)
      const isFirst = i === 0
      if (tv.drawnDiameter !== pieceDiameter || tv.drawnFirst !== isFirst) this.drawTick(tv, pieceDiameter, isFirst)
    }
    for (let i = obj.ticks.length; i < visual.ticks.length; i++) visual.ticks[i].graphics.visible = false
  }

  /** 18g：鼓卷自己的第 `i` 个 tick 图形（不够就在本鼓卷的池里新建；与鼓卷同生命周期，见 `releaseDrumRoll`）。外层 `Container` + 子 `Graphics`（字形）。 */
  private tickVisualAt(visual: DrumRollVisual, i: number): TickVisual {
    const existing = visual.ticks[i]
    if (existing) return existing
    const graphics = new Container()
    const glyph = new Graphics()
    graphics.addChild(glyph)
    visual.ticksLayer.addChild(graphics)
    const created: TickVisual = { graphics, glyph, drawnDiameter: -1, drawnFirst: false }
    visual.ticks.push(created)
    return created
  }

  /** 18g（D246）：画一个 Argon tick 图形（`ArgonTickPiece.cs:45-63`）：首个 tick 是实心圆（`:47-52`）；其余是 angle-left 字形（`:56-63`），
   *  墨迹框适配进 `diameter` 的方框（`SpriteIcon` 的规则，`FillMode.Fit`），横向 `Scale = (0.8, 1)`。字形取 `icons.ts` 的原 path。 */
  private drawTick(tv: TickVisual, diameter: number, isFirst: boolean): void {
    const g = tv.glyph
    if (isFirst) {
      g.clear().circle(0, 0, diameter / 2).fill({ color: DRUM_ROLL_TICK_COLOUR })
      g.pivot.set(0, 0)
      g.scale.set(1, 1)
    } else {
      drawGlyphFitted(g, ICONS['angle-left'].path, diameter, TICK_CHEVRON_SCALE_X, DRUM_ROLL_TICK_COLOUR)
    }
    tv.drawnDiameter = diameter
    tv.drawnFirst = isFirst
  }

  private renderSwell(obj: TaikoSwellState, trackTimeMs: number, screenPxPerOsuPxMs: number, entryRatio: number, visible: Set<number>, dampDeltaMs: number): void {
    const appearAt = this.appearAtMs(obj, entryRatio)
    const disappearAt = obj.endTime + 300
    if (trackTimeMs < appearAt || trackTimeMs > disappearAt) return
    visible.add(obj.index)

    let visual = this.swellAssigned.get(obj.index)
    let fresh = false
    if (!visual) {
      visual = this.acquireSwell()
      this.swellAssigned.set(obj.index, visual)
      fresh = true
    }

    const x = this.layout.hitTargetX + (obj.time - trackTimeMs) * obj.scrollPxPerMs * screenPxPerOsuPxMs
    const clampedX = obj.judged || trackTimeMs >= obj.time ? this.layout.hitTargetX : x // 命中开始后原地不动
    // 18e（D230）：摇铃本体的边长 = 官方 `DrawableSwell.cs:67` 的 `DEFAULT_SIZE` × playfield 高（与普通音符同大；`DefaultSwell` 的 `bodyContainer` 铺满它），
    // 环取这个圆的半径。此前是 `barHeight × 0.42`（直径 0.84，比官方本体大 77%）。官方另有一个 5 倍的目标环（`DefaultSwell.cs:166`）与随进度扩张的环；18e 时本仓没有，18g（D245）补上了（见下文 `expandingRing` 与 `targetRing`）。
    const radius = (this.layout.barHeight * TAIKO_DEFAULT_SIZE) / 2
    visual.container.position.set(clampedX, this.layout.barTop + this.layout.barHeight / 2)

    // 18g（D245）：扩张环。completion 与官方 `DefaultSwell` 同式（`numHits / RequiredHits`，不夹紧）。
    // 初次出现、回退（dampDeltaMs < 0）、或命中数变少（seek）：直接到目标，不做阻尼。
    const requiredHits = Math.max(1, obj.requiredHits)
    const completion = obj.hitsSoFar / requiredHits
    if (fresh || dampDeltaMs < 0 || obj.hitsSoFar < visual.hitsSeen) {
      visual.expandingScale = swellExpandingTargetScale(completion)
      visual.expandingAlpha = swellExpandingAlphaTarget(completion)
      visual.hitsSeen = obj.hitsSoFar
    } else {
      // 每次命中先加 alpha（`DefaultSwell.cs:136`，用加之后的 numHits 算），再做这一帧的阻尼（`:145-149`）。
      while (visual.hitsSeen < obj.hitsSoFar) {
        visual.hitsSeen++
        visual.expandingAlpha += swellHitAlphaBump(visual.hitsSeen / requiredHits)
      }
      const next = advanceSwellExpanding({ scale: visual.expandingScale, alpha: visual.expandingAlpha }, completion, dampDeltaMs)
      visual.expandingScale = next.scale
      visual.expandingAlpha = next.alpha
    }

    if (visual.drawnRadius !== radius) {
      // 扩张环：官方 `CircularContainer` 铺满本体（`DefaultSwell.cs:56`），内层方块 alpha 0.65（`:64`），颜色 `YellowLight`（`:118`）。
      visual.expandingRing.clear().circle(0, 0, radius).fill({ color: SWELL_EXPANDING_COLOUR, alpha: SWELL_EXPANDING_INNER_ALPHA })
      // 目标环：粗边框 1.4（`YellowDark` α0.25，`:23,119`）与细边框 1（白，`:24,93`）。描边画在圆的内侧（官方边框画在 `CircularContainer` 的边缘内）。
      // 1 局部单位 = barHeight / 200 px（playfield 基准高，见 `taikoPreempt.ts`）。
      const unit = this.layout.barHeight / TAIKO_PLAYFIELD_BASE_HEIGHT
      visual.targetRing
        .clear()
        .circle(0, 0, radius - (SWELL_TARGET_RING_THICK_BORDER * unit) / 2)
        .stroke({ width: SWELL_TARGET_RING_THICK_BORDER * unit, color: SWELL_TARGET_COLOUR, alpha: SWELL_TARGET_RING_THICK_ALPHA })
        .circle(0, 0, radius - (SWELL_TARGET_RING_THIN_BORDER * unit) / 2)
        .stroke({ width: SWELL_TARGET_RING_THIN_BORDER * unit, color: 0xffffff })
      if (!this.legacySwell) {
        // 中心圆（`ArgonCirclePiece.cs:51-65` 的层序，`ArgonSwellCirclePiece.cs:18-21` 的强调色）：黑底 α190/255 铺满本体；
        // 外圈厚 20/70、内圈厚 5/70，都是圆环（`RingPiece` 的边框画在圆的边缘内，`RingPiece.cs:37`），外圈颜色 accent × 0.5 alpha（`:38`），内圈 accent。
        const d = radius * 2
        visual.centreBase.clear().circle(0, 0, radius).fill({ color: 0x000000, alpha: ARGON_CENTRE_BASE_ALPHA })
        visual.centreRingOuter
          .clear()
          .circle(0, 0, radius - (ARGON_RING_OUTER_RELATIVE * d) / 2)
          .stroke({ width: ARGON_RING_OUTER_RELATIVE * d, fill: this.swellAccentFill, alpha: ARGON_RING_OUTER_ALPHA })
        visual.centreRingInner
          .clear()
          .circle(0, 0, radius - (ARGON_RING_INNER_RELATIVE * d) / 2)
          .stroke({ width: ARGON_RING_INNER_RELATIVE * d, fill: this.swellAccentFill })
        // 星号（`ArgonSwellCirclePiece.cs:23-31`：`SpriteIcon` 大小 `ICON_SIZE`，缩放 (0.8, 1)）。墨迹框按 `SpriteIcon` 的规则等比适配进方框，见 `drawGlyphFitted`。
        drawGlyphFitted(visual.centreStar, ICONS.asterisk.path, d * ARGON_ICON_SIZE, ARGON_ICON_SCALE_X, SWELL_CENTRE_STAR_COLOUR)
      }
      visual.drawnRadius = radius
    }
    // 目标环的尺度是时间线（`DefaultSwell.cs:164-166`，相对 StartTime，不随判定停下）；扩张环的尺度与 alpha 是上面的阻尼状态。
    // Pixi 的 alpha 只认 [0, 1]；官方的 `Alpha` 不夹紧，但画出来的颜色本来就夹到 1，这里先夹一下，两者看到的一致。
    visual.targetRing.scale.set(swellTargetRingScale(trackTimeMs - obj.time))
    visual.expandingRing.scale.set(visual.expandingScale)
    visual.expandingRing.alpha = clamp01(visual.expandingAlpha)

    // 修复轮 2：导入皮肤的摇铃贴图按修复轮之前的画法：居中，直径 = 本体半径 × 1.1，每 250 ms 转一圈（`(trackTimeMs / 250) % 2π`，即修复轮之前的 `icon.rotation`）。
    // 内置皮肤的中心圆：18g（D245）的旋转（`DefaultSwell.cs:145-146`，阻尼到 completion·Duration/8 度，半衰期 500）。两者都在这一帧更新。
    const icon = visual.icon
    if (icon !== null) {
      icon.rotation = (trackTimeMs / 250) % (Math.PI * 2)
      icon.width = icon.height = radius * SWELL_LEGACY_ICON_PER_RADIUS
    } else {
      // 新出现、回退、seek 直接到目标；暂停（增量 0）时原样保留。Pixi 的 rotation 是弧度，状态存度数。
      const durationMs = obj.endTime - obj.time
      if (fresh || dampDeltaMs < 0 || obj.hitsSoFar < visual.hitsSeen) {
        visual.centreRotationDeg = swellCentreRotationTargetDeg(completion, durationMs)
      } else {
        visual.centreRotationDeg = advanceSwellCentreRotation(visual.centreRotationDeg, completion, durationMs, dampDeltaMs)
      }
      visual.centre.rotation = (visual.centreRotationDeg * Math.PI) / 180
    }

    // 18g（D245）：判定后本体 300 ms 内淡出、放大到 1.4，以判定时刻起算（`DefaultSwell.cs:169-175`）。本体（中心圆）与两环同在 container 里，一起淡出。
    const judgedAt = swellJudgedAtMs(obj)
    if (judgedAt === null) {
      visual.container.alpha = 1
      visual.container.scale.set(1)
    } else {
      const fade = swellBodyJudgementFade(trackTimeMs - judgedAt)
      visual.container.alpha = fade.alpha
      visual.container.scale.set(fade.scale)
    }
    // 21e 1b-B1：失败掉落乘在判定后的淡出缩放上（刚写的 `scale.x`，每帧重写，不累乘）。
    if (this.failBook.active) this.applyFailDrop('swell', obj.index, visual.container, visual.container.scale.x, trackTimeMs)
  }

  /**
   * 21e 1b-B1：失败进行中给一个顶层物件套掉落（官方 `FailAnimationContainer.cs:208-227`，规则见 `shared/failDrop.ts`）。调用方在它自己的画面写完之后调，
   * 所以每帧都在套用之后的值上重新算；判定状态变化后的重新套用天然满足。
   *
   * 枢轴：容器原点就是枢轴（打击音符、摇铃是圆心；鼓卷是头心，X2），所以 `container.position` 就是这一帧不失败时的枢轴（含命中弹跳）。
   * 套用那一帧记下它并冻结：之后不再随滚动变，也不随弹跳再变（官方 `originalPosition`，`:209`）。之后位置 = 冻结枢轴 + (0, 下移 · p)，旋转 = θ·p，缩放 = `baseScale` × (1 − 0.5·p)。
   * 旋转与缩放由 `applyFailDropAtCentre` 写成绝对值，不累乘。`baseScale`：这一帧不失败时的缩放（命中与鼓卷恒 1；摇铃是判定后淡出的缩放）。
   */
  private applyFailDrop(kind: FailDropKind, index: number, container: Container, baseScale: number, trackTimeMs: number): void {
    const key = `${kind}:${index}`
    const record = this.failBook.recordFor(key, trackTimeMs)
    const x = container.position.x
    const y = container.position.y
    let pivot = this.failPivots.get(key)
    if (pivot && pivot.container === container) {
      pivot.x = x
      pivot.y = y
      pivot.baseScale = baseScale
    } else {
      // 第一次套用，或同一个键换了容器（池里回收的另一件视觉）：重新冻结。
      pivot = { kind, index, container, x, y, baseScale, frozenX: x, frozenY: y }
      this.failPivots.set(key, pivot)
    }
    const pose = failDropPose(this.failBook.progressOf(record, trackTimeMs), record.thetaDeg, FAIL_DROP_OFFSET_Y * this.failUnitPx())
    applyFailDropAtCentre(container, pivot.frozenX, pivot.frozenY, { rotationRad: pose.rotationRad, scaleFactor: pose.scaleFactor * baseScale, offsetY: pose.offsetY })
  }

  /** 画布像素 / 官方单位：`barHeight / 200`。下移 400 个单位就是 `400 × 它`（官方 `FailAnimationContainer.cs:228` 的单位是 HitObjectContainer 的坐标，之间只有调整容器的缩放，见 `TaikoPlayfieldAdjustmentContainer.cs`）。 */
  private failUnitPx(): number {
    return this.layout.barHeight / TAIKO_PLAYFIELD_BASE_HEIGHT
  }

  /** `kind` + `index` 的物件现在是否在场（分配着视觉）：在场返回它的容器，否则 null。 */
  private assignedContainerOf(kind: FailDropKind, index: number): Container | null {
    if (kind === 'hit') return this.hitAssigned.get(index)?.container ?? null
    if (kind === 'drumRoll') return this.drumRollAssigned.get(index)?.container ?? null
    return this.swellAssigned.get(index)?.container ?? null
  }

  /** 失败开始那一刻要记下的顶层物件：最近一次渲染里分配到视觉的（即在场的）。 */
  private presentFailKeys(): string[] {
    return [
      ...[...this.hitAssigned.keys()].map((i) => `hit:${i}`),
      ...[...this.drumRollAssigned.keys()].map((i) => `drumRoll:${i}`),
      ...[...this.swellAssigned.keys()].map((i) => `swell:${i}`),
    ]
  }

  /** 测试钩子 `window.__owFailObjects()` 的读数（见 `failDropHook.ts`）：每个有记录的顶层物件一条；`containers` 读真实的 Pixi 容器。 */
  private failDropSnapshot(): FailDropSnapshot {
    const book = this.failBook
    const objects: FailDropObjectReading[] = []
    for (const [key, record] of book.entries()) {
      const sep = key.indexOf(':')
      const kind = key.slice(0, sep) as FailDropKind
      const index = Number(key.slice(sep + 1))
      const container = this.assignedContainerOf(kind, index)
      const pivot = this.failPivots.get(key)
      objects.push({
        key,
        kind,
        thetaDeg: record.thetaDeg,
        dropStartTrackMs: record.dropStartTrackMs,
        progress: book.progressOf(record, this.lastTrackTimeMs),
        pivot: pivot ? { x: pivot.x, y: pivot.y } : null,
        pivotFrozen: pivot ? { x: pivot.frozenX, y: pivot.frozenY } : null,
        live: container !== null,
        containers: container ? [readFailDropContainer(kind, container)] : [],
        parts: [],
        baseScale: pivot ? pivot.baseScale : undefined,
      })
    }
    return {
      mode: 'taiko',
      trackTimeMs: this.lastTrackTimeMs,
      failStartTrackMs: book.failStartTrackMs,
      terminal: book.terminal,
      layerAlpha: this.objectsLayer.alpha,
      canvasScale: this.failUnitPx(),
      objects,
      judgementTexts: this.floatingTextActive.map((e) => ({ alpha: e.visual.text.alpha, worldAlpha: worldAlphaOf(e.visual.text) })),
    }
  }

  // --- 池 ---

  private acquireHit(): HitVisual {
    const pooled = this.hitPool.pop()
    if (pooled) {
      pooled.container.visible = true
      return pooled
    }
    const container = new Container()
    const sprite = new Sprite(getSkinTextureSync('taiko-don'))
    const overlaySprite = new Sprite(getSkinTextureSync('taiko-don')) // 占位纹理，renderHit 里按需替换/隐藏
    sprite.anchor.set(0.5)
    overlaySprite.anchor.set(0.5)
    overlaySprite.visible = false
    container.addChild(sprite, overlaySprite) // overlay 加在后面，画在底色之上
    this.objectsLayer.addChild(container)
    return { container, sprite, overlaySprite }
  }

  private releaseHit(visual: HitVisual): void {
    visual.container.visible = false
    visual.container.position.y = 0
    visual.sprite.alpha = 1
    visual.overlaySprite.visible = false
    visual.overlaySprite.alpha = 1
    // 21e 1b-B1：失败掉落写在容器上的位置、旋转、缩放回恒等（不清纹理、几何引用：回池不等于销毁）。
    resetFailDropTarget(visual.container)
    this.hitPool.push(visual)
  }

  private acquireDrumRoll(): DrumRollVisual {
    const pooled = this.drumRollPool.pop()
    if (pooled) {
      pooled.container.visible = true
      return pooled
    }
    const container = new Container()
    const texture = getSkinTextureSync('taiko-rollbody')
    const tint = DRUM_ROLL_TINT
    // 九宫格：只切左右（`topHeight = bottomHeight = 0`），两端各留 `贴图高 / 2` = 半圆的宽；贴图是满幅胶囊（`taikoRollBody`），
    // 所以切片边界恰好落在半圆与中段的交界。锚点 `(0, 0.5)`：x 从胶囊左缘起、y 以轨道中线居中。
    const capsule = new NineSliceSprite({ texture, leftWidth: texture.height / 2, rightWidth: texture.height / 2, topHeight: 0, bottomHeight: 0, width: texture.width, height: texture.height })
    capsule.anchor.set(0, 0.5)
    capsule.tint = tint
    capsule.visible = !this.legacyRoll
    const legacyBody = new Sprite(texture)
    legacyBody.anchor.set(0, 0.5)
    legacyBody.tint = tint
    legacyBody.visible = this.legacyRoll
    const legacyTail = new Sprite(this.rollEndTexture ?? texture)
    legacyTail.anchor.set(0, 0.5)
    legacyTail.tint = tint
    legacyTail.visible = this.legacyRoll && this.rollEndTexture !== null
    // 头圆（D241）：官方 `Depth = -2`，画在主体与尾盖之上——最后加。内置皮肤下恒隐藏。贴图是占位，`renderDrumRoll` 里每帧按打击音符同一套规则替换。
    const headSprite = new Sprite(texture)
    headSprite.anchor.set(0.5)
    headSprite.tint = DRUM_ROLL_TINT
    headSprite.visible = this.legacyHead
    const headOverlay = new Sprite(texture)
    headOverlay.anchor.set(0.5)
    headOverlay.visible = false
    // 18g（D246）：tick 图层夹在尾盖与头圆之间（官方 `tickContainer` 的 `Depth = -1`：画在主体之上，头圆 `Depth = -2` 之下）。
    const ticksLayer = new Container()
    container.addChild(capsule, legacyBody, legacyTail, ticksLayer, headSprite, headOverlay)
    this.objectsLayer.addChild(container)
    return { container, capsule, legacyBody, legacyTail, headSprite, headOverlay, ticksLayer, ticks: [] }
  }

  private releaseDrumRoll(visual: DrumRollVisual): void {
    visual.container.visible = false
    visual.container.alpha = 1
    resetFailDropTarget(visual.container)
    this.drumRollPool.push(visual)
  }

  private acquireSwell(): SwellVisual {
    const pooled = this.swellPool.pop()
    if (pooled) {
      pooled.container.visible = true
      return pooled
    }
    const container = new Container()
    // 18g（D245）：官方 `DefaultSwell` 的层序，自下而上：扩张环（`:50-67`）、目标环（`:68-105`）、本体中心圆（`:106`）。两环都是 `Blending = Additive`（`:57,76`）。
    const expandingRing = new Graphics()
    expandingRing.blendMode = 'add'
    const targetRing = new Graphics()
    targetRing.blendMode = 'add'
    // 中心圆（`ArgonSwellCirclePiece`）：`centre` 原点在本体中心；黑底、外圈（accent × 0.5 alpha）、内圈（accent）、星号。只在内置皮肤里挂上（修复轮 2）。
    const centre = new Container()
    const centreBase = new Graphics()
    const centreRingOuter = new Graphics()
    const centreRingInner = new Graphics()
    const centreStar = new Graphics()
    centre.addChild(centreBase, centreRingOuter, centreRingInner, centreStar)
    // 修复轮 2：导入皮肤带摇铃贴图时挂贴图（修复轮之前的画法：居中、tint），不挂中心圆；内置皮肤反过来。两者占同一个位置。
    let icon: Sprite | null = null
    if (this.legacySwell) {
      icon = new Sprite(getSkinTextureSync('taiko-swell'))
      icon.anchor.set(0.5)
      icon.tint = SWELL_LEGACY_ICON_TINT
      container.addChild(expandingRing, targetRing, icon)
    } else {
      container.addChild(expandingRing, targetRing, centre)
    }
    this.objectsLayer.addChild(container)
    return {
      container,
      expandingRing,
      targetRing,
      expandingScale: 1,
      expandingAlpha: 0,
      hitsSeen: 0,
      drawnRadius: -1,
      centre,
      centreBase,
      centreRingOuter,
      centreRingInner,
      centreStar,
      centreRotationDeg: 0,
      icon,
    }
  }

  private releaseSwell(visual: SwellVisual): void {
    visual.container.visible = false
    visual.container.alpha = 1
    visual.container.scale.set(1)
    resetFailDropTarget(visual.container)
    visual.centre.rotation = 0
    visual.centreRotationDeg = 0
    visual.centreBase.clear()
    visual.centreRingOuter.clear()
    visual.centreRingInner.clear()
    visual.centreStar.clear()
    visual.expandingRing.clear()
    visual.targetRing.clear()
    visual.drawnRadius = -1
    this.swellPool.push(visual)
  }

  private acquireFloatingText(): FloatingTextVisual {
    const pooled = this.floatingTextPool.pop()
    if (pooled) {
      pooled.text.visible = true
      return pooled
    }
    const text = new Text({ text: '', style: { fill: 0xffffff, fontFamily: canvasFontFamily(), fontWeight: 'bold', fontSize: 20 } })
    text.anchor.set(0.5)
    this.judgementLayer.addChild(text)
    return { text }
  }

  private releaseFloatingText(visual: FloatingTextVisual): void {
    visual.text.visible = false
    visual.text.alpha = 1
  }

  private maybeSpawnFloatingText(key: string, judged: boolean, result: HitResult | null, x: number, y: number, trackTimeMs: number, anchorTimeMs: number): void {
    if (!judged || this.spawnedFloatingText.has(key)) return
    this.spawnedFloatingText.add(key)
    const visual = this.acquireFloatingText()
    visual.text.text = judgementLabel(result)
    visual.text.tint = result === HitResult.Miss ? 0xff6b6b : result === HitResult.Ok ? 0xffe066 : 0x6be07a
    visual.text.position.set(x, y)
    this.floatingTextActive.push({ visual, spawnedAtMs: anchorTimeMs, baseY: y })
  }

  private updateFloatingText(trackTimeMs: number): void {
    for (let i = this.floatingTextActive.length - 1; i >= 0; i--) {
      const entry = this.floatingTextActive[i]!
      const progress = clamp01((trackTimeMs - entry.spawnedAtMs) / FLOATING_TEXT_MS)
      entry.visual.text.alpha = 1 - progress
      entry.visual.text.y = entry.baseY - progress * 24 // 向上飘一段后淡出（故事 14）
      if (progress >= 1) {
        this.releaseFloatingText(entry.visual)
        this.floatingTextActive.splice(i, 1)
      }
    }
  }

  /**
   * 18e（D250）：按下 `action` 时点亮对应象限（官方 `TaikoHalfDrum.OnPressed`，`ArgonInputDrum.cs:195-218`）：
   * `FadeTo(min(alpha + 0.5, 1), 40, OutQuint)` 接 `FadeOut(750, OutQuint)`——起点取按下那一刻该象限的当前 alpha，所以连按叠加、封顶 1。
   * `pressTrackTimeMs` 是按下的游玩时间（生产路径来自 `attachInput` 的 `correctedTrackTimeMs`）；进度之后只由 `render()` 的 `trackTimeMs` 推进，不读墙钟。
   * 公开只为单测直接驱动；生产路径只经 `attachInput`（Single Tap 拦下的按键到不了这里，与官方一致：拦截器排在鼓面之前返回 true，见 `attachInput` 注释）。
   */
  flashDrum(action: TaikoAction, pressTrackTimeMs: number = this.lastTrackTimeMs): void {
    const startMs = pressTrackTimeMs
    for (const quadrant of this.quadrantsToLight(action)) {
      const from = quadrant.active ? drumFlashAlpha(quadrant.startMs, quadrant.fromAlpha, quadrant.peakAlpha, startMs) : 0
      quadrant.fromAlpha = from
      quadrant.peakAlpha = Math.min(from + DRUM_FLASH_ALPHA_STEP, 1)
      quadrant.startMs = startMs
      quadrant.active = true
    }
  }

  /** 官方每个动作只对应一个象限（`RimAction` / `CentreAction` 各属于一个半鼓）。 */
  private quadrantsToLight(action: TaikoAction): DrumQuadrant[] {
    return [this.drumQuadrants[action]]
  }

  /** 每帧按游玩时间推进四个象限（暂停时 `trackTimeMs` 不动 ⇒ 冻结；倍速时 `trackTimeMs` 走得快 ⇒ 墙钟时长按倍率缩）。回退到按下之前就丢弃这次闪光。 */
  private updateDrumFlash(trackTimeMs: number): void {
    const now = trackTimeMs
    for (const quadrant of this.drumQuadrantList) {
      let alpha = 0
      if (quadrant.active) {
        if (now < quadrant.startMs) {
          quadrant.active = false
        } else {
          alpha = drumFlashAlpha(quadrant.startMs, quadrant.fromAlpha, quadrant.peakAlpha, now)
          if (now - quadrant.startMs >= DRUM_FLASH_DOWN_MS + DRUM_FLASH_UP_MS) quadrant.active = false
        }
      }
      quadrant.flash.alpha = alpha
      quadrant.flash.visible = alpha > 0
    }
  }
}
