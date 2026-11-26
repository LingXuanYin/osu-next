# c-tests：收尾批次段 c-tests 报告（83 → 82 → 87 → 91 → 94 → 96）

分支 `impl/c-tests`（基线 85e7beeb，已并入集成分支 `rebuild/lanes-2026-10-01` 的 e77563d8 及其后，合并提交 566f6820，无冲突：两边改的文件不相交）。
范围只有 `tests/**`、`tests/helpers/**` 与 91 号票点名的单测文件；没有改产品代码。证据在同名目录 `c-tests/`（`.log` 被 .gitignore 忽略，远端日志一律存成 `.txt`）。

## 总表

| 票 | 结果 | 先红（用例 / 读数） | 改后 |
| --- | --- | --- | --- |
| 83 | 完成 | `tests/42-confirm-dialog.spec.ts:464` 的「确认时刻不晚于 500 + 2 帧」（票面记录：本机无负载 ×10 红 1、远端 ×20 红 1，间歇） | 本机无负载 ×20 绿；16 个忙等进程下 ×10 绿（17.8 min）；远端 ×20 绿 |
| 82 | 完成 4 项，跳过 1 项 | 28b-2 E3：本机无负载 ×10（共 100 条）红 2；39e `:513` 远端 ×3 红 3（淡入读数 223.7 / 225.5 / 226.9 ms） | 28b-2 本机 100/100；39e + 17b + 39m + 39d 远端 93/93；46a + 35c 远端 58/58 |
| 87 | 完成 | 探针自测 `tests/87-restart-sound-probe.spec.ts`（新增）：旧的「按时长认」在同长度的别的音上认错，新的按样本身份认 | 自测 + 48m 远端 24/24（87-b）、48m ×6 18/18；16d 见下 |
| 91 | 完成，其中 1 处先红没有复现 | 变异副本 `.tmp/c-tests-91-mut`（`prove91.txt`）：旧写法 ort 2 条红、worker 14/20 红；规模用例换 O(N²) 排序新断言红 | 四个文件 ×10 全过；`npm run check` 9630/9630 |
| 94 | 完成（第五版） | 变异（展开方向 logo 也推迟 150 ms）：远端 5/5 红；基线（旧判据）远端 19/20 红 | 本机 20/20（两个用例 ×10）；远端 20/20（×10 两轮）；变异 5/5 红 |
| 96 | 完成 A 档，3 项核对不成立而不动 | 47r：远端基线 ×10 红 11 次（全是「淡出走完后菜单卸载」读到 null） | 47r 远端 20/20；其余相关 spec ×3 共 240/240 |

## 83（42 按住确认）

- 核对：`tests/42-confirm-dialog.spec.ts` 里该断言原是 `toBeLessThanOrEqual(500 + 2 * f)`，无掉帧容差，成立；产品对应官方 `HoldToConfirmContainer.cs:27`（`DANGEROUS_HOLD_ACTIVATION_DELAY = 500`）、`:93-113`，没有问题。
- 改：晚的一侧改 `max(2f, gFire)`，`gFire` = 确认那一帧与上一次写入的间隔，写法照同文件「移出再移回」用例（`:608-615`）；断言消息带 `gFire`；加 annotation `42-hold-fire`（`lateMs` / `gFireMs` / `tolLate`）。早的一侧不动。提交 <pruned>。
- 先红：票面记录的间歇红概率；本次没有再造出必现的红（纯仪器票，不要求必现）。
- 改后：本机无负载 ×20（`local-83-L0.*`）20/20；16 个忙等进程（`run-load.mjs`，只在拿到浏览器锁之后起，跑完按 PID 杀并核对 `ps`）×10（`local-83-L16.*`）10/10；远端 `remote-83-after.txt` 20/20。

## 82（ins5 余项）

提交 af6b4cef（39e / 46a / 35c / 17b）与 83325597（28b-2）。

- 39e「跟着 HUD（真实时钟）」：核对成立。alpha ≥ 0.999 当「到 1」时，300 ms 的 OutQuint 在 224.6 ms 就到了（300 × (1 − 0.001^(1/5))），旧期望 300 ± 容差必红（远端基线读数 223.7 / 225.5 / 226.9 ms，`remote-82-39e-base.txt`）。期望改成 224.6 ms，另加逐点对 OutQuint(300 ms)：由 alpha 反推已走时长，样本时刻减去它应落在同一起点（淡入淡出各一条，不依赖阈值）。产品时长没偏。
- 46a 成绩卡焦点环：同 `:400` 口径加 `test.setTimeout(120_000)`，不改 `tabTo`。
- 35c 头注释：「本机不跑浏览器」改成 2026-10-12 本机执行环境裁定。
- 17b E7 / `driveSlider`：核对不成立。S2 前提「尾也被追踪命中」远端偶发红的推断（页面停顿时光标落后球）没有复现，判据不动；`driveSlider` 改为返回 steps / 最大步进间隔 / 最大光标落后量，E7 写进 annotation `e7-drive`，下次复现时对账。
- 28b-2 E2/E3（渐回）：原写死的读数条数下限 8 / 5 / 4 在页面长任务卡住 8 ms 采样器时红（本机无负载 ×10 红 2 次，`local-28b-base-L0.*`，98/100）。下限改随窗口里实测的最大读数间隔（`expectedReadings`），形状断言（OutQuint 反推起点一致、起点 0、时长）不放宽。`prove28b.txt`：用合成读数验证，稀疏但形状对的曲线（8 / 6 条）旧红新绿，线性渐回、时长 400 ms 的曲线新旧都红。改后本机 100/100（`local-28b-after-L0.*`）。
  - 注意 `prove28b.txt` 只覆盖「条数 + 起点一致 + 首条 ≤ 0.9 + 时长」这一组判定。其中「起点不是 0 的 OutQuint」（t + 0.15 s）新判定放行；但这不是本票放宽出来的：同一条曲线在密读数下旧判定同样放行（`prove28b2` 补跑：密 旧 PASS / 新 PASS），因为 `startSpreadSec` 只查各读数反推的起点「互相一致」，不锚定 0（用例里的拔线注释也只写到「起点一致」「时长」）。旧判定在稀疏读数下红只是条数下限的副作用。是否要把起点锚到「第一条未恢复读数」附近，是一条新的仪器加严，不在本票内（见旁支）。
- 远端回归：`remote-82-reg.txt` 93/93（39e:516 / 17b / 39m / 39d ×3）；`remote-82-46a.txt` 58/58（46a + 35c ×2）。

## 87（16d / 48m 重开音效探针）

- 核对：16d 与 48m 的内联探针按 180 ms 时长认「重开兜底 WAV」，成立（`tests/16d-restart-loader.spec.ts`、`tests/48m-results-retry-restart.spec.ts` 旧写法）。
- 改：抽成 `tests/helpers/restartSoundProbe.ts`，按样本身份认（解码自重开兜底 WAV 的 buffer 的字节），16d / 48m 共用；新增探针自测 `tests/87-restart-sound-probe.spec.ts`。提交 e85d78cf。
- 结果：自测远端 1/1（`remote-87-self.txt`）；48m 远端 24/24（`remote-87-b.txt`）与 ×6 18/18（`remote-87-48m.txt`）；16d ×10 远端 140/140（`remote-87-16d.txt`）。

## 91（单测里余下的墙钟预算）

提交 <pruned>（40450c0d 补了 sort 包装的类型）。

- `src/screens/songSelectCarousel.test.mts`「规模」：去掉 `Date.now` / `elapsed < 5000`，包住 `Array.prototype.sort` 数比较器调用次数，上界 2·N·log2N（N = 60000，约 190 万；实测 60024），`finally` 还原。
- 先红（临时变异副本，不留在用例里，`prove91.txt`）：规模用例换 O(N²) 排序的变异，新计数断言红。
- 改后：改过的文件 ×10 全过；改过的文件里不再有 `Date.now` / `performance.now` 作判据；`npm run check` 9630/9630。

## 94（05d 展开 logo 判据）

核对：票面所述远端红成立（旧判据 `3g + 1`，logo 第 4 帧才起步，基线 19/20 红），产品没问题。做了五版，每一版的失败读数都在 05d spec 头注释里，最终版：

- 判据：logo 补间是 Easing.In（p = (已走时间 / 200)²），占位宽与缩放成正比，由采样的宽度反推补间起点 = 采样时刻 − 200·√p（取第一个 p ≥ 5% 的采样；p ≥ 98% 时只给上界），再减去「点击后第一帧」，界 90 ms（= 0.6 × 150）。
- 第四版远端 20 次红 3（起点比第一帧晚 86.2 / 77.3 / 97.0 ms，绝对起点 147–161 ms 扎堆）。原因：远端点击之后有一次 100–200 ms 的主线程长任务，期间排队的 BeginMainFrame 带着旧的帧时间戳（读数 50–66 ms），实际在 ~150 ms 才执行；层的起点取的是 `performance.now()`（`SharedLogo.svelte` 的 `readFrameInput`），旧版「第一帧」取的是 rAF 帧时间戳，两条钟差了一个长任务。第五版把「第一帧」改成探针在该帧读完几何后的 `performance.now()`（`Sample.pn`），两边抵掉。
- 证据（`remote-94-new-9-chunk.json` 的 annotation `05d-expand-logo-start`）：没被推迟的 logoStartRel −4.8 / −20.2 / −7.7 / −10.7 / −83.8 / −19.4 / −112.1 / −103.9 / −52.7 / −15.7（第一帧 pn 在 35–195 ms 之间摆动，停顿大的几次 pn 为 140–195 ms）；变异（`remote-94-mut-9-chunk.txt`）133.9 / 133.8 / 146.3 / 144.6 / 139.9，界 90 落在两群中间。
- 其余在同一用例里改的：按钮首次变宽的 450 ms 上界扣掉停顿（Σ max(0, 帧间隔 − 2g)）；按钮区淡入耗时的端点容差取 max(2g, 两个端点所在帧的间隔之和)；淡入中间采样数下限随窗口内最大帧间隔；仪器自检 `3g < 150`。
- 结果：本机 `--gpu`（`local-94-v5-L0.*`）两个用例 ×10 共 20/20；远端 `remote-94-new-9-chunk.txt` 10/10、`remote-94-new-10-chunk.txt` 10/10；变异 `remote-94-mut-9-chunk.txt` 5/5 红。变异方式：临时分支 `tmp/c-tests-94-mut2` 上给 `MainMenu.svelte` 展开方向的 `stateTween` 加 `delayMs: 150`，已删分支，不进集成分支。
- 提交：1da1e602、e2a9642f、40450c0d、d4b89250、b3efd365（逐版本迭代，每一版的失败读数见各提交信息）。

## 96（47r 与 gotoSongSelect 类偶发红，A 档）

提交 31c5831c。

- 47r `quitAndResize`：返回前 `waitForFunction` 等页内记下 `menuGoneAtMs`（远端基线 ×10 的 11 次红全是「淡出走完后菜单卸载」读到 null）。改后远端 ×10 共 20/20（`remote-96-47r.txt`）。
- 21b-1 `:348` 用例：读状态 / 再发 Enter / 程序点击收成页内同一次 evaluate（Enter 用 `window.dispatchEvent` 的 keydown），200 ms 淡出窗口里只剩一次往返。
- `tests/helpers/toast38b.ts` 的 `cardBodyPoint`：先页内逐帧等包围盒连续 10 帧不变（上限 8 s）再取点。
- `maniaScroll20b` / `skin39k` / `skin39c-manage` 的 `openSettings`：等 `.settings-overlay` 的 transform 回到 none（抽屉滑完）再返回。
- 20b 长条高光：按下时刻另读页内 keydown 监听里的游玩时刻，判据改为「按键落在长条头判定窗 ±136 内」「渲染器按下时刻不早于按键、至多晚 2 帧 + 20 ms」。
- 核对不成立或不动：catch19f `pauseOnce`（钩子无背景图时也挂着，`Backdrop.getState` 的 dim 每帧更新）；20j `baseB`（79 的前提核实已覆盖小节线与音符）；`waitForFilterApplied`（已有 `filterDebounced`，且 `fill` 之后的读数都在重试断言里）。
- 回归：21b-1 / 38b / 38h / 20b / 123 / 39k / 49m 远端 ×3 共 240/240（`remote-96-reg.txt`）。

## 交付前的检查

- 并入集成分支后 `npm run check` 退出码 0，9630/9630（`check-tail20.txt` 是末 20 行）。
- 并入后本机跑本段 spec：`node tools/local/e2e.mjs c-tests 42792 --gpu` 一次跑 42 / 05d / 87 / 48m / 16d / 47r / 21b-1 / 38b / 20b / 39e / 46a / 35c / 17b / 28b-2 十四个文件，140 过 4 跳 0 失败（28.3 min，`local-final-L0.*`）；4 条跳过是 39e 的视觉取图块（`OW_39E_SHOT_DIR` 未设，设计如此）。

## 旁支（不在本段范围，只记不修）

- 远端点击 logo 之后有一次 100–200 ms 的主线程长任务（94 号第五版证据：停顿大的几次，点击后第一帧读完几何的 `performance.now()` 在 140–195 ms；正常的几次 35–60 ms）。原因没有查：候选是 `src/screens/menu/MainMenu.svelte:241-242` 的点击音 `uiSounds.play` 同步部分，或点击后菜单整页换版式的第一帧样式重算与布局。它不影响 05d 的判据（已抵掉），但如果真实机器上也有，就是用户可感的 100+ ms 点击迟滞；官方 `ButtonSystem.cs:435` 的 `updateLogoState` 在点击当帧完成。证据：`remote-94-new-9-chunk.json` 的 `05d-expand-stall` / `05d-expand-logo-start` annotation。
- 28b-2 的渐回判据不锚定起点：`tests/helpers/musicDuck28b.ts` 的 `analyzeArrivalRamp` 只查各读数反推的起点互相一致（`startSpreadSec ≤ 0.06`），起点整体平移 0.15 s 的 OutQuint 在密读数下新旧都放行（证据 `prove28b.txt` 与补跑的起点错 / 密一条）。若要守「起点 = 触发时刻」，需把起点与 `duckForArrival` 的触发读数（或第一条未恢复读数的 ctx 时间）比一次；新的仪器加严，没做。
- 远端门禁槽位里有孤儿占用：`<remote-runner>` 报「远端槽位 1 已有门禁运行在跑」，而本机 `<remote-locks>` 里没有对应的锁（`<remote-runner>` 在本机上的锁进程已死、远端还在跑）。我的排队脚本在 rc=6 时每 60 秒重试，没有去动别人的槽位。
