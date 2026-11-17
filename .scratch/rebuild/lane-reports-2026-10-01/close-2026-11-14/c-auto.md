# c-auto（收尾批次，2026-11-17）：153、156、154

分支 `impl/c-auto`，基于集成分支 12705094。证据在同名子目录 `c-auto/`。

## 153 osu! autoplay 起始帧与物件之间的缓动光标帧

**核对**：brief 成立。旧 `osu.ts` 只在按下 / 抬键 / 滑条采样 / 转盘出帧，物件之间光标瞬移，也没有起始帧；官方 `OsuAutoGenerator.Generate`（`:76`）以 `HitObjects[0].StartTime − 1500`、(256, 500) 开局。brief 写「起始帧 (256,500)（`:84`）」，行号以 pinned-b11b274d 为准是 `:76`。

**做法**（`src/replay/autoplay/osu.ts`）：照 `moveToHitObject`（`:232-275`）逐条抄：
- 等待点 `waitTime = StartTime − max(0, TimePreempt − 100 × rate(StartTime − TimePreempt))`（`:237`、`getReactionTime :283`），晚于上一帧就补一帧停在原位。
- 谱面时间差 ÷ 上一帧时刻的速率非负才移动；上一帧是抬键帧且没等待过，先把它挪到「以 `Frames[^2]` 的时刻为起点」的缓动曲线上（`:250-258`）。
- 之后每 `1000/60 × rate` 一帧（`GetFrameDelay`，92 关票说明里的「乘」），帧时刻 `trunc`，位置 = `Interpolation.ValueAt(Vector2)`（osu-framework `Interpolation.cs:351-361`，float 运算每步 `Math.fround`）。
- 缓动：圆、滑条头 `Easing.Out`（`t(2−t)`）；转盘从圈外进入 `Easing.In`（`t²`，`:162-168`）。缓动函数复用 `src/design/officialEasing.ts` 的 `outQuad` / `inQuad`。
- 抬键帧（物件结束 + `KEY_UP_DELAY` 50 ms，转盘再 +1）只在生成过程里（`SimFrame` 列表）当起点，**不进输出**：本仓输出的抬键帧仍是 +1 ms，判定与按键换手（`withKeyActions`）不变。官方「只在没有更晚的帧时才追加抬键帧」（`:394`）也照做。
- 转盘的「前一帧位置」原来靠 92 的「取谱面顺序里前一个出帧物件的末位置」近似，现在直接读同一份生成过程里的最后一帧（`framesForSpinners` 删除，`framesForSpinner` 改成吃起点与转向）。

**不做的**（写在 `generateOsuAutoplayFrames` 注释里）：官方在重叠物件上「删掉夹在中间的帧、改写按键」（`:321-338`）本仓不做，本仓的按下 / 抬键 / 采样帧各自独立，判定一侧靠 `withKeyActions` 与 ruleset 合并的按住区间。`DelayedMovements`（只有 Autopilot 的老写法用，`OsuAutoGenerator` 的所有调用点都不设它）也不做。

**先红**：`153/red.txt`——把 `osu.ts` 还原成改前版本跑 `osu.test.mts`：25 条里 7 条新增红（起始帧、第一个物件、两圈之间、来不及等待、滑条后接圈、转盘 In 缓动、mod 速率），其余 18 条（原 92 系列等）绿。**改后**：`153/green.txt` 25/25。手算期望值：Out 中点 (325, 250)、key-up 拉到曲线上的 (250, 100)、1066 / 1083 两帧的 5/9、8/9、转盘 In 在 2750 的 0.25 等，都是字面值，不是同一个公式再算一遍。

**12 组夹具**（沿用 67 / 92 的脚本，`153/fixture-before.txt` = 92 之后的读数，`153/fixture-after.txt`）：判定、整圈数、bonus、总分、rank、累计旋转度数**逐字节相同**（`diff` 为空）。

**连带改的测试**（只是帧数 / 平移的前提变了，断言语义不变）：`OsuRuleset.input.test.mts` U1 原断言「autoplay 共 4 帧」，改成「按下 / 松开共 4 帧，另有移动帧」；`resimulate.test.mts` 的 `shiftedPairs` 原假设帧数组全是 down/up 成对，改成先滤掉 move。

**受影响面**：单测 `src/replay/**`、`src/modes/osu/*`、`src/mods/*` 1449 条全过；用到 `generateAutoplayFrames` 的游玩屏（AT / Cinema / AP 的光标跟随 `advanceAutopilotFrame`——它读帧的 x/y，现在多了移动帧，光标是真的在沿缓动走）。远端回归见下。

**远端回归**：`153/remote-reg.txt`，43 过 0 败。**截图**：`153/shots/`（AT 局两个时刻的光标位置，`cursor.json` 给坐标）。

## 156 28b-2 渐回判据加「起点锚定」（只改测试与 helper）

**核对**：brief 成立。旧 `analyzeArrivalRamp` 只看各读数反推出的起点互相一致（spread）与形状，整条曲线整体平移 0.15 s 时读数之间依然互相一致，旧判据不红。

**做法**（`tests/helpers/musicDuck28b.ts`、`tests/28b-2-music-duck.spec.ts`）：
- `RampAnalysis` 新增 `startLeadSec`（第一条未恢复读数的 ctxSec 减各读数反推起点的中位数）、`startWindowSec`（压低发生所在两条读数的间隔）、`flatGapSec`（音量还没离开 0 的那一段里相邻读数间隔的最大值）。
- `arrivalStartBounds`：早侧界 `startWindowSec + 30 ms`；晚侧界 `-(20 ms + 1.5 x flatGapSec)`。`expectArrivalRamp` 加两条断言，E2 / E3 的 annotation 带上 `lead`、`startWindow`、`flatGapMs`。
- 晚侧界走了三版（理由在 `musicDuck28b.ts` 注释里）：第一版按整窗最大间隔放宽，远端把「渐回整体推迟 150 ms」的变异放进去，E2 x5 只红 1 次、E3 不红（E3 窗口里常有 100-230 ms 的无关间隔，把界放得太宽）；改成只看「停在 0 那一段」的读数间隔，基础容许 40 ms 时变异 6/10 红、有几次靠近界（边缘 -0.11）；再降到 20 ms，变异 9/10 红。

**证明新判据仍抓得到真缺陷**（测试仪器类的票，用人造缺陷代替先红）：
- 合成读数：`156-prove.txt`（早期版本、界 60 ms 时的结果，读数密时平移 0.15 s 的两个方向都红；读数稀或有堆积推迟时放宽，正确曲线全绿）。
- 真页面变异：把音乐总线「释放压低」延后 150 ms（临时分支 `tmp/c-auto-156-mut2`，提交 734cbddf，不并入），远端 E2 / E3 各 x5：`156/remote-mut4.txt` 为 9 红 1 绿，红的全是「渐回起点不晚于第一条未恢复读数」这一条（`156/remote-mut4-1.txt`）。
- 正确实现：本机 x10 `156/local-x10.txt` 20/20 过；远端 47d890c8 x10 `156/remote-green4.txt` 19 过 1 败，那 1 败是已有的「各读数反推出的渐回起点互相一致」（E2 spread 0.061，同一条的 annotation 为 `lead 0`、`flatGapMs 20`），不是新加的锚点断言。

**留下的限制**：只有「停在 0 那一段」里读数足够密时才抓得到 0.15 s 的整体平移；读数被主线程堆积卡稀时界放宽，那时分辨不出就不假装分辨（有意的取舍）。已有的 E2 spread 与 `cutoffRelation` 在高负载下偶发，与本票无关，见「旁支」。

## 154 结算页背景进场：从游玩结束那一刻的实际状态起步，曲线照官方

**核对**：brief 成立。官方 `ResultsScreen.cs:395-406` 进屏 `BlurAmount = 10`（`BlurTo` 800 ms OutQuint，`BackgroundScreenBeatmap.cs:202`）加 `FadeColour(Gray(0.5), 250)`（线性时间、线性光里插值，`Interpolation.cs:258-278`）；背景是从游玩屏带过来的同一个实例，起点就是游玩最后一帧的状态。旧 `Results.svelte` 是 `BackgroundImageLayer` 上一条 250 ms 的 CSS filter 过渡，起点固定为选歌页的值，亮度与模糊同时长同曲线。

**做法**：
- `src/screens/background/resultsBackground.ts`（新）：亮度（线性光里 250 ms 线性）与模糊（800 ms OutQuint）的逐帧曲线，以及游玩屏到结算页的一次性交接（3 s 内有效）。
- `Gameplay.svelte` 的 `finishRun` 在 `onFinish` 前把 `scene.backdrop.getState()` 的 `{ brightness: 1 - dim, blurPx: blurSigma }` 发布出去；`Results.svelte` 挂载时取走，没有（成绩详情页从选歌页点开）就取选歌页背景的值，之后 rAF 逐帧算好交给 `BackgroundImageLayer`，原来的 CSS transition 属性去掉。
- `Results.svelte` 因有名为 `state` 的属性，该文件只能用 `writable` store 而不是 `$state`，`backgroundVisual` 因此是 store。

**先红**：单测 `src/screens/background/resultsBackground.test.mts`（6 条；`154/unit-red.txt` 是模块缺失的红，绿 6/6；0.8 到 0.5 的线性光中点 0.67184 是独立二分法求得的字面值，不是同一公式再算一遍）。e2e `tests/154-results-background-entry.spec.ts` 两组（暗度 70 / 无模糊；暗度 45 / 模糊 20）在旧实现上远端红（`154/e2e-red-remote.txt`），新实现绿：结算页第一帧等于游玩最后一帧（亮度 +-0.02、模糊 +-0.5），亮度 / 模糊逐帧曲线拟合 <= 0.06 / <= 0.08，末态 10 / 0.5。

**视觉**：`tools/local/shot.mjs` 路线，1280x720 / 1024x768 / 1920x1080 各四张（进场 / 300 ms / 稳态 / 页面），在 `154/shots/`。`impeccable detect --json` 结果在 `154/impeccable.json`。

**受影响面**：远端回归（46269183）：tests/154、99-results-background、46e / 46g / 46h、30-score-detail、results-screen、121、50h，47 过 2 跳过 0 败（`154/remote-green.txt`）；本机 154 + 99 共 4 过（`154/local-154-99.txt`）。

## 汇总

- 分支 `impl/c-auto`，先后并入集成分支 4bf3cc10、4b0e8cba；并入 4b0e8cba 后 `npm run check` 退出码 0、9695/9695（`check-final-tail20.txt`）；本机 `node tools/local/e2e.mjs c-auto 42895 --gpu tests/154-results-background-entry.spec.ts tests/99-results-background.spec.ts tests/results-screen.spec.ts tests/28b-2-music-duck.spec.ts` 16 过（`final-local-e2e.txt`）。
- 单测：`src/replay/**`、`src/modes/osu/*`、`src/mods/*` 1449 过（153 之后）；`src/screens/background/*` 新增 6 条。
- 远端：153 回归 43 过；154 回归 47 过 2 跳过；156 变异 9/10 红、绿 19/20（唯一败是旧断言）。

## 旁支（本批范围外，交 leader 定）

1. `tests/28b-2-music-duck.spec.ts` E2 的 spread（各读数反推起点互相一致）与 `cutoffRelation` 在远端高负载下偶发红：本批 156 的远端绿跑 1/20（E2 spread 0.061，`156/remote-green4-1.txt`），之前另有一次 `cutoffRelation 764 > 435`。这是 28b-2 原有断言对负载过敏，建议单开测试稳定性的票。
2. 153 没有做官方 `OsuAutoGenerator` 在重叠物件上「删掉夹在中间的帧并改写按键」（`:321-338`）：本仓的按下 / 抬键 / 采样帧各自独立，判定一侧靠 `withKeyActions` 与 ruleset 合并按住区间，153 的 12 组夹具判定逐字节不变；若以后要让回放帧与官方 AT 回放逐帧一致，这是剩下的差异。
