// 44 段 C（C7 屏幕退出音）：一次离开屏幕的导航该不该响退出音（纯函数，接线在 `App.svelte`）。
// 官方 `OsuScreen.OnExiting`（`osu.Game/Screens/OsuScreen.cs:245-253`，`pinned-b11b274d`）：
//   `ValidForResume && PlayExitSound && e.Next == e.Destination` 才播。一次导航只有「直接落在目标上方的那一屏」满足 `Next == Destination`
//   （framework `ScreenStack.MakeCurrent`，`ScreenStack.cs:230-262`，逐屏退出、每屏收到的 `Destination` 都是最终目标；`this.Exit()` 退出自己时 `Destination` 取 `Next`），
//   所以从很深的屏一路退回去也只响一声（官方注释 `:246-249` 写的就是这个目的：避免大清栈时许多样本叠在一起）。
//   `PlayExitSound` 为假：`MainMenu.cs:95`、`IntroScreen.cs:71`、联机子屏（`OnlinePlaySubScreen.cs:15`）、`Player` 重开时（`Player.cs:65`）。
//   `ValidForResume` 为假：`PlayerLoader` 把 `Player` 推上去之前（`PlayerLoader.cs:724`）；`Player` 通关之后（`Player.cs:824-866`）。其余缺省为真。
// 官方栈：主菜单 → 选歌页 → 过渡屏 →（游玩）→ 结算页；从排行榜点开的成绩详情页直接叠在选歌页上。

/** 本站 `App.svelte` 的 `screen` 对应到官方栈上的屏：`play` 的 `loader` 相位是过渡屏在顶，`playing` 相位是游玩在顶；结算页分「刚打完」与「成绩详情」。 */
export type ExitScreen = 'intro' | 'menu' | 'select' | 'loader' | 'player' | 'results' | 'resultsDetail'

interface StackEntry {
  readonly screen: ExitScreen
  /** 官方 `ValidForResume`（退出的那一刻）。 */
  readonly valid: boolean
}

/** 栈底到栈顶。 */
function stackOf(top: ExitScreen): StackEntry[] {
  switch (top) {
    case 'intro':
      return [{ screen: 'intro', valid: true }]
    case 'menu':
      return [{ screen: 'menu', valid: true }]
    case 'select':
      return [{ screen: 'menu', valid: true }, { screen: 'select', valid: true }]
    case 'loader':
      return [{ screen: 'menu', valid: true }, { screen: 'select', valid: true }, { screen: 'loader', valid: true }]
    case 'player':
      return [{ screen: 'menu', valid: true }, { screen: 'select', valid: true }, { screen: 'loader', valid: false }, { screen: 'player', valid: true }]
    case 'results':
      return [
        { screen: 'menu', valid: true },
        { screen: 'select', valid: true },
        { screen: 'loader', valid: false },
        { screen: 'player', valid: false },
        { screen: 'results', valid: true },
      ]
    case 'resultsDetail':
      return [{ screen: 'menu', valid: true }, { screen: 'select', valid: true }, { screen: 'results', valid: true }]
  }
}

const SILENT_EXIT: ReadonlySet<ExitScreen> = new Set(['intro', 'menu'])

export type ExitNavigation = { readonly kind: 'exit' } | { readonly kind: 'makeCurrent'; readonly target: ExitScreen }

/** 从 `current`（栈顶）出发做这次导航，要不要响一声退出音。 */
export function exitSoundPlays(current: ExitScreen, navigation: ExitNavigation): boolean {
  const stack = stackOf(current)
  let exiting: StackEntry | undefined
  if (navigation.kind === 'exit') {
    exiting = stack[stack.length - 1]
  } else {
    const at = stack.findIndex((entry) => entry.screen === navigation.target)
    exiting = at < 0 ? undefined : stack[at + 1]
  }
  return exiting !== undefined && exiting.valid && !SILENT_EXIT.has(exiting.screen)
}
