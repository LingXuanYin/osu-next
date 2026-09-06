# 功能盘点：设置

Type: research
Status: resolved
Blocked by: 01

## Question
按《功能清单》格式盘点 osu!lazer 在本区域的功能面，产出供项目所有者逐条裁定 keep/drop 的清单。

**范围**：osu.Game/Overlays/Settings 全部分区 + 各 ruleset 的 RulesetConfigManager。逐项设置一条：它控制什么、默认值、取值范围。排除在线/账号相关分区

**格式**（试点 `pilot-mania.json` 已验证）。每条一个稳定 ID `F-<AREA>-NNN`，带：
- `name` / `whatItDoes`（从玩家视角一句话）
- `officialEvidence`（`$OW_REF_ROOT/osu` 里的路径与符号）
- `archiveReference`（**归档 `bd291d0` 里有无可参考的实现**，带 file:line 或「无」。
  注意这**不是**「本项目状态」——从零重建，没有本项目；归档是一份可复用的参照资产）
- `defaultDecision`：`默认保留` / `默认不做` / `需要拍板`，三档，附理由
- `questionForOwner`（仅 `需要拍板` 时，写成明确的二选一，不要写成「要不要 X？」）
- `group`（同簇的决策标同一个 group，便于合并成一问。试点显示 mania 20 条待拍板里
  10 条是 mod、3 条是皮肤配置，合并后只有约 12 个真决策单元）

**禁止**：不判断实现对不对（parity 验收标准尚未定，会各自发明标准）；不估工作量
（估出来的数会带偏所有者的判断）；不提方案；**不在条目之间互相引用 ID**（试点里引错过）。

粒度：一个功能点是**玩家能注意到或会主动要求**的东西，不是一个类或一个方法。

## Answer

**产出：[inventory/14-inventory-settings.json](../inventory/14-inventory-settings.json)**

盘点 **39 条功能点**（针对 `pinned-b11b274d`）：**16 默认保留 / 4 默认不做 / 19 需要拍板**，
另有 2 条反向发现（本项目自创、官方无对应物）。

待拍板项自报的分组：

- `alt-input-devices`
- `audio-device`
- `beatmap-asset-override`
- `diagnostic-utilities`
- `display-scaling`
- `global-hotkeys`
- `localization`
- `mania-note-colouring`
- `mod-presets`
- `offset-calibration`
- `onboarding-and-links`
- `pending-local-forms-ticket`
- `replay-analysis-overlay`
- `scoring-display`
- `song-select-browsing`
- `taiko-settings-gap`
- `touch-support`
- `visual-flourish`
- `volume-interaction`

**注意**：这 19 条**不是**你要回答的问题数。十四个盘点 agent 彼此隔离，跨区域重复严重
（触屏支持被 7 个区域各自升级过一次、跨模式转谱 5 次、Classic 兼容 4 次）。全部 212 条待拍板与
反向发现已交给一次合并裁决，产出 [decision-sheet.md](../decision-sheet.md)——**那份才是给所有者
过目的清单**，本文件是它的底稿与证据来源。
