# 2026-10-13 本机首次全量门禁基线

**不是票。** 开发回到本机（`CLAUDE.md`「执行环境」）后的第一次全量端到端，作为之后每张票回归的对照基线。欠账与开票以 `DEBTS.md` 与 `issues/` 为准；原始输出在 [`lane-reports-2026-10-01/gate-2026-10-13/`](../lane-reports-2026-10-01/gate-2026-10-13/)，下文的文件名都指那个目录。

**对象**：集成分支 `11e9f51`（02c 修复之后）。之后的 `a7e9fff` 只改了票面、台账与 `CLAUDE.md`，`git diff --stat 11e9f51 a7e9fff -- src tests` 为空，结论对 `a7e9fff` 同样成立。

**环境**：Windows 11；Playwright 自带的 Chromium 149.0.7827.55（headless）；`--gpu` 走 D3D11 + RTX 4060（`--use-adapter-luid`，见 `CLAUDE.md`「本机 GPU 与视觉验证循环」）；`workers: 1`，`--trace off`。

**命令**：`node tools/local/e2e.mjs gate 42040 --gpu --trace off --reporter=list,json <spec…>`，分段串行：A（189 条）、B（154 条），另有一段依赖本机缺失资源的 spec（48 条）。A、B 段的 spec 清单是 `partA.txt` / `partB.txt`，驱动脚本原样存为 `run-part.sh.txt`。

## 结论

1. **A、B 两段 343 条：338 过、5 红。** A 段 185 过、4 红（28.4 分钟），B 段 153 过、1 红（23.8 分钟），见 `A.list.txt`、`B.list.txt`。
2. **与 10-07 云端基线的差分**（[`2026-10-07-full-gate-baseline.md`](2026-10-07-full-gate-baseline.md)：Linux 远端 GPU 机器，`<pruned>`，跑完前 329 条，323 过、6 红）：
   - `39c-catch-gameplay:1483`、`39c-skin-manage:113` 本次绿。导入通知盖住首行的问题（D77）已由 43k 修掉。
   - `39c-catch-gameplay:2425` 本次仍红，但签名换了：不再是点击被拦截，而是 `:2589` 的像素断言（D86，见下表）。
   - `05b-main-menu-overlay-gating:904`、`mods-score-multiplier-e2e:146`（原 `:135`）本次绿，02c 已修。
   - `43c-layout-seams:130`（原 `:129`）本次绿。它的根因是产品缺陷（D88 → 38c），只在负载下复现（`02c-report.md` §3）。这次空闲没出现，**不等于修好**。
   - 本次新出现 4 条：`05b-main-menu-overlay-gating:589`、`05b-main-menu-routing:59`、`43d-songselect-details:345`、`24d-clock-interpolation:1747`。前三条已查明，分别是 Windows 的事件顺序、本机比云端快；`24d:1747` 原因未定。`routing:59` 与 `24d:1747` 10-07 在云端是绿的。`routing` 这份 spec 自 `<pruned>` 起没改过；`24d` 这份被 43d 改过（选 mod 改走 `openSongSelectMods` / `closeSongSelectMods`，+26 行），所以 `24d:1747` 是平台差异还是 10-07 以来的回归，要 24g 来分。`43d` 这份 spec 不在 10-07 跑的树里（它当时在 43d 的 WIP 提交 `4127746` 上，不是 `<pruned>` 的祖先），这是它第一次在本机跑。
3. **运行事故**：第三段超过 harness 后台任务的 2 小时上限被掐断，Windows 上整棵子进程树留成孤儿。工具已修，见「运行事故」。

## A、B 段的 5 条红

| 用例 | 复现 | 定性 | 证据等级 | 去向 |
| --- | --- | --- | --- | --- |
| `05b-main-menu-overlay-gating:589` | 门禁红；02c 期间本机每次都红 | Windows 上右键的事件顺序是 `pointerdown → pointerup → auxclick → contextmenu`。浮层在 `pointerup` 时关闭并拆掉监听，后到的 `contextmenu` 没人 `preventDefault()` | 直接（02c 的事件序列 `02c-evidence/diag-ctxmenu.txt`） | D89 → 38d |
| `05b-main-menu-routing:59` | `--repeat-each 3`：3/3 红（`:70`，按钮宽度 `Expected > 0, Received 0`） | 测试竞态：主菜单进入 `topLevel` 后立即读「开始游玩」按钮的宽度，读到的是展开过渡的起点。宽度探针（ms → px）：0 → 0、61 → 0、126 → 80、188 → 118，437 ms 起稳定在 140 | 直接（`probe-anim.txt` 的 `ROUTING59`） | D92 → 02e |
| `43d-songselect-details:345` | 3/3 红（`:391`，`::after` 背景 `not "rgba(0, 0, 0, 0)"`） | 测试竞态：EZ 面板关闭后立即读调整条的颜色。探针：0 ms 透明，58 ms `rgba(44, 150, 129, 0.7)`，245 ms 不透明，宽度 32 → 12.3 px。面板开着时 `data-adjust` 已是 `down`，颜色过渡要等面板关了才开始（现状，不判定为缺陷） | 直接（`probe-anim.txt` 的 `43D-EZ`） | D93 → 02e |
| `24d-clock-interpolation:1747`（D-B Wind Up） | 3/3 红：样本最大值 106.6 / 102.9 / 113.0，阈值 `< 100`（门禁那次 102.95） | **未定**。样本在跳，没有向「泄漏」的预期值收敛；同 spec 的 Adaptive Speed 那条（`:1743`）同一门禁绿 | 只有现象（`rerun-new-reds.txt`） | D94 → 24g |
| `39c-catch-gameplay:2425` | 门禁红 1 次（`:2589`：R=211，预测 202.2±3）；2026-10-12 在 43k 复跑里红过 1 次（R=217，预测 211.1±3） | 未定性。该样本的预测是 `chainChannelAt(0, 1, elapsed)`：分数从 0 升到 1，R 从 255 降到 0，所以实测偏高等于截到的颜色落在预测之前。两次偏差方向一致 | 两个数据点 | D86 → 19g |

## 运行事故：2 小时上限与孤儿进程树

- 三段都用 harness 的后台任务跑，上限是 2 小时。第三段 02:34:32 开始，到点时还在跑。harness 只结束了外层 shell（PID 35004），它下面的 bash → node `e2e.mjs` → Playwright → Chromium 与 vite preview 都留了下来，继续占着 42040 端口。
- 清理：从端口 42040 的监听 PID 19496 沿父进程往上追到链顶 bash 20408，单独执行 `taskkill //PID 20408 //T //F`，结束 18 个进程；复查端口已释放。没有按进程名结束任何东西。
- 失败现场丢失：Playwright 每次开跑都会清空 outputDir，当时所有槽位共用仓库根的 `test-results/`。补跑时，第三段 3 条红的 `error-context.md` 被清掉。
- 工具修复（与本文同一笔提交）：
  - `playwright.isolated.config.ts` 的 `outputDir` 按槽位分开（`.tmp/<槽位>-results`）。探针验证：故意失败的用例，现场写进了 `.tmp/<槽位>-results/`，仓库根 `test-results/` 的 mtime 没变（`tool-probe-results-dir.txt`）。
  - 默认 `globalTimeout` 6,600,000 ms，低于 2 小时上限。探针验证：`--global-timeout=15000` 加一条 60 s 的用例，16 s 时 Playwright 自己收尾退出，端口释放，没有残留进程（`tool-probe-global-timeout.txt`）。

## 下一次怎么跑

- 仍分段串行。每段都要能在 2 小时内跑完，到点由 Playwright 自己的 `globalTimeout` 收尾。
- 前台调用要在命令行加 `--global-timeout`，取值低于那次 Bash 的超时。
