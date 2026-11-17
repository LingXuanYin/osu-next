# c-inert：186 大子树 Svelte `out:` 的 inert 成本（收尾批次，2026-11-18）

分支 `impl/c-inert`。只改了一处（暂停层 / 失败层），其余候选量下来不到 4 ms，按票面「读数不到 4 ms 的写明读数不改」。

## 候选清单与读数（远端 RTX 4090 D，Chromium，`diag-186-spec.ts.txt`）

`git grep -nE '\b(out|transition|in):[a-zA-Z]' src`，排除 SongSelect（c-reshow 的范围）。读数 = 在页面里把该元素 `inert` 置真、强制样式重算的耗时（每处 7–9 次，取中位数 / 最大），元素数 = 子树元素含自身。`inert` 在退场起步那一次是无法绕开的整树重算，所以这个读数就是退场起步帧要付的钱。

| 处 | 元素数 | inert 中位 / 最大（ms） | 对照：opacity / 动画 | 处置 |
| --- | --- | --- | --- | --- |
| `GameplayMenu.svelte` 根（暂停层 / 失败层，`transition:fade\|global`） | 56 | **2.5–4.9 / 6.4–7.1**（三次远端读数 2.5、4.2、4.9、4.3） | pointer-events 0.1（max 0.9）、aria-hidden 0、挡板 0.1、透明度动画 0.1 | **改**（真实退场按键后第一次样式重算 7.3–8.9 ms，里面带 `inert` 属性失效，`trace-pausemenu-exit-before.json`） |
| `FirstRunSetup.svelte:216` 根（`out:fadeOut`，另有 header / main / step / footer 各自的 out） | 41（header 9、main 21、step 18、footer 9） | 0.5 / 2.8；子块 0.1–0.4 | opacity 0.2 | 不改 |
| `ModCustomisationPanel.svelte:276` 内容区（`out:shrink`） | 49（4 个 mod 全选后 73；整个定制区 55 / 79） | 0.8–1.0 / 1.5–4（偶发 3.3–4） | opacity 0.1 | 不改 |
| `ResumeGate.svelte:231` 根（`in:gateIn out:gateOut`） | 5 | 0.1 / 0.4–0.5 | — | 不改 |
| `Results.svelte:479` `rs-background`（139 保留的） | 5 | 0.1 / 0.7 | — | 不改 |
| `FileDropOverlay.svelte:67` `transition:fade` | 6（静态读，纯 DOM 6 个节点） | 估计 < 0.2（节点数同恢复门量级，没有单独量） | — | 不改 |
| `App.svelte:1862` `screen-dim` | 0 | — | — | 不改 |
| `Results.svelte` 的 `rs-exit-marker`（139） | 0 | — | — | 已改 |

没单独量 FileDropOverlay：它只有 6 个节点、没有子树里的动画，数量级与恢复门（5 个，0.1 ms）相同；要量得先造拖放事件，成本远高于可能的收益。

首次运行向导关闭那一刻，trace 里有一次 10.7 ms（127 个元素）的样式重算（`micro-trace-firstrun.json` 的前一轮读数；重跑一次是 4.99 ms / 51 个元素），拆开看大头不是向导自己的 `out:`，而是同一刷新里 App.svelte 给 `.screen-stage`（84 个元素，inert 3.0 / 5.2 ms）切 `inert={… firstRunState.open}` 与通知槽新增节点。见返回里的旁支。

## 改动

`src/screens/GameplayMenu.svelte`：根节点不再挂 `transition:fade|global`，改 `in:fade|global`（淡入不变）；退场挂到旁边一个空标记元素 `.game-menu-exit-marker`（`out:menuExit|global`），`menuExit` 在状态切换那次刷新里直接 `root.animate()`：

- 200 ms、官方 `Easing.In`（t²），用 `linear()` 12 段采样（`quadIn`）；起点回填为 `document.timeline.currentTime`（同 139）；淡入未走完时从当前 opacity 接着退；
- 不可交互：`pointer-events: none` 写在两个关键帧里（整段生效）、`aria-hidden`、焦点移走、Tab 吞掉（`onWindowKeydown` 里 `leaving`）。原来靠根节点的 `inert`；指针穿过菜单落到下面的恢复门，与原来一样；
- `onoutrostart`（停循环底噪）挂到标记元素上，行为不变。

`tests/21b-1-fail-overlay.spec.ts`：「淡出中」断言原读 `el.inert`，改读 `aria-hidden === 'true' && pointer-events === 'none'`（键 `inert` → `nonInteractive`），其余断言不动。

## 先红 → 改后

用例 `tests/186-large-subtree-outro.spec.ts`（一条）：点「继续」触发暂停层退场，页内 MutationObserver 抓退场开始，断言 ① 根节点从没被设 `inert`、`style` / `class` 没被改写；② 第一个 rAF 里 opacity 动画不在 pending 且 `currentTime > 0`；③ 第一帧 `pointer-events: none`、`elementFromPoint` 命中不在菜单里、`aria-hidden=true`、焦点不在菜单里；④ 曲线：每个采样帧 `|opacity − (1 − (t/200)²)| < 0.05`。

- 先红（`c-inert-red-1`，旧代码 + 新用例，×3，远端）：3/3 红，第一条断言 `inertSeen` 为 true。
- 改后（`c-inert-green-1`，×3 远端）：3/3 绿；`names: ["aria-hidden"]`，`inertSeen: false`，第一帧 `currentTime` 16.7 ms、`pending: false`；曲线残差 < 0.0001（`c-inert-green-1-art`）。
- 本机 `--gpu`（`node tools/local/e2e.mjs c-inert 42960 --gpu tests/186-large-subtree-outro.spec.ts tests/21b-1-fail-overlay.spec.ts`）：19 passed。本机第一帧 `currentTime` 16.7 ms 同远端。

## 改前 / 改后：退场起步帧的样式重算（Chrome trace，远端，`c-inert/trace-pausemenu-exit-before.json` / `-after.json`）

按键之后 150 ms 内主线程 `UpdateLayoutTree`：

- 改前：起步那一次 **7.3–8.9 ms**（58 个元素，失效原因里有 `Attribute | DIV.game-menu | inert`），其后每帧 1.7–2.7 ms（三角纹 `<i>` 的 CSS 动画，与本票无关）。
- 改后：起步帧最大 **1.7 ms**（67 个元素，原因是三角纹动画与恢复门挂上，没有 inert），其后每帧 0.6–2.2 ms。

## 截图

退场的 20 / 100 / 180 ms 三帧（动画暂停在指定时刻，DPR 2 全屏）改前改后逐帧对照（`shots/`）：版式、色块、三角纹、文字透明度、恢复门的叠放一致；改后 100 / 180 ms 的色块与文字亮度与改前相同（只有曲线数值读数能分辨，肉眼无差）。这是第 1 轮。leader 要求补满三轮后补了第 2、3 轮（下面）。

方法（`c-inert/shot3-spec.ts.txt`，远端 4090，Playwright 全屏截图）：每一帧是一次独立的退场；触发后在第一个 rAF 里把菜单根节点上时长 200 ms 的 WAAPI 动画（改后还包括旁边标记元素上 Svelte 的计时动画，否则它 200 ms 后把菜单摘掉）暂停在 t ms，再截图。改前 = 集成分支 `4bcc19ad`（带 `inert` 的旧 `GameplayMenu`），改后 = 本分支，其余代码相同。暂停层的退场触发是点「继续」（淡出同时恢复门露出）；失败层的触发是点「退出」（屏幕立刻切到选歌页、Gameplay 留着等菜单淡出；点「重试」会直接重开，没有淡出，所以不用它）。

### 第 2 轮：暂停层 / 失败层 × DPR 1 / 2 × t = 0 / 20 / 100 / 180 ms，改前改后成对（`c-inert/shots3/{before,after}/r2-dpr{1,2}-{pause,fail}-t{0,20,100,180}.png` 与 `-steady.png`，共 32 帧 + 稳态 8 张）

亲眼看了的成对帧：DPR 1 暂停层 t100、DPR 1 失败层 t100、DPR 2 暂停层 t20、DPR 2 失败层 t180（其余同法拍、同脚本、同判据，未逐张细看）。看的是：标题与三个按钮的色块 / 斜切 / 三角纹位置、文字亮度随 t 的衰减、背景里恢复门或选歌页的叠放、DPR 2 的边缘与字形。结论：四对成对帧里，菜单本身的几何与亮度逐处一致；差别只在页面里本来在动的东西（恢复门光标圈的呼吸、顶栏时钟、右下 osu! 圆的缩放、进度条）。t100 的暂停层亮度仍接近满（1 − 0.25 = 0.75），t180 的失败层已压到很暗（1 − 0.81 = 0.19），与 t² 曲线一致。
（第一次跑这组时，改后版本在 t=0 / t=100 三次都被摘掉：不是退场坏了，是我只暂停了根节点上的动画，旁边标记元素上 Svelte 的计时动画没暂停，200 ms 一到就摘掉整块；现已一并暂停，6 条全绿。）

### 第 3 轮：reduced-motion（`prefers-reduced-motion: reduce`，DPR 2）+ 淡出中按 Tab / 点击（`r3-reduce-*`）

- reduced-motion：暂停层 / 失败层 t0 / t100 / t180 改前改后成对，与 no-preference 的退场同曲线（本仓对菜单没有 reduced-motion 分支，46j 裁定如此：过渡照常播），改前改后一致。
- 淡出中按 Tab、点击「退出」按钮的位置（t100 定格，`r3-reduce-{pause,fail}-t100-tab-click.png`），页内读数改前改后一致：`tabInside: false`（焦点没进菜单）、`hitInsideMenu: false`（`elementFromPoint` 命中不在菜单里，指针穿透）。暂停层点击后仍停在恢复门所在的游玩屏、没有回选歌页（用例里断言了 `song-select` 不可见）；失败层的触发动作本身就是「退出」，已在选歌页上，只记读数。
- 画面上看到的：暂停层按 Tab 之后屏幕中下出现「游玩排行榜 / 关 / TAB」的提示卡片，改前改后都有（Tab 是游玩屏自己的排行榜热键，`Gameplay.svelte` 的窗口监听，与菜单的 `inert` / 我的 Tab 处理无关）；点击落点处有一个小粉红圆（应是菜单光标 / 点击涟漪，没有单独核实来源），改前改后都有。失败层改前改后画面一致（选歌页的筛选栏透出来，是 Gameplay 还留着、屏幕已经切到选歌页）。

## 门禁

- `npm run check`：并入 `0c7f4e53` 之后退出 0，9769/9769（`c-inert/check-tail.txt`）。
- impeccable `detect --json src/screens/GameplayMenu.svelte`：`[]`（`c-inert/impeccable.json`）。

## 远端回归

`c-inert-reg-1`（提交 `6d36db38`，并入前；24 个 spec 文件，涉及暂停 / 失败层、恢复门、结算页、选歌页栈、UI 音效、三角纹、a11y、reduced-motion）：三块合计 221 passed、2 skipped（存量 skip）、1 failed。唯一红：`121-ux-play-around.spec.ts:325`（C-03 mania 倒数门「3 前一帧门内时间」200 ≥ 200）：与暂停层退场无关（倒数门自己的时钟采样边界），对照复跑（`:325` ×6，远端）：并入后的提交 `91dcfbb6` 6/6 绿（`c-inert-c03-new`），基线 `5277a441` 6/6 绿（`c-inert-c03-base`）；那一红是偶发的采样边界，不是本改动引入，也没有复现。
