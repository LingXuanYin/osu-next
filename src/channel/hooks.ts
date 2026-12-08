// 渠道扩展点（Neta Studio / Cohub 等托管运行时）。主干只在几处调这里的函数，注册表默认为空，
// 所以在普通站点上主干行为与没有这个文件时完全一样；只有渠道代码（`src/channel/neta.ts`）确认自己
// 跑在对应运行时里之后才注册。这里不依赖任何渠道 SDK，主干可以直接静态导入。
//
// 主干的接入点（每处一两行，合并 master 时冲突面最小）：
//   - `storage/importFlow.ts` 的 `importPickedFiles` / `importDroppedFiles`：先过 `claimUnhandledFiles`；
//   - `screens/SongSelect.svelte` 的文件选择框 `accept`：拼上 `extraPickerAccept()`；
//   - `screens/songSelectPanelMenu.ts` 的难度菜单：末尾拼上 `extraDifficultyMenuEntries()`；
//   - `screens/SongSelect.svelte` 的 `onPanelMenuSelect`：没认出的 id 交给 `runDifficultyAction`；
//   - `shell/JukeboxPopover.svelte`：渲染 `nowPlayingActions`；
//   - `shell/Toolbar.svelte` 右组、通知按钮左边：每个 `toolbarItems` 挂一个空容器（没有注册时一个元素也不渲染）。
import type { ContextMenuEntry } from '../shell/contextMenuLayout.ts'

/** 和 `storage/importFlow.ts` 的 `ImportSourceFile` 同形；这里不导入它，免得主干与本文件互相引用。 */
export interface ChannelFile {
  readonly name: string
  readonly webkitRelativePath?: string
  arrayBuffer(): Promise<ArrayBuffer>
}

export interface FileClaimer {
  /** 文件选择框额外接受的扩展名（如 `.mp3`）。 */
  readonly accept: readonly string[]
  /** 拿到一批用户文件，返回它接手处理的那些（同一批对象的子集）；其余交回主干照常导入。 */
  claim(files: readonly ChannelFile[]): readonly ChannelFile[]
}

export interface DifficultyActionTarget {
  readonly setId: string
  readonly difficultyFilename: string
}

export interface DifficultyAction {
  /** 菜单项 id，用 `<渠道>-` 前缀，别和主干的 `play` / `delete` 等撞上。 */
  readonly id: string
  readonly label: string
  run(target: DifficultyActionTarget): void
}

export interface NowPlayingTarget {
  /** 当前曲目的谱面集 id（`JukeboxTrack.id`）。 */
  readonly setId: string
  readonly title: string
}

export interface NowPlayingAction {
  readonly id: string
  readonly label: string
  run(target: NowPlayingTarget): void
}

/** 顶栏右组的渠道项。渠道自己挂进容器、自己管样式与显隐：没东西要显示时什么也不渲染，容器就不占位。 */
export interface ToolbarItem {
  readonly id: string
  /** 挂进 `target`（顶栏里的一个 flex 容器，高度等于顶栏），返回卸载函数。 */
  mount(target: HTMLElement): () => void
}

const claimers: FileClaimer[] = []
const difficultyActions: DifficultyAction[] = []
let nowPlayingList: readonly NowPlayingAction[] = []
const nowPlayingListeners = new Set<(list: readonly NowPlayingAction[]) => void>()

export function registerFileClaimer(claimer: FileClaimer): void {
  claimers.push(claimer)
}

/** 交给已注册的认领器，返回没人认领、主干照常处理的文件。认领器出错时不吞掉用户的文件：全部原样交回。 */
export function claimUnhandledFiles<T extends ChannelFile>(files: readonly T[]): T[] {
  let rest: T[] = [...files]
  for (const claimer of claimers) {
    if (rest.length === 0) break
    try {
      const taken = new Set(claimer.claim(rest))
      rest = rest.filter((f) => !taken.has(f))
    } catch (err) {
      console.error('[channel] file claimer failed', err)
    }
  }
  return rest
}

export function extraPickerAccept(): string[] {
  return claimers.flatMap((c) => c.accept)
}

export function registerDifficultyAction(action: DifficultyAction): void {
  difficultyActions.push(action)
}

/** 难度面板右键菜单末尾的额外项；没有注册时为空（连分隔线也没有）。 */
export function extraDifficultyMenuEntries(): ContextMenuEntry[] {
  if (difficultyActions.length === 0) return []
  return [{ kind: 'spacer' }, ...difficultyActions.map((a): ContextMenuEntry => ({ kind: 'item', id: a.id, label: a.label, tone: 'standard' }))]
}

/** 按 id 执行渠道注册的难度动作；不是渠道的 id 返回 `false`，主干照常处理。 */
export function runDifficultyAction(id: string, target: DifficultyActionTarget): boolean {
  const action = difficultyActions.find((a) => a.id === id)
  if (!action) return false
  action.run(target)
  return true
}

export function registerNowPlayingAction(action: NowPlayingAction): void {
  nowPlayingList = [...nowPlayingList, action]
  for (const listener of [...nowPlayingListeners]) listener(nowPlayingList)
}

/** Svelte store 约定（`$nowPlayingActions`）：订阅时立即收到当前列表，之后每次注册再收一次。 */
export const nowPlayingActions = {
  subscribe(listener: (list: readonly NowPlayingAction[]) => void): () => void {
    nowPlayingListeners.add(listener)
    listener(nowPlayingList)
    return () => nowPlayingListeners.delete(listener)
  },
}

let toolbarList: readonly ToolbarItem[] = []
const toolbarListeners = new Set<(list: readonly ToolbarItem[]) => void>()

export function registerToolbarItem(item: ToolbarItem): void {
  toolbarList = [...toolbarList, item]
  for (const listener of [...toolbarListeners]) listener(toolbarList)
}

/** Svelte store 约定（`$toolbarItems`）。 */
export const toolbarItems = {
  subscribe(listener: (list: readonly ToolbarItem[]) => void): () => void {
    toolbarListeners.add(listener)
    listener(toolbarList)
    return () => toolbarListeners.delete(listener)
  },
}

/** Svelte action：`<div use:mountToolbarItem={item}>`。 */
export function mountToolbarItem(node: HTMLElement, item: ToolbarItem): { destroy(): void } {
  const unmount = item.mount(node)
  return { destroy: unmount }
}

export function resetChannelHooksForTest(): void {
  toolbarList = []
  toolbarListeners.clear()
  claimers.length = 0
  difficultyActions.length = 0
  nowPlayingList = []
  nowPlayingListeners.clear()
}
