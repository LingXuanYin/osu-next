# c-drawer：206 设置抽屉打开帧因根节点 visibility 翻转整树样式重算（收尾批次，2026-11-18）

分支 `impl/c-drawer`。只做 206 一张票。证据在同名子目录 `c-drawer/`。

## 核对

票面说法对着当前代码核过：`src/App.svelte` 的 `.settings-overlay` 基础样式 `visibility: hidden` + `transition: visibility 0s linear 600ms`，`[data-shown='true']` 时 `visibility: visible`，属实；`visibility` 是继承属性，打开帧整个抽屉子树（1117 个元素）重算。190 的实测（`c-stage.md`）：打开帧 11–15 ms，关闭帧因 600 ms 延迟与 `inert` 一起消失所以 <1.1 ms。官方 `SettingsPanel.PopIn` / `PopOut`（`SettingsPanel.cs:175-209`）只有位移与透明度，没有对应的整树状态翻转，票面说法成立。

## 做法

`.settings-overlay` 收起态从 `visibility: hidden` 换成 `content-visibility: hidden`：它不继承，只切根节点一个元素，子树不重算；跳过渲染的内容不可聚焦、不命中、不进可访问性树，对用户可见的效果与 `visibility: hidden` 一致。123 / 124 的位移、透明度、时长（600 / 300 ms）、OutQuint 缓动没动。

走过一条弯路：最初想沿用原来的 CSS 离散过渡（`transition: content-visibility 0s linear 600ms allow-discrete`）做「滑出期间仍画、播完再摘」。本机实测收起后 250 ms 抽屉已整个消失（`content-visibility` 的离散过渡在这版 Chromium 里没起到延迟作用）。改为 `drawerAnimator.ts` 的 `slideDrawer` 在收起时写 `data-leaving="true"`，两条动画都播完（且期间没被新的 `slideDrawer` 顶掉）才清掉；CSS 里 `[data-shown='true']`、`[data-leaving='true']` 都是 `content-visibility: visible`。展开时立即清掉标记。

改动文件：`src/App.svelte`（样式与注释）、`src/settings/drawerAnimator.ts`、`src/settings/SettingsScreen.svelte`（一处注释措辞）、`tests/190-stage-inert.spec.ts`。

## 先红 → 改后

`tests/190-stage-inert.spec.ts` 的 `settingsRound` 追加软断言：三个舞台下，点击设置后 150 ms 内最大单次 `UpdateLayoutTree` < 3 ms。

- 先红（`c-drawer-red-1`，提交 `30b5c93a`，旧 App，×3）：9 红 9 绿。红的是三个舞台各 3 次的打开帧读数（单位 ms，`c-drawer/recalc-before.json`）：主菜单 15.2–21.6，选歌页 12.6–14.5，游玩过渡屏 11.1–12.4，元素数恒 1117；关闭帧 0.5–0.8。绿的是点 logo 与偏移向导、首次运行向导。
- 改后（`c-drawer-green-2`，提交 `a56dd4a1`，×3）：18 passed。打开帧读数（`c-drawer/recalc-after.json`）：主菜单 1.04–1.43，选歌页 0.95–1.01，游玩过渡屏 0.96–1.03；关闭帧 0.5–1.14。

## 截图（本机 `--gpu`，PNG 未入库；只列亲眼看过的）

一次性 spec（只在本地跑过，不入库，已删）：主菜单上开 / 滑出中 / 关 / 再开。
- DPR 1（改后）看过：打开 150 ms、打开停稳、关闭 60 ms 处（另有一张更早一轮的 250 ms 处）、关闭后、关后再开。打开 150 ms 抽屉滑入接近到位；停稳后侧栏、搜索框焦点环（打开即聚焦搜索框照常，说明 `content-visibility` 翻回 visible 之后聚焦没落空）、压暗与 190 之前一致；关闭 60 / 250 ms 处抽屉已大半滑出（OutQuint 前段很快），左缘留一条暗边；关闭后画面干净；再开与第一次打开一致。
- DPR 2（改后）看过两张：打开停稳、关后再开。字形边缘、焦点环、压暗与 DPR 1 一致，两张彼此一致。
- 没看的：DPR 2 的打开 150 ms、关闭中、关闭后；改后版本的「未打开」基线帧。没有改前改后的成对截图：这张票只换收起的实现方式，视觉上的判据靠读数（`content-visibility` 在滑出期间为 visible，108 ms 处读到；滑完为 hidden）。
- 没有看出视觉差别。
- 过程注：本机第一次探针失败是因为探针排在截图之后，截图在负载高时耗时超过 600 ms，读到的是滑完之后的状态；探针挪到截图之前后通过。更早一版（CSS 离散过渡）在 250 ms 处抽屉已整个消失，那一张图是空画面，所以换了做法（见「做法」）。

## 门禁

- `npm run check`：并入集成分支最新（`04bbeb8a`，合并提交 `f0222758`）之后退出 0，9803/9803（`c-drawer/check-tail.txt`）。
- impeccable `detect --json src/App.svelte`：`[]`（`c-drawer/impeccable.json`）。

## 回归（远端 RTX 4090 D）

受影响面：设置抽屉 / 向导 / 浮层门 / 焦点 / 工具栏相关。
- `c-drawer-reg-1b`（`a56dd4a1`）：`32c 123 124-ux-perf 131 17e 32b 32d 32e 32f` 112 passed。
- `c-drawer-reg-2b`（`a56dd4a1`）：`41-first-run 118 05b-main-menu-overlay-gating 46a-a11y 16e 38f 44e 09b-audio-offset 190` 151 passed。
- `c-drawer-final-1`（并入集成分支最新 `04bbeb8a` 之后的合并提交 `f0222758`；190 ×3、32c ×3、123 ×3）：132 passed，0 failed（`gate/c-drawer-final-1.log`，09:19 跑完，leader 转告核到）。

## 旁支（范围外）

1. `SettingsScreen.svelte:2032-2069` 的分区淡出、子面板滑入也用 `visibility` 的延迟过渡（`visibility 0s linear var(--sp-sections-out-ms)` 等）。这些元素只是抽屉内部的子块，不是整棵抽屉根，本票量到的打开帧已 ~1 ms，没有证据表明它们造成可观的重算，未动。
2. `content-visibility` 的 `allow-discrete` 过渡在当前 Chromium 下不能做「延迟生效」（本机实测收起 250 ms 时已消失）。全仓若有别处用 `content-visibility` + 离散过渡的，同样会有这个问题；这次只在抽屉用到，用动画结束回调代替。
