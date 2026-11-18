# c-drawer：206 设置抽屉打开帧因根节点 visibility 翻转整树样式重算（收尾批次，2026-11-18）

分支 `impl/c-drawer`。只做 206 一张票。证据在同名子目录 `c-drawer/`。

## 核对

票面说法对着当前代码核过：`src/App.svelte` 的 `.settings-overlay` 基础样式 `visibility: hidden` + `transition: visibility 0s linear 600ms`，`[data-shown='true']` 时 `visibility: visible`，属实；`visibility` 是继承属性，打开帧整个抽屉子树（1117 个元素）重算。190 的实测（`c-stage.md`）：打开帧 11–15 ms，关闭帧因 600 ms 延迟与 `inert` 一起消失所以 <1.1 ms。官方 `SettingsPanel.PopIn` / `PopOut`（`SettingsPanel.cs:175-209`）只有位移与透明度，没有对应的整树状态翻转，票面说法成立。

## 做法

`.settings-overlay` 收起态从 `visibility: hidden` 换成 `content-visibility: hidden`：它不继承，只切根节点一个元素，子树不重算；跳过渲染的内容不可聚焦、不命中、不进可访问性树，对用户可见的效果与 `visibility: hidden` 一致。123 / 124 的位移、透明度、时长（600 / 300 ms）、OutQuint 缓动没动。

走过一条弯路：最初想沿用原来的 CSS 离散过渡（`transition: content-visibility 0s linear 600ms allow-discrete`）做「滑出期间仍画、播完再摘」。本机实测收起后 250 ms 抽屉已整个消失（`content-visibility` 的离散过渡在这版 Chromium 里没起到延迟作用）。改为 `drawerAnimator.ts` 的 `slideDrawer` 在收起时写 `data-leaving="true"`，位移动画（600 ms，比透明度的 300 ms 长）播完才清掉（且期间没被新的 `slideDrawer` 顶掉）；CSS 里 `[data-shown='true']`、`[data-leaving='true']` 都是 `content-visibility: visible`。展开时立即清掉标记。清除的触发最初用 `animation.finished` 这个 Promise，后来发现有一条路径不会 resolve，改成 `finish` 事件，见下一节。

改动文件：`src/App.svelte`（样式与注释）、`src/settings/drawerAnimator.ts`、`src/settings/SettingsScreen.svelte`（一处注释措辞）、`tests/190-stage-inert.spec.ts`、`tests/206-drawer-leaving.spec.ts`（新）。

## 抽屉卡在 `data-leaving` 不收起（DPR 2 补拍时发现，已修）

现象：补拍截图时，滑出的动画走完了（`getAnimations()` 为空），抽屉却一直是 `data-leaving="true"`、`content-visibility: visible`，1300 ms 后还是。后果：抽屉透明、在视口外，但子树一直参与渲染，等于退回 206 之前「收起后还在付渲染成本」，也就是 `content-visibility: hidden` 没生效；不影响可见性与命中（`aria-hidden`、挡板、透明度 0 仍在）。

先核了真实玩家的路径对不对得上（用旧代码，`c-drawer-red-2`，提交 `327530a6`，`tests/206-drawer-leaving.spec.ts` ×3）：
- 收起中途重新打开、再立刻关上：3 次全绿。这条路径里旧动画被 `cancel()`，`finished` reject，被 `() => {}` 吃掉；新的 `slideDrawer(true)` 先删 `data-leaving`，再关时起新一组动画、新的 Promise，旧回调里 `running.get(el) === animations` 不成立，不会误清。
- 连点开关（七次，间隔 40–160 ms）：3 次全绿，停手后状态与最后一次点击一致。
- 动画被暂停并跳时间（`pause()`、`currentTime = 300`、再 `play()`）后放行：3 次全红，停在 `data-leaving`。
- 标签页切到后台：没有单独测。依据只是推断：时间线照走，回到前台的下一次渲染更新里 `finish` 事件与 Promise 都会触发，不属于「永不 resolve」那一类。这一条是推断，没有实测。

所以票面推测的「收起中途重开 / 连点」不会让抽屉卡住；卡住的只有「动画被暂停或跳时间之后再放行」，这是开发者工具的动画面板、自动化截图定格动画时会走的路径，普通玩家操作碰不到。原因（实测，不是推测）：先排除了一个我最初的猜测——「Chromium 在 pause / seek 之后替换了 `finished` 的 Promise」。单独拿一条动画试（`pause()` + `currentTime` + `play()`），先取到的 Promise 是同一个对象、照常 resolve、`finish` 事件照常触发，所以不是这样。再在真实抽屉上、旧代码下给每条 `animate()` 的 `finished` 与 `finish` / `cancel` 事件打日志（一次性 spec，不入库）：抽屉收起时有两条动画，位移 600 ms 与透明度 300 ms。定格脚本对 `getAnimations()` 的每一条做 `pause()` 再 `currentTime = 300`：位移停在中途，**透明度那条 300 ms 的被直接拨到终点**，停在「暂停、停在终点」的状态；这种动画不再算「当前 / 生效中」，`getAnimations()` 不再列出它。放行脚本对 `getAnimations()` 逐条 `play()`，于是只放行了位移那一条（日志里放行时只有 `paused@300` 一条），透明度那条永远停着，它的 `finished` 既不 resolve 也不 reject、也没有事件。旧代码用 `Promise.all([位移.finished, 透明度.finished])`，被这条永远不结算的 Promise 拖住，`data-leaving` 清不掉。日志里位移那条（`a5(600)`）放行后 resolve 了，只有 `a6` 从头到尾没有任何结算记录（`a5` / `a6` 是按创建顺序对应位移 / 透明度，这个对应是我按顺序推的，日志本身没标目标属性）。
结论：这是「有人把透明度动画暂停在终点、之后又没把它放行」才会出现的状态，开发者工具的动画面板拖时间轴、自动化脚本定格都可能这样；普通玩家的开 / 关 / 连点 / 中途反向都碰不到（上面三条实测）。修法顺带把触发条件放宽成只看位移那一条（它比透明度长，播完即两条都播完）。

修法：位移动画上挂 `finish` 事件监听，不再用 `Promise.all` 等两条；位移动画自然走完时事件照常触发，被 cancel 时不触发。代码注释里原先写的「Promise 在 Chromium 里不会再 resolve」不准确，同时改成上面的实际原因（见提交说明）。改后（提交 `6d133c56`）本地诊断读数：放行后 394 ms 时动画还在跑，400 ms 起 `cv=hidden`、`leaving` 清掉。

先红 → 改后：
- 先红（远端 `c-drawer-red-2`，提交 `327530a6`，旧代码，×3）：9 条里 3 红 6 绿，红的是「动画被暂停 / 跳时间之后放行」三次；两条真实玩家路径全绿（见上）。
- 改后（`c-drawer-final-2`，提交 `6d133c56`）：`206-drawer-leaving` ×3 全绿，随同的 190 / 32c / 123 一并 141 passed，见「回归」。

## 先红 → 改后

`tests/190-stage-inert.spec.ts` 的 `settingsRound` 追加软断言：三个舞台下，点击设置后 150 ms 内最大单次 `UpdateLayoutTree` < 3 ms。

- 先红（`c-drawer-red-1`，提交 `30b5c93a`，旧 App，×3）：9 红 9 绿。红的是三个舞台各 3 次的打开帧读数（单位 ms，`c-drawer/recalc-before.json`）：主菜单 15.2–21.6，选歌页 12.6–14.5，游玩过渡屏 11.1–12.4，元素数恒 1117；关闭帧 0.5–0.8。绿的是点 logo 与偏移向导、首次运行向导。
- 改后（`c-drawer-green-2`，提交 `a56dd4a1`，×3）：18 passed。打开帧读数（`c-drawer/recalc-after.json`）：主菜单 1.04–1.43，选歌页 0.95–1.01，游玩过渡屏 0.96–1.03；关闭帧 0.5–1.14。

## 截图（本机 `--gpu`，PNG 未入库；只列亲眼看过的）

一次性 spec（只在本地跑过，不入库，已删）：主菜单上开 / 滑出中 / 关 / 再开。
- DPR 1（改后）看过：打开 150 ms、打开停稳、关闭 60 ms 处（另有一张更早一轮的 250 ms 处）、关闭后、关后再开。打开 150 ms 抽屉滑入接近到位；停稳后侧栏、搜索框焦点环（打开即聚焦搜索框照常，说明 `content-visibility` 翻回 visible 之后聚焦没落空）、压暗与 190 之前一致；关闭 60 / 250 ms 处抽屉已大半滑出（OutQuint 前段很快），左缘留一条暗边；关闭后画面干净；再开与第一次打开一致。
- DPR 2（改后）早先看过两张：打开停稳、关后再开。字形边缘、焦点环、压暗与 DPR 1 一致，两张彼此一致。
- **DPR 2 成对补拍（leader 要求；改前 / 改后各四帧，列出的每一对都亲眼看过；300 ms 那一对来自更早一次同 spec 的运行，那时改后还是 `finished` Promise 版，画面同理）**：动画用 `currentTime` 定格，帧与负载无关。改前 = `30b5c93a` 的 `App.svelte` / `drawerAnimator.ts` / `SettingsScreen.svelte` 临时换入（`7769ee21` 并入 190 之后这三个文件的抽屉部分与它一致），拍完用 `git checkout HEAD --` 还原；改后 = 当前树。
  - 打开动画中途（动画时间 100 ms，位移 −214.9 px、透明度 0.87）：改前 / 改后，抽屉左侧被视口裁掉的位置、右缘、焦点环（搜索框紫色环）、压暗强度一致。
  - 滑出中途 100 ms（位移 −319 px、透明度 0.13，真正的「中途」帧）：改前 / 改后，抽屉轮廓与内容淡出程度一致，左缘留一条暗边。
  - 滑出 300 ms（位移 −517.7 px、透明度 0）：改前 / 改后都只剩视口左缘一条细暗边——按官方时序此时透明度早已淡到 0、位移已走完 97%（OutQuint），所以这一帧本身看不出多少东西；要看「滑出中途」以上一条 100 ms 为准。
  - 关闭后：改前 / 改后画面一致，抽屉不可见，鼠标停在抽屉原位（x=160 y=360）。读数：`elementFromPoint` 命中的是主菜单的 `.mm-row`，不在 `.settings-overlay` 里；在该点真点一下，捕获阶段读到的点击目标在 `.screen-stage` 里。改后此时 `cv=hidden`、`leaving` 已清掉；改前是 `visibility: hidden`。
  - 两边的差别只有时钟、提示条（随机出现 / 淡入相位）与三角背景相位。
- 没看的：DPR 1 下改前 / 改后的成对帧（DPR 1 只看了改后）。
- 没有看出视觉差别。
- 过程注：本机第一次探针失败是因为探针排在截图之后，截图在负载高时耗时超过 600 ms，读到的是滑完之后的状态；探针挪到截图之前后通过。更早一版（CSS 离散过渡）在 250 ms 处抽屉已整个消失，那一张图是空画面，所以换了做法（见「做法」）。

## 门禁

- `npm run check`：最终提交 `6d133c56`（含并入集成分支 `04bbeb8a` 的合并提交 `f0222758`）上退出 0，9803/9803（`c-drawer/check-tail.txt`）。
- impeccable `detect --json src/App.svelte`：`[]`（`c-drawer/impeccable.json`）。

## 回归（远端 RTX 4090 D）

受影响面：设置抽屉 / 向导 / 浮层门 / 焦点 / 工具栏相关。
- `c-drawer-reg-1b`（`a56dd4a1`）：`32c 123 124-ux-perf 131 17e 32b 32d 32e 32f` 112 passed。
- `c-drawer-reg-2b`（`a56dd4a1`）：`41-first-run 118 05b-main-menu-overlay-gating 46a-a11y 16e 38f 44e 09b-audio-offset 190` 151 passed。
- `c-drawer-final-1`（并入集成分支最新 `04bbeb8a` 之后的合并提交 `f0222758`；190 ×3、32c ×3、123 ×3）：132 passed，0 failed（`gate/c-drawer-final-1.log`，09:19 跑完，leader 转告核到）。

- `c-drawer-red-2`（`327530a6`，旧代码，206-drawer-leaving ×3）：3 failed、6 passed，红的是「动画被暂停 / 跳时间之后放行」三次。
- `c-drawer-final-2`（`6d133c56`；206-drawer-leaving、190、32c、123 各 ×3）：141 passed，0 failed（`gate/c-drawer-final-2.log`，10:10 跑完）。
- 之后又并入集成分支最新（`<pruned>`），并只改了 `drawerAnimator.ts` 里一处注释的措辞（行为不变）；并入后重跑 `npm run check`，结果见下一行。远端没有为这次并入再跑。
- 并入后（`1db5fc6f`）的 `npm run check`：退出 0，9803/9803（`c-drawer/check-tail.txt`）。

## 旁支（范围外）

1. `SettingsScreen.svelte:2032-2069` 的分区淡出、子面板滑入也用 `visibility` 的延迟过渡（`visibility 0s linear var(--sp-sections-out-ms)` 等）。这些元素只是抽屉内部的子块，不是整棵抽屉根，本票量到的打开帧已 ~1 ms，没有证据表明它们造成可观的重算，未动。
2. `content-visibility` 的 `allow-discrete` 过渡在当前 Chromium 下不能做「延迟生效」（本机实测收起 250 ms 时已消失）。全仓若有别处用 `content-visibility` + 离散过渡的，同样会有这个问题；这次只在抽屉用到，用动画结束回调代替。
