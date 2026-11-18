# c-stage：190 设置 / 偏移向导 / 首次运行打开关闭时 `.screen-stage` 的 `inert` 整树样式重算（收尾批次，2026-11-18）

分支 `impl/c-stage`。只做 190 一张票。证据在同名子目录 `c-stage/`。

## 核对

票面说法逐条对着当前代码核过：`src/App.svelte` 的 `.screen-stage inert={settingsOpen || offsetWizardOpen || firstRunState.open}` 属实（核对时在 1722 行）。官方没有对应物，票面这样说也对：官方浮层的 `BlockNonPositionalInput` 只挡输入，没有 DOM 可访问性树。

一处票面没写到、实测才发现的：**设置抽屉自己也有 `inert={!settingsShown}`**（`.settings-overlay`，约 1100 个元素），收起 / 展开各切一次。先只换舞台的，量下来关闭帧还是 6–12 ms，所以抽屉的一并换了（它在 c-stage 的范围内：设置面板打开 / 关闭路径）。

## 读数（远端 RTX 4090 D，Chromium；每个读数 3 次，`UpdateLayoutTree` 在点击后 150 ms 内的最大单次耗时，单位 ms）

用例 `tests/190-stage-inert.spec.ts` 的注解 `190-recalc-*`：抽屉先开关一次（已挂载），再各录一段 trace 量「开」与「关」。原始读数在 `c-stage/recalc-before.txt`、`recalc-stage-fix-only.txt`、`recalc-after.txt`。

| 舞台（元素数） | 动作 | 改前 | 只换舞台 | 舞台 + 抽屉（最终） |
| --- | --- | --- | --- | --- |
| 主菜单（84） | 开 | 15.5–16.8 | 15.3–15.6 | 14.9–15.2 |
| 主菜单（84） | 关 | 9.2–9.6 | 9.7–10.8 | **0.75–0.80** |
| 选歌页（541，十个谱面集） | 开 | 16.2–18.2 | 10.3–13.9 | 11.1–12.8 |
| 选歌页（541） | 关 | 16.0–34.2 | 7.6–12.1 | **0.62–1.08** |
| 游玩过渡屏（612） | 开 | 21.0–23.4 | 11.5–14.0 | 12.2–13.2 |
| 游玩过渡屏（612） | 关 | 12.7–14.7 | 5.9–7.7 | **0.64–0.72** |

**打开那一帧没有降到 4 ms 以下，这是坏消息**：改后「开」仍是 11–15 ms，元素数恒为 1117（= 抽屉自己，与舞台无关；主菜单只有 84 个元素也是 15 ms）。原因不在 `inert`：`data-shown` 把抽屉根的 `visibility` 从 `hidden` 翻成 `visible`，`visibility` 是继承属性，整个抽屉子树必须重算；`inert` 与它在同一帧里合并成一次重算，所以单拿掉 `inert` 看不出来（诊断 `c-stage/drawer-toggle-diag.log.txt`：同一抽屉上逐项强制重算，`inert` 开 / 关一次 7–15 ms，`data-shown` 冷启 14.5 ms，`aria-hidden` 0 ms，`pointer-events: none` 8–16 ms，`opacity` / `transform` 0.1–0.3 ms）。关闭一侧 `visibility` 有 600 ms 延迟，所以关闭帧的重算随 `inert` 一起消失（9–34 ms → <1.1 ms）。打开一侧要再降，得改抽屉的收起方式（不靠继承的 `visibility`），那是 123 / 124 的抽屉设计，不在 190 的范围，见旁支。

舞台那部分的节省（只换舞台一列 vs 改前）：选歌页开 −4…−6 ms、关 −8…−22 ms；游玩过渡屏开 −8…−10 ms、关 −7 ms。元素数越多省得越多；主菜单只有 84 个元素，节省不到 1 ms。

## 改动

`src/App.svelte`
- `.screen-stage` 不再设 `inert`。等价的三条（沿用 139 / 186 的做法）：
  - 读屏：`aria-hidden="true"`（`stageBlocked` 期间）；
  - 指针：全屏透明挡板 `.stage-blocker`（`z-index: 46`，在压暗层 45 与抽屉 47、工具栏 50、向导遮罩 48 / 55 之间），点击落在它上面，「点抽屉外面关抽屉」的文档级监听照常看到；
  - 键盘焦点：打开时把落在舞台里的焦点移走；开着期间焦点又进舞台（Tab 走进来、脚本聚焦）就送进浮层。设置抽屉自己的守卫原来就有，偏移向导与首次运行向导新加（送到向导里第一个可聚焦元素，不是只 `blur`：只 `blur` 的话 Tab 会一个一个走过舞台里几百个元素）。
- 抽屉 `.settings-overlay` 不再设 `inert={!settingsShown}`：收起后 `visibility: hidden`（等 600 ms 滑完）本来就把它摘出焦点、命中、读屏；滑出的 600 ms 里它还看得见，由 `aria-hidden`、焦点守卫（收起时移走焦点 + 抽屉上的 `focusin` 把焦点吹掉）、`.drawer-shield`（抽屉里的绝对定位挡板，只在收起态显示，CSS 选择器 `:not([data-shown='true']) > .drawer-shield`，跟着抽屉一起滑）补上。
- 注释里的「屏幕 `inert`」同步改过。

`tests/32c-settings-drawer.spec.ts` D 条：原断言 `.screen-stage` 有 `inert`，改为 `aria-hidden="true"` 且无 `inert`，工具栏不在 `aria-hidden` / `inert` 之下，关抽屉后 `aria-hidden` 撤回。

## 先红 → 改后

用例 `tests/190-stage-inert.spec.ts`（6 条）：主菜单 / 选歌页（十个谱面集）/ 游玩过渡屏三个舞台各开关一次设置抽屉；设置开着时点主菜单 logo；首次运行向导弹出与关闭；偏移向导（设置 → 音频 → 偏移调整）进出。判据（软断言，失败时 trace 读数照样落注解）：
1. 舞台根节点与抽屉的 `inert` 从没出现（MutationObserver）；
2. 打开期间舞台 `aria-hidden="true"`、焦点不在舞台里、`elementFromPoint` 的四个点不在舞台里、Tab 与 Shift+Tab 各 8 次焦点都不进舞台；关掉后 `aria-hidden` 撤回、挡板摘掉；
3. 抽屉滑出的 600 ms 里：不设 `inert`、`aria-hidden`、焦点不在里面、中心点命中是 `drawer-shield`、Tab 4 次进不去；
4. 设置开着时点主菜单 logo：设置关、主菜单仍是 `initial`（点击没穿到屏幕里）。这一条旧代码也绿（`inert` 同样挡得住），是防回归用的，不是先红用例。

- 先红一（旧代码，`c-stage-red-1`，提交 `9a08e072`）：5 红 1 绿，红在「舞台根节点不设 inert」。
- 先红二（只换舞台之后加抽屉判据，`c-stage-red-2`，提交 `432ff7cc`，×3）：12 红 6 绿；红的是抽屉 `inert`，绿的是首次运行向导与点 logo。
- 改前读数（旧 App + 软断言版用例，`c-stage-base-1`，×3）：15 红 3 绿；三个舞台各 3 次的 trace 读数落了注解。
- 改后（`c-stage-green-2`，提交 `<pruned>`，×3）：18 passed。并入集成分支最新（`c63c52db`）之后的结果见下面「回归」。

## 截图（三轮，亲眼看了 PNG，`c-stage/shots/` 未入库：体积大，只留文字结论）

方法：一次性截图 spec（`c-stage/shot-spec.ts.txt`），改前（`3da92409`，旧 App）与改后各一遍，同一页面、同一视口 1280×720；DPR 1 与 DPR 2。
- 第 1 轮（DPR 1，改前 / 改后成对）：主菜单 + 设置、偏移向导、首次运行向导、选歌页 + 设置（打开、Tab 三次后的焦点环、鼠标停在抽屉外卡片上、点抽屉外之后）、游玩过渡屏 + 设置。逐对看了主菜单 + 设置、偏移向导、首次运行向导、选歌页点抽屉外：版式、压暗、抽屉、焦点环位置一致，差别只在时钟、动画相位与选歌页随机选中的谱面集。
- 第 2 轮（DPR 2）：选歌页 + 设置、游玩过渡屏 + 设置改前 / 改后成对：抽屉内字形边缘、焦点环、压暗强度一致。
- 第 3 轮（改后，含抽屉改动）：Tab 三次后的画面（焦点环只在抽屉里，选歌页里没有焦点环）；抽屉关闭 250 ms 时的帧（挡板不画任何东西，抽屉已按 OutQuint 滑出大半）。
没有看出任何差别；这张票本来就不该有视觉差别。DPR 2 的「改后含抽屉改动」一轮没跑成（远端 / 本机浏览器队列太长，主动停掉了），抽屉改动的视觉由 DPR 1 第 3 轮覆盖。

## 门禁

- `npm run check`：并入集成分支 `f975e017`（提交 `3845ef36`）之后退出 0，9794/9794（`c-stage/check-tail.txt`）。
- impeccable `detect --json src/App.svelte`：`[]`（`c-stage/impeccable.json`）。

## 回归

存量 spec 受影响面：设置抽屉 / 向导 / 工具栏 / 浮层门 / 焦点 / 过渡屏相关（`git grep` 找用到 `toolbar-settings`、`first-run-setup`、`offset-wizard`、`settings-screen`、`screen-stage`、`screen-dim` 的 74 个 spec 里挑出 30 个）。
- 远端 `c-stage-reg-1`（提交 `<pruned>`）：`32b 32c 32d 32e 32f 41 09b 118 123 124-ux-perf` 132 passed、0 failed。
- 远端 `c-stage-reg-2b`（提交 `01674697`，最终代码）：`05b-main-menu-overlay-gating 05b-confirm-dialog-stacking 46a-a11y 16e-loader-settings 38f-global-actions 44e-ui-sounds-overlays 43l 49y 47o 16b-loader-flow 169 131 117 shell-toolbar-jukebox 50h-menu-parallax 42-confirm-dialog 16c-skip-intro 16d-restart-loader 34c-drag-drop-import 46i-dropdown` 两块合计 290 passed、0 failed（含 `42-confirm-dialog`，这次没红）。
- 远端 `c-stage-final-3`（`01674697`，190 本 spec ×5）：30 passed。
- 远端 `c-stage-final-4`（并入集成分支 `f975e017` 之后的 `3845ef36`；190 ×3、32c ×3、41 ×3）：159 passed、0 failed。
- 本机 `--gpu`（`node tools/local/e2e.mjs c-stage 42811 --gpu tests/190-stage-inert.spec.ts`，最终代码）：6 passed。

## 本机先发现、远端没发现的一处（已修）

抽屉挡板最初是 `z-index: 1`。本机跑到的失败：游玩过渡屏舞台下，抽屉滑出时探测点命中的是设置页里某个没有 testid 的子块——`SettingsScreen` 的侧栏、子面板、页眉带 `z-index: 1..3`，后面的兄弟盖过了挡板。远端 ×5 / ×3 恰好都没打到这种位置（探测点与动画相位的差别）。改为 `z-index: 100`（抽屉根是层叠上下文，数值只在抽屉内部比较），并把探测点从抽屉中心改成抽屉右缘内侧一点（慢机器上探测时抽屉可能已经按 OutQuint 大半滑出）。改后本机 6 passed、远端 30 passed。实际意义：挡板 z-index 偏低时，关抽屉后的 600 ms 里点到侧栏 / 页眉位置还能点中设置控件。

## 旁支（范围外）

1. 设置抽屉打开那一帧仍有 11–15 ms 的样式重算（1117 个元素，原因是继承属性 `visibility` 从 hidden 翻成 visible）。要降要改抽屉的收起方式：例如常驻 `visibility: visible`、靠挡板 + `aria-hidden` + 把 Tab 序挪出去，或 `content-visibility`（诊断里 `content-visibility: hidden` 的切换只花 0.8 ms，但打开时的布局成本没量）。`src/App.svelte` `.settings-overlay`（`data-shown` 的 `visibility`），123 / 124 的抽屉设计。官方 `SettingsPanel` 的进场是 `Show` 后加载分区，没有对应的整树样式重算问题，无官方依据可照。
2. `ModPresetColumn.svelte:581`（z-index 76）、`ModPresetPopover.svelte:163`（75）、`ConfirmDialog.svelte:437`（100）在舞台内、层级高于新挡板（46）：若设置在这些浮层开着时被打开（Ctrl+O 等），它们不再被 `inert` 挡住，仍可点。旧行为是可见但点不动。实际入口里没找到能同时出现的路径（工具栏在对话框开着时已 blocked，弹出层点外面就关），没做处理，只记一笔。
