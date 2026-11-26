# 308：补官方 mod 卡的悬停提示（`ModButtonTooltip`，内容为 mod 的 Description）

**Status:** done

**类别**：enhancement（复刻缺口） · **区域**：mod 面板
**来源**：2026-11-20，范围外发现。

## 现象

- 官方 mod 卡悬停时显示提示，内容是 `mod.Description`（`ModButtonTooltip.cs:15`）。

## 待定

1. 逐个核对官方各 mod 的 Description 原文（写在 `osu.Game` 的 C# 里，可抄）。
2. 核对提示的版式与时序，然后决定范围；三语译文自写。

## Agent Brief（2026-11-22 leader 分诊）

**Category:** enhancement（复刻缺口）
**Summary:** mod 卡悬停显示官方的提示：mod 的描述，加一行互斥列表（列表为空时显示「Compatible with all mods」）；时序与位置照官方。**排在 302 之后做**：302 新增的 11 个 mod 的描述由本票补上。

**官方：** 选歌页实际弹的是 `IncompatibilityDisplayingTooltip`（`UserModSelectOverlay.cs:74` → `IncompatibilityDisplayingModPanel.cs:61`）。`ModButtonTooltip.cs:21-64`（圆角 5，底 Background6，内距左右 10、上下 5，淡入淡出各 200 ms OutQuint，内容未变不重设）；`IncompatibilityDisplayingTooltip.cs:27-58`（「Incompatible with:」一行，上边距 5，0.7 缩放的互斥 mod 图标）；`TooltipContainer.cs:38`、`:44`（延迟 220、半径 20）、`:106-143`（光标东南，右边界留 5，下溢翻到上方）、`:279-325`、`:355`；`OsuTooltipContainer.cs:27`。描述按（模式, acronym）建表，缺项回落到基类：五个目录共 87 处 `Description =>`，部分按模式覆写（例如 `ManiaModMirror.cs:16` 与 `OsuModMirror.cs:17`）。

**已知偏离：** 英文描述照官方 C# 原文（MIT，可抄），zh / ja / ko 自写；去掉原生 `title`，改用提示并保留无障碍名。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 pinned-b11b274d 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**Acceptance criteria:**
- [ ] 单测：每个模式 `panelModsForRuleset` 的每个 mod 在四种语言都有描述，英文与官方一致；新增 mod 没配描述时红。
- [ ] e2e：悬停不足 220 ms 不弹，满 220 ms 弹；光标移出 20 px 重置；离开后 200 ms 淡出；EZ 的列表含 HR、DA；无互斥者显示「Compatible with all mods」；靠右下边缘时夹取或翻转。
- [ ] 截图三轮；impeccable。
- [ ] 回归：43j-songselect-mods-panel、49a、44c-ui-sounds-mods-shell、22c、22j。

## Comments

- 2026-11-23 leader 关票：并入集成分支 `948a02dca`。check 绿；远端 15bf144c3：308 x3 36 过，回归 55 过、74 过 7 跳过（22l 截图用例需环境变量）、44f 5 过。审查改了缩放单位（s1）和底色（--ov-background6）。互斥列表按面板内的 mod 显示；翻转只有单测。
