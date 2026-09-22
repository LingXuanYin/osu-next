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

  /** 连击序号（从 0 起）→ RGB 颜色，实现必须循环取色、对任意非负整数都恒有定义。 */
  getComboColour(index: number): RgbColour

  /** 配置键 → 值，或 `undefined`（未声明）。键空间由 skin.ini 解析器（15 号票）之后统一定义；
   *  本实现只提供一套内置默认值，供尚未接入用户皮肤时的行为参考。 */
  getConfig<T>(key: string): T | undefined

  /** 39b 号票：这份皮肤来源是否是"玩家导入的旧版（`.osk`）皮肤"——`SamplePlayer` 用它判断 mania
   *  layered 采样是否要静音（`ManiaLegacySkinTransformer.cs:205`：只对旧版皮肤生效，默认内置外观
   *  不受影响）。可选方法——`DefaultSkin` 不实现，未实现时调用方按 `false` 处理（内置默认皮肤
   *  从来不是"旧版导入皮肤"）。 */
  hasUserSkin?(): boolean
}
