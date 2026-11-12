// 41：首次运行向导的流程规则。纯状态机，不碰 DOM、不碰设置单例、不碰通知通道：这些副作用都经 `deps` 注入，所以能被 `node --test` 直接测。
//
// 移植自官方 `FirstRunSetupOverlay`（`osu.Game/Overlays/FirstRunSetupOverlay.cs`）与它的基类 `WizardOverlay`（`WizardOverlay.cs`），
// 参照树 `pinned-b11b274d`（`git show pinned-b11b274d:<path>` 查证）：
//
//   | 规则 | 官方 |
//   | --- | --- |
//   | 设置 `ShowFirstRunSetup` 为真时在 `LoadComplete` 调 `Show()` | `FirstRunSetupOverlay.cs:54-56`；缺省 true：`OsuConfigManager.cs:170` |
//   | `Show()` 先 `PerformFromScreen(…, [typeof(MainMenu)])`：不在主菜单就先回去，到了才执行；执行时先 `menu.ReturnToOsuLogo()`，再 `base.Show()` | `:59-70`；`MainMenu.cs:252` |
//   | 弹出时 `CurrentStepIndex == null` 才从第 0 步开始；中途关掉再开停在原来的步骤 | `WizardOverlay.cs:142-148`、`:187-196` |
//   | 关掉（`PopOut`）时 `CurrentStepIndex != null`（没走完）发通知「点击继续」，点它 `Show()` | `FirstRunSetupOverlay.cs:72-89` |
//   | 只有 `ShowNextStep` 之后 `CurrentStepIndex == null`（走完最后一步）才把 `ShowFirstRunSetup` 置 false | `:91-97`；走完在 `WizardOverlay.cs:209-217` |
//   | 返回钮：第 0 步返回 false（浮层照常关闭，即上一条的「中途关掉」）；其余步骤退一步 | `WizardOverlay.cs:124-135` |
//
// 官方五步，本仓两步（票首理由）：语言（`ScreenWelcome` 的语言部分）→ 导入引导（`ScreenBeatmaps` 的本地化替身）。

/** 步骤，顺序即向导顺序。 */
export const FIRST_RUN_STEPS = ['welcome', 'beatmaps'] as const

export type FirstRunStep = (typeof FIRST_RUN_STEPS)[number]

/** 官方 `WizardFooterContent.UpdateButtons` 的 `isLastStep = currentStep == steps.Count - 1`（最后一步的按钮文字是「完成」）。 */
export function isLastFirstRunStep(stepIndex: number): boolean {
  return stepIndex === FIRST_RUN_STEPS.length - 1
}

export interface FirstRunState {
  /** 向导此刻是否显示（官方 `State == Visible`）。 */
  readonly open: boolean
  /** 当前步骤下标；`null` = 还没开始或已走完（官方 `CurrentStepIndex`）。中途关掉时保留原值。 */
  readonly stepIndex: number | null
}

/** 玩家此刻所在的屏幕：启动屏（Intro，不可打断）、主菜单、其余。 */
export type FirstRunLocation = 'startup' | 'menu' | 'elsewhere'

export interface FirstRunDeps {
  /** 设置 `showFirstRunSetup` 此刻的值。 */
  showFirstRunSetup(): boolean
  /** 走完最后一步：把设置置 false。 */
  markDone(): void
  /** 不在主菜单时请壳层回主菜单（官方 `PerformFromScreen` 的「先退回去」）。 */
  returnToMainMenu(): void
  /** 主菜单收回只有 logo 的初始态（官方 `MainMenu.ReturnToOsuLogo`）。 */
  returnToOsuLogo(): void
  /** 发一条「点击继续」通知；通知被点时调 `onActivate`（官方 `Activated = () => { Show(); return true; }`）。 */
  notifyResume(onActivate: () => void): void
}

export interface FirstRunSetup {
  readonly state: FirstRunState
  /** 壳层报告玩家所在的屏幕；等着弹出的请求在到达主菜单时执行。 */
  setLocation(location: FirstRunLocation): void
  /** 官方 `LoadComplete`：设置为真就 `show()`。 */
  startup(): void
  /** 官方 `Show()`。已经显示着就什么也不做。 */
  show(): void
  /** 底部「下一步 / 完成」。 */
  next(): void
  /** 返回钮 / Esc：第 0 步关闭，其余退一步。 */
  back(): void
  /** 关闭（头部 ×、点浮层之外）：没走完就发「点击继续」通知。 */
  hide(): void
  subscribe(listener: (state: FirstRunState) => void): () => void
}

export function createFirstRunSetup(deps: FirstRunDeps): FirstRunSetup {
  let state: FirstRunState = { open: false, stepIndex: null }
  let location: FirstRunLocation = 'startup'
  let pending = false
  const listeners = new Set<(state: FirstRunState) => void>()

  function set(next: FirstRunState): void {
    state = next
    for (const listener of [...listeners]) listener(state)
  }

  function openNow(): void {
    pending = false
    deps.returnToOsuLogo()
    set({ open: true, stepIndex: state.stepIndex ?? 0 })
  }

  function show(): void {
    if (state.open) return
    if (location === 'menu') {
      openNow()
      return
    }
    pending = true
    if (location === 'elsewhere') deps.returnToMainMenu()
  }

  function hide(): void {
    if (!state.open) return
    set({ open: false, stepIndex: state.stepIndex })
    if (state.stepIndex !== null) deps.notifyResume(show)
  }

  return {
    get state() {
      return state
    },
    setLocation(next) {
      location = next
      if (next === 'menu' && pending) openNow()
    },
    startup() {
      if (deps.showFirstRunSetup()) show()
    },
    show,
    next() {
      if (!state.open || state.stepIndex === null) return
      if (!isLastFirstRunStep(state.stepIndex)) {
        set({ open: true, stepIndex: state.stepIndex + 1 })
        return
      }
      set({ open: false, stepIndex: null })
      deps.markDone()
    },
    back() {
      if (!state.open || state.stepIndex === null) return
      if (state.stepIndex === 0) {
        hide()
        return
      }
      set({ open: true, stepIndex: state.stepIndex - 1 })
    },
    hide,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
