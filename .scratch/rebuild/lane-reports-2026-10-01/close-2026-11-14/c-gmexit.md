# c-gmexit 报告：224 暂停「退出」后菜单淡出期间随舞台宽度每帧重光栅

分支 `impl/c-gmexit`（基于 `rebuild/lanes-2026-10-01`）。证据目录：`close-2026-11-14/c-gmexit/`（本报告同名目录）。

## 结论

- 224：已改，菜单层从「淡出 200 ms 里逐帧重新光栅」降到「只有起步那一次」。远端 ×10：改前 19–28 个光栅任务 / 12.8–28.8 ms，改后 10–11 个任务 / 9.2–11.9 ms（单次起步，5 轮 5 个的读数见下）。
- 坏消息一：204 的暂停用例（de-fixme 后）在远端 ×10 仍然 10/10 红，帧间隔 16–133 ms。菜单层已经不是它的来源（见「204」一节）。224 票面写的「204 暂停用例转绿」这一条没有达成，需要另开票处理选歌页自己的光栅。
- 坏消息二：票面的前提有一半不成立。「冻住排版盒」单做没有用，「`will-change: transform`」单做也没有用，必须三样一起：冻排版盒（`freezeBox`）、根节点常驻 `will-change: transform`、`contain: strict`（见对照表）。
- 代价：冻住后菜单在屏上的横向位置随舞台缩放往左漂，淡出头 100 ms 里最多约 25 px；盒子比舞台窄一截，右边用 8% 的 `padding-right` 让遮罩盖满。淡出时序与曲线不变（官方 `GameplayMenuOverlay.cs:176-188`，200 ms `Easing.In`），186 的写法（`GameplayMenu.svelte` 的 `menuExit` 里的 WAAPI 关键帧、不改根节点属性）没动。

## 改动

- `src/screens/GameplayMenu.svelte`：`menuExit` 里在淡出起步后 `queueMicrotask(() => requestAnimationFrame(() => freezeBox(root)))`；新函数 `freezeBox`（用 WAAPI 关键帧写 `width/height/padding-right/box-sizing`，不碰 style / class）；`.game-menu` 样式加常驻 `will-change: transform` 与 `contain: strict`。
- `tests/224-gameplay-menu-exit-raster.spec.ts`（新）：逐帧光栅数用例。
- 没有碰其它产品文件。`tests/204-songselect-reveal-frames.spec.ts` 只在本地临时分支 `tmp/c-gmexit-204`、`tmp/c-gmexit-204b` 上把暂停用例的 `test.fixme` 改成 `test`，没有合入。

## 原因（trace 实证）

`.screen-fit`（131）在工具栏滑入的 500 ms 里每帧由 `App.svelte` 的 `applyToolbarOffset` 写 `width/height/translate/scale`。退场起步那一帧舞台从 1280×720、缩放 1 跳到约 1213 宽、缩放约 1.055，再回到原位。菜单铺满舞台，层范围（宽）和祖先缩放都在变，合成器每帧整层重新光栅（标题、三个三角纹按钮、信息文字）。

## 变体对照（远端 GPU 槽位，每个变体 ×5，按层范围认菜单层）

| 变体 | 内容 | 菜单层光栅 |
| --- | --- | --- |
| base | 无改动 | 每帧都有，17–28 ms |
| frz | 只冻排版盒 | 17–28 ms 照旧 |
| wc | 只加 `will-change: transform` | 照旧（早先「0 ms」是层变成无节点层后认错了，不是真的消失） |
| sf | 舞台加 `will-change` | 无效 |
| frzwc | 冻排版盒 + `will-change` | 约 9 ms，只剩起步那一次，但层范围随阴影外溢量变 |
| impl（采用） | `freezeBox`（含右侧遮罩余量）+ 常驻 `will-change` + `contain: strict` | 10–11 个任务，约 9–12 ms |

`contain` 放进 WAAPI 关键帧会被忽略（计算值仍为 `none`），所以写成静态 CSS。`freezeBox` 的时机：起步那一帧 App 的 rAF 之后（微任务里排的 rAF）；晚两个 rAF 约 16 ms，在起步 rAF 之前冻会让面板跳约 35 px。

## 红 / 绿

红（改前，远端，同一份用例，×10）：`remote-red-7`：`menuTasks` 19 / 21 / 21 / 22 / 23 / 23 / 28 / 28 / 28 / 19，`menuMs` 12.8–28.8，10/10 红（`224/runs/red-7-art/`）。红的那一次跑的是带格数判据的旧版用例，任务数判据（上限 14）同样被 19–28 超过。
绿（改后，最终提交 29c293e1，远端 ×5）：`remote-green-10`：5 passed，`menuTasks` 10 / 10 / 10 / 11 / 11，`menuMs` 9.2–11.9（`224/runs/green-10-art/`）。此前 `remote-green-9` 在旧判据上 10/10 绿。
判据只留任务数（上限 14）：起步那一次落在几个 16.7 ms 格里取决于那一帧多长，格数判据在改后偶尔 4 格，不稳。

## 回归（远端）

- `remote-reg-2`：186 + 121 + 16d，<pruned>（产品代码与 HEAD 相同，`git diff --stat <pruned> HEAD -- src` 为空），22 passed。
- 186 的断言（根节点不被设 `inert`、不改 `style/class`、第一个 rAF 里淡出已起步、淡出中的菜单不接指针）全绿。

## 204（暂停用例 de-fixme）

`remote-204-2`（<pruned>，×10）：10/10 红，暖档露面后帧间隔 16–133 ms，超过 2 帧的个数 4。

来源（`224/runs/remote-204-2.*` 与 `red-7-art` 的 `rows`）：不是菜单。同一窗口里的光栅是
- 选歌页的层 `[622x638]` 约 32 ms、`[690x157]` 约 23–25 ms；
- 一块 1280×720 的整屏层（随舞台宽 1213 ↔ 1280 变，约 13–20 ms）；
- `[1280x88]`（工具栏）约 8 ms。

这些合起来约 80–100 ms。没有与 223 合并跑（223 在另一条线上）。

## 截图（三轮，亲眼看）

`224/shots/`：`base-070/150`（改前）、`wc-070/150`（只加 will-change）、`pad2-070`（右侧余量方案）、`final-030/070/110/150`（最终）。
最终 70 ms：面板标题、三个按钮、信息文字清晰，没有糊字；遮罩右边缘没有露缝；整体比居中偏左约 15 px（屏上），与预期的漂移一致；按钮行右端灰底到约 97.6% 宽，其后是遮罩黑底，没有露出游玩画面。口味上的最终取舍（漂移 25 px vs 光栅）由 所有者 定。

## impeccable

`node <插件>/cli/bin/cli.js detect --json src/screens/GameplayMenu.svelte`：返回 `[]`，零发现（`impeccable.json`）。静态模式只覆盖一部分规则。

## check

`npm run check` 退出码 0，末 20 行在 `check-tail.txt`。

## 旁支

1. 远端槽位 5 磁盘满（"No space left on device"，git <remote-runner> / bundle），早期 trace 读取失败（`browser.stopTracing: IO.read`）也出自同类；重排后落到别的槽位。
2. 选歌页的层在退场窗口里重新光栅约 80–100 ms（上面 204 一节），204 暂停用例要转绿得另开票处理。
3. 游玩屏里另有一块 1280×720 整屏层随舞台宽重光栅（`rows` 里 `1280x720 1213x720 1237x720`，约 13–20 ms），不是菜单。
