// 内部纹理逻辑名（`src/skin/svg/catalogue.ts` 的 `TEXTURE_CATALOGUE` 键）→ 官方 legacy 皮肤包
// 约定的素材文件名（不带扩展名，候选按优先级排列，第一个在归档里能找到的文件生效）。
//
// **版权判据**（CLAUDE.md）：这些字符串是 `.osk`/皮肤文件夹这个**格式本身**约定的文件名——玩家自己
// 的皮肤包里把命中圈图片存成 `hitcircle.png` 是这个格式的公开约定（任何人写皮肤都要遵守这套命名
// 才能被官方客户端认出来），不是指向 `ppy.osu.Game.Resources` 内部资源的查找路径字符串。这套命名
// 全部逐条核对自 `$OW_REF_ROOT/osu`（pinned-b11b274d）里各 ruleset 的
// `Skinning/Legacy/*.cs`（`GetTexture("...")`/`GetAnimation("...")` 调用），核对来源见每组注释。
//
// **精度声明**：多数条目是官方源码里能直接 grep 到的字面量，可信度高；少数标注"best effort"的条目
// （taiko 卷轴体/摇摆、catch 果实、mania 逐列贴图）因为官方那一侧是"运行期按物件状态/列序号动态拼出
// 文件名"而我们这一侧是扁平的固定逻辑名，只能取一个有代表性的候选，不是精确到每个变体——这些差异已
// 写进最终报告「已知偏离」一节，不在这里重复标注。

/** 图片扩展名探测顺序——官方 `LegacyTextureLoaderStore` 认的是常见位图格式，这里按社区皮肤实际
 *  出现频率排序，第一个匹配就用。 */
export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg'] as const

/**
 * 逻辑名 → 候选官方文件名列表（不含 `@2x`/扩展名后缀，那两层由 `LegacySkinLayer` 统一处理）。
 * 找不到映射的逻辑名会被调用方直接拿原始逻辑名当唯一候选（见 `LegacySkinLayer.getTextureUrl`），
 * 这样即便某个元素没有出现在这张表里，"原样探测同名文件"仍然是一个合理的兜底，不会整体失败。
 */
export const LEGACY_TEXTURE_CANDIDATES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  // osu!standard —— 逐条核对自 OsuLegacySkinTransformer.cs / LegacyApproachCircle.cs /
  // LegacyReverseArrow.cs / LegacySliderBall.cs / LegacyNewStyleSpinner.cs / LegacyOldStyleSpinner.cs。
  hitcircle: ['hitcircle'],
  // `hitcircleoverlay` 本身就是官方文件名（`LegacyMainCirclePiece.cs` 注释原文提到
  // "hitcircleoverlay.png"），不需要额外映射，仍然列出便于这张表自文档化。
  hitcircleoverlay: ['hitcircleoverlay'],
  approachcircle: ['approachcircle'],
  reversearrow: ['reversearrow'],
  followpoint: ['followpoint'],
  // 官方两种写法都认（`GetTexture("sliderb") != null || GetTexture("sliderb0") != null`）。
  sliderball: ['sliderb', 'sliderb0'],
  sliderfollowcircle: ['sliderfollowcircle'],
  // 转盘：官方按"新式/旧式"两套贴图择一渲染（谁存在用谁），我们把两套的对应部件都列进候选，
  // best effort——不精确复刻"整套二选一"的探测逻辑，只求单个元素级别尽量命中。
  spinnerdisc: ['spinner-circle', 'spinner-middle2'],
  spinnerring: ['spinner-approachcircle'],
  spinnerglow: ['spinner-glow'],

  // 光标（osu! / catch 共用）—— LegacyCursor.cs / LegacyCursorTrail.cs。
  cursor: ['cursor'],
  cursortrail: ['cursortrail'],

  // taiko —— TaikoLegacySkinTransformer.cs / LegacyDrumRoll.cs / LegacySwell.cs。
  // don/kat 官方共用同一张白色圆环贴图，靠渲染层 tint 成红/蓝两色（不是两张不同文件）——
  // 我们内部拆成两个 tintable 逻辑名，候选名刻意相同，与官方"同一素材不同染色"的结构对齐。
  'taiko-don': ['taikohitcircle'],
  'taiko-kat': ['taikohitcircle'],
  // best effort：官方卷轴体由 roll-middle（平铺）+ roll-end（收尾）两张贴图拼接，我们只有一个
  // 扁平的 rollbody 逻辑名，取中段贴图作代表。
  'taiko-rollbody': ['taiko-roll-middle'],
  // 摇摆（swell）官方复用 osu! 转盘的贴图（`LegacySwell.cs` 直接 `GetTexture("spinner-osu")`）。
  'taiko-swell': ['spinner-osu'],

  // catch —— CatchLegacySkinTransformer.cs / LegacyFruitPiece.cs（`FruitVisualRepresentation` 的
  // Pear/Grape/Pineapple/Raspberry 四态分别对应文件名 pear/grapes/apple/orange——官方那两个"apple"/
  // "orange"实际来自 Pineapple/Raspberry 这个错位命名是官方自己的历史包袱，这里只对齐**文件名**，
  // 不对齐官方枚举成员名，因为我们的内部命名本来就是按贴图观感取的）。
  'catch-fruit-pear': ['fruit-pear'],
  'catch-fruit-grape': ['fruit-grapes'],
  'catch-fruit-apple': ['fruit-apple'],
  'catch-fruit-orange': ['fruit-orange'],
  'catch-droplet': ['fruit-drop'],
  'catch-banana': ['fruit-bananas'],
  'catch-catcher': ['fruit-catcher-idle'],

  // mania —— LegacyNotePiece.cs / LegacyBodyPiece.cs / LegacyKeyArea.cs / LegacyColumnBackground.cs /
  // LegacyHitTarget.cs。`FallbackColumnIndex` 官方按列序号奇偶（"1"/"2"）与是否特殊列（"S"）区分，
  // 我们的内部逻辑名是扁平的（不带列序号），best effort 统一取"1"档代表；特殊列独立一档（"S"）。
  // 逐列精确取用是 mania 舞台版式票（未落地）的职责，这里只保证"有对应文件就能显示点什么"。
  'mania-note-normal': ['mania-note1'],
  'mania-note-head': ['mania-note1H'],
  'mania-note-body': ['mania-note1L'],
  'mania-note-tail': ['mania-note1T'],
  'mania-note-special': ['mania-noteS'],
  'mania-key': ['mania-key1'],
  'mania-key-pressed': ['mania-key1D'],
  'mania-stage-hint': ['mania-stage-hint'],
})
