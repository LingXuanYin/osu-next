# 25d：osu 回放分析叠层（追加票）

**Status:** done

**阻塞于**：**27**（同一屏 `src/screens/Gameplay.svelte` 的观战控制面，归属链 27 → 40）；**17c**（故事 274 的「隐藏游玩光标」要求游玩画面里**先有**光标精灵）。
**性质**：功能 parity（功能 + 观感）。**起因**：45 号对账（2026-10-14）查出 spec 故事 31、32、33、34、272、273、274、275、513、514 从未开票。Q24 裁定要做（仅 osu!、仅观看/AT 场景）。

## 现象

- **整套没有代码，也没有任何票面**：27 号票只含暂停/快进/倍速/逐帧步进/横幅，不含分析叠层。
- **「隐藏游玩光标」现在是空谈**：故事 274、514 要求能选择只显示轨迹而隐藏光标本体，但游玩画面**本身就没有光标精灵**（→ 17c）。
- 数据源是现成的：25 号票（已关）录制的回放帧里已有光标位置与点击事件；26 号票（已关）有 seek。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game.Rulesets.Osu/UI/ReplayAnalysisSettings.cs`：已核实五个设置项——`ShowClickMarkers`、`ShowAimMarkers`（注意：属性名是 AimMarkers，但 `[SettingSource]` 的 label 用的是 `ShowFrameMarkers`，**这是官方的命名不一致，照抄时照 label**）、`ShowCursorPath`、`HideSkinCursor`（label 是 `HideGameplayCursor`）；以及 `DisplayLength` = `BindableInt`，`MinValue = 200`、`MaxValue = 2000`、`Default = 800`、`Precision = 200`。**默认全关**（每个 `BindableBool` 都不设初值 = false，与本故事 275 的要求一致，开工时逐行确认）。
   - `osu.Game.Rulesets.Osu/UI/ReplayAnalysisOverlay.cs`：叠层的装配、只在观看场景出现的位置。
   - `osu.Game.Rulesets.Osu/UI/ReplayAnalysis/`：`ClickMarker.cs`、`ClickMarkerContainer.cs`、`FrameMarker.cs`、`FrameMarkerContainer.cs`、`CursorPathContainer.cs`、`AnalysisFrameEntry.cs`、`AnalysisMarker.cs`。逐个覆盖：点击标记的坐标与左右键区分、逐帧标记、光标轨迹线的淡出与显示时长。
2. **实现**：在 27 号票的观战控制面里新增一层（osu! 专属）。数据来自整份回放帧序列。
   - **不碰进行中的判定状态**：分析层只读回放帧，与判定核心无耦合（本票据此可以独立于判定票）。
3. **四个开关 + 显示时长**：默认全关；只在观看回放/AT 场景可能出现（实况游玩时**完全不存在这个组件**，故事 275 原文）。
   - 设置 UI 归 32c 之后；本票先把开关做出可用形态（并入 27 的观战设置面）。
4. **隐藏光标本体**：与 17c 的光标层协调——这是「不渲染光标」的一个开关，不是另建一份光标。

## 验收条件

1. 规则表逐条带出处，含五个设置项的默认值与域。
2. 🔴 **端到端从真实入口**（首页 → 选歌 → 从本地成绩打开一局回放 → 打开分析设置）：
   - 打开点击标记后，回放里出现标记，位置等于该帧的光标坐标、左右键可区分；拔线必须红。
   - 打开逐帧标记后出现采样点；拔线必须红。
   - 打开光标轨迹后出现折线，显示长度随 `DisplayLength`（200/800/2000 三档）改变；拔线必须红。
   - 打开「隐藏游玩光标」后光标本体消失但轨迹还在；拔线必须红。
   - **实况游玩（非回放）时这些控件完全不存在**；拔线（让它在实况也出现）必须红。
3. 回归：27 号票的 spec、`tests/gameplay-pause-fail.spec.ts`、17c 的 spec；`npm run check` 退出 0。
4. 视觉循环 **≥3 轮**，亲眼看 PNG：四种叠层各自单独打开、以及全开的对照。

## 红线 / 约束

- port 块：**42440**。
- `src/screens/Gameplay.svelte` 与 16b / 37b / 40 / 05c 串行。
- **素材边界**：标记与轨迹线全部自绘。

## Comments

- 2026-11-11 leader 关票：并入集成分支 `c591c10d`。impl/25d da61f452（并入 82ba1c9d；与 39g 4a19a5ae 同改 osuCursorLayer / OsuPlayfieldRenderer，leader merge 无冲突）；leader 在合并树上 npm run check 8232/8232。实现方：25d spec 5/5（--gpu）；视觉三轮（1280 稀帧 / 50 Hz 密帧 / 1920）无改动；impeccable detect --json 两文件 []。先红：单测 25 条与 12 处拔线取得；Gameplay isWatching 接线与回放面板分析组只由端到端覆盖。已知差异：本仓回放帧逐输入事件（官方约 60 Hz 采样），同显示长度内标记数不同；CursorPathContainer Position = min 的怪癖未照搬；显示长度取整 Math.round（官方银行家舍入）。
