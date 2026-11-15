# c-ins6 收尾批次段报告

分支 `impl/c-ins6`（基于集成分支 `3bcd8816`，三次并入集成分支：`e92f3848` → 合并提交 `33a3e16d`；`6eca6bbc` → `f83c73bf`；`08766ff7` → `f7712dae`，都无冲突）。两张票各一个提交，只改测试与测试 helper，`src/` 没有改动：

| 票 | 提交 |
| --- | --- |
| 60 | `59568796` |
| 65 (a)(b) | `09a5035f` |

证据目录：`c-ins6/60/`、`c-ins6/65/`、`c-ins6/check-last20.txt`、`c-ins6/local-*.txt`。证据来源写在每份文件的头两行：远端 GPU 槽位（RTX 4090 D，Linux + NVIDIA）的日志，本机 `--gpu`（RTX 4060 Laptop，D3D11，RDP 会话 rAF 约 32 fps）的日志单列。

**远端与本机的分工**：先红、拔线变异、×N 复跑、存量回归都投远端（按 leader 的通知，本机浏览器锁排队太长）；本机 `--gpu` 只跑了两趟：并入后的 6 个 spec 全文件一遍（通知到达时已经持锁在跑，跑完），以及 65 (a) 票面明写的 02k 段 B 负载（16 个忙等进程）下 32c B ×10（负载只能在本机造）。两边读数只有一处不一致：43m-c E1（远端红、本机绿），见范围外发现 2。

门禁：`npm run check` 退出 0（9297 / 9297，第三次并入之后在 `f7712dae` 上跑，末 20 行 `c-ins6/check-last20.txt`；前两次并入后分别是 9246 / 9246、9247 / 9247，也都是 0）。

**第三次并入之后的复跑**（`f7712dae`，远端，rev 行都核对过，`c-ins6/final3-d76d2c52-remote-summary.txt`）：新用例 ×3 绿、32c B ×10 绿、22i + 22f + 46i 30 / 30 绿、32c + 35c + 43m-c 54 / 54 绿（这一次 43m-c E1 恰好过了，它在前几次是红的，见范围外发现 2，是偶发）。第二次并入后的 `f83c73bf` 上（`c-ins6/final2-04de65ad-remote-summary.txt`）同一批：新用例 ×3、原速下拉 ×10、32c B ×10、22i + 22f + 46i 都绿，32c + 35c + 43m-c 54 条里 53 过，红的只有 E1。下面各表里写 `33a3e16d` 的是第一次并入后的同一批读数，三次一致。本机 `--gpu` 的两趟在 `33a3e16d` 上跑；后两次并入没有碰本段改的任何测试文件，只带进别的段的 src 与测试（`git diff` 核过）。

## 60 22i「定制区下拉」偶发红

**核实**：brief 说法成立，只有一处细节与推断不同，机理不变。

- 代码：`src/shell/Dropdown.svelte:295-322` 打开期间在 window 上挂 scroll（捕获）/ blur / resize；`:304-308` scroll 只在目标是触发器祖先、且 `triggerMoved` 时收起。`src/screens/ModCustomisationPanel.svelte:192-200` 长高 400 ms，关键帧带 `overflow: hidden`；`:268-277` 内容区用 `in:grow`。官方下拉菜单是子节点（`osu-framework Dropdown.cs:250-260`），无滚动收起。
- 实测的收起原因（先红那次，`c-ins6/60/red-grow-click-3of3.txt`，3 次全红，每次都带记录）：
  - 9938 ms：`div.ss-customise-scroll` 的 scroll（scrollTop 73），触发器 top 132.42（Playwright 把被裁掉的触发器滚进视野）；
  - 9975 ms：`aria-expanded` 变 true（菜单打开）；
  - 10005 ms：scroll 事件，目标是 `div.ss-customise-content`（`ancestor: true`，scrollTop 2），触发器 top 从 132.42 变成 141.42（动了 9 px）；
  - 10008 ms：`aria-expanded` 变 false。3 ms 之后收起。没有 window blur / resize（唯一的 blur 是 `mod-chip-mr` 按钮失焦，焦点移到触发器，不是 window 的 blur）。
  - 之后 `selectOption` 里的 `waitForFunction`（等菜单落定）等到用例超时，这是 brief 说的第二种症状。
- **与 brief 推断的差别**：brief 推断触发 scroll 的是滚动区 `.ss-customise-scroll`，实测收起的那一次 scroll 目标是它外面的 `.ss-customise-content`（grow 过渡的 `overflow: hidden` 容器，被 `scrollIntoView` 滚过，长高时 scrollTop 被钳回 11 → 2）。两者都是「长高期间触发器的祖先在滚、触发器真动了」，brief 里「是这个就继续、不是就停」的判据（window blur / resize、长高结束之后的 scroll）一条没中，所以按 brief 继续，产品不改。
- 另一个核实：先红的第一次尝试（工作提交 `5fea9409`）的记录里 `triggerTop` 全是 null，因为触发器在定制区展开之后才挂上而我在展开之前就取了引用；已改成每次现查（`ancestor` 字段是后加的）。那次三条的失败形态一样（aria-expanded 回到 false / 等菜单落定超时），留作旁证，没有入库。

**先红**：`tests/22i-mod-settings.spec.ts` 新增「定制区长高中点下拉」（CDP `Animation.setPlaybackRate(0.1)`，长高 4 s；展开后点 MR 的 reflection 选 vertical；断言值变 vertical、定制区仍展开）。辅助还是旧的时，远端 ×3 全红，3 次都是上面那个形态：`aria-expanded` 先 true、再 false，间隔 33 / 55 / 92 ms，false 那一刻之前触发器 top 动了 9 / 9 / 3 px（超过 `triggerMoved` 的 0.5 px 阈值）。

**改后**：`tests/helpers/songSelect43d.ts` 新增共享的 `expandCustomisation`（22i、22f 原来各一份，删掉，改为 import）：返回前对内容区 `getAnimations()` 的每个动画等 `finished`（被取消的也算结束）；Svelte 5 的 `in:` 过渡先挂 `duration: delay` 的占位动画、它结束时才建主动画（`transitions.js:405`、`:466`），所以读一次不够，等完一批、过一帧再读，直到读出来是空的（至多 20 轮，超过就抛错）。

**回归**（受影响面：用到 `expandCustomisation` 的 22i、22f；用到 `selectOption` 与定制区下拉的 46i）：见下表。

| 项 | 环境 | 提交 | 结果 | 证据（`c-ins6/60/`） |
| --- | --- | --- | --- | --- |
| 先红：新用例 ×3，辅助未改 | 远端 | 一次性提交 `c4d5aa5a`（新用例 + 旧辅助） | 3 / 3 红 | `red-grow-click-3of3.txt` |
| 改后：新用例 ×3 | 远端 | `33a3e16d` | 3 / 3 绿 | `final-grow-click-x3.txt` |
| 原速「定制区的下拉」×10 | 远端 | `33a3e16d` | 10 / 10 绿 | `final-dropdown-x10.txt` |
| 22i + 22f + 46i 全文件 | 远端 | `33a3e16d` | 30 / 30 绿 | `final-22i-22f-46i.txt` |
| 22i + 22f + 46i + 32c + 35c + 43m-c 全文件 | 本机 `--gpu` | `33a3e16d` | 84 / 84 绿 | `c-ins6/local-all-specs-84-passed.txt` |
| 旧辅助、原速：「定制区的下拉」×10（对照） | 远端 | `3bcd8816` | 10 / 10 绿（本机 4 次 3 红的偶发红在远端没有复现） | `base-dropdown-x10-old-helper.txt` |

（并入之前，同一份测试代码在 `7ba846a5` 上也是：新用例 ×3 绿、原速下拉 ×10 绿、22i + 22f + 46i 30 / 30 绿。）

**impeccable**：没有改 `.svelte` / CSS，不适用。

## 65 (a)(b)

只做 (a) 32c 与 (b) 35c 两条；(c)(d)(e)(f) 由别的段做，17b / 17d / 24b / 28b-2 / 46a / `osu17b-fixtures.ts` 没有碰。

### (a) 32c B 进场动画取样晚于进场结束

**核实**：成立。`src/App.svelte:343-350` `in:` / `out:` 用 `SETTINGS_DRAWER_SLIDE_MS`；`node_modules/svelte/src/internal/client/dom/elements/transitions.js:405` 先建 `duration: delay` 的占位动画、`:466` 再建主动画，`:257-262` introend 后撤掉动画，之后 `getAnimations()` 恒空。

**做法**：点击之前 `page.evaluate` 给 `Element.prototype.animate` 包一层，参数原样转发、返回原来的 Animation，目标带 `settings-overlay` class 的每一次调用把传入的 `duration` 记进页内全局数组；断言记录里有 600（`OFFICIAL_TRANSITION_MS`）。

**先红 / 拔线**（一次性探针 `tests/c-ins6-32c-probe.tmp.spec.ts`，不入库；`SETTINGS_DRAWER_SLIDE_MS` 的变异用提交 `9ab1b0f2`，由 `tools/local/mut-copy.mjs` 的副本改出）：

| 项 | 环境 | 结果 | 证据（`c-ins6/65/`） |
| --- | --- | --- | --- |
| 点击与第一次取样之间插 700 ms：旧写法（点击后轮询 `getAnimations()`） | 远端 `26e1932e` | **红**（读到空列表，轮询超时） | `a-probe-old-red-new-green.txt` |
| 同样插 700 ms：新写法（点击前包 `Element.prototype.animate`） | 远端 `26e1932e` | 绿 | 同上 |
| `SETTINGS_DRAWER_SLIDE_MS` 改成 500：真正的 32c B | 远端 `9ab1b0f2` | **红** | `a-m500-mutant-32c-B-and-probe-red.txt` |
| 同一变异：探针里的新写法 | 远端 `9ab1b0f2` | **红** | 同上 |
| 32c 全文件（25 条） | 远端 `7ba846a5`（并入前） | 25 / 25 绿 | `a-b-baseline-32c-and-e11b.txt` |
| 32c B ×10，无负载 | 远端 `33a3e16d` | 10 / 10 绿 | `final-32c-B-x10.txt` |
| 32c 全文件 | 本机 `--gpu` `33a3e16d` | 绿（84 条里） | `c-ins6/local-all-specs-84-passed.txt` |
| **32c B ×10，02k 段 B 负载（16 个忙等进程）** | 本机 `--gpu` | 10 / 10 绿（每条 7.6 ~ 11.4 s；忙等进程只在持锁期间开着，跑完按 PID 结束，`ps` 核过无残留） | `c-ins6/local-b-x10-load16.txt` |

旧写法在人为插 700 ms 之后红、新写法绿，说明新写法不再依赖取样时机；`SETTINGS_DRAWER_SLIDE_MS` 变异下新写法仍红，说明判据没有放松（记录里没有 600）。

### (b) 35c ① 分不出 `handleHideRow` 的重选分支

**核实**：brief 说法成立。`SongSelect.svelte:2069-2092`（`runEmptySelectionFallback` 的 ⑤ 经 `pickSingleSetResult`，`songSelectReacquire.ts:268-284`：单集合库里被隐藏的选中行不在可见行里，返回同集合第一档）在 `:2317-2339` 的 `handleHideRow` 之前把选中换了，`:2327` 的比较不成立；c-ins1 的 `55/35c-product-mutants.txt` 里两个变异下 ① 都绿，与此一致。43m-c E11b 的库有 5 个集合，⑤ 看到多个集合不动手，所以走的是 `handleHideRow` 的分支。

**变异**（两个变异副本都由 `tools/local/mut-copy.mjs` 建，只改 `SongSelect.svelte`）：
- hidelast：`handleHideRow` 里 `selectRowAndReveal(outcome.row, 'now')` 改成取同集合最后一个可选难度；
- hidenone：隐藏之后不重选。

两个变异下 43m-c「E11b 窗口内隐藏当前难度」**都红**（`c-ins6/65/b-e11b-mutant-hidelast.txt`：隐藏 Ash-N 之后高亮行是 Ash-E，期望存储顺序第一档 Ash-H；`b-e11b-mutant-hidenone.txt`：隐藏之后没有高亮行）；基线（未变异）E11b 绿（`a-b-baseline-32c-and-e11b.txt`）。按 brief 的第一个分支落地：**不改夹具**，只改注释：
- ① 的注释写明单集合库里 ⑤ 先动手、① 守端到端结果、`handleHideRow` 的重选分支由 43m-c「E11b 窗口内隐藏当前难度」守（写了用例标题，没写行号），规则本身由 `songSelectReacquire.test.mts` 的 `reacquireAfterHide` 单测守；
- ② 注释里「加长夹具要重跑云轮，不值」的理由注明已不适用（2026-10-12 起改为本机跑），只留「这条轴单测已经守着，端到端不重复」。

35c 全文件（本机 `--gpu`，`33a3e16d`，在 84 条里）全过；远端 `33a3e16d` 上 32c + 35c + 43m-c 共 54 条里 53 过、1 红，红的是 43m-c E1，见下面「范围外发现」，与本段无关（`final-32c-35c-43mc.txt`）。

**impeccable**：没有改 `.svelte` / CSS，不适用。

## 范围外发现（leader 定）

1. **远端队列 `<remote-runner>` 会在推送失败时静默跑到别人的提交上**（`<repo>/<remote-runner-dir>/<remote-runner>:53-54`，不是仓库文件，leader 自己的脚本）。我的 `g60a`（请求 `7ba846a5`）在远端槽位 3 上：`[<remote-runner>] 远端检出 ` 后面是空的，随后 `rev=46f41305`（其它段的「Merge branch 'rebuild/lanes-2026-10-01' into impl/c-ins2」）、`No tests found`、rc=1。第 53 行 `full=$(GATE_REPO=$REPO bash "$R/<remote-runner>" "$rev" | tail -1) || {…}`：管道的退出码是 `tail` 的，`<remote-runner>`（`set -e`）失败了也不会走 `|| { … exit 2; }`，`full` 为空，脚本接着在槽位仓库当时检出的任何提交上起跑。这与 CLAUDE.md 里 `cmd | tail` 那条是同一类毛病。`<remote-runner>` 为什么那一次失败，我没有查（同时起的另外两个任务和随后重投的同一请求都对，推测是同一个槽位上有别的运行在同时推送 / 检出，**是推断**）。证据 `c-ins6/65/rq-slot-wrong-rev.txt`。后果：红绿结论要按每个日志的 `rev=` 核对提交，我这批全部核对过（`g60a` 作废，重投为 `g60a2`）。建议：该行改成 `full=$(…) ; [ ${#full} -eq 40 ] || exit 2` 或开 `pipefail`。
2. **43m-c E1 在远端红、在本机 `--gpu` 绿，且与本段无关**：`tests/43m-c-global-selection.spec.ts:760` 的「主线程最长的一段脚本（Long Animation Frames）< 50 ms」（断言在 `:1072`）。远端 ×5：本段起点 `3bcd8816` 5 / 5 红，集成分支 tip `e92f3848` 3 / 5 红，并入后的 `33a3e16d` 4 / 5 红，读数 54 ~ 145 ms（`c-ins6/65/e1-baseline-flaky.txt`；`f83c73bf` 上 ×5 是 3 红 2 绿，读数 52 ~ 64 ms；`f7712dae` 的全文件那一遍绿）；本机 `--gpu` 同一提交 `33a3e16d` 绿（`local-all-specs-84-passed.txt`）。本段没碰 43m-c，也没碰 `src/`。两边读数不一致，按指引以本机为准，但这条是远端上稳定的红，建议 leader 开票查是产品里按住 ← 时主线程有 > 50 ms 的脚本，还是远端（Linux、无头）的 LoAF 读数口径与本机不同；我没有查。官方依据不适用（这是性能仪器的阈值，不是官方行为）。
3. 观察，不开票：`tests/22j-mod-presets.spec.ts:71`、`tests/49e-preview-music-rate.spec.ts:120` 各留着一份不等长高动画的 `expandCustomisation`。brief 的 Out of scope 已把它们排除（它们不点下拉），所以没有改成共享辅助；以后它们里要是加了点下拉的步骤，会遇到同一个时序问题。
4. 观察，不开票：`tests/35c-selection-fallbacks.spec.ts:33` 的头注释还写着「本机不跑浏览器（CLAUDE.md），本文件由 leader 在云 GPU 服务器的槽位里跑」，早已过时（2026-10-12 起本机跑，现在又以远端为主）。不在 (b) 要改的两处注释里，没有动。
