// 渲染层与判定/输入层的坐标变换契约——16 号票正文第 1/2 条要求"一并定下并写进 PR 描述"的那处
// 未裁定契约（`.scratch/rebuild/drafts/01-osu-standard.md` §2.3/§5：三个选项——延续归档"渲染用
// 0.8 缩放、输入读未缩放父级坐标"／对齐官方"连输入一起变换"／把缩放上提到四模式共用的 letterbox
// 层）。
//
// **本票的裁定：对齐官方（选项二），渲染与判定/输入共用这一个模块导出的同一份变换。**
// 理由：
//   1. 官方 `OsuPlayfieldAdjustmentContainer` 本身就是连输入一起变换的（osu!Framework 的坐标系统
//      没有"渲染管渲染、输入管输入"两套并行坐标）——归档"渲染 0.8、输入读未缩放父级坐标"的写法
//      本身就是一处已核实的 bug（baseline-survey），不是可选的历史包袱，选它等于把已知 bug 延续
//      进新实现。
//   2. 选项三（把缩放上提到四模式共用的 letterbox 层）是"往哪个方向进一步抽象"的问题，不是"数值
//      模型选什么"的问题——本模块导出的是纯函数 + 一份不透明的 transform 对象，taiko/catch/mania
//      落地时如果需要跨模式复用，直接在这个文件旁边加 `createTaikoPlayfieldTransform` 之类的
//      姊妹工厂、共享同一套"计算一次 letterbox 缩放、暴露 toCanvas/toLogical"结构即可，不需要
//      现在就设计一个四模式抽象基类——过早抽象所有代价没有对应收益。osu! 的 `BASE_SIZE`(512x384)
//      与"0.8 居中框"的具体数字是本模块目前唯一编码的部分，其余三个模式各自的换算办法留给它们
//      自己的票。
//
// **唯一一处换算**：这个文件是全仓唯一计算"osu!pixel ↔ 画布像素"的地方——渲染器
// （`OsuPlayfieldRenderer.ts`）用它摆放命中圈/approach circle，输入层（`Gameplay.svelte` 的指针
// 事件处理）用同一个 transform 把画布像素点击换算回 osu!pixel 坐标喂给 `OsuRuleset.applyInput`。
//
// **不得放回 CSS**：`<canvas>` 元素本身覆盖整个游玩舞台（比"逻辑 playfield"大得多），不设置
// `overflow: hidden` 去卡出一个 512x384/819.2x614.4 的框——approach circle 起手是 4 倍半径
// （CS 越小半径越大，AR/CS 常见组合下溢出可达约 250px 量级）、打击光效/辉光同样会画到"逻辑
// playfield"边界之外，若用 CSS 把画布裁到 playfield 的名义尺寸，会把这些合法的视觉溢出沿一条
// 笔直的缝切断。溢出与否完全由这个模块算出的坐标 + 渲染器决定，不由容器裁剪决定。
//
// ## 数值模型：官方 `OsuPlayfieldAdjustmentContainer` 的逐层拆解
//
// 官方链路（`osu.Game.Rulesets.Osu/UI/OsuPlayfieldAdjustmentContainer.cs` +
// `osu.Game/Rulesets/UI/PlayfieldAdjustmentContainer.cs`，`git show pinned-b11b274d:<path>` 核对）：
//
//   1. 全局虚拟"游戏区域"固定为 1024×768（`DrawSizePreservingFillContainer.TargetDrawSize`，
//      4:3），按 `DrawSizePreservationStrategy.Minimum` 缩放以适配真实窗口——取
//      `min(实际宽/1024, 实际高/768)` 为缩放系数，让 1024×768 恰好完整装进真实窗口（非约束轴上
//      官方会让逻辑空间向外扩展以填满多出来的宽度/高度；本模块简化为"居中 + 留白"，即经典
//      letterbox/pillarbox——差异只发生在 819.2×614.4 框以外的留白区域画什么，本票没有背景层，
//      这处简化零成本，已与 advisor 核实）。
//   2. `OsuPlayfieldAdjustmentContainer` 自身 `Size = (0.8, 0.8)`（官方注释："Calculated from
//      osu!stable as 512(default gamefield size)/640(default window size)"），在 1024×768 里
//      居中，得到一个 819.2×614.4 的框（`playfield_size_adjust = 0.8`）。
//   3. 框内的 `ScalingContainer`：`Scale = 框宽/OsuPlayfield.BASE_SIZE.X = 819.2/512 = 1.6`——
//      这就是 osu!pixel(512×384) → 框内像素的缩放系数。`AlignWithStoryboard` 在
//      `DrawableOsuRuleset.CreatePlayfieldAdjustmentContainer` 里恒为 `true`（真实. 游玩路径，
//      不是可选项），令 `Position = (0, 8 * Scale)`——整个 512×384 内容在框内**下移** 8*1.6=12.8
//      个单位。
//
//   把三层合成：框内顶部留白从"居中"的 76.8 变成 76.8+12.8=89.6（768 高的 11.67%，
//   即本票正文所说"约 12% 的顶部内缩"——`(76.8 + 8*1.6) / 768 ≈ 0.1167`），底部留白相应缩到
//   76.8-12.8=64.0。这份下移不是本模块的自由发挥，是 `AlignWithStoryboard=true` 这个官方在真实
//   游玩路径上恒定打开的开关算出来的。

/** 官方 `DrawSizePreservingFillContainer.TargetDrawSize`：全局虚拟"游戏区域"，4:3。 */
export const GAME_AREA_SIZE = { width: 1024, height: 768 } as const

/** 官方 `OsuPlayfieldAdjustmentContainer` 的 `playfield_size_adjust`。 */
const PLAYFIELD_SIZE_ADJUST = 0.8

/** 官方 `OsuPlayfield.BASE_SIZE`：hit object 坐标系（osu!pixels）。 */
export const OSU_PLAYFIELD_BASE_SIZE = { width: 512, height: 384 } as const

/** 官方 `ScalingContainer.PlayfieldShift` 为 true 时的位移量（未乘 Scale 前，`ScalingContainer`
 *  自己的坐标单位）。`DrawableOsuRuleset` 恒把 `AlignWithStoryboard` 设为 true，真实游玩路径
 *  没有"不下移"这个分支。 */
const STORYBOARD_ALIGN_SHIFT = 8

export interface PlayfieldTransform {
  /** osu!pixel（512×384 判定坐标系）→ 画布像素。渲染器用它摆放物件；命中判定不使用画布像素，
   *  只在 osu!pixel 空间里做（`OsuRuleset.applyInput` 收的就是 osu!pixel），所以判定不需要反过来
   *  调用 `toOsuPixel`——真正需要反变换的是"点击事件的画布像素 → osu!pixel"这一侧（输入层）。 */
  toCanvas(osuX: number, osuY: number): { x: number; y: number }
  /** 画布像素 → osu!pixel。输入层拿到指针事件在 `<canvas>` 内的像素坐标后，用它换算成
   *  `OsuRuleset.applyInput` 需要的判定坐标——与 `toCanvas` 互为精确逆变换（同一份线性系数）。 */
  toOsuPixel(canvasX: number, canvasY: number): { x: number; y: number }
  /** osu!pixel → 画布像素的标量缩放系数（半径这类"长度"用它换算，不能重新推导一遍——必须与
   *  `toCanvas`/`toOsuPixel` 用的是同一个数，否则圆圈画出来的半径和判定半径对不上）。 */
  readonly scale: number
}

/**
 * 依据画布的真实像素尺寸构造一份变换——画布 resize 时必须重新调用本函数（`PixiApp` 的 resize
 * 回调负责这件事），不能缓存一份旧尺寸算出的 transform 继续用。
 */
export function createOsuPlayfieldTransform(canvasWidth: number, canvasHeight: number): PlayfieldTransform {
  const gameScale = Math.min(canvasWidth / GAME_AREA_SIZE.width, canvasHeight / GAME_AREA_SIZE.height)
  const gameOffsetX = (canvasWidth - GAME_AREA_SIZE.width * gameScale) / 2
  const gameOffsetY = (canvasHeight - GAME_AREA_SIZE.height * gameScale) / 2

  const playfieldBoxWidth = GAME_AREA_SIZE.width * PLAYFIELD_SIZE_ADJUST
  const playfieldBoxHeight = GAME_AREA_SIZE.height * PLAYFIELD_SIZE_ADJUST
  const playfieldOffsetXInGame = (GAME_AREA_SIZE.width - playfieldBoxWidth) / 2
  const playfieldOffsetYInGame = (GAME_AREA_SIZE.height - playfieldBoxHeight) / 2

  // 819.2/512 与 614.4/384 恒相等（框与 BASE_SIZE 同为 4:3），取宽度那一路计算即可。
  const contentScale = playfieldBoxWidth / OSU_PLAYFIELD_BASE_SIZE.width
  const verticalShift = STORYBOARD_ALIGN_SHIFT * contentScale

  const totalScale = contentScale * gameScale
  const originX = gameOffsetX + playfieldOffsetXInGame * gameScale
  const originY = gameOffsetY + (playfieldOffsetYInGame + verticalShift) * gameScale

  return {
    scale: totalScale,
    toCanvas(osuX: number, osuY: number) {
      return { x: originX + osuX * totalScale, y: originY + osuY * totalScale }
    },
    toOsuPixel(canvasX: number, canvasY: number) {
      return { x: (canvasX - originX) / totalScale, y: (canvasY - originY) / totalScale }
    },
  }
}
