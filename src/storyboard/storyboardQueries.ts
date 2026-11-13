// 故事板上的纯查询：对应官方 `Storyboard` 与 `StoryboardSprite` 上的几个只读成员（37b 段 A）。
// 只读 `types.ts` 的数据，不碰渲染与时钟。段 C 的 `Gameplay.svelte` 用它们判定：故事板要不要建、
// 画布是几比几、静态背景要不要让位给故事板里的同名图。

import type { Command, CommandGroup, Storyboard, StoryboardElement, StoryboardSprite } from './types.ts'

function groupHasCommands(group: CommandGroup): boolean {
  return (Object.values(group) as readonly (readonly unknown[])[]).some((list) => list.length > 0)
}

/** 命令组里所有通道的命令跨度：最早的开始与最晚的结束；一条命令都没有时为 `null`。求值（循环周期、生命周期）与解析（`latestEventTime`）共用这一份。 */
export function commandGroupSpan(group: CommandGroup): { start: number; end: number } | null {
  let span: { start: number; end: number } | null = null
  for (const list of Object.values(group) as readonly (readonly Command<unknown>[])[]) {
    for (const c of list) {
      if (span === null) span = { start: c.startTime, end: c.endTime }
      else {
        if (c.startTime < span.start) span.start = c.startTime
        if (c.endTime > span.end) span.end = c.endTime
      }
    }
  }
  return span
}

/** 官方 `StoryboardSprite.EndTimeForDisplay`：自身命令组的最晚结束时间，与每个循环组
 *  "循环起点（含循环体内最早相对开始时间的偏移）+ 循环体自身跨度×总迭代数"取最大值——
 *  循环体如果不是从相对时间 0 开始（例如第一条命令在 loop 内相对 200ms 才起步），
 *  这个偏移不能省略，否则算出的收尾时间会系统性偏晚。没有任何命令时为 `null`。
 *  精灵与视频共用（都有 `commands` 与 `loops`）；触发组不算（官方只看 `Commands` 与 `LoopingGroups`）。 */
export function spriteEndTime(host: Pick<StoryboardSprite, 'commands' | 'loops'>): number | null {
  let latest = commandGroupSpan(host.commands)?.end ?? null
  for (const loop of host.loops) {
    const span = commandGroupSpan(loop.commands)
    if (span === null) continue
    const end = loop.loopStartTime + span.start + (span.end - span.start) * loop.totalIterations
    if (latest === null || end > latest) latest = end
  }
  return latest
}

/** 官方 `StoryboardSprite.HasCommands`（`StoryboardSprite.cs:112`）：自身或任一循环组里有命令。
 *  官方的 `StoryboardCommandGroup.HasCommands`（`Commands/StoryboardCommandGroup.cs:121`）在 `AddCommand` 时置真，
 *  等价于"至少有一条命令"。 */
export function spriteHasCommands(sprite: StoryboardSprite): boolean {
  return groupHasCommands(sprite.commands) || sprite.loops.some((loop) => groupHasCommands(loop.commands))
}

/** 官方 `IStoryboardElement.IsDrawable`：采样恒真（`StoryboardSample.cs:15`）、视频恒真（`StoryboardVideo.cs:22`）、
 *  精灵 = `HasCommands`（`StoryboardSprite.cs:21`）。 */
function elementIsDrawable(element: StoryboardElement): boolean {
  switch (element.kind) {
    case 'sample':
    case 'video':
      return true
    case 'sprite':
    case 'animation':
      return spriteHasCommands(element)
  }
}

/** 官方 `Storyboard.HasDrawable`（`Storyboard.cs:29`）：任一图层的任一元素 `IsDrawable`。 */
export function storyboardHasDrawable(storyboard: Storyboard): boolean {
  return storyboard.layers.some((layer) => layer.elements.some(elementIsDrawable))
}

/** 官方 `DrawableStoryboard` 构造函数里的 `onlyHasVideoElements`（`DrawableStoryboard.cs:68`）：
 *  所有图层的所有元素都是 `StoryboardVideo`。空集为真（C# 的 `All()`）。 */
export function storyboardOnlyHasVideo(storyboard: Storyboard): boolean {
  return storyboard.layers.every((layer) => layer.elements.every((element) => element.kind === 'video'))
}

/** 官方 `Storyboard.ReplacesBackground`（`Storyboard.cs:86-100`）：谱面背景文件非空，且故事板 `Background` 层里有元素的路径与它相等（忽略大小写）。
 *  判断顺序照官方：先判空（`:92-93`），再小写（`:96`）。
 *  官方的 `HasDrawable` 条件不在这里：消费方 `Player.cs:1146` 把它和 `ReplacesBackground` 相与。 */
export function storyboardReplacesBackground(storyboard: Storyboard, backgroundFile: string | null | undefined): boolean {
  if (!backgroundFile) return false
  const wanted = backgroundFile.toLowerCase()
  const background = storyboard.layers.find((layer) => layer.name === 'Background')
  return background?.elements.some((element) => element.path.toLowerCase() === wanted) ?? false
}

/** 官方 `DimmableStoryboard.storyboardMustAlwaysBePresent`（`DimmableStoryboard.cs:59`）：Overlay 层里有任何元素，或任一层里有采样元素。
 *  压暗到 1 时这样的故事板整层不隐藏、只是被压成全黑（Overlay 元素要继续显示在玩法前面，采样要靠它在场才能播放）。 */
export function storyboardMustAlwaysBePresent(storyboard: Storyboard): boolean {
  const overlayHasElements = storyboard.layers.some((layer) => layer.name === 'Overlay' && layer.elements.length > 0)
  return overlayHasElements || storyboard.layers.some((layer) => layer.elements.some((element) => element.kind === 'sample'))
}
