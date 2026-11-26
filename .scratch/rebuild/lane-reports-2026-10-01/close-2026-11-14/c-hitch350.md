# c-hitch350：开局第一帧与结算页挂载的强制样式 / 布局（票 350）

**状态：验收未达成，票不关（票面 Status 未改，仍为 ready-for-agent）。** 能独立成立的部分已提交并有证据；剩下的来源已量化，拆法见「剩下的怎么切」。

分支 `impl/c-hitch350`（工作树 `.claude/worktrees/c-hitch350`）。产品 HEAD 为 `677593220`：本票 10 个提交，加一个并入集成分支 `448ecddb6` 的合并提交（集成分支上的 12 个新提交与本票改动的文件没有交集，合并无冲突）。测量和第一轮受影响 spec 跑在合并前的 `<pruned>` 上。之后只加本报告与证据目录，不改产品代码。未推送，未并入集成分支。

## 结论

- 开局第一帧的 LoAF `forcedStyleAndLayoutDuration` 没有压到 5 ms 以下，也没有稳定下降。三次中位数（ms）：mania 31 → 50，osu 70 → 37，taiko 19 → 30，catch 41 → 35；单次读数散布 0–81 ms。osu 的下降在三次基线与三次改后两两比较的九对里有七对成立，样本太少，不作结论。
- 确定性的部分已做到（按计数，不依赖帧时长）：
  - 结算圈挂载不再同步读 `clientWidth`：基线 1 次，现在 0 次（`tests/350-hitch-reads.spec.ts:118` 基线红、改后绿）。
  - argonBake 移到装配期（`ArgonTextures.prewarm`，在 `create()` 里调用）：开局窗口里它的 self 时间，mania 17 / 13 / 25 ms → 0。
  - 过渡屏放行后的退场层标 `data-hit-inert`（`PlayerLoader.svelte:687`），失败层、休息段覆盖层同样标记（`tests/350-hitch-reads.spec.ts:77` 基线红、改后绿）。
  - 右栏滚动条判定先看 `:hover`（`PlayerLoader.svelte:362`），指针不在容器上就不量布局：开局窗口的几何读取（中位数）mania 69 → 25，osu 63 → 29，taiko 69 → 27，catch 96 → 65。
  - hoverWatch：一批记录共用样式读取，祖先一趟判完；标记根的样式照读（343 约定）。单测全过，但开局窗口的样式读取没有稳定下降（见测量）。
- 与票面诊断不符之处：
  - HUD 根的 `data-hit-inert`（`src/screens/hud/ArgonHud.svelte:285`）在基线就有，本票没有改它。HUD 根（`div[hud-root]`）在游玩开始后 15–57 ms 挂载，8 个 attr 运行里每一个都落在开局窗口内（窗口为 [游玩开始 − 100 ms, + 1500 ms]）。所以票面 B1 的「HUD 根挂载」在本探针的测量范围里，它的几何与样式读取已计入这组数。基线 r1 四个模式的样式读取完整列表（70 个标签，合计与总数一致）里没有 HUD 元素；r2、r3 没有存 JSON。
  - 开局窗口里 hoverWatch 的样式读取约一半落在收起的设置抽屉节点上（见「剩下的怎么切」第 1 条）。

## 提交

| 提交 | 内容 | 红 → 绿证据 |
| --- | --- | --- |
| 2161201cc | hoverWatch：childList 记录的判定抽成纯函数，父元素样式只在要用时读一次（测试与实现同提交） | 未单独记录 |
| 17ace1137 | 失败层、休息段覆盖层、过渡屏放行后的退场层标 `data-hit-inert` | `tests/350-hitch-reads.spec.ts:77`：基线红、改后绿 |
| 1f8db2e37 | mania Argon 纹理在装配期烘完（`ARGON_COLUMN_WIDTHS` + `ArgonTextures.prewarm`） | 复跑（事后，用 1f8db2e37 的测试跑父提交 17ace1137 的实现）：导入级红（缺 `ARGON_COLUMN_WIDTHS`）；1f8db2e37 自身的实现：11/11 绿（`red-reruns.txt`） |
| ebbb26a87 | 结算页准确率圈挂载时不同步读 `clientWidth`（尺寸只从 ResizeObserver 来） | `tests/350-hitch-reads.spec.ts:118`：基线红（读取 1 次）、改后绿（0 次） |
| d385aa3d7 | 测试：结算圈的用例改用一张短的 osu! 图（谱面末尾一个音符，只改测试） | 同 `:118`（用例的最终版本在本提交） |
| 0cacd0f62 | hoverWatch：标记根整体短路（后被 2fbbf6b78 更正） | — |
| 2fbbf6b78 | 更正：标记根的样式照读，只跳过子树扫描（与基线 `hoverWatch.ts` 注释「根自己的属性与动画照常判断」一致；0cacd0f62 的短路把它丢了） | 复跑（事后，用 2fbbf6b78 的测试文件跑 0cacd0f62 的实现）：两项红（`red-reruns.txt`）；2fbbf6b78 自身的实现全绿 |
| b7bb93ee3 | 一批记录共用样式读取；`content-visibility: hidden` 里面不报 | 复跑（用 b7bb93ee3 的测试跑父提交 2fbbf6b78 的实现）：导入级红，`isInsideHiddenContent` 未导出（`red-reruns.txt`） |
| e2aff3c65 | 祖先一趟判完 unrendered / confined / open，并入原 `confinedToHitInert` 那一趟 | 无单独的红记录；随 check 全绿 |
| <pruned> | PlayerLoader：指针不在右栏滚动容器上（`:hover` 不含滚动条）就不量它的布局 | 无单独的红记录；远端 `tests/16e-loader-settings.spec.ts` 17/17 通过（含右栏滚动条用例） |
| 677593220 | 合并集成分支 `448ecddb6`（交付前合并） | — |

红的源输出在本机工作区，未入库；证据里只有测试名与首个错误行（`red-and-gate-lines.txt`、`red-reruns.txt`）。

## 验证

- `npm run check`：
  - `<pruned>`（测量所在提交）：rc=0；单测 9915 个，9914 过、0 红、1 跳过；tools 测试 9 个，9 过。
  - `677593220`（产品 HEAD）：rc=0；单测 9918 个，9917 过、0 红、1 跳过；tools 测试 9 个，9 过（集成分支带来的新测试计入）。
- 远端门禁（RTX 4090 D，同时用了两个槽位）：
  - 红 → 绿：`tests/350-hitch-reads.spec.ts` 两项，基线（`e541a7225` + 探针）两项红；`<pruned>` + 探针 6/6 通过（含四模式的开局与结算探针）。
  - 受影响 spec，41 个（按本票改动的符号 `git grep -l` 列出的 spec 子集，清单见 `affected-specs.txt`）：
    - `677593220`（交付头）：41 个文件：39 个全过。`tests/343-hit-style-reads.spec.ts` 失败 1 项（基线同样失败，见「343 失败」一节）。`tests/22g-automation-mods.spec.ts` 在并发的那一轮失败 1 项（RX 的准确率 80%，期望 100%）；单独重跑 7/7 通过，判为计时敏感的并发假红（原因未在运行时证实）。`tests/350-hitch-reads.spec.ts` 2/2，`tests/16e-loader-settings.spec.ts` 17/17（含右栏滚动条用例），`tests/343-combo-pop-style-reads.spec.ts` 2/2。逐文件计数见 `affected-summary.txt`。
    - `<pruned>`（合并前，只跑了前 30 个文件；其余 11 个在合并后的跑里已覆盖）：30 个文件中除 343 外全过，343 同样失败。
- 单测：`src/shell/hoverWatch.test.mts` 新增用例（标记根的样式照读、子树不扫；根变可点时不算受限；收起根的后代判 unrendered；一批内同一元素只读一次），随 `npm run check` 全过。

## 343 失败：基线同样失败，不是本票引入

- `tests/343-hit-style-reads.spec.ts:80`（「343：游玩中命中帧上 hud-root 子树里没有 getComputedStyle 调用」）在 `<pruned>`（affected 第 2 个 chunk）与 `677593220`（mergedA-1）上都失败：`Expected: 0`，`Received: 2`（命中帧上 hud-root 子树，测试用 `closest`，根自己也算）。
- 同一条测试、未改的测试文件，在基线 `e541a7225` 上也失败（远端，`Received: 2`）。带调用栈的诊断版本在基线与合并头上各跑一次，栈一致。
- 两次读取的调用栈都是 `canvas.judgements`（`src/screens/hud/HitErrorMeter.svelte:213`）的颜色缓存未命中：`colourOf`（`HitErrorMeter.svelte:65–70`）经 `draw` 与 `tick` 发起。带调用栈的诊断版本（只量，不入分支）在基线与合并头上栈一致。
- 机制（由代码推出，没有在运行时逐个令牌证实）：缓存 `colours`（`HitErrorMeter.svelte:64`）只在 `colourOf` 里填，每个 meter 实例、每个令牌名第一次画时读一次。缓存只在尺寸回调里整体清空（`HitErrorMeter.svelte:151`），但读取不依赖清空：缓存空着时第一次画就读。ArgonHud 在默认布局（既没有 `hitErrors`，也不是 `legacyLayout`）下挂两个 meter（`ArgonHud.svelte:336–337`，`side="left"`、`side="right"`）；这个用例若走默认布局，两个实例各读一次，合计 2 次，与观察一致（布局没有逐行核对）。
- 来源：`b195b8aa8`（342）引入了这个按令牌的颜色缓存；`99f4100e1`（343）加了 hud-root 断言。两者都已在基线 `e541a7225` 里，所以基线本身就红：是 342 与 343 合在一起的结果，不是某一个提交单独的错。
- 这次失败的 2 次全部来自 HitErrorMeter，hoverWatch 在这个窗口里对 hud-root 子树的读取是 0 次（基线与改后都是），与本票的 hoverWatch 改动无关。
- 推荐（不在本票里做，由 leader 定归哪一票）：在挂载与尺寸回调里预先读好各个判定令牌（这些都不是命中帧），343 不改断言也能转绿。343 抓的是真实的帧内样式读取，`HitErrorMeter.svelte:61` 的注释也写明了「不在每帧读，读样式会在帧里触发样式计算」，所以不建议放宽断言。

## 测量

- 方法：探针每个模式一个用例，同一张合成谱（一个音符放在 8 s，谱面 9 s）。开局窗口 = [游玩开始 − 100 ms, 游玩开始 + 1500 ms]。clean 遍只挂 rAF 计时与 LoAF；attr 遍另挂 MutationObserver、`getComputedStyle` 与几何读取的包装，以及 CPU 采样（映射回源码行）。attr 遍的包装会拖慢帧，只用来看「谁读、读了几次」，它的时间不作对比依据。
- taiko 两臂都勾了 NF（无失败）：唯一的音符打不中时，taiko 的累积血量在最后一个物件判定时失败，不勾就以失败对话框结束。mania、osu、catch 两臂都不勾。
- 远端 RTX 4090 D，每臂三次。基线 = `e541a7225` + 探针提交 `c2246a64`；改后 = `<pruned>` + 探针提交 `b8caefd7`。两个探针提交只在对象库里，不在分支上。
- fsl 为 0 的记录表示窗口里没有 LoAF 记录（最长帧间隔没超过 50 ms），不是量到了 0。

| 指标（开局窗口） | mania 基线 → 改后 | osu 基线 → 改后 | taiko 基线 → 改后 | catch 基线 → 改后 |
| --- | --- | --- | --- | --- |
| LoAF fsl（ms，clean）中位数（范围） | 30.8（29.6–33.9）→ 49.6（33.1–60.7） | 69.6（67.7–80.2）→ 36.5（34.2–70.3） | 19.1（0–81.3）→ 29.5（0–38.6） | 40.8（30.8–43.0）→ 34.5（31.2–41.1） |
| 最长 rAF 间隔（ms，clean）中位数（范围） | 83.4（83.3–100）→ 66.8（66.7–116.7） | 83.3（66.7–83.3）→ 66.8（50–99.9） | 50.1（50–66.7）→ 116.7（50–233.4） | 283.2（183.3–299.9）→ 183.3（166.7–316.7） |
| 几何读取（次，attr）中位数（范围） | 69（65–70）→ 25（13–28） | 63（63–67）→ 29（27–29） | 69（54–69）→ 27（25–29） | 96（79–104）→ 65（55–70） |
| 样式读取（次，attr）中位数（范围） | 399（394–1734）→ 357（328–399） | 384（381–1127）→ 385（350–437） | 397（377–402）→ 363（300–403） | 389（349–399）→ 491（368–505） |
| hoverWatch self（ms，attr）中位数 | 50.1 → 54.9 | 65.7 → 63.4 | 102.6 → 105.3 | 46.3 → 57.3 |
| argonBake self（ms，attr）中位数 | 17.3（12.9–24.5）→ 0 | — | — | — |

- LoAF fsl：没有可靠下降。mania 中位数升了，osu 降了，taiko 与 catch 在散布之内。全部运行都在 19–81 ms 量级，离 5 ms 很远。
- 最长 rAF 间隔：没有一致的改善；taiko 的中位数从 50 升到 117（其中一次 233）。三次一组的样本很噪，但 taiko 这一项不能说是变好了。
- 几何读取：mania、osu、taiko 下降 54–64%，catch 下降约 32%。这是本票能确认的一项真实改变。
- 样式读取：没有稳定下降（mania −11%，osu 持平，taiko −9%，catch +26%）。
- 改后 taiko 开局窗口（r1）有 6 次样式读取落在 `div[hud-failing-layer]` 上（`hoverWatch.ts:372`）；基线 r1 的四个模式里没有这一项。它出现在 17ace1137 给失败层加了标记之后；机制没有查，我猜是标记根的样式照读（2fbbf6b78 的约定）。量小，但是本票新增的读取。

## 剩下的怎么切

以下按单次运行（after8 的 attr 遍）的开局窗口计数，括号里是四个模式的范围。

1. 样式读取（约 55%）落在收起的设置抽屉节点上：`span.settings-nav-indicator` 42–50 次，`div[toolbar]` 23–26 次，设置页根与遮罩、导航项等合计 176–224 次（占 328–403 次的 54–56%）；另有 body、html、div 的祖先读取，每个约 27–30 次，合计 81–90 次（与批数相当，推测每批读一次）。读取点全部是 `src/shell/hoverWatch.ts:372`（`styleOf`），归因不到是变化记录还是 tick 路径触发的：JSON 里 `moFirst` 只存了 120 条样本（总数 700–1259），不足以归因。我猜是动画的 tick 路径（抽屉里带过渡的节点在被读），没有证实。另一个候选是 `src/settings/SettingsScreen.svelte:1898` 的 `disabled={offsetWizardBlocked}`，也没证实。
   - 读取发生在抽屉里面：`hitReachOf` 先读目标自己的样式，再往上找到收起的根才判 unrendered。所以「收起不报」省掉的是报告，读取的成本还在。
2. 几何读取：`src/screens/sharedLogo/SharedLogo.svelte:273`（shared-logo-layer 的 rect，5–11 次）、`src/screens/loader/PlayerLoader.svelte:600`（loader-logo 的 rect，2–12 次）、`src/screens/Gameplay.svelte:2503`（playfield-stage 的 rect，catch 26 次）、`src/screens/hud/playfieldFrame.ts:40`（hud-root 的 offsetWidth / offsetHeight，各 1 次级别）、`src/screens/hud/ArgonHud.svelte:195`（stage 的 clientWidth / clientHeight，每次调用各读一次）。另有 `src/screens/sharedLogo/logoLayer.ts:231`，交接期间每帧调用 `a.outgoing.geometry()`，窗口内的次数没有单列。前三处是读写交错的布局，属于 shared logo 与游玩舞台，不在本票。
3. 结算窗口（非开局）：`src/screens/background/parallaxDriver.ts:80` 的 `bg-image-layer` rect，每个结算窗口 37–48 次。与 AccuracyCircle 无关。
4. `src/shell/trianglesPainter.ts:176`（`readAll`）自身开局窗口 6–13 ms（单次 attr 遍）。它的探针元素被 hoverWatch 读到（mania 里 `span.probe` 6 次、`canvas.surface` 4 次），`trianglesPainter.ts:304` 自己读 `span.probe` 2 次。
5. `src/screens/loader/PlayerLoader.svelte:407–408`：`frame()`（rAF 回调，`:398`）里每帧对卡片与设置组做 `:hover` 匹配。成本没有量。
6. 开局窗口 `querySelector` 自身 17–25 ms（mania / osu / catch），调用点没有归因。
7. B2（开局后 0.1–0.4 s 的整页 Layout，疑似过渡屏退场的自定义属性）：票面第 29 行写明不在本票。

拆法建议（由 leader 定）：票 A 处理设置抽屉的读取来源（第 1 条，先补来源归因，再决定抽屉收起时是否还参与逐批读取）；票 B 处理交接与游玩舞台的几何（第 2 条，读写分离）；票 C 处理结算背景 rect 与 trianglesPainter（第 3、4 条）；第 5、6 条先量再定。
## 旁支（不在本票）

- `hitReachOf`（`src/shell/hoverWatch.ts`）为了认出「可点层在收起的抽屉里」，会一直往上找收起的根。catch 的样式读取中位数 389 → 491 可能来自这里（我猜，没有单独量）。我的推荐：回退整条 hoverWatch 链（`2161201cc` 到 `e2aff3c65`，共 5 个提交），hoverWatch 回到 `e541a7225` 的版本。这条链没有可测收益：样式读取中位数 mania −11%、osu 持平、taiko −9%、catch +26%；hoverWatch self 中位数 mania 50 → 55、osu 66 → 63、taiko 103 → 105、catch 46 → 57，没有稳定下降。基线 hoverWatch 在这个窗口里对 hud-root 的读取同样是 0（见「343 失败」一节的调用栈），343 的 hoverWatch 部分不需要这条链。`17ace1137` 的标记与几何、纹理、结算圈的提交保留。回退后重测探针的 catch 与 mania 两个臂，确认样式读取不再高于基线。
- `src/shell/hoverWatch.ts:372` 的 `styleOf` 是所有样式读取的唯一入口，memo 只在一批之内有效，跨批没有。
- 探针窗口只有一个音符（8 s），开局与结算之间没有判定；真实谱面的首个判定与连击变化不在窗口里。
- 官方对应（参照树 `ppy-osu-ref`）：以上所有 file:line 的官方对应都未查。

## 证据

目录 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-hitch350/`：

- `probe-350-hitch-first-frame.spec.ts.txt`：探针（不进分支，`.txt` 后缀避免被编译）。
- `vite-sourcemap.diff.txt`：探针需要的那一行（`build.sourcemap: true`，只用于远端构建）。
- `runs/`：六次运行的 clean JSON（基线、改后各三次），以及基线与改后第一次运行的 attr JSON。
- `summary-table.txt`：六次运行的逐模式汇总。
- `red-and-gate-lines.txt`：实现前后的红（测试名与首个错误行），以及远端门禁的用例行。
- `343-diagnosis.txt`：343 失败的诊断记录（基线与合并头各一次带调用栈的运行，已去掉打包地址与远端路径）。
- `red-reruns.txt`：事后复跑的红与绿（用一个提交的测试文件跑另一个提交的实现），只留测试名与首个错误行。
- `affected-specs.txt`：41 个受影响 spec。
- `check-summary.txt`：`npm run check` 摘要（`<pruned>` 与 `677593220`）。
- `affected-summary.txt`：两次受影响 spec 运行的逐文件计数。

复现：把探针拷到 `tests/350-hitch-first-frame.spec.ts`，把 `vite.config.ts` 的 build 那一行改为 `sourcemap: true`，在远端门禁里跑 `tests/350-hitch-first-frame.spec.ts` 与 `tests/350-hitch-reads.spec.ts`。恢复：删掉探针，改回那一行。
