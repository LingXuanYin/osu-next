# c-drawerwarm2：280 抽屉预编副本的焦点与所在屏

分支 `impl/c-drawerwarm2`。证据在同名子目录（`red-remote-x3.txt`、`green-remote-x3.txt`、`check-tail.txt`、`impeccable-App.json`）。

## 核对（对当前代码与官方源码）

- 票面说法成立。`App.svelte` 的 190 守卫（抽屉收起期间 `focusin` 即 `blur()`）与 `drawerAnimator.ts` 里 230 的 `prewarmDrawerFocus`、253 副本的 `search.focus()` 同在一个同步段，守卫在 `focus()` 的事件派发里就把焦点收走：远端读数，改前 document 冒泡阶段的 `focusin` 监听读到搜索框已不是 `activeElement`（230 预热的那一次与副本里的那一次都是）。
- 230 的 `prewarmDrawerFocus` 同样被吞：票面里「可能」的猜测成立，而且它连 `:focus` 样式也没算过，`focus()` 只标脏。
- 搜索框没有自带焦点样式，吃的是 `app.css` 全站 `:focus-visible` 环（`outline: 2px solid var(--focus-ring)`）。
- 副本不看屏：`prewarmDrawerRaster` 由 `warmDrawerLayout` 的「分区挂齐」那一次调用起，之后与屏幕无关。

## 做法

- `drawerAnimator.ts`：预编自己聚焦时登记目标（`warmFocusTarget`，导出 `isDrawerWarmFocus`），守卫只对登记的那一个元素放行，别的元素与登记之外的 `focusin` 照旧 blur，190 对真实焦点的保护没有削弱。没走「给副本加焦点态样式类」：`:focus-visible` 不能被类伪造，类名样式算到的也不是浏览器的焦点态。
  - 230 的同步预热：登记、聚焦、读一次 `outline-style`（强制带焦点态重算样式）、失焦、撤销登记，同一个同步段，没有按键能插进来。
  - 253 副本：登记、聚焦、持有两帧让焦点环真的被光栅，再释放。持有期间按键会落进看不见的输入框（最长约 33 ms）；每次聚焦前仍先查页面没有别的焦点；撤副本（打开抽屉、离开所在屏）时在 undo 里释放。
  - `prewarmDrawerRaster` 加 `signal`：每个等待之后看一眼，副本里的 `aborted()` 也看它；做完一整套的入口直接返回。
- `App.svelte`：守卫里加 `isDrawerWarmFocus` 放行；`warmDrawerLayout` 挂齐后只置 `drawerRasterReady`，由新的 effect 管副本：只在 `screen.name` 为 `menu` / `select` 时启动，cleanup 立刻 `abort()` 并 `cancelDrawerGhost`（行内样式、`data-leaving`、搜索框焦点全部还原），回到这两屏时重新排上。主菜单进选歌页的 `rasterScreen` 不变，副本不被打断。
- 官方没有对应物：官方抽屉常驻已布局，程序随素材启动时编过（`SettingsPanel.cs:181-185`、`:190-191` 只定「收起后不拿焦点」）。

## 先红 / 改后（远端 ×3，RTX 4090 D）

用例：`tests/280-drawer-prewarm-focus-and-screen.spec.ts`
1. 焦点预编：document 冒泡 `focusin` 读到搜索框仍持有焦点（230 预热那次与副本那次各一）；副本运行期间有帧「搜索框持有焦点且 `outline-style: solid`」。
2. 所在屏：选好谱面、副本开始后立刻开局，过渡屏与游玩屏上抽屉没有 `opacity: 0.001` / `data-leaving` / 完成标记，游玩屏在场的每一帧都没有副本；暂停退出回选歌页后副本续上并走完。

- 改前（`7c875df9`，只有 spec）：6 failed。1 红在「230 预热聚焦之后搜索框仍持有焦点」，2 红在「游玩过渡屏上抽屉没有预编副本的痕迹」。
- 改后（`0cbbd80a`）：6 passed。读数：`focusins=[{held:true,ghost:false},{held:true,ghost:true}]`，`ringFrames=2`，副本帧 100–101，`ghostFramesOffScreen=0`。
- 中途一次改后红（`5846e881`）是用例自己的退出路径写错（过渡屏放行后 Esc 是暂停，要点 `pause-quit`），产品断言都过了；已改 spec，改后 spec 对改前 src 的先红没有重跑（断言内容未变，红的那一句在改的那一段之前）。
- 单测 `drawerAnimator.test.mts` 加 3 条（登记放行顺序、登记只给预编自己那一次、页面已有别处焦点时不聚焦）。

## 回归与检查

- `npm run check` 退出 0（并入集成分支 `0f2fcc52` 之后，9941 条单测全过），末尾见 `check-tail.txt`。
- impeccable `detect --json src/App.svelte`：`[]`。本票没有可见界面改动（副本是 `opacity: 0.001`），没有截图轮次。
- 远端回归清单 190 / 230 / 253 / 278 / 123 / 206 / 05f：见下方「回归结果」。

## 回归中暴露的第二个缺陷（已修）

第一轮回归（`5846e881`）123 的 B 红一次，第二轮（并入后 `9f3d1297`，123 ×3）I 红一次，症状相同：设置已开，Esc 关不掉（搜索框没有焦点）。隔离 B ×5 改前改后各 5/5 绿，所以先按负载挂着，没有放过：

- 原因：副本持有搜索框焦点的那两帧里玩家打开设置，`slideDrawer` → `cancelDrawerGhost` 撤副本（undo 里已释放焦点），抽屉的 `handleOpened` 随后给同一个搜索框真实焦点；副本那条异步流程两帧之后醒来，又无条件 `releaseWarmFocus` → `blur()`，把真实焦点收走。
- 先红：`tests/280` 第三条（探针在副本持有焦点的那一帧里从页内点工具栏「设置」，1 秒后断言搜索框持有焦点且 Esc 关得掉）。远端 ×3：改前（`efaebfd9`）3 红，`focusOnSearch: false`；改后（`13b9c78a`）全绿。
- 修：醒来之后 `if (!aborted()) releaseWarmFocus(search)`。

## 回归结果（最终提交 `13b9c78a`，远端 RTX 4090 D）

- `tests/280` ×3：9 passed（`green3-remote-x3.txt`）。
- 190 / 230 / 253 / 278 / 123 / 206 / 05f 各一遍：53 passed（`reg3-remote.txt`）。
- 123 整份 ×3：改后 39 passed，集成分支基线（`0f2fcc52`）同样 39 passed（`r123-fixed-x3.txt`、`r123-base-x3.txt`）。
- 另有一次 123 的 K 红（`r123b`，`13b9c78a`，同一提交其余 38 绿）：失败在 `gotoSongSelect` 里点 `menu-button-play`，按钮「不稳定 → 不可见」（主菜单在空闲后自动收起），还没碰设置抽屉；与另外两个 123 ×3 同时在远端跑时出现，重跑 ×3 绿。判负载，不归本票。
- 本机没有跑 e2e（本票无可见界面改动，无截图轮次；远端结果作验收依据）。

## 旁支

- 副本持有焦点的两帧里，用户按键会进入隐藏输入框：已把窗口压到两帧、先查页面无焦点，仍留着。要彻底消除得改成不靠真实焦点，目前没有办法让 `:focus-visible` 在不聚焦时生效。
