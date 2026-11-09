# 32b：设置真正作用到游戏——按键计数器、FPS 表、音量与失焦淡出、设置变更提示、HUD 可见性、游玩中鼠标按键（追加票）

**Status:** done

**阻塞于**：32、38、26b+28b（`Gameplay.svelte` / `src/audio/` 此刻归修复轮）、29/38 修复轮（`App.svelte` / `SettingsScreen.svelte` / `src/shell/`）。
**性质**：追加票，接线波（第 4.5 批）。**起因**：[2026-09-13 全仓漏接审计](../audits/2026-09-13-wiring-audit.md) U10 / U11 / U13，以及审计"留给未完成票"一节里无人认领的两个设置键。

## 现状（审计方证据；开工第一步对着提交后的树复核）

| 设置 | 现状 |
| --- | --- |
| **按键计数器**（`keyCounterEnabled`） | 设置页有开关，`Gameplay.svelte:152` 也在喂 `KeyCounterStore`，但 `src/settings/KeyCounter.svelte` **哪里都没挂**。`Gameplay.svelte:149-151` 注释把它推给"工具栏，38 号票"——38 号票票面没有计数器，官方计数器在游玩 HUD 里 |
| **FPS 表**（`fpsMeterEnabled`） | 设置页有开关，`src/settings/FpsMeter.svelte` 无人 import，`FpsCounter.markRender` 零调用点。32 号票说这是真机测帧率的唯一手段——现在做不到 |
| **音量**（`volumeMaster` / `volumeMusic` / `volumeEffect`）、**失焦淡出**（`volumeInactive`）、**滚轮锁音量**（`gameplayScrollLocksVolume`） | schema 里有键，**零消费者、零界面**；`AudioManager.setVolumes` 零调用点 |
| **设置变更提示**（`TRACKED_SETTING_KEYS`） | 只有定义；`schema.ts:17` 提到的 `osd.ts` 不存在 |
| **HUD 可见性**（`hudVisibilityMode`）、**游玩中鼠标按键**（`mouseButtonsEnabledInGameplay`） | schema 里有键，零消费者、零界面 |

## 官方出处（审计方给出，实现方复核；最后两行审计未给出处，**必须自己查到再做**）

| 事实 | 出处 |
| --- | --- |
| 计数器在 HUD 布局里 | `osu.Game/Skinning/ArgonSkin.cs:164`、`:278`；`osu.Game/Screens/Play/HUD/KeyCounterDisplay.cs:43` |
| FPS 计数器全局挂载 | `osu.Game/OsuGame.cs:210`、`:1161` |
| 失焦淡出 `Audio.AddAdjustment(Volume, inactiveVolumeFade)`；音量浮层 `VolumeOverlay`；设置变更 `OnScreenDisplay` + `TrackedSettingToast` | `osu.Game/OsuGame.cs:457`、`:1195`、`:1197`；`osu.Game/Configuration/OsuConfigManager.cs:103`、`:254`；`osu.Game/Overlays/OSD/TrackedSettingToast.cs` |
| `HUDVisibilityMode` 三值的实际行为 | 自己查 `osu.Game/Screens/Play/HUDOverlay.cs` 一带 |
| `MouseDisableButtons` 的实际行为 | 自己查（`OsuSetting.MouseDisableButtons` 的读取点） |

## 要建什么

1. 计数器挂进游玩 HUD（按模式给动作列表），开关即时生效。
2. FPS 表全局挂一次（在任何画布宿主之外），游玩渲染循环每帧 `markRender`。
3. 设置页加音量滑块（主 / 音乐 / 效果）与失焦淡出、滚轮锁音量；`AudioManager` 订阅设置并即时生效；失焦 / 回焦按官方淡出。
4. 设置变更提示：`TRACKED_SETTING_KEYS` 里的键变化时经 38 号票的通知 / 提示通道弹出（形状按 `TrackedSettingToast`，与 38 号票草稿里"OSD 是另一条通道"的区分一致）。
5. `hudVisibilityMode` 与 `mouseButtonsEnabledInGameplay` 按查到的官方行为生效，并在设置页可改。
6. **游玩状态信号**（2026-09-13 leader 追加，来自 38 号票第三修复轮）：官方 `Player.cs:551-559` 由 `inGameplay` / `IsBreakTime` / `IsPaused` 推出 `LocalUserPlayingState`（Playing / Break / NotPlaying），
   `OverlayActivationMode` 与 HUD 可见性（`HUDVisibilityMode.HideDuringGameplay` 在 break 时显示）都依赖它。38 号票在 `App.svelte` 里用"读暂停菜单 / 失败画面的 DOM"近似了它，**且没有 Break 态**。
   本票让 `Gameplay.svelte` 对外交出这份状态（回调或可订阅的 store，形状照官方三态 + 你查到的出处），`App.svelte` 的通知处理模式与本票的 HUD 可见性都改用它，删掉 DOM 近似。
   端到端：谱面 break 区间内发出的通知立即显示、判定中发出的通知延后到 break / 暂停时才显示。

## 验收条件

1. 🔴 **端到端，从真实入口出发**（每项至少一条，**接线拔掉时必须红**）：
   开计数器 → 游玩中按键 → HUD 计数器数字等于按键次数；开 FPS 表 → 页面出现读数且随帧更新；把音乐音量拖到 0 → 音乐增益读数为 0（给出可观测手段）；
   改一项被追踪的设置 → 出现提示；`hudVisibilityMode` 设为 never → 游玩 HUD 不可见；关掉游玩中鼠标按键 → 鼠标点击不产生判定、键盘仍产生。
2. 单测：失焦淡出的目标值与时长按官方；滚轮锁音量在暂停态 / Alt 下的放行规则按官方。
3. 视觉验证循环至少三轮（计数器、FPS 表、音量滑块、设置变更提示各截图对照）。
4. `npm run check` 退出 0。

## 红线

- 不许凭合理推断写官方行为；最后两项查不到出处就在报告里写明，不许猜着做。
- 不许写"怎么错都是绿"的断言。

## 关票（2026-10-07 对账补记）

已于 **2026-09-22 关闭**，提交 `21ecf2e`（分数几何按官方修正，三条存活变异补上断言；门禁偶发红转 02b）。当时票表未打 ✅，2026-10-07 对账补记。
