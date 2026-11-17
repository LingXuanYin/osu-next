# c-mmbtn2：187 主菜单按钮的屏上宽 / 布局宽口径

分支 `impl/c-mmbtn2`，基于集成分支 0c7f4e53。

## 结论

- 第 1 条（宽度口径）：做了。先红后绿。
- 第 2 条（点击帧 `focus()`）：**核对不成立，撤回**。远端 ×20 改前改后对照，`focus({ preventScroll })` 对每帧布局数没有可测的影响。182 判据没有收紧到 1.1（收紧后暖档 2/20 红，改不改 focus 都一样），保持 1.15。

## 核对（当前代码）

- `MainMenuButton.svelte` 的 `frame()`：读取段读 `getBoundingClientRect().width`（屏上宽），再与 `initialPx()`（布局空间）比。舞台（`.screen-fit`）缩放在 Initial 态与工具栏滑动中是 `liveMenuUnit()/menuUnit()`，实测 1.05495（1280×720，工具栏收起：1/0.9375 对 u = 0.8887）。brief 说得对。
- `resizeTo()`：把屏上宽当布局 px 写进 `style.width`。brief 说得对（先红的 187 spec 读到：钉之前 150.00 px，钉之后 158.24 px，差 5.49% = 舞台缩放）。
- 同一类口径错误还在三处：`handleClick()` 的点击门槛、退场起点 `exitStartWidth`、悬停门槛（经 `frame()` 的 `width`）。一并改。
- 官方：`MainMenuButton.cs:301-305`（`content.Alpha = clamp((background.Width / initialSize.X - 0.5) / 0.3)`）、`:297`（`background.Width / initialSize.X >= 0.8`）、`:229`、`:241-242`（`ResizeTo`）都在同一个布局空间。

## 做了什么（第 1 条）

`MainMenuButton.svelte`：新增 `stageScale() = liveMenuUnit() / menuUnit()`；读取段一次读出 `{ screenWidth, scale }`（同一读取里取，二者都是上一帧写完的状态），`frame()` 里 `measured = screenWidth / scale`；`resizeTo` 起点、`handleClick` 门槛、`exitStartWidth` 都除以 `stageScale()`。标签透明度、`is-pressable`、悬停门槛、`lastWidth` 因此全部是布局空间的比值。

测试：
- `tests/05f-main-menu-fill-shadow.spec.ts` U7：录制每帧再记 `.screen-fit` 的 scale，期望值改成 `(屏上宽 / scale / INITIAL_WIDTH - 0.5) / 0.3`（官方 `MainMenuButton.cs:301-305` 同一空间）。
- 新增 `tests/187-menu-button-layout-space.spec.ts`：Ctrl+T 收起工具栏、舞台缩放 1.055 的静止态，悬停开始 / 结束时在 `resizeTo` 钉住宽度那一刻（MutationObserver 微任务）量，屏上宽与钉之前上一帧的宽相对差 < 0.5%。

## 先红 / 改后

| 用例 | 先红（5b0dbb08，仅测试） | 改后（d552ef8f / 53809440） |
| --- | --- | --- |
| 187 悬停钉宽 | 红：「悬停开始：钉之前 150.00 px，钉之后 158.24 px（内联 150px，舞台缩放 1.055）」 | 绿（在 reg-1 清单里，见下） |
| 05f U7 | 红：第 2 轮 t=266 ms 宽 86.2，标签透明度 0.355（按布局空间按布局空间应为 0.25） | 绿（远端 c-mmbtn2-green-2，1 passed） |

先红日志 `c-mmbtn2-red-1.log`、`c-mmbtn2-red-2.log`，改后 `c-mmbtn2-green-2.log`、`c-mmbtn2-reg-1.log`（均在 `<repo>/<gate-dir>/`）。

注：先红时 187 是「钉之后的屏上宽 / 钉之前」，红的原因是写进内联样式的是屏上宽 150，而布局宽应为 142.2（屏上 150.0）。

## 第 2 条：focus() 对照（远端 ×20，每轮 3 条用例）

| 版本 | 暖（指针移开）平均每帧布局 | 超过 1.1 的轮数 | 冷 |
| --- | --- | --- | --- |
| 改前（只收紧判据到 1.1，82189209） | 红 2/20，读数 1.11 / 1.11 | 暖 5/40、暖停 3/20 | 0/20，max 1.10 |
| 改后（加 `preventScroll`，d552ef8f） | 红 2/20，读数 1.13 / 1.12 | 暖 6/40、暖停 4/20 | 0/20，max 1.09 |

逐帧多一遍布局的位置（每 50 ms 一格，按 `atMs`）两边几乎相同：50–150 ms、250–300 ms、400–450 ms、500–600 ms，大约每 150 ms 一簇，不是点击那一帧独有。所以：
- `focus()` 不是 182 判据取 1.15 的来源（至少不是主要的）。第二条改动无现象为证，撤回（commit 53809440 一并撤回收紧判据）。
- 182 判据维持 1.15，不收紧到 1.1。多出来的每帧第二遍布局另有来源，见返回里的范围外发现。

官方点击后焦点去向：官方 `ButtonSystem` / `MainMenuButton` 没有键盘焦点（无对应物；本仓 `focus()` 是 a11y 补充，`MainMenu.svelte:245`），所以没有官方依据可改它的语义。

## 截图三轮（本机 `--gpu`，DPR 2，1280×720，`.tmp/c-mmbtn2-shots/`，脚本 `.tmp/c-mmbtn2-tmp/shot.tmp.mjs`）

1. 工具栏全显、展开：按钮宽 142.2（舞台缩放 none，u = 0.8887），标签完整，楔形与 logo 对位。
2. 工具栏收起（舞台 1.05495）：展开 150.0（= 142.2 × 1.055），悬停 225.0（= 1.5 × 150），离开回到 150.0，无跳变，标签不透明。
3. 展开途中：125.0 → 142.2 单调，没有回跳。

亲眼看过 PNG：楔形、图标、标签对位正常，悬停放大后的紫色楔形边缘与官方的斜切一致。

## impeccable

`detect --json` 对 `MainMenuButton.svelte`、`MainMenu.svelte`：`[]`、`[]`（`c-mmbtn2/impeccable.json`）。

## check

见 `c-mmbtn2/check-tail.txt`（末尾 20 行）。

## 回归（远端，提交 53809440，`c-mmbtn2-reg-1`）

清单 22 项：`tests/05*.spec.ts`（15 个）、118、131、155、170、182 ×2、187。结果：块 1 75 passed；块 3 2 passed；块 2 67 passed、1 failed。唯一的红是 `131-toolbar-offset-follow.spec.ts:102`（「舞台曲线误差 0.102」，采样稀疏的瞬态）。

131:102 与本票无关，对照：`--repeat-each=8`，改后 53809440 7 failed 1 passed，**基线 0c7f4e53 8 failed**，全部是同一条断言「滑动中途的采样数 ≥ 3」（`c-mmbtn2-131-after.log`、`c-mmbtn2-131-base.log`）。成批 ×N 冷启动时这条在基线上就红，和我的改动无关（范围外，见返回）。

187 spec、U7、182（1.15）、05 系列、118、155、170 全绿。`npm run check` 退出 0（单测 9769/9769）。
