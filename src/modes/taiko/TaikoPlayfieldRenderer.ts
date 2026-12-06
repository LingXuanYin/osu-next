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

import { BufferImageSource, Container, Graphics, Sprite, Text, Texture, type Geometry } from 'pixi.js'
import { SmoothShapeMesh, SmoothShapes, staticSmoothShapeGeometry } from '../../engine/smoothShapesView.ts'
import type { SmoothFill } from '../../engine/smoothShapes.ts'
import { canvasFontFamily, loadCanvasTextFonts } from '../../design/canvasText.ts'
import { readJudgementTints, WHITE_JUDGEMENT_TINT, type JudgementTint } from '../shared/judgementTints.ts'
import { TaikoRuleset, type TaikoAction, type TaikoObjectState, type TaikoHitState, type TaikoDrumRollState, type TaikoSwellState } from './TaikoRuleset.ts'
import { getSkinTextureSync, getSkinTextureScale, getSkinVersion, loadSkinScoreFont, skinTexturesFor, type TaikoSkinTextures } from './skinTextureBridge.ts'
import type { ComposedSkin } from '../../skin/import/ComposedSkin.ts'
import { Easing, applyEasing } from '../../storyboard/easing.ts'
import type { TaikoLayout } from './layout.ts'
import { JUDGEMENT_MS, judgementPieceAt, ringAt, ringSpecs, type RingSpec } from './taikoJudgementMotion.ts'
import { bakeDrumGlow, DRUM_GLOW_TEXELS } from './drumGlowBake.ts'
import { HitResult, isHit } from '../../scoring/hitResult.ts'
import type { ModeRenderer } from '../../engine/ModeRenderer.ts'
import type { ModeRuleset, RulesetInputEvent } from '../types.ts'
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
import { flashlightShapeOf, flashlightSmoothness, taikoFlashlightCentrePx, taikoHdAlphaForObject, visibilityIsBreakTime, type VisibilityConfig } from '../../mods/visibility.ts'
import { FlashlightField } from '../shared/flashlightField.ts'
import { FlashlightSizeDriver } from '../shared/flashlightDriver.ts'
import { installVisibilityHook, type CirclePieceReading, type DrumRollPixelRect, type DrumRollReading, type DrumRollTickReading, type TaikoDrumReading, type TaikoHitTargetReading, type TaikoLegacyScrollerReading, type TaikoSwellReading, type VisibilityObjectReading, type VisibilitySnapshot } from '../shared/visibilityHook.ts'
import { NO_VISIBILITY, type RendererOptions } from '../shared/visibilityWiring.ts'
import { TAIKO_PLAYFIELD_BASE_HEIGHT, taikoEntryMarginPx, taikoObjectAppearLeadMs, taikoObjectPreemptMs } from './taikoPreempt.ts'
import { TAIKO_BASE_SCROLL_PX_PER_MS } from './convert.ts'
import { advanceSwellExpanding, swellBodyJudgementFade, swellExpandingAlphaTarget, swellExpandingTargetScale, swellHitAlphaBump, swellTargetRingScale, SWELL_EXPANDING_INNER_ALPHA, SWELL_TARGET_RING_THICK_ALPHA, SWELL_TARGET_RING_THICK_BORDER, SWELL_TARGET_RING_THIN_BORDER } from './swellRings.ts'
import { argonTickPieceDiameter, ARGON_ICON_SIZE, TICK_HIT_DURATION_MS, tickHitTransform } from './drumRollTick.ts'
import { ARGON_CENTRE_BASE_ALPHA, ARGON_ICON_SCALE_X, ARGON_RING_INNER_RELATIVE, ARGON_RING_OUTER_ALPHA, ARGON_RING_OUTER_RELATIVE, TAIKO_GLYPHS, type TaikoGlyphName } from '../../skin/svg/taikoTextures.ts'
import { advanceSwellCentreRotation, swellCentreRotationTargetDeg } from './swellRings.ts'
// 21e 1b-B1：失败掉落（官方 `FailAnimationContainer.cs`）与它的测试钩子；公共部分见 `shared/failDrop.ts`、`shared/failDropHook.ts`。
import { FAIL_DROP_OFFSET_Y, FailDropBook, applyFailDropAtCentre, failDropPose, resetFailDropTarget } from '../shared/failDrop.ts'
import { installFailDropHook, readFailDropContainer, type FailDropObjectReading, type FailDropSnapshot } from '../shared/failDropHook.ts'
// 18b：命中特效（纯函数模块，每个导出旁有官方 file:line）与它们的测试钩子。
import { hitTransformAt, type HitTransform } from './hitTransform.ts'
import { ARGON_GLOW_OPACITY, ARGON_GLOW_RADIUS, ARGON_INNER_SIZE, argonExplosionAlpha, argonExplosionDurationMs, argonStrongRingScale, legacyExplosionEnvelope, legacyExplosionScale, legacySecondHitSprites, type ExplosionResult } from './hitExplosion.ts'
import { KIAI_BEAT_EARLY_MS, kiaiFlashAlpha, type KiaiBeat } from './kiaiFlash.ts'
import { argonBarLineAppearance, BAR_LINE_WIDTH_UNITS, barLineAlive, barLineFadeAlpha, LEGACY_BAR_LINE_HEIGHT_RATIO, legacyBarLineSize } from './barLineVisual.ts'
import type { TaikoBarLineDef, TaikoHitType } from './convert.ts'
import { DRUM_ROLL_IDLE_COLOUR, drumRollAlphaAt, drumRollColourAt, type DrumRollTickJudgement } from './drumRollColour.ts'
import { hitShouldBeProxied, swellShouldBeProxied } from './proxyRules.ts'
import { flyingHitAlive, flyingHitShouldSpawn, flyingHitSizeRatio, flyingHitStartMs, flyingHitTransformAt, type FlyingHitSource } from './flyingHit.ts'
import { latestTriggeredBeat } from '../../shell/beatSync.ts'
import { LegacyBarVisual, LegacyDrumVisual, LegacyHitTargetVisual, LegacyKiaiGlowVisual, LegacyScrollerVisual, LegacySwellVisual, type LegacySwellFont, type LegacySwellTextures, type LegacyTexture } from './legacyPlayfieldVisuals.ts'
import { latestKiaiHitMs, legacyKiaiFlashAlpha } from './legacyKiai.ts'
import type { ControlPointInfo } from '../../beatmap/controlPoints.ts'
import { swellLifetimeEndMs } from './legacySwell.ts'
import { countStoryboardSpritePaths, LatestComboJudgement, scrollerBandHeight, scrollerShouldMount } from './legacyScroller.ts'
import { installTaikoEffectsHook, type TaikoEffectsBarLineReading, type TaikoEffectsClipReading, type TaikoEffectsExplosionReading, type TaikoEffectsHitReading, type TaikoEffectsSnapshot } from './effectsHook.ts'
// 48e：旧版帧动画的取法与帧序号，复用 osu 的跟随圈 / 滑条球已在用的那一份（`LegacySkinExtensions.GetAnimation` 与 `Animation` 的播放位置）。
import { loadLayerAnimation, type LegacyAnimation, type LegacyFrame } from '../osu/osuLegacySkin.ts'
import { legacyAnimationFrameIndex } from '../osu/osuLegacyFeedbackCurves.ts'
import { currentSkin } from '../../skin/currentSkin.ts'
// #159：纵向轨道（轨道画布 → 屏幕的变换）与触屏鼓区。
import { currentDeviceProfile } from '../../platform/deviceProfile.ts'
import { computeTaikoTrackFrame, resolveTaikoTrackDirection, trackPointToScreen, type TaikoTrackFrame } from './trackFrame.ts'
import { computeDrumTouchGeometry, drumTouchReservePx } from './touchDrum.ts'
import { mountDrumTouchLayer, type DrumTouchLayer, type DrumTouchSink } from './touchDrumLayer.ts'
import { installTaikoTrackHook, type TaikoTrackSnapshot } from './trackHook.ts'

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
/** 339：内置皮肤的 Argon 音符贴图烘好了颜色，精灵不 tint（白 = 原样显示）。导入皮肤的旧音符圈仍用 `DON_TINT` / `KAT_TINT`。 */
const NO_TINT = 0xffffff
/** 精灵当前拿的是哪张内置 Argon 音符贴图：按贴图对象的身份认（与绘制时 `getSkinTextureSync` 取的是同一份缓存），不读绘制时存下的参数。 */
function argonTextureNameOf(texture: Texture): TaikoEffectsHitReading['texture'] {
  if (texture === getSkinTextureSync('taiko-argon-don')) return 'taiko-argon-don'
  if (texture === getSkinTextureSync('taiko-argon-kat')) return 'taiko-argon-kat'
  return 'other'
}
/** 18b（D240）：鼓卷主体（内置胶囊 / 导入皮肤的主体、尾盖、头圆）的染色：四者同一个出处（官方 `DrawableDrumRoll.cs:199-205`：主体与头圆同一个 `AccentColour`）。
 *  颜色每帧由 `drumRollColourAt`（按 tick 的命中 / 漏判计数在 `#eeaa00` 与 `#cc6600` 之间插值）给出；这里是创建视觉时的初值（`rollingHits = 0`，`DrawableDrumRoll.cs:191-193`）。 */
const DRUM_ROLL_TINT = DRUM_ROLL_IDLE_COLOUR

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

/** 把一个平台比例烘成发光纹理（预乘白 RGBA8；与 `flashlightField.ts` / `coverMask.ts` 同一个 `BufferImageSource` + `'premultiplied-alpha'` 写法）。 */
function bakeGlowTexture(plateau: number): Texture {
  return new Texture({ source: new BufferImageSource({ resource: bakeDrumGlow(plateau), width: DRUM_GLOW_TEXELS, height: DRUM_GLOW_TEXELS, alphaMode: 'premultiplied-alpha' }) })
}

/** 一个象限（半鼓 × 咔 / 咚）的闪光：容器（alpha 就是官方 `rimHit / centreHit` 的 `Alpha`）里先是发光，再是亮色圆盘。 */
interface DrumQuadrant {
  readonly flash: Container
  readonly glow: Sprite
  readonly body: SmoothShapes
  /** 最近一次按下的游玩时间、按下那一刻的 alpha（`FadeTo` 的起点）、本次升到的峰值（`min(起点 + 0.5, 1)`）；`active` = 还在时序内。 */
  startMs: number
  fromAlpha: number
  peakAlpha: number
  active: boolean
  /** 39j：旧版鼓面在场且这一张的贴图在时，内置的这一象限不亮（旧版贴图替它亮）。 */
  suppressed: boolean
}
interface DrumHalf {
  readonly container: Container
  readonly mask: Graphics
  readonly rimBase: SmoothShapes
  readonly centreBase: SmoothShapes
}

/**
 * 一个象限在游玩时间 `nowMs` 的 alpha：升段 `from → peak`（40 ms，OutQuint），接降段 `peak → 0`（750 ms，OutQuint）。
 * `nowMs < startMs` 返回 0（调用方在回退时丢弃这次闪光）。后一次按下的 `FadeTo` 会顶掉前一次尚未开始的降段
 * （`TargetGroupingTransformTracker.AddTransform`：移除之后开始的同属性变换），起点取按下那一刻的当前 alpha，所以连按叠加、封顶 1。
 */
function drumFlashAlpha(startMs: number, fromAlpha: number, peakAlpha: number, nowMs: number): number {
  const elapsed = nowMs - startMs
  if (elapsed < 0) return 0
  if (elapsed < DRUM_FLASH_DOWN_MS) return fromAlpha + (peakAlpha - fromAlpha) * applyEasing(Easing.OutQuint, elapsed / DRUM_FLASH_DOWN_MS)
  const fade = elapsed - DRUM_FLASH_DOWN_MS
  if (fade >= DRUM_FLASH_UP_MS) return 0
  return peakAlpha * (1 - applyEasing(Easing.OutQuint, fade / DRUM_FLASH_UP_MS))
}

/** 18g（D245）：中心圆的星号颜色。`ArgonSwellCirclePiece.cs:23-31` 的 `SpriteIcon` 没设 `Colour`，取缺省的白色。 */
const SWELL_CENTRE_STAR_COLOUR = 0xffffff
/** 18g（D245）：中心圆强调色的竖直渐变（`ArgonSwellCirclePiece.cs:18-21`）：顶 (240,201,0)、底 (167,139,0)。 */
const SWELL_ACCENT_TOP = 0xf0c900
const SWELL_ACCENT_BOTTOM = 0xa78b00
// 339：`ARGON_CENTRE_BASE_ALPHA`（黑底）、`ARGON_RING_OUTER_*` / `ARGON_RING_INNER_RELATIVE`（两个环）、`ARGON_ICON_SCALE_X`（图标）的出处在 `taikoTextures.ts`，
// 与烘进音符贴图的几何共用一处；摇铃中心圆（下面）与之同值。
/** 18g（D245）：扩张环的颜色（`OsuColour.cs:330` `YellowLight`，`DefaultSwell.cs:118`）与目标环粗边框的颜色（`OsuColour.cs:332` `YellowDark`，`DefaultSwell.cs:119`）。 */
const SWELL_EXPANDING_COLOUR = 0xffdd55
const SWELL_TARGET_COLOUR = 0xeeaa00
/** 18g（D246）：鼓卷 tick 的颜色。`ArgonTickPiece.cs` 与 `DrawableDrumRoll.cs` 都没给 tick 设颜色，取 Drawable 缺省的白色。 */
const DRUM_ROLL_TICK_COLOUR = 0xffffff
/** 18g（D246）：`ArgonTickPiece.cs:62` 非首个 tick 的 angle-left 图标 `Scale = (0.8, 1)`（横向压窄）。 */
const TICK_CHEVRON_SCALE_X = 0.8

/**
 * 18b（D298）：判定之后音符还要画多久（官方 `DrawableHit.UpdateHitStateTransforms`，`DrawableHit.cs:169-196`，开关照 `fetched-fc819e0` 的同一方法，见 `hitTransform.ts` 头注释）：
 * 命中 + 动画开：`FadeOut(800)`；命中 + 动画关：`FadeOut()` 立刻消失，对象多活 `SECOND_HIT_WINDOW = 30` ms 等大音符第二击（只是生命期，画面上 alpha 已是 0）；
 * 漏判：`FadeOut(100)`，动画关时 60。起点是判定时刻（`HitStateUpdateTime`），不是物件时刻。
 */
const HIT_LIFETIME_MS = 800
const HIT_LIFETIME_NO_ANIMATION_MS = 30
const MISS_LIFETIME_MS = 100
const MISS_LIFETIME_NO_ANIMATION_MS = 60
/** 还没判定的音符在物件时刻之后最多画多久（被动漏判发生在 Ok 窗之后的第一帧，OD 0 时 Ok 窗 ≤ 140 ms）；之后一定已被判定。 */
const UNJUDGED_LINGER_MS = 360
/** 爆炸的两个生命期上限之外的保险：旧版爆炸 300 ms（`LegacyHitExplosion.cs:68`）、第二击再 50 ms；Argon 480 / 230、第二击环再 500 ms（`argonExplosionDurationMs`）。 */
const LEGACY_EXPLOSION_LIFETIME_MS = 300
/** 飞出小音符的分配键：`鼓卷序号 × 步长 + tick 序号`（步长大于任何鼓卷的 tick 数）。 */
const FLYING_KEY_STRIDE = 1_000_000
/** 爆炸内圈的半径（单位 = 播放场高的 1/200）：容器边长 = `DEFAULT_SIZE` × 200（`HitExplosion.cs:49`），内圈 0.85（`ArgonHitExplosion.cs:46`）。 */
const EXPLOSION_INNER_RADIUS_UNITS = (TAIKO_DEFAULT_SIZE * TAIKO_PLAYFIELD_BASE_HEIGHT * ARGON_INNER_SIZE) / 2
/** 爆炸发光纹理的平台比例：内圈半径 /（内圈半径 + 发光半径 45，`ArgonHitExplosion.cs:63`）。 */
const EXPLOSION_GLOW_PLATEAU = EXPLOSION_INNER_RADIUS_UNITS / (EXPLOSION_INNER_RADIUS_UNITS + ARGON_GLOW_RADIUS)
/** 旧版导入皮肤的命中图名（`TaikoLegacySkinTransformer.cs:228-239` 的 `getHitName`）：Great → `taiko-hit300`、Ok → `taiko-hit100`、Miss → `taiko-hit0`，强击图加 `k`（`:185`）。 */
const LEGACY_HIT_NAME: Readonly<Record<ExplosionResult, string>> = { great: 'taiko-hit300', ok: 'taiko-hit100', miss: 'taiko-hit0' }
/** 122（D-02）：判定字（官方 `ArgonJudgementPiece`）的字体：Regular 20、字距 10（局部单位）。文字以 2 倍字号画、再按 `unit × 0.5` 缩放，放大到 2 倍显示（1080p 以上）时仍清晰。 */
const JUDGEMENT_FONT_UNITS = 20
const JUDGEMENT_SPACING_UNITS = 10
const JUDGEMENT_TEXT_SUPERSAMPLE = 2
/** 环爆的环厚（官方 `RingExplosion` 的 `thickness`）。 */
const JUDGEMENT_RING_THICKNESS = 4

const TAIKO_SCOPE: RulesetScope = { ruleset: 'taiko', variant: 1 }

export interface TaikoInputHandle {
  detach(): void
  /** 强制松开当前所有持有中的键位（暂停/失焦时用）——大音符第二击的"必须持续按住"语义如果不在
   *  暂停前补发松开，恢复后会一直算"仍按住"。 */
  releaseAll(): void
  /** #159：触屏鼓区进判定输入的入口（与键盘同一条路径：Single Tap 门、`correctedTrackTimeMs`、`SimultaneousBindingMode.Unique` 去重）。
   *  挂了鼓区层时由层调用；没挂时也在，单测直接驱动它。 */
  readonly touch: DrumTouchSink
}

/** #159：测试显式打开触屏鼓区（`window.__owForceTaikoTouchDrum = true`，只在测试构建里读）。产品里挂不挂只由游玩屏经 `setTouchLayout` 决定。 */
function touchDrumForcedByTest(): boolean {
  if (__OW_TEST_HOOKS__ && typeof window !== 'undefined') return (window as unknown as { __owForceTaikoTouchDrum?: boolean }).__owForceTaikoTouchDrum === true
  return false
}

interface HitVisual {
  readonly container: Container
  readonly sprite: Sprite
  readonly overlaySprite: Sprite
  /** 18b：Argon 的白闪层（官方 `ArgonCirclePiece.cs:51-58` 的 `flash`，白色圆、加色混合）：kiai 拍上的逐音符闪与命中白闪共用这一层。旧版皮肤不画（旧版的 kiai 闪归 39j 2d，D342）。 */
  readonly flash: SmoothShapes
  /** 39j（D342）：旧版音符圈的 kiai 闪（官方 `LegacyKiaiFlashingDrawable`：底层的一份加色副本，kiai 拍上 FadeTo(0.3) 再淡出）；只有导入皮肤的音符圈才有，内置为 null。 */
  readonly kiaiSprite: Sprite | null
  flashDiameter: number
  /** 339：这一帧画的是咚还是咔（钩子读数用；内置贴图不 tint，不能再从精灵的染色反推）。 */
  hitType: TaikoHitType
}

/** 18b：一个命中爆炸（官方 `HitExplosion`，`UI/HitExplosion.cs`）。Argon：外圈（咔 / 咚各一份渐变）+ 发光 + 内圈白盘；旧版：`taiko-hit*` 精灵与可选的强击精灵。 */
interface ExplosionVisual {
  readonly container: Container
  readonly outerRim: SmoothShapes
  readonly outerCentre: SmoothShapes
  readonly glow: Sprite
  readonly inner: SmoothShapes
  readonly legacySprite: Sprite
  readonly legacyStrongSprite: Sprite
  drawnDiameter: number
  /** 这一帧写进去的元信息（只供测试钩子读）。 */
  result: ExplosionResult
  isRim: boolean
  isLegacy: boolean
  judgedAtMs: number
  /** 48e：这一帧旧版普通图 / 强击图用的帧表（钩子按精灵上的真实贴图在表里的位置报帧序号）；Argon 或没有强击图为 null。 */
  legacyFrames: readonly LegacyFrame[] | null
  legacyStrongFrames: readonly LegacyFrame[] | null
}

/** 小节线上下的锚条：竖直渐变，靠轨道的一端白、远端透明（`ArgonBarLine.cs:50,62` `ColourInfo.GradientVertical`）。 */
const BAR_ANCHOR_TOP_FILL: SmoothFill = { from: 0xffffff, fromAlpha: 0, to: 0xffffff, toAlpha: 1, direction: 'y' }
const BAR_ANCHOR_BOTTOM_FILL: SmoothFill = { from: 0xffffff, fromAlpha: 1, to: 0xffffff, toAlpha: 0, direction: 'y' }

/** 18b：一条小节线（官方 `DrawableBarLine`，`Objects/Drawables/DrawableBarLine.cs`）：Argon 是主线 + 上下两个加色渐变锚；旧版是 `taiko-barline` 精灵。 */
interface BarLineVisual {
  readonly container: Container
  readonly line: SmoothShapes
  readonly topAnchor: SmoothShapes
  readonly bottomAnchor: SmoothShapes
  readonly legacySprite: Sprite
  drawnHeight: number
  drawnWidth: number
}

/**
 * 旧版爆炸每档的动画（48e）：官方 `GetAnimation(名字, animatable: true, looping: false)`（`TaikoLegacySkinTransformer.cs:171-190`）——皮肤链上第一个有 `名字-0` 或 `名字` 的层答，
 * 有帧序列取 `-0`、`-1`… 到第一张缺的为止，否则单张（`LegacySkinExtensions.cs:58-109`）；帧长 1000 / 60（`applyConfigFrameRate` 为假，`:225-240`）。
 * 强击图 `名字k` 取自同一层（转换器的 `this.GetAnimation`）。门：这一档帧序列或单张有一个存在。
 */
interface LegacyExplosionTextures {
  readonly normal: LegacyAnimation
  readonly strong: LegacyAnimation | null
}

/** 帧表里 `t` 时刻显示的那一帧：爆炸开始（判定时刻）时 `GotoFrame(0)`（`LegacyHitExplosion.cs:65-66`），不循环，停在最后一帧。 */
function legacyExplosionFrame(animation: LegacyAnimation, judgedAtMs: number, trackTimeMs: number): LegacyFrame {
  return animation.frames[legacyAnimationFrameIndex(trackTimeMs, judgedAtMs, animation.frames.length, animation.frameLengthMs, false)]!
}

/** 精灵上的贴图在帧表里的位置（钩子读数：读真实 Pixi 状态，不重算公式）。找不到记 0。 */
function frameIndexOf(frames: readonly LegacyFrame[], sprite: Sprite): number {
  return Math.max(0, frames.findIndex((f) => f.texture === sprite.texture))
}

/** 48e：皮肤链（谱面层在前、玩家层在后）上逐层问三档旧版爆炸。没有导入皮肤时三档都是 null。 */
function loadLegacyExplosions(skin: ComposedSkin): Promise<Record<ExplosionResult, LegacyExplosionTextures | null>> {
  // 179：爆炸的帧归这一套纹理（`skinTexturesFor(skin)`）：同一套里只解一次，随这一套过帧后退役。
  const textures = skinTexturesFor(skin)
  return textures.lazy('legacyExplosions', () => decodeLegacyExplosions(textures, skin))
}

async function decodeLegacyExplosions(textures: TaikoSkinTextures, skin: ComposedSkin): Promise<Record<ExplosionResult, LegacyExplosionTextures | null>> {
  const layers = skin.legacyLayers()
  const load = async (result: ExplosionResult): Promise<LegacyExplosionTextures | null> => {
    const name = LEGACY_HIT_NAME[result]
    for (const layer of layers) {
      // 爆炸贴图不传 `maxSize`（不裁切），帧长不读 `AnimationFramerate`。
      const normal = await loadLayerAnimation(textures, layer, name, Infinity, Infinity, false)
      if (normal === null) continue
      // 强击图只有 Great / Ok 才取（`:181-185`）；Miss 没有强击图。
      const strong = result === 'miss' ? null : await loadLayerAnimation(textures, layer, `${name}k`, Infinity, Infinity, false)
      return { normal, strong }
    }
    return null
  }
  const [great, ok, miss] = await Promise.all([load('great'), load('ok'), load('miss')])
  return { great, ok, miss }
}

/**
 * 鼓卷的可视对象（18d）。容器原点 = 头部圆心（物件时刻的位置、轨道中线）；三个子对象互斥地显示：
 *   - 内置皮肤：`capsule`（抗锯齿的胶囊图元：两端半圆半径 = 半高；官方 `ArgonElongatedCirclePiece` 的胶囊，底是 `Circle`，`ArgonCirclePiece.cs:59`）；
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
  readonly capsule: SmoothShapes
  /** 185：胶囊两端半圆的屏上半径（= 半高；钩子读它）。 */
  capsuleRadius: number
  readonly legacyBody: Sprite
  readonly legacyTail: Sprite
  readonly headSprite: Sprite
  /** 39j（D342）：头圆的 kiai 闪（`LegacyCirclePiece` 底层的加色副本，同音符圈）；只有画头圆时才有，否则为 null。 */
  readonly headKiai: Sprite | null
  readonly headOverlay: Sprite
  /** 48e：内置胶囊的 Argon 闪层（`ArgonElongatedCirclePiece` 继承 `ArgonCirclePiece` 的 `flash`：白色、加色混合、铺满整条胶囊），只有 kiai 拍上的闪；旧版主体不画。 */
  readonly flash: SmoothShapes
  /** 胶囊与闪层上一次画出来的宽、高（px；两者同一个形状）；变了才重画。 */
  flashWidth: number
  flashHeight: number
  /** 18g（D246）：tick 的图层（官方 `tickContainer`，`Depth = -1`：画在主体之上、头圆之下）与这一鼓卷自己的 tick 图形池（与鼓卷同生命周期）。 */
  readonly ticksLayer: Container
  readonly ticks: TickVisual[]
}

/** 18g（D246）：一个 Argon tick 图形（首个 tick 是圆，其余是 angle-left 的 V 形）。`graphics` 承载位置、alpha 与命中变换（`tickHitTransform`），
 *  `glyph` 是它的子图形：字形按墨迹框适配（`drawTick`），两套变换分层，互不覆盖。`drawn*` 记录上一次画出来的尺寸与形状，变了才重画。 */
interface TickVisual {
  readonly graphics: Container
  /** 185：V 形字形（贴图精灵，见 `fitGlyph`）与首个 tick 的实心圆（抗锯齿图元）；同一时刻只有一个可见。 */
  readonly glyph: Sprite
  readonly dot: SmoothShapes
  /** 39j（D333）：导入皮肤的 `sliderscorepoint` 精灵（`TaikoLegacySkinTransformer.cs:137-138`）；皮肤没有这张图时为 null、字形照旧。有它时 `glyph` 不画。 */
  readonly legacy: Sprite | null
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
  /** 339：基础贴图是烘好颜色的内置 Argon 贴图（不 tint）。导入皮肤的贴图为 false，仍按 DON / KAT 染色。 */
  baseBaked: boolean
}

/** 任一 Pixi 显示对象的世界包围盒（钩子读数：真实 Pixi 状态，不是公式副本）。 */
function worldRect(target: Container): DrumRollPixelRect {
  const b = target.getBounds()
  return { left: b.minX, right: b.maxX, top: b.minY, bottom: b.maxY }
}

/**
 * 18g（D245/D246）：把一个字形精灵摆成以原点居中、按官方 `SpriteIcon` 规则适配进 `box` × `box` 方框的样子（`SpriteIcon.cs:154-158`）：
 * 字形的墨迹框（不是 em 格）按 `min(box/墨迹宽, box/墨迹高)` 等比缩放，墨迹中心落在原点；再乘 `scaleX`（官方 `Scale = (0.8, 1)`）。
 * 185：字形是一张正好是墨迹框的白色贴图（`taikoTextures.ts` 的 `TAIKO_GLYPHS`，不开 mipmap，见该处注释；官方 `SpriteIcon` 也是贴图），所以显示尺寸 = 墨迹框 × 比例。
 * 返回墨迹的显示高度（钩子的 `iconDiameter` 读它）。
 */
function fitGlyph(sprite: Sprite, name: TaikoGlyphName, box: number, scaleX: number): number {
  const g = TAIKO_GLYPHS[name]
  const inkW = g.maxX - g.minX
  const inkH = g.maxY - g.minY
  const s = Math.min(box / inkW, box / inkH)
  sprite.position.set(0, 0)
  sprite.width = inkW * s * scaleX
  sprite.height = inkH * s
  return inkH * s
}

/** 字形贴图：皮肤层里的内置贴图（不开 mipmap，原因见 `TAIKO_GLYPHS`）。 */
function glyphTexture(name: TaikoGlyphName): Texture {
  return getSkinTextureSync(name)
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
  readonly expandingRing: SmoothShapes
  readonly targetRing: SmoothShapes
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
  readonly centreBase: SmoothShapes
  readonly centreRingOuter: SmoothShapes
  readonly centreRingInner: SmoothShapes
  /** 48e：中心圆的 Argon 闪层（`ArgonSwellCirclePiece` 继承 `ArgonCirclePiece` 的 `flash`：白色、加色混合的圆，在两个环之后、星号之前），只有 kiai 拍上的闪。 */
  readonly centreFlash: SmoothShapes
  readonly centreStar: Sprite
  /** 185：星号墨迹的显示高度（钩子的 `iconDiameter`；星号是贴图精灵，包围盒不再是墨迹框外的东西，直接记下）。 */
  starInkHeight: number
  centreRotationDeg: number
  /** 39j：导入皮肤的旧版摇铃（`LegacySwell`，门 `spinner-circle`）；内置皮肤为 null（画 Argon 的扩张环、目标环与中心圆）。有它时容器里只挂它，扩张环 / 目标环 / 中心圆不挂。 */
  readonly legacy: LegacySwellVisual | null
}

interface FloatingTextVisual {
  readonly text: Text
  /** 环爆的环（最多 8 个，`ringSpecs` 给个数；池里复用）。173：共享几何的抗锯齿环。 */
  readonly rings: SmoothShapeMesh[]
}

/** 一个在场的判定字：判定后经过的时间从 `spawnedAtMs` 起算（判定时刻，D343）。 */
interface FloatingTextEntry {
  readonly visual: FloatingTextVisual
  readonly key: string
  readonly spawnedAtMs: number
  readonly result: ExplosionResult
  readonly specs: readonly RingSpec[]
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

/** 字符串键 → 32 位种子（FNV-1a）。 */
function hashKey(key: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193)
  return h | 0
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
async function tryLoadOptionalTexture(textures: TaikoSkinTextures, elementName: string): Promise<Texture | null> {
  try {
    return await textures.get(elementName)
  } catch {
    return null
  }
}

/** 按皮肤链装好的可选贴图、旧版爆炸与摇铃的分数字体（见 `loadTaikoSkinParts`）。 */
export interface TaikoSkinParts {
  readonly optionalTextures: Map<string, Texture | null>
  readonly scoreFont: LegacySwellFont | null
  readonly legacyExplosions: Readonly<Record<ExplosionResult, LegacyExplosionTextures | null>>
}

const NO_LEGACY_EXPLOSIONS: Readonly<Record<ExplosionResult, LegacyExplosionTextures | null>> = { great: null, ok: null, miss: null }

/** 按一份合成皮肤（开局是 `currentSkin`；48u 游玩中换层是目标开关下的快照）装好渲染器的皮肤部件。导出只为单测（179）。 */
export async function loadTaikoSkinParts(skin: ComposedSkin): Promise<TaikoSkinParts> {
  const textures = skinTexturesFor(skin)
  await Promise.all([textures.get('taiko-don'), textures.get('taiko-kat'), textures.get('taiko-argon-don'), textures.get('taiko-argon-kat'), textures.get('taiko-rollbody'), textures.get('taiko-glyph-chevron'), textures.get('taiko-glyph-asterisk')])
  // `taiko-roll-end`：导入皮肤的鼓卷尾盖（`LegacyDrumRoll.cs:54`），内置皮肤没有这张图——解析不到就是 `null`。
  // 18b（D334）：小节线的旧版图（内置皮肤没有，解析不到就是 `null`）。各档命中爆炸（48e：可以是帧序列）另由 `loadLegacyExplosions` 逐层取。
  // 39j：旧版组件的贴图（判定圈、鼓面、轨道条、鼓卷 tick、摇铃的 `spinner-*` 一组），同样是可选的：门不满足就解析不到。
  const optionalNames = ['taiko-hit-overlay', 'taiko-big', 'taiko-big-overlay', 'taiko-roll-end', 'taiko-barline', 'taiko-hit-target', 'taiko-approach', 'taiko-bar-right', 'taiko-bar-left', 'taiko-drum-outer', 'taiko-drum-inner', 'taiko-roll-tick', 'taiko-swell-warning', 'taiko-swell-circle', 'taiko-swell-approach', 'taiko-swell', 'taiko-slider', 'taiko-slider-fail', 'taiko-bar-right-glow', 'taiko-glow']
  const optionalTextures = new Map<string, Texture | null>()
  const [legacyExplosions] = await Promise.all([
    loadLegacyExplosions(skin),
    ...optionalNames.map(async (name) => {
      optionalTextures.set(name, await tryLoadOptionalTexture(textures, name))
    }),
  ])
  // 摇铃的剩余次数用皮肤的分数字体：只在摇铃的门满足时才去取字形，内置皮肤不碰。
  const swellGate = textures.scale('taiko-swell-circle') !== undefined && optionalTextures.get('taiko-swell-circle') != null
  const scoreFont = swellGate ? await loadSkinScoreFont(skin) : null
  return { optionalTextures, scoreFont, legacyExplosions }
}

export class TaikoPlayfieldRenderer implements ModeRenderer {
  private readonly stage: Container
  /** 22h-2：所有池化物件（音符、鼓卷、摇铃）挂在这一层，FL 层是它的兄弟、在其上（裁定第 8 条）。21e 1b-B1：失败时整层淡出。 */
  private readonly objectsLayer: Container
  /**
   * 48f：物件层的裁切（官方 `TaikoPlayfield.cs:134-141` 的 `Masked hit objects content`，`Masking = true`）。裁切矩形是那个容器自己的整块
   * （framework `CompositeDrawable.DrawNode.cs:95` `MaskingRect = Source.DrawRectangle`，它的左内边距 76 只挪子物件的原点、不缩小裁切）：
   * 它铺满 `Right area`（`:91-95`，左内边距 `INPUT_DRUM_WIDTH`），所以 x 从输入鼓区域右缘（180 单位 = `layout.drumWidth`）到播放场右缘，y 是条带上下缘。
   * 只裁没代理的物件：代理层（`:168-171`）、飞出的小音符（`:173`）、判定文字、爆炸与小节线都不在这个容器里。挂在物件层自己名下（同鼓面两半的遮罩），`layoutStatic()` 随布局重画。
   */
  private readonly objectsMask: Graphics
  /** 21e 1b-B1：判定文字（飘字）层。官方判定文字在 `judgementContainer`（`TaikoPlayfield.cs:157`），画在所有物件之上、不随物件层淡出，所以挂在物件层之后。 */
  private readonly judgementLayer: Container
  /** 18b：命中爆炸层。官方 `hitExplosionContainer` 在判定圈之下（`TaikoPlayfield.cs:98-117` 的 `"Elements behind hit objects"`：爆炸容器在前、`HitTarget` 在后），不在 `HitObjectContainer` 里，所以不随失败淡出、不掉落。 */
  private readonly explosionLayer: Container
  /** 18b：小节线层。官方 `barLinePlayfield` 在判定圈之后、物件之前（`:120-133` 的 `"Bar line content"`），不是嵌套 playfield（`:49-53`），失败时不淡不掉。 */
  private readonly barLineLayer: Container
  /** 18b（D329）：代理层。官方 `topLevelHitContainer`（`TaikoPlayfield.cs:168`）在判定文字之后：命中的音符（`DrawableHit.cs:173-175` `ProxyContent()`）与摇铃（`DrawableSwell.cs:187-190`）的内容搬进来，盖在判定文字之上。
   *  透明度仍沿原物件的父链相乘（`Drawable.cs:1640,1651`），所以这一层的 alpha 每帧跟物件层的 alpha 相等（失败时物件层的淡出对代理出去的内容同样生效）。 */
  private readonly proxyLayer: Container
  /** 18b（D341）：鼓卷 tick 命中时飞出的小音符层。官方 `drumRollHitContainer`（`TaikoPlayfield.cs:149`）的代理在 `topLevelHitContainer` 之后（`:173`），盖在一切之上（鼓面除外）；它不在 `HitObjectContainer` 里，所以不随失败淡出。 */
  private readonly flyingLayer: Container
  private readonly bar: Graphics
  /** 18e：判定圈（Argon `ArgonHitTarget` 的本仓对应物）——外圈、内圈、上下两条短条各一个 Graphics，挂在这个容器下（钩子分别读真实包围盒）。 */
  private readonly hitTarget: Container
  // 173：判定圈的圆与短条画成带抗锯齿的图元（`engine/smoothShapesView.ts`；官方 `Circle` 是 `Masking` 的圆，遮罩着色器抹边），画布不开 MSAA。
  private readonly hitTargetOuter: SmoothShapes
  private readonly hitTargetInner: SmoothShapes
  private readonly hitTargetUpper: SmoothShapes
  private readonly hitTargetLower: SmoothShapes
  /** 18e（D250）：输入鼓面（Argon `ArgonInputDrum`）= 左右两个半鼓（遮罩裁成半边）+ 中缝；每个半鼓里有咔（外圈）与咚（内盘）的静止底色与各自的亮色闪光层。 */
  private readonly drumBody: Container
  private readonly drumLeft: DrumHalf
  private readonly drumRight: DrumHalf
  private readonly drumSplitOuter: SmoothShapes
  private readonly drumSplitInner: SmoothShapes
  private readonly drumQuadrants = {} as Record<TaikoAction, DrumQuadrant>
  private readonly drumQuadrantList: DrumQuadrant[] = []
  /** 亮色渐变（水平，左 → 右 = 起色 → 止色），左右两半鼓共用。 */
  private readonly rimHitGradient: SmoothFill
  private readonly centreHitGradient: SmoothFill
  /** 18g（D245）：摇铃中心圆的强调色（`ArgonSwellCirclePiece.cs:18-21` 的竖直渐变，顶 → 底）。渲染器共用一份，dispose 时销毁。 */
  private readonly swellAccentFill: SmoothFill
  /** 发光的径向纹理（`drumGlowBake.ts`）：咔、咚各一张（平台比例不同），四个象限里的发光精灵共用。 */
  private readonly rimGlowTexture: Texture
  private readonly centreGlowTexture: Texture
  /** 18b：爆炸内圈的发光纹理（平台比例见 `EXPLOSION_GLOW_PLATEAU`），咔 / 咚共用，精灵 `tint` 给颜色。 */
  private readonly explosionGlowTexture: Texture
  /** 18b：Argon 小节线上下锚的竖直渐变（`ArgonBarLine.cs:47-64`）：上锚透明 → 白、下锚白 → 透明，所有小节线共用。 */

  private layout: TaikoLayout
  /** #159：轨道画布 → 屏幕的变换（`trackFrame.ts`）。横向时是恒等变换，各层直接挂在舞台上，与 #159 之前逐像素相同；
   *  纵向时各层挂进 `trackRoot`（转 −90° 立起来），`layout` 与 `canvasWidth` 都是轨道画布里的量。 */
  private frame: TaikoTrackFrame
  private readonly trackRoot: Container
  /** 舞台（屏幕）尺寸：`resize()` 传进来的值。横向时与轨道画布相同。 */
  private screenWidth: number
  private screenHeight: number
  /** #159：游玩屏挂没挂触屏层（`setTouchLayout`，同 mania：触屏设备上的真人游玩才挂，回放与自动游玩不挂）。 */
  private touchLayoutOn = false
  /** #159：测试开关 `__owForceTaikoTouchDrum`（构造时读一次）。 */
  private readonly touchDrumForced: boolean
  /** 挂着的触屏鼓区层（`attachInput` 挂、`detach` 摘）。 */
  private touchLayer: DrumTouchLayer | null = null
  private readonly unsubscribeVerticalTrack: () => void
  private readonly removeTrackHook: () => void
  /** 画布宽度（CSS 像素）：轨道画布的宽（#159 起取自 `frame.trackWidth`；横向时就是构造与 `resize()` 传进来的宽），是轨道右缘 `layoutStatic()`、音符进场位置 `render()` 的唯一来源。
   *  18c（D219）之前这个量靠 `bar` 图形的宽度「代表」，首次布局时图形为空、落到占位值 800，`resize()` 又从不更新它，轨道于是恒停在 x = 800。 */
  private canvasWidth: number

  private readonly hitPool: HitVisual[] = []
  private readonly hitAssigned = new Map<number, HitVisual>()
  /** 39d 修复轮 2：overlay/大鼓是可选贴图，解析不到时值是 `null`——跟 `hitAssigned`/`hitPool`
   *  这类"确定存在"的资源分开存，取值时要判空。只在 `create()` 里 await 一次，渲染帧内同步读。
   *  48u：这个字段与下面一组「构造时定」的皮肤门，游玩中改「谱面皮肤」「谱面颜色」时由 `applySkinParts` 整组重装（`installSkinParts`）。 */
  private optionalTextures = new Map<string, Texture | null>()
  private readonly drumRollPool: DrumRollVisual[] = []
  private readonly drumRollAssigned = new Map<number, DrumRollVisual>()
  /** 18d：鼓卷是否走导入皮肤的 legacy 形态（`taiko-roll-middle` 存在）。皮肤在构造时就已定；48u：游玩中换层时重定（`installSkinParts`）。
   *  官方对应：`TaikoLegacySkinTransformer.cs:115-117`，`taiko-roll-middle` 存在才返回 `LegacyDrumRoll`，否则回落默认实现。 */
  private legacyRoll = false
  /** 39j：摇铃是否画导入皮肤的 `LegacySwell`（官方门是 `spinner-circle`，即逻辑名 `taiko-swell-circle`，`TaikoLegacySkinTransformer.cs:140-142`）。门不满足时整个画内置摇铃；
   *  门满足时 `warning` / `approach` / `clear` 缺图的那一件不画（内置摇铃没有对应零件）。构造时定。 */
  private legacySwellTextures: LegacySwellTextures | null = null
  /** 剩余次数的分数字体（皮肤自带；整套缺时字形表全是 null，什么也排不出来）。 */
  private legacySwellFont: LegacySwellFont | null = null
  /** 18e（D241）：鼓卷是否画头圆。官方 `TaikoLegacySkinTransformer.cs:109-113`：`taiko-roll-middle` 存在 → `LegacyCirclePiece`（用 `taikohitcircle` 系贴图）。
   *  本仓没有官方的分层皮肤回落（导入皮肤缺 `taikohitcircle` 时 `taiko-don` 会解析到内置贴图），那种情形不画头圆，免得在导入皮肤的主体上拼一个内置圆。 */
  private legacyHead = false
  /** 打击音符与鼓卷头圆共用的排版结果（`layoutCirclePiece` 每次覆写，稳态零新分配）。 */
  private readonly circleLayout: CirclePieceLayout = { baseTexture: Texture.EMPTY, overlayTexture: null, baseWidth: 0, baseHeight: 0, overlayWidth: 0, overlayHeight: 0, baseBaked: false }
  /** 尾盖贴图（`taiko-roll-end`）；只在 `legacyRoll` 为真且皮肤带这张图时非空。缺图时官方的 `tailCircle` 是空纹理，什么也不画。 */
  private rollEndTexture: Texture | null = null
  /** 18b：爆炸、小节线、飞出小音符的池与分配表；`stillVisible*` 是每帧复用的「本帧仍可见」集合（同 D208）。飞出小音符的键 = `鼓卷序号 × 1e6 + tick 序号`。 */
  private readonly explosionPool: ExplosionVisual[] = []
  private readonly explosionAssigned = new Map<number, ExplosionVisual>()
  private readonly barLinePool: BarLineVisual[] = []
  private readonly barLineAssigned = new Map<number, BarLineVisual>()
  private readonly flyingAssigned = new Map<number, HitVisual>()
  private readonly stillVisibleExplosions = new Set<number>()
  private readonly stillVisibleBarLines = new Set<number>()
  private readonly stillVisibleFlying = new Set<number>()
  /** 18b（D334、D335）：导入皮肤带 `taiko-barline` 时小节线换成 `LegacyBarLine`（`TaikoLegacySkinTransformer.cs:165-167`）；`taiko-hit300` 存在时判定文字整个隐藏（`:96-103`）、各档命中爆炸换成旧版图（`:171-190`）。构造时定，48u 换层时重定。 */
  private legacyBarLineTexture: Texture | null = null
  private legacyBarLineScale = 1
  private hideJudgementText = false
  private legacyExplosions: Readonly<Record<ExplosionResult, LegacyExplosionTextures | null>> = NO_LEGACY_EXPLOSIONS
  /** 导入皮肤的音符圈（`LegacyCirclePiece`，用 `taikohitcircle` 系贴图）：此时 Argon 的白闪层不画。 */
  private legacyCircles = false
  /** 39j：导入皮肤的旧版判定圈（门 `taikobigcircle`，`TaikoLegacySkinTransformer.cs:146-148`）；门不满足为 null、不建任何节点。 */
  private legacyHitTarget: LegacyHitTargetVisual | null = null
  /** 39j：导入皮肤的旧版右条（门 `taiko-bar-right`，`:152-156`；左侧背景的门也是它，满足时左侧换成空，`:158-163`）；门不满足为 null。 */
  private legacyBar: LegacyBarVisual | null = null
  /** 39j（D332）：导入皮肤的 kiai 光圈（门 `taiko-glow`，`TaikoLegacySkinTransformer.cs:209-213`）；不满足为 null。 */
  private legacyKiaiGlow: LegacyKiaiGlowVisual | null = null
  /** 39j：旧版 kiai 表现（右条光、光圈、音符圈闪）用的最近一拍与 kiai 状态：官方三者都是提前量 0 的 `BeatSyncedContainer`。每帧 `render()` 写。 */
  private legacyKiaiBeat: KiaiBeat | null = null
  private legacyKiaiOn = false
  private legacyControlPoints: ControlPointInfo | null = null
  /** 某一刻 kiai 开没开（按拍采样，提前量 0）；绑定一次，不在每帧分配闭包。 */
  private readonly legacyKiaiAt = (timeMs: number): boolean => this.legacyControlPoints !== null && latestTriggeredBeat(this.legacyControlPoints, timeMs, 0).kiai
  /** 39j：导入皮肤的旧版鼓面（门 `taiko-bar-left`，`:121-123`）；门不满足为 null。 */
  private legacyDrum: LegacyDrumVisual | null = null
  /** 旧版鼓面在场时，`taiko-drum-outer` / `taiko-drum-inner` 缺图的那一半由内置鼓面的对应咔 / 咚顶替（见 `applySkinGating`）。 */
  private legacyDrumFallback = { rim: true, centre: true }
  /** 39j（D333）：导入皮肤的鼓卷 tick 贴图（`sliderscorepoint`，官方无门，`TaikoLegacySkinTransformer.cs:137-138`）；皮肤没有时为 null。 */
  private legacyTick: LegacyTexture | null = null
  /** 39j（D331）：导入皮肤的旧版卷轴（门 `taiko-slider`，`TaikoLegacySkinTransformer.cs:200-204`；谱面故事板里不同贴图路径的非 Overlay 精灵 < 10 个才挂，`DrawableTaikoRuleset.cs:55-66`）；不挂为 null。 */
  private legacyScroller: LegacyScrollerVisual | null = null
  /** 卷轴挂不挂的故事板条件（`create()` 里按故事板算一次，与皮肤无关；48u 换层重装卷轴时沿用）。 */
  private readonly scrollerMounts: boolean
  /** 每帧扫物件找「最近一次影响连击的判定」（卷轴的通过 / 失败），复用不分配。 */
  private readonly latestComboJudgement = new LatestComboJudgement()
  /** 这一帧的 kiai 拍（最近一次触发了闪的 kiai 拍；非 kiai 为 null）、设置与倍速。每帧 `render()` 开头写，`renderHit` 等读。 */
  private latestKiaiBeat: KiaiBeat | null = null
  /** 最近一次 `render()` 用的小节线表（钩子按序号读它的时刻与 major）。 */
  private lastBarLines: readonly TaikoBarLineDef[] = []
  private hitAnimationsNow = true
  private rateAdjustedNow = true
  private rateNow = 1
  /** 鼓卷颜色计算用的 tick 判定暂存（每帧复用，只含已判定的 tick）。 */
  private readonly tickScratch: DrumRollTickJudgement[] = []
  private readonly removeEffectsHook: () => void
  private readonly swellPool: SwellVisual[] = []
  private readonly swellAssigned = new Map<number, SwellVisual>()
  private readonly floatingTextPool: FloatingTextVisual[] = []
  private readonly floatingTextActive: FloatingTextEntry[] = []
  private readonly judgementRingLayer: Container
  private readonly ringContexts = new Map<number, Geometry>()
  /** 判定飘字的颜色：`create()` 从 `--judgement-*` 令牌读一次（51 R1 / T2-17，与 osu、mania 同一出处）。 */
  private judgementTint: JudgementTint = WHITE_JUDGEMENT_TINT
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

  setSingleTapGate(gate: TaikoSingleTapGate | null): void {
    this.singleTapGate = gate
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
      this.proxyLayer.alpha = this.objectsLayer.alpha
      return
    }
    this.failBook.set(state, this.failBook.active ? undefined : this.presentFailKeys())
  }

  private constructor(stage: Container, initialWidth: number, initialHeight: number, parts: TaikoSkinParts, scrollerMounts: boolean, visibility: VisibilityConfig = NO_VISIBILITY) {
    this.stage = stage
    // #159：轨道方向与触屏鼓区的预留先定下来，之后的排版都在轨道画布里做。
    this.screenWidth = initialWidth
    this.screenHeight = initialHeight
    this.touchDrumForced = touchDrumForcedByTest()
    this.trackRoot = new Container()
    this.trackRoot.label = 'taiko-track'
    this.frame = this.computeFrame()
    this.canvasWidth = this.frame.trackWidth
    this.layout = this.frame.layout
    this.applyTrackRootTransform()
    this.visibility = visibility
    this.scrollerMounts = scrollerMounts
    this.installSkinParts(parts)
    this.bar = new Graphics()
    this.hitTarget = new Container()
    this.hitTarget.label = 'taiko-hit-target'
    this.hitTargetOuter = new SmoothShapes()
    this.hitTargetInner = new SmoothShapes()
    this.hitTargetUpper = new SmoothShapes()
    this.hitTargetLower = new SmoothShapes()
    // 官方 `ArgonHitTarget`：只有外圈 / 内圈是 `BlendingParameters.Additive` + `Alpha = 0.1`、白色（`:42-44,55-56`）；
    // 两条短条（`Circle`，`:26-35,61-69`）没设 `Blending`（framework 缺省 `Inherit`，父级一路到根是普通混合）、也没设 `Alpha` / `Colour`：不透明白色。
    // 短条保持 Pixi 的默认混合模式 'inherit'（同样继承父级，根是普通混合）。
    for (const circle of [this.hitTargetOuter, this.hitTargetInner]) circle.blendMode = 'add'
    this.hitTarget.addChild(this.hitTargetUpper, this.hitTargetOuter, this.hitTargetInner, this.hitTargetLower)
    // 18e（D250）：鼓面纯色几何，不再用 `taiko-don` / `taiko-kat` 贴图（它们仍是打击音符的贴图，见 `layoutCirclePiece`）。
    // 官方 `ArgonInputDrum.cs:56-99`：左半、右半（各自 `Masking`）→ 中缝（圆形遮罩里的两条竖条）；半鼓里按官方顺序是 咔底（Gray 51）、咔亮、咚底（Gray 64）、咚亮（`:146-189`）。
    this.drumBody = new Container()
    this.drumBody.label = 'taiko-drum'
    // 173：两色渐变按图元自己的包围盒铺（同 Pixi `FillGradient` 的 local 纹理空间），画成带抗锯齿的图元（`engine/smoothShapes.ts`）。
    this.rimHitGradient = { from: RIM_HIT_FROM, to: RIM_HIT_TO, direction: 'x' }
    this.centreHitGradient = { from: CENTRE_HIT_FROM, to: CENTRE_HIT_TO, direction: 'x' }
    this.swellAccentFill = { from: SWELL_ACCENT_TOP, to: SWELL_ACCENT_BOTTOM, direction: 'y' }
    this.rimGlowTexture = bakeGlowTexture(DRUM_RIM_RADIUS_UNITS / (DRUM_RIM_RADIUS_UNITS + DRUM_GLOW_RADIUS_UNITS))
    this.centreGlowTexture = bakeGlowTexture(DRUM_CENTRE_RADIUS_UNITS / (DRUM_CENTRE_RADIUS_UNITS + DRUM_GLOW_RADIUS_UNITS))
    this.explosionGlowTexture = bakeGlowTexture(EXPLOSION_GLOW_PLATEAU)
    this.drumLeft = this.createDrumHalf('rimLeft', 'centreLeft')
    this.drumRight = this.createDrumHalf('rimRight', 'centreRight')
    this.drumSplitOuter = new SmoothShapes()
    this.drumSplitInner = new SmoothShapes()
    this.drumBody.addChild(this.drumLeft.container, this.drumRight.container, this.drumSplitOuter, this.drumSplitInner)
    this.applySkinGating()

    this.objectsLayer = new Container()
    this.objectsLayer.label = 'taiko-objects'
    this.objectsMask = new Graphics()
    this.objectsMask.label = 'taiko-objects-mask'
    this.objectsLayer.addChild(this.objectsMask)
    this.objectsLayer.mask = this.objectsMask
    this.judgementLayer = new Container()
    this.judgementLayer.label = 'taiko-judgement'
    this.judgementRingLayer = new Container()
    this.judgementRingLayer.label = 'taiko-judgement-rings'
    this.explosionLayer = new Container()
    this.explosionLayer.label = 'taiko-explosions'
    this.barLineLayer = new Container()
    this.barLineLayer.label = 'taiko-bar-lines'
    this.proxyLayer = new Container()
    this.proxyLayer.label = 'taiko-proxy'
    this.flyingLayer = new Container()
    this.flyingLayer.label = 'taiko-flying'
    this.arrangeStage()
    const fl = visibility.flashlight
    if (fl) {
      this.flField = new FlashlightField(this.stage, flashlightShapeOf('taiko'), flashlightSmoothness('taiko'), initialWidth, initialHeight)
      this.flDriver = new FlashlightSizeDriver('taiko', fl)
    } else {
      this.flField = null
      this.flDriver = null
    }

    this.layoutStatic()
    // #159：设置「纵向下落轨道」游玩中改了立即重排（设置抽屉在暂停时可开）。
    this.unsubscribeVerticalTrack = subscribeSetting(SETTINGS_SCHEMA.taikoVerticalTrack, () => this.applyFrame(this.computeFrame()))
    this.removeTrackHook = __OW_TEST_HOOKS__ ? installTaikoTrackHook(() => this.trackSnapshot()) : () => undefined
    this.removeVisibilityHook = __OW_TEST_HOOKS__ ? installVisibilityHook(() => this.visibilitySnapshot()) : () => undefined
    this.removeFailDropHook = __OW_TEST_HOOKS__ ? installFailDropHook(() => this.failDropSnapshot()) : () => undefined
    this.removeEffectsHook = __OW_TEST_HOOKS__ ? installTaikoEffectsHook(() => this.effectsSnapshot()) : () => undefined
  }

  static async create(stage: Container, initialWidth: number, initialHeight: number, options?: RendererOptions): Promise<TaikoPlayfieldRenderer> {
    const [, parts] = await Promise.all([
      // 46d 2b（D249）：判定词与其数字是画布文字，栅格化前等字体加载完成（见 design/canvasText.ts）。
      loadCanvasTextFonts('0123456789 PERFECT GREAT GOOD OK MEH MISS', 400),
      loadTaikoSkinParts(currentSkin),
    ])
    // 卷轴只在谱面故事板里非 Overlay 层、按贴图路径去重的精灵 < 10 个时挂（`DrawableTaikoRuleset.cs:55-66`）；没有故事板按 0 个算。
    const scrollerMounts = scrollerShouldMount(countStoryboardSpritePaths(options?.storyboard ?? null))
    const renderer = new TaikoPlayfieldRenderer(stage, initialWidth, initialHeight, parts, scrollerMounts, options?.visibility)
    renderer.judgementTint = readJudgementTints()
    return renderer
  }

  /**
   * 48u：游玩中改「谱面皮肤」「谱面颜色」（`ModeRenderer.prepareSkinSwap`）。按目标开关下的快照装好可选贴图、旧版爆炸与分数字体，返回的函数在换层提交的同步块里换上：
   * 物件可视对象全部收掉（贴图是取出时写的，下一帧按新皮肤重新取出）；旧版组件（判定圈、右条、kiai 光圈、鼓面、卷轴）拆掉，按新皮肤的门重装、内置组件的显隐重定，层序重排，静态布局重画。
   * 官方这些都是 `SkinnableDrawable`，皮肤一变各自重建（`SkinnableDrawable.SkinChanged`）。
   */
  async prepareSkinSwap(skin: ComposedSkin): Promise<() => void> {
    const parts = await loadTaikoSkinParts(skin)
    return () => this.applySkinParts(parts)
  }

  private applySkinParts(parts: TaikoSkinParts): void {
    this.releaseObjectVisuals()
    for (const visual of [this.legacyBar, this.legacyKiaiGlow, this.legacyScroller, this.legacyDrum, this.legacyHitTarget]) visual?.container.destroy({ children: true }) // 精灵不销毁共享纹理（`destroy()` 缺省）
    this.installSkinParts(parts)
    this.applySkinGating()
    this.arrangeStage()
    this.layoutStatic()
  }

  /** 按皮肤部件与当前皮肤（`getSkinTextureScale` 读 `currentSkin`：开局时是它，48u 换层提交时它已经切到目标开关）定下各个皮肤门、建旧版组件。构造与换层共用。 */
  private installSkinParts(parts: TaikoSkinParts): void {
    const optionalTextures = parts.optionalTextures
    this.optionalTextures = optionalTextures
    this.legacyRoll = getSkinTextureScale('taiko-rollbody') !== undefined
    this.legacyHead = this.legacyRoll && getSkinTextureScale('taiko-don') !== undefined
    this.legacyCircles = getSkinTextureScale('taiko-don') !== undefined
    this.rollEndTexture = this.legacyRoll ? optionalTextures.get('taiko-roll-end') ?? null : null
    // 18b（D334）：小节线门——`taiko-barline` 来自导入皮肤（`TaikoLegacySkinTransformer.cs:165-167`）。
    const barLineScale = getSkinTextureScale('taiko-barline')
    this.legacyBarLineTexture = barLineScale === undefined ? null : optionalTextures.get('taiko-barline') ?? null
    this.legacyBarLineScale = barLineScale ?? 1
    // 18b（D335）、48e：命中爆炸门（逐档，帧序列或单张有一个就算，`:171-190`，`create()` 里取好）与判定文字隐藏门。
    // 隐藏门只看单张 `taiko-hit300`（`:30` 的 `GetTexture`，不查帧序列；`:96-103`）：只有帧序列的皮肤照常显示判定文字。
    this.legacyExplosions = parts.legacyExplosions
    this.hideJudgementText = getSkinTextureScale('taiko-hit300') !== undefined
    // 39j：旧版判定圈的门 `taikobigcircle`（`TaikoLegacySkinTransformer.cs:146-148`）。门不满足时整个组件画内置外观；门满足而 `approachcircle` 缺时，那一张回落内置外圈、
    // 内置内圈（对应 `taikobigcircle`，这张在）与上下短条（旧版没有对应零件）不画。官方此处不回落、取 classic 层的贴图，本仓用内置外观当 classic 的替身（票面 Agent Brief 的已知偏离）。
    const legacyTexture = (name: string): LegacyTexture | null => {
      const scale = getSkinTextureScale(name)
      const texture = scale === undefined ? null : optionalTextures.get(name) ?? null
      return texture === null || scale === undefined ? null : { texture, scale }
    }
    const hitTargetTexture = legacyTexture('taiko-hit-target')
    this.legacyHitTarget = hitTargetTexture === null ? null : new LegacyHitTargetVisual({ approach: legacyTexture('taiko-approach'), target: hitTargetTexture })
    // 旧版右条的门 `taiko-bar-right`：满足时右条是贴图（铺满播放场），左侧背景换成空 ⇒ 内置条（本仓里它同时是右条与左侧背景）整个不画；不满足时内置条照旧。
    const barTexture = legacyTexture('taiko-bar-right')
    this.legacyBar = barTexture === null ? null : new LegacyBarVisual(barTexture.texture, legacyTexture('taiko-bar-right-glow')?.texture ?? null)
    // kiai 光圈 `LegacyKiaiGlow`（门 `taiko-glow`，`TaikoLegacySkinTransformer.cs:209-213`）：挂在判定圈之下，缺图不画。
    const kiaiGlowTexture = legacyTexture('taiko-glow')
    this.legacyKiaiGlow = kiaiGlowTexture === null ? null : new LegacyKiaiGlowVisual(kiaiGlowTexture)

    // 旧版鼓面的门 `taiko-bar-left`：满足时底图 + 左右半鼓的按键贴图（位置按皮肤 `Version` 分两支）；`taiko-drum-outer` / `taiko-drum-inner` 缺哪张，哪张回落内置鼓面里对应的咔 / 咚
    // （底色与按下闪光），中缝没有旧版对应零件、不画。三张都在时内置鼓面整个不画。
    const drumBase = legacyTexture('taiko-bar-left')
    const drumOuter = drumBase === null ? null : legacyTexture('taiko-drum-outer')
    const drumInner = drumBase === null ? null : legacyTexture('taiko-drum-inner')
    this.legacyDrum = drumBase === null ? null : new LegacyDrumVisual({ base: drumBase, outer: drumOuter, inner: drumInner }, getSkinVersion() ?? 0)
    this.legacyDrumFallback = { rim: drumOuter === null, centre: drumInner === null }

    this.legacyTick = legacyTexture('taiko-roll-tick')

    // 摇铃：门 `spinner-circle`（`taiko-swell-circle`）；`spinner-warning` / `spinner-approachcircle` / 完成图 `spinner-osu`（`taiko-swell`）缺图的那一件不画。
    const swellCircle = legacyTexture('taiko-swell-circle')
    this.legacySwellTextures = swellCircle === null ? null : { circle: swellCircle, warning: legacyTexture('taiko-swell-warning'), approach: legacyTexture('taiko-swell-approach'), clear: legacyTexture('taiko-swell') }
    this.legacySwellFont = swellCircle === null ? null : parts.scoreFont

    // 卷轴：门 `taiko-slider`；`taiko-slider-fail` 缺图时失败那张内置里没有对应零件，不画。
    const sliderTexture = this.scrollerMounts ? legacyTexture('taiko-slider') : null
    this.legacyScroller = sliderTexture === null ? null : new LegacyScrollerVisual(sliderTexture, legacyTexture('taiko-slider-fail'))
  }

  /** 内置组件（轨道条、判定圈、鼓面）在旧版组件在场时的显隐：先全部复原成内置外观，再按旧版组件让位。构造与 48u 换层共用。 */
  private applySkinGating(): void {
    this.bar.visible = this.legacyBar === null
    this.hitTargetUpper.visible = this.hitTargetLower.visible = this.hitTargetInner.visible = this.hitTargetOuter.visible = true
    if (this.legacyHitTarget) {
      // 旧版判定圈在场：内置内圈与上下短条不画；外圈只在 `approachcircle` 缺时留作那一张的替身。
      this.hitTargetUpper.visible = this.hitTargetLower.visible = this.hitTargetInner.visible = false
      this.hitTargetOuter.visible = this.legacyHitTarget.approach === null
    }
    // 旧版鼓面在场：内置的只留「缺图的那一张」的替身（底色 + 闪光），其余不画；中缝没有旧版对应零件。
    const rimFallback = this.legacyDrum === null || this.legacyDrumFallback.rim
    const centreFallback = this.legacyDrum === null || this.legacyDrumFallback.centre
    this.drumSplitOuter.visible = this.drumSplitInner.visible = this.legacyDrum === null
    for (const half of [this.drumLeft, this.drumRight]) {
      half.rimBase.visible = rimFallback
      half.centreBase.visible = centreFallback
    }
    for (const action of ['rimLeft', 'rimRight'] as const) this.drumQuadrants[action].suppressed = !rimFallback
    for (const action of ['centreLeft', 'centreRight'] as const) this.drumQuadrants[action].suppressed = !centreFallback
    this.drumBody.visible = rimFallback || centreFallback
    // #159：纵向且有触屏鼓区时不画输入鼓面（触屏鼓区就是鼓，`trackFrame.ts` 头注释）；纵向而保留鼓面时，左右两半转回屏幕上的左右（键位的左右手）。
    if (!this.frame.inputDrum) this.drumBody.visible = false
    if (this.legacyDrum) this.legacyDrum.container.visible = this.frame.inputDrum
    this.drumBody.rotation = this.frame.uprightRotation
  }

  /**
   * 舞台的层序（自下而上）：轨道条、爆炸、判定圈、鼓面、小节线、物件、判定文字、代理（命中的音符与摇铃）、飞出的小音符。
   * 官方：爆炸在判定圈之下（`TaikoPlayfield.cs:98-117`）、小节线在判定圈之上物件之下（`:120-133`）、代理在判定文字之后（`:168`）、飞出小音符的代理在最后（`:173`）。
   * 21e 1b-B1：判定文字层紧跟物件层之后（FL 层由 `FlashlightField` 追加在最后，在其上；这里按下标从 0 摆，FL 层始终在这些之后）。
   * 39j：旧版组件的层只在门满足时才有，并紧跟对应的内置层之后（同一个层序位置：官方里旧版组件与内置组件是同一个 `SkinnableDrawable` 槽位）。卷轴在最底下（`FrameStableComponents` 里先于 playfield 加入）。
   */
  private arrangeStage(): void {
    const order = [
      ...(this.legacyScroller ? [this.legacyScroller.container] : []),
      this.bar,
      ...(this.legacyBar ? [this.legacyBar.container] : []),
      ...(this.legacyKiaiGlow ? [this.legacyKiaiGlow.container] : []),
      this.explosionLayer,
      this.hitTarget,
      ...(this.legacyHitTarget ? [this.legacyHitTarget.container] : []),
      ...(this.legacyDrum ? [this.legacyDrum.container] : []),
      this.drumBody,
      this.barLineLayer,
      this.objectsLayer,
      this.judgementLayer,
      this.judgementRingLayer,
      this.proxyLayer,
      this.flyingLayer,
    ]
    // #159：横向时各层直接挂在舞台上（与 #159 之前相同）；纵向时挂进转了 −90° 的 `trackRoot`，`trackRoot` 占舞台最底下的位置（FL 层仍在舞台上、在其上）。
    const parent = this.frame.direction === 'vertical' ? this.trackRoot : this.stage
    order.forEach((child, index) => parent.addChildAt(child, index))
    if (parent === this.trackRoot) this.stage.addChildAt(this.trackRoot, 0)
    else if (this.trackRoot.parent) this.trackRoot.parent.removeChild(this.trackRoot)
  }

  resize(width: number, height: number): void {
    this.screenWidth = width
    this.screenHeight = height
    this.applyFrame(this.computeFrame())
    this.flField?.resize(width, height)
  }

  /** #159：这一局挂不挂触屏鼓区：游玩屏开了触屏层，或测试开关打开。纵向时轨道据此在底部给鼓区留位置。 */
  private get touchDrumExpected(): boolean {
    return this.touchLayoutOn || this.touchDrumForced
  }

  /** #159：`ModeRenderer.setTouchLayout`。游玩屏在 `attachInput` 之前调（开局与重开都是）：纵向留位立即重排，鼓区层在 `attachInput` 里按它挂。 */
  setTouchLayout(enabled: boolean): void {
    if (enabled === this.touchLayoutOn) return
    this.touchLayoutOn = enabled
    this.applyFrame(this.computeFrame())
  }

  /** #159：按设置与设备档案定轨道方向；纵向且这一局挂触屏鼓区时，底部给鼓区留出位置（鼓区顶边以下）。 */
  private computeFrame(): TaikoTrackFrame {
    const direction = resolveTaikoTrackDirection(getSetting(SETTINGS_SCHEMA.taikoVerticalTrack), currentDeviceProfile().orientation)
    const reserve = direction === 'vertical' && this.touchDrumExpected ? drumTouchReservePx(computeDrumTouchGeometry(this.screenWidth, this.screenHeight, 'vertical')) : 0
    return computeTaikoTrackFrame(this.screenWidth, this.screenHeight, direction, { bottomReservePx: reserve })
  }

  private applyTrackRootTransform(): void {
    this.trackRoot.position.set(this.frame.originX, this.frame.originY)
    this.trackRoot.rotation = this.frame.rotation
  }

  /** #159：换上新的轨道变换：布局、轨道宽、根容器的变换；方向变了把各层挪到对应的父节点；输入鼓面的显隐与朝向、静态图形、触屏鼓区随之重排。 */
  private applyFrame(frame: TaikoTrackFrame): void {
    const directionChanged = frame.direction !== this.frame.direction
    this.frame = frame
    this.canvasWidth = frame.trackWidth
    this.layout = frame.layout
    this.applyTrackRootTransform()
    if (directionChanged) this.arrangeStage()
    this.applySkinGating()
    this.layoutStatic()
    this.touchLayer?.relayout()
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
  attachInput(target: HTMLElement, clock: AudioClock, ruleset: TaikoRuleset): TaikoInputHandle {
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

    const dispatch = (action: string, type: 'press' | 'release', timeStampMs: number, blocked = false): void => {
      ruleset.applyInput({ type, action: action as TaikoAction, timeMs: correctedTrackTimeMs(timeStampMs, clock), ...(blocked ? { blocked: true as const } : {}) })
    }

    // #159：键盘与触屏鼓区共用的「动作按下 / 松开」。官方触屏鼓区 `TriggerPressed` / `TriggerReleased` 进的是同一个 `KeyBindingContainer`
    // （`DrumTouchInputArea.cs:174,178`），`SimultaneousBindingMode.Unique`（`TaikoInputManager.cs:16`）：动作已经按着（键盘或另一根手指）时再按不触发
    // （`KeyBindingContainer.PropagatePressed`），松开只认一次（`PropagateReleased`：按着的键盘键还绑着这个动作时不松）。两个集合记谁按着：
    // 桌面上没有触屏鼓区，`touchHeld` 恒空，键盘路径与 #159 之前相同。
    const keyboardActive = new Set<TaikoAction>()
    const touchHeld = new Set<TaikoAction>()
    let touchLayer: DrumTouchLayer | null = null

    const pressAction = (action: TaikoAction, timeStampMs: number): void => {
      // 24b 号票：SG（taiko）——门挡在判定之前，逐字对应官方 `InputInterceptor` 返回 `true` 即整次按下
      // 不再往下传给判定、鼓面与发声（`TaikoModSingleTap.checkCorrectAction` 命中即拦，`OnPressed` 不再往下传播）。
      // 25e：拦下的按下仍交给 ruleset，标 `blocked`——官方计数触发器与回放录制器直接加在 `KeyBindingContainer` 上、
      // 排在 `content` 里的拦截器之前（`RulesetInputManager.cs:40-55`、`:174-184`），所以被拦下的按下照样计数、照样录进回放；
      // ruleset 对 `blocked` 只通知（计数器要数），不判定、不发声，渲染器据 `blocked` 不闪鼓面。
      if (this.singleTapGate) {
        const correctedTimeMs = correctedTrackTimeMs(timeStampMs, clock)
        const gateAction = action as TaikoGateAction
        if (!this.singleTapGate.checkAction(gateAction, correctedTimeMs, nextUnjudgedIsStrongNonDrumRoll(ruleset.objectStates, correctedTimeMs, this.layout.timeRangeMs, this.entryRatio()))) {
          dispatch(action, 'press', timeStampMs, true)
          return
        }
      }
      // 鼓面闪光与按键计数都由 ruleset 的输入通知驱动（`onRulesetInput`、`Gameplay.svelte` 的 `handleRulesetInput`），这里只交给 ruleset。
      dispatch(action, 'press', timeStampMs)
      touchLayer?.actionPressed(action)
    }

    const handlePress = (key: string | null, timeStampMs: number): void => {
      if (key === null || !this.inputEnabled) return
      const newlyActive = tracker.press(bindings, key) as TaikoAction[]
      for (const action of newlyActive) {
        keyboardActive.add(action)
        if (touchHeld.has(action)) continue // #159：手指已经按着这个动作（Unique）
        pressAction(action, timeStampMs)
      }
    }

    const handleRelease = (key: string | null, timeStampMs: number): void => {
      if (key === null) return
      const released = tracker.release(bindings, key) as TaikoAction[]
      for (const action of released) {
        keyboardActive.delete(action)
        touchHeld.delete(action) // 官方松开后动作离开 `pressedActions`，之后手指抬起不再松一次
        dispatch(action, 'release', timeStampMs)
        touchLayer?.actionReleased(action)
      }
    }

    // #159：触屏鼓区的出口。时间戳是 `PointerEvent.timeStamp`，与键盘同一条 `correctedTrackTimeMs`（`dispatch` 里）。
    const touch: DrumTouchSink = {
      press: (action, timeStampMs) => {
        if (!this.inputEnabled) return
        if (keyboardActive.has(action) || touchHeld.has(action)) return
        touchHeld.add(action)
        pressAction(action, timeStampMs)
      },
      release: (action, timeStampMs) => {
        if (!touchHeld.delete(action)) return
        if (keyboardActive.has(action)) return
        dispatch(action, 'release', timeStampMs)
        touchLayer?.actionReleased(action)
      },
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
      const released = tracker.releaseAll() as TaikoAction[]
      pointerButtons.reset()
      for (const action of released) {
        touchHeld.delete(action)
        dispatch(action, 'release', timeStampMs)
      }
      keyboardActive.clear()
      // #159：触屏鼓区上还按着的手指（暂停、失焦、离场）：层里的跟踪静默清空、按下反馈淡出，判定那边每个还按着的动作补发一次松开。
      touchLayer?.releaseAll()
      for (const action of touchHeld) dispatch(action, 'release', timeStampMs)
      touchHeld.clear()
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
    // #159：游玩屏开了触屏层（或测试显式打开）时挂触屏鼓区层：插在游玩画布之后、HUD 之下，触摸经 `touch` 进上面同一条判定输入路径。
    if (this.touchDrumExpected) {
      touchLayer = mountDrumTouchLayer(target, touch, () => this.frame.direction)
      this.touchLayer = touchLayer
    }
    const renderer = this // 下面 `detach` 是对象字面量的方法，里面的 `this` 不是渲染器

    return {
      touch,
      releaseAll(): void {
        forceReleaseAll(performance.now())
      },
      detach(): void {
        if (touchLayer) {
          touchLayer.detach()
          if (renderer.touchLayer === touchLayer) renderer.touchLayer = null
          touchLayer = null
        }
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
    // `TaikoModSingleTap.Update()` 每帧调用一次（`taikoSingleTapGate.ts` 头注释）。
    this.singleTapGate?.update(trackTimeMs)

    const objects = taiko.objectStates
    this.lastObjects = objects
    this.lastTrackTimeMs = trackTimeMs
    // 39j：旧版摇铃（门 `spinner-circle`）打满时响完成音 `spinner-osu`；皮肤走哪条路只有渲染器知道，每帧告诉 ruleset（幂等）。
    taiko.legacySwellClearSound = this.legacySwellTextures !== null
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
    this.stillVisibleExplosions.clear()
    this.stillVisibleBarLines.clear()
    this.stillVisibleFlying.clear()

    // 18b：这一帧的设置、倍速与 kiai 拍。设置是屏内的只读单例（`screen-local`，改动即时生效，不必订阅）；倍速取官方 `Math.Abs(GetTrueGameplayRate())`（`DrawableHit.cs:184`）；
    // kiai 拍用 `beatSync.ts` 的 `latestTriggeredBeat`（官方 `BeatSyncedContainer`，提前量 80 ms，`ArgonCirclePiece.cs:22、:55`）：非 kiai 拍不碰变换（`:105-106`），
    // 而上一拍的淡出（0.75 拍）总在下一拍的闪起点之前结束，所以最近一拍不是 kiai 时没有任何音符在闪。
    this.hitAnimationsNow = getSetting(SETTINGS_SCHEMA.taikoHitAnimations)
    this.rateAdjustedNow = getSetting(SETTINGS_SCHEMA.taikoRateAdjustedHitAnimation)
    this.rateNow = Math.abs(taiko.getGameplayRate())
    const beat = latestTriggeredBeat(taiko.controlPointInfo, trackTimeMs, KIAI_BEAT_EARLY_MS)
    this.latestKiaiBeat = beat.kiai ? { timeMs: beat.beatTimeMs, beatLengthMs: beat.beatLengthMs, kiai: true } : null

    // 18g（D245）：阻尼的帧间增量（游玩时间）。暂停时 `trackTimeMs` 不走，增量为 0，阻尼不推进。
    const dampDeltaMs = this.lastDampTrackTimeMs === null ? 0 : trackTimeMs - this.lastDampTrackTimeMs
    this.lastDampTrackTimeMs = trackTimeMs

    // 39j：旧版 kiai 表现（右条光、光圈、音符圈 / 头圆的闪）。官方三者都是提前量 0 的 `BeatSyncedContainer`：kiai 状态 = 最近一拍的 `effectPoint.KiaiMode`，按拍采样。
    if (this.legacyBar?.glow || this.legacyKiaiGlow || this.legacyCircles) {
      this.legacyControlPoints = taiko.controlPointInfo
      const legacyBeat = latestTriggeredBeat(taiko.controlPointInfo, trackTimeMs, 0)
      this.legacyKiaiOn = legacyBeat.kiai
      this.legacyKiaiBeat = legacyBeat.kiai ? { timeMs: legacyBeat.beatTimeMs, beatLengthMs: legacyBeat.beatLengthMs, kiai: true } : null
      this.legacyBar?.update(this.legacyKiaiOn, dampDeltaMs)
      this.legacyKiaiGlow?.update(this.legacyKiaiOn, dampDeltaMs, trackTimeMs, this.legacyKiaiGlow ? latestKiaiHitMs(objects, trackTimeMs, this.legacyKiaiAt) : null)
    }
    // 39j：旧版卷轴。通过 / 失败看最近一次影响连击的判定（打击音符的 Great / Ok / Miss；鼓卷、摇铃与它们的 tick 不影响连击，不参与）；滚动取游玩时钟的帧间增量。
    if (this.legacyScroller !== null) {
      const latest = this.latestComboJudgement
      latest.reset()
      for (const obj of objects) {
        if (obj.kind !== 'hit' || !obj.judged || obj.result === null) continue
        latest.consider(obj.judgedAtMs ?? obj.time, isHit(obj.result), trackTimeMs)
      }
      this.legacyScroller.update(dampDeltaMs, trackTimeMs, latest.passing)
    }
    for (const obj of objects) {
      if (obj.kind === 'hit') {
        this.renderHit(obj, trackTimeMs, screenPxPerOsuPxMs, entryRatio, stillVisibleHits)
        this.renderExplosion(obj, trackTimeMs)
      } else if (obj.kind === 'drumroll') {
        this.renderDrumRoll(obj, trackTimeMs, screenPxPerOsuPxMs, entryRatio, stillVisibleRolls)
        this.renderFlyingHits(obj, trackTimeMs, screenPxPerOsuPxMs)
      } else this.renderSwell(obj, trackTimeMs, screenPxPerOsuPxMs, entryRatio, stillVisibleSwells, dampDeltaMs)
    }
    this.lastBarLines = taiko.barLineStates
    this.renderBarLines(taiko.barLineStates, trackTimeMs, screenPxPerOsuPxMs, entryRatio)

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
    for (const [index, visual] of this.explosionAssigned) {
      if (this.stillVisibleExplosions.has(index)) continue
      this.explosionAssigned.delete(index)
      this.releaseExplosion(visual)
    }
    for (const [index, visual] of this.barLineAssigned) {
      if (this.stillVisibleBarLines.has(index)) continue
      this.barLineAssigned.delete(index)
      this.releaseBarLine(visual)
    }
    for (const [key, visual] of this.flyingAssigned) {
      if (this.stillVisibleFlying.has(key)) continue
      this.flyingAssigned.delete(key)
      this.releaseHit(visual)
    }

    // 21e 1b-B1：物件层随失败淡出（官方 `FailAnimationContainer.cs:133`，1250 ms）；判定文字层、判定区、鼓面不淡。
    if (this.failBook.active) this.objectsLayer.alpha = this.failBook.layerAlpha(trackTimeMs)
    // 18b（D329）：代理出去的内容的透明度仍沿原物件的父链相乘，所以代理层跟物件层同一个 alpha。
    this.proxyLayer.alpha = this.objectsLayer.alpha

    this.updateFloatingText(trackTimeMs)
    this.updateDrumFlash(trackTimeMs)
    this.updateFlashlight(taiko, trackTimeMs)
  }

  /** 22h-2：FL 层每帧一次。单位 = `barHeight/200`（官方 `TaikoPlayfield.BASE_HEIGHT`，报告 §2.2）。没有 FL 时整段不执行。
   *  中心（#10 A8，ppy/osu 9f227ed）：`TaikoModFlashlight.cs:80` 的 `new Vector2(208 × 1.6 × PlayfieldAdjustmentContainer.Scale.X)`，两个分量同值，
   *  本仓里 `Scale.X = barHeight / 200`（见 `taikoFlashlightCentrePx`）；不再是判定目标中心。 */
  private updateFlashlight(taiko: TaikoRuleset, trackTimeMs: number): void {
    const field = this.flField
    const driver = this.flDriver
    if (!field || !driver) return
    const isBreak = visibilityIsBreakTime(this.visibility.breaks, trackTimeMs, this.visibility.gameplayStartTimeMs, taiko.isComplete())
    const sizeUnits = driver.update(trackTimeMs, taiko.currentCombo, isBreak)
    const barHeight = this.layout.barHeight
    const centre = taikoFlashlightCentrePx(barHeight)
    const size = (sizeUnits * barHeight) / TAIKO_PLAYFIELD_BASE_HEIGHT
    if (this.frame.direction === 'horizontal') {
      field.place(centre, centre, size, 0)
    } else {
      // #159：FL 层在舞台（屏幕）上、不随轨道转。纵向时洞心取轨道上同一段沿轨道的距离、车道中线，换到屏幕上。
      const p = trackPointToScreen(this.frame, centre, this.layout.barTop + barHeight / 2)
      field.place(p.x, p.y, size, 0)
    }
  }

  dispose(): void {
    // 键盘监听现在挂在 `attachInput()` 返回的 handle 上，由 `registry.ts`/`Gameplay.svelte`
    // 自己 `detach()`（不再是本渲染器整局持有一份），这里不需要也不应该再摘除任何监听。

    this.releaseObjectVisuals()

    for (const entry of this.floatingTextActive) this.floatingTextPool.push(entry.visual)
    this.floatingTextActive.length = 0
    while (this.floatingTextPool.length > 0) {
      const v = this.floatingTextPool.pop()!
      v.text.destroy()
      for (const ring of v.rings) ring.destroy()
    }
    this.spawnedFloatingText.clear()

    this.bar.destroy()
    this.legacyBar?.container.destroy({ children: true })
    this.legacyKiaiGlow?.container.destroy({ children: true })
    this.legacyScroller?.container.destroy({ children: true })
    this.legacyDrum?.container.destroy({ children: true })
    this.legacyHitTarget?.container.destroy({ children: true }) // 精灵不销毁共享纹理（`destroy()` 缺省）
    this.hitTarget.destroy({ children: true })
    this.drumBody.destroy({ children: true })
    this.rimGlowTexture.destroy(true)
    this.centreGlowTexture.destroy(true)
    this.explosionGlowTexture.destroy(true)

    // 22h-2：钩子成对卸载；FL 层先销毁；物件层此时已空（上面逐个销毁的子节点销毁时已从它摘下）。21e 1b-B1：判定文字层同理（飘字池上面已全部销毁）。
    this.removeVisibilityHook()
    this.removeFailDropHook()
    this.removeEffectsHook()
    this.failPivots.clear()
    this.flField?.dispose()
    this.objectsLayer.mask = null
    this.objectsMask.destroy() // 自烘几何，必须销毁（它是物件层名下唯一剩下的子节点）
    this.objectsLayer.destroy({ children: false })
    this.judgementLayer.destroy({ children: false })
    this.judgementRingLayer.destroy({ children: false })
    for (const c of this.ringContexts.values()) c.destroy(true)
    this.ringContexts.clear()
    this.explosionLayer.destroy({ children: false })
    this.barLineLayer.destroy({ children: false })
    this.proxyLayer.destroy({ children: false })
    this.flyingLayer.destroy({ children: false })
    // #159：轨道根容器（纵向时各层的父节点，上面已逐个销毁）、设置订阅与钩子。
    this.unsubscribeVerticalTrack()
    this.removeTrackHook()
    this.trackRoot.destroy({ children: false })
  }

  /** 物件可视对象（音符、飞出的小音符、爆炸、小节线、鼓卷、摇铃）全部收掉：在场的先回池，再排空整个池。`dispose` 与 48u 换层（贴图与旧版部件是取出 / 新建时写的）共用。 */
  private releaseObjectVisuals(): void {
    for (const visual of this.hitAssigned.values()) this.releaseHit(visual)
    this.hitAssigned.clear()
    for (const visual of this.flyingAssigned.values()) this.releaseHit(visual)
    this.flyingAssigned.clear()
    while (this.hitPool.length > 0) {
      const v = this.hitPool.pop()!
      v.container.destroy({ children: false })
      v.sprite.destroy()
      v.overlaySprite.destroy()
      v.flash.destroy() // 自烘几何，必须销毁
    }

    // 18b：爆炸与小节线（自烘几何销毁，皮肤贴图与共享纹理不销毁——精灵 `destroy()` 缺省不销毁纹理）。
    for (const visual of this.explosionAssigned.values()) this.releaseExplosion(visual)
    this.explosionAssigned.clear()
    while (this.explosionPool.length > 0) {
      const v = this.explosionPool.pop()!
      v.container.destroy({ children: false })
      v.outerRim.destroy()
      v.outerCentre.destroy()
      v.glow.destroy()
      v.inner.destroy()
      v.legacySprite.destroy()
      v.legacyStrongSprite.destroy()
    }
    for (const visual of this.barLineAssigned.values()) this.releaseBarLine(visual)
    this.barLineAssigned.clear()
    while (this.barLinePool.length > 0) {
      const v = this.barLinePool.pop()!
      v.container.destroy({ children: false })
      v.line.destroy()
      v.topAnchor.destroy()
      v.bottomAnchor.destroy()
      v.legacySprite.destroy()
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
      v.flash.destroy() // 自烘几何，必须销毁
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
      v.centreFlash.destroy()
      v.centreStar.destroy()
      v.legacy?.container.destroy({ children: true }) // 贴图是共享的，`destroy({ children: true })` 缺省不销毁纹理
    }
  }

  /** 22h-2 测试钩子 `window.__owVisibility()` 的读数（见 `visibilityHook.ts`）：真实 Pixi 状态，调用时才分配。
   *  taiko 额外报 `hitTargetX`、`trackRightEdgePx` 与 `barRightEdgePx`：`trackRightEdgePx` 是渲染器用来摆放音符的轨道右缘（D207 的 spec 用它判「出现在进场边缘」），
   *  `barRightEdgePx` 是轨道条图形**实际画出**的右缘（18c / D219：读真实 Pixi 图形的局部包围盒，不是 `canvasWidth` 字段的副本）。
   *  18e：物件读数另带尺寸（打击音符的 `taikoCircle`、摇铃的 `taikoSwell`、鼓卷头圆的 `drumRoll.head`），顶层带判定圈`hitTarget`——全部读真实 Pixi 世界包围盒。 */
  private visibilitySnapshot(): VisibilitySnapshot & { readonly hitTargetX: number; readonly trackRightEdgePx: number; readonly barRightEdgePx: number; readonly hitTarget: TaikoHitTargetReading; readonly drum: TaikoDrumReading; readonly scroller: TaikoLegacyScrollerReading | null } {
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
      scroller: this.legacyScroller?.reading() ?? null,
    }
  }

  /** #159：`__owTaikoTrack` 的读数：判定圈与在场音符在画布上的位置，取自 Pixi 场景图的世界变换（纵向时就是转过之后的位置）。 */
  private trackSnapshot(): TaikoTrackSnapshot {
    const parent = this.frame.direction === 'vertical' ? this.trackRoot : this.stage
    const hit = parent.toGlobal({ x: this.layout.hitTargetX, y: this.layout.barTop + this.layout.barHeight / 2 })
    const hits: { index: number; time: number; x: number; y: number }[] = []
    for (const [index, v] of this.hitAssigned) {
      const o = this.lastObjects[index]
      if (!o) continue
      const p = v.container.getGlobalPosition()
      hits.push({ index, time: o.time, x: p.x, y: p.y })
    }
    return {
      direction: this.frame.direction,
      canvas: { width: this.screenWidth, height: this.screenHeight },
      hitTarget: { x: hit.x, y: hit.y },
      laneWidth: this.layout.barHeight,
      hits,
      inputDrumVisible: this.drumBody.visible || (this.legacyDrum?.container.visible ?? false),
      touchDrumMounted: this.touchLayer !== null,
      trackTimeMs: this.lastTrackTimeMs,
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
      legacy: this.legacyDrum?.reading() ?? null,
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
    if (v.legacy !== null) {
      // 39j：旧版摇铃没有环与中心圆：环半径取圆盘显示宽的一半（单位换算成像素），其余内置专属的项为 0，旧版各件的读数在 `legacy`。
      const legacy = v.legacy.reading()
      const unit = this.layout.barHeight / TAIKO_PLAYFIELD_BASE_HEIGHT
      return {
        ringRadius: (legacy.circle.width * unit) / 2,
        iconDiameter: 0,
        targetRingScale: 0,
        targetRingAlpha: 0,
        expandingRingScale: 0,
        expandingRingAlpha: 0,
        bodyScale: v.container.scale.x,
        centreRotationDeg: legacy.circle.rotationDeg,
        legacy,
      }
    }
    const base = v.centreBase.getLocalBounds()
    return {
      ringRadius: (base.maxX - base.minX) / 2,
      iconDiameter: v.starInkHeight,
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
    return { style: 'capsule', body: worldRect(v.capsule), capRadiusLeft: v.capsuleRadius, capRadiusRight: v.capsuleRadius, tail: null, head }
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
    this.legacyBar?.layout({ x: 0, y: barTop, width: Math.max(width, 1), height: barHeight })
    // 卷轴带：画布顶边到播放场顶边再往下 1/20 播放场高（`DrawableTaikoRuleset.UpdateAfterChildren`），宽铺满。
    this.legacyScroller?.layout(Math.max(width, 1), scrollerBandHeight(barTop, barHeight))
    // 48f：物件层的裁切矩形（见 `objectsMask` 字段注释）：输入鼓区域右缘到画布右缘，条带上下缘。
    this.objectsMask.clear().rect(drumWidth, barTop, Math.max(width - drumWidth, 0), barHeight).fill(0xffffff)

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
    this.legacyDrum?.layout(barTop, barHeight / TAIKO_PLAYFIELD_BASE_HEIGHT)

    const extent = DRUM_HALF_EXTENT_UNITS * unitPx
    for (const [half, side] of [[this.drumLeft, -1], [this.drumRight, 1]] as const) {
      half.mask.clear().rect(side < 0 ? -extent : 0, -extent, extent, extent * 2).fill(0xffffff)
      half.rimBase.clear().disc(0, 0, rimRadius, { color: DRUM_RIM_GRAY })
      half.centreBase.clear().disc(0, 0, centreRadius, { color: DRUM_CENTRE_GRAY })
    }
    const glowRadius = DRUM_GLOW_RADIUS_UNITS * unitPx
    this.layoutDrumFlash(this.drumQuadrants.rimLeft, rimRadius, glowRadius, this.rimHitGradient, RIM_HIT_GLOW, RIM_HIT_GLOW_ALPHA)
    this.layoutDrumFlash(this.drumQuadrants.rimRight, rimRadius, glowRadius, this.rimHitGradient, RIM_HIT_GLOW, RIM_HIT_GLOW_ALPHA)
    this.layoutDrumFlash(this.drumQuadrants.centreLeft, centreRadius, glowRadius, this.centreHitGradient, CENTRE_HIT_GLOW, CENTRE_HIT_GLOW_ALPHA)
    this.layoutDrumFlash(this.drumQuadrants.centreRight, centreRadius, glowRadius, this.centreHitGradient, CENTRE_HIT_GLOW, CENTRE_HIT_GLOW_ALPHA)
    this.drawDrumSplit(unitPx, rimRadius, centreRadius)
  }

  /** 一个象限的亮色圆盘（水平渐变，铺在圆自己的包围盒上，被半鼓遮罩裁成半边）与它下面的发光（见 `DRUM_GLOW_RADIUS_UNITS` 的曲线说明）。 */
  private layoutDrumFlash(quadrant: DrumQuadrant, radius: number, glowRadius: number, gradient: SmoothFill, glowColour: number, glowAlpha: number): void {
    quadrant.body.clear().disc(0, 0, radius, gradient)
    // 发光：一个精灵铺满 `[−(R + G), +(R + G)]`（纹理按 ρ = 距圆心 / (R + G) 烘，平台 = R / (R + G)，见 `drumGlowBake.ts`），颜色 = `tint`，发光不透明度 = `alpha`，加色混合。
    const extent = 2 * (radius + glowRadius)
    quadrant.glow.setSize(extent, extent)
    quadrant.glow.tint = glowColour
    quadrant.glow.alpha = glowAlpha
  }

  /** 中缝（`ArgonInputDrum.cs:74-99`）：圆形遮罩（鼓面外圈）里的两条竖条，宽 6 单位；外圈段通高（= 竖条 ∩ 外圈圆）Gray(38)，内盘段高 `1 − rim_size` Gray(48)。 */
  private drawDrumSplit(unitPx: number, rimRadius: number, centreRadius: number): void {
    const halfWidth = (DRUM_SPLIT_UNITS * unitPx) / 2
    // 185：外圈段 = 竖条 ∩ 外圈圆，内盘段 = 竖条。两者都画成带抗锯齿的图元（`discRect` / `roundRect`；官方是 `CircularContainer` 里的 Box，遮罩着色器抹边），竖边与圆弧边都不是阶梯。
    this.drumSplitOuter.clear().discRect(0, 0, rimRadius, halfWidth, rimRadius, { color: DRUM_SPLIT_OUTER_GRAY })
    this.drumSplitInner.clear().roundRect(-halfWidth, -centreRadius, halfWidth * 2, centreRadius * 2, 0, { color: DRUM_SPLIT_INNER_GRAY })
  }

  /**
   * 一个半鼓：遮罩（半平面）+ 咔底 → 咔闪光 → 咚底 → 咚闪光（官方绘制顺序）。
   *
   * 185：右半鼓不再把图形整体转 π。那一转原是为了让 Pixi `Graphics` 圆（以 (r, 0) 为起点的扇形剖分）的水平接缝落到被遮罩裁掉的一侧（实测 2026-10-21，D3D11，DPR 2：
   * 静止内盘 64 → 60、点亮的外圈 142 → 133）；圆现在是 `SmoothShapes`（按距离算覆盖率，没有接缝），不需要了，两半的渐变方向也不必再反过来。
   */
  private createDrumHalf(rimAction: TaikoAction, centreAction: TaikoAction): DrumHalf {
    const container = new Container()
    const mask = new Graphics()
    const rimBase = new SmoothShapes()
    const centreBase = new SmoothShapes()
    const rim = this.createDrumQuadrant(this.rimGlowTexture)
    const centre = this.createDrumQuadrant(this.centreGlowTexture)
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
    const body = new SmoothShapes()
    glow.blendMode = 'add'
    flash.addChild(glow, body)
    flash.alpha = 0
    flash.visible = false
    const quadrant: DrumQuadrant = { flash, glow, body, startMs: 0, fromAlpha: 0, peakAlpha: 0, active: false, suppressed: false }
    this.drumQuadrantList.push(quadrant)
    return quadrant
  }

  /** 判定圈的四件图形（见 `layoutStatic` 里的官方出处）。像素单位 = `barHeight / 200`（`TAIKO_PLAYFIELD_BASE_HEIGHT`）。 */
  private layoutHitTarget(): void {
    const { barTop, barHeight, hitTargetX } = this.layout
    const unit = barHeight / TAIKO_PLAYFIELD_BASE_HEIGHT
    const centreY = barTop + barHeight / 2
    const barBottom = barTop + barHeight
    this.legacyHitTarget?.layout(hitTargetX, centreY, unit)
    this.legacyKiaiGlow?.layout(hitTargetX, centreY, unit)

    const outerRadius = (barHeight * TAIKO_DEFAULT_SIZE) / 2
    this.hitTargetOuter.clear()
    this.hitTargetOuter.disc(hitTargetX, centreY, outerRadius, { color: 0xffffff, alpha: HIT_TARGET_CIRCLE_ALPHA })
    this.hitTargetInner.clear()
    this.hitTargetInner.disc(hitTargetX, centreY, outerRadius * HIT_TARGET_INNER_SCALE, { color: 0xffffff, alpha: HIT_TARGET_CIRCLE_ALPHA })

    // 短条是 `Circle`（两端全圆角），普通混合、不透明白色（见构造函数里的出处）。上条整根位于 [barTop − 4 单位, barTop − 4 单位 + 条长]，
    // 外层容器 `Masking = true`（`ArgonHitTarget.cs:21`）把 barTop 以上的部分裁掉：上端的圆头完全在 barTop 之上（半径 2 单位 < 偏移 4 单位），
    // 所以可见部分 = 一段矩形（上缘平切在 barTop）+ 下端的半圆头，可见长 = 条长 − 4 单位。下条镜像。只画可见部分，不用 Pixi 遮罩。
    const barWidth = HIT_TARGET_BORDER_UNITS * unit
    const barRadius = barWidth / 2
    const barLength = (1 - TAIKO_DEFAULT_STRONG_SIZE) * barHeight
    const upperEnd = barTop - barWidth + barLength
    this.hitTargetUpper.clear()
    this.hitTargetUpper.roundRect(hitTargetX - barRadius, barTop, barWidth, upperEnd - barTop, 0, { color: 0xffffff }, barRadius)
    const lowerStart = barBottom + barWidth - barLength
    this.hitTargetLower.clear()
    this.hitTargetLower.roundRect(hitTargetX - barRadius, lowerStart, barWidth, barBottom - lowerStart, barRadius, { color: 0xffffff }, 0)
  }

  // --- 音符 ---

  /** 判定之后这个打击音符还要画到哪一刻（谱面毫秒），见 `HIT_LIFETIME_MS` 一带的出处。未判定的音符画到物件时刻之后 `UNJUDGED_LINGER_MS`。 */
  private hitDisappearAtMs(obj: TaikoHitState): number {
    if (!obj.judged) return obj.time + UNJUDGED_LINGER_MS
    const at = obj.judgedAtMs ?? obj.time
    if (obj.result === HitResult.Miss) return at + (this.hitAnimationsNow ? MISS_LIFETIME_MS : MISS_LIFETIME_NO_ANIMATION_MS)
    return at + (this.hitAnimationsNow ? HIT_LIFETIME_MS : HIT_LIFETIME_NO_ANIMATION_MS)
  }

  /** 把音符容器放进 `layer`（已经在里面就什么也不做）：官方 `ProxyContent()` / `UnproxyContent()` 的对应物（`DrawableTaikoHitObject.cs:62-80`）。 */
  private placeInLayer(container: Container, layer: Container): void {
    if (container.parent !== layer) layer.addChild(container)
  }

  /** 一个打击音符形（打击音符与鼓卷飞出的小音符共用）的贴图、染色、尺寸与白闪层几何；位置与变换由调用方写。 */
  private paintCircle(visual: HitVisual, hitType: TaikoHitType, isStrong: boolean, diameter: number): void {
    // 339：内置皮肤画烘好颜色的 Argon 贴图（不 tint）；导入皮肤（39j）仍是旧的无彩色贴图，按 DON / KAT 染色。
    const centre = hitType === 'centre'
    const circle = this.layoutCirclePiece(
      this.legacyCircles ? (centre ? 'taiko-don' : 'taiko-kat') : centre ? 'taiko-argon-don' : 'taiko-argon-kat',
      isStrong,
      diameter,
      !this.legacyCircles,
    )
    visual.hitType = hitType
    visual.sprite.texture = circle.baseTexture
    visual.sprite.tint = circle.baseBaked ? NO_TINT : centre ? DON_TINT : KAT_TINT
    visual.sprite.width = circle.baseWidth
    visual.sprite.height = circle.baseHeight
    // 39j（D342）：kiai 闪的加色副本与底色同贴图、同染色、同尺寸（官方 `LegacyKiaiFlashingDrawable` 用同一个创建函数造两份，`Colour` 设在容器上两份都染）。
    const kiaiSprite = visual.kiaiSprite
    if (kiaiSprite) {
      kiaiSprite.texture = circle.baseTexture
      kiaiSprite.tint = visual.sprite.tint
      kiaiSprite.width = circle.baseWidth
      kiaiSprite.height = circle.baseHeight
    }
    if (circle.overlayTexture) {
      visual.overlaySprite.texture = circle.overlayTexture
      visual.overlaySprite.width = circle.overlayWidth
      visual.overlaySprite.height = circle.overlayHeight
      visual.overlaySprite.visible = true
    } else {
      visual.overlaySprite.visible = false
    }
    // 白闪层：Argon 才有（`ArgonCirclePiece.cs:51-58`）；导入皮肤的音符圈（`LegacyCirclePiece`）没有它（旧版的 kiai 闪归 39j 2d，D342）。
    if (!this.legacyCircles && visual.flashDiameter !== diameter) {
      visual.flash.clear().disc(0, 0, diameter / 2, { color: 0xffffff })
      visual.flashDiameter = diameter
    }
    visual.flash.visible = !this.legacyCircles
  }

  private renderHit(obj: TaikoHitState, trackTimeMs: number, screenPxPerOsuPxMs: number, entryRatio: number, visible: Set<number>): void {
    // D207：时长按该物件自己的滚动速度算（`taikoPreempt.ts`），不再一律 `timeRangeMs`。
    // 18d（D225）：`preempt`（HD 的淡出起点 `S − preempt`，下面 `taikoHdAlphaForObject` 用）与 `appearAt`（第一次在场，含官方 100 单位出场余量）是两个量。
    const preempt = taikoObjectPreemptMs(this.layout.timeRangeMs, obj.scrollPxPerMs)
    const appearAt = this.appearAtMs(obj, entryRatio)
    // 18b（D298）：判定之后的存活从判定时刻起算（`hitDisappearAtMs`），不再是物件时刻 + 固定的 360 ms。
    if (trackTimeMs < appearAt || trackTimeMs > this.hitDisappearAtMs(obj)) return
    visible.add(obj.index)

    let visual = this.hitAssigned.get(obj.index)
    if (!visual) {
      visual = this.acquireHit()
      this.hitAssigned.set(obj.index, visual)
    }

    const x = this.layout.hitTargetX + (obj.time - trackTimeMs) * obj.scrollPxPerMs * screenPxPerOsuPxMs
    // 18e（D230）：边长 = 官方 `DEFAULT_SIZE` / `DEFAULT_STRONG_SIZE` × playfield 高（`taikoObjectSizeRatio` 的出处注释），不再是 `barHeight × 0.5`。
    const diameter = this.layout.barHeight * taikoObjectSizeRatio(obj.isStrong)
    this.paintCircle(visual, obj.hitType, obj.isStrong, diameter)
    const laneCentreY = this.layout.barTop + this.layout.barHeight / 2
    visual.container.position.set(x, laneCentreY)

    // 22h-2：HD 只改物件 alpha（`TaikoModHidden.cs:49-57`）；第一个物件在增强可见下永不淡出（`:40-43`）。命中飘字在本函数末尾，
    // 不因 alpha 为 0 提前返回。非 HD 恒 1。
    const hdAlpha = this.visibility.hidden ? taikoHdAlphaForObject(trackTimeMs, obj.time, preempt, this.visibility.increaseFirstObjectVisibility && obj.index === 0) : 1
    const judgedAt = obj.judged ? obj.judgedAtMs ?? obj.time : null

    // 18b（D298、D329）：判定之后的 alpha、缩放与竖直偏移都是判定时刻起算的曲线（`hitTransform.ts`）；命中（动画开）的音符搬进代理层、盖在判定文字之上。
    let transform: HitTransform | null = null
    if (judgedAt !== null) {
      transform = hitTransformAt({
        isHit: obj.result !== HitResult.Miss,
        objectTimeMs: obj.time,
        judgedAtMs: judgedAt,
        trackTimeMs,
        hitAnimations: this.hitAnimationsNow,
        rateAdjusted: this.rateAdjustedNow,
        rate: this.rateNow,
      })
    }
    const proxied = hitShouldBeProxied({ judged: obj.judged, isHit: obj.result !== HitResult.Miss, hitAnimations: this.hitAnimationsNow })
    this.placeInLayer(visual.container, proxied ? this.proxyLayer : this.objectsLayer)

    const alpha = (transform ? transform.alpha : 1) * hdAlpha
    visual.sprite.alpha = alpha
    visual.overlaySprite.alpha = alpha
    const scale = transform ? transform.scale : 1
    visual.container.scale.set(scale)
    if (transform) visual.container.position.y = laneCentreY + (transform.offsetUnits * this.layout.barHeight) / TAIKO_PLAYFIELD_BASE_HEIGHT

    // Argon 白闪：未判定时是 kiai 拍上的逐音符闪（`kiaiFlash.ts`），命中后是 0.9 起的白闪（`hitTransform.ts` 的 `whiteFlashAlpha`，只在命中）。闪属于音符，乘音符自己的 alpha。
    const flashAlpha = transform ? transform.whiteFlashAlpha : kiaiFlashAlpha({ trackTimeMs, appearAtMs: appearAt, judgedAtMs: null, latestBeat: this.latestKiaiBeat })
    visual.flash.alpha = flashAlpha * alpha
    // 39j（D342）：旧版音符圈的 kiai 闪。官方的副本一直收 kiai 拍（不看判定状态，没有白闪接管），整个音符的 alpha（命中变换 × HD）乘在上面。
    if (visual.kiaiSprite) visual.kiaiSprite.alpha = legacyKiaiFlashAlpha({ trackTimeMs, appearAtMs: appearAt, latestBeat: this.legacyKiaiBeat }) * alpha

    // 21e 1b-B1：失败掉落在本物件画面写完之后套（命中变换已经算进了这一帧的枢轴与基数缩放，见 `applyFailDrop`）。
    if (this.failBook.active) this.applyFailDrop('hit', obj.index, visual.container, scale, trackTimeMs)

    // 18b（D335）：有 `taiko-hit300` 的导入皮肤把判定文字整个藏起来（`TaikoLegacySkinTransformer.cs:96-103`，爆炸替代它）。D343：飘字从判定时刻起播，不是物件时刻。
    if (!this.hideJudgementText) this.maybeSpawnFloatingText(`hit:${obj.index}`, obj.judged, obj.result, judgedAt ?? obj.time)
  }

  /**
   * 18b（D341）：鼓卷 tick 命中时飞出的小音符（官方 `DrawableFlyingHit`，`TaikoPlayfield.cs:306-313、:332-333`）。它是一个 Hit 状态的 `DrawableHit`：起点 = tick 时刻 + 判定偏移，
   * 走命中曲线（`flyingHit.ts` 复用 `hitTransform.ts`），类型是按下的键（咚 / 咔），大小按鼓卷是否强击；命中动画关着时不生成（`fetched-fc819e0`）；
   * 回退到起点之前就删掉（`DrumRollHitContainer.cs`）。它不在 `HitObjectContainer` 里，所以不随失败淡出、不掉落；放在 `flyingLayer`（盖在一切之上）。
   */
  private renderFlyingHits(obj: TaikoDrumRollState, trackTimeMs: number, screenPxPerOsuPxMs: number): void {
    if (!this.hitAnimationsNow) return
    if (trackTimeMs < obj.time || trackTimeMs > obj.endTime + HIT_LIFETIME_MS + (obj.ticks[0]?.hitWindowMs ?? 0)) return
    const laneCentreY = this.layout.barTop + this.layout.barHeight / 2
    for (let i = 0; i < obj.ticks.length; i++) {
      const tick = obj.ticks[i]!
      if (!tick.judged || tick.result !== HitResult.SmallBonus || tick.judgedAtMs === null) continue
      if (!flyingHitShouldSpawn(true, this.hitAnimationsNow)) continue
      const src: FlyingHitSource = { tickTimeMs: tick.time, tickJudgedAtMs: tick.judgedAtMs, tickHitWindowMs: tick.hitWindowMs, isStrong: obj.isStrong, pressType: tick.pressType ?? 'centre' }
      const start = flyingHitStartMs(src)
      if (!flyingHitAlive(trackTimeMs, start) || trackTimeMs - start >= HIT_LIFETIME_MS) continue
      const key = obj.index * FLYING_KEY_STRIDE + i
      this.stillVisibleFlying.add(key)
      let visual = this.flyingAssigned.get(key)
      if (!visual) {
        visual = this.acquireHit()
        this.flyingAssigned.set(key, visual)
      }
      this.placeInLayer(visual.container, this.flyingLayer)
      const diameter = this.layout.barHeight * flyingHitSizeRatio(obj.isStrong)
      this.paintCircle(visual, src.pressType, obj.isStrong, diameter)
      const transform = flyingHitTransformAt(src, { rateAdjusted: this.rateAdjustedNow, rate: this.rateNow, trackTimeMs })
      visual.container.position.set(this.layout.hitTargetX + (start - trackTimeMs) * obj.scrollPxPerMs * screenPxPerOsuPxMs, laneCentreY + (transform.offsetUnits * this.layout.barHeight) / TAIKO_PLAYFIELD_BASE_HEIGHT)
      visual.container.scale.set(transform.scale)
      visual.sprite.alpha = transform.alpha
      visual.overlaySprite.alpha = transform.alpha
      visual.flash.alpha = transform.whiteFlashAlpha * transform.alpha
      if (visual.kiaiSprite) visual.kiaiSprite.alpha = legacyKiaiFlashAlpha({ trackTimeMs, appearAtMs: start, latestBeat: this.legacyKiaiBeat }) * transform.alpha
    }
  }

  /**
   * 18b：命中爆炸（官方 `HitExplosion`，挂在判定圈之下的 `hitExplosionContainer`，`TaikoPlayfield.cs:98-117`）。每一个已判定的打击音符一个，由判定状态每帧推出：
   * 起点是判定时刻（`HitExplosion.cs:79-87`），回退到判定之前自然消失。Argon（内置）：Great、Ok 两条亮度曲线，Miss 不可见（`ArgonHitExplosion.cs:52-77`）；
   * 导入皮肤带对应的 `taiko-hit0/100/300` 时换成旧版爆炸（`TaikoLegacySkinTransformer.cs:171-190`，Miss 也画）。大音符第二击：Argon 外环放大到 `STRONG_SCALE`（500 ms OutQuint），旧版换强击图（50 ms）。
   */
  private renderExplosion(obj: TaikoHitState, trackTimeMs: number): void {
    if (!obj.judged) return
    const result: ExplosionResult | null = obj.result === HitResult.Great ? 'great' : obj.result === HitResult.Ok ? 'ok' : obj.result === HitResult.Miss ? 'miss' : null
    if (result === null) return
    const judgedAt = obj.judgedAtMs ?? obj.time
    const tau = trackTimeMs - judgedAt
    const legacy = this.legacyExplosions[result]
    // Argon 的 Miss 不可见；Argon 的 alpha 曲线与旧版的包络各有自己的存活时长。
    if (legacy === null && result === 'miss') return
    const lifetime = legacy !== null ? LEGACY_EXPLOSION_LIFETIME_MS : argonExplosionDurationMs(result)
    if (tau < 0 || tau >= lifetime) return
    const secondHitAt = obj.strongResult === HitResult.LargeBonus ? obj.strongJudgedAtMs ?? null : null
    const tau2 = secondHitAt === null ? null : trackTimeMs - secondHitAt

    this.stillVisibleExplosions.add(obj.index)
    let visual = this.explosionAssigned.get(obj.index)
    if (!visual) {
      visual = this.acquireExplosion()
      this.explosionAssigned.set(obj.index, visual)
    }
    const unit = this.layout.barHeight / TAIKO_PLAYFIELD_BASE_HEIGHT
    visual.container.position.set(this.layout.hitTargetX, this.layout.barTop + this.layout.barHeight / 2)
    visual.result = result
    visual.isRim = obj.hitType === 'rim'
    visual.isLegacy = legacy !== null
    visual.judgedAtMs = judgedAt

    if (legacy !== null) {
      visual.outerRim.visible = visual.outerCentre.visible = visual.glow.visible = visual.inner.visible = false
      const sprites = legacySecondHitSprites(tau2, legacy.strong !== null)
      // 48e：普通图与强击图各自从判定时刻起按帧播（`GotoFrame(0)`，`LegacyHitExplosion.cs:65-66`）；每一帧按它自己的显示尺寸摆（`TextureAnimation` 随帧取尺寸）。
      const frame = legacyExplosionFrame(legacy.normal, judgedAt, trackTimeMs)
      visual.legacyFrames = legacy.normal.frames
      visual.legacySprite.visible = true
      visual.legacySprite.texture = frame.texture
      visual.legacySprite.width = (frame.texture.width / frame.scale) * unit
      visual.legacySprite.height = (frame.texture.height / frame.scale) * unit
      visual.legacySprite.alpha = sprites.normalAlpha
      visual.legacyStrongSprite.visible = legacy.strong !== null
      visual.legacyStrongFrames = legacy.strong?.frames ?? null
      if (legacy.strong !== null) {
        const strongFrame = legacyExplosionFrame(legacy.strong, judgedAt, trackTimeMs)
        visual.legacyStrongSprite.texture = strongFrame.texture
        visual.legacyStrongSprite.width = (strongFrame.texture.width / strongFrame.scale) * unit
        visual.legacyStrongSprite.height = (strongFrame.texture.height / strongFrame.scale) * unit
        visual.legacyStrongSprite.alpha = sprites.strongAlpha
      }
      visual.container.alpha = legacyExplosionEnvelope(tau)
      // 帧数 > 1 时不做 0.6 → 1.1 → 0.9 → 1 的缩放（`:71-72`，看的是普通图）。
      visual.container.scale.set(legacyExplosionScale(tau, legacy.normal.frames.length > 1))
      return
    }

    visual.legacyFrames = visual.legacyStrongFrames = null
    visual.legacySprite.visible = visual.legacyStrongSprite.visible = false
    const isRim = obj.hitType === 'rim'
    const diameter = this.layout.barHeight * TAIKO_DEFAULT_SIZE
    if (visual.drawnDiameter !== diameter) {
      // 外圈：铺满容器的圆（渐变按图形包围盒铺，同鼓面的亮色盘）；内圈：0.85 的白盘；发光：内圈的 `Glow` 边缘效果（半径 45 单位，颜色 × 0.5 不透明度，加色混合），烘成径向纹理。
      visual.outerRim.clear().disc(0, 0, diameter / 2, this.rimHitGradient)
      visual.outerCentre.clear().disc(0, 0, diameter / 2, this.centreHitGradient)
      visual.inner.clear().disc(0, 0, (diameter * ARGON_INNER_SIZE) / 2, { color: 0xffffff })
      const glowExtent = 2 * ((diameter * ARGON_INNER_SIZE) / 2 + ARGON_GLOW_RADIUS * unit)
      visual.glow.setSize(glowExtent, glowExtent)
      visual.drawnDiameter = diameter
    }
    visual.outerRim.visible = isRim
    visual.outerCentre.visible = !isRim
    visual.glow.visible = true
    visual.inner.visible = true
    visual.glow.tint = isRim ? RIM_HIT_GLOW : CENTRE_HIT_GLOW
    visual.glow.alpha = ARGON_GLOW_OPACITY
    const ring = argonStrongRingScale(tau2)
    visual.outerRim.scale.set(ring)
    visual.outerCentre.scale.set(ring)
    visual.container.alpha = argonExplosionAlpha(result, tau)
    visual.container.scale.set(1)
  }

  /**
   * 18b：小节线（官方 `DrawableBarLine` + `BarLinePlayfield`，数据复用 `convert.ts` 的 `generateBarLines` 输出，不重新生成）。位置与物件同一套滚动（D294）：
   * `x = hitTargetX + (S − 当前时刻) × 该小节线的 scrollPxPerMs × screenPxPerOsuPxMs`；出场时刻同物件（含 100 单位出场余量）；从 S 起 150 ms 线性淡出后移除（`DrawableBarLine.cs:66-70`）。
   * 宽恒为 2 单位（`:24`）、高 = 播放场高。Argon：大节主线 alpha 1、上下各一个 10 单位高的加色渐变锚（alpha 0.3）；小节主线 alpha 0.5、没有锚（`ArgonBarLine.cs:78-79`）。
   * 旧版（导入皮肤带 `taiko-barline`，D334）：精灵，`FillMode.Fill`（`LegacyBarLine.cs:19-24`），不读 major。小节线层不在物件层里，失败时不淡不掉（`TaikoPlayfield.cs:49-53`）。
   */
  private renderBarLines(lines: readonly TaikoBarLineDef[], trackTimeMs: number, screenPxPerOsuPxMs: number, entryRatio: number): void {
    if (lines.length === 0) return
    const unit = this.layout.barHeight / TAIKO_PLAYFIELD_BASE_HEIGHT
    const laneCentreY = this.layout.barTop + this.layout.barHeight / 2
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!
      if (!barLineAlive(trackTimeMs, line.time)) continue
      if (trackTimeMs < line.time - taikoObjectAppearLeadMs(this.layout.timeRangeMs, line.scrollPxPerMs, entryRatio)) continue
      this.stillVisibleBarLines.add(i)
      let visual = this.barLineAssigned.get(i)
      if (!visual) {
        visual = this.acquireBarLine()
        this.barLineAssigned.set(i, visual)
      }
      visual.container.position.set(this.layout.hitTargetX + (line.time - trackTimeMs) * line.scrollPxPerMs * screenPxPerOsuPxMs, laneCentreY)
      visual.container.alpha = barLineFadeAlpha(trackTimeMs, line.time)
      const width = BAR_LINE_WIDTH_UNITS * unit
      if (this.legacyBarLineTexture !== null) {
        const size = legacyBarLineSize(this.legacyBarLineTexture.width / this.legacyBarLineTexture.height, width, this.layout.barHeight * LEGACY_BAR_LINE_HEIGHT_RATIO)
        visual.legacySprite.visible = true
        visual.legacySprite.texture = this.legacyBarLineTexture
        visual.legacySprite.width = size.width
        visual.legacySprite.height = size.height
        visual.line.visible = visual.topAnchor.visible = visual.bottomAnchor.visible = false
        continue
      }
      visual.legacySprite.visible = false
      const look = argonBarLineAppearance(line.major)
      const anchorHeight = look.anchorHeightUnits * unit
      // 几何只在尺寸变了时重画（行内常量由当前布局决定）；major 只影响 alpha，不影响几何。
      if (visual.drawnHeight !== this.layout.barHeight || visual.drawnWidth !== width) {
        // 173：官方三个 Box 都设了 `EdgeSmoothness = 0.3`（`ArgonBarLine.cs:30-31`：「Avoid flickering due to no anti-aliasing of boxes by default」）；
        // 画布不开 MSAA 之后，不到 1 像素宽的线要靠图元自己抹边，否则随位置整列亮 / 灭。
        visual.line.clear().roundRect(-width / 2, -this.layout.barHeight / 2, width, this.layout.barHeight, 0, { color: 0xffffff })
        visual.topAnchor.clear().roundRect(-width / 2, -this.layout.barHeight / 2 - anchorHeight, width, anchorHeight, 0, BAR_ANCHOR_TOP_FILL)
        visual.bottomAnchor.clear().roundRect(-width / 2, this.layout.barHeight / 2, width, anchorHeight, 0, BAR_ANCHOR_BOTTOM_FILL)
        visual.drawnHeight = this.layout.barHeight
        visual.drawnWidth = width
      }
      visual.line.visible = true
      visual.line.alpha = look.lineAlpha
      visual.topAnchor.visible = visual.bottomAnchor.visible = look.anchorAlpha > 0
      visual.topAnchor.alpha = visual.bottomAnchor.alpha = look.anchorAlpha
    }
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
  private layoutCirclePiece(normalBaseName: string, isStrong: boolean, diameter: number, baked = false): CirclePieceLayout {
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
    // 339：烘好颜色的内置贴图只在「底色就是内置贴图」时成立；导入皮肤的大音符贴图（`taiko-big`）仍按染色画。
    out.baseBaked = baked && bigBaseTexture === null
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
      // 内置胶囊：抗锯齿的圆角矩形，圆角 = 半高（两端是半圆），左缘在头心左 `radius`、屏上总宽 = `length + height`（185：原是九宫格贴图，四边形的上下缘在关 MSAA 后是硬台阶；
      // 官方底是 `Circle`，遮罩着色器抹边，`ArgonCirclePiece.cs:59`）。
      // 48e：Argon 闪层盖住整条胶囊（官方 `flash` 是 `RelativeSizeAxes = Both` 的 `Circle`，圆角 = 半高），与胶囊同一个形状。头尾 x 每帧各自减当前时刻，宽度有浮点抖动：差过 1e-3 px 才重画。
      const capsule = visual.capsule
      const flash = visual.flash
      if (Math.abs(visual.flashWidth - shape.capsuleWidth) > 1e-3 || Math.abs(visual.flashHeight - height) > 1e-3) {
        capsule.clear().roundRect(-shape.radius, -shape.radius, shape.capsuleWidth, height, shape.radius, { color: 0xffffff })
        visual.capsuleRadius = shape.radius
        flash.clear().roundRect(-shape.radius, -shape.radius, shape.capsuleWidth, height, shape.radius, { color: 0xffffff })
        visual.flashWidth = shape.capsuleWidth
        visual.flashHeight = height
      }
      // kiai 拍上的闪（`ArgonCirclePiece.cs:103-115`），判定时刻取容器的判定时刻；命中后的 0.9 白闪只给打击音符（`:88`），这里没有。
      flash.alpha = kiaiFlashAlpha({ trackTimeMs, appearAtMs: appearAt, judgedAtMs: obj.containerJudged ? (obj.containerJudgedAtMs ?? obj.endTime) : null, latestBeat: this.latestKiaiBeat })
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
      const headKiai = visual.headKiai
      if (headKiai) {
        headKiai.texture = circle.baseTexture
        headKiai.width = circle.baseWidth
        headKiai.height = circle.baseHeight
      }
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

    // 18b（D240、故事 39）：官方机制，不是比例近似。每个 tick 判定时命中 `rollingHits++`、漏判 `--`，夹在 0–5，颜色按 `rollingHits / 5` 在 `#eeaa00` 与 `#cc6600` 之间（线性光空间）插值，
    // 每次变化 100 ms 过渡（`DrawableDrumRoll.cs:140-153、:187-206`，`drumRollColour.ts`）；主体、尾盖、头圆是同一个颜色出处。判定（命中或漏）之后 `FadeOut(100)`，起点是判定时刻（`HitStateUpdateTime = Result.TimeAbsolute`，`:166-175`）。
    const judgements = this.tickScratch
    judgements.length = 0
    for (const tick of obj.ticks) {
      if (tick.judged) judgements.push({ judgedAtMs: tick.judgedAtMs ?? tick.time, isHit: tick.result === HitResult.SmallBonus })
    }
    const colour = drumRollColourAt(judgements, trackTimeMs)
    visual.capsule.tint = colour
    visual.legacyBody.tint = colour
    visual.legacyTail.tint = colour
    visual.headSprite.tint = colour
    if (visual.headKiai) {
      visual.headKiai.tint = colour
      visual.headKiai.alpha = legacyKiaiFlashAlpha({ trackTimeMs, appearAtMs: appearAt, latestBeat: this.legacyKiaiBeat })
    }
    visual.container.alpha = drumRollAlphaAt(obj.containerJudged ? (obj.containerJudgedAtMs ?? obj.endTime) : null, trackTimeMs)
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
      if (tv.legacy && this.legacyTick) {
        // 39j（D333）：官方 `GetAnimation("sliderscorepoint", false, false)` 是一个不设尺寸的精灵、居中放在 tick 的位置：显示 = 贴图显示尺寸（原生 / `ScaleAdjust`，不乘音符基准）× 单位。
        const unit = this.layout.barHeight / TAIKO_PLAYFIELD_BASE_HEIGHT
        tv.legacy.scale.set(unit / this.legacyTick.scale)
        tv.legacy.visible = true
        tv.glyph.visible = false
        tv.dot.visible = false
        continue
      }
      const isFirst = i === 0
      if (tv.drawnDiameter !== pieceDiameter || tv.drawnFirst !== isFirst) this.drawTick(tv, pieceDiameter, isFirst)
    }
    for (let i = obj.ticks.length; i < visual.ticks.length; i++) visual.ticks[i].graphics.visible = false
  }

  /** 18g：鼓卷自己的第 `i` 个 tick 图形（不够就在本鼓卷的池里新建；与鼓卷同生命周期，见 `releaseDrumRoll`）。外层 `Container` + 子节点（V 形字形精灵、首 tick 的实心圆）。 */
  private tickVisualAt(visual: DrumRollVisual, i: number): TickVisual {
    const existing = visual.ticks[i]
    if (existing) return existing
    const graphics = new Container()
    const glyph = new Sprite(glyphTexture('taiko-glyph-chevron'))
    glyph.anchor.set(0.5)
    glyph.tint = DRUM_ROLL_TICK_COLOUR
    const dot = new SmoothShapes()
    graphics.addChild(glyph, dot)
    let legacy: Sprite | null = null
    if (this.legacyTick) {
      legacy = new Sprite(this.legacyTick.texture)
      legacy.anchor.set(0.5)
      graphics.addChild(legacy)
    }
    visual.ticksLayer.addChild(graphics)
    const created: TickVisual = { graphics, glyph, dot, legacy, drawnDiameter: -1, drawnFirst: false }
    visual.ticks.push(created)
    return created
  }

  /** 18g（D246）：画一个 Argon tick 图形（`ArgonTickPiece.cs:45-63`）：首个 tick 是实心圆（`:47-52`）；其余是 angle-left 字形（`:56-63`），
   *  墨迹框适配进 `diameter` 的方框（`SpriteIcon` 的规则，`FillMode.Fit`），横向 `Scale = (0.8, 1)`。字形取 `icons.ts` 的原 path，烘成贴图（`fitGlyph`）。 */
  private drawTick(tv: TickVisual, diameter: number, isFirst: boolean): void {
    tv.glyph.visible = !isFirst
    tv.dot.visible = isFirst
    if (isFirst) {
      tv.dot.clear().disc(0, 0, diameter / 2, { color: DRUM_ROLL_TICK_COLOUR })
    } else {
      tv.dot.clear()
      fitGlyph(tv.glyph, 'taiko-glyph-chevron', diameter, TICK_CHEVRON_SCALE_X)
    }
    tv.drawnDiameter = diameter
    tv.drawnFirst = isFirst
  }

  private renderSwell(obj: TaikoSwellState, trackTimeMs: number, screenPxPerOsuPxMs: number, entryRatio: number, visible: Set<number>, dampDeltaMs: number): void {
    const appearAt = this.appearAtMs(obj, entryRatio)
    const judgedAt = swellJudgedAtMs(obj)
    // 39j：旧版摇铃的寿命按官方 `DrawableSwell.cs:168-174`（命中：判定时刻 + 660，未命中：结束 + 300，与结束 + 300 取大）；内置摇铃始终是结束 + 300。
    const disappearAt = this.legacySwellTextures !== null ? swellLifetimeEndMs(obj.endTime, judgedAt, obj.result === HitResult.LargeBonus) : obj.endTime + 300
    if (trackTimeMs < appearAt || trackTimeMs > disappearAt) return
    visible.add(obj.index)

    let visual = this.swellAssigned.get(obj.index)
    let fresh = false
    if (!visual) {
      visual = this.acquireSwell()
      this.swellAssigned.set(obj.index, visual)
      fresh = true
    }

    // 18b（D329）：摇铃在起始前 `ring_appear_offset`（100 ms）起代理，盖在判定文字之上（`DrawableSwell.cs:26、:187-190`）；回退到更早的时刻又搬回物件层。
    this.placeInLayer(visual.container, swellShouldBeProxied(trackTimeMs, obj.time) ? this.proxyLayer : this.objectsLayer)

    const x = this.layout.hitTargetX + (obj.time - trackTimeMs) * obj.scrollPxPerMs * screenPxPerOsuPxMs
    const clampedX = obj.judged || trackTimeMs >= obj.time ? this.layout.hitTargetX : x // 命中开始后原地不动
    // 18e（D230）：摇铃本体的边长 = 官方 `DrawableSwell.cs:67` 的 `DEFAULT_SIZE` × playfield 高（与普通音符同大；`DefaultSwell` 的 `bodyContainer` 铺满它），
    // 环取这个圆的半径。此前是 `barHeight × 0.42`（直径 0.84，比官方本体大 77%）。官方另有一个 5 倍的目标环（`DefaultSwell.cs:166`）与随进度扩张的环；18e 时本仓没有，18g（D245）补上了（见下文 `expandingRing` 与 `targetRing`）。
    const radius = (this.layout.barHeight * TAIKO_DEFAULT_SIZE) / 2
    visual.container.position.set(clampedX, this.layout.barTop + this.layout.barHeight / 2)

    // 39j：导入皮肤的旧版摇铃（`LegacySwell`）：没有扩张环、目标环与中心圆，判定后也不放大，淡出与完成图都在它自己的时间线里（`legacySwell.ts`）；整体不随判定淡出，到寿命就撤。
    if (visual.legacy !== null) {
      visual.legacy.container.scale.set(this.layout.barHeight / TAIKO_PLAYFIELD_BASE_HEIGHT)
      // #159：旧版摇铃带剩余次数的数字与警告图，纵向时转回正立（`trackFrame.ts` 的 `uprightRotation`）；横向为 0。
      visual.legacy.container.rotation = this.frame.uprightRotation
      visual.legacy.update({
        timeMs: trackTimeMs,
        startMs: obj.time,
        endMs: obj.endTime,
        judgedAtMs: judgedAt,
        hit: obj.result === HitResult.LargeBonus,
        requiredHits: Math.max(1, obj.requiredHits),
        numHits: obj.hitsSoFar,
        dtMs: dampDeltaMs,
        fresh,
      })
      visual.container.alpha = 1
      visual.container.scale.set(1)
      if (this.failBook.active) this.applyFailDrop('swell', obj.index, visual.container, visual.container.scale.x, trackTimeMs)
      return
    }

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
      visual.expandingRing.clear().disc(0, 0, radius, { color: SWELL_EXPANDING_COLOUR, alpha: SWELL_EXPANDING_INNER_ALPHA })
      // 目标环：粗边框 1.4（`YellowDark` α0.25，`:23,119`）与细边框 1（白，`:24,93`）。描边画在圆的内侧（官方边框画在 `CircularContainer` 的边缘内）。
      // 1 局部单位 = barHeight / 200 px（playfield 基准高，见 `taikoPreempt.ts`）。
      const unit = this.layout.barHeight / TAIKO_PLAYFIELD_BASE_HEIGHT
      visual.targetRing
        .clear()
        .ring(0, 0, radius - (SWELL_TARGET_RING_THICK_BORDER * unit) / 2, SWELL_TARGET_RING_THICK_BORDER * unit, { color: SWELL_TARGET_COLOUR, alpha: SWELL_TARGET_RING_THICK_ALPHA })
        .ring(0, 0, radius - (SWELL_TARGET_RING_THIN_BORDER * unit) / 2, SWELL_TARGET_RING_THIN_BORDER * unit, { color: 0xffffff })
      // 中心圆（`ArgonCirclePiece.cs:51-65` 的层序，`ArgonSwellCirclePiece.cs:18-21` 的强调色）：黑底 α190/255 铺满本体；
      // 外圈厚 20/70、内圈厚 5/70，都是圆环（`RingPiece` 的边框画在圆的边缘内，`RingPiece.cs:37`），外圈颜色 accent × 0.5 alpha（`:38`），内圈 accent。
      const d = radius * 2
      visual.centreBase.clear().disc(0, 0, radius, { color: 0x000000, alpha: ARGON_CENTRE_BASE_ALPHA })
      visual.centreRingOuter
        .clear()
        .ring(0, 0, radius - (ARGON_RING_OUTER_RELATIVE * d) / 2, ARGON_RING_OUTER_RELATIVE * d, { ...this.swellAccentFill, fromAlpha: ARGON_RING_OUTER_ALPHA, toAlpha: ARGON_RING_OUTER_ALPHA })
      visual.centreRingInner
        .clear()
        .ring(0, 0, radius - (ARGON_RING_INNER_RELATIVE * d) / 2, ARGON_RING_INNER_RELATIVE * d, this.swellAccentFill)
      // 48e：闪层是铺满本体的白圆（加色混合）。
      visual.centreFlash.clear().disc(0, 0, radius, { color: 0xffffff })
      // 星号（`ArgonSwellCirclePiece.cs:23-31`：`SpriteIcon` 大小 `ICON_SIZE`，缩放 (0.8, 1)）。墨迹框按 `SpriteIcon` 的规则等比适配进方框，见 `drawGlyphFitted`。
      visual.centreStar.visible = true
      visual.starInkHeight = fitGlyph(visual.centreStar, 'taiko-glyph-asterisk', d * ARGON_ICON_SIZE, ARGON_ICON_SCALE_X)
      visual.drawnRadius = radius
    }
    // 目标环的尺度是时间线（`DefaultSwell.cs:164-166`，相对 StartTime，不随判定停下）；扩张环的尺度与 alpha 是上面的阻尼状态。
    // Pixi 的 alpha 只认 [0, 1]；官方的 `Alpha` 不夹紧，但画出来的颜色本来就夹到 1，这里先夹一下，两者看到的一致。
    visual.targetRing.scale.set(swellTargetRingScale(trackTimeMs - obj.time))
    visual.expandingRing.scale.set(visual.expandingScale)
    visual.expandingRing.alpha = clamp01(visual.expandingAlpha)

    // 中心圆的旋转：18g（D245，`DefaultSwell.cs:145-146`，阻尼到 completion·Duration/8 度，半衰期 500）。
    // 新出现、回退、seek 直接到目标；暂停（增量 0）时原样保留。Pixi 的 rotation 是弧度，状态存度数。
    const durationMs = obj.endTime - obj.time
    if (fresh || dampDeltaMs < 0 || obj.hitsSoFar < visual.hitsSeen) {
      visual.centreRotationDeg = swellCentreRotationTargetDeg(completion, durationMs)
    } else {
      visual.centreRotationDeg = advanceSwellCentreRotation(visual.centreRotationDeg, completion, durationMs, dampDeltaMs)
    }
    visual.centre.rotation = (visual.centreRotationDeg * Math.PI) / 180
    // 48e：中心圆的 kiai 拍闪（`ArgonCirclePiece.cs:103-115`，摇铃判定之前才闪；判定时刻取摇铃的判定时刻），没有命中白闪（`:88` 只给 `Hit`）。
    visual.centreFlash.alpha = kiaiFlashAlpha({ trackTimeMs, appearAtMs: appearAt, judgedAtMs: judgedAt, latestBeat: this.latestKiaiBeat })

    // 18g（D245）：判定后本体 300 ms 内淡出、放大到 1.4，以判定时刻起算（`DefaultSwell.cs:169-175`）。本体（中心圆）与两环同在 container 里，一起淡出。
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
    // #159：下移是屏幕方向的（往下掉）。纵向时物件在转了 −90° 的轨道里，屏幕上往下 = 轨道 x 减小；横向时与 #159 之前相同。
    if (this.frame.direction === 'vertical') applyFailDropAtCentre(container, pivot.frozenX - pose.offsetY, pivot.frozenY, { rotationRad: pose.rotationRad, scaleFactor: pose.scaleFactor * baseScale, offsetY: 0 })
    else applyFailDropAtCentre(container, pivot.frozenX, pivot.frozenY, { rotationRad: pose.rotationRad, scaleFactor: pose.scaleFactor * baseScale, offsetY: pose.offsetY })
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

  /**
   * 18b 测试钩子 `window.__owTaikoEffects()` 的读数（见 `effectsHook.ts`）：命中特效的真实 Pixi 状态（层名、alpha、缩放、世界包围盒宽、tint），不是公式的副本；调用时才分配。
   */
  private effectsSnapshot(): TaikoEffectsSnapshot {
    const unit = this.layout.barHeight / TAIKO_PLAYFIELD_BASE_HEIGHT
    const laneCentreY = this.layout.barTop + this.layout.barHeight / 2
    const hitReading = (key: string, time: number, v: HitVisual, isStrong: boolean, judgedAtMs: number | null): TaikoEffectsHitReading => ({
      key,
      time,
      layer: v.container.parent?.label ?? null,
      alpha: v.sprite.alpha,
      scale: v.container.scale.x,
      offsetUnits: (v.container.position.y - laneCentreY) / unit,
      flashAlpha: v.flash.alpha,
      legacyKiaiAlpha: v.kiaiSprite ? v.kiaiSprite.alpha : null,
      widthPx: worldRect(v.sprite).right - worldRect(v.sprite).left,
      judgedAtMs,
      hitType: v.hitType, // 这一帧 `paintCircle` 画的类型（内置贴图不 tint，不能从精灵的染色反推）
      tint: v.sprite.tint,
      texture: argonTextureNameOf(v.sprite.texture), // 精灵实际拿着的贴图（按身份认）；hitType 是绘制时存下的参数，不等于精灵的真实状态
      isStrong,
    })
    const hits: TaikoEffectsHitReading[] = []
    for (const [index, v] of this.hitAssigned) {
      const o = this.lastObjects[index]
      if (!o || o.kind !== 'hit') continue
      hits.push(hitReading(`hit:${index}`, o.time, v, o.isStrong, o.judged ? o.judgedAtMs ?? null : null))
    }
    const flyingHits: TaikoEffectsHitReading[] = []
    for (const [key, v] of this.flyingAssigned) {
      const rollIndex = Math.floor(key / FLYING_KEY_STRIDE)
      const tickIndex = key % FLYING_KEY_STRIDE
      const roll = this.lastObjects[rollIndex]
      const tick = roll && roll.kind === 'drumroll' ? roll.ticks[tickIndex] : undefined
      if (!roll || roll.kind !== 'drumroll' || !tick || tick.judgedAtMs === null) continue
      const start = flyingHitStartMs({ tickTimeMs: tick.time, tickJudgedAtMs: tick.judgedAtMs, tickHitWindowMs: tick.hitWindowMs, isStrong: roll.isStrong, pressType: tick.pressType ?? 'centre' })
      flyingHits.push(hitReading(`fly:${rollIndex}:${tickIndex}`, start, v, roll.isStrong, start))
    }
    const explosions: TaikoEffectsExplosionReading[] = []
    for (const [index, v] of this.explosionAssigned) {
      const ring = v.isRim ? v.outerRim : v.outerCentre
      const target = v.isLegacy ? v.legacySprite : ring
      explosions.push({
        index,
        result: v.result,
        hitType: v.isRim ? 'rim' : 'centre',
        style: v.isLegacy ? 'legacy' : 'argon',
        alpha: v.container.alpha,
        outerScale: v.isLegacy ? 1 : ring.scale.x,
        containerScale: v.container.scale.x,
        diameterPx: worldRect(target).right - worldRect(target).left,
        showsStrongSprite: v.isLegacy && v.legacyStrongSprite.visible && v.legacyStrongSprite.alpha > v.legacySprite.alpha,
        frameIndex: v.isLegacy && v.legacyFrames ? frameIndexOf(v.legacyFrames, v.legacySprite) : 0,
        strongFrameIndex: v.isLegacy && v.legacyStrongFrames && v.legacyStrongSprite.visible ? frameIndexOf(v.legacyStrongFrames, v.legacyStrongSprite) : null,
        layer: v.container.parent?.label ?? null,
        judgedAtMs: v.judgedAtMs,
      })
    }
    const barLines: TaikoEffectsBarLineReading[] = []
    for (const [index, v] of this.barLineAssigned) {
      const line = this.lastBarLines[index]
      if (!line) continue
      const legacy = v.legacySprite.visible
      const body = legacy ? v.legacySprite : v.line
      barLines.push({
        index,
        time: line.time,
        major: line.major,
        x: v.container.position.x,
        alpha: v.container.alpha,
        lineAlpha: legacy ? v.legacySprite.alpha : v.line.alpha,
        anchorAlpha: v.topAnchor.visible ? v.topAnchor.alpha : 0,
        widthPx: worldRect(body).right - worldRect(body).left,
        heightPx: worldRect(body).bottom - worldRect(body).top,
        style: legacy ? 'legacy' : 'argon',
        layer: v.container.parent?.label ?? null,
      })
    }
    // 48e：闪层的 alpha 乘物件自己的 alpha（鼓卷、摇铃的透明度在容器上，闪层是它的子节点）。
    const drumRolls = [...this.drumRollAssigned].map(([index, v]) => ({
      index,
      colour: v.capsule.tint,
      headColour: v.headSprite.visible ? v.headSprite.tint : null,
      headKiaiAlpha: v.headKiai ? v.headKiai.alpha : null,
      alpha: v.container.alpha,
      flashAlpha: v.flash.visible ? v.flash.alpha * v.container.alpha : null,
    }))
    const swells = [...this.swellAssigned].map(([index, v]) => ({ index, layer: v.container.parent?.label ?? null, flashAlpha: v.legacy === null ? v.centreFlash.alpha * v.centre.alpha * v.container.alpha : null }))
    const judgements = this.floatingTextActive.map((e) => ({
      key: e.key,
      result: e.result,
      x: e.visual.text.x,
      y: e.visual.text.y,
      alpha: e.visual.text.alpha,
      scale: (e.visual.text.scale.x * JUDGEMENT_TEXT_SUPERSAMPLE) / unit,
      rotationRad: e.visual.text.rotation,
      ringCount: e.specs.length,
      ringAlpha: e.specs.length > 0 ? e.visual.rings[0]!.alpha : null,
      additive: e.visual.text.blendMode === 'add',
      fontUnits: Number(e.visual.text.style.fontSize) / JUDGEMENT_TEXT_SUPERSAMPLE,
      letterSpacingUnits: Number(e.visual.text.style.letterSpacing) / JUDGEMENT_TEXT_SUPERSAMPLE,
    }))
    return {
      trackTimeMs: this.lastTrackTimeMs,
      judgements,
      settings: { hitAnimations: this.hitAnimationsNow, rateAdjusted: this.rateAdjustedNow, rate: this.rateNow },
      stageOrder: this.stage.children.map((c) => c.label ?? ''),
      hits,
      flyingHits,
      explosions,
      barLines,
      drumRolls,
      swells,
      layerAlpha: { objects: this.objectsLayer.alpha, proxy: this.proxyLayer.alpha },
      kiaiBeat: this.latestKiaiBeat ? { timeMs: this.latestKiaiBeat.timeMs, beatLengthMs: this.latestKiaiBeat.beatLengthMs } : null,
      legacyKiai: { barGlowAlpha: this.legacyBar?.glow ? this.legacyBar.glow.alpha : null, glow: this.legacyKiaiGlow ? this.legacyKiaiGlow.reading() : null },
      objectsClip: this.objectsClipReading(),
      maskedLayers: this.stage.children.filter((c) => c.mask != null).map((c) => c.label ?? ''),
    }
  }

  /** 48f：物件层上真实挂着的遮罩图形的画布矩形（遮罩的几何包围盒经它自己的世界变换换到画布坐标；遮罩不参与 `getBounds()`，所以不用 `worldRect`）。没有遮罩为 null。 */
  private objectsClipReading(): TaikoEffectsClipReading | null {
    const mask = this.objectsLayer.mask
    if (!(mask instanceof Graphics)) return null
    const b = mask.bounds
    const topLeft = mask.toGlobal({ x: b.minX, y: b.minY })
    const bottomRight = mask.toGlobal({ x: b.maxX, y: b.maxY })
    return { left: topLeft.x, top: topLeft.y, right: bottomRight.x, bottom: bottomRight.y }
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
    // 18b：Argon 白闪层（加色混合的白圆）夹在底色与 overlay 之间（官方 `ArgonCirclePiece` 的 `flash` 在黑底与两个环之后、图标之前）；几何由 `paintCircle` 按直径画。
    const flash = new SmoothShapes()
    flash.blendMode = 'add'
    flash.alpha = 0
    // 39j（D342）：旧版音符圈的 kiai 闪：与底色同贴图同染色的加色副本，夹在底色与 overlay 之间；内置皮肤不建。
    let kiaiSprite: Sprite | null = null
    if (this.legacyCircles) {
      kiaiSprite = new Sprite(getSkinTextureSync('taiko-don'))
      kiaiSprite.anchor.set(0.5)
      kiaiSprite.blendMode = 'add'
      kiaiSprite.alpha = 0
    }
    container.addChild(sprite, ...(kiaiSprite ? [kiaiSprite] : []), flash, overlaySprite) // overlay 加在后面，画在底色之上
    this.objectsLayer.addChild(container)
    return { container, sprite, overlaySprite, flash, kiaiSprite, flashDiameter: -1, hitType: 'centre' }
  }

  private releaseHit(visual: HitVisual): void {
    visual.container.visible = false
    visual.container.position.y = 0
    visual.sprite.alpha = 1
    visual.overlaySprite.visible = false
    visual.overlaySprite.alpha = 1
    visual.flash.alpha = 0
    if (visual.kiaiSprite) visual.kiaiSprite.alpha = 0
    // 21e 1b-B1：失败掉落写在容器上的位置、旋转、缩放回恒等（不清纹理、几何引用：回池不等于销毁）。
    resetFailDropTarget(visual.container)
    // 18b（D329）：回池的容器一律回物件层（官方 `OnFree` 的 `UnproxyContent()`，`DrawableHit.cs:OnFree`）。
    this.placeInLayer(visual.container, this.objectsLayer)
    this.hitPool.push(visual)
  }

  private acquireExplosion(): ExplosionVisual {
    const pooled = this.explosionPool.pop()
    if (pooled) {
      pooled.container.visible = true
      return pooled
    }
    const container = new Container()
    const outerRim = new SmoothShapes()
    const outerCentre = new SmoothShapes()
    const glow = new Sprite(this.explosionGlowTexture)
    glow.anchor.set(0.5)
    glow.blendMode = 'add'
    const inner = new SmoothShapes()
    const legacySprite = new Sprite(Texture.EMPTY)
    legacySprite.anchor.set(0.5)
    const legacyStrongSprite = new Sprite(Texture.EMPTY)
    legacyStrongSprite.anchor.set(0.5)
    legacySprite.visible = legacyStrongSprite.visible = false
    // 层序（官方 `ArgonHitExplosion`）：外圈 → 内圈的发光 → 内圈；旧版精灵与 Argon 互斥。
    container.addChild(outerRim, outerCentre, glow, inner, legacySprite, legacyStrongSprite)
    this.explosionLayer.addChild(container)
    return { container, outerRim, outerCentre, glow, inner, legacySprite, legacyStrongSprite, drawnDiameter: -1, result: 'great', isRim: false, isLegacy: false, judgedAtMs: 0, legacyFrames: null, legacyStrongFrames: null }
  }

  private releaseExplosion(visual: ExplosionVisual): void {
    visual.container.visible = false
    visual.container.alpha = 1
    visual.container.scale.set(1)
    visual.outerRim.scale.set(1)
    visual.outerCentre.scale.set(1)
    this.explosionPool.push(visual)
  }

  private acquireBarLine(): BarLineVisual {
    const pooled = this.barLinePool.pop()
    if (pooled) {
      pooled.container.visible = true
      return pooled
    }
    const container = new Container()
    const line = new SmoothShapes()
    const topAnchor = new SmoothShapes()
    const bottomAnchor = new SmoothShapes()
    topAnchor.blendMode = 'add'
    bottomAnchor.blendMode = 'add'
    const legacySprite = new Sprite(Texture.EMPTY)
    legacySprite.anchor.set(0.5)
    legacySprite.visible = false
    container.addChild(line, topAnchor, bottomAnchor, legacySprite)
    this.barLineLayer.addChild(container)
    return { container, line, topAnchor, bottomAnchor, legacySprite, drawnHeight: -1, drawnWidth: -1 }
  }

  private releaseBarLine(visual: BarLineVisual): void {
    visual.container.visible = false
    visual.container.alpha = 1
    this.barLinePool.push(visual)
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
    // 内置胶囊：抗锯齿的圆角矩形（几何由 `renderDrumRoll` 按宽高画），白色，染色走 `tint`。
    const capsule = new SmoothShapes()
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
    let headKiai: Sprite | null = null
    if (this.legacyHead) {
      headKiai = new Sprite(texture)
      headKiai.anchor.set(0.5)
      headKiai.blendMode = 'add'
      headKiai.alpha = 0
    }
    const headOverlay = new Sprite(texture)
    headOverlay.anchor.set(0.5)
    headOverlay.visible = false
    // 48e：内置胶囊的 Argon 闪层（白、加色混合），属于主体（`ArgonElongatedCirclePiece` 的最后一层），在 tick 与头圆之下；几何由 `renderDrumRoll` 按胶囊画。
    const flash = new SmoothShapes()
    flash.blendMode = 'add'
    flash.alpha = 0
    flash.visible = !this.legacyRoll
    // 18g（D246）：tick 图层夹在尾盖与头圆之间（官方 `tickContainer` 的 `Depth = -1`：画在主体之上，头圆 `Depth = -2` 之下）。
    const ticksLayer = new Container()
    container.addChild(capsule, flash, legacyBody, legacyTail, ticksLayer, headSprite, ...(headKiai ? [headKiai] : []), headOverlay)
    this.objectsLayer.addChild(container)
    return { container, capsule, capsuleRadius: 0, legacyBody, legacyTail, headSprite, headKiai, headOverlay, flash, flashWidth: -1, flashHeight: -1, ticksLayer, ticks: [] }
  }

  private releaseDrumRoll(visual: DrumRollVisual): void {
    visual.container.visible = false
    visual.container.alpha = 1
    visual.flash.alpha = 0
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
    const expandingRing = new SmoothShapes()
    expandingRing.blendMode = 'add'
    const targetRing = new SmoothShapes()
    targetRing.blendMode = 'add'
    // 中心圆（`ArgonSwellCirclePiece`）：`centre` 原点在本体中心；黑底、外圈（accent × 0.5 alpha）、内圈（accent）、星号。
    const centre = new Container()
    const centreBase = new SmoothShapes()
    const centreRingOuter = new SmoothShapes()
    const centreRingInner = new SmoothShapes()
    // 48e：闪层（`ArgonCirclePiece.cs:66-74`）在两个环之后；星号是 `ArgonSwellCirclePiece` 之后才 `AddInternal` 的，在闪层之上。
    const centreFlash = new SmoothShapes()
    centreFlash.blendMode = 'add'
    centreFlash.alpha = 0
    const centreStar = new Sprite(glyphTexture('taiko-glyph-asterisk'))
    centreStar.anchor.set(0.5)
    centreStar.tint = SWELL_CENTRE_STAR_COLOUR
    centre.addChild(centreBase, centreRingOuter, centreRingInner, centreFlash, centreStar)
    // 39j：导入皮肤的旧版摇铃（门满足）整个换成 `LegacySwellVisual`，容器里只挂它；内置皮肤挂扩张环、目标环与中心圆。上面那几件无论如何都建出来（回收与销毁一套逻辑），只是不挂。
    let legacy: LegacySwellVisual | null = null
    if (this.legacySwellTextures !== null) {
      legacy = new LegacySwellVisual(this.legacySwellTextures, this.legacySwellFont)
      container.addChild(legacy.container)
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
      centreFlash,
      centreStar,
      starInkHeight: 0,
      centreRotationDeg: 0,
      legacy,
    }
  }

  private releaseSwell(visual: SwellVisual): void {
    visual.container.visible = false
    visual.container.alpha = 1
    visual.container.scale.set(1)
    resetFailDropTarget(visual.container)
    this.placeInLayer(visual.container, this.objectsLayer) // 18b（D329）：回池的摇铃回物件层
    visual.legacy?.reset()
    visual.centre.rotation = 0
    visual.centreRotationDeg = 0
    visual.centreBase.clear()
    visual.centreRingOuter.clear()
    visual.centreRingInner.clear()
    visual.centreFlash.clear()
    visual.centreFlash.alpha = 0
    visual.centreStar.visible = false
    visual.starInkHeight = 0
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
    // 122（D-02）：官方 Argon 判定字 Regular 20、字距 10、加色混合（`ArgonJudgementPiece.cs:47-56`）。
    const text = new Text({
      text: '',
      style: {
        fill: 0xffffff,
        fontFamily: canvasFontFamily(),
        fontWeight: 'normal',
        fontSize: JUDGEMENT_FONT_UNITS * JUDGEMENT_TEXT_SUPERSAMPLE,
        letterSpacing: JUDGEMENT_SPACING_UNITS * JUDGEMENT_TEXT_SUPERSAMPLE,
      },
    })
    text.anchor.set(0.5)
    text.blendMode = 'add'
    this.judgementLayer.addChild(text)
    return { text, rings: [] }
  }

  private releaseFloatingText(visual: FloatingTextVisual): void {
    visual.text.visible = false
    visual.text.alpha = 1
    visual.text.rotation = 0
    for (const ring of visual.rings) ring.visible = false
  }

  /** 环（官方 `RingPiece`：圆形、描边厚 4 画在圆内）：同直径的环共用一份几何（173：带抗锯齿的环）。 */
  private ringContext(size: number): Geometry {
    let c = this.ringContexts.get(size)
    if (!c) {
      const thickness = Math.min(JUDGEMENT_RING_THICKNESS, size / 2)
      c = staticSmoothShapeGeometry((b) => b.ring(0, 0, size / 2 - thickness / 2, thickness, { color: 0xffffff }))
      this.ringContexts.set(size, c)
    }
    return c
  }

  private maybeSpawnFloatingText(key: string, judged: boolean, result: HitResult | null, anchorTimeMs: number): void {
    if (!judged || result === null || this.spawnedFloatingText.has(key)) return
    this.spawnedFloatingText.add(key)
    const visual = this.acquireFloatingText()
    visual.text.text = judgementLabel(result)
    const tint = this.judgementTint(result)
    visual.text.tint = tint
    const kind: ExplosionResult = result === HitResult.Great ? 'great' : result === HitResult.Ok ? 'ok' : 'miss'
    // 环爆的随机量按键播种：回退再重播时同一个判定长得一样。
    let seed = 0x9e3779b9 ^ hashKey(key)
    const random = (): number => {
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    const specs = ringSpecs(kind, random)
    while (visual.rings.length < specs.length) {
      const ring = new SmoothShapeMesh(this.ringContext(specs[visual.rings.length]!.size))
      ring.blendMode = 'add'
      this.judgementRingLayer.addChild(ring)
      visual.rings.push(ring)
    }
    for (let i = 0; i < visual.rings.length; i++) {
      const ring = visual.rings[i]!
      const spec = specs[i]
      ring.visible = spec !== undefined
      if (spec) {
        ring.geometry = this.ringContext(spec.size)
        ring.tint = tint
      }
    }
    this.floatingTextActive.push({ visual, key, spawnedAtMs: anchorTimeMs, result: kind, specs })
  }

  /**
   * 122（D-02）：判定字的摆放与动效（官方 `ArgonJudgementPiece.PlayAnimation`；曲线在 `taikoJudgementMotion.ts`）。判定容器是边长 = 播放场高的方块（`FillMode.Fit`，
   * `TaikoPlayfield.cs:157-163`），横向以判定线为中心；整块锚在方块中心，文字的 Y 相对方块高。Miss 的整块缩放与旋转绕方块中心：文字的下坠位移先缩放、再旋转。
   */
  private updateFloatingText(trackTimeMs: number): void {
    const { barTop, barHeight, hitTargetX } = this.layout
    const unit = barHeight / TAIKO_PLAYFIELD_BASE_HEIGHT
    const cx = hitTargetX
    const cy = barTop + barHeight / 2
    const vertical = this.frame.direction === 'vertical'
    for (let i = this.floatingTextActive.length - 1; i >= 0; i--) {
      const entry = this.floatingTextActive[i]!
      const elapsed = Math.max(trackTimeMs - entry.spawnedAtMs, 0)
      if (elapsed >= JUDGEMENT_MS) {
        this.releaseFloatingText(entry.visual)
        this.floatingTextActive.splice(i, 1)
        continue
      }
      const miss = entry.result === 'miss'
      const st = judgementPieceAt(miss, elapsed)
      const theta = (st.rotationDeg * Math.PI) / 180
      const offset = st.textY * barHeight * st.pieceScale
      const text = entry.visual.text
      // #159：位移与旋转都是屏幕方向的（字往下坠、Miss 绕方块中心转）。纵向时判定层在转了 −90° 的轨道里：屏幕位移 (dx, dy) 在轨道里是 (−dy, dx)，
      // 字再加 `uprightRotation` 转回正立（`trackFrame.ts` 的 `screenVectorToTrack`；这里内联，每帧不分配）。横向时与 #159 之前逐项相同。
      const dx = -Math.sin(theta) * offset
      const dy = Math.cos(theta) * offset
      text.position.set(vertical ? cx - dy : cx + dx, vertical ? cy + dx : cy + dy)
      text.rotation = theta + this.frame.uprightRotation
      text.scale.set((unit / JUDGEMENT_TEXT_SUPERSAMPLE) * st.textScale * st.pieceScale)
      text.alpha = st.alpha
      for (let r = 0; r < entry.specs.length; r++) {
        const ring = entry.visual.rings[r]!
        const p = ringAt(entry.specs[r]!, elapsed)
        ring.position.set(vertical ? cx - p.y * unit : cx + p.x * unit, vertical ? cy + p.x * unit : cy + p.y * unit)
        ring.scale.set(unit)
        ring.alpha = p.alpha * st.alpha
      }
    }
  }

  /**
   * 18e（D250）：按下 `action` 时点亮对应象限（官方 `TaikoHalfDrum.OnPressed`，`ArgonInputDrum.cs:195-218`）：
   * `FadeTo(min(alpha + 0.5, 1), 40, OutQuint)` 接 `FadeOut(750, OutQuint)`——起点取按下那一刻该象限的当前 alpha，所以连按叠加、封顶 1。
   * `pressTrackTimeMs` 是按下的游玩时间（生产路径来自 `attachInput` 的 `correctedTrackTimeMs`）；进度之后只由 `render()` 的 `trackTimeMs` 推进，不读墙钟。
   * 生产路径只经 `onRulesetInput`（真实键盘、回放、自动游玩都是 ruleset 在 `applyInput` 之后的通知；Single Tap 拦下的按下带 `blocked`，到不了这里，
   * 与官方一致：拦截器排在鼓面之前返回 true）。公开是因为单测直接驱动它。
   */
  flashDrum(action: TaikoAction, pressTrackTimeMs: number = this.lastTrackTimeMs): void {
    const startMs = pressTrackTimeMs
    // 39j：旧版鼓面与内置鼓面共用这一个入口（键盘、回放、自动游玩的按下都从这里进，不论命中与否）；旧版的按键透明度曲线另算（`drumKeyAlphaAt`），不复用内置的闪光曲线。
    this.legacyDrum?.press(action, startMs)
    for (const quadrant of this.quadrantsToLight(action)) {
      const from = quadrant.active ? drumFlashAlpha(quadrant.startMs, quadrant.fromAlpha, quadrant.peakAlpha, startMs) : 0
      quadrant.fromAlpha = from
      quadrant.peakAlpha = Math.min(from + DRUM_FLASH_ALPHA_STEP, 1)
      quadrant.startMs = startMs
      quadrant.active = true
    }
  }

  /**
   * 25e：ruleset 的输入通知（`ModeRenderer.onRulesetInput`）。按下点亮鼓面（时刻取通知里的谱面时间，与判定同一个时刻）；松开不动鼓面；
   * 被 Single Tap 拦下的按下（`blocked`）不亮——官方拦截器排在鼓面之前返回 true（`ArgonInputDrum.cs:195-218` 的 `OnPressed` 收不到）。
   */
  onRulesetInput(event: RulesetInputEvent<TaikoAction>): void {
    if (event.type !== 'press' || event.blocked) return
    this.flashDrum(event.action, event.timeMs)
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
      quadrant.flash.visible = alpha > 0 && !quadrant.suppressed
    }
    this.legacyDrum?.update(now)
  }
}
