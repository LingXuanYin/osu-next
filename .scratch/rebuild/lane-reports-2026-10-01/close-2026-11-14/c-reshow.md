# c-reshow（177）实现报告：选歌页挂起一整局后重新露面的成本

分支 `impl/c-reshow`。改了产品代码：`src/screens/SongSelect.svelte`、`src/screens/background/parallaxDriver.ts`、`src/screens/background/BackgroundImageLayer.svelte`。新 spec `tests/177-songselect-reshow.spec.ts`，改了 `tests/129-songselect-stack.spec.ts`、`tests/120-songselect-ux.spec.ts` 的断言写法。诊断用的 spec 只放在临时分支（`tmp/c-reshow-diag` / `-candB` / `-candC` / `-candD` / `-red` / `-nodelay`），不并入，副本在 `c-reshow/diag/177-diag.spec.ts.txt`。

## 结论

1. **露面那一帧的成本不是 GPU 光栅，是主线程**：原代码在露面那一帧的 rAF 里同时撤掉 `inert`、`visibility: hidden`（`.is-concealed`）与 `pointer-events: none`（`.is-exiting`）。这三个都是继承属性，所以要把整棵选歌页（约 530 个元素）的样式重算一遍，并把整页重画一遍。这一帧里共享 logo 的 `geometry()`（`SongSelect.svelte` 露面 rAF 里量 `getBoundingClientRect`）还会把这次重算强制提前。
   - 远端 trace，改前 `d1`（`c-reshow/diag/d1/*-trace-*.json`）：露面那一帧主线程任务 44–53 ms，其中 `UpdateLayoutTree` 13.7–31.9 ms（527–550 个元素），`Paint` 19.3–24.6 ms，绘制按节点排第一的是 `#document`。
   - 光栅在合成线程上（25–66 ms，不挡主线程）。
   - 暖启动没有着色器编译。冷启动另有 4 个着色器程序编译（约 250–279 ms），落在露面之后第 3–5 帧。这是 142（c-raster）已经定性的「冷浏览器第一次用到的着色器编译」，见「范围外」。
2. **单独隔离（`b4`）**：只撤 `pointer-events` 就要重算约 400 个元素。所以单把 `inert` 换成挡板（候选 B，`b1`）不够：露面那一帧仍有 477–505 个元素、23–39 ms。
3. **挂起期间也有持续成本**（改前 `s3`）：13 条三角纹 CSS 动画（`Triangles.svelte` 的 `tri-rise`）一直在跑。游玩 2 s 里选歌页子树有 1586 次 `Animation` 样式失效，这些动画也不受 `visibility: hidden` 影响。

## 改法（SongSelect.svelte 挂起 / 恢复一节的 177 注释）

挂起 / 恢复拆成三步，每一步只碰需要的东西。

- **挂起时**：设 `receding`，带出 `.is-exiting` 收起动画、`aria-hidden` 与焦点挡板；设 `unhittable`（`pointer-events: none`）；开始淡出。
  - 焦点挡板的做法：挂起那一刻焦点在本屏里就移走；之后焦点再进来（Tab、本屏代码去聚焦搜索框）就送回原处，或者直接移走。
  - 根节点不再挂 `inert`，做法与 139 修 `Results.svelte` 相同。
- **淡出走完时**：设 `dormant`。
  - 子树里还在跑的动画用 `getAnimations({subtree:true})` 逐个 `pause()`，不改类名，所以不产生样式失效。
  - 背景从视差驱动上摘下（`parallaxDriver.ts` 的 action 可以 `update(false)`）。
  - 根节点设 `visibility: hidden`。
- **恢复时**：
  - 下一帧「醒来」：撤 `dormant` 与 `unhittable`，动画 `play()`，背景挂回视差。这时根节点仍是不透明度 0，两个继承属性带来的整树重算与重绘都落在这一帧。
  - 再下一帧「露面」：撤 `receding`，开始淡入。

挡指针为什么没照 leader 的建议放全屏透明挡板：选歌页在 DOM 里排在过渡屏、游玩、结算页之上（`App.svelte:1821-1825`），在它上面放全屏挡板会挡住当前正在用的屏。所以保留了 `pointer-events`，只把撤掉它的时刻挪到「醒来」那一帧。

结算页路径第二局找不到开局按钮，原因已核实（不是推断）：变体 `ni+np+nc+wc` 在失败现场的快照里，搜索框是 `[active]`，值为 `"xz"`，0 个结果。也就是说，去掉 `inert` 之后焦点留在了搜索框里，游玩时按的 Z / X 被打进了搜索框。焦点挡板就是为这个加的。

## 前后对照（远端，`--repeat-each` 每次是新浏览器；冷 = 第一次往返，暖 = 同一浏览器第二次）

**露面那一帧**，trace 的帧表：

| | 改前 d1 | 候选 B b1（只去 inert） | 改后 d6（= 66b90bab） |
| --- | --- | --- | --- |
| 元素数 | 527–550 | 477–505 | 46–72 |
| 主线程任务 | 43.7–53.2 ms | 23.7–38.6 ms | 11.5–16.9 ms |
| UpdateLayoutTree | 13.7–31.9 ms | 11.9–19.7 ms | 2.6–3.6 ms |
| Paint | 19.3–24.6 ms | 7.7–10.1 ms | 1.6–4.0 ms |

- 改后的整树重算（509–511 个元素，26 ms）落在露面之前那一帧（`d6/loader-dpr2-trace` 里 @−38 ms 那一帧）。那时选歌页的不透明度还是 0。
- 每一格的出处：`c-reshow/diag/<轮次>/<路径>-dpr<1|2>-trace-base-0.json` 的 `frames`。

**177 spec 的 `UpdateLayoutTree` 元素数**（露面那一帧 rAF 起点到 mark 后 40 ms）：

| 轮次 | 代码 | 读数 | 结果 |
| --- | --- | --- | --- |
| `runs/red2` | 旧代码 | 505、480 | 红 |
| `runs/green2` | 改后 | 过渡屏 44 / 51，结算页 44 / 53 | 绿 |
| `runs/nd-spec` | 去掉延后的实验 | 44 / 51、67 / 79 | 绿 |

**露面后第一个帧间隔**（远端 `--repeat-each` 每次新浏览器）：
- green2 / nd-spec / 最终回归里，冷暖两条路径都是 16.6–33.4 ms。
- `d6` 的 plain 读数里有一次冷启动过渡屏 dpr1 读到 50 ms。同一条的 trace 档读到 33.4 ms，露面那一帧主线程只有 16.9 ms，所以那一次的 50 ms 不是露面那一帧本身的成本。

**挂起期间**（一局游玩里录 2 s，`diag/s3`（改前）与 `diag/d6`（改后）的 `suspended-*.json`，A = 产品，B = 把选歌页 `display: none` 的基线）：

| | 改前 s3 | 改后 d6 |
| --- | --- | --- |
| 子树里在跑的动画 | 13 | 0 |
| 选歌页子树样式失效 | 1586 / 2 s | 0 |
| 选歌页子树 Paint | 0 | 0 |
| 帧间隔 p50 / p95（A 与 B） | 16.7 / 16.7–16.8 | 16.7 / 16.7–16.8，与 B 相同 |

- 冷暖都量了，帧耗时没有回退。129 的「挂起不拖慢游玩」p95 用例同样是绿的。
- A 与 B 的主线程忙碌差（约 0.5 s / 2 s）是测量顺序的产物：
  - r0 的 A 排在一局开头，HUD 血条的整页绘制还在进行，A 共 475–537 次 Paint，B 只有 256 次。
  - r1 的 A 排在 B 之后，B 切 `display: none` 会让 CSS 动画重启。
  - 两者都不在选歌页子树里。

## 129 的淡入延后：保留

去掉延后的实验分支是 `tmp/c-reshow-nodelay`（`<pruned>`），改动是 `App.svelte` `selectCovered = false`，见 `c-reshow/nodelay-experiment.patch.txt`。

- 121 F-08（`121-ux-play-around.spec.ts:157`）远端 ×10 仍然全绿，起步 −24…+8 ms（`runs/nd-f08`）。
- 但结算页淡出的前 8 个取样帧里：
  - 保留延后时（`runs/keep-f08`，66b90bab）：结算页的帧有 7–8 个，帧间隔最大 22–32 ms；
  - 去掉延后时：结算页的帧只有 4–5 个，紧接着一次 308–410 ms 的停顿，×10 每次都有。
- 也就是说，露面那一帧已经便宜了，但醒来 / 露面与结算页 100 ms 淡出叠在一起时，冷浏览器的着色器编译与醒来之后的合成 / 光栅仍会落进结算页淡出里。所以保留延后：比官方晚 100 ms 加两帧（原来加一帧，多出的一帧是「醒来」）。
- 保留延后时，这次停顿落在选歌页淡入的第 3–5 帧（green2 冷启动过渡屏读到 300 ms 一帧）。这一笔归 142 的冷启动着色器编译。

## 测试与验收

- **先红后绿**：177 spec 的三条用例在旧代码上 3/3 红（`runs/red2`：在跑的动画 13 条；元素数 505 / 480），改后 3/3 绿（`runs/green2`）。
- **129 / 120 的断言改写**：「`inert`」换成它要证明的结果。
  - 129：脚本聚焦搜索框不生效，并且 `aria-hidden='true'`。
  - 120 B-04：根节点 `pointer-events: none` 并且 `aria-hidden='true'`。
- **最终回归**（并入 `99b90266` 之后的 `6dca1e65`，远端，25 个 spec 文件，外加 121 F-08 ×10）：见下面「回归」。
- **本机**：`node tools/local/e2e.mjs c-reshow 42941 --gpu tests/177-songselect-reshow.spec.ts tests/129-songselect-stack.spec.ts`，6 passed（`c-reshow/local-e2e-177-129.txt`）。
- **`npm run check`**：并入 `99b90266` 后 9774 / 9774，并入 `fc2573b4` 后 9781 / 9781，都退出 0（`c-reshow/check-tail.txt`、`c-reshow/check-tail-merged-8188e322.txt`）；本机 177 + 129 在并入 `fc2573b4` 后再跑一次 6 passed。
- **impeccable detect**：`SongSelect.svelte`、`BackgroundImageLayer.svelte` 两份文件结果为 `[]`。
- **视觉三轮**：见下面「截图」。

## 回归

远端，`runs/final-*.summary.txt` 与同名 `.json`：

| 段 | 提交 | spec 文件 | 结果 |
| --- | --- | --- | --- |
| reg-a | `6dca1e65` | 129、120、121、177、139、16b-loader-flow、16b-loader-audio、48a | 61 passed，1 failed（120 B-05，见下） |
| reg-b | `6dca1e65` | 49m、43y、43s、43m-c、05e、50h、135、99-results-background | 67 passed |
| reg-c | `6dca1e65` | 73、43q、154、results-screen、16d-restart-loader、48m、43d、43m-songselect-keyboard-traversal、43v | 115 passed |
| F-08 ×10 | `<pruned>` | `121-ux-play-around.spec.ts:158`（并入后 F-08 从 :157 挪到 :158） | 10 passed；起步 −1.7…+10.8 ms，前 8 帧里结算页的帧 6–8 个，最大帧间隔 23–37 ms |
| B-05 ×10 | `<pruned>` | `120-songselect-ux.spec.ts:412` | 10 passed |

- **reg-a 里 B-05 的那一次红是 spec 的采样竞争，与本票无关**（`runs/final-reg-a-B05-to-ranking.json`）。
  - 详情内容的退场动画在那一次是存在的（300 ms、关键帧正确），它被采到的那一帧的 `t` 是 −0.4 ms。
  - `mark` 取 pointerdown 的 `e.timeStamp`（`tests/120-songselect-ux.spec.ts:69`），采样时刻取 rAF 的帧时刻（`:78`）。输入在帧起点之后到达、在同一帧里处理时，带着动画的那一帧的 `t` 会小于 `mark`，被 `:433` 的 `r.t > mark` 滤掉。
  - 这条用例不经过挂起 / 恢复。同一提交 ×10 全绿。
- reg-a 里 177 的读数：
  - 挂起期间：在跑的动画 0，选歌页子树 Paint 0、样式失效 0。
  - 露面元素数：过渡屏 44 / 48，结算页 45 / 55。
  - 露面后第一个帧间隔：16.6–16.8 ms。
- **129「挂起不拖慢游玩」**：p95 16.8 对 16.7。`suspendedMax` 是 83 ms，改前（129 / 139 / 186 的回归）是 50–67 ms。
  - 这是 480 帧里的单帧最大值，用例自己切 `display: none` 也会让 CSS 动画重建。
  - p95 没有差别，这里只是如实记下。

## 截图

截图用临时 spec `c-reshow/shots/177-shot-tmp.spec.ts.txt`。露面那一刻把选歌页子树里所有动画一起暂停（根节点淡入、楔形 / 筛选栏 / 页脚进场、三角纹），再按同一个偏移逐个定格，在 0 / 50 / 100 ms 与走完后截图。

- 改前：`99b90266`，`shots/before-dpr1`。
- 改后：`shots/after-dpr1`、`shots/after-dpr2`。
- 两条路径都截了：过渡屏 Esc、结算页 Esc。

三轮看图：

1. **第一轮**：只定格根节点。t0 全透明，t100 已基本不透明，但进场动画在 120 ms 的等待里自己走完了，看不到楔形滑入。所以改成整棵子树一起定格。
2. **第二轮**：整棵子树一起定格。
   - t50：左列从左侧滑入、筛选栏从右侧滑入、页脚按钮还在下方。
   - t100 / t200：逐步归位。
   - 走完：与挂起前的 `*-pre` 一致。
   - 结算页路径 t50 时，筛选栏后面的卡片透出来，是因为筛选栏背景本身还在淡入，入场时的层次也是这样。
3. **第三轮**：同一偏移下，改前与改后在两条路径上的画面没有差别；DPR 2 画面正常。

- 根节点不透明度（`report.json`）改前改后都是：t50 0.598、t100 0.868、t200 0.996。这与 OutQuint 300 ms 的闭式一致。
- 结算页路径回来后搜索框为空。

画面上唯一的变化是淡入起点晚了一帧（多出的那一帧是「醒来」）。

## 范围外

- **冷浏览器的着色器编译**：落在露面后第 3–5 帧，约 250–300 ms（`diag/d1` 冷启动 `progs 4 compileMs 250.7`）。这是 142 c-raster 的结论，不在本票改动之内。它也是去不掉 129 淡入延后的剩余原因。
- **结算页 `onfinish` 那一帧移除 DOM 约 13 ms**（`Results.svelte`）。还没拆。
- **结算页路径醒来之后第 3–5 帧的合成 / 光栅空档**：33–100 ms，主线程上是 `(program)`。
- **三角纹 `tri-rise` 不是合成器动画**（`src/shell/Triangles.svelte:174`）：选歌页在场时一直产生 `Animation | I.shape` 样式失效（`diag/d1` 暖启动露面 trace 窗口里 82 次）。
- **120 B-05 的采样竞争**（`tests/120-songselect-ux.spec.ts:69`、`:78`、`:433`）：pointerdown 的 `e.timeStamp` 与 rAF 帧时刻混着比较，带着退场动画的那一帧可能落在 `mark` 之前被滤掉，偶发红。比较时应改用同一个时钟，或者把 `mark` 所在的那一帧也算进去。
- **121 C-02 之后多出的约 40 ms**：这一笔在按 Esc 那一帧，也就是结算页淡出起步那一帧。它比选歌页的醒来 / 露面早 100 ms 以上，所以不是本票的露面重算。来源没有拆开。
