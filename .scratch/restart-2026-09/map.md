# osu!web 从零重建 — 功能范围地图

<!-- wayfinder:map -->

## Destination

一份新建 osu!web 的**功能范围 spec**：逐条裁定 osu!lazer 的功能面里哪些要做、哪些不做，
作为在 `master` 上从零重建的依据。地图走完即交棒 `/to-spec`，不在此地图内实现任何功能。

## 状态：**已走完**（2026-09-07）

25 张票全部 resolved，[decision-sheet.md](decision-sheet.md) 的 **40 题全部有裁定**，
前沿为空。按 wayfinder 的规矩，**地图到此交棒，不在此实现任何功能**。

### 下一步：`/to-spec`（新会话）

在 `<repo>` 起一个**新会话**跑 `/to-spec`，让它一路走到 `/to-tickets` 为止，
**中途不要 compact 或 clear**（主线流程要求 spec 与 tickets 共享同一个上下文窗口）。

**它要读的（按顺序）：**

1. **本文件** —— 终点、十二条取向与流程约束、参照物、25 条 Decisions so far、雾与出界。
2. [decision-sheet.md](decision-sheet.md) —— 40 题的分叉与 `- **裁定**：` 行。**这是 spec 的主体。**
3. `issues/*.md` 的 `## Answer` 段 —— 裁定的细节、连带影响、以及每条的**依据**。
   地图只存要点，细节在票里。
4. `research/*.md` 四份事实底稿 —— 官方常量与路径。
   ⚠️ **必须连同「证伪」部分一起读**：`21-official-facts*.md` 的证伪镜头推翻了 46 条个别断言，
   只取调研结论会写错实现。
5. `prep/*.md` —— 备料表（选项与推荐）。**注意它们成文于裁定之前**，凡与票里 `## Answer`
   冲突的一律以 `## Answer` 为准。

**裁定的三种归属，spec 里要保留区分**（谁定的决定了将来谁能改）：

- **所有者逐题作答** —— 高杠杆 8 题、中杠杆 23 题、[本地形态](issues/04-local-forms-of-online-features.md) 6 题、
  [parity](issues/19-numeric-parity-acceptance-line.md) 的 Q4/Q5。其中 9 处与推荐相反。
- **所有者授权 leader 按推荐落定** —— [低杠杆 9 题](issues/22-walk-decisions-low.md)、
  parity 的 Q1/Q2/Q3。原话「都按你的来」。
- **leader 裁定** —— [第一批组件与出稿顺序](issues/25-first-batch-components-and-comp-order.md) 五条
  （执行机制，不改变产品形态），以及 [`finalize_plan` 权限行为](issues/23-finalize-plan-permission.md)（工具事实）。

**spec 必须显式写进去的四件事**（散在各票里，容易漏）：

1. **seek 的架构要求**（[中杠杆](issues/21-walk-decisions-medium.md) Q12）：四个 ruleset 必须从设计之初
   带**逐物件判定回退**能力（`judgedEntries` 栈按 `RawTime` LIFO 撤销 + 判定时快照差值回退），
   **不得**沿用归档「只前推游标、seek 靠整局重建重放」。
2. **一个待攻关项**（同上 Q18）：变速不变调需要时间伸缩 DSP，Web Audio 无原生等价实现，
   **必须列为待攻关，不得当作已解决**。
3. **一条通则**（[低杠杆](issues/22-walk-decisions-low.md) Q37）：凡为桌面窗口与系统设备存在的设置，
   一律不照搬。**要写成独立条款，不能只当成那两条设置的裁定。**
4. **pp 不做的连带**（[parity](issues/19-numeric-parity-acceptance-line.md)）：catch 的结算统计面板
   将**完全为空**（官方 `CatchRuleset.CreateStatisticsForScore` 只返回 pp 分项图），
   taiko / mania 同样失去主要统计项。已知并接受，但出稿与实现都要正面处理。

## Notes

**这是重建，不是修复。** 既有实现已归档在 `archive/2026-09-06/*` 七个 tag 与
`<archive-bundle>`（`git bundle verify` 通过）。归档代码里的缺陷
**不是工作项**；`baseline-survey.md` 的身份因此从「bug 清单」变成「教训清单」——它记录的
根因（如 seek 泵与取消路径共用 `rafId`、mania overlay 纹理路由只做了一半、catch 跨段翻转
做了两次）是新实现在**设计层**必须避开的形状。

**已定的取向（charting 阶段拍板，非票据决议）：**

1. **三层 parity 全部算数**，且是三件独立的事：
   - **功能 parity** — 官方有的功能我们有没有
   - **数值 parity** — 判定窗 / 难度 / 掉血 / 计分的常数是否一致
   - **观感 parity** — 见第 2 条，指结构不指像素
2. **观感 parity = 照结构不照像素**：版式、比例、间距、动效时序、层次、缓动曲线照官方，
   具体像素与素材自绘。**外加**皮肤导入作为原味出口（玩家自备 `.osk`）。
   硬约束不变：`src/skin/default/` 下不得出现任何官方二进制资源（`osu-resources` 非 MIT），
   纹理为运行期生成的 SVG data URI，打击音为手写合成 PCM WAV，且「照搬官方皮肤的轮廓也算照搬」。
3. **需要专业设计**：设计系统（token + 组件）先行，逐屏静态稿先行，**确认之后才允许实现**。
   明确不走「边做边调」——那条路已经失败过（mania 重设计七轮，评价「很差」，根因是没有设计
   目标就开始迭代实现）。
4. **从零开始的边界**：同一个仓库、`master` 上重新开始，归档 tag 保留；**允许从归档搬运，
   但每次搬运都必须是写进 spec 的显式决定**，不是默认继承。
5. **四个模式一起规划、一起做**（osu!standard / taiko / catch / mania）。
6. **难度计算只做 current，不做 classic。** SPEC §0 当初锁定双套的理由是「classic 可交叉
   校验、current 不可」——该理由已被证伪，见第 8 条。
7. **编辑器 out of scope**（见 Out of scope 段）。
8. **数值 parity 的验收线来自 ppy 自己的测试向量**，不是第三方移植：
   `osu.Game.Rulesets.*.Tests/*DifficultyCalculatorTest.cs` 对四个模式写死了期望星级与满连
   （osu! `6.5243170265483581`/239、taiko `3.3190848563395079`/200、
   catch `4.039861734717169`/127、mania `2.3493769750220914`/242，另有 DT 与逐时刻变体），
   夹具是磁盘上真实的 `.osu`（`Resources/Testing/Beatmaps/`，测试树共 154 个）。
   容差 `CHECK_PRECISION = 0.00001`，基类注释写明理由是「平台相关的 Pow/Cbrt/Exp 会有微小差异」
   —— 正是 JS 移植 C# 的同一类差异，ppy 自己就为它预留了 1e-5。
   **版权注意**：`diffcalc-test` / `zero-length-sliders` / `very-fast-slider` / `nan-slider`
   是 ppy 自造的合成夹具，随仓库 MIT；`801165` / `1124896` / `103019` 等是真实社区谱面，
   与 `test_map/` 同类，可本地用、**不可提交**。

**流程约束（对每个工作会话生效）：**

- **视觉验证是 agent 自助流程**：改 → `tools/uishot.mjs` 截图 → **用具备读图能力的模型看 PNG**
  → 再改，最少三轮。**用户不进这个循环**（明确表态：能看能玩，但没时间逐轮参与），
  只在批次末抽查。推论：`npm run shot` 目前无参必然 exit(1)，这是**阻塞项**不是待清理项。
- **派子 agent 必须显式声明 `model`**（`docs/HANDOFF-2026-07-22.md` §0.4）：`'sonnet'` 逻辑/实现、
  `'haiku'` 机械改动，不写会静默继承主会话模型。本会话已因此在基线勘察上浪费 227 万 Opus token。
- **不得把 bug 归因于 GPU / 渲染引擎**（同上 §0.1）。开发机确实无 GPU（SwiftShader 软件光栅化），
  但那只影响「测试结果的归类」，不能用来解释用户可见的缺陷。
- 每个会话**只解一张票**，research 类型除外。
- 地图只装决策。缺陷、实现、清理都不进地图。
- **能从工具定义 / 源码 / 文档里读出来的事实，不得包装成决策票。** 查事实是 agent 的活，
  不是所有者的活（`/grilling` 原文：facts are the agent's job, decisions are the user's）。
  违例一次：`finalize_plan` 的权限行为被切成票并要求所有者开非 bypass 会话跑实验，
  而答案就写在 `DesignSync` 的工具定义里，`ToolSearch` 一次即得。

**工作安排（2026-09-06 起）：**

- **所有者同时开多个会话工作，主会话只做 leader**：不解票、不写实现，负责选票、切票、
  派 AFK 预备、以及看守地图一致性。解票由其他会话进行。
  **回写 Decisions so far 的是解票方，不是 leader**（wayfinder work-through 第 4 步，
  票据正文也是这么写的）；leader 的职责是事后核对，以及把因该裁定而作废或改写的其他票就地更新。
  两边都写会重复记账或互相覆盖。
- **并发下的认领纪律**（本仓 tracker 是文件，没有 assignee 字段，靠约定）：
  动手前先把票的 `Status: open` 改成 `Status: claimed` **并立刻提交**，这样另一个会话
  `git pull` / 读文件时能看见。解完改 `Status: resolved`、追加 `## Answer`、回写本文件的
  Decisions so far，再提交。**不要在未提交的情况下长时间持有一张票。**
- **前沿可能全是 HITL**：`grilling` 与 HITL 的 `task` 都需要所有者本人在场，所以把它们分到
  不同会话**并不产生并行度**——人是同一个瓶颈，只会切碎注意力。真正的并行度来自
  「AFK 预备票」：在 HITL 票开始之前，先由别的会话把材料整理成**带推荐的选项表**，
  把一场开放对话压成几个可以回「同意」的选择。`decision-sheet.md` 就是这么来的
  （445 条 → 40 题），同样的手法适用于其余 grilling 票。
- **每会话只解一张票**（research 除外，可批量并行）。这条来自 wayfinder 本身。
  **2026-09-07 起对本地图例外，理由记录在此**：所有者明确表示无法管理多会话的先后顺序
  （原话「我搞不定你的先后顺序」）。剩余四张 grilling 票改为**由主会话连续驱动**，
  所有者只在对话里作答，不再开工作会话。**这不放宽 HITL**——每个问题仍由所有者本人回答，
  主会话不得代答；放宽的只是「一会话一票」这条**上下文尺寸**约束，
  代价由主会话自己承担（问题偏差、上下文变长）。提问顺序由主会话按依赖关系排定。

**参照物：**

- 官方源码 `$OW_REF_ROOT/osu`，**已切到 `b11b274d`（2026-07-17）**，与 CLAUDE.md 的钉一致。
  本地两个 tag：`pinned-b11b274d`（默认）与 `fetched-fc819e0`（2026-07-22，晚 5 天）。
  两者功能面差 26 文件 / +246 −112，且 golden 难度值逐字节相同。
  **盘点时注意**：`b11b274d` 较早，会漏掉 `fc819e0` 引入的一个 taiko 设置——taiko 盘点票需
  额外核对 `git diff pinned-b11b274d fetched-fc819e0 -- osu.Game.Rulesets.Taiko`。
- 归档基线 `archive/2026-09-06/restart-baseline`（= `bd291d0`）。
- [基线勘察](baseline-survey.md)：426 行，12 agent 对归档树的逐子系统体检。**读它取教训，不取工作项。**
- [decision-sheet.md](decision-sheet.md)：**给所有者过目的那份**。445 条功能点 → 196 条升级 →
  一次裁决合并后的 **40 个问题**，按杠杆排序，每题带推荐。由三张 grilling 票分批走完。
  底稿与证据在 `inventory/*.json`。
- [mania 功能清单试点](pilot-mania.json)：38 条，验证了盘点票的产出格式。
  注意其中「本项目状态」一列在重建语境下已失效，需改为「归档里有无可参考的实现」。

## Decisions so far

<!-- 一行一张已关闭的票 -->

- [取回参照实现 b11b274d，或改钉 fc819e0](issues/01-pin-reference-commit.md)：取回成功，参照树钉在
  `b11b274d`；与 `fc819e0` 只差 5 天 / 26 文件，且 golden 难度值逐字节相同，故沿用文档权威的钉。
  代价是漏掉一个 taiko 设置，已交给 taiko 盘点票补。
- [官方自带 golden 测试向量的全貌](issues/02-official-golden-vectors.md)：远多于已知的难度+转谱两块。
  可立刻搬且零版权顾虑的有 mod 分数倍率全表（210+）、判定语义真值表、Standardised 计分、`.osu` 解析（49 合成夹具）、
  HP 拟合掉血率、控制点冗余、UnstableRate、skin.ini 解析、legacy mod 位标志映射。
  **三处空白**：判定窗字面 ms 值、`PathApproximator` 曲线几何、pp —— 官方均无 golden 数据。
- 十四张功能盘点票（[osu!standard](issues/05-inventory-osu-standard.md) 等）：共 **445 条功能点**，
  227 默认保留 / 22 默认不做 / 196 需要拍板，另 16 条反向发现。
  各区域产出在 `inventory/*.json`；跨区域重复由 [decision-sheet.md](decision-sheet.md) 合并裁决。
- [走决策表 · 高杠杆（Q1–Q8）](issues/20-walk-decisions-high.md)：八题全裁定。**不做**触屏（本期）、转谱、
  Classic 兼容层、核心集外 20 条 novelty mod；**做** `.osk` 深度到 (c)、mania 全套模组与双舞台渲染能力、
  谱面素材覆盖皮肤的官方三开关。Q8 的前提被推翻（那批观感元素不是归档自创，5/7 有官方对应物），
  由此确立设计阶段默认立场：**官方有的先做到，官方没有的不做**。
  事实底稿 [research/20-round2-facts.md](research/20-round2-facts.md)。
- [设置 Claude Design 设计系统项目](issues/03-claude-design-project.md)：**管道读写双向已验证接通**
  （`finalize_plan` → `write_files` → `delete_files` 用探针跑完整往返，项目回到空）。
  **新建**设计系统项目 `osu!web 设计系统`（`<design-project-id>`，
  `get_project` 逐字落实 `type: PROJECT_TYPE_DESIGN_SYSTEM` / `canEdit: true`；既有项目均不相关）。`/design-sync` skill **四处皆无、不可用**，
  改用 `DesignSync` 工具直接驱动。本地组件库落在仓库根下 **`design/`**（实测不进 `dist/`、
  不被 `npm run check` 三个扫描器扫到），约定与已验证事实写在
  [design/README.md](../../design/README.md)。**只接管道不推内容**——`src/app.css` 那 201 行是
  归档 token，推上去即违反 Notes 第 4 条的显式搬运要求。
  项目名曾偏离所有者提的字面 `osu!web`，**已当面确认保留 `osu!web 设计系统`**，名字定稿。
  ⚠️ 余一处未验证、**问句已锐可切票**（切票是 leader 的活，故只记不切）：
  `finalize_plan` 在正常权限会话下是否每次都要所有者点头——探针跑在 bypass 会话里没弹审阅，
  而这直接顶着 Notes 第 3 条「所有者不进逐轮研发循环」的前提。
- [走决策表 · 中杠杆（Q9–Q29、Q38–Q39）](issues/21-walk-decisions-medium.md)：**23 题全裁定**，
  开场剔除的「后两批会缩水」预告被证伪（0 已被答掉 / 3 改写 / 20 原样保留，三批本就正交）。
  **做**：故事板 (c) 档但不做触发组（官方也没实现，只有语法没有语义）、打击音五件全做、
  回放携带 mods 与官方观看控制面、一动作多键与全局快捷键全可重绑、音量场景五件全做、
  五个挑战/输入限制 mod（按官方覆盖面逐模式）、变速不变调与动态变速、读谱辅助三样、
  多语言四种（en/zh/ja/ko）、结算 pp 分项图与命中热力图、回放分析叠层、统一通知通道、全局工具栏、
  谱面库软隐藏与标记已游玩。**不做**：`.osr` 互通与一切导出、mania 判定线呼吸（收敛回官方静态）、
  自创全屏 kiai 洗光、taiko 吉祥物、繁体中文、谱面级音频偏移。
  **对重建架构的唯一硬性要求**：seek 必须照官方做逐物件判定回退（`judgedEntries` 栈 + 判定快照差值回退），
  不得沿用归档「只前推、seek 靠整局重建」。**唯一未解决的实现风险**：变速不变调需要时间伸缩 DSP，
  Web Audio 无原生实现，spec 须列为待攻关项。事实底稿 [1](research/21-official-facts.md) ·
  [2](research/21-official-facts-2.md)（21 路调研 + 42 个核实镜头，证伪推翻 46 条断言，**必须连证伪一起读**）。

- [内置外观对齐官方哪一套，token 怎么在版权边界内导出](issues/24-builtin-look-and-token-source.md)：
  **游玩 + HUD 对齐 Argon**（它的命中物件是纯程序化 MIT 代码，而 Triangles 没有命中物件实现、退回的 Default
  恰恰吃三张不在 ppy/osu 树里的 osu-resources 贴图——换 Triangles 反而**升高**资源依赖）。
  **非游玩四屏没有这个选择**：皮肤只够得到 3 个目标，`SongSelect` 挂点在两套皮肤下字节级相同的空壳，
  主菜单/结算/设置完全在皮肤系统之外；其色彩架构改为**照搬 `OverlayColourProvider` 的「一个色相 → 25 个 HSL
  色槽」推导机制**、保留「逐屏换相」结构、**色相值自选**。
  **版权判据只剩法律层一层**：值在 `osu.Game/*.cs` → 可抄；值是指向 `ppy.osu.Game.Resources` 的字符串名
  （贴图名/着色器名/字族名）→ 永远不可抄。`CLAUDE.md:10`「照搬官方皮肤的轮廓也算照搬」**作废**——它本就不在
  SPEC 里，且与本 Notes 第 2 条互相禁止。**官方功能色表（星级光谱/rank/判定色）全部自定**，SPEC §0 的配色条款
  维持，但**重新归类为设计规则而非版权规则**（否则判据自相矛盾）。
  **逐类 token 的具体数值不属于本地图**（所有者裁定的高度），由设计阶段按「除配色外，官方有的取官方值为默认、
  偏离要写理由」这条通则决定；Q5（无彩色 tint 规则）所有者明示不由他决定，作**技术裁定**（条件裁定，标注为
  非所有者裁定）。事实底稿 [research/24-look-and-token-facts.md](research/24-look-and-token-facts.md)（118 条
  claim 逐条对抗核实）。
- [官方在线功能里，哪些有本地形态、要不要做](issues/04-local-forms-of-online-features.md)：
  **做**本地成绩浏览面（选歌页「排行榜」标签，对齐官方完全不联网的 `Local` scope）、
  **做**游玩内实时排行榜 HUD（官方 `GameplayLeaderboard` 默认 true）、
  **做**成绩详情页且**由重放驱动**（不固化统计字段，口径永远跟当前计分规则一致）、
  **做**谱面属性面板。**不做**用户档案式本地统计（官方无本地原型）、收藏夹**只保单一本地收藏**、
  命名分组延后（该推荐无证据支撑，库变大时第一个重审）。备料 [prep/04-local-forms-options.md](prep/04-local-forms-options.md)。

- [走决策表 · 低杠杆（Q30–Q37、Q40）](issues/22-walk-decisions-low.md)：9 题全裁定，
  **决策表 40 题至此封顶**。**做**：mod 预设最小形态、失败评级用官方 F 与银色 XH/SH、三处防误操作、
  漏接原地淡出旋转、光标点击涟漪（**改判**）、FPS 表改成默认关闭的设置项、按键计数器 HUD、
  **瘦身版两步首次引导**（语言 + 导入，**改判**）。
  **不做**：总分滚动揭晓动画（保住「结算页 DOM 文本从第一帧即终值」这条冻结测试契约）、
  catch 果实四形状（与单 draw call 批处理冲突）、Smoke、截图与日志导出、桌面遗留的系统级设置
  ——末条**立为通则**：为桌面窗口与系统设备存在的设置一律不照搬。
  **授权口径**：本批 9 题是所有者授权 leader 按推荐落定（原话「都按你的来」），
  **非逐题作答**，与前两批性质不同。备料 [prep/22-low-pruned.md](prep/22-low-pruned.md)。

- [数值 parity 的验收线定到哪](issues/19-numeric-parity-acceptance-line.md)：
  **覆盖面**＝凡零版权成本能拿到官方字面期望值的一律必须（不是尽力）；**容差按验收面性质分四档**，
  全部照抄官方各自用的数（精确匹配 / `DOUBLE_EPSILON` / `1e-5` / `0.1E-5`），否掉「全局 1e-5」；
  **失败处置分层**——精确匹配类超差即阻塞，浮点类压线记偏离并开追踪票、>1% 才阻塞。
  **夹具按验收面分裂而非按夹具分裂**（所有者提案 + 实测修正）：难度类真实夹具**动态拉取 + 本地缓存
  + 不进 git + 无网跳过**（实测 `801165` 线上与 ppy 树的差异全在不参与难度计算的段落）；
  解析类那 4 个仍放弃，**理由从版权改成「线上拿不到 ppy 用的那个版本」**（ppy 为测配色手工加了
  `Combo7` 一行）。**pp 整个功能不做**（范围裁剪，超出本票原范围）——无官方 golden 且外部比对源
  已随 classic 一并失效，连带**取消 Q27 的 pp 分项图**、**catch 结算统计面板将为空**（已知并接受），
  热力图与星级不受影响。净结果：21 面 → **12 面构成实际验收线**。

- [第一批上面板的组件清单与逐屏静态稿的出稿顺序](issues/25-first-batch-components-and-comp-order.md)：
  **本票五条全部是 leader 裁定**（所有者当面指出「这些是你 leader 的活吧」——对，它们不改变产品形态）。
  第一批 = **token 三套色表 → 7 个最窄基础件 → 主菜单整屏**（取备料方提的第三端，
  而非票面原本的「只推基础件 / 只推一屏」两端）；出稿顺序 **主菜单 → 选歌 → 游玩 HUD → 结算 → 设置**
  （用最简单又最有官方参照的一屏先校准 token 基调）；「确认」口径 = 成品图 **+ token 引用标注 + 全部状态**
  （hover/active/disabled/空态/错误态），否则「确认后才允许实现」形同虚设；`design/` **扁平 + 文件名前缀**，
  分组交给 `@dsCard group=`；音频校准 **照官方拆两半**（设置页内控件 `AudioOffsetAdjustControl`
  + 独立屏 `LatencyCertifierScreen`）⇒ 底账 13 屏成立，加低杠杆批的首次引导共 **14 屏**。

- [正常权限会话下 `finalize_plan` 会不会每次都要所有者点头](issues/23-finalize-plan-permission.md)：
  **会弹，但粒度是「一个计划一次」不是「一个文件一次」**——`DesignSync` 工具定义把
  `finalize_plan` 标为 "Plan boundary (permission prompt)"，读方法明写不弹，写方法只需 `planId`。
  ⇒ 与 Notes 第 3 条**不冲突，条件是按批推送**：一批静态稿 = 一个 `finalize_plan` = 一次点头
  （`writes` 接受 glob、上限 256，`write_files` 同一 planId 下可多次调用）。
  **本票的存在本身是个错误**：它问的是工具行为、答案就在工具定义里，`ToolSearch` 一次即得，
  却被切成票并要求所有者跑实验。

## Not yet specified

- **逐屏静态稿的画面内容本身**（每一屏具体画什么、信息层次怎么排）。承载方式与出稿顺序
  已分别由 [设置 Claude Design 设计系统项目](issues/03-claude-design-project.md) 与
  [第一批上面板的组件清单与逐屏静态稿的出稿顺序](issues/25-first-batch-components-and-comp-order.md)
  管辖；剩下的这块仍是雾——它要等那张票定出「先画哪一屏」之后，才谈得上对那一屏提精确问句。
- **实现顺序与里程碑切分**。属于 `/to-spec` → `/to-tickets` 的活，不在本地图内。
- **归档搬运清单**：哪些模块允许从 `bd291d0` 搬过来。要等各区域盘点完，逐条判断。
  （**观感层已被 20 号票的 Q8 裁定关闭**：归档不作为观感来源。本条余下的是代码模块层面。）
- **测试策略**：Playwright 门禁在重建后长什么样、
  判定类测试的音轨时基协议（归档里那份是错的，差一个 `totalOffsetMs`）怎么重写。

## Out of scope

- **谱面编辑器**。归档里是 6033 行（`src/editor/**` + `EditorScreen.svelte`，另有 `History.svelte`
  1758 行一并被删），删除时无 ADR。从零重建的语境下它不是「要不要恢复」而是「要不要建」，
  那是第二个产品。判定为终点之外，不盘点、不切票。重画终点时另起一次 effort。
  归档副本在 `archive/2026-09-06/head`（= `79099bb`）。
- **一切需要 ppy 服务器的功能**：多人、聊天、全球排行榜、观战他人、好友、谱面下载、成绩提交。
  纯静态站的构造性约束，不是取舍。注意：其中若干有**本地形态**（本地排行榜、本地成绩浏览、
  本地收藏夹），那些**不在此列**，由 04 号票裁定。
