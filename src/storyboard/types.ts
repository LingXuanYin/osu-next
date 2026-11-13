// 故事板数据模型。移植自 ppy/osu 的 `osu.Game/Storyboards/**`（参照点 pinned-b11b274d），
// 但做了一处结构性简化：官方把"循环组"实现成"把每条命令的时间戳加上循环起点后原样并入同一组
// SortedList，再靠 TransformSequence.Loop() 在渲染帧里重复"——这依赖有状态的帧驱动 Drawable。
// 本项目的求值必须是"时间的纯函数"（36 号票硬约束），所以循环组单独建模（`LoopGroup`，
// 命令时间保持解析时的**相对**时间，不预先加循环起点）。`evaluate.ts` 在编译期（懒缓存,只做
// 一次)把每个循环按 `totalIterations` 展开成对应份数的绝对时间副本、与同属性的非循环命令合并
// 排序,再用二分查找求值——不是"运行期按迭代号做模运算",是"提前铺平成一条更长的有序时间轴"。
// 铺平份数按 `MAX_LOOP_EXPANSIONS_PER_COMMAND` 封顶（见 `evaluate.ts` 头注释),这是显式写明的
// 简化,不是官方行为的一部分。触发组（`T`）只解析并保留数据（`TriggerGroup`，挂在精灵 / 视频的 `triggers` 上），
// 不实现任何运行时语义、求值也不读它——官方自己也只解析、从不触发（`StoryboardSprite.cs:17,131-134`；51 R2 P3-54，
// spec 故事 437 与 45 号票裁定 6 正文；36 号票的「显式忽略」只对求值成立）。

import type { Easing } from './easing.ts'

export type Vec2 = { readonly x: number; readonly y: number }
export type Colour = { readonly r: number; readonly g: number; readonly b: number }

/** 9 个官方锚点 + 未知/Custom 时的兜底（官方 `parseOrigin` 的 default 分支同样落到 TopLeft）。 */
export type StoryboardOrigin =
  | 'TopLeft'
  | 'TopCentre'
  | 'TopRight'
  | 'CentreLeft'
  | 'Centre'
  | 'CentreRight'
  | 'BottomLeft'
  | 'BottomCentre'
  | 'BottomRight'

export interface Command<T> {
  readonly easing: Easing
  readonly startTime: number
  readonly endTime: number
  readonly startValue: T
  readonly endValue: T
}

/** 对应官方 `StoryboardCommandGroup`：一个精灵/动画身上按属性分好类的命令列表，
 *  每一类内部都必须按 startTime 升序（`parser.ts` 负责排序，`evaluate.ts` 的二分查找依赖它）。 */
export interface CommandGroup {
  x: Command<number>[]
  y: Command<number>[]
  scale: Command<number>[]
  vectorScale: Command<Vec2>[]
  rotation: Command<number>[]
  colour: Command<Colour>[]
  alpha: Command<number>[]
  additive: Command<boolean>[]
  flipH: Command<boolean>[]
  flipV: Command<boolean>[]
}

/** 对应官方 `StoryboardLoopingGroup`：`commands` 里的时间是解析时的**相对**时间
 *  （循环体第一次迭代的时间，`loopStartTime` 还没加上去）。 */
export interface LoopGroup {
  readonly loopStartTime: number
  /** 恒 >=1——官方构造函数把 `repeatCount<=0` 钳到 1（"至少播一遍"）。 */
  readonly totalIterations: number
  readonly commands: CommandGroup
}

/** 对应官方 `StoryboardTriggerGroup`（`StoryboardTriggerGroup.cs`）：`T` 行的触发名、时间窗、分组号，与它名下的命令。
 *  只保留数据，没有任何运行时语义：求值、生命周期与 `HasCommands` 都不看它（官方 `StoryboardSprite` 的 `EndTime` / `HasCommands` 也只看 `Commands` 与 `LoopingGroups`）。 */
export interface TriggerGroup {
  readonly triggerName: string
  /** 缺省 `double.MinValue`（`LegacyStoryboardDecoder.cs:208`），即 `-Number.MAX_VALUE`。 */
  readonly triggerStartTime: number
  /** 缺省 `double.MaxValue`（`:209`）。 */
  readonly triggerEndTime: number
  /** 文件里的值取负（`:210-211`，照官方 stable 引用），缺省 0。 */
  readonly groupNumber: number
  readonly commands: CommandGroup
}

export type AnimationLoopType = 'LoopForever' | 'LoopOnce'

export interface StoryboardSprite {
  readonly kind: 'sprite' | 'animation'
  readonly layer: string
  readonly origin: StoryboardOrigin
  /** 归档内相对路径（未清洗大小写/斜杠，见 `resolveStoryboardAsset`）。 */
  readonly path: string
  readonly initialPosition: Vec2
  readonly commands: CommandGroup
  readonly loops: LoopGroup[]
  /** 官方 `StoryboardSprite.TriggerGroups`；解析器恒写出（可为空数组），手写夹具可省略。 */
  readonly triggers?: TriggerGroup[]
  /** 仅 kind === 'animation' 时有意义。 */
  readonly frameCount: number
  readonly frameDelayMs: number
  readonly loopType: AnimationLoopType
}

export interface StoryboardSample {
  readonly kind: 'sample'
  readonly layer: string
  readonly time: number
  readonly path: string
  /** 0-100，与谱面音效音量同一量纲。 */
  readonly volume: number
}

/** 对应官方 `StoryboardVideo`（`osu.Game/Storyboards/StoryboardVideo.cs:10-25`）：`Video` 事件行建成的元素，放在 `Video` 层。
 *  官方视频固定在画布中心、没有坐标与缩放参数（`StoryboardVideo.cs:13` 的 `Anchor.Centre` / `Vector2.Zero`），所以这里不存位置。
 *  淡入淡出与播放位置不在这里算：官方在 `DrawableStoryboardVideo.cs:68-75` 里做，渲染层按 `startTime` 与视频时长算。 */
export interface StoryboardVideo {
  readonly kind: 'video'
  /** 官方 `StoryboardVideo.StartTime`：`Video` 行的第二个字段，原始毫秒值。官方故事板解码器不加版本偏移（`LegacyStoryboardDecoder.cs:139`）。 */
  readonly startTime: number
  /** 归档内相对路径（同 `StoryboardSprite.path`）。扩展名已在解析时过了官方白名单。 */
  readonly path: string
  /** 挂在视频上的命令：官方 `DrawableStoryboardVideo.cs:59` 对视频应用全部故事板命令（`Video.ApplyTransforms`）。 */
  readonly commands: CommandGroup
  readonly loops: LoopGroup[]
  /** 同 `StoryboardSprite.triggers`。 */
  readonly triggers?: TriggerGroup[]
}

export type StoryboardElement = StoryboardSprite | StoryboardSample | StoryboardVideo

export interface StoryboardLayer {
  readonly name: string
  /** 官方 `StoryboardLayer.Depth`——数值越大越靠后（越先画）。见 `Storyboard()` 构造函数里
   *  Video=4/Background=3/Fail=2/Pass=1/Foreground=0 这组写死的深度。 */
  readonly depth: number
  readonly visibleWhenPassing: boolean
  readonly visibleWhenFailing: boolean
  readonly elements: StoryboardElement[]
}

export interface Storyboard {
  readonly layers: StoryboardLayer[]
  readonly useSkinSprites: boolean
  readonly widescreenStoryboard: boolean
  /** 官方 `Storyboard.LatestEventTime`——用于"尾声延迟"：所有非 Video 元素里最晚结束的时刻，
   *  没有任何元素时为 `null`（`outro.ts` 据此判定"没有故事板可等"）。 */
  readonly latestEventTime: number | null
  /** 官方 `Storyboard.EarliestEventTime`（`Storyboard.cs:40-42`）——用于起播时刻：所有非 Video 元素里最早开始的时刻，
   *  没有任何元素时为 `null`。精灵取官方 `StoryboardSprite.StartTime`，采样取 `time`。视频元素不算（官方过滤 `StoryboardVideo` 类型，见 `parser.ts`）。
   *  一个命令都没有的精灵，官方 `StartTime` 是 `double.MaxValue`（`StoryboardCommandGroup.cs:60`），这里同取 `Number.MAX_VALUE`：
   *  `MinBy` 不会选它，除非所有元素都是这种精灵。 */
  readonly earliestEventTime: number | null
}
