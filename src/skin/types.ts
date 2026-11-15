// 全站游玩渲染层与皮肤系统之间的唯一接缝（CLAUDE.md「四条接缝」之一）。任何模式都不得阻塞等待
// 皮肤：四个方法全部**同步**返回，`getTextureUrl`/`getSampleUrl` 允许返回 `null`——这是正常结果
// （皮肤未提供该元素），调用方必须保留自己的兜底绘制或干脆不出声，绝不能把 `null` 当错误处理。
//
// 具体的皮肤来源（skin.ini 解析、皮肤包导入、谱面内嵌皮肤、来源优先级合成）分属其他票
// （15/39 号及未列号的合成器）；本文件只定义接口形状，`DefaultSkin`（本票）是第一个、也是目前
// 唯一的实现。`src/modes/*` 与 `src/ui/*` 只应依赖这个接口，不应 import 任何具体实现类。

/** 0..255 的 8-bit RGB 三元组，`getComboColour` 的返回形状。刻意不含 alpha——连击色不透明。 */
export interface RgbColour {
  r: number
  g: number
  b: number
}

export interface SkinSource {
  /**
   * 逻辑元素名（如 `'hitcircle'`、`'mania-note-head'`）→ 可用的图片 URL，或 `null`。
   * `null` 是正常结果（这一层没有这个元素），不是错误；调用方保留自己的 Graphics 兜底。
   */
  getTextureUrl(elementName: string): string | null

  /**
   * 候选采样名列表（按优先级从高到低，例如谱面自带命名在前）→ 第一个能解析的音频 URL，或 `null`。
   * 传入单个字符串等价于长度为 1 的候选列表。解析不到不是错误——官方行为本就是静默不出声。
   */
  getSampleUrl(sampleName: string | readonly string[]): string | null

  /** 连击序号 → RGB 颜色，实现必须循环取色、对任意非负整数都恒有定义。各层按 `序号 % 色数` 取色，与官方 `LegacySkin.GetComboColour` 一致。
   *  48g：物件问色时带两种序号（官方 `SkinComboColourLookup(ColourIndex, Combo)`）。`colourIndex` 给玩家层与内置层：osu 是 `ComboIndex`
   *  （`IHasComboInformation.cs:70`，第一个连击是 1），catch 是 `IndexInBeatmap + 1`（`PalpableCatchHitObject.cs:51`）；
   *  `comboIndexWithOffsets` 只给谱面层（`LegacyBeatmapSkin.cs:89-90` 把序号换成 `combo.ComboIndexWithOffsets`），缺省与 `colourIndex` 相同（不分层的调用，如设置页预览）。 */
  getComboColour(colourIndex: number, comboIndexWithOffsets?: number): RgbColour

  /** 配置键 → 值，或 `undefined`（未声明）。键空间由 skin.ini 解析器（15 号票）之后统一定义；
   *  本实现只提供一套内置默认值，供尚未接入用户皮肤时的行为参考。 */
  getConfig<T>(key: string): T | undefined

  /** 39b 号票：这份皮肤来源是否是"玩家导入的旧版（`.osk`）皮肤"——`SamplePlayer` 用它判断 mania
   *  layered 采样是否要静音（`ManiaLegacySkinTransformer.cs:205`：只对旧版皮肤生效，默认内置外观
   *  不受影响）。可选方法——`DefaultSkin` 不实现，未实现时调用方按 `false` 处理（内置默认皮肤
   *  从来不是"旧版导入皮肤"）。 */
  hasUserSkin?(): boolean

  /** 39c 修复轮 3：官方 `LegacySkin.GetTexture`（`LegacySkin.cs:568-578`）找到 `@2x` 高清变体时
   *  给贴图打上 `ScaleAdjust = 2`，framework 侧 `Texture.DisplayWidth/Height = Width/Height /
   *  ScaleAdjust`（`osu.Framework/Graphics/Textures/Texture.cs:39,44`）——凡是"按贴图原生像素反推
   *  显示尺寸"的调用点（目前只有 catch 的接盘，见 `CatchPlayfieldRenderer.ts`）都必须先除掉这个
   *  因子，否则 @2x 贴图会显示成两倍大。返回取到这份贴图时命中的 `ScaleAdjust`（1 或 2），查不到
   *  这个元素时返回 `undefined`（调用方应该按 1 处理，不是当错误）。可选方法——`DefaultSkin`
   *  的资源全部运行期生成，没有 @2x 概念，不实现；未实现时调用方按 1 处理（本仓其余三模式的
   *  `skinTextureBridge.ts` 同样未消费这个方法，是同一个未修的缺口，登记 DEBTS，非本票范围）。 */
  getTextureScale?(elementName: string): number | undefined

  /** 39c 修复轮 3：官方 `LegacySkinExtensions.GetTextures`（`LegacySkinExtensions.cs:92-108`）按
   *  `{componentName}-{i}`（i=0,1,2,...）连续探测，第一次探测不到就停，不允许中间有空洞。
   *  返回按下标升序排列的 URL 数组（形状与 `getTextureUrl` 的单个 URL 一致，`data:` URI），一张都
   *  没有时返回空数组（不是 `undefined`——"这个元素没有帧序列"是恒定合法的答案，调用方应该退回
   *  `getTextureUrl` 的单帧结果，不是当错误处理）。可选方法——`DefaultSkin` 没有帧序列资源，
   *  不实现；未实现时调用方按 `[]` 处理。目前只有 catch 的接盘（`fruit-catcher-{state}-N`/
   *  `fruit-ryuuta-N`）消费这个方法，其余三模式未消费，是同一个未修的缺口，登记 DEBTS。 */
  getAnimationFrameUrls?(elementName: string): readonly string[]

  /** 39j：这个元素命中的那个文件，载入时要不要转灰阶（官方 `LegacyTextureLoaderStore`，`LegacyTextureLoaderStore.cs:64-76`：名单是 `taiko-bar-right`、`taikobigcircle`、
   *  `taikohitcircle`、`taikohitcircleoverlay`，含 `@2x`）。URL 仍是原文件，转换由渲染桥在解码后做。可选方法——`DefaultSkin` 不实现（内置贴图没有「载入」这回事），未实现时按 `false`。 */
  getTextureGreyscale?(elementName: string): boolean
}
