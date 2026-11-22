# c-viz305：logo 频谱环画布容纳最大绘制振幅（305）

分支 `impl/c-viz305`，基于集成分支 `90918ce9e`。提交（自下而上）：

- `60e46a99d` 305 红：尖端判据 e2e（`tests/305-logo-visualiser-amplitude-clip.spec.ts`）与谱分析单测三条（方波 4/π、直流满幅 2、随机 ±1 上界 2）。这一版的 e2e 用假时钟导航，跑不通（见「先红 / 绿」）。
- `25468572b` 305 绿：`LOGO_MAX_DRAW_AMPLITUDE = 1.3` 与 `LOGO_CANVAS_EXTENT`，主菜单与启动预编两处改用；单测「画布半宽 = 球半径 + 最大绘制振幅的条长」。
- `0cbf4912d` 并入集成分支 `164036d58`。并入的改动只有票面文件（300–303、308、310、322），`0cbf4912d` 的代码与 `25468572b` 相同。
- `dcd4609a6` 305 e2e 修正：实时时钟导航，视口改 1920×720。只改测试文件，产品代码不变。代码头是这一提交。
- `662014b2d` 交付报告与证据（第一版）。
- `c05bd4bfe` 报告第二版。
- `f3f6aa513` 报告第三版：截图第 2、3 轮恢复 topLevel 数据，分阶段说明球径与 e2e 阶段。
- `<pruned>` 并入集成分支 `<pruned>`（只改票面 301、302 两份 `.scratch` 文件）。`src`、`tests`、`tools` 与 `dcd4609a6` 逐字节相同，远端结果仍适用。

本报告与证据所在的提交只改 `.scratch` 下的报告和证据，不改代码。证据在同名子目录 `c-viz305/`。

## 交付状态（先看这段）

- 代码、单测、截图三轮：完成。
- 本机门禁：`npm run check` 在代码头 `dcd4609a6` 上退出 0（单测 9603 项，通过 9602，跳过 1，失败 0；tools 测试 9/9）。并入集成分支 `<pruned>` 后的合并头 `<pruned>` 上也退出 0，数字相同。两者的 `src`、`tests`、`tools` 逐字节相同（合并只改了票面）。
- 本机 e2e（非门禁，本机无 GPU）：修后构建通过；修前构建的副本上尖端判据失败（增量 0.0 至 −2.0，应 ≥ 20），正对照 0.9 通过。这满足票面「改回旧比例，尖端判据变红」的本机版本。
- 远端门禁：leader 于 22:31 修好上传（`<remote-runner> put` 改为分块）后，本段于 22:49 重投三个：`c-viz305-red-3`、`c-viz305-green-4`、`c-viz305-285-267-260-1`。截至 22:53 三个都还在排队，六个槽位被其他段占着，没有任何一个开始运行。结果回来后补在「远端」一节。
- 260 与 304：304 还没有并入集成头（`<pruned>` 里没有 304）。合并后要重跑 260；这次的 260 结果是 304 并入之前的判据。
- 上限按 leader 的指示保持 1.3。

## 结论

- 画布半宽改为 `LOGO_CANVAS_EXTENT = 0.5 + LOGO_BAR_RATIO × LOGO_MAX_DRAW_AMPLITUDE`，`LOGO_MAX_DRAW_AMPLITUDE = 1.3`。主菜单与启动预编共用这个常数。超过 1.3 才裁，注释里记为相对官方（求和不钳制）的已知偏离。
- 真实曲目测量：有 kiai 段的三首（D、E、F）里，bin 0–2 没有一次超过 1.3。票面的上调条件（bin 0–2 常超过 1.3）不成立，保持 1.3。最高读数 1.124（E 的 bin 0）。样本偏少：有实质 kiai 的只有 E、F 两首。
- 1.3 不是硬上界。|x| ≤ 1 时的精确上界：bin 0 为 2.0，bin 128 为 √2，bin 64、192 为 1.3066。实测远低于这些，只有 bin 0 最接近（E 的 p99 为 1.04）。
- 留给 leader 的一处（不影响本票交付）：要不要把上限抬到 √2（覆盖除 bin 0 外的全部 bin，画布面积比 1.3 多 14%），或 2.0（面积约为 1.3 的 2 倍）。建议先保持 1.3，等更多曲目的 bin 0 数据再定。

## 核对（brief 说法）

| brief 说法 | 核对结果 |
| --- | --- |
| `LogoVisualiser.svelte:111` 的 `EXTENT = 0.5 + BAR_RATIO` | 成立（修前源码，`60e46a99d`）。 |
| `BootPrecompile.svelte:41` 同一公式 | 成立（修前源码）。 |
| 引擎不钳制（`logoVisualiser.ts:154-157`） | 成立，行号已偏移：加常数后在 `:167-169`，`source * kiaiMultiplier` 只做取大，没有上限。 |
| 归一化「满幅 bin 对齐正弦 = 1.0」（`:285`） | 成立，现为 `:294`（`2 / plan.windowSum`，周期 Hann 在 `:227`，windowSum = 256）。 |
| 满幅方波各 bin 约 1.273 | 不准确。方波基频（bin 4）的读数是 4/π，单测已记录；但最坏输入下各 bin 的上界不同，见「上界」表。 |
| bin 0 可到 1.4–2.0 | 成立，精确上界为 2.0（直流满幅）。 |
| 官方振幅各来源相加、不钳制（`LogoVisualisation.cs:99-120`、`:149-160`） | 成立。`updateAmplitudes` 里 `addAmplitudesFromSource` 逐源 `+=`，只在 `targetAmplitude > frequencyAmplitudes[i]` 时取大。 |
| 可视器的祖先没有 `Masking`（`OsuLogo.cs:155-166`） | 成立。`logoBeatContainer`（`:154`）没有 Masking。 |
| `Masking` 只套球（`:178`） | 不准确。`OsuLogo.cs:229` 另有一处 Masking，套在冲击环 `impactContainer` 上。它和可视器都是 `logoBeatContainer` 的子节点（兄弟），不影响可视器。结论不变。 |

## 上界（归一化口径，|x| ≤ 1）

窗为周期 Hann（`logoVisualiser.ts:227`），N = 512，Σw = 256，归一化 2/256。对 bin k，精确上界为 max over 相位 θ 的 (2/256)·Σₙ w[n]·|cos(2πkn/512 − θ)|。这个值可由 ±1 的符号序列取到，所以是精确值。数值由本机计算，输出在 `c-viz305/bounds-and-kiai.txt`。

| bin | 上界 | 说明 |
| --- | --- | --- |
| 0 | 2.0000 | 直流满幅 |
| 1、2、199 | 1.2733 | 即 4/π |
| 16 | 1.2753 | |
| 32、96、160 | 1.2815 | |
| 64、192 | 1.3066 | 超过 1.3 |
| 128 | 1.4142 | √2。bin k 的频率为 k × 采样率 / 512，bin 128 即 fs/4 |

超过 1.3 的只有 bin 0、64、128、192。以上是单路来源（分析器 FFT）的上界；官方是多路相加，若本仓将来加第二路，要重算。

## 测量（真实曲目，kiai 段）

方法：本机测试谱面包里的 6 首 .osz，标签 A–F（不记曲名与文件名）。用 ffmpeg 解成 48 kHz 立体声。每首按所有难度的 kiai 段（TimingPoints 的 effects 位 0）每 50 ms 取一个 512 点窗；mono 为 (L+R)/2，left 只取左声道；读数用产品里的 `spectrumAmplitudes` 算。同一段音频在多个难度里可能被重复计入。

| 标签 | 难度数 | 谱面 kiai 时间点（难度合计） | kiai 窗（mono，按难度计入） | bin 0 最大（mono / left） | bin 0 超 1.0 占比（mono） | bin 1–2 最大（mono） | bin 3–199 最大（mono / left） | 超 1.3 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A | 7 | 0 | 0 | — | — | — | — | 0 |
| B | 3 | 0 | 0 | — | — | — | — | 0 |
| C | 2 | 0 | 0 | — | — | — | — | 0 |
| D | 8 | 4（1 个难度） | 152 | 0.003 / 0.001 | 0 | 0.024 | 0.053 / 0.107 | 0 |
| E | 1 | 248 | 2 348 | 1.124 / 1.123 | 1.83% | 0.830 | 0.437 / 0.487 | 0 |
| F | 7 | 1 597（7 个难度都有） | 19 309 | 0.879 / 0.934 | 0 | 0.808 | 0.516 / 0.480 | 0 |

- 窗数按难度计入，没有去重：F 的 7 个难度共用同一段音频，19 309 次里有大量重复。
- 有实质 kiai 的只有 E（单难度，2 348 窗）和 F。D 的 kiai 只有 4 个时间点，样本很薄。
- E 的 bin 0 p99 为 1.04，超过 1.0 的占比 1.83%。bin 0–2 在有 kiai 的三首里都没有超过 1.3。
- A、B、C 的谱面没有 kiai 时间点。三首的 TimingPoints 合计：A 18 个、B 5 个、C 2 个，都没有 kiai 位。

## 画布面积（代价）

| 上限 | 画布边长（÷ 球径） | 面积，相对修前 | 面积，相对 1.3 |
| --- | --- | --- | --- |
| 修前（1.0） | 3.78 | 1.00 | — |
| 1.3（本票） | 4.61 | 1.49 | 1.00 |
| √2 | 4.93 | 1.70 | 1.14 |
| 2.0 | 6.55 | 3.01 | 2.02 |

## 截图（三轮，每张都用 Read 看过）

视口 1280×1024（第 1、2 轮）与 1280×720（第 3 轮）。PNG 在 `c-viz305/` 下。九张图逐张看过：球上只有产品字样 suwebo（与包名一致）和菜单文字，没有账号、地址、曲名。

| 轮 | 构建 | 视口 | 看到的 |
| --- | --- | --- | --- |
| 1 修前 | `60e46a99d` 源码（副本） | 1280×1024 | 1.3：右侧斜向一根在旧画布右边界处被切平（肉眼，`r1-before-menu-amp1.3.png`）。0.9 对照见 `r1-before-menu-amp0.9.png`；选歌页见 `r1-before-select-amp1.3.png`。 |
| 2 修后 | `25468572b` | 1280×1024 | 右上那根（约 72°）尖端完整，距球心约 623 CSS px，与 R + 1.3 × 条长一致（2.304 × 270.25 = 623）。左上、顶部、左下、右下的尖端在视口外，截图看不到。`r2-after-menu-amp1.3.png`；0.9 对照 `r2-after-menu-amp0.9.png`；选歌页 `r2-after-select-amp1.3.png`。 |
| 3 终态 | 同第 2 轮（并入后只改票面文件） | 1280×720 | 左上、右上两根尖端完整（`r3-final-720p-menu-amp1.3.png`）。其余三根在视口外。0.9 对照见 `r3-final-720p-menu-amp0.9.png`；选歌页见 `r3-final-720p-select-amp1.3.png`。 |

第 2、3 轮的截图是点击 `menu-logo` 后、`data-stage` 为 `topLevel` 时拍的（截图脚本 `shot-ring-v2/v3`，临时文件，未入库）。这一阶段的球径由截图脚本量得（`r*-report.json`）：1280×1024 时 270.25 px，1280×720 时 192.125 px。e2e 的断言在 `initial` 阶段（见下一段），两个阶段的球径与球心都不同。

e2e 的阶段与视口：e2e 在 `initial` 阶段（菜单刚出现，球大、居中）。这一阶段的球径（DOM 量得）：1280×720 时 405.4 px，球心 (640, 360)；1280×1024 时 540.5 px。探针条的方向约 198°（左偏上约 18°），它的尖端离球心 2.30 × 球径：720 高时约 934 px，尖端在 (−248, 71)，在 1280×720 视口外；1024 高时由球径推算约 1245 px，也在 1280×1024 视口外。所以 e2e 改用 1920×720：尖端落在视口内（e2e 的视口检查通过为证），改前画布的左边在 x ≈ 195 处把它裁掉（由球径推算）。判据 `tests/305-…spec.ts` 的注释里也写了这一段。

溢出：1280×1024 的选歌页，以及 1280×720 的主菜单与选歌页，`scrollWidth`/`scrollHeight` 都等于视口，没有出现滚动条。`.logo-visualiser` 带 `pointer-events: none`（`src/screens/menu/LogoVisualiser.svelte:313`），放大的盒子不挡点击。

## 远端（队列）

### 重投（22:49，上传已修之后）

| 标签 | 提交 | 清单 | 状态（22:53） |
| --- | --- | --- | --- |
| `c-viz305-red-3` | `558cd5b56`（红的临时提交：源码取 `60e46a99d`，测试取 `dcd4609a6`） | `manifest-red.txt`：305、267、260、285 | 排队，还没有日志 |
| `c-viz305-green-4` | `dcd4609a6`（代码头） | `manifest-green.txt`：12 个 spec | 排队，还没有日志 |
| `c-viz305-285-267-260-1` | `dcd4609a6` | `manifest-285-267-260.txt`：285、267、260 | 排队，还没有日志 |

- 投递方式：经 ssh 到工作机，在主仓根目录执行 `bash <remote-runner-dir>/<remote-runner> <SHA> <清单> <标签>`，用 `run_in_background`，超时 7200000 ms。
- 22:53 时六个槽位都有占用者（其他段的标签：perf270、results303、diag289、f6-307）。其中 13:55–14:02 与 17:49 起的几个，进程仍然存在，但时间戳较早，是否卡住要 leader 核对。本段不动锁。
- 结果回来后补：每个标签的 rc 与通过数、失败用例名；原始日志不入库。

### 此前的投递（上传阻塞，已修）

| 标签 | 提交 | 经过 | 结果 |
| --- | --- | --- | --- |
| `c-viz305-red-1` | `60e46a99d` | 14:12 入队；远端 6 个槽位一直被其他段占满，工具时限（2 小时）会先到期 | 取消，未运行。由 red-2 接替。 |
| `c-viz305-green-1` | `25468572b` | 排队后集成头移动，并入后改投 green-2 | 取消，未运行。 |
| `c-viz305-red-2` | `60e46a99d` | 15:41 拿到槽位 3，开始上传（本地包 146 590 字节） | 上传停在 102 400 字节，远端一直等输入。17:50 停止。未运行，没有日志。 |
| `c-viz305-green-2` | `0cbf4912d` | 16:08 拿到槽位 2，开始上传（本地包 167 769 字节）。同一提交另有一次重复投递 `c-viz305-green-3`，已终止。 | 同样停在 102 400 字节。17:50 停止。未运行，没有日志。 |

共同原因（已修）：上传经 `<remote-runner> put`（ssh 标准输入管道）送到远端，超过约 100 KiB 的上传都停在 102 400 字节。leader 于 22:31 把 `<remote-runner> put` 改为每条连接 96 000 字节分块追加，并核对远端字节数。此前的证据：

- 红、绿两个包的远端文件都是 102 400 字节（`60e46a99db13`，15:41；`0cbf4912daa6`，16:09）。
- 他段的三个包在远端也是 102 400 字节（13:54、15:41、15:57）。
- 17:51 用 300 KB 随机数据做探针，走同一条 `<remote-runner> put`，100 秒超时，远端只收到 102 400 字节。18:07 再探，结果相同。探针文件已删。
- 槽位 1、4、5、6 仍被其他段（flaky304、f6-307、perf270）13:53–14:02 起的运行占着，其中 4、5、6 的上传进程还卡在同一步。

这是共用门禁的传输问题，不在本段代码里。门禁脚本（主仓 `<remote-runner-dir>/`，不在本段工作树）是共用的，本段没有改它，也没有绕开它。

22:49 按下面三条重投（在主仓根目录执行，见上表）：

```
bash <remote-runner-dir>/<remote-runner> 558cd5b56 .tmp/c-viz305-tmp/manifest-red.txt c-viz305-red-3
bash <remote-runner-dir>/<remote-runner> dcd4609a6 .tmp/c-viz305-tmp/manifest-green.txt c-viz305-green-4
bash <remote-runner-dir>/<remote-runner> dcd4609a6 .tmp/c-viz305-tmp/manifest-285-267-260.txt c-viz305-285-267-260-1
```

- 红的 SHA `558cd5b56` 是临时提交（本地分支 `c-viz305-red-check-tmp`，不并入、不推送）：源码取 `60e46a99d`（修前），测试取 `dcd4609a6`（修正后的 spec）。它对应的就是本机修前副本的复验。
- 绿的 SHA `dcd4609a6` 是代码头；之后的提交只改报告与证据。
- 清单在主仓 `.tmp/c-viz305-tmp/`（已保留这两份），本目录下有同内容的副本。
- 补跑结果要写回本节和 `remote-status.txt`。

green 清单（12 个 spec）：`tests/305-logo-visualiser-amplitude-clip.spec.ts`、`tests/285-triangles-visualiser-surfaces.spec.ts`、`tests/267-logo-visualiser-cost.spec.ts`、`tests/260-boot-precompile.spec.ts`、`tests/05b-menu-kiai-visualiser.spec.ts`、`tests/05b-r11-blend-additive.spec.ts`、`tests/05b-r11-d28-arms.spec.ts`、`tests/43n-triangles.spec.ts`、`tests/43j-songselect-mods-panel.spec.ts:1261`、`:1309`、`tests/223-shared-logo-handoff-raster.spec.ts`、`tests/43j-logo-fade-additive.spec.ts`。

未测（截至 22:53）：267 的主线程 cost-ms 与 260 的首访数，修前后对照都还没有，要等远端结果。票面这两条验收未证实。260 的结果也没有，304 没有并入集成头。

## 先红 / 绿

- 先红（`60e46a99d`）：红提交的 e2e 没有通过的运行。它用假时钟（`gotoMenuFrozen`）导航，`toHaveCount` 挂满 30 s（结果 undefined），断言没有走到尖端判据。这是 spec 的问题，不是产品。`dcd4609a6` 修正：改为 `goto('/')` 加 `main-menu` 的 `data-stage` 等待（实时时钟，与用 `holdLogoMotion` 的其他 spec 一样）；视口改 1920×720（原因见「截图」）。只改测试文件。
- 修正后的 e2e 在本机的结果（`local-e2e.txt`，非门禁）：
  - 修后构建（`dcd4609a6`）：通过（rc 0，1 passed）。尖端增量 127.0，正对照 0.9 增量 127.0。
  - 修前副本（源码与 `60e46a99d` 逐个文件 cmp 一致，spec 相同）：尖端判据失败，「振幅 1.3 的尖端增量只有 …：画布边把条尖裁掉了」。四次运行的尖端增量为 0.0、−1.0、−2.0、−1.0，应 ≥ 20；正对照 0.9 增量 127.0（通过）；条长、根半径、尖端在视口内三项几何断言都通过。失败只出在尖端判据，这正是票面要的「改回旧比例，尖端变红」。
- 远端红（`c-viz305-red-3`）排队中，见「远端」。红的判据：只有 305 的尖端增量断言失败、几何与 0.9 对照通过，才算红；退出码 3、4，构建失败或超时都不算。
- 单测「画布半宽 = …」是绿提交新加的。把绿提交的单测文件放到修前源码副本上跑：模块链接失败，`SyntaxError: The requested module './logoVisualiser.ts' does not provide an export named 'LOGO_CANVAS_EXTENT'`，整文件红（本机，`unit-summary.txt`）。
- 红提交的三条谱分析单测（方波、直流满幅、随机 ±1）是对谱分析值域的刻画，修前即成立，不是红测。它们把「振幅可超过 1」钉成记录，对应票面「单测记录满幅方波读数大于 1」。
- e2e 305 的断言：先做几何校验（条长与 1.3·D·BAR_RATIO 相差不超过 0.5 px，根半径与 D/2 相差不超过 1 px，尖端采样点在视口内），再比较亮度增量：0.9 对照与 1.3 尖端的增量各应 ≥ 20（0–255）；页面无报错。

## 受影响面

- 新增：`tests/305-logo-visualiser-amplitude-clip.spec.ts`（尖端像素判据）。
- 存量（远端，排队中，见「远端」）：285、267（主线程成本）、260（首访上限）、05b-menu-kiai-visualiser、05b-r11-blend-additive、05b-r11-d28-arms（box 与 elementFromPoint）、43n-triangles、43j-songselect-mods-panel:1261 与 :1309（选歌页 box）、223-shared-logo-handoff-raster、43j-logo-fade-additive。
- 本机门禁：`npm run check` 在 `dcd4609a6` 上退出 0（`check-summary.txt`）。
- impeccable：对改过的 `LogoVisualiser.svelte` 与 `BootPrecompile.svelte` 跑 `detect --json`，输出 `[]`。

## 旁支（范围外，交 leader）

1. `OsuLogo.cs:229`：冲击环上的 Masking。票面「只套球」需要更正（见「核对」）。
2. 合并顺序：票面要求 305 排在 304 之后，且回归要跑 260。集成头 `164036d58` 还没有 304（只有分诊与开票的提交）。304 并入后，要在合并后的 HEAD 上重跑 `tests/260-boot-precompile.spec.ts`。260 目前没有任何结果。
3. 上界只算了单路来源。官方 `LogoVisualisation.cs:99-120` 是多路相加；本仓现在只有分析器一路。
4. 票面「满幅方波各 bin 约 1.273」需要更正为上界表里的逐 bin 数值。
5. 远端上传阻塞（共用门禁）：已由 leader 修。`<remote-runner> put` 改为每条连接 96 000 字节分块追加（leader 修改于 22:31；此前超过约 100 KiB 的上传停在 102 400 字节，证据见 `remote-status.txt`）。门禁只能在工作机上投：`<remote-runner>` 与 `<remote-runner>` 写死工作机的仓库路径，`<remote-runner>` 绑定工作机的网卡地址；`<remote-runner>` 回收锁靠 `kill -0`，在别的机器上跑会误判其他段的锁是死的。
6. 本机 e2e 的端口：`tools/local/README.md` 规定实现 agent 自选 42000–42999 中未占用的端口，不需要派活分配。本段用了 42305 与 42306。前一版报告里「没有分到端口」的说法作废。
7. spec 注释里的两处说法未核实：「与 05b、134 同一做法」（05b 经 `gotoSongSelect` 进入，134 的入口里没有 `main-menu`），以及「球径随视口高度变」（只对 `initial` 阶段成立，topLevel 的球更小）。spec 没有再改：改动会让 `dcd4609a6` 的运行失效。
8. e2e 只覆盖 `initial` 阶段。topLevel 阶段（截图所在，1280×720 时球径 192 px）的尖端判据没有进 e2e；要进的话，spec 要点击 `menu-logo` 并等 `topLevel`。

## 报告与证据

- 票面要求写报告，所以写成了 `.md`。
- `c-viz305/` 下：`kiai-peaks.json`（测量汇总，只含标签 A–F）、`bounds-and-kiai.txt`（上界与测量的脚本输出）、`check-summary.txt` 与 `unit-summary.txt`（手写的摘要，不含原始输出）、`local-e2e.txt`（本机 e2e 的手写结果，不含原始日志）、`impeccable-detect.json`、三轮截图与各自的 `r*-report.json`、`manifest-red.txt` 与 `manifest-green.txt`（远端清单副本）、`remote-status.txt`（远端投递与上传的手写记录，不含原始日志；远端没有产生日志）。
