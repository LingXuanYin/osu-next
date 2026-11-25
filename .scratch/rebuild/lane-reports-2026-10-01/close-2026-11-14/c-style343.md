# 343 命中帧强制样式重算，加上每局第一次 kiai 的卡顿

（本报告由 leader 根据实现方的返回存入。）

## 交付状态

- 分支 `impl/c-style343`，头 `af7a539d4`（并入集成头 `<pruned>`，无冲突）。工作区干净，未推送。
- `npm run check`（`af7a539d4`）：rc 0；svelte-check 0 错误、0 警告；单测 9868 项，9867 过、0 失败、1 跳过（既有）。

## 第 1 处：hoverWatch 在命中帧上读样式（方案 b）

- 标记在 `src/screens/hud/ArgonHud.svelte` 的 `.hud-root` 上：`data-hit-inert={songProgress.interactive ? undefined : ''}`。只在实况标：回放观看时进度条可交互（`pointer-events: auto`）且在根下面，无条件标会让「整棵子树不可点」不成立。回放路径与改前逐条判断一致。
- `tests/343-hit-style-reads.spec.ts`：不变量对所有 `[data-hit-inert]` 根的后代做通用检查，不写死判定线的 DOM。
- 改前（红）：hud-root 子树里 `getComputedStyle` 5415 次，9 次命中（约 602 次/命中）。改后（绿）：0 次。文档其余 11 次不在 hud-root 里（`createArgonCircle`、`acquire`），只做诊断记录。
- 静态核对：`src/screens/hud` 下的 `pointer-events` 全是 `none`；HUD 子元素只有 `GameplayLeaderboard`（`pointer-events: none`）；`SkipOverlay` 挂在 HUD 外。
- hoverWatch 注释：去掉 `span.line` 与判定线 DOM 的描述，并改了文件头第 8、15、18 行里过时的例子。
- 官方：`GlobalCursorDisplay.cs:60,76` 每帧从输入管理器取 `HoveredDrawables`，不读样式。

## 第 2 处：连击计数不读样式

- 弹跳起点改由动画进度算，连击盒子树上 `getComputedStyle` 0 次（改前 transform 读 14 次）。三种情形（连续增、断连、动画中途再增）逐帧采样与改前一致。官方 `ArgonComboCounter.cs:48,54`。
- 等价用例容差 1e-6 → 1e-5。理由：远端实测最大差 5.012e-6，来自 `transform` 矩阵串 6 位有效数字的序列化。

## 第 3 处：kiai 首帧卡顿

- 同一 AudioContext 只合成、解码一次，加载页预热，解码失败不留缓存。官方 `StarFountainSounds.cs:26-32`。
- 验收按原因：边界用本局开始的时刻（游玩在走后再过 1.2 s），不用进 kiai 那一帧，因为 10 次远端运行里有 4 次首发早于进 kiai 那一帧（偏移 −4、−12、−13、−13 ms）。
- 主断言（计数，10/10 满足）：本局开始之前解码 2 次；本局开始之后两局都是 0；整页总数 2。预热余量：到本局开始 1.96–2.71 s，到进 kiai 5.11–5.86 s。
- 辅助（第一局首发前后最长帧间隔，上限 50 ms）：10 次都是 16.7 或 16.8 ms。早先版本的一组五次里出现过一次 33.4 ms（一个 60 Hz 掉帧），本版本 10 次没有再出现，成因未解释。

## 成本（成对，3 轮，无 tracing）

| 对照 | 谱 | 命中帧 JS 均值 改前 → 改后 | 成对差 | 全帧 JS 均值（成对差） |
|---|---|---|---|---|
| 基 `3c871832e`（+成本 spec）→ `af7a539d4` | mania 7K | 4.13 → 3.39 | −0.74（−18%） | 3.59 → 2.97（−0.62） |
| | taiko 密集 | 4.88 → 4.07 | −0.81（−17%） | 3.82 → 3.23（−0.60） |
| 集成头 `<pruned>`（+成本 spec）→ `af7a539d4` | mania 7K | 4.35 → 3.31 | −1.04（−24%） | 3.66 → 2.94（−0.72） |
| | taiko 密集 | 5.07 → 4.07 | −1.00（−20%） | 3.95 → 3.24（−0.71） |

12 对的差全部为负。掉帧占比这一组远端负载高、读数互相矛盾，不作依据。

## 回归

批次 27 个 spec（头 `af7a539d4`）：139 过、2 失败、1 跳过。两个失败（05c 星幕粒子、247-2 加载屏长帧）重跑 `c-style343-rerun-1`、`-rerun-2` 各 11 过。268 按票 338 排除（集成头上同样红）。

## 未定和旁支

- 05c 星幕粒子用例 8 次里 2 次读到空串，猜是粒子在读样式前被回收（没验证），不属于 343，没动。
- 247-2 5 次里 1 次超阈，同时段远端负载高，猜是负载，没有对照。
- 回放观看的命中帧样式读取和成本没有覆盖（标记在回放里是关的）。
- 342 落地时，标记根下不能有 `pointer-events: auto` 的元素（画布要是 `none`）。
- 命中帧还有 11 次 `getComputedStyle` 在 hud-root 之外（`createArgonCircle` / `acquire`），342 合入后要再看。
