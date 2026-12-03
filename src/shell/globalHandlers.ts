// 38f：全局动作的处理函数表——分发表（`globalActions.ts`）里每个动作真做什么。依赖全部注入，`App.svelte` 在壳层接上真的。
//
// 官方出处（`$OW_REF_ROOT/osu` @ `pinned-b11b274d`；框架 `pinned-framework-2026.629.0`）：
//   · 音量五个动作 → `VolumeOverlay.Adjust`：`OsuGame.cs:1592-1609`；语义见 `volumeControl.ts`。
//   · ToggleFPSDisplay：`OsuGame.cs:1611-1613`，翻转 FPS 计数器的可见性；官方计数器与 `ShowFpsDisplay` 设置双向绑定
//     （`FPSCounter.cs:125-145`），本仓直接翻转同一个设置项（`fpsMeterEnabled`），设置变更提示照常弹（`OsuConfigManager.cs:258`）。
//   · ToggleGameplayMouseButtons：`OsuGame.cs:1624-1627`，翻转 `MouseDisableButtons`（本仓是它的取反：`mouseButtonsEnabledInGameplay`）。
//   · CycleFrameSync（Ctrl+F7）：`osu.Framework/Game.cs:398-405`，按枚举顺序加一、过了 Unlimited 回 VSync；
//     该设置是 tracked（`FrameworkConfigManager.cs:62`），写设置即弹提示。
//   · Home（118 A-11）：`ToolbarHomeButton.cs:16` 的 Hotkey，等于点「主菜单」（`OsuGame.cs:1186-1192` OnHome）；游玩中不处理，同下面的工具栏热键。
//   · 工具栏四个热键：ToggleToolbar `Toolbar.cs:301-315`（游玩中 `OverlayActivation.Disabled` 不处理）、ToggleSettings、
//     ToggleNotifications 与 ToggleNowPlaying（`ToolbarMusicButton.cs:30`）是工具栏按钮的 Hotkey（`ToolbarButton.cs:195-204`，等于点一下按钮）。本仓游玩中工具栏收起，四个都不处理（32c 裁定）。
//   · 音乐热键：`MusicKeyBindingHandler.cs:34-68`，纯规则见 `musicHotkeys.ts`；成功时弹 `MusicActionToast`（`:83-97`）。
//   · 皮肤三键（39l）：`OsuGame.cs:1636-1657` → `SkinManager.SelectRandomSkin / SelectNextSkin / SelectPreviousSkin`（`SkinManager.cs:172-232`）。

import { getSetting, setSetting } from '../settings/store.ts'
import { SETTINGS_SCHEMA, type FrameSyncMode } from '../settings/schema.ts'
import type { GlobalShortcutOverrides } from '../settings/keybinds.ts'
import { describeMusicToast, type OsdChannel } from '../settings/osd.ts'
import type { GlobalActionHandler } from './globalActions.ts'
import type { JukeboxPlayer } from './jukebox.ts'
import { musicOutcome, type MusicAction } from './musicHotkeys.ts'
import type { VolumeAction, VolumeController } from './volumeControl.ts'

/** 框架 `FrameSync` 枚举的声明顺序（`osu.Framework/Configuration/FrameSync.cs:11-26`）。 */
export const FRAME_SYNC_ORDER: readonly FrameSyncMode[] = ['vsync', 'limit2x', 'limit4x', 'limit8x', 'unlimited']

/** Ctrl+F7 的下一档（`Game.cs:398-405`：加一，越过 Unlimited 回 VSync）。 */
export function nextFrameSync(mode: FrameSyncMode): FrameSyncMode {
  const index = FRAME_SYNC_ORDER.indexOf(mode)
  return FRAME_SYNC_ORDER[(index + 1) % FRAME_SYNC_ORDER.length]!
}

export interface GlobalHandlerDeps {
  readonly volume: VolumeController
  readonly osd: OsdChannel
  /** 点唱机：只用到锁、快照与三个动作（`jukebox.ts`）。 */
  readonly jukebox: Pick<JukeboxPlayer, 'selectionLocked' | 'trackControlAllowed' | 'getSnapshot' | 'playedSinceStartMs' | 'togglePlayPause' | 'next' | 'prev'>
  readonly now: () => number
  /** 当前的全局键位覆盖（提示里的快捷键文字每次现取，改键即时生效）。 */
  readonly overrides: () => GlobalShortcutOverrides
  /** 工具栏的热键现在能不能用（游玩中不能）。 */
  readonly toolbarShortcutsEnabled: () => boolean
  readonly toggleToolbar: () => void
  readonly toggleSettings: () => void
  readonly toggleNotifications: () => void
  /** 118 A-11：点一下工具栏「主菜单」（Alt+Home，官方 `ToolbarHomeButton.cs:16` 的 Hotkey）。工具栏收起时照样处理：官方工具栏隐藏时仍收键（`Toolbar.cs:44-45`）。 */
  readonly goHome: () => void
  /** 点一下工具栏的音乐按钮（开关点唱机弹层）。按钮不在（工具栏被 Ctrl+T 收起、intro 等）时返回 false。 */
  readonly toggleNowPlaying: () => boolean
  /** Ctrl+F11（框架 CycleFrameStatistics，`Game.cs:423-437`）：帧统计叠层 off → Minimal → Full → off。运行时状态，不进设置。 */
  readonly cycleFrameStatistics: () => void
  /** 皮肤库的随机与循环（39l，`currentSkin.ts`）。切换后的提示条由 `currentSkinId` 的设置变更提示（osd.ts）出，这里不重复出。 */
  readonly skins: {
    readonly selectRandom: () => void
    readonly cycle: (dir: 1 | -1) => void
  }
}

export function createGlobalHandlers(deps: GlobalHandlerDeps): Record<string, GlobalActionHandler> {
  const volumeAction = (action: string): boolean => deps.volume.handleAction(action as VolumeAction, false, deps.now())

  function music(action: MusicAction): boolean {
    const snapshot = deps.jukebox.getSnapshot()
    const outcome = musicOutcome(
      action,
      false,
      { selectionLocked: deps.jukebox.selectionLocked, trackControlAllowed: deps.jukebox.trackControlAllowed },
      { playing: snapshot.playing || snapshot.startPending || snapshot.resumesAfterPreview, queueLength: snapshot.queue.length, currentIndex: snapshot.currentIndex, currentTimeMs: deps.jukebox.playedSinceStartMs() },
    )
    if (!outcome.handled) return false
    if (action === 'musicPlay') deps.jukebox.togglePlayPause()
    else if (action === 'musicNext') deps.jukebox.next()
    else deps.jukebox.prev()
    if (outcome.toast !== null) deps.osd.show(describeMusicToast(action, outcome.toast, deps.overrides()), deps.now())
    return true
  }

  function whenToolbarUsable(run: () => void): boolean {
    if (!deps.toolbarShortcutsEnabled()) return false
    run()
    return true
  }

  return {
    increaseVolume: volumeAction,
    decreaseVolume: volumeAction,
    previousVolumeMeter: volumeAction,
    nextVolumeMeter: volumeAction,
    toggleMute: volumeAction,

    toggleFpsDisplay() {
      setSetting(SETTINGS_SCHEMA.fpsMeterEnabled, !getSetting(SETTINGS_SCHEMA.fpsMeterEnabled))
      return true
    },
    toggleGameplayMouseButtons() {
      setSetting(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay, !getSetting(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay))
      return true
    },
    cycleFrameSync() {
      setSetting(SETTINGS_SCHEMA.frameSync, nextFrameSync(getSetting(SETTINGS_SCHEMA.frameSync)))
      return true
    },
    cycleFrameStatistics() {
      deps.cycleFrameStatistics()
      return true
    },

    toggleToolbar: () => whenToolbarUsable(deps.toggleToolbar),
    toggleSettings: () => whenToolbarUsable(deps.toggleSettings),
    toggleNotifications: () => whenToolbarUsable(deps.toggleNotifications),
    home: () => whenToolbarUsable(deps.goHome),
    toggleNowPlaying: () => deps.toolbarShortcutsEnabled() && deps.toggleNowPlaying(),

    // 皮肤三键：官方 `OsuGame.cs:1636-1657`，动作之后恒返回 true；游玩中也处理（没有 inGameplay 检查），画面在离开游玩时再套用（39l 裁定 5，见 `currentSkin.ts`）。
    randomSkin() {
      deps.skins.selectRandom()
      return true
    },
    nextSkin() {
      deps.skins.cycle(1)
      return true
    },
    previousSkin() {
      deps.skins.cycle(-1)
      return true
    },

    musicPrev: () => music('musicPrev'),
    musicNext: () => music('musicNext'),
    musicPlay: () => music('musicPlay'),
  }
}
