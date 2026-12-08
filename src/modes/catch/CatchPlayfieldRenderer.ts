// catch playfield 的 Pixi 渲染器：把 `CatchRuleset.objectStates`/`catcherX` 的只读快照画成
// 下落物件 + 接盘。结构镜像 `src/modes/osu/OsuPlayfieldRenderer.ts`（16 号票样板）。
//
// **39c 号票：本渲染器读皮肤纹理**——19 号票头注释里「本渲染器不读皮肤」的裁定已过时，改写成
// 有出处的版本：`src/modes/catch/skinTextureBridge.ts` 按官方 legacy 皮肤真实 lookup key
// 向 `currentSkin` 取纹理，`defaultSkin` catalogue 没有这些条目（`src/skin/**` 不在本票所有权内）
// ——没有导入 `.osk` 时全部 `getSkinTexture()` 恒 reject，果实/水滴/香蕉画 Argon 外观（19f-b，图集精灵，见下面第 7 条），
// 接盘与残影画 Argon 接盘节点（19f-a，见 `renderCatcher`）；导入 `.osk` 后缺某个元素的贴图，那个元素逐元素回落到 Argon 外观。
//
// **39c 修复轮 2：按 leader 裁定（`.tmp/39c-catch-report.md` "leader 裁定 2026-09-23 03:40"）
// 补齐导入皮肤应有的官方皮肤面**，取代修复轮 1 的「统一形状」范围裁定：
//
// 1. **四果实 + overlay**：`Fruit.GetVisualRepresentation(indexInBeatmap) = indexInBeatmap % 4`
//    （`Fruit.cs:13`）→ `FruitVisualRepresentation` 枚举 Pear=0/Grape=1/Pineapple=2/Raspberry=3
//    （`FruitVisualRepresentation.cs`）→ `LegacyFruitPiece.setTexture`（`:26-43`）映射到纹理名
//    `pear`/`grapes`/`apple`/`orange`（枚举名与贴图名不是逐字相同，尤其 Pineapple→apple、
//    Raspberry→orange，按官方 `case` 逐字抄，不要"看起来更合理"地对应）。`fruit-{name}` 是染色
//    底图，`fruit-{name}-overlay`（`:47-48` 的 `setTextures`）是不染色的叠层——见 `kindElementNames`。
//    `indexInBeatmap` 由 `convert.ts` 按官方 `CatchBeatmapProcessor.PostProcess` 的顶层物件序号
//    提供，见该文件 `CatchGameplayObject.indexInBeatmap` 头注释。
// 2. **香蕉/droplet 同理取 overlay**：`LegacyBananaPiece`/`LegacyDropletPiece` 分别取
//    `fruit-bananas(-overlay)`/`fruit-drop(-overlay)`（droplet 与 tinyDroplet 共用同一对 key，
//    只是尺寸不同：tinyDroplet 的 `kindScaleFactor` 是 0.5，见 `texturedKindSize`）。
// 3. **overlay 不吃 tint**：官方 `LegacyCatchHitObjectPiece` 只有 `colouredSprite.Colour =
//    accentColour`（`:75-77`），`overlaySprite` 在 `LoadComplete` 里从未被赋值颜色，保持贴图
//    自身颜色——这正是 CLAUDE.md「会被 `.tint` 的元素必须画成无彩色底图」的落点：染色只发生在
//    `colouredSprite` 这一层，`fruit-{name}`/`fruit-drop`/`fruit-bananas` 底图必须无彩色；
//    `-overlay` 贴图是导入皮肤自带的完整色彩，不受此约束（那条约束只管本仓自绘的默认皮肤资源，
//    见 CLAUDE.md「素材版权边界」一节）。
// 4. **hyperdash 果实光晕**：`hyperSprite`（加法混合、初始 Alpha 0、`hyper.NewValue?0.7:0`，
//    `:59-61,80-82`）贴图与 `colouredSprite` 相同（不是 overlay），颜色取
//    `HyperDashFruit ?? HyperDash ?? Catcher.DEFAULT_HYPER_DASH_COLOUR`（`:71-73`）；只在
//    `o.hyperDashTarget !== null` 时可见——该字段本就只在 fruit/droplet 上可能非空（见
//    `convert.ts` `computeHyperDashTargets`/官方候选集排除 banana/tinyDroplet），不需要额外按
//    kind 判断。**接盘的 hyperdash 皮肤色**（`Catcher.SkinChanged` 读 `CatchSkinColour.HyperDash`，
//    `:334-336`）与这里同一份皮肤配置来源，见 `resolveHyperDashColours()`。
// 5. **接盘三态 + 新旧式 Version 门控 + 动画帧**（39c 修复轮 3 补齐，取代修复轮 2 的范围缩减）：
//    `resolveCatcherVisual` 严格照抄官方 `CatchLegacySkinTransformer.cs:112-122` 的优先级——
//    `Version<2.3` 且有 `fruit-ryuuta` 时**整体排在新式之前**（不是"新式优先、缺了退旧式"，修复
//    轮 2 的优先级反了，核实报告第 2 轮复核第 1 项点名），`Version` 经 `src/skin/import/
//    LegacySkinLayer.ts` 新增的 `getConfig('Version')` 分支读到（`legacySkinDecoder.ts` 本来就已经
//    把这一行解析成 `general.legacyVersion`，缺口只在"没有接进 getConfig"，不在解析本身）。
//    动画帧（`fruit-catcher-{state}-0`/`-1`/...、`fruit-ryuuta-0`/...）也已实现：
//    `skinTextureBridge.ts` 的 `getSkinCatcherVisual` 先探测帧序列（`SkinSource.
//    getAnimationFrameUrls`，官方 `LegacySkinExtensions.GetTextures`，`:92-108`），没有才退到单帧；
//    `catcherFrameIndex`/`catcherFrameLengthMs` 按 `[General] AnimationFramerate` 选帧率、按
//    `trackTimeMs` 选当前帧——**已知简化**：官方在每次状态切换时 `GotoFrame(0)` 重置相位
//    （`LegacyCatcherNew.cs:41-49`），本仓没有"状态从哪一刻开始"的锚点，动画在整条时间轴上连续
//    循环、不在切换瞬间重置相位，帧数/帧率/循环都对，只有切换瞬间的具体帧号可能与官方不同，
//    已如实记入报告，不是"没做"。
// 6. **接盘锚点/尺寸/`@2x`**：见 `catcherOriginYFraction`/`renderCatcher` 头注释——修复轮 1 的锚点
//    公式轴向算反、尺寸被拉伸到判定用盘宽，均已按核实报告第 1 轮复核第 3/4 条修正为原生尺寸 ×
//    `CATCHER_NATIVE_SCALE` × `catcherScale(CS)`；修复轮 2 遗漏了 `@2x` 换算（核实报告第 2 轮复核
//    第 3 项，P1 探针实测 @2x 贴图显示成两倍大），39c 修复轮 3 补上——`SkinSource.getTextureScale`
//    读官方 `Texture.ScaleAdjust`（`LegacySkin.cs:568-578`），尺寸/锚点两处都要用"原生像素 / scale"
//    换算，不能只修一处（`renderCatcher` 里 `effectiveWidthPx`/`effectiveHeightPx` 两个值同时喂给
//    两条公式）。
// 7. **果实/水滴/香蕉的显示尺寸——无皮肤的 Argon 外观与导入贴图两条路径各自独立**（39c 修复轮 4，核实报告
//    第 3 轮复核第 1/2 条推翻修复轮 3 的两处错误；无皮肤一侧在 19f-b 由 `Graphics` 回落换成 Argon 外观）：
//    - **没有导入贴图时（19f-b 起）画 Argon 外观**：图集精灵（`argonAtlas*.ts`）经 `catchArgonRig.ts`
//      挂成普通 / 加法两个子层，部件表与局部单位见 `argonPieces.ts` 头注释，由 `applyLook` 驱动；
//      1 个局部单位的像素数 = `csScaleNoFudge(CS)` × `kindScaleFactor`，不再经 `kindRadius`/`kindFallbackRadius`。
//    - **历史：19f-b 之前没有导入贴图时的 `Graphics` 回落**（已删除）：走 `kindRadius`/`kindFallbackRadius`——官方
//      `Default` 命名空间下 `FruitPiece`/`BananaPiece` 用 `RelativeSizeAxes=Both` 撑满
//      `DrawablePalpableCatchHitObject.cs:49-69` 固定的 `OBJECT_RADIUS*2`（128）盒子，但
//      `DropletPiece.cs:16` 是绝对尺寸 `OBJECT_RADIUS/2`（32，只有 fruit 的 1/4）——**不是**
//      "fruit=droplet=banana 共用同一个 OBJECT_RADIUS"（修复轮 3 的误判，把"四种物件共用同一条
//      `ScalingContainer.Scale` 缩放系数"错记成"共用同一个基准盒子"）。`DrawableTinyDroplet.cs:8`
//      的 `ScaleFactor/2` 在 droplet 的基础上再减半，等于 fruit 的 1/8。
//    - **导入贴图时**：不再塞进 `kindRadius` 的固定盒子——官方按贴图自己的显示尺寸画
//      （`LegacyCatchHitObjectPiece.SetTexture` 把 Sprite 的 `Size` 清零，framework 按
//      `Texture.DisplayWidth/Height` 自动定尺寸），经 `LegacySkinExtensions.cs:112-126` 的
//      `WithMaximumSize(160)` 裁剪（超出部分按轴裁掉，不是缩放），再乘
//      `csScaleNoFudge(CS)`（`ScalingContainer.Scale`）× `texturedKindPieceScale`（只有
//      `LegacyDropletPiece.cs:16` 覆写 `Scale=0.8`，fruit/banana 默认 1）×
//      `kindScaleFactor`——见 `texturedKindSize` 头注释。**判定用的接盘可捕获宽度不受影响**
//      （`catchHalfWidth`/`catcherPlateHalfWidth` 是 `geometry.ts` 里独立的判定专用换算，
//      这里只管渲染）。
//
// **可视对象一律池化复用，稳态每帧零新分配**：`createObjectVisual()` 是全类唯一 `new` 出新物件视觉（下落 / 盘上 / 掉落三个池共用）
// 的地方，且只在对应的池空时才发生（`acquire()` / `acquirePlateVisual()` /
// `acquireDroppedVisual()` 经它建）；`release*()` 先同步重置再入队；`dispose()` 排空各个池。池化的物件视觉
// （`ObjectVisual`）持有两条平行链（普通 / 加法混合子层里各一套 `container` → `scaler`）、三个皮肤纹理 `Sprite`
// （贴图路径：底色/overlay 在普通链，hyper 光晕在加法链，镜像官方 `LegacyCatchHitObjectPiece` 的 `InternalChildren`
// 三件套）与一组预分配的 Argon 部件精灵 `ArgonPieceRig`（19f-b，无皮肤路径），每帧由 `applyLook` 按"这个 kind
// 有没有底色贴图"二选一：有则显示三 Sprite 套件并隐藏 rig，没有则隐藏三 Sprite 并更新 rig。`dispose()` 经
// `destroyObjectVisual` 销毁 rig（只销毁部件精灵，图集纹理是共用的，由渲染器最后销毁），对 `Sprite` 用默认参数
// `destroy()`（不传 `{texture:true}`，绝不销毁 `skinTextureBridge` 缓存的共享 Texture，镜像
// `OsuPlayfieldRenderer.ts` 头注释同一条约束）。

import { BufferImageSource, Container, Graphics, Sprite, Texture } from 'pixi.js'
import { cropTextureToMaxDisplaySize } from '../../skin/legacyTextureSize.ts'
import { CatchRuleset, type CatchObjectState, type CatchInputEvent, type CatchPositionEvent, type CatcherAnimationState } from './CatchRuleset.ts'
import { PLAYFIELD_WIDTH, CATCHER_NATIVE_SCALE, catcherScale, csScaleNoFudge } from './geometry.ts'
import { SPAWN_Y, CATCHER_LINE_Y, catchLifetimeStartMs, catchFallY, type CatchFallModel } from './catchFall.ts'
import { MISS_FADE_MS, MISS_OUTER_ROTATION_RAD, hitStateAlpha, hitStateVisible } from './catchHitState.ts'
import { computeTransform, computeVisibleArea, toCanvas } from './catchTransform.ts'
import { edgeGlowFactor, edgeGlowExtent, bakeGlowAlpha } from './catchGlow.ts'
import { hyperDashCatcherTint } from './catchHyperTint.ts'
import { argonCatcherPxPerUnit } from './argonCatcher.ts'
import type { SmoothShapeMesh } from '../../engine/smoothShapesView.ts'
import { ArgonCatcherGeometry, createArgonCatcherNode, destroyArgonCatcherNode, placeArgonCatcherNode, type ArgonCatcherNode } from './argonCatcherView.ts'
import { bananaFlareAlpha } from './argonPieces.ts'
import { ArgonPieceRig, type ArgonPartSnapshot } from './catchArgonRig.ts'
import { startArgonAtlasBake } from './argonAtlasBake.ts'
import { ArgonAtlasTextures, type ArgonAtlasStats } from './argonAtlasTexture.ts'
import { outerTransformAt } from './catchOuterTransform.ts'
import { getSkinTextureScale, CATCH_SKIN_ELEMENTS, CATCHER_ELEMENT_NAMES, skinTexturesFor, type CatcherVisual } from './skinTextureBridge.ts'
import type { ComposedSkin } from '../../skin/import/ComposedSkin.ts'
import { nextInt } from './statelessRng.ts'
import { Easing, applyEasing } from '../../storyboard/easing.ts'
import { rottenFruitsAfterImageScale, rottenFruitsLook, rottenFruitsRotationTargetDeg, type RottenFruitsLook } from './rottenFruitsLook.ts'
import { catchHdAlpha, flashlightShapeOf, flashlightSmoothness, visibilityIsBreakTime, type VisibilityConfig } from '../../mods/visibility.ts'
import { FlashlightField } from '../shared/flashlightField.ts'
import { FlashlightSizeDriver } from '../shared/flashlightDriver.ts'
import { installVisibilityHook, type VisibilitySnapshot } from '../shared/visibilityHook.ts'
import { FAIL_DROP_OFFSET_Y, FailDropBook, failDropPose, failRotateScaleAbout } from '../shared/failDrop.ts'
import { installFailDropHook, readFailDropContainer, type FailDropObjectReading, type FailDropPartReading, type FailDropSnapshot } from '../shared/failDropHook.ts'
import { NO_VISIBILITY, type RendererOptions } from '../shared/visibilityWiring.ts'
import { currentSkin } from '../../skin/currentSkin.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { getSetting } from '../../settings/store.ts'
import type { LegacyFontKit } from '../../skin/legacyFontKit.ts'
import { LegacyGlyphRow } from '../../skin/legacyGlyphRow.ts'
import { installLegacyGlyphHook, type LegacyGlyphReading, type LegacyGlyphSnapshot } from '../../skin/legacyGlyphHook.ts'
import { loadOwnedFontKit } from '../shared/ownedFontKit.ts'
import { LegacyCatchComboCounterModel } from './legacyCatchComboCounter.ts'
import type { RgbColour } from '../../skin/types.ts'
import type { ModeRenderer } from '../../engine/ModeRenderer.ts'
import type { ModeRuleset } from '../types.ts'

// 19f-a：下落模型（`SPAWN_Y`、`CATCHER_LINE_Y`、`catchFallY`）、判定后的外观变换（`catchHitState`）、画布换算（`computeTransform`/
// `toCanvas`）、hyperdash 染色（`hyperDashCatcherTint`）、打击发光的 alpha 场（`edgeGlow*`/`bakeGlowAlpha`）都抽成了不依赖 Pixi 的
// 纯函数模块（各自带单测与变异记录），本文件 import 它们并 re-export 给既有测试与 `tests/` 里的 helper。
// 旧的 `FADE_OUT_MS = 200`（命中与漏接都淡出 200 ms）已随 D65 删除：命中判定瞬间消失，漏接 250 ms 线性淡出（`MISS_FADE_MS`）。
export { SPAWN_Y, CATCHER_LINE_Y, computeTransform, toCanvas, edgeGlowFactor, edgeGlowExtent, bakeGlowAlpha, hyperDashCatcherTint }
/** 旧名 `fallPositionY(objectTimeMs, trackTimeMs, judged)`：不再有 `judged` 钳位（19f 裁定 B，漏接物件照官方继续下落），第三参是必填的下落模型（19h，无默认值）。 */
export { catchFallY as fallPositionY }
const NOMINAL_HEIGHT = 384

/** `FruitVisualRepresentation` 枚举（Pear=0/Grape=1/Pineapple=2/Raspberry=3）→ `LegacyFruitPiece.
 *  setTexture` 里的贴图名字面量（`:26-43`）——枚举名与贴图名故意不逐字相同（Pineapple→apple、
 *  Raspberry→orange），逐字照抄官方 `case`，不要"看起来更合理"地按枚举名直译。数组下标就是枚举
 *  数值，`indexInBeatmap % 4` 直接当下标用。 */
const FRUIT_VISUAL_NAMES = ['pear', 'grapes', 'apple', 'orange'] as const

/** kind（+ fruit 专属的 indexInBeatmap）→ 皮肤底色/overlay 两个 lookup key，见类头注释第 1-3 条。 */
function kindElementNames(kind: CatchObjectState['kind'], indexInBeatmap: number): { base: string; overlay: string } {
  switch (kind) {
    case 'fruit': {
      const i = ((indexInBeatmap % FRUIT_VISUAL_NAMES.length) + FRUIT_VISUAL_NAMES.length) % FRUIT_VISUAL_NAMES.length
      const name = FRUIT_VISUAL_NAMES[i]!
      return { base: `fruit-${name}`, overlay: `fruit-${name}-overlay` }
    }
    case 'banana':
      return { base: 'fruit-bananas', overlay: 'fruit-bananas-overlay' }
    case 'droplet':
    case 'tinyDroplet':
      return { base: 'fruit-drop', overlay: 'fruit-drop-overlay' }
  }
}

/** 官方 `CatcherAnimationState` 三态 → `LegacyCatcherNew` 的 lookup key（`skin.GetAnimation(
 *  $"fruit-catcher-{state}", ...)`，`LegacyCatcherNew.cs:34`）。 */
const CATCHER_STATE_ELEMENT_NAMES: Record<CatcherAnimationState, string> = {
  idle: 'fruit-catcher-idle',
  fail: 'fruit-catcher-fail',
  kiai: 'fruit-catcher-kiai',
}

/** 官方 `LegacyCatcherOld`（`fruit-ryuuta`）——`Version<2.3` 门控的旧式接盘。 */
const OLD_STYLE_CATCHER_ELEMENT_NAME = 'fruit-ryuuta'

/** 官方 `CatchLegacySkinTransformer.cs:112-122`（`Version<2.3m`）——`[General] Version` 未声明时
 *  官方 `GetConfig<...Version>()?.Value ?? 1` 回落 1，本仓 `legacySkinDecoder.ts` 已经把"未声明"
 *  解析成同一个默认值（`general.legacyVersion=1.0`），这里直接引用官方原始判据数值，不额外定义
 *  一份"1.0"魔法数字。 */
const NEW_STYLE_CATCHER_MIN_VERSION = 2.3

/** 39c 修复轮 3：按 `CatchRuleset.catcherAnimationState` + `[General] Version` 选一份接盘视觉
 *  （帧数组 + @2x scale）——官方 `CatchLegacySkinTransformer.cs:112-122`：
 *  ```
 *  version = GetConfig(Version) ?? 1
 *  if (version < 2.3 && hasOldStyleCatcherSprite()) return LegacyCatcherOld
 *  if (hasNewStyleCatcherSprite()) return LegacyCatcherNew
 *  return null
 *  ```
 *  **优先级是"老版本 + 有旧式贴图"整体排在新式之前**——不是"新式优先、缺了才退旧式"（修复轮 2 的
 *  版本就是这个反了的优先级，核实报告第 2 轮复核第 1 项点名）。`hasNewStyleCatcherSprite()`/
 *  `hasOldStyleCatcherSprite()`（`:146-152`）都只探测各自的 idle/ryuuta 是否存在（含 `-0` 帧序列
 *  变体），探测到"存在"之后，`LegacyCatcherNew` 内部才按 `state` 精确选具体贴图
 *  （`skin.GetAnimation(state) ?? skin.GetAnimation(idle) ?? Empty()`，`LegacyCatcherNew.cs:34-35`）。
 *  两条链都没有时返回 `undefined`，对应上面伪代码的 `return null`；此时 `renderCatcher` 画 Argon 接盘节点（19f-a）。 */
export function resolveCatcherVisual(catcherVisuals: ReadonlyMap<string, CatcherVisual>, state: CatcherAnimationState, legacyVersion: number): CatcherVisual | undefined {
  const oldVisual = catcherVisuals.get(OLD_STYLE_CATCHER_ELEMENT_NAME)
  if (legacyVersion < NEW_STYLE_CATCHER_MIN_VERSION && oldVisual) {
    return oldVisual
  }
  const idleVisual = catcherVisuals.get(CATCHER_STATE_ELEMENT_NAMES.idle)
  if (idleVisual) {
    return catcherVisuals.get(CATCHER_STATE_ELEMENT_NAMES[state]) ?? idleVisual
  }
  return undefined
}

/** 官方 `LegacyCatcher.cs:14-15,30`：接盘容器 `Anchor`/`Origin` 都是 `TopCentre`，且
 *  `OriginPosition = new Vector2(DrawWidth / 2, 16f)`——注释原文"stable sets the Y origin position
 *  of the catcher to 16px in order for the catching range and OD scaling to align with the top of
 *  the catcher's plate in the default skin"。**`16` 是纵向（Y）本地坐标，`DrawWidth/2` 才是横向**
 *  ——`OriginPosition` 的两个分量分别对应 X/Y，16 只出现在 Y 分量里，与 `DrawWidth` 无关。
 *  `DrawWidth`/`DrawHeight` 是接盘贴图**未经** `Scale = 0.5*0.7` 缩放前的原生尺寸（`AutoSizeAxes =
 *  Axes.Both` 由子 Sprite 的贴图尺寸撑开），Pixi 的 `anchor.y`（0..1 高度分数）对应的是
 *  `16 / nativeHeightPx`——**不是** `nativeWidthPx`（修复轮 1 的版本算错了轴，核实报告第 1 轮复核
 *  第 3 条：64×32 夹具算出 24.7%，官方应为 50%=16/32）。这个比例不随后续整体缩放（`transform.
 *  scale`/`catcherScale(CS)`）改变，直接用原生 `catcherTexture.height` 换算即可。**不封顶**：
 *  官方没有对 `OriginPosition` 做任何范围钳制，修复轮 1 加的 `Math.min(0.95, ...)` 没有出处，
 *  已按核实报告第 1 轮复核第 3 条去掉。 */
const CATCHER_ORIGIN_Y_STABLE_PX = 16

/** 抽成纯函数，供单测直接锁死"贴图从判定线上方 16px（原生像素）处向下悬挂"这条行为——不用整跑
 *  一遍云端端到端（接盘位置没有像 `sampleFruitPixel` 那样现成的像素判据，另起一条不值得，
 *  `anchorY` 本身就是这条修复的全部数值内容）。`Math.max(1, ...)` 只防除零，不是官方行为的一部分。 */
export function catcherOriginYFraction(nativeHeightPx: number): number {
  return CATCHER_ORIGIN_Y_STABLE_PX / Math.max(1, nativeHeightPx)
}

/** 39c 修复轮 3：接盘帧率——官方 `LegacySkinExtensions.getFrameLength`（`:227-240`，
 *  `applyConfigFrameRate=true`，`LegacyCatcherNew.cs:34`/`LegacyCatcherOld.cs:19` 都传了这个参数）：
 *  `[General] AnimationFramerate` 声明了正数时用 `1000/rate`ms 一帧；否则退回 `1000/帧数`ms
 *  一帧（把总时长摊成刚好 1 秒一圈，不是固定 60fps 的 `SIXTY_FRAME_TIME`——那个常量只在
 *  `applyConfigFrameRate=false` 的调用点生效，接盘不是这种调用点）。`AnimationFramerate` 没有专门
 *  的 `getConfig` 分支（`LegacySkinLayer.ts` 没有把它算进结构化字段），落的是既有的
 *  `general.config[key]` 原始字符串兜底路径，这里转数字。 */
export function catcherFrameLengthMs(frameCount: number, animationFramerateConfig: string | undefined): number {
  const configuredRate = animationFramerateConfig ? Number(animationFramerateConfig) : NaN
  if (Number.isFinite(configuredRate) && configuredRate > 0) return 1000 / configuredRate
  return 1000 / Math.max(1, frameCount)
}

/** 39c 修复轮 3：按谱面时间选当前应该显示第几帧——纯函数，seek 安全（与仓库其余"帧驱动状态"同一条
 *  纪律，见 `fallPositionY`/`bananaColour` 头注释）。**已知简化**：官方 `LegacyCatcherNew.
 *  LoadComplete`（`:41-49`）在每次接盘状态切换（idle→fail 等）时调用 `GotoFrame(0)`，把动画相位
 *  重新钉在切换那一刻；本仓没有"状态从哪一刻开始"这个锚点（`CatchRuleset` 只暴露当前状态，不暴露
 *  状态起始时刻），这里退化成"整个谱面时间轴上连续循环"，不在状态切换时重置相位——待机动画的帧
 *  数/帧率/是否循环都对，只有"这一帧具体是第几帧"在刚切换状态的瞬间可能与官方相位不同。比"没有
 *  动画、显示白条"是远为更小的偏差，已在报告 DEBTS 里如实记录，不是本票要解决的相位精确同步。 */
export function catcherFrameIndex(trackTimeMs: number, frameCount: number, frameLengthMs: number): number {
  if (frameCount <= 1) return 0
  const elapsedMs = Math.max(0, trackTimeMs)
  return Math.floor(elapsedMs / Math.max(1, frameLengthMs)) % frameCount
}

function rgbToPixiTint(rgb: { r: number; g: number; b: number }): number {
  return (rgb.r << 16) | (rgb.g << 8) | rgb.b
}

/** 48g：catch 物件问连击色带的两种序号（`CatchGameplayObject` 上已有的两个字段）。 */
export type CatchComboIndices = Pick<CatchObjectState, 'indexInBeatmap' | 'comboIndexWithOffsets'>

/** 果实 / 水滴的连击色（Argon 外观与导入贴图两条路径共用）。`SkinSource.getComboColour` 恒返回 `RgbColour`
 *  （`ComposedSkin` 各层都没有时落回 `DefaultSkin`），没有兜底表（51 R1 / T2-18）。
 *  48g：玩家层与内置层按 `IndexInBeatmap + 1`（`PalpableCatchHitObject.cs:51`，内置色板下逐个顶层物件轮换），谱面层按 `ComboIndexWithOffsets`（`LegacyBeatmapSkin.cs:89-90`）。 */
export function comboColourTint(combo: CatchComboIndices): number {
  return rgbToPixiTint(currentSkin.getComboColour(combo.indexInBeatmap + 1, combo.comboIndexWithOffsets))
}

/** 官方 `Catcher.DEFAULT_HYPER_DASH_COLOUR = Color4.Red`（`Catcher.cs:51`）——`HyperDash`/
 *  `HyperDashFruit` 皮肤配置都查不到时的回落色。 */
const DEFAULT_HYPER_DASH_TINT = 0xff0000

/** 皮肤 `[CatchTheBeat]` 段的 `HyperDash`/`HyperDashFruit` 两色——`legacySkinDecoder.ts` 已经把
 *  这两个键解成 `LegacySkinConfig.catchColours`（`:81-85`），经 `currentSkin.getConfig<RgbColour>`
 *  （`SkinSource` 通用配置查询通道，`ComposedSkin.getConfig` → 谱面层/用户层 `LegacySkinLayer.
 *  getConfig` → `DefaultSkin.getConfig`）取值——`LegacySkinLayer.getConfig` 的 `CatchSkinColour`
 *  三键分支（39c 修复轮 2 追加，team-lead 2026-09-23 授权）已经把这两个键接通；查不到时（当前
 *  皮肤没有 `.osk`、或 `.osk` 没有 `[CatchTheBeat]` 段，是真实缺失皮肤配置的正常情形，不是接线
 *  缺口）恒回落官方默认值，与官方行为一致——不会因为查不到就渲染出错误颜色。出处：`Catcher.
 *  cs:334-336`（接盘：`GetConfig<CatchSkinColour,Color4>(HyperDash) ?? Default`）、
 *  `LegacyCatchHitObjectPiece.cs:71-73`（果实光晕：`HyperDashFruit ?? HyperDash ?? Default`，
 *  两级回落，`HyperDashFruit` 缺省时先落到 `HyperDash` 而不是直接落到默认红）。 */
function resolveHyperDashColours(): { catcher: number; fruit: number } {
  const hyperDash = currentSkin.getConfig<RgbColour>('HyperDash')
  const hyperDashFruit = currentSkin.getConfig<RgbColour>('HyperDashFruit')
  const catcherColour = hyperDash ? rgbToPixiTint(hyperDash) : DEFAULT_HYPER_DASH_TINT
  const fruitColour = hyperDashFruit ? rgbToPixiTint(hyperDashFruit) : catcherColour
  return { catcher: catcherColour, fruit: fruitColour }
}

/** 官方 `CatcherTrailDisplay.cs:90`：`hyperDashAfterImages.Colour = skin.GetConfig(HyperDashAfterImage)
 *  ?.Value ?? hyperDashTrails.Colour`——两级回落：皮肤 `[CatchTheBeat] HyperDashAfterImage` 优先，
 *  查不到时落到"接盘/hyperdash 残影同一份颜色"（`resolveHyperDashColours().catcher`，它自己还会再
 *  落到官方默认红）。`HyperDashAfterImage` 键已经被 `src/skin/ini/legacySkinDecoder.ts` 解析进
 *  `catchColours.hyperDashAfterImage`、`LegacySkinLayer.ts` 的 `CATCH_COLOUR_CONFIG_KEYS` 已经接通
 *  `getConfig('HyperDashAfterImage')`——这里直接消费，不是新增接线。 */
function resolveHyperDashAfterImageColour(): number {
  const configured = currentSkin.getConfig<RgbColour>('HyperDashAfterImage')
  if (configured) return rgbToPixiTint(configured)
  return resolveHyperDashColours().catcher
}

// ---------------------------------------------------------------------
// 19b 号票：冲刺 / hyperdash 残影——`CatcherArea.cs:94-120`（生成时机）、`CatcherTrail.cs:32-66`
// （每种残影各自的变换）、`CatcherTrailDisplay.cs:136-147,86-92`（LastDashTrailTime 的扫描逻辑、颜色来源，只算
// dashing/hyperdashing 不含 afterimage）。三种残影共用同一个"接盘贴图/Argon 接盘节点在某个历史时刻的
// 快照"这一份数据结构（`CatcherTrailEntry`），生成时机与视觉变换是两件独立的事——本文件把两者都
// 实现成纯函数（可单测，不依赖 pixi），只有实际的 Sprite/Graphics 操作留在类里。
// ---------------------------------------------------------------------

/** 官方 `CatcherTrailAnimation` 枚举（`CatcherTrailAnimation.cs`）——本仓用字符串字面量代替数值
 *  枚举，语义逐字对应：Dashing→'dashing'、HyperDashing→'hyperdashing'、HyperDashAfterImage→'afterimage'。 */
export type CatcherTrailAnimationKind = 'dashing' | 'hyperdashing' | 'afterimage'

/** 官方 Catcher.cs:385-400 computePositionInStack（`:388` lenience_adjust、`:390` adjustedRadius、`:391` checkDistance、`:393` while、`:395-396` 两行抖动）。lenienceAdjust=10/64=0.15625（OBJECT_RADIUS=64，
 *  已在本文件别处定义为常量，复用它，不要重新硬编码 64）。displayRadiusPx 是落下物件的显示半径*2
 *  即显示宽度（调用方传 `kindDisplaySizeX(kind, CS)`，官方 `Catcher.cs:218` 的 `DisplaySize.X`）。existingPositions 是当前盘上所有
 *  条目的 {x,y} 局部坐标（不含本次要放的这个）。随机源用 Math.random()（官方 RNG 无种子、不可
 *  复现，见规则表——不要引入任何 seeded RNG）。返回最终 {x,y}。纯函数,但因为用了 Math.random()
 *  不是确定性纯函数——测试侧对这个函数的验证走"多次调用统计学分布/边界值"而不是精确等值断言，
 *  调用方在生产代码里正常调用即可。 */
export function computePositionInStack(
  existingPositions: readonly { x: number; y: number }[],
  candidateX: number,
  displayRadiusPx: number,
): { x: number; y: number } {
  const lenienceAdjust = 10 / OBJECT_RADIUS
  const adjustedRadius = displayRadiusPx * lenienceAdjust
  const checkDistanceSq = adjustedRadius * adjustedRadius
  let x = candidateX
  let y = 0
  let guard = 0
  while (existingPositions.some((p) => (p.x - x) ** 2 + (p.y - y) ** 2 < checkDistanceSq) && guard < 1000) {
    x += (Math.random() * 2 - 1) * adjustedRadius // RNG.NextSingle(-r,r)
    y -= Math.random() * 5 // RNG.NextSingle(0,5)，恒向上
    guard++
  }
  return { x, y }
}

/** 官方 IHasComboInformation.cs:85-101（`UpdateComboInformation`，PreProcess 时对**顶层**物件
 *  逐个回填"上一个物件"的 LastInCombo）+ CatchBeatmapProcessor.cs:55-56（PostProcess 里把顶层
 *  `obj.LastInCombo` 传播到 `obj.NestedHitObjects.LastOrDefault()`，即嵌套流的最后一个物件）——
 *  下一个物件 comboIndexWithOffsets 变化时,"上一个"物件是 LastInCombo，这是本仓对"顶层回填+嵌套传播"
 *  两步官方机制的等价推导（数组已经是嵌套展平后的流，比较相邻 comboIndexWithOffsets 等价于两步机制的
 *  合成效果）。
 *  2026-09-30 订正（19d 续作）：**数组最后一个物件不是恒定 false**——`BananaShower.cs:14`
 *  `public override bool LastInCombo => true;` 是无条件覆盖（get-only，不看 PreProcess 回填的
 *  backing field），谱面以 banana shower 收尾时，PostProcess 传播条件 `obj.LastInCombo` 恒真，
 *  于是 shower 里最后一个嵌套 Banana 的 LastInCombo 恒为 true——不依赖"是否存在下一个顶层物件"。
 *  Fruit/JuiceStream 都没有这个覆盖（逐字确认过 Droplet.cs/TinyDroplet.cs/Fruit.cs/JuiceStream.cs
 *  均未覆写 `LastInCombo`），所以"全谱面最后一个物件永远不会 LastInCombo"这条规则**只对
 *  fruit/droplet/tinyDroplet 成立，对 banana 不成立**。 */
export function isLastInCombo(objects: readonly CatchObjectState[], index: number): boolean {
  const next = objects[index + 1]
  const current = objects[index]!
  if (!next) return current.kind === 'banana'
  // 39e（D378）：香蕉雨永不开新连击，连续两个香蕉雨共享同一个 comboIndexWithOffsets；`BananaShower.LastInCombo` 恒真，
  // PostProcess 把它传给嵌套流的末位（上面的订正），所以下一个 banana 属于另一个顶层物件时，当前这个就是末位。
  if (current.kind === 'banana' && next.indexInBeatmap !== current.indexInBeatmap) return true
  // 48g：分组看 `ComboIndexWithOffsets`（每开新连击至少加 1），不看玩家层 / 内置层的颜色序号 `indexInBeatmap + 1`（那个逐个顶层物件都变）。
  return next.comboIndexWithOffsets !== current.comboIndexWithOffsets
}

/** Banana 恒炸开；其余按这次判定是不是命中。官方 CatchJudgement.cs:18 + CatchBananaJudgement.cs:13。 */
export function shouldExplodeOnClear(kind: CatchObjectState['kind'], isHit: boolean): boolean {
  return kind === 'banana' ? true : isHit
}

/** 官方 Catcher.cs:474-477 Drop 分支：`d.MoveToY(d.Y + 75, 750, Easing.InSine); d.FadeOut(750);`。返回这一刻相对起点的 Y 偏移（正值向下）。
 *  elapsedMs>=750 时钉在 75（动画结束定格,供防御性调用；调用方应在 elapsedMs>=750 时整体移除条目）。 */
export function dropOffsetY(elapsedMs: number): number {
  const t = Math.min(1, Math.max(0, elapsedMs / 750))
  return 75 * applyEasing(Easing.InSine, t)
}

/** Drop 与 Explode 共用：FadeOut(750ms)（`Catcher.cs:476` 与 `:483`），官方没传 easing 参数=线性。 */
export function clearFadeAlpha(elapsedMs: number): number {
  // 2026-09-30 订正（19d 续作）：补下限夹取，并**改为对 `elapsedMs<0` 返回 0**（`1 - elapsed/750`
  // 在 elapsed<0 时是 >1，例如 -750 会算出 2）。
  //
  // ⚠️ 上一版注释说「底部的负数分支生产上不可达，夹取只是消除防御性写法的不一致」——**那是错的**，
  // 已作废。19d 续作（核实方 §4.1/§4.2）确认：向后 seek 会让 `trackTimeMs` 落回某个已存在条目的
  // `startTimeMs` 之前，`elapsed` 因此可以为负，清盘分支（`:1354`/`:1360`）确实会走到这里。
  // 修复 2 现在在第 3 步就把 `elapsed<0` 的掉落条目整体移除，所以**渲染路径**只会用 `elapsed>=0`
  // 调用本函数——但这是修复 2 提供的保证，**不是本函数自身能保证的性质**，下限夹取因此是防御性的
  // （与 `dropOffsetY`/`explodeOffsetY`/`explodeOffsetX`/`hitLightingAlpha` 的兄弟写法一致）。
  return Math.min(1, Math.max(0, 1 - elapsedMs / 750))
}

/** 官方 Catcher.cs:481（Explode 分支的 `MoveToY`）的 Y 分量：前 250ms OutSine 从 0 到 -50，随后 500ms InSine 从
 *  -50 回到 +50（一共 750ms）。 */
export function explodeOffsetY(elapsedMs: number): number {
  if (elapsedMs <= 250) {
    const t = Math.min(1, Math.max(0, elapsedMs / 250))
    return -50 * applyEasing(Easing.OutSine, t)
  }
  const t2 = Math.min(1, Math.max(0, (elapsedMs - 250) / 500))
  return -50 + 100 * applyEasing(Easing.InSine, t2)
}

/** 官方 Catcher.cs:480-482（Explode 分支）的 X 分量：`originalX = droppedObjectTarget.ToSpaceOfOtherDrawable(d.DrawPosition, caughtObjectContainer).X * caughtObjectContainer.Scale.X`，
 *  `MoveToX(x + originalX * 6, 1000)` 无 easing = 线性。`caughtObjectContainer` 在接盘里、自己的 `Scale = 1 / 接盘缩放`（`:357`），所以盘上物件在它里面的坐标
 *  就是相对接盘中心的世界偏移（本仓的 `localOffsetX`），而 `originalX` 还要再乘一次它的 `Scale.X` = 1 / 2S（接盘缩放 = 2S，`:495`）。
 *  #123：此前漏了这个 1 / 2S（CS 4 时甩出距离多 14%）。 */
export function explodeOffsetX(elapsedMs: number, localOffsetX: number, circleSize: number): number {
  const t = Math.min(1, Math.max(0, elapsedMs / 1000))
  return ((localOffsetX / catcherScale(circleSize)) * 6) * t
}

// ===========================================================================
// 打击发光（hit lighting）—— 19e 号票：目标由 Default 改为 **Argon**（`ArgonHitExplosion.cs`）
// ===========================================================================
// 目标裁定（19e 票面「范围订正」，leader 2026-10-05）：spec 309/473（Q8/Q24）定内置外观对齐 Argon；
// `CatchArgonSkinTransformer.cs:24-25` 对 `CatchSkinComponents.HitExplosion` 返回 `ArgonHitExplosion`。
// 19d 原按 `DefaultHitExplosion`（Triangles）实现，属无决定记录的继承，已改。下面所有官方行号均指
// `pinned-b11b274d`（osu）/ `pinned-framework-2026.629.0`（framework），`git show` 亲验。
//
// 官方规则表（Argon）：
//   - 盒：`Size = 20`，`Anchor/Origin = BottomCentre`（`ArgonHitExplosion.cs:30-32`），底边贴接盘顶线
//     （`Catcher.cs:161-165`：`hitExplosionContainer` `TopCentre`→`BottomCentre`）⇒ 盒心在接盘线上方 10 本地单位。
//   - `tallExplosion`：`Width = 0.1`（相对）⇒ 2×20 本地单位，`Masking`，内部 Box `Alpha = 0`（`:40-53`）；
//     `EdgeEffect` Glow，颜色 = 物件色（满不透明），`Roundness = 15`、`Radius = 15`、`Hollow = false`（`:71-78`）。
//   - `largeFaint`：20×20，`Masking`，内部 Box `Alpha = 0`（`:54-66`）；Glow，颜色
//     `Interpolation.ValueAt(0.2f, 物件色, White)`（分量线性插值、不过 gamma，`Interpolation.cs:258-278`），
//     `Radius = 50`、`Roundness = 0`（默认）、`Hollow = false`（`:80-86`）。
//   - 两层都只有 Glow 被画出来（容器内容 alpha 为 0）。Glow **强制加法混合**：framework
//     `CompositeDrawable.DrawNode.cs:142` `SetBlend(Glow ? Additive : Mixture)`，与容器自身 `Blending` 无关；
//     Additive = `SrcAlpha, One`（`BlendingParameters.cs:83-91`）。
//   - Glow 的 alpha 场：`DrawNode.cs:118-164` + `sh_Masking.h:15-129`，见 `edgeGlowFactor`。距离在遮罩容器
//     **自己的、缩放前的本地空间**里量（`DrawNode.cs:97` `ToMaskingSpace = DrawInfo.MatrixInverse`）⇒ 容器的
//     `Scale` 只是把整张场拉伸——渲染端用一张预烘纹理按 (sx, sy) 拉伸即与官方等价。
//   - 包络：`this.FadeOutFromOne(400)`（`:98`，`Easing.None` 线性）⇒ **无淡入**，`alpha = 1 − t/400`。
//   - 竖条：非 Droplet（`TinyDroplet : Droplet`，Banana 不是）时
//     `tallExplosion.ScaleTo((1.1, 20·s), 200, OutQuint).Then().ScaleTo((1.1, 1), 600, In)`，
//     `s = clamp(ComboAtJudgement / 200, 0.35, 1.125)`（`:100-108`）。`OutQuint` = `--t·t⁴ + 1`、`In` = `t²`
//     （`DefaultEasingFunction.cs:84-85`、`:46-48`）。
//   - 缩放链：`Scale = entry.HitObject.Scale` = S（`:93`）；其祖先 `hitExplosionContainer` 是 `Catcher` 的子节点，
//     `Catcher.Scale = calculateScale = 2S`（`Catcher.cs:318`、`:495`），且**不**像 `caughtObjectContainer` 那样
//     被 `1/Scale.X` 抵消（`:357`，也只有后者被 proxy，`:178`）⇒ 1 本地单位 = S·2S 谱面单位。
//   - 横向：`X = entry.Position`（`:92`）落在接盘缩放空间里 ⇒ 实际谱面偏移 = Position·2S（仅 CS5 时等于 ×1）。

/** 打击发光的视觉存活窗口（ms）：elapsed ∈ [0, 400) 时可见。
 *
 *  出处链（19e，leader 补充 1，亲验）：官方 `HitExplosion.cs:51` `LifetimeEnd =
 *  skinnableExplosion.Drawable.LatestTransformEndTime`；framework `Transformable.cs:59-79` 的
 *  `LatestTransformEndTime` 只统计该 drawable **自己**的 transform（不含子节点），取 `EndTime + 1`。
 *  Argon 自己的 transform 只有 `FadeOutFromOne(400)`（`ArgonHitExplosion.cs:98`）⇒ 寿命 401ms；
 *  `tallExplosion` 的 200+600 缩放链挂在子节点上，**不延长寿命**——t=400 时父级 alpha 已为 0，竖条的
 *  后半段（回落）从未被画出来。可见窗口因此是 [0, 400)（t=400 时 alpha 恰为 0）。
 *  （旧值 450 的来源同理：Default 自己的 transform 是 `FadeInFromZero(50).Then().FadeOut(400)`，
 *  末端 450——`largeFaint` 的 `FadeOut(800)` 挂在子节点上，同样不计入。）
 *  **选定 400（可见性），不取 401（寿命）**——19e 明确钉住：官方 drawable 活到 `start + 401`
 *  （`LifetimeEntryManager.cs:364`，`startTime >= LifetimeEnd` 即死），但 [400, 401) 这 1ms 里 alpha 恒 0、
 *  不可见。两者的差别**只有**测试钩子 `__owCatchPlate` 的条数能看到（以及本类在 400 处提前 1ms 归还池化
 *  视觉），画面无差。采样时刻请离开 `start + 400 ± 1` 这条刀刃（19d spec 已移到 3450）。
 *  19d 续作（核实方 §4.1）：窗口到期**不移除条目**（官方 `HitExplosionContainer.RemoveRewoundEntry => true`
 *  允许向后 seek 后重新物化），只停画；渲染段与 `__owCatchPlate` 钩子按本常量同源门控。 */
export const HIT_LIGHTING_WINDOW_MS = 400

/** Argon 打击发光的时间包络：`FadeOutFromOne(400)`（`ArgonHitExplosion.cs:98`）——判定瞬间 alpha=1，
 *  线性降到 400ms 时的 0；**没有淡入**（Default 的 `FadeInFromZero(50)` 已随目标改换作废）。
 *  两层的 Glow 颜色 alpha 都是 1（`:71-86` 无 `.Opacity`），所以**可见 alpha 就等于本包络，没有额外因子**
 *  （19e 删除了 Default 时代的 `HIT_LIGHTING_PEAK_ALPHA = 0.3`，其出处 `DefaultHitExplosion.cs:107`
 *  对 Argon 不成立；钉定改由单测断言「两层 sprite alpha = 1、容器 alpha = 本包络」承担）。 */
export function hitLightingAlpha(elapsedMs: number): number {
  if (elapsedMs < 0) return 0
  return Math.max(0, 1 - elapsedMs / HIT_LIGHTING_WINDOW_MS)
}

/** Argon 盒的本地尺寸（`ArgonHitExplosion.cs:30`）。 */
export const ARGON_EXPLOSION_SIZE = 20

/** 打击发光 1 个本地单位 = 多少画布像素：`S`（explosion 自身 Scale，`ArgonHitExplosion.cs:93`）×
 *  `2S`（`Catcher.Scale`，`Catcher.cs:318/:495`，本仓 `catcherScale`）× `transform.scale`（px/谱面单位）。
 *  19e 订正 1：旧推导只乘了 S，漏了接盘的 2S（两式仅在 CS5 重合）。 */
export function hitLightingPxPerLocalUnit(circleSize: number, transformScale: number): number {
  return csScaleNoFudge(circleSize) * catcherScale(circleSize) * transformScale
}

/** `clamp(ComboAtJudgement / 200f, 0.35f, 1.125f)`（`ArgonHitExplosion.cs:102`）。 */
export function argonComboScale(comboAtJudgement: number): number {
  return Math.min(1.125, Math.max(0.35, comboAtJudgement / 200))
}

/** `tallExplosion` 的 (sx, sy)（`ArgonHitExplosion.cs:100-108`）。`animates=false`（Droplet/TinyDroplet）时恒 (1,1)。
 *  0–200ms：`ScaleTo((1.1, 20·s), 200, OutQuint)`，起点 (1,1)；200–800ms：`ScaleTo((1.1, 1), 600, In)`。 */
export function argonTallScale(elapsedMs: number, comboAtJudgement: number, animates: boolean): { x: number; y: number } {
  if (!animates || elapsedMs <= 0) return { x: 1, y: 1 }
  const peakY = 20 * argonComboScale(comboAtJudgement)
  if (elapsedMs <= 200) {
    const q = applyEasing(Easing.OutQuint, elapsedMs / 200)
    return { x: 1 + 0.1 * q, y: 1 + (peakY - 1) * q }
  }
  const q = applyEasing(Easing.In, Math.min(1, (elapsedMs - 200) / 600))
  return { x: 1.1, y: peakY + (1 - peakY) * q }
}

/** `largeFaint` 的 Glow 颜色：`Interpolation.ValueAt(0.2f, 物件色, White)`——逐分量线性插值
 *  （`Interpolation.cs:258-278`，不过 gamma）。输入/输出为 0xRRGGBB。 */
export function argonLargeFaintColour(accent: number): number {
  const lerp = (c: number) => Math.round(c + (255 - c) * 0.2)
  return (lerp((accent >> 16) & 0xff) << 16) | (lerp((accent >> 8) & 0xff) << 8) | lerp(accent & 0xff)
}

/** Argon 两层的 Glow 参数（盒 W×H、容器圆角、Radius、Roundness），本地单位。容器是普通 `Container`
 *  （非 `CircularContainer`），圆角默认 0。 */
export const ARGON_TALL_GLOW = { boxW: 2, boxH: 20, cornerRadius: 0, radius: 15, roundness: 15 } as const
export const ARGON_LARGE_FAINT_GLOW = { boxW: 20, boxH: 20, cornerRadius: 0, radius: 50, roundness: 0 } as const

/** 纹理分辨率：largeFaint 是 120×120 本地单位的场（CS4 下约 117px），129² 足够；tall 横向窄、
 *  纵向会被拉到 20×1.125 倍（CS4 下约 945px），纵向给 513 纹素，双线性插值下平滑场无可见台阶。
 *  **取奇数**：保证正中那个纹素的中心恰在 (0, 0)——tall 系数为 1 的核心只有 0.28×0.77 本地单位，偶数尺寸
 *  时没有纹素中心落进去，峰值会被烘成 251 而不是 255（单测 D9 抓到过）。
 *  ⚠️ 已知局限：高视口或低 CS 下 1 纹素对应的屏幕像素变多，竖条纵向尤甚（CS4、combo≥225 时约 1.8px/纹素），
 *  平滑场在双线性插值下仍无台阶，但细节分辨率随之下降。 */
const HIT_LIGHTING_TEX = { tall: { w: 65, h: 513 }, faint: { w: 129, h: 129 } } as const

function createHitLightingTextures(): { tall: Texture; faint: Texture } {
  const make = (glow: typeof ARGON_TALL_GLOW | typeof ARGON_LARGE_FAINT_GLOW, w: number, h: number) =>
    new Texture({ source: new BufferImageSource({ resource: bakeGlowAlpha(glow, w, h), width: w, height: h, alphaMode: 'premultiplied-alpha' }) })
  return {
    tall: make(ARGON_TALL_GLOW, HIT_LIGHTING_TEX.tall.w, HIT_LIGHTING_TEX.tall.h),
    faint: make(ARGON_LARGE_FAINT_GLOW, HIT_LIGHTING_TEX.faint.w, HIT_LIGHTING_TEX.faint.h),
  }
}

/** 两层的可见半宽 / 半高（本地单位），模块加载时算一次。 */
const ARGON_TALL_HALF = { x: edgeGlowExtent(ARGON_TALL_GLOW, 'x'), y: edgeGlowExtent(ARGON_TALL_GLOW, 'y') }
const ARGON_FAINT_HALF = { x: edgeGlowExtent(ARGON_LARGE_FAINT_GLOW, 'x'), y: edgeGlowExtent(ARGON_LARGE_FAINT_GLOW, 'y') }

/** 一条打击发光在某一时刻的全部渲染量——渲染段与测试钩子 `__owCatchPlate` **共用**这一个纯函数
 *  （钩子回报的就是代码实际用来画的数）。是 (elapsed, combo, CS, 接盘 X, transform) 的纯函数，对应官方
 *  `BeginAbsoluteSequence(LifetimeStart)` 下的绝对时间 transform——不是逐帧累加的 tween，暂停 seek 到任意
 *  时刻读到的都是该时刻的值。
 *    - `pxPerUnit` = S·2S·transform.scale（`hitLightingPxPerLocalUnit`）；
 *    - 盒心：x = 接盘 X + localOffsetX·2S（`X = entry.Position` 位于接盘缩放空间），
 *      y = 接盘线 − 10·S·2S（盒高 20、BottomCentre 贴接盘顶），再 `toCanvas`；
 *    - `alpha` = 时间包络（两层颜色 alpha 为 1，无额外因子）；
 *    - 两层 sprite 的像素尺寸 = 2·可见半宽/半高·pxPerUnit（tall 再乘 (sx, sy)）。 */
export function hitLightingGeometry(
  entry: { readonly startTimeMs: number; readonly localOffsetX: number; readonly comboAtJudgement: number; readonly tallAnimated: boolean },
  catcherX: number,
  circleSize: number,
  transform: { originX: number; originY: number; scale: number },
  trackTimeMs: number,
): {
  pxPerUnit: number
  centreX: number
  centreY: number
  alpha: number
  tallScaleX: number
  tallScaleY: number
  tallWidthPx: number
  tallHeightPx: number
  faintWidthPx: number
  faintHeightPx: number
} {
  const elapsed = trackTimeMs - entry.startTimeMs
  const s = csScaleNoFudge(circleSize)
  const twoS = catcherScale(circleSize)
  const pxPerUnit = hitLightingPxPerLocalUnit(circleSize, transform.scale)
  const centre = toCanvas(transform, catcherX + entry.localOffsetX * twoS, CATCHER_LINE_Y - (ARGON_EXPLOSION_SIZE / 2) * s * twoS)
  const tall = argonTallScale(elapsed, entry.comboAtJudgement, entry.tallAnimated)
  return {
    pxPerUnit,
    centreX: centre.x,
    centreY: centre.y,
    alpha: hitLightingAlpha(elapsed),
    tallScaleX: tall.x,
    tallScaleY: tall.y,
    tallWidthPx: 2 * ARGON_TALL_HALF.x * tall.x * pxPerUnit,
    tallHeightPx: 2 * ARGON_TALL_HALF.y * tall.y * pxPerUnit,
    faintWidthPx: 2 * ARGON_FAINT_HALF.x * pxPerUnit,
    faintHeightPx: 2 * ARGON_FAINT_HALF.y * pxPerUnit,
  }
}

/** 19e（DEBTS D38）：把条目按 `startTimeMs` 升序**稳定**插入（相等时排在已有同值条目之后）——
 *  `hitLightingEntries` 的不变式，渲染段的二分（`hitLightingWindowStart`）与第 3 步的"后缀弹出"都依赖它。
 *
 *  `startTimeMs` 取创建条目时的 `o.judgedAtMs`，即 `CatchRuleset.judge()` 写下的检测时刻 `trackTimeMs`
 *  （334 号票起逐位等于判定栈键；此前取 `o.time + (trackTimeMs − o.time)`，同一次 `advance()` 里的几条会差一个 ulp 而倒序）。
 *  条目按 `objects`（时间升序）的顺序创建，判定也按这个顺序随 `advance()` 的时刻不减地发生，`seekTo()` 在重新推进之前先撤销键大于目标的判定，
 *  所以按当前的 ruleset，新条目的 `startTimeMs` 不小于数组末尾，常见情形直接 `push`。
 *  这里仍做有序插入，是让有序这条不变式只由本函数保证，不依赖 `CatchRuleset` 的判定顺序。乱序时把尾部右移一格——
 *  逐元素赋值而非 `splice`，不分配新数组。 */
export function insertByStartTime<T extends { readonly startTimeMs: number }>(sorted: T[], item: T): void {
  let lo = 0
  let hi = sorted.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (sorted[mid]!.startTimeMs <= item.startTimeMs) lo = mid + 1
    else hi = mid
  }
  sorted.push(item)
  for (let i = sorted.length - 1; i > lo; i--) sorted[i] = sorted[i - 1]!
  sorted[lo] = item
}

/** 19e（DEBTS D38）：在按 `startTimeMs` 升序的数组里，二分找第一个 `trackTimeMs − startTimeMs <
 *  HIT_LIGHTING_WINDOW_MS` 的下标（即视觉窗口的下界）。谓词**逐字沿用**旧渲染段的
 *  `elapsed >= HIT_LIGHTING_WINDOW_MS` 写法（先算 `elapsed` 再比较），而不是改写成
 *  `startTimeMs > trackTimeMs − 450`——两者在浮点下并不等价，改写会在边界上与旧实现差一条。
 *  单调性：`startTimeMs` 升序 ⇒ `fl(trackTimeMs − startTimeMs)` 不增（舍入是单调的）⇒ 谓词沿
 *  数组是"先假后真"，二分成立。调用方从返回下标起向后扫，遇到 `elapsed < 0` 即可停。 */
export function hitLightingWindowStart<T extends { readonly startTimeMs: number }>(sorted: readonly T[], trackTimeMs: number): number {
  let lo = 0
  let hi = sorted.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (trackTimeMs - sorted[mid]!.startTimeMs >= HIT_LIGHTING_WINDOW_MS) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** 官方 `CatcherTrailEntry`（`CatcherTrailEntry.cs`）——一次残影生成时刻的快照：生成时刻、接盘 X、
 *  朝向（取代官方的 `Vector2 Scale`——本仓的镜像用独立的 `direction` 字段 + 渲染时统一乘接盘缩放，
 *  见 `updateTrailVisual`，不在快照里存整个缩放向量）、接盘动画态（用于选贴图）、残影种类。 */
export interface CatcherTrailEntry {
  readonly spawnTimeMs: number
  readonly x: number
  readonly direction: 1 | -1
  readonly state: CatcherAnimationState
  readonly animation: CatcherTrailAnimationKind
  /** #158：官方 `CatcherTrailEntry.Scale` 不是接盘 `BodyScale` 的那一种（Rotten Fruits 的 Fail 残影，`CatchModRottenFruits.cs:65-68`）：
   *  取代 `catcherScale(CS)` 的缩放量值；不写就是接盘本来的缩放。 */
  readonly bodyScale?: number
}

/** `CatcherArea.cs:113` `const double trail_generation_interval = 16`。 */
export const DASH_TRAIL_GENERATION_INTERVAL_MS = 16
/** `CatcherTrail.cs:55` `FadeOut(800, Easing.OutQuint)`——dashing/hyperdashing 残影的淡出时长。 */
export const DASH_TRAIL_FADE_DURATION_MS = 800
/** `CatcherTrail.cs:55` `FadeTo(0.4f)`——瞬间跳到这个初始透明度，再开始淡出。 */
export const DASH_TRAIL_INITIAL_ALPHA = 0.4
/** `CatcherTrail.cs:59-61`——afterimage 的位移/缩放/淡出共用同一个 1200ms 时长。 */
export const HYPER_DASH_AFTERIMAGE_DURATION_MS = 1200
/** `CatcherTrail.cs:59` `MoveToOffset(new Vector2(0, -10), 1200, Easing.In)`——向上（osu!px，Y 减小=向上）漂移 10px。 */
export const HYPER_DASH_AFTERIMAGE_OFFSET_Y = -10
/** `CatcherTrail.cs:60` `ScaleTo(Scale * 0.95f)`——瞬间跳到的起始缩放系数。 */
export const HYPER_DASH_AFTERIMAGE_SCALE_START = 0.95
/** `CatcherTrail.cs:60`（19b 修复轮 2 订正行号）：`ScaleTo(Scale * 0.95f).ScaleTo(Scale * 1.2f, 1200,
 *  Easing.In)`——C# 链式调用里，`ScaleTo` 的实参在**调用时立即求值**（`TransformSequenceExtensions.cs`
 *  的 `newScale` 是即时求值的表达式，不是"目标状态"的符号引用），而第一个 `ScaleTo(Scale*0.95f)`
 *  是**零时长**变换——`Transformable.cs:414-415`：`EndTime<=Time.Current` 时立即应用（`AddTransform`
 *  同步把 `Scale` 写成 0.95 倍）。所以第二个 `ScaleTo` 调用时，此刻的 `Scale` 已经是 0.95 倍，
 *  实参 `Scale*1.2f` 算出来是 `(原始 Scale*0.95)*1.2 = 原始 Scale*1.14`——不是原始 Scale 的 1.2
 *  倍。核实方读 framework 源码复核成立（19b 修复轮 2，见 `.tmp/19b-verify-r1.md` 第 3 节）。 */
export const HYPER_DASH_AFTERIMAGE_SCALE_END = 0.95 * 1.2

/** 一条残影条目的总寿命（ms）——超过这个时长应该从存活列表里剪掉。 */
export function trailDurationMs(animation: CatcherTrailAnimationKind): number {
  return animation === 'afterimage' ? HYPER_DASH_AFTERIMAGE_DURATION_MS : DASH_TRAIL_FADE_DURATION_MS
}

/** 官方 `CatcherTrailDisplay.getLastDashTrailTime()`（`:136-147`，19b 修复轮 3 订正行号）——只扫 dashing/hyperdashing 两类
 *  （不含 afterimage，官方原文只遍历 `dashTrails`/`hyperDashTrails` 两个容器），取其中最大的
 *  生成时刻；没有任何存活条目时返回 `-Infinity`（官方 `double.NegativeInfinity`）。 */
export function lastDashTrailSpawnMs(entries: readonly CatcherTrailEntry[]): number {
  let max = -Infinity
  for (const e of entries) {
    if (e.animation === 'dashing' || e.animation === 'hyperdashing') max = Math.max(max, e.spawnTimeMs)
  }
  return max
}

/** 官方 `CatcherArea.UpdateAfterChildren()`（`:94-120`，19b 修复轮 3 订正行号）——本帧应该新生成哪些残影条目（0 条、1 条
 *  或 2 条：afterimage 边缘触发与 dashing/hyperdashing 间隔触发互不排斥，同一帧可能都命中）。
 *
 *  `isRewind`：官方 `(Clock as IGameplayClock)?.IsRewinding == true` 分支只把 `lastHyperDashState`
 *  置 `true` 后直接 `return`，不生成任何条目（注释原文：设 true 是为了防止之后又变回非倒放时产生
 *  假阳性的 afterimage）。本仓没有连续回放倒放，调用方用"这一帧 `trackTimeMs` 比上一次处理的更早"
 *  （发生了向后 seek）近似这个条件——镜像官方语义，只是触发信号不同。为 true 时本函数直接返回空
 *  数组，调用方仍然要照常把 `lastHyperDashState` 更新成 `isHyperDashing`（本函数不负责这一步）。 */
export function computeTrailSpawns(params: {
  aliveEntries: readonly CatcherTrailEntry[]
  trackTimeMs: number
  isRewind: boolean
  wasHyperDashing: boolean
  isDashing: boolean
  isHyperDashing: boolean
  x: number
  direction: 1 | -1
  state: CatcherAnimationState
}): CatcherTrailEntry[] {
  const { aliveEntries, trackTimeMs, isRewind, wasHyperDashing, isDashing, isHyperDashing, x, direction, state } = params
  if (isRewind) return []

  const spawned: CatcherTrailEntry[] = []

  // `CatcherArea.cs:108-109`：`if (!lastHyperDashState && Catcher.HyperDashing) displayCatcherTrail(HyperDashAfterImage)`
  if (!wasHyperDashing && isHyperDashing) {
    spawned.push({ spawnTimeMs: trackTimeMs, x, direction, state, animation: 'afterimage' })
  }

  // `CatcherArea.cs:111-116`：`if (Catcher.Dashing || Catcher.HyperDashing)` 且距上次生成 ≥16ms——
  // 不看是否真的在移动（`Catcher.Dashing` 只是 Dash 键原始按下状态）。
  if (isDashing || isHyperDashing) {
    const last = lastDashTrailSpawnMs(aliveEntries)
    if (trackTimeMs - last >= DASH_TRAIL_GENERATION_INTERVAL_MS) {
      spawned.push({ spawnTimeMs: trackTimeMs, x, direction, state, animation: isHyperDashing ? 'hyperdashing' : 'dashing' })
    }
  }

  return spawned
}

/** 官方 `CatcherTrail.cs:53-55`：`FadeTo(0.4f).FadeOut(800, Easing.OutQuint)`——瞬间跳到 0.4，
 *  再用 OutQuint 缓动在 800ms 内淡出到 0。`elapsedMs<=0` 返回初始值（还没开始淡出），`>=800` 返回 0
 *  （已经淡出完毕，调用方此时应该已经把这条条目从存活列表里剪掉，这里只是防御性兜底）。 */
export function trailAlpha(elapsedMs: number): number {
  if (elapsedMs <= 0) return DASH_TRAIL_INITIAL_ALPHA
  if (elapsedMs >= DASH_TRAIL_FADE_DURATION_MS) return 0
  return DASH_TRAIL_INITIAL_ALPHA * (1 - applyEasing(Easing.OutQuint, elapsedMs / DASH_TRAIL_FADE_DURATION_MS))
}

/** 官方 `CatcherTrail.cs:61`：`FadeOut(1200)`——不带 easing 参数，等价 `Easing.None`（线性）。
 *  从默认 Alpha=1 线性淡出到 0。 */
export function afterImageAlpha(elapsedMs: number): number {
  const t = Math.min(1, Math.max(0, elapsedMs / HYPER_DASH_AFTERIMAGE_DURATION_MS))
  return 1 - t
}

/** 官方 `CatcherTrail.cs:59`：`MoveToOffset(new Vector2(0, -10), 1200, Easing.In)`——`Easing.In`
 *  对应 `storyboard/easing.ts` `EASING_FUNCTIONS` 数组下标 2（与 `InQuad` 同一实现，官方枚举声明
 *  顺序）。返回值是这一刻相对生成位置的 Y 偏移（osu!px，负值=向上）。 */
export function afterImageOffsetY(elapsedMs: number): number {
  const t = Math.min(1, Math.max(0, elapsedMs / HYPER_DASH_AFTERIMAGE_DURATION_MS))
  // `t===0`（含 elapsed<=0）时官方 `Interpolation.ValueAt` 短路返回起点 0——直接返回 `0`，不让
  // `-10 * 0` 产出 `-0`（`Object.is`/`assert.strictEqual` 区分 +0 与 -0）。
  if (t === 0) return 0
  return HYPER_DASH_AFTERIMAGE_OFFSET_Y * applyEasing(Easing.In, t)
}

/** 官方 `CatcherTrail.cs:60`：`ScaleTo(Scale * 0.95f).ScaleTo(Scale * 1.2f, 1200, Easing.In)`——
 *  瞬间跳到 0.95 倍，再用 `Easing.In`（下标 2）在 1200ms 内插值到 1.2 倍。返回值是相对"接盘当前
 *  应有缩放"的倍数（调用方把它乘进已经算好的 `displayScale`）。 */
export function afterImageScaleMultiplier(elapsedMs: number): number {
  const t = Math.min(1, Math.max(0, elapsedMs / HYPER_DASH_AFTERIMAGE_DURATION_MS))
  const eased = applyEasing(Easing.In, t)
  return HYPER_DASH_AFTERIMAGE_SCALE_START + (HYPER_DASH_AFTERIMAGE_SCALE_END - HYPER_DASH_AFTERIMAGE_SCALE_START) * eased
}

/** 官方 `Banana.cs:33-48`（`IHasComboInformation.GetComboColour` 被 `Banana` **覆盖**，注释原文
 *  "override any external colour changes with banananana"）：香蕉的配色与谱面/皮肤连击色数组
 *  无关，固定在三个黄橙色之间按 `StatelessRNG.NextInt(3, RandomSeed)` 选一个——`.scratch/rebuild/
 *  drafts/03-catch.md:266-269` 同样写明"不应让谱面自带连击色影响到香蕉的取色路径"。这三色是
 *  `Color4(255,240,0)`/`Color4(255,192,0)`/`Color4(214,221,28)`（`:38-46`）。
 *  **39c 修复轮 2：已接上真实 `StatelessRNG`**——`RandomSeed`（`CatchHitObject.cs:147`）就是
 *  `(int)StartTime`，本仓 `CatchGameplayObject.time` 就是同一个量（谱面时间，ms），不需要额外
 *  移植一条种子分配流水线，之前"超出范围"的判断是判断错了。`series` 参数用默认值 0
 *  （`Banana.cs:38` 的调用没传 `series`）。 */
export const BANANA_COLOURS = [0xfff000, 0xffc000, 0xd6dd1c] as const

function bananaColour(timeMs: number): number {
  const idx = nextInt(BANANA_COLOURS.length, Math.trunc(timeMs))
  return BANANA_COLOURS[idx]!
}

/** 贴图路径（皮肤提供了 `fruit-pear`/`fruit-drop`）的 tint——官方
 *  `LegacyCatchHitObjectPiece.accentColour.BindValueChanged`（`:75-77`）把 fruit/droplet 的
 *  贴图 Sprite 按 `AccentColour`（= 连击色，`DrawableHitObject.UpdateComboColour`）染色。
 *  **banana 不走这条路径**——见 `bananaColour` 头注释，`Banana.GetComboColour` 覆盖了连击色本身，
 *  `accentColour` 绑定拿到的已经是被覆盖后的香蕉固定色，不是谱面连击色。`timeMs` 只有
 *  `kind==='banana'` 时才被使用（`RandomSeed`），其余 kind 走连击色分支不需要它。`combo` 是物件的两种连击序号（48g，见 `comboColourTint`）。 */
export function texturedKindColour(kind: CatchObjectState['kind'], combo: CatchComboIndices, timeMs: number, accentTint: number | null = null): number {
  // 19f-a（D65）：旧版的 `judged`/`isMiss` 两个参数只服务于漏接灰 0x555555，灰色删除后分支同值，参数一并删除。
  // 22l：开 Synesthesia 时 ruleset 载入谱面算好的强调色（果实的时值色、水滴与小水滴的 LightGreen）顶替连击色——官方 SY 每帧把 `AccentColour` 覆盖成它
  // （`CatchModSynesthesia.cs:52-57`）；香蕉不染，`accentTint` 为 null，走下面它自己的取色（`:40`）。
  if (accentTint !== null) return accentTint
  if (kind === 'banana') return bananaColour(timeMs)
  return comboColourTint(combo)
}

/** 官方 `CatchHitObject.OBJECT_RADIUS = 64`（`CatchHitObject.cs:20`）——`DrawablePalpableCatchHitObject`
 *  的 `ScalingContainer`/自身 `Size` 都固定是它的两倍（128，`DrawablePalpableCatchHitObject.cs:49,54`），
 *  四种物件共用同一条 `ScalingContainer.Scale`（下面）与各自的 `ScaleFactor`，**但不共用这同一个
 *  128 盒子**——那只是外层容器的固定尺寸，容器里具体画多大由各自的 piece 决定（`Default` 命名空间
 *  下只有 fruit/banana 的 piece 用 `RelativeSizeAxes=Both` 撑满它，droplet 是绝对尺寸的 1/4，
 *  见 `kindFallbackRadius` 头注释；39c 修复轮 3 曾把"共用同一条缩放系数"误记成"共用同一个基准
 *  盒子"，修复轮 4 已按核实报告第 3 轮复核纠正）。 */
const OBJECT_RADIUS = 64

/** 官方 `caughtObjectContainer.Y = -5`（`Catcher.cs:158`：注释原文 "offset fruit vertically to better
 *  place above the plate"）——这是**容器自身**相对接盘的垂直偏移，只影响显示位置，**不参与**
 *  `computePositionInStack` 的碰撞判据（后者比较的是容器内 children 的 `Position`，见
 *  `updateCatchStackAndDrops` 里 2026-09-30 订正 2 的长注释）。因此本仓把它做成一个**只在渲染层
 *  相加**的常量：entry 上的 `localOffsetY` 一律是纯 stack 坐标。 */
export const CAUGHT_OBJECT_CONTAINER_OFFSET_Y = -5

/** 盘上/掉落物件的**渲染**纵向坐标（osu!px）——纯 stack 坐标（entry.localOffsetY）加上容器自身的
 *  -5 偏移。2026-09-30 订正 2：唯一允许把这个偏移加进去的地方。碰撞判据（`computePositionInStack`
 *  的 existingPositions）**绝对**不许经过这个函数——见 CAUGHT_OBJECT_CONTAINER_OFFSET_Y 头注释。
 *  导出给单测，钉住"偏移只在渲染层、不在数据流"这条契约。 */
export function plateRenderY(stackY: number, catcherLineY: number): number {
  return catcherLineY + stackY + CAUGHT_OBJECT_CONTAINER_OFFSET_Y
}

/** 官方 `DrawablePalpableCatchHitObject.ScaleFactor` 覆写——只有 `DrawableTinyDroplet.cs:8`
 *  `base.ScaleFactor / 2` 一处覆写，fruit/droplet/banana 均用基类默认值 1（`DrawableFruit`/
 *  `DrawableDroplet`/`DrawableBanana` 都没有覆写这个属性，逐个文件核对过，见类头注释）。 */
function kindScaleFactor(kind: CatchObjectState['kind']): number {
  return kind === 'tinyDroplet' ? 0.5 : 1
}

/** 39c 修复轮 4（核实报告第 3 轮复核推翻）：修复轮 3 误判"fruit=droplet=banana 共用同一个
 *  OBJECT_RADIUS"——那只对官方 `Default` 命名空间（无贴图的原生回落皮肤）的 FruitPiece/BananaPiece
 *  成立，它们用 RelativeSizeAxes=Both 撑满 DrawablePalpableCatchHitObject 固定的 128 盒子
 *  （OBJECT_RADIUS*2）；DropletPiece.cs:16（osu.Game.Rulesets.Catch.Skinning.Default）用固定
 *  Size=OBJECT_RADIUS/2=32，不撑满 128 盒子，是 fruit 的 1/4。tinyDroplet 复用同一个 droplet 盒子，
 *  再乘 DrawableTinyDroplet.cs:8 覆写的 ScaleFactor=0.5，等于 fruit 的 1/8。
 *  这里只管**官方 `Default` 命名空间的基准半径**——19f-b 之前的 `Graphics` 回落绘制半径，那条绘制已删除，
 *  现在只是 `kindRadius` 的基准；无皮肤时画的 Argon 外观尺寸见 `argonPieces.ts`，导入贴图后的显示尺寸走
 *  下面的 `texturedKindSize`，各路径自修复轮 4 起不再共用同一个数字（核实报告第 3 轮复核第 2 条：贴图
 *  不该被强行拉伸进这个固定盒子，官方按贴图自己的原始显示尺寸画）。 */
function kindFallbackRadius(kind: CatchObjectState['kind']): number {
  return kind === 'droplet' || kind === 'tinyDroplet' ? OBJECT_RADIUS / 4 : OBJECT_RADIUS
}

/** 官方 `CatchHitObject.cs:155` `Scale = CalculateScaleFromCircleSize(CS)`（`csScaleNoFudge`）经
 *  `DrawablePalpableCatchHitObject.cs:64-69` 的 `ScalingContainer.Scale = scale.NewValue *
 *  ScaleFactor` 应用——四种物件共用同一条缩放，只有基准半径不同（见 kindFallbackRadius）。
 *  19f-b 删除了 `Graphics` 回落绘制，`src/` 里已经没有调用点；这个导出只是给测试换算果实半径
 *  （`kindRadius('fruit', 4)` = `OBJECT_RADIUS · csScaleNoFudge(4)`，采样脚本换算画布半径要用的同一份
 *  数值），不许测试自己抄一份魔法数字导致两边漂移（与 `fallPositionY`/`computeTransform`/`toCanvas`
 *  同一条纪律）。绘制（Argon 外观见 `argonPieces.ts`，导入贴图见 `texturedKindSize`）、碰撞与堆叠
 *  （`kindDisplaySizeX`）都不用它。 */
export function kindRadius(kind: CatchObjectState['kind'], circleSize: number): number {
  return kindFallbackRadius(kind) * csScaleNoFudge(circleSize) * kindScaleFactor(kind)
}

/** 2026-09-30 订正 2（核实方 §1.2 第 2 条，修法与量级都重新推过）：官方 `Catcher.cs:218` 传给
 *  `computePositionInStack` 的第二个参数是 `palpableObject.DisplaySize.X`，而
 *  `DisplaySize = ScalingContainer.Size * ScalingContainer.Scale`
 *  （`DrawablePalpableCatchHitObject.cs:42`）。
 *
 *  **关键区分**（核实方的表述在这里有一处不准，下方按源码定）：`ScalingContainer` 的 `Size` 在
 *  构造函数里**恒为** `OBJECT_RADIUS*2 = 128`（`:56`，四种物件共用同一个盒子），**不是**具体
 *  piece 画出来的那块（`DropletPiece.cs:16` 的 `Size = OBJECT_RADIUS/2 = 32` 是 ScalingContainer
 *  **内部**的子 drawable，不改变外层盒子的 Size）。`Scale` 则来自
 *  `DrawablePalpableCatchHitObject.cs:64-69` 的 `ScalingContainer.Scale = scale.NewValue *
 *  ScaleFactor`，`scale.NewValue` = `CatchHitObject.Scale` = `csScaleNoFudge(CS)`（本仓
 *  `CatchHitObject.cs:155` 的语义）。
 *
 *  ⇒ 官方该参数 = `128 × csScaleNoFudge(CS) × kindScaleFactor(kind)`——fruit/banana/droplet 都是
 *  `128·csScale`，**只有 tinyDroplet 是 `64·csScale`**（`DrawableTinyDroplet.cs:8` 的
 *  `ScaleFactor => base/2`）。
 *  ⇒ 本仓旧实现传 `kindRadius(kind, cs)*2`，而 `kindRadius` 对 droplet/tinyDroplet 用的是
 *  `kindFallbackRadius`（`OBJECT_RADIUS/4 = 16`，即 `DropletPiece` 固定 `Size = 32` 的半径；它是 19f-b 之前
 *  `Graphics` 回落绘制的半径，不是官方盒子的 128）⇒ droplet 与 tinyDroplet 的碰撞半径都少 4 倍（核实方写的「tinyDroplet 少 8 倍」是把
 *  `kindScaleFactor` 数了两遍——它同时出现在 `kindRadius` 与 `kindDisplaySizeX` 里，比值恒为 4）。
 *  **修复即本函数**：对碰撞/堆叠抖动轴一律按官方盒子
 *  128 算；`kindRadius` 不参与碰撞与堆叠，19f-b 起也不参与绘制，只是给测试换算果实半径的导出。 */
export function kindDisplaySizeX(kind: CatchObjectState['kind'], circleSize: number): number {
  return OBJECT_RADIUS * 2 * csScaleNoFudge(circleSize) * kindScaleFactor(kind)
}

/** 官方 `LegacyDropletPiece.cs:16`：`Scale = 0.8`——只有 droplet/tinyDroplet 的 legacy piece 额外
 *  缩了 0.8；`LegacyFruitPiece`/`LegacyBananaPiece` 都没有覆写 `Scale`（默认值 1）。只用于导入贴图
 *  路径，与 Argon 外观无关（Argon 部件的尺寸在 `argonPieces.ts`），也不影响 `kindRadius`。 */
function texturedKindPieceScale(kind: CatchObjectState['kind']): number {
  return kind === 'droplet' || kind === 'tinyDroplet' ? 0.8 : 1
}

/** 官方 `LegacySkinExtensions.cs:112-126` 的 `WithMaximumSize`：贴图任一方向的显示尺寸（已按
 *  `@2x` 折算）超过 160 时单独按那个方向裁到 160，不裁的方向保持原样——是裁剪不是等比缩放，两个
 *  方向各自独立判断（官方注释：avoid accidentally inflating textures with weird aspect ratios）。
 *  `LegacyFruitPiece`/`LegacyBananaPiece`/`LegacyDropletPiece` 都以 160 为上限。 */
const TEXTURE_MAX_DISPLAY_SIZE = 160

function cropDisplaySize(displayWidth: number, displayHeight: number): { width: number; height: number } {
  if (displayWidth <= TEXTURE_MAX_DISPLAY_SIZE && displayHeight <= TEXTURE_MAX_DISPLAY_SIZE) {
    return { width: displayWidth, height: displayHeight }
  }
  return { width: Math.min(displayWidth, TEXTURE_MAX_DISPLAY_SIZE), height: Math.min(displayHeight, TEXTURE_MAX_DISPLAY_SIZE) }
}

/** 39c 修复轮 5（核实报告第 4 轮复核第 1 条）：官方 `WithMaximumSize`（`LegacySkinExtensions.cs:
 *  112-133`）裁的是纹理本身——`newWidth/newHeight = min(原生像素, 160*ScaleAdjust)`，
 *  `texture.Crop(RectangleF(Width/2-newWidth/2, Height/2-newHeight/2, newWidth, newHeight))` 取
 *  原生像素中心的这块区域，返回一份共享同一份图像数据、只是可见区域变小的新纹理，显示时 1:1
 *  映射——不缩放。修复轮 4 只把这条公式套在"显示尺寸"这个数字上（`cropDisplaySize`），精灵仍然
 *  引用整张原图，等于把整张图压缩进小盒子（核实报告第 4 轮复核探针 p1 实测：320×320 贴图只有
 *  中心 160 不透明，官方应显示满幅 136.8px 不透明方块，本仓当时画成了 68px——只占目标盒子一半，
 *  整张图被压扁）。用 Pixi `Texture` 的 `frame`（复用同一份 `source`，不重新解码/上传，只是
 *  可见矩形变小）做真正的裁切，只在纹理**加载时**调用一次（`create()`），不在每帧 `updateVisual()`
 *  里新建——稳态零分配的纪律见类头注释「可视对象一律池化复用」。裁切后纹理的 `width`/`height`
 *  （原生像素）天然 ≤160*textureScale，`texturedKindSize`/`cropDisplaySize` 再读到它时会落进
 *  「不需要裁」分支——尺寸公式因此不变，变的只是贴图内容（裁切而不是压缩）。
 *
 *  19e（DEBTS D37）：本文件原有一份同名的本地实现（39c `9b9b93b` 引入，上限硬编码为本常量），与
 *  39d 新增的 `src/skin/legacyTextureSize.ts` `cropTextureToMaxDisplaySize`（上限由参数传入）
 *  函数体逐字节相同——当时因文件所有权分属两张票而各留一份。现删掉本地副本，`create()` 改为
 *  import 共享实现并显式传 `TEXTURE_MAX_DISPLAY_SIZE`（160）。行为等价由
 *  `src/skin/legacyTextureSize.test.mts` 以旧函数体作 oracle、对尺寸 × scale 矩阵逐项对拍钉住。
 *  `cropDisplaySize`（上面）不是同一件事：它只算显示尺寸这个数字、不碰纹理，仍留在本文件。 */

/** 39c 修复轮 4（核实报告第 3 轮复核第 2 条）：导入皮肤下贴图的显示尺寸——不是塞进 kindRadius 算出
 *  的固定盒子，而是贴图自己的原生像素尺寸（已按 @2x 折算，textureScale 来自
 *  `getSkinTextureScale`）经 cropDisplaySize 裁到 160 上限、再乘 csScaleNoFudge(CS)（外层
 *  ScalingContainer.Scale）、texturedKindPieceScale（legacy piece 自己的 Scale）、
 *  kindScaleFactor（ScaleFactor，只有 tinyDroplet 覆写成一半）——四个因子相乘，各自出处见上面三个
 *  函数的头注释。导出给测试用——与 `kindRadius`/`expectedCatcherSizePx` 同一条纪律，测试自己按
 *  这个公式独立算一遍期望值，不读渲染器内部状态（39c 修复轮 4 核实报告点名要求的绝对尺寸断言）。 */
export function texturedKindSize(kind: CatchObjectState['kind'], nativeWidthPx: number, nativeHeightPx: number, textureScale: number, circleSize: number): { width: number; height: number } {
  const displayWidth = nativeWidthPx / textureScale
  const displayHeight = nativeHeightPx / textureScale
  const cropped = cropDisplaySize(displayWidth, displayHeight)
  const factor = csScaleNoFudge(circleSize) * texturedKindPieceScale(kind) * kindScaleFactor(kind)
  return { width: cropped.width * factor, height: cropped.height * factor }
}

/** 官方 `LegacyCatchHitObjectPiece.cs:61` `hyperSprite.Scale = new Vector2(1.2f)`——光晕比底色
 *  贴图大 20%。 */
const HYPER_SPRITE_SCALE = 1.2
/** 官方 `hyperDash.BindValueChanged`（`:80-82`）：`hyperSprite.Alpha = hyper.NewValue ? 0.7f : 0`。 */
const HYPER_SPRITE_ALPHA = 0.7

/** 池化对象持有的部件——`sprite`/`overlaySprite`/`hyperSprite` 是导入皮肤贴图路径的
 *  三层（对应官方 `LegacyCatchHitObjectPiece` 的 `colouredSprite`/`overlaySprite`/`hyperSprite`，
 *  见类头注释第 1-4 条），`rig` 是没有贴图时画的 Argon 部件精灵组；贴图三层的添加顺序即绘制顺序，与官方
 *  `InternalChildren` 数组顺序一致（colouredSprite → overlaySprite → hyperSprite，加法混合的光晕永远画在最上面），
 *  分挂在普通 / 加法两个子层，见下面 `ObjectVisual` 的树。 */
/**
 * 池化对象。**19f-b 的树**（每个容器内「普通混合在下、加法在上」，裁定 7）。同一个物件有两条平行的链，
 * 一条挂在该容器的普通混合子层、一条挂在加法子层，两条链的位置 / 缩放 / alpha / 旋转逐帧一致（`placeVisual`）：
 *
 *   container（外层 drawable：位置、画布缩放、判定淡出 alpha、旋转恒 0）→ scaler（官方 `ScalingContainer`：外层变换，见下）
 *     └ sprite / overlaySprite（导入的皮肤贴图；没有贴图时这两层隐藏，改画下面 `rig` 的 Argon 部件）
 *     └ argon 里 `blend === 'normal'` 的部件（白点、香蕉描边环）
 *   addContainer → addScaler
 *     └ hyperSprite（导入皮肤时物件的 hyperdash 光晕，官方 `Blending = Additive`）
 *     └ argon 里 `blend === 'add'` 的部件（三层 blob、hyper 边、香蕉光晕）；其中 `stabilised` 的挂在 stabiliser 下
 *
 * 官方 `Miss` 的 `RotateTo(Rotation * 2)` 作用在外层 drawable（`container`，恒 0，裁定 A）；果实倾斜 / 水滴自旋 / 香蕉缩放旋转
 * 作用在 `scaler`（`DrawableFruit.cs:35` 等写的是 `ScalingContainer.Rotation`，裁定 D：两条路径都做）。
 */
/** 39e：接盘区连击数（官方 `LegacyCatchComboCounter`）的场景图与变换模型。只在皮肤提供连击数字体（`providesLegacyFont('combo')`）时存在。 */
interface ComboCounterView {
  readonly model: LegacyCatchComboCounterModel
  /** 官方根容器：整体 0.8 倍、锚在接盘区顶边上方 175 单位、跟着接盘 X；alpha = 根 alpha × HUD alpha。 */
  readonly root: Container
  readonly explosion: LegacyGlyphRow
  readonly counter: LegacyGlyphRow
  /** 字形行上次设的数值，没变就不重新格式化文字（稳态每帧零分配）。 */
  lastCounterCount: number
  lastExplosionCount: number
}

/** 官方 `LegacyCatchComboCounter.Scale = 0.8f`（:27）。 */
const COMBO_COUNTER_SCALE = 0.8
/** 官方 `CatcherArea` 里连击显示的中心在接盘区顶边上方多少（CatcherArea.cs:49-57：`Margin.Bottom = 350`，`Origin = Centre`，内容中心 = 顶边 - 350/2）。接盘区顶边 = 接盘线（`CATCHER_LINE_Y`）。 */
const COMBO_COUNTER_RISE = 175

interface ObjectVisual {
  readonly container: Container
  readonly scaler: Container
  readonly addContainer: Container
  readonly addScaler: Container
  /** 导入皮肤的底色贴图（官方 `colouredSprite`，染连击色 / 香蕉色）。香蕉光晕组（`ArgonBananaPiece` 的 `stabilisedPieceContainer`）在 `rig.stabiliser` 上，不在这里。 */
  readonly sprite: Sprite
  readonly overlaySprite: Sprite
  readonly hyperSprite: Sprite
  /** Argon 部件精灵组（没有导入贴图时画它）。预分配全部部件，池化复用期间不增删。 */
  readonly rig: ArgonPieceRig
  /** 21e 1b-A2：失败掉落套用之前、`placeVisual` 写完的这个部件的画布位置（只在失败期间写，供钩子读回与 `setFailDrop(null)` 当场复原用）。 */
  failNaturalX: number
  failNaturalY: number
  /** 21e 1b-A2：失败掉落是否已经套在这个部件的容器上（`setFailDrop(null)` 据此决定要不要复原位置）。 */
  failApplied: boolean
}

/** 21e 1b-A2：按 `indexInBeatmap` 分组的信息（见 `failGroupInfo`）。 */
interface FailGroup {
  count: number
  earliestTimeMs: number
  readonly keyFruit: string
  readonly keyGroup: string
}

/** 残影池化对象——不需要包一层 `Container`（同一时刻只显示 `sprite` 或 `argon` 其中一个，镜像
 *  `catcherSprite`/`catcherArgon` 那一对顶层子节点，而不是 `ObjectVisual` 那种"贴图三件套叠加"的
 *  用法），两者都直接是 `trailsLayer` 的子节点（`trailsLayer` 挂在 `stage` 下；36c 起 `stage` 是 `GameplayScene.playfieldRoot`，不再是 `app.stage`）。`sprite`/`argon` 各自独立设一次加法混合（`sprite.blendMode='add'`、`createArgonCatcherNode(…, true)`）——官方
 *  `CatcherTrail.cs:23` `Blending = BlendingParameters.Additive`，三种残影共用同一条加法混合规则。 */
interface TrailVisual {
  readonly sprite: Sprite
  /** 19f-a：Argon 残影节点（五个共用持久几何的 `Graphics`，加法混合）。 */
  readonly argon: ArgonCatcherNode
}

/** 19d 号票：盘上堆叠条目——官方 CaughtObject。 */
interface CatchPlateEntry {
  readonly sourceObject: CatchObjectState
  readonly kind: CatchObjectState['kind']
  readonly comboIndexWithOffsets: number
  readonly indexInBeatmap: number
  readonly isHyperDashFruit: boolean // 冻结在放盘那一刻，来自 sourceObject.hyperDashTarget!==null
  localOffsetX: number
  localOffsetY: number
}

/** 19d 号票：已从盘上掉落/炸开的条目——官方 DroppedObjectContainer。 */
interface CatchDroppedEntry {
  readonly sourceObject: CatchObjectState
  readonly kind: CatchObjectState['kind']
  readonly comboIndexWithOffsets: number
  readonly indexInBeatmap: number
  readonly isHyperDashFruit: boolean
  readonly animation: 'drop' | 'explode'
  readonly startTimeMs: number // 触发这次清盘的 judgedAtMs（不是"现在"，seek-safe）
  readonly worldX: number // 清盘那一刻 catcherX + localOffsetX，此后不再跟接盘移动
  readonly worldYBase: number
  readonly localOffsetXAtClear: number // 供 explodeOffsetX 用
}

/** 19d 号票：命中时的打击发光——官方 DefaultHitExplosion。 */
interface CatchHitLightingEntry {
  readonly sourceObject: CatchObjectState
  readonly startTimeMs: number // judgedAtMs
  readonly comboColourTint: number // 与物件本体（`applyLook`）同一份取色 `texturedKindColour`
  localOffsetX: number // 每帧用 catcherX+这个值算屏幕位置（跟接盘走，见规则表第 4 节）
  /** 19e（D38）：创建序号（单调递增），即改动前 push 的顺序。数组按 `startTimeMs` 有序插入，只在键乱序时才与创建序不同：
   *  当前 `CatchRuleset` 下新条目的键不小于数组末尾，两者一致（见 `insertByStartTime` 头注释）；只有 hitLighting 测试的故障注入
   *  （人为压低部分键）才会让它们不同。测试钩子 `__owCatchPlate` 按它排序，回报的是创建序（即判定处理顺序，19d spec 读最后一条）。 */
  readonly seq: number
  /** 19e：`JudgementResult.ComboAtJudgement`（本次判定**之前**的连击数，`CatchObjectState.comboAtJudgement`），
   *  决定 Argon 竖条高度（`argonComboScale`）。 */
  readonly comboAtJudgement: number
  /** 19e：Argon 竖条是否做 ScaleTo 动画——官方 `if (!(entry.HitObject is Droplet))`
   *  （`ArgonHitExplosion.cs:100`）；`TinyDroplet : Droplet` 一并排除，Banana 不是 Droplet ⇒ 动画。 */
  readonly tallAnimated: boolean
}

/** 19e：一条打击发光的池化视觉——一个容器（承载位置与时间包络 alpha）+ Argon 两层 Glow 各一个
 *  预烘纹理 sprite（加法混合、按层染色）。层序与官方 `InternalChildren` 相同：tall 在下、largeFaint 在上
 *  （两者都是加法，叠加顺序不影响结果）。 */
interface HitLightingVisual {
  readonly container: Container
  readonly tall: Sprite
  readonly faint: Sprite
}

/** 19f-a：`__owCatchObjects` 里一个 Argon 接盘节点（接盘本体或一条残影）的真实 Pixi 状态。 */
interface CatchArgonNodeSnapshot {
  visible: boolean
  x: number
  y: number
  scaleX: number
  scaleY: number
  alpha: number
  tint: number
  /** 五个 `Graphics` 各自 `context.instructions[0]` 的稳定编号：持久几何 ⇒ 每帧不变。 */
  geometryIds: number[]
}

/** 19f-b：一个物件视觉（下落 / 盘上 / 掉落）的真实 Pixi 状态：外层变换（`scaler`）与 Argon 部件。 */
export interface CatchPieceSnapshot {
  /** 这个物件现在画的是 Argon 还是导入皮肤的贴图（逐元素回落，见 `applyLook`）。 */
  look: 'argon' | 'skin'
  /** `scaler.rotation`（弧度）：果实倾斜 / 水滴自旋 / 香蕉旋转。外层 `container.rotation` 恒 0，见 `ObjectVisual`。 */
  scalerRotation: number
  /** `scaler.scale.x`：香蕉缩放相对 `HitObject.Scale` 的倍数（其余恒 1）。 */
  scalerScale: number
  /** 导入皮肤路径：`sprite` 的 tint / 显隐（Argon 路径为 `null`）。 */
  skinSprite: { visible: boolean; tint: number; width: number; height: number } | null
  /** 导入皮肤路径：hyperdash 光晕精灵的显隐（Argon 路径为 `null`）。 */
  skinHyperVisible: boolean | null
  /** Argon 路径的全部部件（官方绘制顺序；`visible: false` 的是这个 kind 不用或此刻不画的）。 */
  parts: (ArgonPartSnapshot & { effectiveAlpha: number })[]
  /** 香蕉光晕组（`stabiliser`）的真实状态；非香蕉或不画光晕时为 `null`。 */
  stabiliser: { rotation: number; scaleX: number } | null
}

/** 19h-b：`__owCatchVisibleAreaMode` 的取值——产品路径只用 `'auto'`。 */
export type CatchVisibleAreaMode = 'auto' | 'on' | 'off'

/** 19h-b：`__owCatchVisibleArea()` 的返回值。 */
export interface CatchVisibleAreaSnapshot {
  /** 遮罩是否真的挂在 Pixi 容器上。 */
  mounted: boolean
  /** 钩子的模式开关（产品路径恒 `'auto'`）。 */
  mode: CatchVisibleAreaMode
  canvasWidth: number
  canvasHeight: number
  /** 遮罩图形的真实局部包围盒（画布 CSS px）；没挂时为 null。 */
  mask: { x: number; y: number; width: number; height: number } | null
}

/** 19f-a：`__owCatchObjects()` 的返回值。 */
export interface CatchObjectsSnapshot {
  trackTimeMs: number
  /** 19h-a：本帧 `render()` 读到的下落模型（T / P / L）；还没渲染过时为 null。**诊断用，不当预测值**——spec 的预测由它自己的公式从 AR 算。 */
  fall: CatchFallModel | null
  falling: ({
    timeMs: number
    kind: CatchObjectState['kind']
    x: number
    judged: boolean
    judgedAtMs: number | null
    isHit: boolean
    visible: boolean
    alpha: number
    rotation: number
    canvasX: number
    canvasY: number
    /** `container.scale.x`（= `transform.scale`，谱面单位 → 画布 px；#158 Rotten Fruits 判定后再乘弹出的倍数）。 */
    scale: number
    /** #158：外层 `container.tint`（Rotten Fruits 的米褐色 / 红；不开时白）。 */
    tint: number
  } & CatchPieceSnapshot)[]
  plate: ({ timeMs: number; judgedAtMs: number | null; kind: CatchObjectState['kind']; isHyperDashFruit: boolean; visible: boolean; alpha: number; canvasX: number; canvasY: number; scale: number; rotation: number } & CatchPieceSnapshot)[]
  dropped: ({ timeMs: number; judgedAtMs: number | null; isHyperDashFruit: boolean; kind: CatchObjectState['kind']; animation: 'drop' | 'explode'; startTimeMs: number; visible: boolean; alpha: number; canvasX: number; canvasY: number; scale: number; rotation: number } & CatchPieceSnapshot)[]
  tints: { plateStack: number; hitExplosion: number; dropped: number; catcher: number }
  catcher: { argon: boolean; sprite: boolean; node: CatchArgonNodeSnapshot }
  trails: { animation: string; argon: boolean; sprite: boolean; node: CatchArgonNodeSnapshot }[]
}

/** 19f-b：`__owCatchAtlas()` 的返回值（图集的烘焙与上传实测）。 */
export type CatchAtlasSnapshot = ArgonAtlasStats & { tileCount: number }

/** 19f-b：`applyLook` 的输入——一个物件（下落 / 盘上 / 掉落）画成什么。 */
interface LookSpec {
  readonly kind: CatchObjectState['kind']
  readonly comboIndexWithOffsets: number
  readonly indexInBeatmap: number
  readonly sourceObject: CatchObjectState
  readonly isHyper: boolean
  /** 外层缩放倍数（`scaler.scale`；香蕉 = 缩放 / `HitObject.Scale`，其余恒 1）。香蕉光晕的 X 缩放要用它（显示缩放）。 */
  readonly outerScale: number
  /** `scaler.rotation`（弧度）。香蕉光晕组按它反向旋转。 */
  readonly scalerRotationRad: number
  readonly circleSize: number
  readonly trackTimeMs: number
  /** 层转速的起点（见 `ArgonRigFrame.originMs`）。 */
  readonly originMs: number
  /** 下落中的香蕉的光晕窗口 alpha；其余为 `null`。 */
  readonly flareAlpha: number | null
}

/** 两条平行链（普通 / 加法子层）逐帧同步：位置、画布缩放、判定淡出 alpha、外层 drawable 旋转（恒 0）、`scaler` 的外层变换。 */
function placeVisual(visual: ObjectVisual, x: number, y: number, scale: number, rotation: number, alpha: number, scalerRotationRad: number, scalerScale: number): void {
  visual.container.position.set(x, y)
  visual.addContainer.position.set(x, y)
  visual.container.scale.set(scale)
  visual.addContainer.scale.set(scale)
  visual.container.rotation = rotation
  visual.addContainer.rotation = rotation
  visual.container.alpha = alpha
  visual.addContainer.alpha = alpha
  visual.scaler.rotation = scalerRotationRad
  visual.addScaler.rotation = scalerRotationRad
  visual.scaler.scale.set(scalerScale)
  visual.addScaler.scale.set(scalerScale)
}

function setVisualVisible(visual: ObjectVisual, visible: boolean): void {
  visual.container.visible = visible
  visual.addContainer.visible = visible
}

/** 19f-b：把一个物件画成 Argon 部件或导入的皮肤贴图（逐元素回落，见 phase 1 §3.7）。两条路径共用同一份取色
 *  `texturedKindColour`（香蕉固定三色、其余连击色），因为官方 `AccentColour` 在皮肤替换前后是同一个值。 */
function applyLook(visual: ObjectVisual, spec: LookSpec, textures: ReadonlyMap<string, Texture>): void {
  const { base: baseName, overlay: overlayName } = kindElementNames(spec.kind, spec.indexInBeatmap)
  const texture = textures.get(baseName)
  const overlayTexture = textures.get(overlayName)
  const colour = texturedKindColour(spec.kind, spec, spec.sourceObject.time, spec.sourceObject.accentTint)

  if (!texture) {
    // 没有这个元素的导入贴图 ⇒ Argon（官方 `CatchLegacySkinTransformer` 缺元素时往下回落；本仓的回落终点是 Argon，沿用既有裁定）。
    visual.sprite.visible = false
    visual.overlaySprite.visible = false
    visual.hyperSprite.visible = false
    const localUnitPx = csScaleNoFudge(spec.circleSize) * kindScaleFactor(spec.kind)
    visual.rig.update({
      kind: spec.kind,
      objectTimeMs: spec.sourceObject.time,
      accent: colour,
      isHyper: spec.isHyper,
      trackTimeMs: spec.trackTimeMs,
      originMs: spec.originMs,
      localUnitPx,
      // `ArgonBananaPiece.cs:107`：显示缩放 = `DisplaySize.X / 128` = `ScalingContainer.Scale`（= HitObject.Scale × ScaleFactor × 香蕉外层缩放）。
      flare: spec.flareAlpha === null ? null : { alpha: spec.flareAlpha, displayScale: localUnitPx * spec.outerScale, counterRotationRad: -spec.scalerRotationRad },
    })
    return
  }

  visual.rig.hide()
  const textureScale = getSkinTextureScale(baseName)
  const { width: texturedWidth, height: texturedHeight } = texturedKindSize(spec.kind, texture.width, texture.height, textureScale, spec.circleSize)
  visual.sprite.texture = texture
  visual.sprite.tint = colour
  visual.sprite.width = texturedWidth
  visual.sprite.height = texturedHeight
  visual.sprite.visible = true

  if (overlayTexture) {
    const overlayTextureScale = getSkinTextureScale(overlayName)
    const { width: overlayWidth, height: overlayHeight } = texturedKindSize(spec.kind, overlayTexture.width, overlayTexture.height, overlayTextureScale, spec.circleSize)
    visual.overlaySprite.texture = overlayTexture
    visual.overlaySprite.width = overlayWidth
    visual.overlaySprite.height = overlayHeight
    visual.overlaySprite.visible = true
  } else {
    visual.overlaySprite.visible = false
  }

  if (spec.isHyper) {
    visual.hyperSprite.texture = texture
    visual.hyperSprite.tint = resolveHyperDashColours().fruit
    visual.hyperSprite.width = texturedWidth * HYPER_SPRITE_SCALE
    visual.hyperSprite.height = texturedHeight * HYPER_SPRITE_SCALE
    visual.hyperSprite.alpha = HYPER_SPRITE_ALPHA
    visual.hyperSprite.visible = true
  } else {
    visual.hyperSprite.visible = false
  }
}

/** 按皮肤链装好的果实贴图、接盘帧组与连击数字体（见 `loadCatchSkinParts`）。 */
export interface CatchSkinParts {
  readonly textures: Map<string, Texture>
  readonly catcherVisuals: Map<string, CatcherVisual>
  readonly comboFont: LegacyFontKit | null
}

/** 按一份合成皮肤（开局是 `currentSkin`；48u 游玩中换层是目标开关下的快照）装好渲染器的皮肤部件。导出只为单测（179）。 */
export async function loadCatchSkinParts(skin: ComposedSkin): Promise<CatchSkinParts> {
  const set = skinTexturesFor(skin)
  const textures = new Map<string, Texture>()
  await Promise.all(
    CATCH_SKIN_ELEMENTS.map(async (name) => {
      try {
        const raw = await set.get(name)
        // 39c 修复轮 5：裁切只需要做一次，纹理加载完就定型（不随 CS/每帧变化）——放在这里而不是
        // `updateVisual()` 里，满足类头注释「稳态每帧零新分配」的纪律。
        textures.set(name, cropTextureToMaxDisplaySize(raw, set.scale(name), TEXTURE_MAX_DISPLAY_SIZE))
      } catch {
        // 预期路径（类头注释）：没有导入 `.osk`，或导入的皮肤没提供这个元素——保持
        // `textures` 里没有这个键，渲染时（`applyLook`）回落到 Argon 外观。不是编码错误，不重新抛出。
      }
    }),
  )
  const catcherVisuals = new Map<string, CatcherVisual>()
  await Promise.all(
    CATCHER_ELEMENT_NAMES.map(async (name) => {
      const visual = await set.catcherVisual(name)
      if (visual) catcherVisuals.set(name, visual)
      // `null`（两条链都探测不到）不是编码错误，保持 map 里没有这个键，`resolveCatcherVisual`
      // 会按缺失处理——与上面 `textures` 的 try/catch 是同一条纪律，只是 `catcherVisual`
      // 自己内部已经吞掉了失败（见该方法实现），这里不需要再 catch 一层。
    }),
  )
  // 39e：皮肤带连击数字体（`{ComboPrefix}-0`，逐层判断的官方 HasFont）时装字形表；没有哪一层提供时为 null，不画连击数（已知偏离，见 `ComposedSkin.providesLegacyFont`）。
  const comboFont = await loadOwnedFontKit(set, skin, 'combo')
  return { textures, catcherVisuals, comboFont }
}

export class CatchPlayfieldRenderer implements ModeRenderer {
  private readonly stage: Container
  // 19h-b：官方「Visible area」（`CatchPlayfieldAdjustmentContainer.cs:38-48`）——六层与图集探针都挂在这个容器下，只有它会被遮罩。
  //   - 官方结构：`CatchPlayfield` 的全部子节点（`UnderlayElements`、`droppedObjectContainer`、接盘（含打击发光、残影）、`HitObjectContainer`）都在 Playable area → Visible area 里，
  //     所以本仓画在 playfield 里的东西（六层）全部在遮罩内；遮罩外的是 HUD、背景、故事板、判定计数这类（它们不在 `playfieldRoot` 里）。
  //   - 只在真的会裁到时才挂遮罩（`computeVisibleArea().clips`）：4:3 及更宽的窗口顶边就是画布顶边、底边在画布外，不挂 ⇒ 没有 stencil 通道、没有额外 draw call。
  //   - 遮罩矩形是 Graphics（Pixi 的 stencil 遮罩）；不挂时它**不在显示树里**（StencilMask 的 reset 会把它的 includeInBuild 还原成 true，留在树里就会被当普通内容画出来）。
  private readonly visibleArea: Container
  private visibleAreaMask: Graphics | null = null
  /** 测试钩子 `__owCatchVisibleAreaMode` 的开关：`'on'` = 不管会不会裁到都挂遮罩（量「挂上以后」的像素与 draw call），`'off'` = 一律不挂（高窗口里取「没有遮罩」的对照帧）。产品路径恒 `'auto'`。 */
  private visibleAreaMode: CatchVisibleAreaMode = 'auto'
  private canvasWidth: number
  private canvasHeight: number
  // 19d 号票：六层容器（替代原三层）——从底到顶：droppedLayer（清盘后掉落/炸开的物件）<
  // plateStackLayer（盘上堆叠）< objectsLayer（下落中的物件）< catcherLayer（接盘）<
  // hitExplosionLayer（打击发光）< trailsLayer（残影）。官方 `CatchPlayfield.cs:66-84` +
  // `CatcherArea.cs:55-58` + `Catcher.cs:147-166`（`InternalChildren`：`caughtObjectContainer`
  // `:153-159` → `body` `:160` → `hitExplosionContainer` `:161-165`，发光排在接盘 body 之后）。
  private readonly droppedLayer: Container
  private readonly plateStackLayer: Container
  private readonly objectsLayer: Container
  private readonly catcherLayer: Container
  private readonly hitExplosionLayer: Container
  private readonly trailsLayer: Container
  private readonly freePool: ObjectVisual[] = []
  private readonly assigned = new Map<CatchObjectState, ObjectVisual>()
  /** 19f-a：Argon 接盘与残影共用的持久几何（五份 `GraphicsContext`），渲染器销毁时一并销毁。 */
  private readonly argonGeometry: ArgonCatcherGeometry
  private readonly catcherArgon: ArgonCatcherNode
  private readonly catcherSprite: Sprite
  /** 预加载完毕、确认可用的皮肤纹理——键是 `kindElementNames` 的 lookup key（果实/香蕉/水滴的
   *  底色+overlay，不含接盘）。没有导入皮肤时这个 map 为空，`applyLook` 的每处查询都全部落回
   *  Argon 外观（类头注释第 7 条）；导入皮肤但缺某个元素时，只有那个元素的键缺席、逐元素落回 Argon 外观。只在 `create()` 里一次性 `await`，渲染帧内保持同步。 */
  private readonly textures: Map<string, Texture>
  /** 39c 修复轮 3：接盘四个元素（`CATCHER_ELEMENT_NAMES`）各自的帧数组 + @2x scale——与
   *  `textures` 分开存，因为接盘需要"这个元素有几帧、帧率多少、原生像素要不要除以 2"这些
   *  `Texture` 本身不携带的额外信息，见 `skinTextureBridge.ts` 的 `CatcherVisual`。 */
  private readonly catcherVisuals: Map<string, CatcherVisual>
  private transform: { originX: number; originY: number; scale: number }
  /** 19b 号票：冲刺/hyperdash 残影——当前存活的残影条目（已经生成、还没淡出完毕）。 */
  private trailEntries: CatcherTrailEntry[] = []
  /** 19b 号票：官方 `CatcherArea.lastHyperDashState` 字段（`:47`）——上一次处理时的 HyperDashing
   *  状态，用于边缘触发 afterimage。 */
  private lastHyperDashState = false
  /** 19b 号票：上一次调用 `render()` 时的 `trackTimeMs`——用于近似官方 `IsRewinding`（这一帧的
   *  `trackTimeMs` 比这个字段小，说明发生了向后 seek）。初值 `-Infinity` 保证第一帧不会被误判成
   *  倒放。 */
  private lastProcessedTrackTimeMs = -Infinity
  /** 19d 续作：本帧 `updateCatchStackAndDrops` 收到的 `trackTimeMs`。与 `lastProcessedTrackTimeMs`
   *  分开存，是**刻意的去耦合**（核实方 Q2）：后者参与 trails 的 `isRewind` 检测（读的是上一帧的值，
   *  在 `updateAndRenderTrails` 里更新），而测试钩子 `__owCatchPlate` 需要一个"本帧堆叠/掉落/发光
   *  管线看到的时间"。两者同值只是因为 `render()` 把同一个实参一路传下去——让钩子去读 trails 的字段
   *  等于把钩子的正确性绑在"trails 必须先于 catchStack 被调用、且不得提前 return"这条跨函数时序上，
   *  而这种第 2 步那种跨函数时序依赖正是本票一直在消除的东西。在 `updateCatchStackAndDrops` 开头
   *  无条件写一次，钩子的时间基准就只依赖它自己的调用点。 */
  private lastCatchRenderTrackTimeMs = -Infinity
  /** 19h-a：本帧 `render()` 读到的下落模型，只供 `__owCatchObjects` 钩子回报。 */
  private lastFallModel: CatchFallModel | null = null
  /** 19f-a：接盘本帧的 hyperdash 染色（`renderCatcher` 返回值），只供 `__owCatchObjects` 钩子回报。 */
  private lastCatcherTint = 0xffffff
  /** 19e（D38）：`CatchHitLightingEntry.seq` 的发号器。 */
  private hitLightingSeq = 0
  /** 19e：本帧 `updateCatchStackAndDrops` 收到的接盘 X 与 CS——只供测试钩子 `__owCatchPlate` 用同一个
   *  `hitLightingGeometry` 重算「代码实际用来画的」几何量（与 `lastCatchRenderTrackTimeMs` 同一纪律）。 */
  private lastCatchRenderCatcherX = 0
  private lastCatchRenderCircleSize = 5
  private lastCatchRenderTransform: { originX: number; originY: number; scale: number } = { originX: 0, originY: 0, scale: 1 }
  private readonly trailFreePool: TrailVisual[] = []
  private readonly trailAssigned = new Map<CatcherTrailEntry, TrailVisual>()
  /** 19d 号票：盘上堆叠/清盘后掉落/打击发光三条数据流。 */
  private plateEntries: CatchPlateEntry[] = []
  private droppedEntries: CatchDroppedEntry[] = []
  private hitLightingEntries: CatchHitLightingEntry[] = []
  private readonly processedJudgements = new Set<CatchObjectState>()
  /** 19d 号票：三套独立的对象池（镜像 trailFreePool/trailAssigned）。 */
  private readonly plateFreePool: ObjectVisual[] = []
  private readonly plateAssigned = new Map<CatchPlateEntry, ObjectVisual>()
  private readonly droppedFreePool: ObjectVisual[] = []
  private readonly droppedAssigned = new Map<CatchDroppedEntry, ObjectVisual>()
  private readonly hitLightingFreePool: HitLightingVisual[] = []
  private readonly hitLightingAssigned = new Map<CatchHitLightingEntry, HitLightingVisual>()
  /** 19e：Argon 两层 Glow 的预烘纹理（构造时生成一次，`dispose()` 销毁）。由 `createHitLightingTextures`（逐像素 `bakeGlowAlpha`）生成。 */
  private readonly hitLightingTextures: { tall: Texture; faint: Texture }
  /** 19f-b：Argon 图集（烘焙 + 上传），渲染器生命周期内一直存在，`dispose()` 销毁。 */
  private readonly atlas: ArgonAtlasTextures
  /** 19f-b（裁定 7）：下落 / 盘上 / 掉落三个容器各自的两个子层——普通混合在下、加法在上，draw call 与物件数无关。 */
  private readonly objectsNormal: Container
  private readonly objectsAdd: Container
  private readonly plateNormal: Container
  private readonly plateAdd: Container
  private readonly droppedNormal: Container
  private readonly droppedAdd: Container
  /** D208：每帧复用的集合（`.clear()`），不再每帧 `new Set`。 */
  private readonly stillVisibleObjects = new Set<CatchObjectState>()
  private readonly stillAliveTrails = new Set<CatcherTrailEntry>()
  /** 22h-2：可见性配置（HD / FL）；没有可见性类 mod 时是 `NO_VISIBILITY`，渲染行为与 22h-2 之前逐字一致。 */
  private readonly visibility: VisibilityConfig
  /** 官方 `Catcher.CatchFruitOnPlate`：HD 时为 false（`CatchModHidden.cs:28`），盘上不堆叠、不掉落、不炸开；打击发光不受影响（`Catcher.cs:220-224`）。 */
  private readonly catchFruitOnPlate: boolean
  private readonly flField: FlashlightField | null
  private readonly flDriver: FlashlightSizeDriver | null
  private readonly removeVisibilityHook: () => void
  /** 21e 1b-A2：失败掉落的状态簿（起点、是否终态、每个顶层物件——单个果实或整串——的 θ 与起点）。 */
  private readonly failBook = new FailDropBook()
  /** 21e 1b-A2：每个顶层物件（组）这一帧不失败时的枢轴（`x`、`y`）与套用那一帧冻结下来的枢轴（`fx`、`fy`），画布像素；只供 `__owFailObjects` 钩子回报。 */
  private readonly failPivots = new Map<string, { x: number; y: number; fx: number; fy: number }>()
  /** 21e 1b-A2：按谱面里 `indexInBeatmap` 分组的信息，每份谱面（`objectStates` 数组）算一次。 */
  private failGroups: Map<number, FailGroup> | null = null
  private failGroupsFor: readonly CatchObjectState[] | null = null
  private lastObjects: readonly CatchObjectState[] = []
  private lastFailTrackTimeMs = 0
  private readonly removeFailDropHook: () => void
  /** 39e：接盘区连击数；皮肤没有连击数字体时为 null（什么也不画）。48u：游玩中换层时按新字体重建。 */
  private comboView: ComboCounterView | null
  /** 39e：上一次喂连击数的游戏时间，用来识别向后跳转（官方 `IsRewinding`）。 */
  private comboLastTimeMs = -Infinity
  private readonly removeLegacyGlyphHook: () => void

  private constructor(
    stage: Container,
    initialWidth: number,
    initialHeight: number,
    textures: Map<string, Texture>,
    catcherVisuals: Map<string, CatcherVisual>,
    atlas: ArgonAtlasTextures,
    comboFont: LegacyFontKit | null,
    visibility: VisibilityConfig = NO_VISIBILITY,
  ) {
    this.stage = stage
    this.visibility = visibility
    this.catchFruitOnPlate = !visibility.hidden
    this.canvasWidth = initialWidth
    this.canvasHeight = initialHeight
    this.visibleArea = new Container()
    this.visibleArea.label = 'visible-area'
    this.stage.addChild(this.visibleArea)
    this.transform = computeTransform(initialWidth, initialHeight)
    this.textures = textures
    this.catcherVisuals = catcherVisuals
    this.atlas = atlas
    this.hitLightingTextures = createHitLightingTextures()
    // 19d 号票：六层容器，按从底到顶顺序一次性 addChild——`addChild` 的调用顺序即最终画面的
    // 绘制顺序（Pixi 按 children 数组顺序绘制，后添加的在上层），此后全部生命周期内不再变化。
    this.droppedLayer = new Container()
    this.plateStackLayer = new Container()
    this.objectsLayer = new Container()
    this.catcherLayer = new Container()
    this.hitExplosionLayer = new Container()
    this.trailsLayer = new Container()
    // 19d 号票：给六层各贴一个稳定标签——只为让测试侧能读出「层序」这个纯结构事实（下面的
    // `__owCatchLayers` 钩子按标签回报 stage 子节点顺序）。`label` 在 Pixi 里纯粹是调试/标识元数据，
    // 不参与渲染、不参与任何判定，写入一次后不再变化。层序本身（`addChild` 调用顺序 = 绘制顺序）
    // 是票面验收条 1 第三句「盘上果实在落下物件之下、接盘之上」的唯一依据，而它此前**只被读源码
    // 证明过**——没有任何断言会在插错槽时变红。标签是为了让那个断言可写、可被变异证伪。
    this.droppedLayer.label = 'catch-dropped'
    this.plateStackLayer.label = 'catch-plateStack'
    this.objectsLayer.label = 'catch-objects'
    this.catcherLayer.label = 'catch-catcher'
    this.hitExplosionLayer.label = 'catch-hitExplosion'
    this.trailsLayer.label = 'catch-trails'
    this.visibleArea.addChild(this.droppedLayer)
    this.visibleArea.addChild(this.plateStackLayer)
    this.visibleArea.addChild(this.objectsLayer)
    this.visibleArea.addChild(this.catcherLayer)
    this.visibleArea.addChild(this.hitExplosionLayer)
    this.visibleArea.addChild(this.trailsLayer)
    // 39e：接盘区连击数在接盘与残影之上（官方 `CatcherArea` 的子节点顺序：接盘、残影、连击显示，`CatcherArea.cs:44-57`）。标签不以 `catch-` 开头，`__owCatchLayers` 的六层读数不变。
    this.comboView = comboFont ? this.createComboView(comboFont) : null
    // 19f-b：三个物件容器各分两个子层。子层标签不以 `catch-` 开头（`__owCatchLayers` / `__owCatchLayerVisible` 只认 stage 的直接子节点），
    // 隐藏父层时子层随之不画。
    const subLayer = (parent: Container, name: string): Container => {
      const layer = new Container()
      layer.label = `${parent.label}/${name}`
      parent.addChild(layer)
      return layer
    }
    this.droppedNormal = subLayer(this.droppedLayer, 'normal')
    this.droppedAdd = subLayer(this.droppedLayer, 'add')
    this.plateNormal = subLayer(this.plateStackLayer, 'normal')
    this.plateAdd = subLayer(this.plateStackLayer, 'add')
    this.objectsNormal = subLayer(this.objectsLayer, 'normal')
    this.objectsAdd = subLayer(this.objectsLayer, 'add')
    this.atlas.attach(this.visibleArea)
    this.updateVisibleArea()
    // 22h-2：FL 层是 `stage` 的子节点，在 `visibleArea` 之后，所以不被 Visible area 的遮罩裁切（官方 FL 在 `Overlays`，裁定第 8 条）。
    // 没有 FL 时不新增任何 stage 子节点（`tests/19f-layering.spec.ts` 的 `CATCH_LAYERS` 不变）。
    const flConfig = visibility.flashlight
    if (flConfig) {
      this.flField = new FlashlightField(this.stage, flashlightShapeOf('catch'), flashlightSmoothness('catch'), initialWidth, initialHeight)
      this.flDriver = new FlashlightSizeDriver('catch', flConfig)
    } else {
      this.flField = null
      this.flDriver = null
    }
    this.removeVisibilityHook = __OW_TEST_HOOKS__ ? installVisibilityHook(() => this.visibilitySnapshot()) : () => undefined
    this.removeFailDropHook = __OW_TEST_HOOKS__ ? installFailDropHook(() => this.failDropSnapshot()) : () => undefined
    this.removeLegacyGlyphHook = __OW_TEST_HOOKS__ ? installLegacyGlyphHook(() => this.legacyGlyphSnapshot()) : () => undefined
    this.argonGeometry = new ArgonCatcherGeometry()
    this.catcherArgon = createArgonCatcherNode(this.argonGeometry, false)
    this.catcherSprite = new Sprite()
    // 初始 anchor——`renderCatcher()` 每帧按贴图原生高度重算 y 分量（`CATCHER_ORIGIN_Y_STABLE_PX`
    // 头注释），这里只是贴图到手之前的占位值，不会被实际渲染看到（`visible = false`）。
    this.catcherSprite.anchor.set(0.5, 0.5)
    this.catcherSprite.visible = false
    this.catcherLayer.addChild(this.catcherArgon.container)
    this.catcherLayer.addChild(this.catcherSprite)
    // 19b 号票：测试专用只读钩子——`src/screens/Gameplay.svelte` 不属于本票文件所有权（跨道约束，
    // 见 RESTART-RULES 跨道所有权表），残影状态由渲染器自己发布，不经过它。返回值直接是
    // `this.trailEntries` 的引用（只读快照，调用方不应该修改），镜像 `CatchRuleset.currentTrackTimeMs`
    // 同一条"零产品调用点、只读、不新增任何写入路径"的纪律——`grep -rn __owCatchTrails src/` 只应该
    // 命中这两处（这里的赋值 + `dispose()` 里的删除）。
    if (__OW_TEST_HOOKS__ && typeof window !== 'undefined') {
      ;(window as unknown as { __owCatchTrails?: () => readonly CatcherTrailEntry[] }).__owCatchTrails = () => this.trailEntries
    }
    // 19d 号票：镜像上面 `__owCatchTrails` 同一条纪律的测试专用只读钩子——盘上堆叠 / 掉落炸开 /
    // 打击发光三条数据流没有结构化状态可读（不像 `__owCatchTrails` 那样直接暴露内部数组引用），
    // 这里改成映射成纯数据快照（不含 `sourceObject` 引用），原因是这个返回值要经
    // `page.evaluate()` 跨 Playwright 边界序列化，`CatchObjectState` 里的 `samples`/嵌套结构没有
    // 必要也没必要冒序列化失败的风险。零产品调用点、只读、不新增任何写入路径——
    // `grep -rn __owCatchPlate src/` 只应该命中这里与 `dispose()` 里的删除。
    if (__OW_TEST_HOOKS__ && typeof window !== 'undefined') {
      ;(
        window as unknown as {
          __owCatchPlate?: () => {
            plate: readonly { kind: CatchObjectState['kind']; localOffsetX: number; localOffsetY: number; isHyperDashFruit: boolean }[]
            dropped: readonly { kind: CatchObjectState['kind']; animation: 'drop' | 'explode'; startTimeMs: number }[]
            hitLighting: readonly {
              kind: CatchObjectState['kind']
              startTimeMs: number
              comboColourTint: number
              localOffsetX: number
              comboAtJudgement: number
              tallAnimated: boolean
              render: ReturnType<typeof hitLightingGeometry>
            }[]
          }
        }
      ).__owCatchPlate = () => ({
        plate: this.plateEntries.map((e) => ({ kind: e.kind, localOffsetX: e.localOffsetX, localOffsetY: e.localOffsetY, isHyperDashFruit: e.isHyperDashFruit })),
        dropped: this.droppedEntries.map((e) => ({ kind: e.kind, animation: e.animation, startTimeMs: e.startTimeMs })),
        // 19d 续作（核实方 §4.1）：只报**视觉存活窗口内**的条目（`0 <= elapsed < HIT_LIGHTING_WINDOW_MS`）。
        // 修复 1 之后 `hitLightingEntries` 会保留已过期的条目直到向后 seek 越过其起点——钩子若原样回报
        // 内部数组，声明式的"到期即消失"断言会在条目仍挂在数组里时读到过期数据（数组长度与视觉是否
        // 在画是两件事，这里要的是后者）。时间基准取 `lastCatchRenderTrackTimeMs`（本帧
        // `updateCatchStackAndDrops` 收到的 `trackTimeMs`，见该字段头注释），与渲染段同值。
        // 19e（D38）：数组现按 `startTimeMs` 排序，回报前按 `seq`（创建序）重排，保持"按判定顺序"——
        // 与改动前（数组即 push 顺序）逐条一致。只在测试调用时执行，不在每帧路径上。
        hitLighting: this.hitLightingEntries
          .filter((e) => {
            const elapsed = this.lastCatchRenderTrackTimeMs - e.startTimeMs
            return elapsed >= 0 && elapsed < HIT_LIGHTING_WINDOW_MS
          })
          .sort((a, b) => a.seq - b.seq)
          // 19e：`render` = 本帧渲染段对这条发光实际使用的几何量（同一个纯函数、同一组输入），供 e2e 把
          // 「代码以为画在哪」与像素实测对照（两者互不替代：单测钉前者，像素测后者）。
          .map((e) => ({
            // 19e：`kind` 供 e2e 把"哪条发光有竖条"（`tallAnimated`）与物件种类逐条对照（droplet/tinyDroplet 无竖条）。
            kind: e.sourceObject.kind,
            startTimeMs: e.startTimeMs,
            comboColourTint: e.comboColourTint,
            localOffsetX: e.localOffsetX,
            comboAtJudgement: e.comboAtJudgement,
            tallAnimated: e.tallAnimated,
            render: hitLightingGeometry(e, this.lastCatchRenderCatcherX, this.lastCatchRenderCircleSize, this.lastCatchRenderTransform, this.lastCatchRenderTrackTimeMs),
          })),
      })
    }
    // 19d 号票：测试专用只读钩子——回报**本渲染器自己的六层**在 stage 子节点里的相对顺序（从底到顶，
    // 越靠前越早绘制）。与上面两个钩子同一条纪律：零产品调用点、只读、`dispose()` 里成对删除。
    //
    // 为什么必须回报「stage 子节点的相对顺序」而不是直接回一个写死的数组：层序这个事实的真相在
    // `stage.children` 里（Pixi 按 children 顺序绘制），写死一个数组只是把源码里的常量抄第二遍——
    // 把 `addChild` 顺序插错槽时它照样回旧值，等于没测。这里按 stage 的真实 children 过滤出本渲染器
    // 那六层（按 label 认），顺序即绘制顺序；`CatchPlayfieldRenderer` 从任意 stage 构造（`create()`
    // 收的是 `GameplayScene.playfieldRoot`（36c 起；此前是 `pixiApp.app.stage`，同一个舞台上还有背景层、故事板等别的子节点），因此只报自己那六层、并且
    // 以 `filter` 保留真实先后，不能假设它们一定是 stage 的第 0..5 个。
    if (__OW_TEST_HOOKS__ && typeof window !== 'undefined') {
      ;(window as unknown as { __owCatchLayers?: () => readonly string[] }).__owCatchLayers = () =>
        this.visibleArea.children.map((c) => c.label).filter((l) => l.startsWith('catch-'))
    }
    // 19f-a：测试专用钩子（风格同上面几个：零产品调用点，`dispose()` 里成对删除）。
    //  - `__owCatchObjects()`：只读。回报本帧**下落层**每个存活物件的真实 Pixi 状态（alpha / rotation / 位置 / 可见性，
    //    读的是 `ObjectVisual.container`，不是公式副本），接盘与残影节点的状态与几何身份，以及盘上层 / 爆炸层 / 掉落层的 tint。
    //    D65 的「命中判定瞬间消失、漏接 250 ms 线性淡出不旋转」只能用它直接读：圆形看不出旋转，消失也读不出「不在列表里」。
    //  - `__owCatchLayerVisible(label, visible)`：**写入型**。切换六层之一的 `visible`（按 `catch-*` 标签），用于测量时把其余层隐掉、
    //    只留被测层，或取「同一时刻、少一层」的基线帧。只改 `visible`，不改任何游戏状态；`label` 不是六层之一时返回 false。
    if (__OW_TEST_HOOKS__ && typeof window !== 'undefined') {
      const w = window as unknown as {
        __owCatchObjects?: () => CatchObjectsSnapshot
        __owCatchLayerVisible?: (label: string, visible: boolean) => boolean
        __owCatchVisibleArea?: () => CatchVisibleAreaSnapshot
        __owCatchVisibleAreaMode?: (mode: CatchVisibleAreaMode) => void
        __owCatchAtlas?: () => CatchAtlasSnapshot
      }
      // 几何身份：`GraphicsContext.instructions[0]` 的对象引用 → 稳定编号。持久几何的每帧编号不变；每帧 `clear()` 重画则会变。
      const instructionIds = new WeakMap<object, number>()
      let nextInstructionId = 1
      const idOf = (g: SmoothShapeMesh): number => {
        const first = g.geometry
        if (!first) return 0
        let id = instructionIds.get(first)
        if (id === undefined) {
          id = nextInstructionId++
          instructionIds.set(first, id)
        }
        return id
      }
      const nodeState = (node: ArgonCatcherNode): CatchArgonNodeSnapshot => ({
        visible: node.container.visible,
        x: node.container.position.x,
        y: node.container.position.y,
        scaleX: node.container.scale.x,
        scaleY: node.container.scale.y,
        alpha: node.container.alpha,
        tint: node.container.tint,
        geometryIds: node.graphics.map(idOf),
      })
      // 19f-b：每个物件视觉的真实 Pixi 状态（外层变换在 `scaler`，部件读自真实 Sprite，不是公式副本）。
      const pieceOf = (v: ObjectVisual): CatchPieceSnapshot => {
        const skin = v.sprite.visible
        return {
          look: skin ? 'skin' : 'argon',
          scalerRotation: v.scaler.rotation,
          scalerScale: v.scaler.scale.x,
          skinSprite: skin ? { visible: v.sprite.visible, tint: v.sprite.tint, width: Math.abs(v.sprite.scale.x) * v.sprite.texture.orig.width, height: Math.abs(v.sprite.scale.y) * v.sprite.texture.orig.height } : null,
          skinHyperVisible: skin ? v.hyperSprite.visible : null,
          parts: skin ? [] : v.rig.snapshot().map((p) => ({ ...p, effectiveAlpha: p.alpha * (p.layer === 'normal' ? v.container.alpha : v.addContainer.alpha) })),
          stabiliser: !skin && v.rig.stabiliser.visible ? { rotation: v.rig.stabiliser.rotation, scaleX: v.rig.stabiliser.scale.x } : null,
        }
      }
      w.__owCatchObjects = () => ({
        trackTimeMs: this.lastCatchRenderTrackTimeMs,
        fall: this.lastFallModel,
        falling: [...this.assigned].map(([o, v]) => ({
          timeMs: o.time,
          kind: o.kind,
          x: o.x,
          judged: o.judged,
          judgedAtMs: o.judgedAtMs,
          isHit: o.judged && isHitResult(o),
          visible: v.container.visible,
          alpha: v.container.alpha,
          rotation: v.container.rotation,
          canvasX: v.container.position.x,
          canvasY: v.container.position.y,
          scale: v.container.scale.x,
          tint: v.container.tint,
          ...pieceOf(v),
        })),
        plate: [...this.plateAssigned].map(([e, v]) => ({ timeMs: e.sourceObject.time, judgedAtMs: e.sourceObject.judgedAtMs, kind: e.kind, isHyperDashFruit: e.isHyperDashFruit, visible: v.container.visible, alpha: v.container.alpha, canvasX: v.container.position.x, canvasY: v.container.position.y, scale: v.container.scale.x, rotation: v.container.rotation, ...pieceOf(v) })),
        dropped: [...this.droppedAssigned].map(([e, v]) => ({ timeMs: e.sourceObject.time, judgedAtMs: e.sourceObject.judgedAtMs, isHyperDashFruit: e.isHyperDashFruit, kind: e.kind, animation: e.animation, startTimeMs: e.startTimeMs, visible: v.container.visible, alpha: v.container.alpha, canvasX: v.container.position.x, canvasY: v.container.position.y, scale: v.container.scale.x, rotation: v.container.rotation, ...pieceOf(v) })),
        tints: { plateStack: this.plateStackLayer.tint, hitExplosion: this.hitExplosionLayer.tint, dropped: this.droppedLayer.tint, catcher: this.lastCatcherTint },
        catcher: { argon: this.catcherArgon.container.visible, sprite: this.catcherSprite.visible, node: nodeState(this.catcherArgon) },
        trails: [...this.trailAssigned].map(([e, v]) => ({ animation: e.animation, argon: v.argon.container.visible, sprite: v.sprite.visible, node: nodeState(v.argon) })),
      })
      w.__owCatchAtlas = () => ({ ...this.atlas.stats, tileCount: this.atlas.tiles.size })
      // 19h-b：遮罩状态（只读）与模式开关（写入型，只改 `visibleAreaMode`，不改游戏状态）。`mounted` 读的是 Pixi 容器真实的 `mask`，矩形读的是遮罩图形的真实局部包围盒，不是公式副本。
      w.__owCatchVisibleArea = () => {
        const g = this.visibleAreaMask
        // Pixi 的 `Container.mask` 没挂时读到的是 `undefined`（`_maskEffect?.mask`），不是 `null`，所以用 `!= null`。
        const mounted = this.visibleArea.mask != null
        const b = mounted && g ? g.getLocalBounds() : null
        return { mounted, mode: this.visibleAreaMode, canvasWidth: this.canvasWidth, canvasHeight: this.canvasHeight, mask: b ? { x: b.x, y: b.y, width: b.width, height: b.height } : null }
      }
      w.__owCatchVisibleAreaMode = (mode) => {
        this.visibleAreaMode = mode === 'on' || mode === 'off' ? mode : 'auto'
        this.updateVisibleArea()
      }
      w.__owCatchLayerVisible = (label, visible) => {
        const layer = this.visibleArea.children.find((c) => c.label === label && label.startsWith('catch-'))
        if (!layer) return false
        layer.visible = visible
        return true
      }
    }
  }

  static async create(stage: Container, initialWidth: number, initialHeight: number, options?: RendererOptions): Promise<CatchPlayfieldRenderer> {
    // 19f-b（「审 2a 后」第 1 条）：图集在载入期烘好（页面会话里只烘一次，`argonAtlasBake.ts` 缓存），不放在首次判定时；
    // 与皮肤纹理的加载并行。worker 起不来时同一条路径退到分帧。
    const atlasBake = startArgonAtlasBake()
    const parts = await loadCatchSkinParts(currentSkin)
    const atlas = new ArgonAtlasTextures(await atlasBake)
    return new CatchPlayfieldRenderer(stage, initialWidth, initialHeight, parts.textures, parts.catcherVisuals, atlas, parts.comboFont, options?.visibility)
  }

  /**
   * 48u：游玩中改「谱面皮肤」「谱面颜色」（`ModeRenderer.prepareSkinSwap`）。按目标开关下的快照装好果实贴图、接盘帧组与连击数字体，返回的函数在换层提交的同步块里换上。
   * 果实、盘上、掉落、残影、接盘每帧都按 `textures` / `catcherVisuals` 与当前皮肤的连击色重画（`applyLook`、`resolveCatcherVisual`），所以只需换掉两张表的内容；
   * 连击数按新字体重建场景图，计数与动画的状态（模型）接着用（官方 `CatchComboDisplay.SkinChanged` 换掉计数器后 `UpdateCombo(currentCombo)`，`CatchComboDisplay.cs:46-50`）。
   */
  async prepareSkinSwap(skin: ComposedSkin): Promise<() => void> {
    const parts = await loadCatchSkinParts(skin)
    return () => {
      this.textures.clear()
      for (const [name, texture] of parts.textures) this.textures.set(name, texture)
      this.catcherVisuals.clear()
      for (const [name, visual] of parts.catcherVisuals) this.catcherVisuals.set(name, visual)
      const prev = this.comboView
      prev?.root.destroy({ children: true })
      this.comboView = parts.comboFont ? this.createComboView(parts.comboFont, prev?.model) : null
      if (this.comboView) {
        // 层序同构造时：紧跟六层之后（`createComboView` 追加在最后，图集探针之后）。
        this.visibleArea.addChildAt(this.comboView.root, this.visibleArea.getChildIndex(this.trailsLayer) + 1)
        // 之前没有连击数（皮肤没有字体）：新建的模型下一帧按 ruleset 的当前连击对齐（走 `updateComboCounter` 前的倒带分支）。
        if (!prev) this.comboLastTimeMs = Infinity
      }
    }
  }

  /** 17e：catch 的玩法区提供用户光标，光标本身是空的（`CatchPlayfield.cs:54`、`CatchCursorContainer.cs:13`）：悬停在玩法区上时什么光标也不画、菜单光标也收起。 */
  readonly providesCursor = true

  /** 17e：悬停区只看横向，落在玩法区的宽度内（`CatchPlayfield.cs:37-39`：把 Y 换成玩法区纵向中心再判）。`originX` 是 osu x = 0 的画布位置，玩法区宽 512 osu px。 */
  cursorProviderContains(canvasX: number, _canvasY: number): boolean {
    return canvasX >= this.transform.originX && canvasX <= this.transform.originX + PLAYFIELD_WIDTH * this.transform.scale
  }

  resize(width: number, height: number): void {
    this.canvasWidth = width
    this.canvasHeight = height
    this.transform = computeTransform(width, height)
    this.updateVisibleArea()
    this.flField?.resize(width, height)
  }

  /** 19h-b：按画布尺寸决定「Visible area」遮罩挂不挂、矩形多大。幂等；只在 `clips`（或被钩子强制）时挂上，否则摘掉。 */
  private updateVisibleArea(): void {
    const area = computeVisibleArea(this.canvasWidth, this.canvasHeight)
    if (this.visibleAreaMode === 'off' || (this.visibleAreaMode === 'auto' && !area.clips)) {
      this.unmountVisibleAreaMask()
      return
    }
    // 横向铺满整个画布（官方：容器横向不裁，两侧的打击爆炸才不会被切掉）；纵向 [top, bottom]。
    const g = this.visibleAreaMask ?? new Graphics()
    this.visibleAreaMask = g
    g.clear()
    g.rect(0, area.top, this.canvasWidth, area.bottom - area.top).fill(0xffffff)
    if (g.parent !== this.visibleArea) this.visibleArea.addChild(g)
    this.visibleArea.mask = g
  }

  private unmountVisibleAreaMask(): void {
    const g = this.visibleAreaMask
    if (!g) return
    this.visibleArea.mask = null
    g.removeFromParent()
    g.destroy()
    this.visibleAreaMask = null
  }

  /** catch 是"输入自挂"模式（见 `input.ts` 头注释）——真正驱动接盘移动的是
   *  `modes/catch/input.ts` 的 `attachCatchInput`，经 `registry.ts` 的 `attachModeSpecificInput`
   *  单独挂上，不经过这条画布点击管线。**恒返回 `null`**（25b 号票正文第 5 条）：早先这里返回过
   *  一个 `pressed:false` 的哨兵动作，想法是"即使漏接线也不崩"；但 `attachCatchInput` 接上之后，
   *  一次 `pointerdown` 会同时产生这里的哨兵（"dash 松开"）与真管线的按下（"dash 按下"），两者
   *  谁后处理谁赢——从安全网变成了真正的 bug 源。`Gameplay.svelte` 见到 `null` 直接跳过转发。 */
  toModelInput(canvasX: number, _canvasY: number, timeMs: number, _kind: 'down' | 'move' | 'up'): CatchInputEvent | CatchPositionEvent | null {
    // 22g：RX（`CatchModRelax.cs:62-65`）——接盘位置 = 鼠标横坐标 / 接盘区宽度 × 512；接盘区覆盖整个玩法区，`originX` 是 osu x = 0 的画布位置。
    // 夹到 [0, 512] 由 ruleset 的 `SetCatcherPosition` 做。只在开着 RX 时有值，其余一律 `null`（见上）。
    if (!this.relaxMouse) return null
    return { action: 'position', x: (canvasX - this.transform.originX) / this.transform.scale, timeMs }
  }

  /** 22g：Relax 开着（`CatchRuleset.relaxMouse`）——`toModelInput` 把鼠标位置当接盘位置。每次 `render` 从 ruleset 读，游玩屏不需要认识它。 */
  private relaxMouse = false

  /** #158：Rotten Fruits 开着（`CatchRuleset.rottenFruits`），每次 `render` 从 ruleset 读。开着时：物件换色、判定后弹出 500 ms（`rottenFruitsLook.ts`），
   *  不放盘、不出打击发光（`CatchModRottenFruits.cs:42-53`），接住（= 漏接）时留 Fail 残影（`:65-68`）。 */
  private rottenFruits = false
  /** #158：每次判定抽一次的旋转目标（官方 `RNG.NextSingle(-50, 50)`，不带种子，`:95`）；判定时刻变了（seek 后重新判定）就重抽。 */
  private readonly rottenFruitsRotation = new WeakMap<CatchObjectState, { readonly judgedAtMs: number; readonly deg: number }>()
  /** #158：已经留过 Fail 残影的物件；判定被撤销时移出。 */
  private readonly rottenFruitsTrailSpawned = new Set<CatchObjectState>()
  /** #158：按顶层物件序号（`indexInBeatmap`）分组的物件，`objects` 换了才重建。果汁流 / 香蕉雨的嵌套物件是它们的孩子（颜色相乘、随父物件淡出）。 */
  private rottenFruitsGroups: { readonly source: readonly CatchObjectState[]; readonly byIndex: Map<number, CatchObjectState[]> } | null = null

  render(ruleset: ModeRuleset, trackTimeMs: number): void {
    const catchRuleset = ruleset as CatchRuleset
    this.relaxMouse = catchRuleset.relaxMouse
    this.rottenFruits = catchRuleset.rottenFruits
    const objects = catchRuleset.objectStates
    this.lastObjects = objects
    this.lastFailTrackTimeMs = trackTimeMs
    const transform = this.transform
    const circleSize = catchRuleset.circleSizeForRender
    // 19h-a：下落时长的唯一出处——ruleset 在 `loadBeatmap` 里按改后的 AR 算好的模型，本帧读一次，往下传参。
    const fall = catchRuleset.fallModelForRender
    this.lastFallModel = fall
    const stillVisible = this.stillVisibleObjects
    stillVisible.clear()

    for (const o of objects) {
      // 存活起点 = `S − L`（`catchFall.ts`，官方 `ScrollingHitObjectContainer.cs:237-242`）；可见窗口由 `catchHitState.ts` 的 `hitStateVisible` 给。
      const appearAt = catchLifetimeStartMs(o.time, fall)
      // 判定时刻取 `judgedAtMs`（检测到判定的那一刻），不取物件名义时刻 `o.time`：暂停态 seek 按 1000/60 ms 分步推进，二者可差一帧。
      const judgedAtMs = o.judged ? (o.judgedAtMs ?? o.time) : null
      // D65：命中判定瞬间从下落层消失（盘上的缩小副本由 `updateCatchStackAndDrops` 另画）；漏接从判定瞬间起 250 ms 线性淡出，期间继续下落。
      // #158：Rotten Fruits 下命中与漏接都在判定后再画 500 ms（官方 `FadeIn()` 盖掉默认的消失 / 淡出，`Expire()` 定在动画结束），见 `rottenFruitsLook.ts`。
      const rf = this.rottenFruits ? this.rottenFruitsLookOf(objects, o, judgedAtMs, trackTimeMs) : null
      let visible = rf ? trackTimeMs >= appearAt && rf.visible : hitStateVisible(appearAt, judgedAtMs, isHitResult(o), trackTimeMs)
      // 保护（2a 报告 §4）：未判定的物件超过 `o.time + MISS_FADE_MS` 仍不渲染——seek 竞态或 ruleset 落后于时钟时不残留下落物。
      if (judgedAtMs === null && trackTimeMs > o.time + MISS_FADE_MS) visible = false
      if (!visible) continue
      stillVisible.add(o)

      let visual = this.assigned.get(o)
      if (!visual) {
        visual = this.acquire()
        this.assigned.set(o, visual)
      }

      this.updateVisual(visual, o, trackTimeMs, transform, circleSize, fall, rf)
      // 21e 1b-A2：物件自己的画面（`placeVisual` 写完位置、缩放、旋转）更新完之后再套掉落。
      if (this.failBook.active) this.applyFailDrop(visual, o, trackTimeMs, transform, fall)
    }

    for (const [key, visual] of this.assigned) {
      if (stillVisible.has(key)) continue
      this.assigned.delete(key)
      this.release(visual)
    }

    const catcherTint = this.renderCatcher(catchRuleset, transform, trackTimeMs)
    this.lastCatcherTint = catcherTint
    // 19f-a（裁定 6）：官方 `Catcher.cs:335` 对**整个 Catcher** 做 `FadeColour(hyperDashColour, 180 ms, OutQuint)`，它的子节点
    // （`CaughtObjectContainer` = 盘上物件、`body`、`hitExplosionContainer` = 打击爆炸，`Catcher.cs:147-165`）的颜色都乘上它；
    // `DroppedObjectContainer` 不是 Catcher 的子节点，不染。这里把接盘本帧的颜色乘进盘上层与爆炸层的 `tint`
    // （Pixi 容器 tint 逐层相乘，子节点自己的 combo 色不动），Argon 与 `.osk` 两条路径共用。
    this.plateStackLayer.tint = catcherTint
    this.hitExplosionLayer.tint = catcherTint
    if (this.rottenFruits) this.spawnRottenFruitsTrails(objects, circleSize)
    this.updateAndRenderTrails(catchRuleset, transform, trackTimeMs)
    this.updateCatchStackAndDrops(catchRuleset, transform, trackTimeMs)
    this.updateComboCounter(catchRuleset, transform, trackTimeMs)
    // 21e 1b-A2：只淡物件层（官方 `HitObjectContainer`，`FailAnimationContainer.cs:133`）：下落中的物件。接盘（`catcherLayer`）、盘上的果实（`plateStackLayer`）、
    // 掉落的果实（`droppedLayer`）、打击发光（`hitExplosionLayer`）、残影（`trailsLayer`）都不是 `HitObjectContainer` 的孩子，不淡、不掉。
    // 物件层里只有 `objectsNormal` 与 `objectsAdd` 两个子层，它们只装下落中的物件的两条平行链，没有别的东西。
    if (this.failBook.active) this.objectsLayer.alpha = this.failBook.layerAlpha(trackTimeMs)
    this.updateFlashlight(catchRuleset, transform, trackTimeMs)
  }

  /** 39e：建接盘区连击数的场景图（官方 `LegacyCatchComboCounter`：爆开副本在下、计数器在上，两个 `LegacyRollingCounter` 居中叠放）。48u：换层重建时传入旧的模型接着用。 */
  private createComboView(font: LegacyFontKit, model: LegacyCatchComboCounterModel = new LegacyCatchComboCounterModel()): ComboCounterView {
    const root = new Container()
    root.label = 'comboDisplay'
    root.visible = false
    const explosion = new LegacyGlyphRow(font, false)
    explosion.container.blendMode = 'add' // 官方 `Blending = BlendingParameters.Additive`
    const counter = new LegacyGlyphRow(font, false)
    root.addChild(explosion.container, counter.container)
    this.visibleArea.addChild(root)
    explosion.setText('0')
    counter.setText('0')
    return { model, root, explosion, counter, lastCounterCount: 0, lastExplosionCount: 0 }
  }

  /** 39e：HUD 显示状态变了，连击数跟着淡入淡出（`ModeRenderer.setHudVisible`）。 */
  setHudVisible(visible: boolean, trackTimeMs: number): void {
    this.comboView?.model.setHudVisible(trackTimeMs, visible)
  }

  /** 39e：每帧把连击数的变换模型写进场景图。向后跳转时先把模型对齐到当前连击（官方 `IsRewinding`：`UpdateCombo` 只记值并隐藏）。 */
  private updateComboCounter(ruleset: CatchRuleset, transform: { originX: number; originY: number; scale: number }, trackTimeMs: number): void {
    const view = this.comboView
    if (!view) return
    const model = view.model
    model.update(trackTimeMs)
    const alpha = model.rootAlpha * model.hudAlpha
    const root = view.root
    root.visible = alpha > 0
    root.alpha = alpha
    const centre = toCanvas(transform, ruleset.catcherX, CATCHER_LINE_Y - COMBO_COUNTER_RISE)
    root.position.set(centre.x, centre.y)
    root.scale.set(COMBO_COUNTER_SCALE * transform.scale)
    if (model.counterCount !== view.lastCounterCount) {
      view.lastCounterCount = model.counterCount
      view.counter.setText(String(model.counterCount))
    }
    if (model.explosionCount !== view.lastExplosionCount) {
      view.lastExplosionCount = model.explosionCount
      view.explosion.setText(String(model.explosionCount))
    }
    view.counter.container.scale.set(model.counterScale)
    const explosion = view.explosion.container
    explosion.scale.set(model.explosionScale)
    explosion.alpha = model.explosionAlpha
    explosion.tint = model.explosionColour ?? 0xffffff
  }

  /** 测试钩子 `window.__owLegacyGlyphs()` 的读数（见 `skin/legacyGlyphHook.ts`）：连击数的根（alpha 为根 alpha × HUD alpha）、计数器、爆开副本，读自真实的 Pixi 对象。没有连击数字体时没有条目。 */
  private legacyGlyphSnapshot(): LegacyGlyphSnapshot {
    const entries: LegacyGlyphReading[] = []
    const view = this.comboView
    if (view) {
      entries.push({ mount: 'catchComboRoot', key: 'root', kind: 'glyphs', text: '', alpha: view.root.alpha, scale: view.root.scale.x, glyphs: [], bounds: null })
      for (const [mount, row] of [
        ['catchCombo', view.counter],
        ['catchComboExplosion', view.explosion],
      ] as const) {
        const r = row.read()
        entries.push({ mount, key: 'counter', kind: 'glyphs', text: r.text, alpha: r.alpha, scale: r.scale, glyphs: r.glyphs, bounds: r.bounds, tint: row.container.tint as number })
      }
    }
    return { mode: 'catch', entries }
  }

  /** 22h-2：FL 层每帧一次。中心 = 接盘位置（`CatchModFlashlight.cs:64`，与 `renderCatcher` 同一点），单位 = osu!pixel × `transform.scale`。
   *  没有 FL 时整段不执行。 */
  private updateFlashlight(ruleset: CatchRuleset, transform: { originX: number; originY: number; scale: number }, trackTimeMs: number): void {
    const field = this.flField
    const driver = this.flDriver
    if (!field || !driver) return
    const isBreak = visibilityIsBreakTime(this.visibility.breaks, trackTimeMs, this.visibility.gameplayStartTimeMs, ruleset.isComplete())
    const sizeUnits = driver.update(trackTimeMs, ruleset.currentCombo, isBreak)
    const centre = toCanvas(transform, ruleset.catcherX, CATCHER_LINE_Y)
    field.place(centre.x, centre.y, sizeUnits * transform.scale, 0)
  }

  // -----------------------------------------------------------------------------------------
  // 21e 1b-A2：实况失败时的物件掉落与物件层淡出（官方 `FailAnimationContainer.cs:133`、`:194-229`，规则与出处见 `shared/failDrop.ts`）
  // -----------------------------------------------------------------------------------------
  //
  // **顶层物件 = 官方 `HitObjectContainer.AliveEntries` 里的物件**：单个果实（`DrawableFruit`），或整条果实串（`DrawableJuiceStream`）、整场香蕉雨（`DrawableBananaShower`）；
  // 串里的果实、水滴、小水滴、香蕉是嵌套物件，跟着父物件走（`:194-219`）。本仓每个嵌套物件是 `objectStates` 里独立的一条，它们共享 `indexInBeatmap`
  // （`convert.ts` 的 `CatchGameplayObject.indexInBeatmap`，对应官方 `CatchBeatmapProcessor.PostProcess` 的顶层物件序号），分组规则：
  //   - 整张谱里这个序号只出现一次、且 `kind === 'fruit'`：单个果实，绕自己的中心（`DrawablePalpableCatchHitObject.cs:49` `Origin = Anchor.Centre`）；
  //   - 其余：果实串或香蕉雨，整串一个枢轴——物件区左边缘（x = 0）、串的开始时刻（组里最早的 `time`）所在高度（`DrawableJuiceStream.cs:22-23`、`DrawableBananaShower.cs:22-23`
  //     `Origin = BottomLeft`，`DrawableCatchHitObject.cs:32` `Anchor = BottomLeft`；`ScrollingHitObjectContainer.cs:262-268` 把有时长的物件的高度设成它的滚动长度，盒子的底边在开始时刻）。
  //
  // **有下移，且套用之后不再随滚动下落**（leader 2026-10-28 更正 brief，回源核过 `CompositeDrawable.cs:907-949`）：每帧顺序是 `UpdateAfterChildrenLife()`（:920，滚动容器写 Y）在子物件的
  // `UpdateSubTree()`（:936，物件自己的 `UpdateTransforms()`）之前，所以滚动容器先写 Y，`MoveTo` 变换后写整个 `Position`，变换没到终点之前每帧都重写。结果：
  // 被套用的顶层物件位置固定在套用那一帧（起点值在变换第一次 Apply 时读，`TargetGroupingTransformTracker.cs:153-156`），再按进度下移 400，不再随滚动下落。
  // 所以这里每组在**第一次套用的那一帧**记下枢轴 `pivot0`（画布像素），之后不再随滚动更新；每帧部件位置 = `pivot0 + (0, 400·画布缩放·p) + s·R(θp)·(部件位置 − 这一帧按滚动算出的枢轴)`
  // （嵌套部件相对父物件的偏移不随时间变，所以用当前帧的「部件 − 当前枢轴」就是套用那一刻的相对位置；单个果实的相对位置是 0，结果就是停在原地往下掉）。
  // 部件自身旋转加 θ·p、自身缩放乘 s（官方 `RotateTo`、`ScaleTo` 作用在整个物件上）。还没被套用的物件照常滚动，第一次被画出来的那一帧才冻结。

  /** 这个部件所属的顶层物件（组）：状态簿的键、是不是单个果实、组里最早的 `time`。分组表按 `objectStates` 数组算一次，数组换了才重算。 */
  private failGroupInfo(o: CatchObjectState): { readonly single: boolean; readonly key: string; readonly earliestTimeMs: number } {
    const objects = this.lastObjects
    if (this.failGroupsFor !== objects || this.failGroups === null) {
      const groups = new Map<number, FailGroup>()
      for (const x of objects) {
        const g = groups.get(x.indexInBeatmap)
        if (g) {
          g.count += 1
          if (x.time < g.earliestTimeMs) g.earliestTimeMs = x.time
        } else {
          groups.set(x.indexInBeatmap, { count: 1, earliestTimeMs: x.time, keyFruit: `fruit:${x.indexInBeatmap}`, keyGroup: `group:${x.indexInBeatmap}` })
        }
      }
      this.failGroups = groups
      this.failGroupsFor = objects
    }
    const g = this.failGroups.get(o.indexInBeatmap)
    // 理论上不会缺（`o` 就来自 `objectStates`）；缺了就把它当单个果实。
    if (!g) return { single: true, key: `fruit:${o.indexInBeatmap}`, earliestTimeMs: o.time }
    const single = g.count === 1 && o.kind === 'fruit'
    return { single, key: single ? g.keyFruit : g.keyGroup, earliestTimeMs: g.earliestTimeMs }
  }

  /**
   * 失败开始 / 返回键终态 / 复原。`state` 的含义见 `ModeRenderer.setFailDrop`。第一次传非 null 时，失败那一刻已在场的顶层物件（组）各记一条（起点就是失败那一刻），
   * 之后才进场的在它第一次被渲染的那一帧记下起点。枢轴在第一次套用的那一帧（下一次 `render()`）冻结。
   */
  setFailDrop(state: { failStartTrackMs: number; terminal: boolean } | null): void {
    if (state === null) {
      this.failBook.set(null)
      this.failPivots.clear()
      this.objectsLayer.alpha = 1
      // 在场部件的容器当场复原成 `placeVisual` 写的值：位置回到自然位置，缩放回到画布缩放，旋转回到外层旋转（恒 0）。
      for (const v of this.assigned.values()) {
        if (!v.failApplied) continue
        v.container.position.set(v.failNaturalX, v.failNaturalY)
        v.addContainer.position.set(v.failNaturalX, v.failNaturalY)
        v.container.scale.set(this.transform.scale)
        v.addContainer.scale.set(this.transform.scale)
        v.container.rotation = 0
        v.addContainer.rotation = 0
        v.failApplied = false
      }
      return
    }
    this.failBook.set(state, this.failBook.active ? undefined : this.presentFailKeys())
  }

  /** 失败开始那一刻已经在场（最近一次渲染里分配到视觉）的顶层物件（组）的键。 */
  private presentFailKeys(): string[] {
    const keys = new Set<string>()
    for (const o of this.assigned.keys()) keys.add(this.failGroupInfo(o).key)
    return [...keys]
  }

  /** 给一个下落中的部件套掉落（`placeVisual` 已写完位置、缩放、旋转）。 */
  private applyFailDrop(visual: ObjectVisual, o: CatchObjectState, trackTimeMs: number, transform: { originX: number; originY: number; scale: number }, fall: CatchFallModel): void {
    const info = this.failGroupInfo(o)
    const record = this.failBook.recordFor(info.key, trackTimeMs)
    const pose = failDropPose(this.failBook.progressOf(record, trackTimeMs), record.thetaDeg, FAIL_DROP_OFFSET_Y * transform.scale)
    // 部件自己的自然位置（`placeVisual` 这一帧写的）。
    const nx = visual.container.position.x
    const ny = visual.container.position.y
    visual.failNaturalX = nx
    visual.failNaturalY = ny
    visual.failApplied = true
    // 这一帧按滚动算出的枢轴：单个果实是自己的中心；整串是物件区左边缘、组里最早 time 的滚动高度。
    let px = nx
    let py = ny
    if (!info.single) {
      const p = toCanvas(transform, 0, catchFallY(info.earliestTimeMs, trackTimeMs, fall))
      px = p.x
      py = p.y
    }
    // 第一次套用的这一帧冻结枢轴（官方变换的起点值在第一次 Apply 时读，之后每帧整体写 Position，滚动不再起作用）。
    let pivots = this.failPivots.get(info.key)
    if (!pivots) {
      pivots = { x: px, y: py, fx: px, fy: py }
      this.failPivots.set(info.key, pivots)
    } else {
      pivots.x = px
      pivots.y = py
    }
    // 位置 = 冻结的枢轴 + (0, 下移) + s·R(θp)·(部件位置 − 这一帧的枢轴)。
    const moved = failRotateScaleAbout(px, py, nx, ny, pose.rotationRad, pose.scaleFactor)
    const x = pivots.fx + (moved.x - px)
    const y = pivots.fy + pose.offsetY + (moved.y - py)
    visual.container.position.set(x, y)
    visual.addContainer.position.set(x, y)
    // 自身旋转加 θ·p、自身缩放乘 s（外层旋转 `placeVisual` 写的是 0，缩放是画布缩放）。
    visual.container.rotation += pose.rotationRad
    visual.addContainer.rotation += pose.rotationRad
    visual.container.scale.set(visual.container.scale.x * pose.scaleFactor)
    visual.addContainer.scale.set(visual.addContainer.scale.x * pose.scaleFactor)
  }

  /** 测试钩子 `window.__owFailObjects()` 的读数（见 `failDropHook.ts`）：每个有记录的顶层物件（组）一条；部件读数读真实的 Pixi 容器。 */
  private failDropSnapshot(): FailDropSnapshot {
    const book = this.failBook
    const objects: FailDropObjectReading[] = []
    for (const [key, record] of book.entries()) {
      const parts: FailDropPartReading[] = []
      for (const [o, v] of this.assigned) {
        if (this.failGroupInfo(o).key !== key) continue
        parts.push({
          kind: o.kind,
          timeMs: o.time,
          naturalX: v.failNaturalX,
          naturalY: v.failNaturalY,
          containers: [readFailDropContainer('normal', v.container), readFailDropContainer('add', v.addContainer)],
        })
      }
      const pivots = this.failPivots.get(key)
      objects.push({
        key,
        kind: key.startsWith('fruit:') ? 'fruit' : 'group',
        thetaDeg: record.thetaDeg,
        dropStartTrackMs: record.dropStartTrackMs,
        progress: book.progressOf(record, this.lastFailTrackTimeMs),
        pivot: pivots ? { x: pivots.x, y: pivots.y } : null,
        pivotFrozen: pivots ? { x: pivots.fx, y: pivots.fy } : null,
        live: parts.length > 0,
        containers: [],
        parts,
      })
    }
    return {
      mode: 'catch',
      trackTimeMs: this.lastFailTrackTimeMs,
      failStartTrackMs: book.failStartTrackMs,
      terminal: book.terminal,
      layerAlpha: this.objectsLayer.alpha,
      canvasScale: this.transform.scale,
      objects,
    }
  }

  /** 22h-2 测试钩子 `window.__owVisibility()` 的读数（见 `visibilityHook.ts`）：真实 Pixi 状态，调用时才分配。物件 alpha 读自下落层容器。 */
  private visibilitySnapshot(): VisibilitySnapshot {
    return {
      mode: 'catch',
      trackTimeMs: this.lastCatchRenderTrackTimeMs,
      hidden: this.visibility.hidden,
      objects: [...this.assigned].map(([o, v]) => ({
        kind: o.kind,
        index: o.indexInBeatmap,
        time: o.time,
        alpha: v.container.alpha,
        visible: v.container.visible,
        x: v.container.position.x,
        y: v.container.position.y,
      })),
      flashlight: this.flField && this.flDriver ? { ...this.flField.snapshot(), targetSizeUnits: this.flDriver.target } : null,
      cover: null,
    }
  }

  private updateVisual(
    visual: ObjectVisual,
    o: CatchObjectState,
    trackTimeMs: number,
    transform: { originX: number; originY: number; scale: number },
    circleSize: number,
    fall: CatchFallModel,
    rf: RottenFruitsLook | null = null,
  ): void {
    // 19f 裁定 B：位置不封顶、没有 `judged` 钳位——漏接物件照官方（`ConstantScrollAlgorithm`）在淡出期间继续往下落；19h 裁定 2：也没有下限钳位。
    const pos = toCanvas(transform, o.x, catchFallY(o.time, trackTimeMs, fall))
    // D65（19f 裁定 A）：官方 Miss = `FadeOut(250).RotateTo(Rotation * 2, 250, Easing.Out)`，外层 `Rotation` 恒为 0，`RotateTo` 是空操作，
    // 实际只有 250 ms 线性淡出；Hit = 零时长 `FadeOut()`（本帧已不在下落层，见 `render()` 的 `hitStateVisible`）。外层旋转恒为 0。
    // 22h-2：HD 乘 `catchHdAlpha`（`CatchModHidden.cs:55-59`；每个物件用自己的 StartTime，P 取下落模型的 `timePreemptMs`，19h）。非 HD 不乘。
    const hdAlpha = this.visibility.hidden ? catchHdAlpha(trackTimeMs, o.time, fall.timePreemptMs) : 1
    // #158：Rotten Fruits 判定后的 `FadeIn()`（`CatchModRottenFruits.cs:86`）把这一刻之前排下的 alpha 变换（命中消失、漏接淡出、HD 淡出）都盖掉，之后只剩父物件的淡出。
    const rfJudged = rf !== null && o.judged && o.judgedAtMs !== null && trackTimeMs >= o.judgedAtMs
    const alpha = rf ? rf.alpha * (rfJudged ? 1 : hdAlpha) : hitStateAlpha(o.judged ? (o.judgedAtMs ?? o.time) : null, isHitResult(o), trackTimeMs) * hdAlpha

    // 19f-b（裁定 D）：外层变换（倾斜 / 自旋 / 香蕉缩放旋转）在 `scaler` 上，与皮肤无关，两条路径都做。
    // 进度原点是 `S − P`（19h 裁定 3，`catchOuterTransform.ts` 头注释）；漏接物件的 `isHit` 为 false ⇒ 香蕉进度不封顶、继续外推。
    const outer = outerTransformAt(o.kind, o.time, csScaleNoFudge(circleSize), trackTimeMs, fall.timePreemptMs, o.judged && isHitResult(o))
    const rotationRad = (outer.rotationDeg * Math.PI) / 180
    // #158：Rotten Fruits 的外层缩放与旋转在物件 drawable 自己身上（`ScalingContainer` 外面），颜色也是；不开时缩放 1、旋转 0、白色。
    placeVisual(visual, pos.x, pos.y, transform.scale * (rf ? rf.scale : 1), rf ? (rf.rotationDeg * Math.PI) / 180 : 0, alpha, rotationRad, outer.scaleMultiplier)
    const tint = rf ? rf.tint : 0xffffff
    if (visual.container.tint !== tint) {
      visual.container.tint = tint
      visual.addContainer.tint = tint
    }

    applyLook(
      visual,
      {
        kind: o.kind,
        comboIndexWithOffsets: o.comboIndexWithOffsets,
        indexInBeatmap: o.indexInBeatmap,
        sourceObject: o,
        isHyper: o.hyperDashTarget !== null,
        outerScale: outer.scaleMultiplier,
        scalerRotationRad: rotationRad,
        circleSize,
        trackTimeMs,
        // blob 层转速的起点 = 存活起点 `S − L`（19h 裁定 3 / Q5：官方是池化实例首次 Update，没有严格起点，取存活起点语义最干净）。
        originMs: catchLifetimeStartMs(o.time, fall),
        flareAlpha: o.kind === 'banana' ? bananaFlareAlpha(o.time, trackTimeMs, fall.lifetimeLeadMs) : null,
      },
      this.textures,
    )
  }

  /** 返回接盘本帧的颜色（hyperdash 染色），供 `render()` 乘进盘上层与爆炸层。 */
  private renderCatcher(ruleset: CatchRuleset, transform: { originX: number; originY: number; scale: number }, trackTimeMs: number): number {
    const pos = toCanvas(transform, ruleset.catcherX, CATCHER_LINE_Y)
    const hyperColours = resolveHyperDashColours()
    // 39c 修复轮 6：瞬切改成官方的 180ms OutQuint 渐变——见 `hyperDashCatcherTint` 头注释。
    const colour = hyperDashCatcherTint(ruleset.isHyperDashing, ruleset.hyperDashTransitionStartMs, ruleset.hyperDashTransitionStartFraction, trackTimeMs, hyperColours.catcher)
    // 39c 修复轮 6（核实报告第 5 轮复核第 4 项第 1 条）：官方 `Catcher.cs:353-355` 接盘按最后移动
    // 方向水平镜像（`CatchRuleset.catcherVisualDirection`，1=朝右不镜像，-1=朝左镜像）——对贴图
    // 路径与无皮肤时的 Argon 接盘节点都要套用（`placeArgonCatcherNode` 的 `direction` 参数；Argon 接盘形状左右对称，
    // 镜像后视觉上是 no-op，但保持两条路径同一条纪律，不是只修贴图路径）。
    const visualDirection = ruleset.catcherVisualDirection

    // 39c 修复轮 3：`[General] Version` 未声明时官方回落 1（`resolveCatcherVisual` 头注释同一处
    // 出处），`currentSkin.getConfig` 在没有导入皮肤/皮肤没写这一行时也返回 `undefined`，这里补
    // 同一个默认值，不是另造语义。
    const legacyVersion = currentSkin.getConfig<number>('Version') ?? 1
    const visual = resolveCatcherVisual(this.catcherVisuals, ruleset.catcherAnimationState, legacyVersion)
    if (visual) {
      const animationFramerateConfig = currentSkin.getConfig<string>('AnimationFramerate')
      const frameLengthMs = catcherFrameLengthMs(visual.frames.length, animationFramerateConfig)
      const frameIndex = catcherFrameIndex(trackTimeMs, visual.frames.length, frameLengthMs)
      const catcherTexture = visual.frames[frameIndex]!

      // 39c 修复轮 3：`@2x` 贴图的官方"显示尺寸"是原生像素除以 `ScaleAdjust`（`SkinSource.
      // getTextureScale` 头注释引的 framework `Texture.DisplayWidth/Height` 公式）——`Sprite`
      // 的 `AutoSizeAxes` 撑开用的正是这个"除过 scale"的尺寸，不是 Pixi 这里读到的原生像素。
      // 必须在**两处**都用这个换算后的尺寸：接盘显示宽高、以及下面的锚点分数（核实报告第 2 轮
      // 复核 P1 探针实测过——只修尺寸不修锚点，64×32 换成 @2x 128×64 时判定线深度会从 50% 错误
      // 地变成 25%，因为锚点分数是对原生高度算的）。
      const effectiveWidthPx = catcherTexture.width / visual.scale
      const effectiveHeightPx = catcherTexture.height / visual.scale

      // `catcherSprite` 直接挂在 `stage` 下（不像下落物件那样套一层按 `transform.scale` 缩放的
      // `container`），所以这里的目标宽高要一次性换算成画布像素。**不拉伸到盘宽**（核实报告第 1
      // 轮复核第 4 条）：官方接盘显示尺寸 = 原生贴图尺寸（已按 @2x 换算）× `CATCHER_NATIVE_SCALE`
      // （`LegacyCatcher.cs:22` 的 `0.5*0.7`）× `catcherScale(CS)`（`Catcher.cs:318`（19b 修复轮 3 订正行号）的
      // `calculateScale`，`Catcher.ApplyDifficulty` 把它乘进整个接盘容器的 `Scale`）——两层缩放都
      // 与 osu!pixel↔画布换算无关，只在最后统一乘 `transform.scale` 转成画布像素。
      const displayScale = CATCHER_NATIVE_SCALE * catcherScale(ruleset.circleSizeForRender) * transform.scale
      const widthPx = effectiveWidthPx * displayScale
      const heightPx = effectiveHeightPx * displayScale
      // 官方 `TopCentre` + `OriginPosition.Y = 16`（`CATCHER_ORIGIN_Y_STABLE_PX` 头注释）：
      // origin 落在贴图**显示**高度（已除过 @2x）的 16px 处，换算成 Pixi 的 `anchor.y`（0..1
      // 高度分数）就是 `16 / effectiveHeight`。这个比例不随后续整体缩放（`transform.scale`/
      // `catcherScale(CS)`）改变。
      const anchorY = catcherOriginYFraction(effectiveHeightPx)
      this.catcherSprite.texture = catcherTexture
      this.catcherSprite.tint = colour
      this.catcherSprite.anchor.set(0.5, anchorY)
      this.catcherSprite.width = widthPx
      this.catcherSprite.height = heightPx
      // `anchor.x=0.5` 已经把精灵的水平中心对准 `pos.x`——`scale.x` 变号等价官方 `body.Scale.X =
      // (int)VisualDirection`，围绕自己的中心镜像。Pixi 的 `width` setter 恒把 `scale.x` 设成正值
      // （`.width` 的 getter 读回来也恒为正，取 `Math.abs`），所以这里必须在设完 `width` 之后再乘
      // 方向符号，顺序不能颠倒。
      this.catcherSprite.scale.x = Math.abs(this.catcherSprite.scale.x) * visualDirection
      this.catcherSprite.position.set(pos.x, pos.y)
      this.catcherSprite.visible = true
      this.catcherArgon.container.visible = false
    } else {
      // 19f-a：没有可用的皮肤接盘贴图时画 Argon 接盘（`ArgonCatcher.cs`：板条 + 两个 bumper + 两条半透明长线）。
      // 持久几何（构造时一次建好），每帧只改 position / scale / tint；`colour` 是 hyperdash 染色。
      placeArgonCatcherNode(this.catcherArgon, pos.x, pos.y, argonCatcherPxPerUnit(ruleset.circleSizeForRender, transform.scale), visualDirection, colour, 1)
      this.catcherSprite.visible = false
    }
    return colour
  }

  /** 19d 号票：盘上堆叠/清盘/打击发光的每帧处理——官方 Catcher 的 CaughtObjectContainer +
   *  DroppedObjectContainer + hitExplosionContainer 三条管线。 */
  private updateCatchStackAndDrops(ruleset: CatchRuleset, transform: { originX: number; originY: number; scale: number }, trackTimeMs: number): void {
    // 本帧时间基准（供测试钩子 `__owCatchPlate` 过滤"视觉存活窗口"用）——见字段头注释。
    this.lastCatchRenderTrackTimeMs = trackTimeMs
    this.lastCatchRenderCatcherX = ruleset.catcherX
    this.lastCatchRenderCircleSize = ruleset.circleSizeForRender
    this.lastCatchRenderTransform = transform
    const circleSize = ruleset.circleSizeForRender
    const fall = ruleset.fallModelForRender
    const objects = ruleset.objectStates

    // 39e：向后跳转（官方 `IsRewinding`）：连击数隐藏、计数对齐到跳转后的连击；之后向前接到的果实再按正常的涨连击处理。
    if (this.comboView) {
      if (trackTimeMs < this.comboLastTimeMs) this.comboView.model.reset(ruleset.currentCombo)
      this.comboLastTimeMs = trackTimeMs
    }

    // 1. 撤销检测（seek 回退）
    this.plateEntries = this.plateEntries.filter((entry) => {
      if (!entry.sourceObject.judged) {
        const visual = this.plateAssigned.get(entry)
        if (visual) {
          this.plateAssigned.delete(entry)
          this.releasePlateVisual(visual)
        }
        this.processedJudgements.delete(entry.sourceObject)
        return false
      }
      return true
    })
    this.droppedEntries = this.droppedEntries.filter((entry) => {
      if (!entry.sourceObject.judged) {
        const visual = this.droppedAssigned.get(entry)
        if (visual) {
          this.droppedAssigned.delete(entry)
          this.releaseDroppedVisual(visual)
        }
        this.processedJudgements.delete(entry.sourceObject)
        return false
      }
      return true
    })
    // 19e（DEBTS D38）：打击发光条目的生命周期是整份谱面（见第 3 步注释），这里由 `filter`（每帧
    // 新建一个 O(notes) 数组）改为**原地压缩**（写指针覆写，只在真有删除时 `length = w`），保留顺序
    // ⇒ `startTimeMs` 有序这条不变式不受影响。⚠️ 照实记录：本步的"未判定"谓词
    // （`!entry.sourceObject.judged`）不是 `startTimeMs` 的函数，**仍是每帧一次 O(n) 扫描**，只是
    // **零分配**——不是官方 `LifetimeEntryManager` 的 O(alive)。（向后 seek 撤销的判定在实践中恰是
    // `startTimeMs` 的一段后缀，但那是 `CatchRuleset.seekTo` 的性质，本类不依赖跨模块的这条耦合。）
    {
      const entries = this.hitLightingEntries
      let w = 0
      for (let r = 0; r < entries.length; r++) {
        const entry = entries[r]!
        if (!entry.sourceObject.judged) {
          const visual = this.hitLightingAssigned.get(entry)
          if (visual) {
            this.hitLightingAssigned.delete(entry)
            this.releaseHitLightingVisual(visual)
          }
          this.processedJudgements.delete(entry.sourceObject)
          continue
        }
        entries[w++] = entry
      }
      if (w !== entries.length) entries.length = w
    }
    // 19d 号票二次订正：上面三个 filter 只清理"当前还挂在某个数组里"的条目——一个物件被清盘炸开/
    // 掉落、动画走完之后（下面第 3 步按 elapsed 到期移除），它已经不在 plateEntries/droppedEntries/
    // hitLightingEntries 任何一个数组里了，但 `processedJudgements` 里那个标记从未被清过。如果这时
    // 用户 seek 回退把它判回未判定（`o.judged=false`），三个 filter 都看不到它（它已经不在数组
    // 里），标记原样留着；之后再 seek 前进跨过它的判定点，`o.judged` 翻回 true，但
    // `processedJudgements.has(o)` 已经是 true——第 2 步会把它整个跳过，这个物件永远不会被重新
    // 放盘/生成 hit lighting。直接扫一遍整个 Set 堵上这个缺口，覆盖"条目已经自然到期"这类情况。
    for (const o of this.processedJudgements) {
      if (!o.judged) this.processedJudgements.delete(o)
    }

    // 2. 新判定处理
    for (let i = 0; i < objects.length; i++) {
      const o = objects[i]!
      if (!o.judged || o.result === null || this.processedJudgements.has(o)) continue

      this.processedJudgements.add(o)
      const isHit = isHitResult(o)
      // 39e：官方 `CatchComboDisplay.OnNewResult`——只有影响连击的结果（果实的 Great / Miss、水滴的 LargeTickHit / LargeTickMiss；小水滴与香蕉不影响）喂连击数：
      // 命中 = `ComboAtJudgement + 1`、颜色 = 物件的 AccentColour，漏接 = 0。事件时刻取这一帧的游戏时间。
      if (this.comboView && (o.kind === 'fruit' || o.kind === 'droplet')) {
        this.comboView.model.updateCombo(trackTimeMs, isHit ? (o.comboAtJudgement ?? 0) + 1 : 0, isHit ? (o.accentTint ?? comboColourTint(o)) : null)
      }
      // 2026-09-30 订正（19d 续作）：`CatchObjectKind` 只有 fruit/droplet/tinyDroplet/banana 四种
      // 取值（`convert.ts` `CatchObjectKind`），且四者都是官方 `PalpableCatchHitObject` 的具体子类
      // （Fruit/Droplet/TinyDroplet/Banana），即官方 `is DrawablePalpableCatchHitObject` 检查
      // （`Catcher.cs:212`）在本仓的等价条件恒为真——保留这个具名变量只是为了对齐官方检查的语义
      // 与注释可读性，不是真的会排除掉什么。
      // 原实现在这里排除了 tinyDroplet，理由写的是"官方 getCaughtObject 对 tinyDroplet 返回
      // null"——逐字核对 `Catcher.cs:405-421`（`getCaughtObject`，`:415 case Droplet:`、`:416
      // return caughtDropletPool.Get()`；原注释引用的行号 333-347 是错的）
      // 后证伪：C# 的 `case Droplet:` 类型模式匹配同时匹配 Droplet 与其子类 TinyDroplet
      // （`TinyDroplet : Droplet`，`TinyDroplet.cs:9`），所以 `getCaughtObject` 对 tinyDroplet
      // 返回的同样是 `caughtDropletPool.Get()`，与普通 Droplet 完全同一分支——tinyDroplet 一样会
      // 被放盘（`CaughtDroplet.StaysOnPlate=>false`，同样立刻弹开）、一样触发 hit lighting
      // （`addLighting` 只看 `result.IsHit`，不按种类过滤，`Catcher.cs:223`）。
      const isCatchable = o.kind === 'fruit' || o.kind === 'banana' || o.kind === 'droplet' || o.kind === 'tinyDroplet'

      if (isCatchable && isHit) {
        // 2026-09-30 订正 2（核实方 §1.2 第 2 条）：官方 `Catcher.cs:218` 传的是
        // `palpableObject.DisplaySize.X`（= `ScalingContainer.Size(128) * Scale`，四种物件共用同一个
        // 128 盒子），不是 piece 的显示尺寸。旧实现传 `kindRadius*2`，对 droplet/tinyDroplet 少了
        // 4/8 倍（`kindRadius` 用的是 `Default` 命名空间 piece 的半径 `OBJECT_RADIUS/4`，不是外层 128 盒子）。改用 `kindDisplaySizeX`。
        const displayRadiusPx = kindDisplaySizeX(o.kind, circleSize)
        // 2026-09-30 订正 2（核实方 §1.2 第 1 条）：官方 `computePositionInStack` 的碰撞判据比较的是
        // `caughtObjectContainer.Children[i].Position`（`Catcher.cs:393` 的 `f.Position`）——那是
        // **容器内**坐标，**不含** `caughtObjectContainer.Y = -5` 那个容器自身的偏移（`:158`，那是容器
        // 相对接盘的位置，不参与 children 坐标）。旧实现把 `localOffsetY = y - 5` 存进 entry、
        // 下一次又原样喂回 `existingPositions`，等于每个已有物件的 Y 都被平移了 -5，碰撞判据整体偏
        // 5px——5px 足以在边缘翻转 `checkDistance` 的比较。⇒ 本条数据流的 `localOffsetY` 一律是
        // **纯 stack 坐标**（`y`，不加 -5）；`-5` 只留在渲染层（`updatePlateVisual`/
        // `updateDroppedVisual` 用 `CATCHER_LINE_Y + localOffsetY + CAUGHT_OBJECT_CONTAINER_OFFSET_Y`）。
        const { x, y } = computePositionInStack(
          this.plateEntries.map((e) => ({ x: e.localOffsetX, y: e.localOffsetY })),
          o.x - ruleset.catcherX,
          displayRadiusPx,
        )
        const isHyperDashFruit = o.hyperDashTarget !== null
        const entry: CatchPlateEntry = {
          sourceObject: o,
          kind: o.kind,
          comboIndexWithOffsets: o.comboIndexWithOffsets,
          indexInBeatmap: o.indexInBeatmap,
          isHyperDashFruit,
          localOffsetX: x,
          localOffsetY: y,
        }

        // 22h-2：官方 `Catcher.cs:220-221` `if (CatchFruitOnPlate) placeCaughtObject(...)`——HD 时不放盘，随之也没有 droplet 弹开、
        // 没有清盘后的掉落与炸开；下面的打击发光（`Catcher.cs:223-224`）不受影响，照常生成。
        // #158：Rotten Fruits 也不放盘（`CatchModRottenFruits.cs:47` `CatchFruitOnPlate = false`）。
        if (!this.catchFruitOnPlate || this.rottenFruits) {
          // HD / RF：不 push 到 plateEntries / droppedEntries。
        } else if (o.kind === 'droplet' || o.kind === 'tinyDroplet') {
          // Droplet/TinyDroplet 放盘后立即弹开（两者共用 CaughtDroplet.StaysOnPlate=>false，
          // 见上面 isCatchable 头注释的订正）。
          const droppedEntry: CatchDroppedEntry = {
            sourceObject: o,
            kind: o.kind,
            comboIndexWithOffsets: o.comboIndexWithOffsets,
            indexInBeatmap: o.indexInBeatmap,
            isHyperDashFruit,
            animation: 'explode',
            startTimeMs: o.judgedAtMs!,
            worldX: ruleset.catcherX + entry.localOffsetX,
            worldYBase: CATCHER_LINE_Y + entry.localOffsetY,
            localOffsetXAtClear: entry.localOffsetX,
          }
          this.droppedEntries.push(droppedEntry)
        } else {
          this.plateEntries.push(entry)
        }

        // 打击发光：2026-09-30 订正（19d 续作）——官方 `Catcher.cs:218-224` 只调用一次
        // `computePositionInStack`，把同一个（含防碰撞抖动的）`positionInStack.X` 同时喂给
        // `placeCaughtObject` 与 `addLighting`。原实现在这里单独用 `o.x - ruleset.catcherX`
        // 重算了一遍——那是抖动之前的候选 X，与实际堆叠位置的 X 只在没有发生抖动时才碰巧相同，
        // 一旦 `computePositionInStack` 因为盘上已有物件挡住而抖动过，hit lighting 的横向位置
        // 就会跟它本该标记的那个物件的盘上位置对不齐。复用上面已经算好的 `x`（`entry.localOffsetX`
        // 与它同值，-5 只作用于 Y）。
        // 19e（leader 2026-10-05 裁定）：发光颜色 = 物件的 **AccentColour**——官方 `Catcher.cs:224`
        // `addLighting(result, drawableObject.AccentColour.Value, …)`，`DrawableHitObject.cs:574,582`
        // 令 `AccentColour = GetComboColour(skin)`，而 `Banana.cs:34` 把它覆盖成 `getBananaColour()`。
        // 旧实现用 `fallbackKindColour(…, judged=true)`（19f-b 已删除），对所有 kind 都返回连击色 ⇒ 香蕉的发光颜色错。
        // 现走 `texturedKindColour`：banana → `bananaColour(o.time)`（与香蕉本体同一取色），fruit / droplet /
        // tinyDroplet → 连击色（Droplet 未覆盖 `GetComboColour`）。
        // 69：设置「命中光效」（`Catcher.cs:172` 绑 `OsuSetting.HitLighting`，`:223` `if (hitLighting.Value) addLighting(...)`）每次命中读一次：
        // 关着就不生成；只影响之后的命中，已经生成的条目照常放完（条目在这里生成，生成后不再回头问设置）。
        // #158：Rotten Fruits 把打击发光容器整个拿掉（`CatchModRottenFruits.cs:52` `HitExplosionContainer.Expire()`）。
        if (!this.rottenFruits && getSetting(SETTINGS_SCHEMA.hitLighting)) {
          const colourTint = texturedKindColour(o.kind, o, o.time, o.accentTint)
          const lightingEntry: CatchHitLightingEntry = {
            sourceObject: o,
            startTimeMs: o.judgedAtMs!,
            comboColourTint: colourTint,
            localOffsetX: x,
            seq: this.hitLightingSeq++,
            comboAtJudgement: o.comboAtJudgement ?? 0,
            tallAnimated: o.kind !== 'droplet' && o.kind !== 'tinyDroplet',
          }
          // 19e（D38）：有序插入（常见情形即 push），维持 `startTimeMs` 升序不变式。
          insertByStartTime(this.hitLightingEntries, lightingEntry)
        }
      }

      // 清盘检查
      if (isLastInCombo(objects, i)) {
        const explode = shouldExplodeOnClear(o.kind, isHit)
        for (const plateEntry of this.plateEntries) {
          const droppedEntry: CatchDroppedEntry = {
            sourceObject: plateEntry.sourceObject,
            kind: plateEntry.kind,
            comboIndexWithOffsets: plateEntry.comboIndexWithOffsets,
            indexInBeatmap: plateEntry.indexInBeatmap,
            isHyperDashFruit: plateEntry.isHyperDashFruit,
            animation: explode ? 'explode' : 'drop',
            startTimeMs: o.judgedAtMs!,
            worldX: ruleset.catcherX + plateEntry.localOffsetX,
            worldYBase: CATCHER_LINE_Y + plateEntry.localOffsetY,
            localOffsetXAtClear: plateEntry.localOffsetX,
          }
          this.droppedEntries.push(droppedEntry)
        }
        // 19f-a（视觉循环第 2 批抓到）：清盘必须同时归还盘上物件的视觉。19d 起这里只清了逻辑条目，`plateAssigned` 里的视觉
        // 没人再删——连击结束后那枚果实一直贴在接盘上（`tests/19f-hit-state.spec.ts` 的「盘上视觉随清盘归还」钉住）。
        for (const plateEntry of this.plateEntries) {
          const visual = this.plateAssigned.get(plateEntry)
          if (visual) {
            this.plateAssigned.delete(plateEntry)
            this.releasePlateVisual(visual)
          }
        }
        this.plateEntries = []
      }
    }

    // 3. 清理过期条目
    // 掉落条目：到期（动画走完）或"还没发生"（向后 seek 之后残留的、起点落在未来的条目）都整体移除。
    // 19d 续作（核实方 §4.1/§4.2）：官方 `DroppedObjectContainer` 是 `PooledDrawableWithLifetimeContainer`，
    // 过期条目由 `RemoveWhenNotAlive` 物理移除、不会复活，所以"到期即删"与官方一致；而起点在未来的
    // 条目对应官方 lifetime 尚未进入 End→Start 的边界，同样不该绘出。⇒ 这里对 `elapsed<0` 采取与
    // 到期相同的处置：释放视觉、移除条目。
    //
    // 关于 `processedJudgements` 标记：这里**保留标记**（不清）。上一版注释把它写成"标记 ⇔
    // `sourceObject` 已被判过，与条目生死无关"——那个等价不成立：第 2 步对**每一个** `judged` 的物件
    // 都 `add` 标记（含漏接后什么都没生成的物件，`:1280` 一带），所以有"已标但无条目"的物件，
    // `⇐` 方向是错的。真正成立、且本处只需要的是：**条目消失不等于该物件退判，标记该留就留**；
    // 清标记会让 `o.judged` 仍为 true 的同一物件在下一帧被第 2 步重新构建出一条重复的掉落动画。
    this.droppedEntries = this.droppedEntries.filter((entry) => {
      const elapsed = trackTimeMs - entry.startTimeMs
      const maxDuration = entry.animation === 'drop' ? 750 : 1000
      if (elapsed >= maxDuration || elapsed < 0) {
        const visual = this.droppedAssigned.get(entry)
        if (visual) {
          this.droppedAssigned.delete(entry)
          this.releaseDroppedVisual(visual)
        }
        return false
      }
      return true
    })

    // 打击发光条目：19d 续作（核实方 §4.1）——与掉落不同，**到期不删条目、只停画**。
    // 官方 `HitExplosionContainer` 的 `RemoveRewoundEntry => true`：向后 seek 后条目会重新物化，
    // 所以条目必须比"视觉存活窗口"活得久。移除条件因此收敛成唯一一条：向后 seek 越过它的起点
    // （`elapsed < 0`）。窗口外（`elapsed >= HIT_LIGHTING_WINDOW_MS`）的条目**留在数组里**，
    // 由下面 hitExplosionLayer 渲染段按同一窗口门控：出窗即归还池子里的发光视觉（避免整份谱面
    // 累积成 O(notes) 个常驻发光视觉 + 每帧无谓重写），回到窗内即重新 acquire 画出来。
    // 条目本身很轻（startTimeMs/tint/offsetX 三个数），O(notes) 的常驻与官方保留 O(notes) 个
    // `HitExplosionEntry` 结构同级。
    //
    // ⚠️ 19d 时记在案的代价（核实方 Q3，DEBTS D38）：本段原是 `filter`，每帧重建一个 O(notes)
    // 数组，且下面 render 段对全体条目每帧扫一遍——官方 `LifetimeEntryManager.Update` 是 O(alive)。
    // **19e 已收敛**（不改变可观察行为，等价性由 `CatchPlayfieldRenderer.hitLighting.test.mts` 以
    // 旧算法作 oracle、随机 seek/advance 逐帧对拍可见集合钉住）：
    //   - 数组按 `startTimeMs` 升序（`insertByStartTime`）⇒ `elapsed < 0`（即 `fl(t − s) < 0`）的条目
    //     恰是一段**后缀**（`s` 升序 ⇒ `fl(t − s)` 不增），本段改为从尾部弹出，O(删除数)、零分配；
    //   - render 段改为二分找窗口下界（`hitLightingWindowStart`），出窗视觉的归还改为遍历
    //     `hitLightingAssigned`（O(活着的)）。
    //   - 剩余的 O(n)：第 1 步的"未判定"谓词扫描（零分配），见该处注释。
    {
      const entries = this.hitLightingEntries
      while (entries.length > 0) {
        const last = entries[entries.length - 1]!
        if (!(trackTimeMs - last.startTimeMs < 0)) break
        const visual = this.hitLightingAssigned.get(last)
        if (visual) {
          this.hitLightingAssigned.delete(last)
          this.releaseHitLightingVisual(visual)
        }
        entries.length--
      }
    }

    // 4. 渲染三层
    // plateStackLayer
    for (const entry of this.plateEntries) {
      let visual = this.plateAssigned.get(entry)
      if (!visual) {
        visual = this.acquirePlateVisual()
        this.plateAssigned.set(entry, visual)
      }
      const pos = toCanvas(transform, ruleset.catcherX + entry.localOffsetX, plateRenderY(entry.localOffsetY, CATCHER_LINE_Y))
      this.updatePlateVisual(visual, entry, pos, circleSize, transform.scale * 0.5, trackTimeMs, fall)
    }

    // droppedLayer
    for (const entry of this.droppedEntries) {
      let visual = this.droppedAssigned.get(entry)
      if (!visual) {
        visual = this.acquireDroppedVisual()
        this.droppedAssigned.set(entry, visual)
      }
      const elapsed = trackTimeMs - entry.startTimeMs
      const offsetX = entry.animation === 'explode' ? explodeOffsetX(elapsed, entry.localOffsetXAtClear, circleSize) : 0
      const offsetY = entry.animation === 'explode' ? explodeOffsetY(elapsed) : dropOffsetY(elapsed)
      const alpha = clearFadeAlpha(elapsed)
      // worldYBase = `CATCHER_LINE_Y + 纯 stack y`（见 updateCatchStackAndDrops 的 worldYBase 赋值），
      // 因此这里用 `plateRenderY(worldYBase - CATCHER_LINE_Y + offsetY, CATCHER_LINE_Y)` 等价于
      // 「base + 动画位移 + 容器 -5」，且把容器偏移恒定地收敛到同一个函数里。
      const pos = toCanvas(transform, entry.worldX + offsetX, plateRenderY(entry.worldYBase - CATCHER_LINE_Y + offsetY, CATCHER_LINE_Y))
      this.updateDroppedVisual(visual, entry, pos, circleSize, transform.scale * 0.5, alpha, trackTimeMs, fall)
    }

    // hitExplosionLayer
    // 19d 续作（核实方 §4.1 补充）：修复 1 让条目在窗口外也留在 `hitLightingEntries` 里（为了向后
    // seek 复活），渲染段因此**必须自己按窗口门控**——否则每个超出窗口的条目每帧都还会
    // `acquireHitLightingVisual()` 并留在 `hitExplosionLayer`，整份谱面累积成 O(notes) 个常驻
    // 发光视觉（容器 + 两个 sprite）、每帧对它们各写一遍位置 / alpha / 尺寸（alpha 恒 0），随谱面长度无界增长；官方只保留
    // O(notes) 个轻量 `HitExplosionEntry` 结构、drawable 一死即归还池子，本段要对齐的是这一点。
    // 门控与 `__owCatchPlate` 钩子（构造函数里的 `hitLighting:` 过滤）同源同窗口。出窗必须归还视觉，
    // 不能只是"跳过绘制"——留在 `hitLightingAssigned` 里就是那条泄漏。
    //
    // 19e（DEBTS D38）：两步都不再扫全体条目——
    //   (1) 出窗归还：只遍历 `hitLightingAssigned`（键 ⊆ 数组条目，第 1/3 步删除条目时同步删键），
    //       O(活着的)。Map 在 for-of 中删除当前键是安全的（规范保证已删且未访问的键不再出现）。
    //   (2) 窗内绘制：二分到窗口下界后向后扫，遇到 `elapsed < 0` 即停（数组升序，后面只会更晚）。
    //   两步用的仍是旧的同一个谓词 `elapsed < 0 || elapsed >= HIT_LIGHTING_WINDOW_MS`，可见集合不变。
    for (const entry of this.hitLightingAssigned.keys()) {
      const elapsed = trackTimeMs - entry.startTimeMs
      if (elapsed < 0 || elapsed >= HIT_LIGHTING_WINDOW_MS) {
        const dead = this.hitLightingAssigned.get(entry)!
        this.hitLightingAssigned.delete(entry)
        this.releaseHitLightingVisual(dead)
      }
    }
    const lightingEntries = this.hitLightingEntries
    for (let i = hitLightingWindowStart(lightingEntries, trackTimeMs); i < lightingEntries.length; i++) {
      const entry = lightingEntries[i]!
      const elapsed = trackTimeMs - entry.startTimeMs
      if (elapsed < 0) break
      let visual = this.hitLightingAssigned.get(entry)
      if (!visual) {
        visual = this.acquireHitLightingVisual()
        this.hitLightingAssigned.set(entry, visual)
      }
      // D40：原先与 `updatePlateVisual` / `updateDroppedVisual` 的调用点（本方法上方 plateStackLayer /
      // droppedLayer 两段）一样传 `transform.scale * 0.5`（19d 修复：此前单传 `transform.scale`，半径大 2×）。
      // 19e 订正 7：那个 0.5 是 `caught_fruit_scale_adjust`（`Catcher.cs:86`，`:377` 只乘在**放盘物件**上），
      // 打击发光没有这个因子——「同一条兄弟链」只是参数化写法、不是 parity 事实。现改为显式推导
      // （`hitLightingGeometry`：本地单位 × S × 2S × transform.scale），不再借道 0.5。
      this.updateHitLightingVisual(visual, entry, hitLightingGeometry(entry, ruleset.catcherX, circleSize, transform, trackTimeMs))
    }
  }

  /** 盘上 / 掉落物件共用：官方 `CaughtObject.RestoreState`（`CaughtObject.cs:61-65`）按下落物件**接住那一刻**的显示状态建一个新 drawable——
   *  `Scale = DisplaySize / Size`、`Rotation = DisplayRotation` 冻结，之后不再变；它是新的 piece 实例，层转速从接住那一刻重新起算
   *  （`originMs = judgedAtMs`），所以盘上 / 掉落的 blob 照样转（phase 1 §1）。盘上与掉落都是 `Catcher` 的缩小副本（`caught_fruit_scale_adjust = 0.5`，
   *  由调用方给 `scale`）。 */
  private updateCaughtVisual(
    visual: ObjectVisual,
    entry: CatchPlateEntry | CatchDroppedEntry,
    pos: { x: number; y: number },
    circleSize: number,
    scale: number,
    alpha: number,
    trackTimeMs: number,
    fall: CatchFallModel,
  ): void {
    const o = entry.sourceObject
    const judgedAtMs = o.judgedAtMs ?? o.time
    // 只有被接住的物件才会进盘 / 掉落层 ⇒ `isHit = true`（香蕉进度封顶 1）；原点 `S − P`。
    const frozen = outerTransformAt(entry.kind, o.time, csScaleNoFudge(circleSize), judgedAtMs, fall.timePreemptMs, true)
    const rotationRad = (frozen.rotationDeg * Math.PI) / 180
    placeVisual(visual, pos.x, pos.y, scale, 0, alpha, rotationRad, frozen.scaleMultiplier)
    applyLook(
      visual,
      {
        kind: entry.kind,
        comboIndexWithOffsets: entry.comboIndexWithOffsets,
        indexInBeatmap: entry.indexInBeatmap,
        sourceObject: o,
        isHyper: entry.isHyperDashFruit,
        outerScale: frozen.scaleMultiplier,
        scalerRotationRad: rotationRad,
        circleSize,
        trackTimeMs,
        originMs: judgedAtMs,
        flareAlpha: null, // `DisplayStartTime = StartTime`（`CaughtObject.cs:27`）⇒ 窗口长度 0 ⇒ 没有光晕
      },
      this.textures,
    )
  }

  private updatePlateVisual(visual: ObjectVisual, entry: CatchPlateEntry, pos: { x: number; y: number }, circleSize: number, scale: number, trackTimeMs: number, fall: CatchFallModel): void {
    this.updateCaughtVisual(visual, entry, pos, circleSize, scale, 1, trackTimeMs, fall)
  }

  private updateDroppedVisual(visual: ObjectVisual, entry: CatchDroppedEntry, pos: { x: number; y: number }, circleSize: number, scale: number, alpha: number, trackTimeMs: number, fall: CatchFallModel): void {
    this.updateCaughtVisual(visual, entry, pos, circleSize, scale, alpha, trackTimeMs, fall)
  }

  private updateHitLightingVisual(visual: HitLightingVisual, entry: CatchHitLightingEntry, geo: ReturnType<typeof hitLightingGeometry>): void {
    // ── 历史（保留不删）：D40 时代的推导，目标是 **Default**（`DefaultHitExplosion`），19e 已改为 Argon，
    //    下面这段只作为「为什么不再是 24 × scale 的硬边圆盘」的出处记录；其中缩放链只乘了 S、漏了接盘的
    //    2S（19e 订正 1），`× 0.5` 也无官方依据（订正 7）。现行推导见本方法下方「19e 收敛」段与文件中部
    //    「打击发光」规则表。
    // D40 半径推导（供下一位复核，勿凭记忆改这个数）：
    //   官方 `DefaultHitExplosion.cs`：容器 `Size = new Vector2(20)`；`largeFaint` 是
    //   `RelativeSizeAxes = Axes.Both` 的子容器，初始 `Size = new Vector2(0.8f)`，再
    //   `ResizeTo(largeFaint.Size * new Vector2(5, 1), 400ms, Easing.OutQuint)` ⇒ 相对 20 单位盒子
    //   的 `(0.8*5, 0.8*1)` = 宽 80 单位、高 16 单位 ⇒ 官方**半宽 40 单位、半高 8 单位**（是扁的，
    //   不是圆——我们画圆盘本身即一处近似）。
    //   再乘 `Animate(entry)` 里的 `Scale = entry.HitObject.Scale`（= `CalculateScaleFromCircleSize(CS)`，
    //   `LegacyRulesetExtensions.cs:46`）= `(1 - 0.7 * DifficultyRange(CS)) / 2`，其中 `DifficultyRange`
    //   是**单参**重载 `IBeatmapDifficultyInfo.cs:72` = `(CS - 5) / 5`（不是四参分段重载）。
    //   本仓 `difficultyRanges.ts` 的 `csToScale(CS, false)` 就是这条（ratio = (CS-5)/5）。
    //   本仓几何换算：`PLAYFIELD_WIDTH = 512`，`computeTransform` 的 `contentScale = 0.8*1024/512 = 1.6`、
    //   1280×720 下 `gameScale = min(1.25, 0.9375) = 0.9375` ⇒ `transform.scale = 1.5`（px / 谱面单位）。
    //   调用点传 `transform.scale * 0.5`（与 plate/dropped 同链），故本常量 24 以「谱面单位 / 0.5」计：
    //     官方半宽（px）= 80 单位宽 ÷ 2 × scale(CS) × **1.5 px/单位**（本仓 `transform.scale` 在
    //     1280×720 下就是 1.5——下面 `radiusPx` 用的也是这同一个 1.5，不是 0.75：
    //     `transform.scale * 0.5` 里的 0.5 是「物件空间 → 谱面空间」的换算，与 px/单位无关）：
    //       CS4: scale 0.57 ⇒ 40×0.57 单位 ⇒ 34.2px   ← 19d/19b 夹具（19e 订正：原把箭头标在 CS5，
    //            实为 CS4——`tests/helpers/catch19d-fixtures.ts` `header()` 默认 4 且无调用方覆盖）
    //       CS5: scale 0.50 ⇒ 20.0 单位 ⇒ 30.0px
    //       CS6: scale 0.43 ⇒ 17.2 单位 ⇒ 25.8px
    //     本仓恒为 24 × 1.5 × 0.5 = 18px。
    //   ⚠️ **我们更窄，且 CS 越低差得越多**（不是"相差 13%"——先前那版把 CS5 的 `DifficultyRange`
    //   误算成 0.5，等于 CS7.5，已订正）：CS4 窄 47%、CS5 窄 40%、CS6 窄 30%；两者在 **CS≈7.9**
    //   才等宽，之下本仓一律更窄。这是 D40 记录的**真实**残留，不是等价。
    //   ⚠️ **常量 24 的出处（2026-10-01 订正，勿再写成"实测/照官方定的"）**：它**不是**测出来的，
    //   也**不是**照官方半宽定的——原始出处是 19d 的实现计划 `.tmp/19d-plan-r1.md:245`：
    //   「半径给个固定像素值乘 `transform.scale`（**比如 24px，不需要精确匹配官方发光半径**）」，
    //   即一个**占位值**，选它只因为 80×0.57×1.5÷2 ≈ 34.2px 那量级下 24「看着差不多」。
    //   后续两版注释先后把它说成「照 largeFaint 半宽定的」（错值 17.1px，已作废）与
    //   「按本仓实测 sphere 直径定的」（**没有任何测量产物支持，advisor 2026-10-01 查证**）——
    //   两者都是事后追认，**已一并撤销**。**⇒ 这个数没有 parity 依据，只是占位。**
    //   它仍**不因下面的百分比去改**，但理由不是"它被论证过"，而是"它是占位、且平值这一取舍本身
    //   要由 19e 整体重做"（见 19e：让半径**随 CS 变**，而非调这个大平值）。
    //   ⚠️ 另注：`24` 是此处**未导出**的局部字面量（`:1662`），`plateStack.test.mts` 的三条 D40 断言
    //   钉的是 **alpha** 侧（`PEAK_ALPHA=0.3` / `WINDOW_MS=450` / 峰值 alpha=1），**不含半径**。
    //   ⇒ 改这个数**不会有任何测试变红**；若 19e 要改它，必须自己新增半径断言。
    // ── 19e 收敛（Argon，实测待云端校准；预测先于代码落盘于
    //    `/<agent-pool>/shared/osu-web-evidence/19e-predictions/argon-predictions-r0.txt`）：
    //   - 1 本地单位 = S·2S·transform.scale px：CS4 0.9747 / CS5 0.75 / CS6 0.5547（1280×720）。
    //   - largeFaint：20×20 盒、Glow R50 ⇒ 可见半径 60 本地单位（CS4 58.5px），盒内系数 1，
    //     盒外 `(1 − d/50)²`；系数 0.25 处（d=25，离盒心 35 单位）CS4 为 34.1px。颜色 = 物件色向白插值 0.2。
    //   - tall：2×20 盒、Glow R15 Ro15 ⇒ 静止可见半宽/半高 15.58 / 21.53 本地单位，随 (sx, sy) 整体拉伸；
    //     t=200 时 sy = 20·clamp(combo/200, .35, 1.125)，CS4 下半高 146.9px（combo≤70）～472.2px（combo≥225）。
    //   - 盒心在接盘线上方 10·S·2S 谱面单位（CS4 9.75px）；包络 1 − t/400、无淡入；两层颜色 alpha 为 1。
    //   - 旧值对照：恒 18px 硬边圆盘、alpha 峰 0.3、450ms 窗、50ms 淡入 ⇒ 全部随目标改换作废。
    visual.container.position.set(geo.centreX, geo.centreY)
    visual.container.alpha = geo.alpha
    visual.container.visible = geo.alpha > 0
    visual.tall.tint = entry.comboColourTint
    visual.tall.width = geo.tallWidthPx
    visual.tall.height = geo.tallHeightPx
    visual.faint.tint = argonLargeFaintColour(entry.comboColourTint)
    visual.faint.width = geo.faintWidthPx
    visual.faint.height = geo.faintHeightPx
  }

  /** 建一个池化视觉（两条平行链 + 贴图 sprite + Argon 精灵组）。**全类唯一 `new` 出物件视觉的地方**，只在池空时发生。 */
  private createObjectVisual(normalLayer: Container, addLayer: Container): ObjectVisual {
    const container = new Container()
    const scaler = new Container()
    const addContainer = new Container()
    const addScaler = new Container()
    const sprite = new Sprite()
    sprite.anchor.set(0.5)
    sprite.visible = false
    const overlaySprite = new Sprite()
    overlaySprite.anchor.set(0.5)
    overlaySprite.visible = false
    const hyperSprite = new Sprite()
    hyperSprite.anchor.set(0.5)
    hyperSprite.visible = false
    // 官方加法混合（`LegacyCatchHitObjectPiece.cs:59` `Blending = BlendingParameters.Additive`）——只设一次，池化复用期间不会被改回普通混合。
    hyperSprite.blendMode = 'add'
    // 三层贴图顺序镜像官方 `InternalChildren`：底色 → overlay（不染色）→ hyper 光晕（加法混合，永远最上层）。19f-b 起光晕在加法子层，
    // 底色与 overlay 在普通子层（裁定 7），Argon 的普通 / 加法部件同样各归各层。
    scaler.addChild(sprite, overlaySprite)
    addScaler.addChild(hyperSprite)
    const rig = new ArgonPieceRig(scaler, addScaler, this.atlas.tiles)
    container.addChild(scaler)
    addContainer.addChild(addScaler)
    normalLayer.addChild(container)
    addLayer.addChild(addContainer)
    return { container, scaler, addContainer, addScaler, sprite, overlaySprite, hyperSprite, rig, failNaturalX: 0, failNaturalY: 0, failApplied: false }
  }

  private resetVisual(visual: ObjectVisual): void {
    setVisualVisible(visual, false)
    visual.container.alpha = 1
    visual.addContainer.alpha = 1
    visual.container.rotation = 0
    visual.addContainer.rotation = 0
    visual.scaler.rotation = 0
    visual.addScaler.rotation = 0
    visual.scaler.scale.set(1)
    visual.addScaler.scale.set(1)
  }

  private destroyObjectVisual(visual: ObjectVisual): void {
    visual.rig.destroy()
    visual.sprite.destroy()
    visual.overlaySprite.destroy()
    visual.hyperSprite.destroy()
    visual.scaler.destroy({ children: false })
    visual.addScaler.destroy({ children: false })
    visual.container.destroy({ children: false })
    visual.addContainer.destroy({ children: false })
  }

  private acquirePlateVisual(): ObjectVisual {
    const pooled = this.plateFreePool.pop()
    if (pooled) {
      setVisualVisible(pooled, true)
      return pooled
    }
    return this.createObjectVisual(this.plateNormal, this.plateAdd)
  }

  private releasePlateVisual(visual: ObjectVisual): void {
    this.resetVisual(visual)
    this.plateFreePool.push(visual)
  }

  private acquireDroppedVisual(): ObjectVisual {
    const pooled = this.droppedFreePool.pop()
    if (pooled) {
      setVisualVisible(pooled, true)
      return pooled
    }
    return this.createObjectVisual(this.droppedNormal, this.droppedAdd)
  }

  private releaseDroppedVisual(visual: ObjectVisual): void {
    this.resetVisual(visual)
    this.droppedFreePool.push(visual)
  }

  private acquireHitLightingVisual(): HitLightingVisual {
    const pooled = this.hitLightingFreePool.pop()
    if (pooled) return pooled
    const container = new Container()
    // 两层都是加法混合：官方 Glow 一律 `Additive`（`CompositeDrawable.DrawNode.cs:142`）。纹理为 premultiplied，
    // Pixi `add` = `ONE, ONE`（`mapWebGLBlendModesToPixi`），与官方 `SrcAlpha, One` 同式。36c 起游玩画布不透明、背景画进同一个帧缓冲，
    // 所以 `add` 对背景是真正的加法（`bg + ΔC`），19e 的 faint 单层斜率回到 1（此前透明画布上是 0.944–0.950，DEBTS D64）。
    const tall = new Sprite(this.hitLightingTextures.tall)
    tall.anchor.set(0.5)
    tall.blendMode = 'add'
    const faint = new Sprite(this.hitLightingTextures.faint)
    faint.anchor.set(0.5)
    faint.blendMode = 'add'
    container.addChild(tall, faint)
    this.hitExplosionLayer.addChild(container)
    return { container, tall, faint }
  }

  private releaseHitLightingVisual(visual: HitLightingVisual): void {
    visual.container.visible = false
    this.hitLightingFreePool.push(visual)
  }

  /** #158：Rotten Fruits 下一个物件此刻的样子（`rottenFruitsLook.ts`）。嵌套物件 = 果汁流 / 香蕉雨的孩子：香蕉，或与别的物件同属一个顶层物件。
   *  父物件的判定时刻取「同组物件全部判定完」的那一刻（组里最晚的判定时刻）。果汁流的结束时刻就是尾果的时刻，两者一致；
   *  香蕉雨的结束时刻（转盘的结束时刻）可能比最后一根香蕉晚不到一个间隔（≤ 100 ms，`convert.ts` 的 `spacing`），这里从最后一根香蕉的判定起淡，
   *  是登记过的偏离（`PRODUCT.md`；官方 `CatchModRottenFruits.cs:88-92` 在 `DrawableBananaShower` 自己判定时起淡）。 */
  private rottenFruitsLookOf(objects: readonly CatchObjectState[], o: CatchObjectState, judgedAtMs: number | null, trackTimeMs: number): RottenFruitsLook {
    let groups = this.rottenFruitsGroups
    if (groups === null || groups.source !== objects) {
      const byIndex = new Map<number, CatchObjectState[]>()
      for (const x of objects) {
        const list = byIndex.get(x.indexInBeatmap)
        if (list) list.push(x)
        else byIndex.set(x.indexInBeatmap, [x])
      }
      groups = { source: objects, byIndex }
      this.rottenFruitsGroups = groups
    }
    const group = groups.byIndex.get(o.indexInBeatmap) ?? [o]
    const nested = o.kind === 'banana' || group.length > 1
    let groupJudgedAtMs: number | null = null
    if (nested) {
      let latest = Number.NEGATIVE_INFINITY
      // 从后往前：组里最后一个物件通常最后判定，没判定就立刻停。
      for (let i = group.length - 1; i >= 0; i--) {
        const m = group[i]!
        if (!m.judged || m.judgedAtMs === null) {
          latest = Number.NaN
          break
        }
        latest = Math.max(latest, m.judgedAtMs)
      }
      if (!Number.isNaN(latest)) groupJudgedAtMs = latest
    }
    let rotationTargetDeg = 0
    if (judgedAtMs !== null) {
      const cached = this.rottenFruitsRotation.get(o)
      if (cached && cached.judgedAtMs === judgedAtMs) rotationTargetDeg = cached.deg
      else {
        rotationTargetDeg = rottenFruitsRotationTargetDeg(Math.random())
        this.rottenFruitsRotation.set(o, { judgedAtMs, deg: rotationTargetDeg })
      }
    }
    return rottenFruitsLook({ judgedAtMs, isHit: o.judged && isHitResult(o), nested, groupJudgedAtMs, rotationTargetDeg, trackTimeMs })
  }

  /** #158：Rotten Fruits 接住（= 漏接）的那一刻，在当时的接盘位置留一个 Fail 态的 afterimage 残影（官方 `CatchModRottenFruits.cs:65-68`：
   *  `CatcherTrailEntry(Time.Current, Fail, Catcher.X, 1.1f - ((CS / 10) - 0.1f) + 0.3f, HyperDashAfterImage)`，缩放不带朝向）。
   *  生成时刻取判定时刻；向后 seek 撤销判定后，那条条目由 `updateAndRenderTrails` 按「生成时刻在未来」剪掉，这里只把物件移出已生成集合。 */
  private spawnRottenFruitsTrails(objects: readonly CatchObjectState[], circleSize: number): void {
    for (const o of this.rottenFruitsTrailSpawned) if (!o.judged) this.rottenFruitsTrailSpawned.delete(o)
    for (const o of objects) {
      if (!o.judged || o.judgedAtMs === null || o.catcherXAtJudgement === null || isHitResult(o) || this.rottenFruitsTrailSpawned.has(o)) continue
      this.rottenFruitsTrailSpawned.add(o)
      this.trailEntries.push({ spawnTimeMs: o.judgedAtMs, x: o.catcherXAtJudgement, direction: 1, state: 'fail', animation: 'afterimage', bodyScale: rottenFruitsAfterImageScale(circleSize) })
    }
  }

  /** 19b 号票：`CatcherArea.UpdateAfterChildren()` 的渲染层等价物——每帧先按存活规则剪掉已经淡出
   *  完毕或"还没发生"（向后 seek）的条目，再判断本帧要不要新生成，最后把每条存活条目画出来。 */
  private updateAndRenderTrails(ruleset: CatchRuleset, transform: { originX: number; originY: number; scale: number }, trackTimeMs: number): void {
    const stillAlive: CatcherTrailEntry[] = []
    const stillAliveSet = this.stillAliveTrails
    stillAliveSet.clear()
    for (const e of this.trailEntries) {
      const elapsed = trackTimeMs - e.spawnTimeMs
      // elapsed<0：条目的生成时刻还没到（向后 seek 之后残留的"未来"条目）——官方 RemoveRewoundEntry=true。
      if (elapsed < 0) continue
      // 已经淡出完毕。
      if (elapsed >= trailDurationMs(e.animation)) continue
      stillAlive.push(e)
      stillAliveSet.add(e)
    }
    for (const [entry, visual] of this.trailAssigned) {
      if (stillAliveSet.has(entry)) continue
      this.trailAssigned.delete(entry)
      this.releaseTrailVisual(visual)
    }
    this.trailEntries = stillAlive

    const isRewind = trackTimeMs < this.lastProcessedTrackTimeMs
    const spawned = computeTrailSpawns({
      aliveEntries: this.trailEntries,
      trackTimeMs,
      isRewind,
      wasHyperDashing: this.lastHyperDashState,
      isDashing: ruleset.dashing,
      isHyperDashing: ruleset.isHyperDashing,
      x: ruleset.catcherX,
      direction: ruleset.catcherVisualDirection,
      state: ruleset.catcherAnimationState,
    })
    for (const entry of spawned) this.trailEntries.push(entry)
    // 官方 `CatcherArea.cs:100-106`：倒放帧（`IsRewinding`）把 `lastHyperDashState` 置**真**再
    // `return`——官方注释原文"防止之后又变回非倒放时产生假阳性的 afterimage"。本仓近似成"向后
    // seek 的这一帧"，同样必须写死 `true`，不能写成 `ruleset.isHyperDashing`（哪怕此刻它恰好是
    // true）：这里的意图是"让下一帧、不论 seek 落点的 hyperdash 状态是什么，都不会把它误判成
    // 一次新的 !wasHyperDashing→true 边缘触发"，写 `ruleset.isHyperDashing` 表面上"看起来更精确"，
    // 实际上会在 seek 落点恰好位于一次 hyperdash 中途时，把这次 seek 本身误判成"刚刚进入 hyperdash"
    // 而在落点位置多生成一枚不该有的 afterimage。
    this.lastHyperDashState = isRewind ? true : ruleset.isHyperDashing
    this.lastProcessedTrackTimeMs = trackTimeMs

    if (this.trailEntries.length === 0) return

    const legacyVersion = currentSkin.getConfig<number>('Version') ?? 1
    const hyperColours = resolveHyperDashColours()
    const afterImageColour = resolveHyperDashAfterImageColour()

    for (const entry of this.trailEntries) {
      let visual = this.trailAssigned.get(entry)
      if (!visual) {
        visual = this.acquireTrailVisual()
        this.trailAssigned.set(entry, visual)
      }
      this.updateTrailVisual(visual, entry, ruleset, trackTimeMs, transform, legacyVersion, hyperColours, afterImageColour)
    }
  }

  /** 单条残影条目的视觉更新——贴图路径镜像 `renderCatcher` 的贴图分支（原生尺寸 × `CATCHER_NATIVE_SCALE`
   *  × `catcherScale(CS)` × `transform.scale`，锚点 `catcherOriginYFraction`），额外乘 afterimage 专属
   *  的缩放倍数；无皮肤时的 Argon 分支镜像 `renderCatcher` 的 Argon 接盘节点分支（同一份持久几何）。`entry.state` 对应的帧序列恒取
   *  `frames[0]`——官方 `CatcherTrail.cs:26-28`：残影用 `FramedClock(new ManualClock())`（冻结时钟），
   *  动画恒定格在第 0 帧，不是"没做动画"。 */
  private updateTrailVisual(
    visual: TrailVisual,
    entry: CatcherTrailEntry,
    ruleset: CatchRuleset,
    trackTimeMs: number,
    transform: { originX: number; originY: number; scale: number },
    legacyVersion: number,
    hyperColours: { catcher: number; fruit: number },
    afterImageColour: number,
  ): void {
    const elapsed = trackTimeMs - entry.spawnTimeMs
    const isAfterImage = entry.animation === 'afterimage'
    const alpha = isAfterImage ? afterImageAlpha(elapsed) : trailAlpha(elapsed)
    const scaleMultiplier = isAfterImage ? afterImageScaleMultiplier(elapsed) : 1
    const offsetY = isAfterImage ? afterImageOffsetY(elapsed) : 0
    const colour = entry.animation === 'dashing' ? 0xffffff : entry.animation === 'hyperdashing' ? hyperColours.catcher : afterImageColour

    const pos = toCanvas(transform, entry.x, CATCHER_LINE_Y + offsetY)
    const circleSize = ruleset.circleSizeForRender
    const visualDef = resolveCatcherVisual(this.catcherVisuals, entry.state, legacyVersion)

    if (visualDef) {
      const catcherTexture = visualDef.frames[0]!
      const effectiveWidthPx = catcherTexture.width / visualDef.scale
      const effectiveHeightPx = catcherTexture.height / visualDef.scale
      // #158：条目自带缩放（Rotten Fruits 的 Fail 残影）时取代接盘缩放 `catcherScale(CS)`。
      const displayScale = CATCHER_NATIVE_SCALE * (entry.bodyScale ?? catcherScale(circleSize)) * transform.scale * scaleMultiplier
      const widthPx = effectiveWidthPx * displayScale
      const heightPx = effectiveHeightPx * displayScale
      const anchorY = catcherOriginYFraction(effectiveHeightPx)
      visual.sprite.texture = catcherTexture
      visual.sprite.tint = colour
      visual.sprite.alpha = alpha
      visual.sprite.anchor.set(0.5, anchorY)
      visual.sprite.width = widthPx
      visual.sprite.height = heightPx
      visual.sprite.scale.x = Math.abs(visual.sprite.scale.x) * entry.direction
      visual.sprite.position.set(pos.x, pos.y)
      visual.sprite.visible = true
      visual.argon.container.visible = false
    } else {
      // 19f-a：残影与接盘同一套 Argon 持久几何（`CatcherTrail.cs:23-29` 同一个 `SkinnableCatcher`，加法混合）。
      // `scaleMultiplier`（afterimage 专属）是整个节点的统一缩放，长线与板条一起变；alpha、tint 都只在这里写。
      const pxPerUnit = entry.bodyScale === undefined ? argonCatcherPxPerUnit(circleSize, transform.scale) : entry.bodyScale * transform.scale
      placeArgonCatcherNode(visual.argon, pos.x, pos.y, pxPerUnit * scaleMultiplier, entry.direction, colour, alpha)
      visual.sprite.visible = false
    }
  }

  private acquireTrailVisual(): TrailVisual {
    const pooled = this.trailFreePool.pop()
    if (pooled) return pooled
    const sprite = new Sprite()
    sprite.anchor.set(0.5)
    sprite.visible = false
    // 官方 `CatcherTrail.cs:23`：`Blending = BlendingParameters.Additive`，三种残影恒加法混合。
    sprite.blendMode = 'add'
    const argon = createArgonCatcherNode(this.argonGeometry, true)
    this.trailsLayer.addChild(sprite)
    this.trailsLayer.addChild(argon.container)
    return { sprite, argon }
  }

  private releaseTrailVisual(visual: TrailVisual): void {
    visual.sprite.visible = false
    visual.argon.container.visible = false
    this.trailFreePool.push(visual)
  }

  private acquire(): ObjectVisual {
    const pooled = this.freePool.pop()
    if (pooled) {
      setVisualVisible(pooled, true)
      return pooled
    }
    return this.createObjectVisual(this.objectsNormal, this.objectsAdd)
  }

  private release(visual: ObjectVisual): void {
    this.resetVisual(visual)
    // 21e 1b-A2：失败掉落写在两条链的 `container` 上的位置与缩放（旋转 `resetVisual` 已复原），回池时复原成恒等；不清贴图、几何引用（回池不等于销毁）。
    // 下一次取出后 `placeVisual` 每帧重写它们。
    visual.container.position.set(0, 0)
    visual.addContainer.position.set(0, 0)
    visual.container.scale.set(1)
    visual.addContainer.scale.set(1)
    // #158：Rotten Fruits 的外层颜色（`updateVisual` 每帧写），回池复原成白。
    visual.container.tint = 0xffffff
    visual.addContainer.tint = 0xffffff
    visual.failNaturalX = 0
    visual.failNaturalY = 0
    visual.failApplied = false
    this.freePool.push(visual)
  }

  dispose(): void {
    for (const visual of this.assigned.values()) this.release(visual)
    this.assigned.clear()

    while (this.freePool.length > 0) {
      const visual = this.freePool.pop()!
      this.destroyObjectVisual(visual)
    }

    destroyArgonCatcherNode(this.catcherArgon)
    this.catcherSprite.destroy()

    for (const visual of this.trailAssigned.values()) this.releaseTrailVisual(visual)
    this.trailAssigned.clear()
    this.trailEntries = []
    while (this.trailFreePool.length > 0) {
      const visual = this.trailFreePool.pop()!
      visual.sprite.destroy()
      destroyArgonCatcherNode(visual.argon)
    }
    // 所有接盘/残影节点都已销毁，共享的 `GraphicsContext` 在此统一销毁。
    this.argonGeometry.destroy()

    // 19d 号票：清理三套新增的对象池
    for (const visual of this.plateAssigned.values()) this.releasePlateVisual(visual)
    this.plateAssigned.clear()
    this.plateEntries = []
    while (this.plateFreePool.length > 0) {
      const visual = this.plateFreePool.pop()!
      this.destroyObjectVisual(visual)
    }

    for (const visual of this.droppedAssigned.values()) this.releaseDroppedVisual(visual)
    this.droppedAssigned.clear()
    this.droppedEntries = []
    while (this.droppedFreePool.length > 0) {
      const visual = this.droppedFreePool.pop()!
      this.destroyObjectVisual(visual)
    }

    for (const visual of this.hitLightingAssigned.values()) this.releaseHitLightingVisual(visual)
    this.hitLightingAssigned.clear()
    this.hitLightingEntries = []
    while (this.hitLightingFreePool.length > 0) {
      const visual = this.hitLightingFreePool.pop()!
      visual.container.destroy({ children: true })
    }
    this.hitLightingTextures.tall.destroy(true)
    this.hitLightingTextures.faint.destroy(true)

    if (__OW_TEST_HOOKS__ && typeof window !== 'undefined') {
      delete (window as unknown as { __owCatchTrails?: unknown }).__owCatchTrails
      // 19d 号票：与 `__owCatchTrails` 同一条纪律——构造函数里赋的两个测试钩子必须在这里一起拆。
      // 2026-09-30 订正 2（核实方 §4.3）：上一轮只删了 `__owCatchTrails`，`__owCatchPlate` 漏删，
      // 而构造函数里那句「`grep -rn __owCatchPlate src/` 只应该命中这里与 dispose() 里的删除」
      // 因此与事实不符。现在两处成对。
      delete (window as unknown as { __owCatchPlate?: unknown }).__owCatchPlate
      delete (window as unknown as { __owCatchLayers?: unknown }).__owCatchLayers
      // 19f-a：两个新钩子成对删除。
      delete (window as unknown as { __owCatchObjects?: unknown }).__owCatchObjects
      delete (window as unknown as { __owCatchLayerVisible?: unknown }).__owCatchLayerVisible
      // 19h-b：遮罩钩子成对删除。
      delete (window as unknown as { __owCatchVisibleArea?: unknown }).__owCatchVisibleArea
      delete (window as unknown as { __owCatchVisibleAreaMode?: unknown }).__owCatchVisibleAreaMode
      // 19f-b：图集钩子成对删除。
      delete (window as unknown as { __owCatchAtlas?: unknown }).__owCatchAtlas
    }

    // 19f-b：三个物件容器的子层（`destroyObjectVisual` 已把各视觉从子层摘掉）与 Argon 图集（精灵都已销毁，纹理是共用的，最后销毁）
    for (const layer of [this.droppedNormal, this.droppedAdd, this.plateNormal, this.plateAdd, this.objectsNormal, this.objectsAdd]) layer.destroy({ children: false })
    this.atlas.destroy()

    // 19d 号票：六层容器——三个新增层也要销毁
    this.droppedLayer.destroy({ children: false })
    this.plateStackLayer.destroy({ children: false })
    this.objectsLayer.destroy({ children: false })
    this.catcherLayer.destroy({ children: false })
    this.hitExplosionLayer.destroy({ children: false })
    this.trailsLayer.destroy({ children: false })
    // 19h-b：先摘遮罩（`reset` 要在图形还活着时做），再销毁容器本身（六层与图集探针已各自销毁 / 摘下）。
    this.unmountVisibleAreaMask()
    // 39e：连击数的容器（字形行的精灵随它销毁，字形纹理是皮肤共享的，不销毁）。
    this.comboView?.root.destroy({ children: true })
    this.visibleArea.destroy({ children: false })
    // 22h-2：FL 层（`stage` 的子节点）与钩子成对销毁。
    this.removeVisibilityHook()
    this.removeFailDropHook()
    this.removeLegacyGlyphHook()
    this.flField?.dispose()
  }
}

function isHitResult(o: CatchObjectState): boolean {
  return o.result === o.maxResult
}
