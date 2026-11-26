# pp 第三方交叉比对 — 事实核查

任务：核实"用 rosu-pp / oppai-ng 交叉比对 pp 数值"这条验收路径是否可行的几个前提事实。**本文件只陈述已核实/未核实的事实，不做验收线决策。**

参照系：本项目 `current` 难度计算器锁定在 ppy/osu 本地参照树的 `pinned-b11b274d`（2026-07-17），其中包含官方 **2026-07-03** 那次"2026 Q2 SR & PP release"重构（osu! Reading 技能替换 AR/HD 加成、slider 难度算法改写、taiko 与 catch 也有可部署改动）。`CatchDifficultyCalculator.Version = 20260706`、`ManiaDifficultyCalculator.Version = 20241007`（mania 自 2024 年 10 月未变，是 CLAUDE.md 里已记录的事实）。

---

## 1. rosu-pp 现在实现的是哪一版算法？跟不跟 2026 年年中重构？

**结论：不跟。rosu-pp 落后于本项目参照的 2026-07-03 重构，且这是一个已知、已开 issue、尚无修复时间表的缺口。**

- rosu-pp 最新发布是 **v4.0.1（2026-04-12）**，README 明确声明其对齐的上游基准是 osu!lazer commit `28c846b4d9366484792e27f4729cd1afa2cdeb66`（**2025-10-13**，注：这是官方 newspost 日期链，实际对应的是 2025-10-29 那次"Performance Points & Star Rating Updates"重构，见下）与 osu!tools commit（2025-10-16）。https://raw.githubusercontent.com/MaxOhn/rosu-pp/main/README.md
  - 更正表述：README 引用的官方 newspost 是 `2025-10-29-performance-points-star-rating-updates`，即 v4.0.0/v4.0.1（2026-04-11/12 发布）追的是 **2025-10-29** 那一轮重构，比本项目参照的 **2026-07-03** 那一轮早了约 8 个月。https://osu.ppy.sh/home/news/2025-10-29-performance-points-star-rating-updates
- CHANGELOG.md 确认 v4.0.0（2026-04-11）覆盖四个模式（osu/taiko/catch/mania）的难度/性能计算更新，均对应 2025-10-29 newspost，而非 2026-07-03 那次。https://raw.githubusercontent.com/MaxOhn/rosu-pp/main/CHANGELOG.md
- 官方 2026-07-03 newspost 本身：确认这是"2026 Q2 SR & PP release"（对应 ppy/osu PR #37850, by tsunyoku），osu!/taiko/catch 三个模式都有可部署改动；osu! 端引入 Reading 技能替代旧的 AR/HD 加成、把 slider 难度算进滑条自身而非"buff 下一个物件"、修复 sliderless aim 用 LazyJumpDistance 导致的缺陷、以及一处 slider end penalty 的回归修复；catch 端在正式发布前先打了一个 hotfix（修一张因星级虚高被 unranked 的谱面）。taiko 具体改动内容未能从搜索结果拿到细节。https://osu.ppy.sh/home/news/2026-07-03-performance-points-star-rating-updates ；PR：https://github.com/ppy/osu/pull/37850 ；论坛 changelog 帖：https://osu.ppy.sh/community/forums/topics/2207191
- **直接证据**：rosu-pp 仓库有一个仍处于 open 状态的 issue **#76**（EpochIsEpic 开于 2026-07-27）："[Project no longer reflects correct PP values in the new rework]"，正文点名链接到 2026-07-03 那篇 newspost，说明库已不能正确计算新重构后的 pp；报告者自己预期"这个修复大概率要花很长时间"，无维护者回复、无修复 PR、无时间表。https://github.com/MaxOhn/rosu-pp/issues/76
- rosu-pp 的 main 分支 HEAD 在本次核查时仍停在 v4.0.1（2026-04-12），提交历史里没有任何指向 2026-07 重构或更新的 lazer commit hash 的记录。https://github.com/MaxOhn/rosu-pp/commits/main
- **分模式细化**（重要，决定哪些模式还能对得上）：
  - **mania**：本项目 `ManiaDifficultyCalculator.Version = 20241007` 自 2024 年 10 月未变——早于 rosu-pp 当前对齐的 2025-10-29 基准，也早于 2026-07-03 那次。也就是说 mania 算法在这两次重构里都没被碰，rosu-pp 当前 HEAD 的 mania 实现理论上仍应能对上本项目 mania 的 `current` 实现。**这条是本次核查里对 mania 唯一乐观的结论**，但我没有实际跑过两边数值比对，只是从版本号推断，请视为"有很高先验但未逐一验证"。
  - **osu!standard / taiko**：2026-07-03 重构明确改了这两个模式的核心算法（Reading 技能、slider 计算），rosu-pp 当前 HEAD 没有这些改动 → 不会对上本项目的 `current`（current.ts 系列）实现，只可能对上 `classic`（见下）。
  - **catch**：`CatchDifficultyCalculator.Version = 20260706`，比 rosu-pp 已对齐的 2025-10-29 基准更晚，且 2026-07-03 newspost/PR 明确写了 catch 这次也有"可部署改动"（外加一个更早的 catch 专项 hotfix）。所以 catch 的 `current` 大概率也对不上 rosu-pp 当前 HEAD；具体差异有多大（是否只是个别谱面的边界修复、还是系统性数值偏移）没能从搜索结果里拿到细节，**未核实**。
- **一个已经在本仓库代码里的、佐证"rosu-pp 可用但要看版本"的既有事实**：`src/difficulty/osu/classic.ts` 头注释记录着该文件的技能乘数/衰减基数等常数曾"对照 rosu-pp（MIT），锁定在 tag `v2.0.0`（2024-12-03）"做校验，且明确该 tag "确认早于 osu!std 的 Snap/Agility/Flow 重构与 taiko 的 Reading 重构"，即一个真正的"classic"基线。这说明：**用 rosu-pp 做交叉校验在本项目历史上是可行的**，前提是钉死一个足够老的 rosu-pp tag/commit 去匹配"classic"这一侧，而不是拿 rosu-pp 的 HEAD 去匹配 `current`。这条是仓库既有信息，非本次新查证，列在这里是为了让判断闭环。

## 2. rosu-pp 有没有把"和官方对齐"做成可验证的东西？

- README 里有一句可归纳为验证声明的话："tested against millions of real scores and delivered values that matched osu!lazer perfectly down to the last decimal place"（并附带一条 release-mode 浮点优化可能带来轻微误差的免责声明）。https://raw.githubusercontent.com/MaxOhn/rosu-pp/main/README.md
  - 这是一句**作者自述的内部验证结论**，不是一份可下载、可引用的公开对照数据集/期望值文件。没有找到 rosu-pp 仓库里发布过"这是我们用来验证的 N 个谱面 + 官方期望输出"的公开清单。
  - 仓库 `tests/` 目录下有 `common.rs`/`decode.rs`/`difficulty.rs`/`performance.rs` 四个测试文件（文件名可见），但测试用到的具体 fixture 谱面/期望数值内容、以及是否存在一个 `tests/resources/` 之类的谱面目录，**未能核实**——两次尝试用 WebFetch 抓取该子目录都失败（一次给出的文件名列表不含 fixtures 路径，另一次直接 404，可能是路径不对或该目录是通过其他机制引入，如子模块/外部下载脚本）。
- 结论：rosu-pp **没有**公开发布可直接拿来做我们测试期望值的官方对照数据集；它的"对齐"是作者自述 + 开源代码可审计（MIT 许可可读源码去核实实现是否忠实翻译官方 C#），而不是一份现成的、有许可证明的 golden 数值文件。

## 3. oppai-ng 是什么定位？

- oppai-ng（Francesco149）是 **osu!stable 的 ppv2 计算器**，围绕 `b_ppv2()` 这套上古 ppv2 公式设计，README 通篇的示例（mods 命名、accuracy/combo/miss 记法）都是 stable 语境，**没有出现任何 lazer 相关表述**。https://raw.githubusercontent.com/Francesco149/oppai-ng/master/README.md
- 模式覆盖：**osu!standard**（主线）+ **"experimental" taiko**（README 原话是"appears to give correct values for actual taiko maps"，但"由 std 转谱而来的 taiko converts 仍不可靠"）。**没有 catch、没有 mania**。
- 许可证：**Unlicense**（等同公有领域声明），仓库首页 License 徽章确认。https://github.com/Francesco149/oppai-ng
- 维护状态：仓库仍有零星修复提交（taiko 相关），但其定位从未跟随 lazer 重构——它是 stable ppv2 的忠实实现，不是 lazer 算法的移植。前面搜索也确认它的 C# 移植 OppaiSharp 已自称"没跟上最新 PP/SR 算法，建议改用官方 ppy/osu 实现"。
- **结论：oppai-ng 对本项目的 `current`（lazer 2026 版）验收基本无用**——它甚至不是同一套算法谱系（stable ppv2 vs lazer 重构后的 pp 系统），而且只覆盖 osu!standard（+ 不稳定的 taiko），没有 catch/mania。它唯一可能有价值的场景，是像 rosu-pp 旧 tag 一样，被当成"更老的一个历史基线"去校验本项目 `classic.ts` 的**某些**遗留常数——但即便如此，classic.ts 的注释显示实际校验用的是 rosu-pp 而非 oppai-ng，我没有找到本项目曾用 oppai-ng 做过校验的记录。

## 4. 还有没有别的独立实现值得当交叉比对源？

搜索没有找到别的、活跃维护、覆盖全部四模式、且**独立于 rosu-pp**的实现。具体盘点：

- **rosu-pp-js / rosu-pp-py / akatsuki-pp-py / akatsuki-pp-js / osu-native-jar**：全部是 rosu-pp 这同一个 Rust 核心的语言绑定，不是独立实现，和 rosu-pp 共享同一套版本滞后问题。
- **rosu-pp-older**（MaxOhn）：专门用来复现**历史**pp 版本（早于当前 rosu-pp HEAD 的旧算法），走 git 依赖而非 crates.io 发版，具体覆盖到哪个历史版本号未能查实。定位上和"钉死旧 tag 的 rosu-pp"类似，理论上也能给 classic 侧再加一个独立交叉点，但**没有确认它是否覆盖四个模式、以及是否包含比 rosu-pp v2.0.0 更早或更晚的中间版本**。
- **OppaiSharp**（C# 港口 oppai-ng）、**oppadc.py**、**osu-calc (HyperBCS)**：都是 oppai-ng 谱系的移植/重写，只覆盖 osu!standard，且都自称落后于当前算法。
- **ppy/osu-difficulty-calculator**：这是 ppy 官方的批量计算服务，但它直接依赖 `ppy/osu` 官方包本身，**不是独立实现**——用它校验等于自己校验自己，没有交叉验证价值。
- **结论**：截至核查时，四模式全覆盖且仍在积极追新的独立实现，实质上只有 rosu-pp 一家；而它目前恰好卡在 2026-07-03 重构之前。没有找到别的候选能填补这个空档。

## 5. 许可与引用边界

- **rosu-pp 本身是 MIT 许可**（`Cargo.toml` license 字段确认）。https://raw.githubusercontent.com/MaxOhn/rosu-pp/main/Cargo.toml MIT 允许自由使用/修改/再分发其**代码**；但"拿它算出来的 pp 数字钉进我们的测试期望值"这件事的许可边界，**没有找到 rosu-pp 或 ppy 官方对"计算输出数值本身"的显式授权或禁止声明**。
  - 我的一般性判断（**非法律意见，未经权威来源逐条核实**）：单个浮点数值本身通常不构成受版权保护的表达（事实/数字不受版权保护），一小批用于测试断言的期望数值大概率不落入版权问题；但如果直接照搬 rosu-pp **仓库自带的测试 fixture 谱面文件**（如果那些是真实社区谱面）连同其期望值一起抄进本仓库，就会触碰"不得提交真实社区谱面"这条项目边界——这属于谱面文件本身的版权/授权问题，而不是 pp 数值的问题。
- **关键缓解点**：交叉校验**不需要**使用真实社区谱面驱动。可以让本项目自己合成 / 手写 `.osu` 测试谱面，把同一份自建谱面分别喂给 rosu-pp（或其历史 tag）和本项目的 `classic`/`current` 计算器比对输出，期望值是**运行时现算**而不是硬编码抄录的第三方数字。这样能同时避开谱面版权与"抄录数值"两层顾虑，但代价是自建谱面的物件形状/密度分布未必能覆盖真实谱面才会暴露的边界情况（长滑条、极端叠键等），覆盖面会比用真实谱面窄。
- rosu-pp 仓库测试目录里到底有没有内嵌真实社区谱面（可能触发版权问题的那种 fixture），**未能核实**（两次抓取子目录失败，见上）。如果决策方案里真打算直接借用 rosu-pp 仓库自带的 fixture 谱面文件（而非只借用其计算逻辑/输出），这一点需要在动手前单独查清楚。
- oppai-ng 是 **Unlicense**（近似公有领域），引用其代码或输出在许可层面基本没有顾虑，但如前所述它对四模式 lazer 校验的实际价值很低。

---

## 一览表

| 候选实现 | 算法版本/对齐到哪 | 模式覆盖 | 许可 | 活跃度 | 能否用作我们的交叉比对源 |
|---|---|---|---|---|---|
| rosu-pp（HEAD / v4.0.1, 2026-04-12） | 对齐 osu!lazer 2025-10-29 那次重构；**不含** 2026-07-03 重构（open issue #76 明确未修） | osu!/taiko/catch/mania 全覆盖 | MIT | 活跃（4 月刚发版，issue 有人报但未修） | **mania**：大概率可用（mania 自 2024-10 未变，未逐值验证）。**osu!/taiko/catch 的 `current`**：不可直接用，版本对不上。 |
| rosu-pp（历史 tag，如 v2.0.0 @ 2024-12-03） | 早于 2025-10-29 与 2026-07-03 两轮重构，是一个"classic"基线 | 四模式（历史版本） | MIT | 该 tag 本身不会变（本项目 `classic.ts` 已在用它校验过常数） | 可用于校验本项目的 `classic` 系列实现（osu!/taiko 已有先例；catch/mania 无 classic/current 分裂，不适用这条路） |
| oppai-ng | osu!stable ppv2，从未跟随 lazer 重构 | osu!standard + 实验性 taiko；**无 catch/mania** | Unlicense | 有零星维护，但算法定位长期未变 | 对 `current` 基本无用；对 `classic` 的价值也未经本项目实证使用过 |
| rosu-pp-older | 更早的历史 pp 版本（具体覆盖范围未查实） | 未查实 | 未查实（推测随 rosu-pp 同为 MIT，未直接确认） | 未查实（走 git 依赖而非发版） | 未核实，理论上可作为 classic 侧的第二个独立交叉点 |
| OppaiSharp / oppadc.py / osu-calc | oppai-ng 谱系移植，同样滞后 | 仅 osu!standard | 各自不同（未逐一查证） | 均自称落后于当前算法 | 基本无用 |
| ppy/osu-difficulty-calculator | 直接依赖官方 ppy/osu 包 | 四模式 | MIT（同 ppy/osu） | 活跃 | **不是独立实现**，不能用于交叉验证 |

## 查不到 / 无法确认的部分

- rosu-pp 仓库 `tests/` 目录下具体的 fixture 谱面内容——是否内嵌真实社区谱面、期望数值的精度与生成方式——两次 WebFetch 均未能取得目录内容（一次只拿到文件名列表、一次 404）。
- 2026-07-03 重构对 **taiko** 具体改了什么公式/常数，只从新闻稿/论坛摘要确认"taiko 有可部署改动"，没拿到技术细节。
- 2026-07-03 重构对 **catch** 的改动幅度——是像"修一张谱面的星级虚高"这种局部 hotfix，还是牵动通用公式的系统性改动，未查实；这直接决定 catch 的 `current` 和 rosu-pp 当前 HEAD 差多远。
- mania 侧"rosu-pp HEAD 与本项目 `current` 数值一致"这个推断，只基于两边都声称"mania 自 2024-10 未变"的版本号线索，**没有实际跑过两边数值比对**去证实。
- `rosu-pp-older` 的具体版本覆盖范围、许可证、维护活跃度。
- rosu-pp README 所称"tested against millions of real scores"的具体验证方法、数据来源、是否可被第三方复现，未查实（这是作者自述，非可审计的公开数据集）。
- 拿第三方计算输出的数值本身钉入我方测试断言，在著作权法上的确切边界——本文件给出的只是一般性推断，不是查证过的权威结论（例如某个司法辖区的判例或 rosu-pp/ppy 的官方声明）。

<!-- facts for: 数值 parity 的验收线定到哪 / pp 交叉校验 -->
