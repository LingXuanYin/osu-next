# 40: 游玩内实时排行榜 HUD

**What to build:** 游玩时屏幕上常驻的实时排行榜：跟自己的历史最好成绩实时较劲。

与选歌页那个静态列表**不是同一个东西**：这是游玩中随分数变化实时更新的 HUD 组件，
数据源与 29 号票同一份。官方默认开启，是皮肤可摆放的 HUD 组件。

⚠️ **一处未核实**：官方 Argon 的硬编码 HUD 清单里**不含**排行榜，而设置默认为开——
两者如何并存**没有查清**，**不要当作已知事实**。本票要么查清，要么明确记录为未解并给出你的处理。

**Blocked by:** 29, 07

**Status:** done

- [ ] 游玩中显示本机历史成绩排名，随当前分数实时更新
- [ ] 可通过设置关闭
- [ ] 无历史成绩时有合理的空态
- [ ] Argon 布局与默认开启的并存问题已查清或已明确记录

---

## 追加（2026-09-13，leader 核实）：票面那处"未核实"已查清——前提是错的

`$OW_REF_ROOT/osu` @ `pinned-b11b274d`：

| 事实 | 出处 |
| --- | --- |
| 🔴 **Argon 的 HUD 清单里有排行榜**：`MainHUDComponents`（ruleset 非空分支）的 `Children` 第一项就是 `new DrawableGameplayLeaderboard()`，布局回调里定位到 `Position = (36, 115)`。票面"Argon 硬编码 HUD 清单不含排行榜"不成立，**不存在需要调和的矛盾** | `osu.Game/Skinning/ArgonSkin.cs:109-139` |
| 设置 `OsuSetting.GameplayLeaderboard` 默认 true，在设置页 Gameplay → HUD；它是 `CreateTrackedSettings()` 里会弹设置变更 OSD 的 7 项之一 | `OsuConfigManager.cs:155`、`:270`；`Overlays/Settings/Sections/Gameplay/HUDSettings.cs:47` |
| 可见性 = `player.Configuration.ShowLeaderboard != false && (设置值 \|\| AlwaysShown)`，`FadeTo(…, 100, OutQuint)` | `osu.Game/Screens/Play/HUD/DrawableGameplayLeaderboard.cs:118` |
| 展开 = `!CollapseDuringGameplay \|\| 不在 Playing 态 \|\| 按住显示 HUD`；`CollapseDuringGameplay` 是组件级设置、**默认 true** | 同上 `:34`、`:119` |
| 尺寸 `Width = 260 + SHEAR_WIDTH + ELASTIC_WIDTH_LENIENCE`、`Height = 300`；行间距 `2.5`；重排动画 `LayoutDuration = 450, OutQuint` | 同上 `:52-78` |
| **数据源（单人）**：`SoloGameplayLeaderboardProvider` 取 `LeaderboardManager.Scores`（= 选歌页当前那份排行榜）按总分排序，外加本局一条 `tracked: true`、`TotalScoreTiebreaker = long.MaxValue`（平分时本局排在已有成绩之后）；`ComboDisplayMode.Highest`；**每 1000 ms 重排一次** | `osu.Game/Screens/Play/Leaderboards/SoloGameplayLeaderboardProvider.cs` |
| 名次：排行榜不是 partial 时名次 = 排序下标 + 1（本项目只有本机成绩，恒不 partial，partial 那一支不需要移植） | 同上 `sort()` |
| `SoloPlayer`、`ReplayPlayer`、`SoloSpectatorPlayer` 都挂同一个 provider——**看回放时也显示** | `SoloPlayer.cs:23`、`ReplayPlayer.cs:38` |

⇒ 本票数据源就是 29 号票选歌页排行榜那一份；验收第 4 条改为"已查清"，把上表写进组件头注释即可。

## Comments

- 2026-11-11 leader 关票：并入集成分支 `a5aa56f0`。impl/40 44301de9；并入后 leader npm run check 7109/7109；tests/40-gameplay-leaderboard.spec.ts 6/6（--gpu）；视觉三轮（第 1 轮查出行高 1.2 裁分数行，照 DrawableGameplayLeaderboardScore.cs:243-288 改 1）。验收第 4 条已查清，出处表在 GameplayLeaderboard.svelte 头注释。未取得先红：App 开局读历史、Gameplay 挂载与 Tab/Ctrl 接线、设置页开关（只有端到端能证）。偏差：头像占位；按右层宽度逐帧隐藏文字的阈值只在展开/折叠时处理；行内顶底渐隐用视口遮罩近似；holdForHud 只管排行榜展开；toggleInGameInterface 未接线。回归交门禁：32b、gameplay-four-modes、27-3-watch-controls、local-scores、46a、16b。
