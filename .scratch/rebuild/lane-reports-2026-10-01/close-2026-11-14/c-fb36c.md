# c-fb36c：225（36c 用例 5 红）

分支 `impl/c-fb36c`，基于 `cd25e6df`。证据在同名子目录 `c-fb36c/`。

## 结论

没有「引入提交」：用例从 2026-10-16（`13be3e59`，36c 关票）起就是一个读数时刻赶在对象消失与本局完成之前的竞态，按压测量它在负载下必红、在空闲机器上靠运气绿。修在测试：改夹具让读数期间有一个常驻的 playfield 物件、本局不会完成；判据没放宽。

## 现象核对

- 集成分支 `cd25e6df` 上，远端 36c 整份 ×3：51 passed（`remote-base-1.txt`）；用例 5 单跑 ×6，在 `6fc47508`（205 之前）、`013f9283`（213 之前）、`3fbbdf72`（213）、`4d613e6e`（217）、`cd25e6df` 五个提交上都 6 passed（`remote-bis-*.txt`）。220 报告里远端读到的 `实测 0.0` 是那段时间远端盘写满、读像素读 0 的读数（220 报告自己也标了不可信），不是产品问题。
- 本机 `--gpu`：用例 5 ×3 全绿（`local-base-case5-x3.txt`），36c 整份 17 passed（`local-base-36c-all.txt`）。220 那次本机红（153）是在整份 7.2 分钟、用例 5 用了 38 s 的慢时段里出现的。

## 原因

77 的来历：默认 DimLevel 0.7，背景与故事板层乘 `Gray(1-0.7)` = 0.3，Pixi tint 8 位量化 0x4d = 77（spec 文件头注释）。

旧夹具只有一个 1500 ms 的命中圈：

1. 圈在约 1700 ms miss、消失；这是本局唯一的物件，随后 `HasCompleted`，`BreakTracker.IsBreakTime` 为真（`localPlayingState.ts` 的 `isBreakTimeFor` 含 `scoreCompleted`）。
2. 间奏减弱：`effectiveDim` = 0.7 − 0.3 = 0.4（`UserDimContainer.cs:22`、`:56-58`），dim 在 800 ms OutQuint 里从 0.7 放到 0.4。青色读数 = 255 × (1 − dim)：稳态 153（= 本机读到的值），过渡中途 128–137。
3. 用例在 `waitTrackTime(1300)` 之后还要一次截图往返（实测 280–530 ms），所以读数落点约 1600–1850 ms，正好压在 miss 与 dim 开始变化的边上。diag 时间线（`diag-single-circle-timeline.txt`）：track 1050–1630 读 77，1729–2228 读 149（dim 0.595），2298 起恒 153（dim 0.400，`isBreak` 为真且不再回头）。
4. 空闲时读数偶尔赶在 1700 之前就绿；一旦截图稍晚，用例既读到 153，圈也早已不在，所以即使「绿」时它也常常没有在比「谁在前面」。

在 16 个忙等进程下（`local-burn16-old-vs-new-x4.txt`）：旧用例 0/4 绿，G 读到 128、130、135、137；新用例 4/4 绿。

## 改动

`tests/36c-gameplay-framebuffer.spec.ts` 用例 5：夹具改为 1500–599000 ms 的转盘 + 600000 ms 的命中圈（后者与 `DEFAULT_CIRCLES` 同做法，本局在读数期间不会完成），读数时刻 `waitTrackTime(2500)`；判据（R 0 ± 12，G、B 77 ± 8）不变，标题与注释同步。转盘在画面中心，无 Overlay 精灵的对照读数是 R 55、G 42、B 69（`diag-variants-spinner-slider.txt`），所以精灵若画在它后面 R 会明显离开 0。

试过的另一个常驻物件是长滑条：本局里滑条自己也让 dim 读到 0.4（间奏），所以弃用（同一文件）。

## 先红 / 人为缺陷

- 先红：旧用例在 16 个忙等进程下 4/4 红（上）。
- 人为缺陷：临时把 `GameplayScene.ts` 里 `contentRoot.addChild(this.over.root)` 改成 `addChildAt(this.over.root, 0)`（Overlay 画在 playfield 后面），新用例读到 R 31，红（`defect-overlay-behind-playfield.txt`）。缺陷已还原，`git diff` 里没有产品改动。

## 回归

- `npm run check` 退出 0（`c-fb36c/check-tail.txt`）。
- 本机、远端读数见返回消息里的末次提交一栏。
- 范围外发现见返回消息。

## 回归读数（补）

- 远端 36c 整份 ×3，提交 `6f6c433b`（只改测试）：51 passed（`c-fb36c/remote-fix-1.txt`）。
- 并入最新集成分支（`4d55a276`）后得 `6f61b6c9`：本机 `--gpu` 36c 整份 17 passed（`c-fb36c/local-final-36c-all.txt`）；`npm run check` 退出 0。并入后的远端 ×3 排队没等到槽位，已按自己的 PID 取消；并入的内容与本用例无关，上一条已覆盖。
- 本机命令：`node tools/local/e2e.mjs c-fb36c 42920 --gpu tests/36c-gameplay-framebuffer.spec.ts`。
