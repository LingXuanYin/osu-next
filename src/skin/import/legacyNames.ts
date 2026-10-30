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
  // 官方 `LegacySliderBall.cs:38` 的 `GetTextures("sliderb", ...)` 优先找带帧号的 `sliderb0`
  // （animatable 序列的第 0 帧），找不到才退到裸名 `sliderb`——顺序不能反。
  sliderball: ['sliderb0', 'sliderb'],
  sliderfollowcircle: ['sliderfollowcircle'],
  // 39d 修复轮 3：滑条头/尾（`OsuLegacySkinTransformer.cs:185-187`）——官方"缺失回落 hitcircle"
  // 是耦合决策（body 用了 hitcircle 时 overlay 也必须用 hitcircleoverlay，不是各自独立回落），
  // 渲染器里自己判断，这里只登记这两个元素名本身、不写候选回落链。
  sliderstartcircle: ['sliderstartcircle'],
  sliderstartcircleoverlay: ['sliderstartcircleoverlay'],
  sliderendcircle: ['sliderendcircle'],
  sliderendcircleoverlay: ['sliderendcircleoverlay'],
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
  // overlay：普通鼓点的描边层，don/kat 共用同一张（跟底色同一个"同图靠 tint 区分"设计），
  // 不吃 tint（`LegacyCirclePiece.cs` 只给 backgroundLayer 上色）。可选——很多皮肤不提供这张图。
  // 39d 修复轮 3：官方 `getDrawableFor("circleoverlay", animatable:true)` 优先查帧序列第 0 帧
  // `taikohitcircleoverlay-0`（`LegacySkinExtensions.cs:67-81`），找不到才退到裸名——顺序不能反，
  // 底色 `animatable:false` 不查帧序列，维持裸名不变。
  'taiko-hit-overlay': ['taikohitcircleoverlay-0', 'taikohitcircleoverlay'],
  // 大鼓（strong note）专属底色/overlay——`LegacyCirclePiece.cs:53-64`，缺失时官方回落普通尺寸
  // 贴图，本仓在渲染器里做这个回落（可选贴图找不到就用 'taiko-don'/'taiko-kat'/'taiko-hit-overlay'），
  // 这里不用候选数组做二次回落，保持这张表里每个逻辑名只对应一个官方文件名。底色不查帧序列。
  'taiko-big': ['taikobigcircle'],
  // overlay 同底色一样查帧序列第 0 帧优先。
  'taiko-big-overlay': ['taikobigcircleoverlay-0', 'taikobigcircleoverlay'],
  // 官方鼓卷由 roll-middle（拉满主体）+ roll-end（尾盖）两张贴图拼成（`LegacyDrumRoll.cs:49-61`）：
  // `taiko-rollbody` 取中段、`taiko-roll-end` 取尾盖。`taiko-roll-middle` 缺失时官方整个回落默认实现
  // （`TaikoLegacySkinTransformer.cs:115-117`，尾盖也不单独出现）；`taiko-roll-end` 缺失时尾盖是空纹理、什么也不画
  // ——两处回落都在渲染器里做（18d），这里每个逻辑名只对应一个官方文件名。
  'taiko-rollbody': ['taiko-roll-middle'],
  'taiko-roll-end': ['taiko-roll-end'],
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

  // mania —— 音符、长条、按键的文件名不再登记在这里（39h 第一阶段）：由 `src/modes/mania/maniaColumnTextures.ts`
  // 按官方 `LegacyNotePiece.cs` / `LegacyHoldNoteHeadPiece.cs` / `LegacyHoldNoteTailPiece.cs` /
  // `LegacyBodyPiece.cs` / `LegacyKeyArea.cs` 的回落链逐列给出（`NoteImageN*` / `KeyImageN*` 声明，回落到
  // `mania-note{1|2|S}{,H,T,L}` 与 `mania-key{1|2|S}{,D}`，中间特殊列走 `S`）。原先把 `mania-note-normal` 等
  // 固定逻辑名映射到 `mania-note1`，会让 2 号列也取 1 号图，已删除。`mania-stage-hint` 不是逐列元素，保留。
  'mania-stage-hint': ['mania-stage-hint'],
  // mania 判定贴图（20h 段 3）：官方 `ManiaLegacySkinTransformer.cs:191-198` 的 `default_hit_result_skin_filenames`
  // （Perfect→mania-hit300g、Great→mania-hit300、Good→mania-hit200、Ok→mania-hit100、Meh→mania-hit50、Miss→mania-hit0）。
  // 帧序列 `-0`、`-1`…不在这张表里：`LegacySkinLayer.getAnimationFrameUrls` 按原名连续探测（`LegacySkinExtensions.cs:92-108`）。
  // `skin.ini` 的 `Hit*` 自定义名由渲染器按 `LegacyManiaSkinConfig.hitFilenames` 先查，查到的名字走同一条探测链。
  'mania-hit0': ['mania-hit0'],
  'mania-hit50': ['mania-hit50'],
  'mania-hit100': ['mania-hit100'],
  'mania-hit200': ['mania-hit200'],
  'mania-hit300': ['mania-hit300'],
  'mania-hit300g': ['mania-hit300g'],
})

