# 停工交接（2026-11-02，leader）

**起因**：所有者 11-02 05:28Z「先暂停该项目」，随后要 leader 停手、写交接、整理好整个项目，要迁移开发环境。更早的 04:48Z，所有者对所有 leader 指出：没照 matt skill 的流程做，自己发明步骤和需求，方向跑偏。

**集成分支**：`rebuild/lanes-2026-10-01` 与 `master` 都在本交接所在的提交上，已推送。最近一次全量门禁是 10-30 那次（[记录](../rebuild/lane-reports-2026-10-01/gate-2026-10-30/README.md)）。

**进度的正本**仍是[票表](../rebuild/README.md)、各张票面和 [DEBTS](../DEBTS.md)。本文只写停在哪、怎么接上、哪些东西只在这台机器上。

## 11-02 这个会话做了什么

- 上一个 leader 会话的 Bash 命令被会话环境文件撑到快不能用，所有者开了本会话接手。原因见票表「状态（2026-10-28，leader）」开头那段。
- **20i 关票**：mania 转盘行照官方转成长条或单点，并进集成分支 `756341bf`，合并态检查链退出 0，单测 5650/5650。见 [20i 票面](../rebuild/issues/20i-mania-spinner-lines.md)最后一节。
- **46h 第二阶段做到一半被 leader 停掉**：WIP 在 `lane/46h` = `81c01d43`（已推远端），没审、没并。提交说明写了停在哪：
  - spec 改了两处后整份 9/9，`--repeat-each 3` 27/27；
  - 视觉第 1 轮看出一处问题：结算页「3/3」右边的 PERFECT 标记底对齐，比数值中线低约 4.5 px，官方 `ComboStatistic.cs:56-61` 是 `CentreLeft`，出在本票的 `StatisticDisplay.svelte` `.stat-line`，没改；
  - 回归只跑完 `46e-results-structure` 与 `results-screen`，`46g-results-look`、`46a-a11y` 被停掉时中断。
  - 证据入库在 `lane/46h` 的 `46-impeccable/46h/seg2/`。

## 方向纠正：对齐 matt skill 流程（没做完，恢复时先做这件）

**标尺**：`.claude/skills/ask-matt/SKILL.md` 的主流程。本项目是 spec 与票都已开出的多会话构建，对应 `/implement-spec`（或逐票 `/implement`）：
- 每张票交一个实现方，在自己的工作树里用 `/tdd` 做完；测试只写在 [spec](../rebuild/spec.md)「Testing Decisions」定的接缝上；
- 交之前把集成分支的最新提交并进自己的分支，再由合并方并入；
- 所有票做完后，在集成分支上跑一次 `/code-review`。

**已撤**（skill、spec、所有者原话里都找不到出处）：
- 端到端「拔线」变异副本（`tools/local/mut-copy.mjs` 那一套）；
- 视觉循环里「先写预测文件」。

**保留**（有出处）：
- 视觉循环至少三轮：`docs/SPEC.md` §0.1，spec「视觉验证不是自动化门禁」；
- 界面相关的活用 impeccable：所有者的规则；
- 浏览器同一时间只跑一条道：本机条件，不是需求。

**历任 leader 自己定的做法，还没对齐**：
- 每张票拆成「第一阶段 / 第二阶段 / 修复轮 / 段」，段与段之间由 leader 审；
- leader 写的长 brief，`/implement-spec` 要求派活只给指针；
- leader 审查时直接开新票、登记 DEBTS，新发现应该进 `/triage`（标 `needs-triage`）；
- 逐票的回归清单代替全量测试。

**待所有者定（范围）**：没关的 58 张票里，27 张是 leader 审查时自己开的，不是 `/to-tickets` 的原始 42 张，也不是 45 号对账照 spec 故事补的：
- `05c` `05e` `16d` `16e` `17e` `17f` `20j` `21b` `25e` `32f` `37b` `38h` `39e` `39f` `39j` `39k` `39m` `43n` `43u` `43v` `43w` `43y` `44` `46b` `46c` `46h` `46i`；
- 这是按票面开头几行的写法分的，属于启发式。其中 `05c`、`17f`、`20j`、`21b` 的票面引了 spec 的用户故事；
- 建议：这 27 张标 `needs-triage`，用 `/triage` 由所有者逐张定，定之前不派。

其余 31 张：原始票 5 张（`27` `30` `33` `40` `41`），对账补的 26 张（`22e` `22f` `22g` `22i` `22j` `22k` `22l` `23c` `17b` `17c` `18b` `20b` `25d` `39g` `39i` `07b` `34c` `34d` `43q` `43r` `09b` `38f` `28b` `32d` `37c` `39l`）。

## 分支

- **没并入的 22 条 lane 分支都在远端同名分支上**（11-02 推送）：`05e` `09b` `16d` `17b` `17c` `18b` `22e` `22f` `22i` `28b-2` `32d` `34c` `34d` `37b` `38f` `38h` `39j` `39k` `43q` `46b` `46c` `46h`（都是 `lane/` 前缀）。各自停在哪，以票面为准。
- 已并入集成分支的 27 条 lane 分支只在本机，内容都在集成分支里，不用迁移。
- `backup/2026-10-21-main-checkout-dirty`（`<pruned>`）只在本机，照 10-21 的约定不推送：它是那次接手前主检出的脏状态。不连仓库目录一起拷走的话，迁移后就没有了。
- 上一个 leader 会话的分支已并入集成分支。

## 只在这台机器上的东西（不进 git）

- **主仓 `.tmp/`，3.3 GB**：3.1 GB 是 diffcalc-oracle 的构建与 NuGet 缓存，新环境跑 `tools/ref/diffcalc-oracle/run.mjs` 会重建。其余是历次 leader 与各票的临时目录、门禁原件，入库的是拷贝。
- **leader 工作树** `.claude/worktrees/leader-16c-s2s3`：与集成分支同一提交，`.tmp/` 244 MB。
- 参照树 `../ppy-osu-ref`：`tools/ref/fetch-ref-trees.sh` 重新取。
- 项目记忆在 Claude 的配置目录 `~/.claude/projects/<project-slug>/memory/`，不在仓库里。
- `.claude/settings.local.json`、`shots/`、`test-results/` 没进 git。

## 换环境时要重新核的

- `CLAUDE.md`「本机 GPU 与视觉验证循环」整节写的是这台机器：RTX 4060、RDP 会话下 rAF 约 32 Hz。新机器上 `tools/local/gpu-adapter.mjs` 会重新探测，帧间隔要重新量。
- 这台机器内存紧：浏览器那几步开跑前要有 4 GB 以上可用内存，11-01、11-02 两次检查被 Claude Code 因内存不足停掉。

## Suggested skills

- `/ask-matt`：恢复时先确认这一步走哪条流程。
- `/triage`：上面那 27 张 leader 自开的票。
- `/implement-spec`：对齐之后接着执行剩下的票；实现方各自用 `/tdd`。
- `/code-review`：所有票做完后在集成分支上跑一次。
