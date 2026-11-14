# c-ins3 段报告（47i → 47n → 53）

分支 `impl/c-ins3`，基于集成分支 `9bfaa0bb`。证据目录 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-ins3/`。

## 47i：测试注释 / 悬停模型 / 规则表停在旧状态

### 核对（brief 的说法与当前代码）

- 43i 钩子：`tests/43i-songselect-mod-star-rating.spec.ts:390` 的注释说钩子在 `SongSelect.svelte`。实际读取点 `src/shell/beatmapDifficultyCache.ts:43`（`calculateStarRatingForDisplay`，每次调用时读 `globalThis.__ow43iCalculateStarRating`）。成立。
- 悬停模型：`SongSelect.svelte` 里已没有 `.ss-row:hover` 规则；悬停是 `src/screens/PanelLayers.svelte` 的 `.pl-hover`：`mix-blend-mode: plus-lighter`（共用规则）、`background: hsl(210 95% 62% / 0.1)`、`:global(.ss-row:hover) > .pl-hover { opacity: 1 }`。成立。
  - 补充核对：难度面板行的底现在是不透明的（43q，`.ss-row` 的 `background: var(--ss-diff-gradient), var(--ss-row-base)`；`.ss-row.active` 把 16% 淡染排在背景简写最上层），悬停层是行的子元素、加色盖在这整个底之上。所以顺序是「渐变 ← 选中淡染 ← 悬停加色」，旧模型是「渐变 ← 悬停 ← 选中淡染」，顺序也反了。
- C24：`43p-evidence/official-rules.md:84` 只写「不做 … 无承接方（N8）」，`:130` N8 行已写另开 43r，43r 票面 Status 为 done。成立。

### 改动

- `src/screens/songSelectRowContrast.test.mts`
  - 删掉 `--surface-hover` 白色叠层模型。悬停层的混合模式、颜色、alpha、悬停时的不透明度都从 `PanelLayers.svelte` 的 `<style>` 里读（`ruleDeclaration()`：选择器列表里含目标选择器、且声明了该属性的规则，必须恰好一条，否则红）。
  - 合成：`plusLighter()` 在 sRGB 编码值上逐通道 `min(1, 底 + 悬停色 × alpha)`（底不透明，预乘公式里 αb = 1）。
  - 混合模式不再是 plus-lighter，在模块加载时红，提醒来改合成函数。
  - 状态由 3 个增为 4 个：idle / hover / active / active+hover（旧模型里「悬停」只在选中时出现；现在悬停盖在任何行上，单独悬停是真实状态）。门槛 4.5:1 不变。
  - 头注释重写，并写明没有建模的层：选中层 `.pl-selection`、键盘光标层 `.ss-row::after`、激活闪光 `.pl-flash`、三角纹 `.ss-row-tri`。
  - `parseHsl` 拆成 `parseHslAlpha`（带 alpha）与不透明专用的 `parseHsl`；`parseCssColour` 的 hsl 分支现在带上 alpha（原先把 alpha 丢成 1）。
- `tests/43i-songselect-mod-star-rating.spec.ts:390` 注释改指向 `src/shell/beatmapDifficultyCache.ts` 的 `calculateStarRatingForDisplay`。
- `43p-evidence/official-rules.md` C24 行末追加一句，指向 N8 / 43r（已完成），原结论没动。
- `src/designTokenUsage.test.mts:369` 一处注释（范围外一行）：它说 `--surface-hover`「`songSelectRowContrast.test.mts` 读它」，改后不再成立，同步改了这句话。

### 结果：真实模型下没有星级、状态跌破 4.5:1

`node --test` 读数（星级 0–10 步进 0.1 + 12，最浓处 t = 0）：

| 状态 | 标题 `--text-primary` 最低 | 副行 `--text-secondary` 最低 |
| --- | --- | --- |
| idle | 10.413 @ 6.7★ | 7.144 @ 6.7★ |
| hover | 8.284 @ 4.2★ | 5.683 @ 4.2★ |
| active | 9.096 @ 0.1★ | 6.240 @ 0.1★ |
| active+hover | 7.248 @ 4.2★ | 4.972 @ 4.2★ |

最紧的是 active+hover 的副行 4.972:1，余量 0.47。

### 人为缺陷（证明新判据读产品源码、且仍能抓真问题）

临时改 `PanelLayers.svelte`，跑完 `git checkout` 还原（脚本 `.tmp/c-ins3-sh/mut47i.sh`，输出 `c-ins3/47i/mut-*.txt`，`baseline.txt` 是未变异读数）：

| 变异 | 结果 |
| --- | --- |
| M1 悬停 alpha 0.1 → 0.2 | 读到新值：hover 副行 4.461、active+hover 副行 3.914，两条红 |
| M2 悬停色换成 45% 白 | hover / active+hover 的标题与副行共 4 条红（最低 1.279:1） |
| M3 共用规则 plus-lighter → normal | 模块加载时红，消息点名要改 `plusLighter()` |
| M4 悬停 opacity 1 → 0.5 | 数值随之变（hover 副行 6.411、active+hover 副行 5.599），不红（仍 ≥ 4.5） |

### 范围外发现

- `--surface-hover` 现在没有任何消费者：令牌还声明在 `src/app.css:1162` 与 `design/_tokens.css`（两份由 `designTokensSync` 锁一致），`app.css:1155` 的注释还写「消费点是 `SongSelect.svelte` 的 6 处 `var(--surface-hover)`」。这是产品 CSS，按 brief 不动；建议开一张清理票（删令牌与两份声明，或改注释）。
- `tests/43e-songselect-active-contrast.spec.ts:162`、`:178` 的注释还写 `.ss-row:hover`、「选中态的背景盖过悬停层」；而且它的仪器只读 computed style，看不见 `.pl-hover`，所以那条「选中 + 悬停」的浏览器读数没有包含悬停加色（全状态扫描现在由本单测负责）。
- 选中层 `.pl-selection`（面板右侧 80%，星级色 0 → 0.5 的加色渐变，`PanelLayers.svelte` 的 `.pl-selection` / `.pl-pulse` 规则；官方 `Panel.cs:277-284`）与键盘光标层 `.ss-row::after` 也盖在文字之上，本单测没有建模；它们是否让对比度跌破 4.5:1 没有人量过。brief 要求「确认缺了就另开 needs-triage 票」：缺了（模型里没有这两层），建议 leader 开票。
  - 粗估（一次性脚本，输出 `c-ins3/47i/scratch-selection-layer.txt`，不入库）：把选中层当成星级色、alpha = a 的加色叠上去，active 行副行最低 4.678（a = 0.1）/ 3.525（a = 0.2）/ 1.649（a = 0.5，渐变右端）；active+hover 副行 3.743（a = 0.1）/ 2.851（a = 0.2）。标题在 a = 0.2 时 active 5.139、active+hover 4.156。渐变是 0（面板宽 20% 处）→ 0.5（右端）线性，盒子不透明度 0.4–1，所以文字落在面板 40% 附近时 a 约 0.05–0.125：贴着门槛，不能不量就放过。这是上界粗估（没算盒子不透明度与文字的真实位置），要看真实像素（43m TR21b 量键盘层的做法）。


## 47n：回放失败扫频（低通 / 音高）排法偶发偏差，27-2 :353 间歇红

**处置：停下等裁定。** 容差按 brief 放宽到 K = 3 个量子并提交，但重复跑里出现了超过 3 个量子的读数，brief 规定此时不再放宽、把现场交回、另开 needs-triage 的票。验收第 1 条（本机 ×20 全绿）没有达成。

### 核对

- 票面行号都成立：`gameplayFailSequence.ts:288-297`（每帧 cancel + setValueAtTime + 逐点 linearRamp，`REPLAY_LOWPASS_CURVE_SAMPLES` = 128、容差 2 Hz）、`AudioClock.ts:730-732`、`Gameplay.svelte:2216-2230` 起的 `lowpassFollow`。用例原来在 `tests/27-2-replay-fail.spec.ts:353`，容差 = 斜率 × 1 个量子 + 2 Hz。
- Chromium 源码出处我自己拉了 149.0.7827.55 的 `audio_param_handler.cc`（raw.githubusercontent 镜像，2313 行）逐条核对。票面引的 :1302-1308、:1983-2004 在这个 tag 上落在 `ValuesForFrameRangeImpl` 的「无事件返回默认值」与 `ProcessSetTarget` 的收敛填充 / SSE 展开上，和票面描述的机制相邻但不是同一处（可能是别的版本的行号），所以用例注释里写的是我在这个 tag 上核过的行号：`Value()` :299-318（主线程读到的是上一个量子存下的 `IntrinsicValue`）、`ValuesForFrameRange` :1279-1284（`AutoTryLock` 失败整段填 `default_value`，而 `default_value` 就是 `IntrinsicValue()`，:347、:422）、`ClampNewEventsToCurrentTime` :1567-1584（起点在过去的新事件挪到当前量子）。三个效应各至多一个量子，所以 K ≤ 3 的推导成立。

### 改动（`tests/27-2-replay-fail.spec.ts`，没动产品）

- 容差 = 斜率 × K 个量子 + 2 Hz，`REPLAY_LOWPASS_QUANTA = 3`，用例上方注释写明 K 的来由与 Chromium 出处。
- 新增 annotation：`worst-quanta`（每次运行最坏偏差折合成几个量子，`--repeat-each` 时逐次读 JSON）、`worst-at`（最坏读数的下标、前后 ctx 台阶、超过 1 / 2 / 3 个量子的样本数）。`reading` 里同写。
- 超过 K 时断言消息附最坏读数前后各 3 个样本（ctx 时刻、低通、播放速率、基准速率）。对数斜率、末读数断言不动。

### 重复跑结果（证据 `c-ins3/47n/`）

| 环境 | 次数 | 红 | 红的最坏量子数 | 过的最坏量子数 |
| --- | --- | --- | --- | --- |
| 本机 `--gpu`（D3D11） | 20 | 1 | 4.73 | 0.76–0.85，一次 2.07 |
| 远端（RTX 4090 D，Linux） | 20 | 2 | 3.75、4.69 | 0.75–0.88，两次 1.36 |
| 远端（加了 worst-at 之后的提交） | 20 | 3 | 4.78、3.81、4.70 | 0.75–0.88，一次 2.84、一次 1.86 |

红的 6 次现场（`c-ins3/47n/over-k-offsets.txt`）有一个很整齐的形状：最坏读数都是第一个样本，带 worst-at 的那批里 3 次红，超过 3 个量子的样本各有 124、81、87 个（占整段约 360–380 个样本的前四分之一到三分之一），低通**总是比播放速率超前**，折成时间是 11.4 ms（3.9 个量子）或 14.2 ms（4.9 个量子），在 4 与 5 个整量子上。没红的运行最坏读数集中在 0.75–0.88 个量子（读数本身晚一个量子），偶有 1.4–2.8。也就是说不是一个量子上的抖动，而是一段持续约 1/3 扫频时长的、4–5 个量子的相位差，在大约 10% 的运行里出现。

**推断（没有验证）**：低通曲线与音高斜坡的锚点没有对上，差 4–5 个量子（≈ 一次 `AudioContext.currentTime` 台阶 8.7 ms 加一两个量子）。`startReplaySweep` 的注释里 09b 已经记过同类问题（锚点之间音频时钟走过一次回调，实测 8.71 ms，低通从此一直超前 r₀·Δ/D 的乘数），这里的现象和量级相同，可能是那个修复没有覆盖的另一条时序路径。这是产品侧排程的问题，不是用例容差的问题，改产品在本票范围外。

### 先红（拔线）

用同一份用例（df358e4c）对三个只改一处产品代码的临时提交各跑远端 ×3，全红，最坏量子数远大于 3：

| 变异 | 最坏量子数 |
| --- | --- |
| 低通按 m² 而不是 m³（`outCubic(q)` → `1 − (1 − q)²`） | 4055–4345 |
| 低通不按「输出延迟 + 用户偏移」对齐时间基（`contextTimeAtReading` → `contextTimeAtTrackTime`） | 11.05–11.12 |
| 低通固定在起点（`hz = startHz`） | 1.08×10⁷–2.6×10⁷ |

注意第二条：时间基变异读到 11 个量子，正常运行里最坏的超限读数是 4.78，两者差 2.3 倍。若 leader 决定把 K 抬到 5，可以让本机和远端的这 6 次红都过、这条变异仍然红；但 brief 明确不让继续放宽，我没有改，只把这个数据放在这里供裁定。

### 建议

1. 另开 needs-triage 票（产品侧）：回放失败扫频里低通相对音高斜坡偶发超前 11–14 ms（4–5 个渲染量子），证据在 `c-ins3/47n/`，复现率约 10%（60 次里 6 次，本机与远端都有）。
2. 47n 这张票：K = 3 的改动可以保留（把「正常运行」的 0.75–2.84 个量子都盖住了），但验收第 1 条要等上一条产品票处理之后才能达成；或者 leader 裁定把 K 放宽到 5 并写明这条红是已知的产品问题。

## 53：05f 主菜单按钮的逐帧时序断言在远端门禁多数红（U6、U7、U14）

**处置：做了。** 只改 `tests/05f-main-menu-fill-shadow.spec.ts`（U5、U6、U7、U14 与它们共用的两个辅助函数），没动产品。

### 核对（brief 的说法与当前代码）

- U14（旧 `:545`）以 keydown 时刻为 0 点、用回调里的 `performance.now()` 计时：成立。过渡起点比 keydown 晚多少是这次新记的：本机 `--gpu` 无负载 ×10 是 32–51 ms（1.0–1.6 帧，帧间隔约 31 ms），远端 ×5 是 13–25 ms（0.8–1.5 帧，帧间隔 16.7 ms）。旧用例远端读数的 0.967 / 0.933 / 0.900 阶梯（`1 − k/30`）和这个滞后吻合：keydown 到过渡起步之间隔着一到两帧，把它当作淡出的一部分，整条曲线就晚了一截。brief 说的「比 keydown 晚约 50 ms」在本机成立，远端这次读到的更小（远端这次帧间隔 16.7 ms，旧日志是 20–21 ms，远端当时的负载不同，见下面的限制）。
- U6 的写死帧长（旧 `:39-41` 的 `FRAME_MS = 1000 / 60`、`LAG_MS = 2 * FRAME_MS`）：成立，U5 也用同一个 `widthTolerance`，一并改了。进一步查出旧容差的另一个缺陷：它只比较「此刻」与「落后整整两帧」两个端点的期望值，OutElastic 在峰谷附近两个端点可以恰好接近、中间某个落后量的差已经很大——旧日志里远端 U6 在 t = 88 ms 读到 132.1 对官方 139.6，端点差只有 4 px。所以容差改成「落后 0 到窗口之间所有取值上的最大差」。
- U7（旧 `:376`）中段采样只来自一次展开加一次收起：成立（旧远端读数 2 个）。

### 改动

- **U14**：每帧在 rAF 回调里同时读计算样式的不透明度和该元素上 opacity 的 `CSSTransition.currentTime`，期望值 = 1 − currentTime / 500，容差只留取整余量 0.01（同一帧、同一条文档时间线，没有读数落后）。另断言过渡参数是 500 ms、linear、无延迟（官方 `FadeOut(500)`，`MainMenuButton.cs:337`）；过渡起点相对 keydown 的滞后记进 annotation `u14-fade-start-lag`，界限 5 帧（按本次实测帧长换算；实测 1.0–1.6 帧）；中段（50–450 ms）采样 ≥ 3 作仪器自检。
- **U5 / U6**：去掉写死的 60 Hz。帧间隔用本次运行相邻采样时间差的中位数（`medianFrameMs`，同 U14 原有的取法），读数落后窗口 = 本帧自己的间隔 + 中位帧长（`readingLagMs`）。U6 留 annotation `u6-reading`（偏差 / 容差最坏比值）。U5 的「能分开 OutElastic 与 OutQuad 的采样 ≥ 3」不够时再录一轮（上限 4 轮，annotation `u5-reading`）。
- **U7**：中段采样 < 3 时重复「展开、收起」，上限 5 轮（annotation `u7-reading`）；每帧的公式断言（≤ 0.02）每一轮都照做。
- 所有曲线常数不变（OutElastic 500、线性 500、标签透明度公式 `(w / 160 − 0.5) / 0.3`）。文件里不再有 `1000 / 60`。

### 先红后绿（证据 `c-ins3/53/`）

旧用例（128be3ab）远端 ×5：U5 5/5、**U6 2/5、U7 3/5、U14 0/5**，红法与票面一致（U6「离开 t=84 ms 宽度 130.8，官方 136.6」、U7「中间透明度采样不够」、U14「收起 t=99 ms：不透明度 0.900，线性 500 ms 应为 0.802」）。新用例（a308bc08）远端 ×5：U5、U6、U7、U14 **各 5/5**。

两个拔线（只改一处产品代码的临时提交，远端 ×3，用例是新版）：

| 变异 | 结果 |
| --- | --- |
| 收起淡出 500 ms → 300 ms（`MainMenuButton.svelte` 的 opacity 过渡） | U14 0/3 红（过渡参数断言：应是 500 ms、linear、无延迟）；U5、U6、U7 照过 |
| 悬停 / 离开宽度缓动 OutElastic → OutQuad（`resizeTo`） | U5 0/3 红（t = 54 ms 宽度 175.0，官方 264.2）、U6 0/3 红（离开 t = 52 ms 宽度 227.2，官方 138.3）；U7、U14 照过 |

### 本机 `--gpu`（D3D11；本机 rAF ≈ 32 Hz，RDP 会话属性）

- 无负载 ×10（U5 :327、U6 :385、U7 :416、U14 :593）：**40/40 过**。帧间隔中位数 30.6–33.9 ms；U6 偏差 / 容差最坏 0.71–0.95；U5 可分辨采样 9–10；U7 一轮到三轮之内凑够（1–2 轮，中段采样 3–5）；U14 起点滞后 32–51 ms。
- 02k 段 B 负载配方（16 个忙等进程）×10：40/40 过，见下一小节。

### 限制

- 远端这次读到的帧间隔是 16.7 ms，旧日志是 20–21 ms，所以远端 ×5 的通过证明的是「新用例在 16.7 ms 帧下稳」；21 ms 帧下的行为靠本机 31 ms 帧的 ×10（两倍以上的帧长）与容差随帧长缩放的设计覆盖，没有在 21 ms 的远端条件下实测。
- U6 的最坏比值在本机 31 ms 帧下到过 0.95，余量不大；这个比值是落后窗口（本帧间隔 + 中位帧长）扣掉之后的读数，窗口取的是上界，负载下个别长帧会让窗口更宽、容差更松，所以偏差只会在窗口之外才红。

### 负载（02k 段 B 配方：16 个忙等进程）×10

忙等进程在 e2e 拿到浏览器锁之后才起（`loadrun.tmp.mjs`，忙等写法取自 02k 段 B 的 `burn-ctl`，每个子进程只做 `Math.sqrt` 忙等），e2e 一退出就按 PID 杀掉（16 个 PID 在 `local-load16-x10.txt` 里，收尾核过全部不在）。

- **40/40 过**（7.8 分钟）。帧间隔中位数 U5 34–43 ms、U6 30–35 ms、U14 约 62 ms（U14 的过渡起点滞后 28–55 ms，折合 0.45–0.88 帧）。
- U5：每轮可分辨采样 5–8（够 ≥ 3，一轮）；U7：2–3 轮凑够，中段采样 3–4（无负载时 1–2 轮）。这两条的「凑够再判」机制在负载下确实被用上了。
- U6 偏差 / 容差最坏比值 0.76–0.96：比无负载（0.71–0.95）略紧、没有越线；负载下最坏点贴着容差的 0.96，是这次改动之后余量最小的一处。若以后在更重的负载下见红，先看这一条的 `u6-reading` annotation。

## 门禁与受影响面

- `npm run check` 退出 0（合并集成分支 39653798 之后的 2b9ebcee，单测 9199/9199），末尾 20 行在 `c-ins3/check-tail.txt`。
- 本段只改了测试文件与文档，没有改 `src/` 下的产品代码；没有 `.svelte` / CSS 改动，所以没有跑 impeccable、也没有截图（没有用户可见的改动）。
- 受影响面：
  - 47i：`src/screens/songSelectRowContrast.test.mts`（单测，已随 check 跑过）；`src/designTokenUsage.test.mts` 只改了一句注释；`tests/43i-songselect-mod-star-rating.spec.ts` 只改了一句注释（行为不变，没有单独跑）；`43p-evidence/official-rules.md` 文档。
  - 47n：只有 `tests/27-2-replay-fail.spec.ts` 的那一条用例（`:370` 起）；同文件其余用例没动。
  - 53：只有 `tests/05f-main-menu-fill-shadow.spec.ts` 的 U5、U6、U7、U14 与顶部的 `widthTolerance` / `medianFrameMs` / `readingLagMs`（`FRAME_MS`、`LAG_MS` 删除，文件内私有常量，没有别处引用）。同文件其余用例（U1–U4、U8–U13、U15–U17）没动，也没有重跑。

## 范围外发现汇总

1. **产品侧（建议 leader 开 needs-triage 票）**：回放失败扫频里低通相对音高斜坡偶发超前 11–14 ms（4–5 个渲染量子），约 10% 的运行出现，持续约扫频前三分之一，本机与远端都有。证据 `c-ins3/47n/over-k-offsets.txt`、`remote-base20b.txt`；相关代码 `src/screens/gameplayFailSequence.ts:240-243`（`startReplaySweep`）、`:288-297`（`applyReplayLowpassWallCurve`）、`src/screens/Gameplay.svelte:2246-2261`（`lowpassFollow` 取 `gameNowMs` 的那一步）。官方依据：`ReplayFailIndicator.cs:137、:140`（两条补间读同一个游戏时钟）。
2. 47i 一节末尾三条：`--surface-hover` 令牌无消费者（`src/app.css:1155-1162`）；43e 浏览器用例的注释与仪器看不见 `.pl-hover`（`tests/43e-songselect-active-contrast.spec.ts:162、:178`）；选中层与键盘光标层没进对比度模型（需要 needs-triage 票，粗估见 47i 一节）。
