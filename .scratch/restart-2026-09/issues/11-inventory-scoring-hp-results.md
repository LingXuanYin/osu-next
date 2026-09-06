# 功能盘点：计分 / HP / 判定 / 结算 / pp

Type: research
Status: claimed
Blocked by: 01

## Question
按《功能清单》格式盘点 osu!lazer 在本区域的功能面，产出供项目所有者逐条裁定 keep/drop 的清单。

**范围**：osu.Game/Rulesets/Scoring（ScoreProcessor、HealthProcessor、HitResult 语义、准确率定义）+ osu.Game/Screens/Ranking（评级计算、判定分布、UR、统计面板）+ osu.Game/Rulesets/Difficulty 的 PerformanceCalculator。**难度计算只做 current**，classic 已判定不做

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
