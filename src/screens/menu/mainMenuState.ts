// 05b 号票：主菜单两态状态机——`MenuStage` 的 `Initial`/`TopLevel` 迁移、闲置收起判定、
// 展开态方向键的按钮索引运算。移植自两处官方实现（`$OW_REF_ROOT/osu` @ pinned-b11b274d，
// 只读参照树，`git show pinned-b11b274d:<path>` 查证，不 checkout/switch/reset/stash）：
//   - `osu.Game/Screens/Menu/ButtonSystem.cs`——状态机本体（`ButtonSystemState`、`onOsuLogo()`、
//     `ReturnToTopOnIdle`、`:270-277` 附近的闲置回退）。
//   - `osu.Game/Input/GameIdleTracker.cs`——"什么才算闲置"的判定（`AllowIdle =>
//     inputManager.FocusedDrawable == null`），时长由 `osu.Game/OsuGame.cs:1088`
//     `dependencies.CacheAs(idleTracker = new GameIdleTracker(6000))` 给出。
//
// **范围裁剪来源**：官方 `ButtonSystemState`（`git show pinned-b11b274d:osu.Game/Screens/Menu/
// ButtonSystem.cs:528-537`）是七态——`Exit` / `Initial` / `TopLevel` / `Play` / `Multi` / `Edit` /
// `EnteringMode`。本项目是纯前端静态站，没有编辑器 / 多人 / 在线浏览，`Exit` 也没有"退出进程"的
// 语义。2026-09 的旧草稿 §2.2 据此裁到 `Initial`/`TopLevel` 两态（「`Play` 等状态本项目没有对应目的地」）。
//
// **#87 撤回对 `Play` 的裁剪**：漫游（Roam）给了 `Play` 子菜单第二个目的地，所以照官方加回 `Play` 态（`ButtonSystem.cs:152-159`、`:178-182`）：
// 顶层的「开始游玩」不再直接进选歌页，而是展开成 Solo / Roam / Back（官方的 Solo / Multi / Playlists / Daily 里，后三个要在线，本仓没有；
// Roam 放在官方 Multi 的位置）。`Multi` / `Edit` 仍然裁掉（没有目的地）。依据：#87 与所有者要做漫游的决定。

// `EnteringMode` 不是「钻进子菜单」的过渡态，而是**离开主菜单进入某个模式屏时的退场态**（`ButtonSystem.cs:520-523`，
// 由 `MainMenu.OnSuspending` 在 `MainMenu.cs:365` 设置）：按钮收起（`ContractStyle = 1`）、整屏淡出、按钮行左移。
// 这段退场是一次切屏的动画，不是两态之间的迁移，所以不在本状态机里；它的逐帧值在 `menuExitTimeline.ts`（05e，D319），
// 由 `MainMenu.svelte` 在切屏期间驱动。
//
// 本文件只放**纯函数**与不可变状态快照——所有迁移函数返回新对象（或原样返回同一个引用表示
// "没有变化"，方便调用方用 `!==` 判断），完全不碰 DOM / 计时器 / 全局时钟；`nowMs` 由调用方注入
// （生产用 `performance.now()`，测试用可控时钟），因此可被 `node --test` 离线单测。命令式外壳
// （rAF 循环、键盘/鼠标事件监听、logo 点击接线）不在本文件范围内。

export type MenuStage = 'initial' | 'topLevel' | 'play'

/** #87：主菜单的五个按钮（官方 `buttonArea` 的子集：Settings、Back、Solo、Roam（占官方 Multi 的位置）、Play）。 */
export type MenuButtonKind = 'settings' | 'back' | 'play' | 'solo' | 'roam'
/** 官方 `ButtonState`（`MainMenuButton.cs:403-408`）。 */
export type MenuButtonVisualState = 'contracted' | 'expanded' | 'exploded'

/** 官方 GameIdleTracker(6000)，osu.Game/OsuGame.cs:1088。 */
export const IDLE_COLLAPSE_MS = 6000

export interface MenuStateMachine {
  readonly stage: MenuStage
  /** 上一次"计入活跃"的时间戳（毫秒，与调用方传入的 nowMs 同一时间基准，例如 performance.now()）。 */
  readonly lastInteractionMs: number
}

export const INITIAL_MENU_STATE: MenuStateMachine = { stage: 'initial', lastInteractionMs: 0 }

/**
 * 主菜单挂载时的起始状态（49x）。官方 `MainMenu.LogoArriving(logo, resuming)`（`MainMenu.cs:289-291`）：`resuming`（从任何屏返回）时 `Buttons.State = TopLevel`；
 * 第一次到达（Intro 之后，`OnEntering`）不是 resuming，按钮系统停在 Initial。闲置收起（6000 ms，`checkIdleCollapse`）从到达这一刻起算。
 * `resuming` 由调用方给：本仓主菜单每次进入都是重新挂载，「是不是返回」是 `menuSounds.ts` 的 `mainMenuEntry.arrive()`。
 */
export function initialMenuState(resuming: boolean, nowMs: number): MenuStateMachine {
  return resuming ? { stage: 'topLevel', lastInteractionMs: nowMs } : INITIAL_MENU_STATE
}

/**
 * 点击 logo 或按 Enter/Space 激活。修复轮 1（leader 裁定 2026-09-23 item 1，撤回此前"再点 logo 收起"
 * 的裁剪）：票面那句"再次点击logo收起"是票面本身写错了，不是本项目对两态模型的真实裁定——官方
 * `ButtonSystem.cs` 的 `onOsuLogo()`（`git show pinned-b11b274d:osu.Game/Screens/Menu/
 * ButtonSystem.cs:390-404`）：
 * ```
 * case ButtonSystemState.Initial:  State = ButtonSystemState.TopLevel; return true;
 * case ButtonSystemState.TopLevel: buttonsTopLevel.First().TriggerClick(); return false;
 * ```
 * `buttonsTopLevel` 只包含 Play/Edit/Browse/Exit 四个按钮（同文件 178/183/184/188 行），**不包含**
 * Settings——Settings 是同文件 112 行单独 `new MainMenuButton(...OnSettings...)`、从未被
 * `buttonsTopLevel.Add()` 过的一个独立按钮。因此 `buttonsTopLevel.First()` 恒为 Play：
 * 展开态下再次点击/回车 logo，官方语义是**直接触发"开始游玩"**，不是收起。
 * 本项目两态模型没有 TopLevel 之外更深的子菜单，`onOsuLogo()` 的 Initial 分支原样保留
 * （initial→topLevel）；TopLevel 分支简化成"stage 不变、只更新 lastInteractionMs"——
 * 是否需要额外触发 Play 由调用方（`MainMenu.svelte` 的 `handleActivateLogo()`）在检测到
 * "本来就已经是 topLevel" 时自行调用与点击 Play 按钮相同的回调，本函数只负责状态迁移本身。
 * 收起**只**通过 Esc/`collapseMenu()`（官方 `goBack()` 的 `GlobalAction.Back` 分支，TopLevel→Initial）。
 */
export function activateLogo(state: MenuStateMachine, nowMs: number): MenuStateMachine {
  if (state.stage === 'initial') {
    return { stage: 'topLevel', lastInteractionMs: nowMs }
  }
  return recordInteraction(state, nowMs)
}

/**
 * #87：点 logo / Enter / Space 时该做什么（官方 `onOsuLogo()`，`ButtonSystem.cs:390-407`）：Initial 展开到 TopLevel；
 * TopLevel 触发 `buttonsTopLevel.First()` = 开始游玩（进 Play 态）；Play 触发 `buttonsPlay.First()` = Solo。
 */
export function logoAction(stage: MenuStage): 'expand' | 'play' | 'solo' {
  if (stage === 'initial') return 'expand'
  return stage === 'topLevel' ? 'play' : 'solo'
}

/** #87：点「开始游玩」（官方 `State = ButtonSystemState.Play`，`ButtonSystem.cs:178`）：只在 topLevel 生效，其余是空操作（同一引用）。 */
export function enterPlay(state: MenuStateMachine, nowMs: number): MenuStateMachine {
  if (state.stage !== 'topLevel') return state
  return { stage: 'play', lastInteractionMs: nowMs }
}

/**
 * Back / Esc（官方 `goBack()`，`ButtonSystem.cs:357-375`）：topLevel → initial；#87 play → topLevel（`backButton.TriggerClick()`，Back 的动作在 Play 态是
 * `State = TopLevel`，`:116-128`）。initial 是空操作（返回值与输入是同一个引用，方便调用方用 !== 判断有没有变化）。
 */
export function collapseMenu(state: MenuStateMachine, nowMs: number): MenuStateMachine {
  if (state.stage === 'play') return { stage: 'topLevel', lastInteractionMs: nowMs }
  if (state.stage !== 'topLevel') return state
  return { stage: 'initial', lastInteractionMs: nowMs }
}

/** 官方 `MainMenu.ReturnToOsuLogo()`（`MainMenu.cs:252`）：任何展开态直接回 initial；已是 initial 为空操作（同一引用）。 */
export function returnToLogo(state: MenuStateMachine, nowMs: number): MenuStateMachine {
  if (state.stage === 'initial') return state
  return { stage: 'initial', lastInteractionMs: nowMs }
}

/** 记录一次"活跃"（鼠标移动/点击/按键等），只更新时间戳、不改变 stage。 */
export function recordInteraction(state: MenuStateMachine, nowMs: number): MenuStateMachine {
  return { stage: state.stage, lastInteractionMs: nowMs }
}

/**
 * 每帧/每次检查调用：官方 GameIdleTracker.AllowIdle => inputManager.FocusedDrawable == null——
 * hasFocusedControl=true（页面上有元素持有焦点，例如输入框）时即使超过阈值也不收起（对应"闲置"判定被挂起）。
 * 只有 stage 已经展开（topLevel 或 play）、且没有 focused control、且距上次活跃 >= IDLE_COLLAPSE_MS 时才收起。
 */
export function checkIdleCollapse(state: MenuStateMachine, nowMs: number, hasFocusedControl: boolean): MenuStateMachine {
  // #87：play 态同样直接回 initial（官方 `updateIdleState`，`ButtonSystem.cs:270-277`：除 Exit / EnteringMode 外都回 Initial）。
  if (state.stage === 'initial') return state
  if (hasFocusedControl) return state
  if (nowMs - state.lastInteractionMs >= IDLE_COLLAPSE_MS) {
    return { stage: 'initial', lastInteractionMs: nowMs }
  }
  return state
}

/** 展开态下方向键在按钮之间横向移动焦点的纯索引运算：count 是可聚焦按钮总数，direction 是 1（右）或 -1（左），
 *  结果按 count 取模并保持非负（JS 的 % 对负数保留符号，需要手动规整）。 */
export function nextButtonIndex(current: number, direction: 1 | -1, count: number): number {
  if (count <= 0) return 0
  return ((current + direction) % count + count) % count
}

/** 117（A-12）：展开态按钮的字母热键（物理键位，`KeyboardEvent.code`）。官方 `ButtonSystem.cs:112` 设置 `Key.O, Key.S`；
 *  `:178` 开始游玩 `Key.P, Key.M, Key.L`（#87 起照官方：开始游玩先开 Play 子菜单，三个键都到这里）。 */
const TOP_LEVEL_HOTKEYS: Readonly<Record<string, 'play' | 'settings'>> = {
  KeyP: 'play',
  KeyM: 'play',
  KeyL: 'play',
  KeyO: 'settings',
  KeyS: 'settings',
}

/** #87：Play 子菜单的热键。Solo 是官方 `Key.P`（`ButtonSystem.cs:152`）；Roam 是本仓新增，取 R（官方 Play 子菜单没占 R；Multi 的 M、Playlists 的 L 本仓没有）。
 *  Back 官方没有字母键（走 `GlobalAction.Back` = Esc）。 */
const PLAY_HOTKEYS: Readonly<Record<string, 'solo' | 'roam'>> = {
  KeyP: 'solo',
  KeyR: 'roam',
}

/** 一次按键算不算展开态按钮的热键：只在按钮 Expanded 的态（`MainMenuButton.cs:296`）、不是连发、没有 Ctrl / Shift / Alt / Super
 *  （`MainMenuButton.cs:269-280`）时，命中当前态的表才算。play 态里设置与开始游玩是 Exploded（不接输入），所以 O / S / M / L 都不算。 */
export function topLevelHotkey(
  stage: MenuStage,
  e: { readonly code: string; readonly repeat: boolean; readonly ctrlKey: boolean; readonly shiftKey: boolean; readonly altKey: boolean; readonly metaKey: boolean },
): 'play' | 'settings' | 'solo' | 'roam' | null {
  if (stage === 'initial') return null
  if (e.repeat || e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return null
  if (stage === 'play') return PLAY_HOTKEYS[e.code] ?? null
  return TOP_LEVEL_HOTKEYS[e.code] ?? null
}

/** #87：方向键在其间移动焦点的按钮（按屏上从左到右）。官方按钮行次序 `Settings, Back, [logo], Solo, …, Play`（`ButtonSystem.cs:110-135`、`:178-191`）。 */
export function menuButtons(stage: MenuStage): readonly MenuButtonKind[] {
  if (stage === 'topLevel') return ['settings', 'play']
  if (stage === 'play') return ['back', 'solo', 'roam']
  return []
}

/** 官方 `MainMenuButton.VisibleStateMin/Max`：设置与开始游玩只在 TopLevel（缺省 `VisibleState = TopLevel`，`MainMenuButton.cs:47-57`）；
 *  返回是 Play..Edit（`ButtonSystem.cs:130-131`）；Solo 与 Roam 只在 Play（`:159`）。态的先后照官方枚举：Initial < TopLevel < Play。 */
const STAGE_ORDER: Readonly<Record<MenuStage, number>> = { initial: 1, topLevel: 2, play: 3 }
const VISIBLE_RANGE: Readonly<Record<MenuButtonKind, readonly [number, number]>> = {
  settings: [2, 2],
  play: [2, 2],
  back: [3, 5],
  solo: [3, 3],
  roam: [3, 3],
}

/** 官方 `MainMenuButton.UpdateState()`（`MainMenuButton.cs:377-400`）：Initial 一律 Contracted；在可见区间内 Expanded，低于区间 Contracted，高于区间 Exploded。 */
export function buttonVisualState(kind: MenuButtonKind, stage: MenuStage): MenuButtonVisualState {
  if (stage === 'initial') return 'contracted'
  const order = STAGE_ORDER[stage]
  const [min, max] = VISIBLE_RANGE[kind]
  if (order < min) return 'contracted'
  if (order > max) return 'exploded'
  return 'expanded'
}
