# c-dropdown：143 设置下拉翻转 / 左缘 −44 px

分支 `impl/c-dropdown`。证据在同名子目录 `c-dropdown/`。

## 结论

票面的怀疑（「124 把推屏改成 transform，包含块变了」）**不成立**，按下面的核对跳过了「改定位基准」那条路；真正的原因是两件事：

1. **产品缺陷（已修）**：设置抽屉滑入（600 ms OutQuint 的 `transform` 动画）途中展开下拉，菜单按那一刻触发器的位置排版，而菜单挂在 `document.body` 下、`position: fixed`，之后不随触发器走。读数：菜单左缘 −44 / −82 / −126 px，触发器滑完在 170.6 px（红：`c-dropdown-red-1`，3/3）。
2. **测试竞态（已修）**：`46i-dropdown:162 / :186` 在抽屉滑入途中点触发器。Playwright `click()` 的稳定性检查第一次没过，重试时换了滚动对齐（`block:'end'`），触发器被滚到视口底部（top 664 / bottom 720），菜单于是翻到上方——不是产品翻错。`openSettings` 现在等抽屉滑完。

## 核对（对着当前代码与官方源码）

- 菜单挂在 `document.body`（`Dropdown.svelte` 注释与 `Dropdown.svelte:123`），不在推屏 `transform` 的子树里：包含块理论站不住。推屏的 `transform`（`App.svelte:1609`）作用在屏幕根上，菜单不是它的后代。
- 二分（远端，46i-dropdown 整份 ×2）：
  - `<pruned>`（123 之前）26/26 绿；
  - `625cef67`（123）26/26 绿；
  - `7f50d07a`（124 之前）26/26 绿；
  - `6542d9e3`（124）4 红（162、721 各 2 次）。
  - 引入提交是 124。124 做的是启动后空闲预挂载抽屉，加上推屏改 transform：预挂载后工具栏一点击滑入立刻开始（以前第一次点击要同步建整份设置 DOM，约 100 ms，滑入起点晚、测试的动作恰好落在滑完之后）。滑入途中交互因此变成常态。
- 官方：下拉菜单是 `Dropdown` 的子 drawable，随父级（抽屉）变换（`Dropdown.cs` / `OsuDropdown.cs`；本会话的 worktree 沙箱不让读 `../ppy-osu-ref`，这一条是按 46i 证据表 `46i-evidence/official-rules.md` 与 framework 的 drawable 树结构推的，没有逐行核源码），所以官方里菜单天然跟着抽屉动。我方 body 挂载是为了不被抽屉 `overflow` 截断，代价就是这一条，改成「逐帧跟随触发器」，保留 body 挂载。
- 翻转规则 `placeDropdownMenu`（先下、放不下再上、都放不下取宽侧）没动。

## 先红 → 改后

- 新增 `46i-dropdown:775`「设置抽屉滑入途中展开：菜单跟着触发器走，滑完后左缘与触发器对齐」（等抽屉位移在 −400…−60 之间再按 Enter；断言前提：展开那一刻触发器还要右移 >8 px，否则用例空转；断言：滑完后菜单左缘 = 触发器左缘 ±0.6、宽相等、完整可见）。
- 红：`c-dropdown-red-1`（`86673052`，远端 ×3）3/3 红，菜单左缘 −44.4 / −82.4 / −126.1。
- 改：`Dropdown.svelte` 新增 `followTriggerX()`：打开期间逐帧（rAF）读触发器的 `left`，与排版锚点的差 >0.01 px 就把菜单 `left` 与锚点的横坐标同步平移；纵向不跟。`onScroll` 判定前也先调一次，免得滑入中的抽屉先于 rAF 回调收到 scroll 时把「正在滑」当成「被滚走」而收起。
- 走过的弯路（已撤）：第一版同时跟随纵向位移，结果 `46i:676`「点击前刚滚过 / 之后真的滚走才关」×3 红、`46i:721` 超时：纵向位移只会来自滚动，该由 `triggerMoved` 收起，不能被我这一层吞掉。改成只跟横向后恢复（`c-dropdown-fix-2`：162 之外全绿）。
- 改后：`46i-dropdown` 整份远端 ×5：**70/70 绿**（`c-dropdown-fix-3`，`<pruned>`）。本机 `--gpu`：14/14。

## 回归面

远端 14 份（受 Dropdown 影响的存量 spec）：46a-a11y、123-settings-drawer、32b / 32c / 32d / 32f、22i、43f、44b、44e、43d、43h、39l、50d。
- 第一版代码（`09836d9f`，纵向也跟）：202/202 绿（`c-dropdown-reg-1`）。
- 终版（`<pruned>`，`c-dropdown-reg-2`）：243/243 绿（两块：202 + 41）。

## 视觉

`c-dropdown/shots/`（DPR 2，本机 `--gpu`，临时 spec 已删）：
- `start-1-mid.png`：抽屉还在滑（左缘 −）时展开，菜单与触发器同一偏移，贴在触发器下沿；
- `start-3-settled.png`：滑完，菜单与触发器左缘对齐；
- `end-2-later.png`：触发器在视口底部、菜单翻到上方，与触发器同列。
都亲眼看过，三张读数一致。动效本身（300 ms OutQuint 展开）没有改。

## impeccable

`impeccable detect --json src/shell/Dropdown.svelte` → `[]`（`143-impeccable.json`）。

## check（末尾）

见 `143-check-tail.txt`：9555 / 9555 通过，退出 0。

## 范围外

- `tests/46i-dropdown.spec.ts` 里其它直接点工具栏设置而不走 `openSettings` 的用例（如最后一条）没动，已 ×5 全绿。
- 其余 spec 里同样「点工具栏设置后立刻 `click()` 抽屉里的控件」的写法，遇到滑入途中的稳定性重试，也可能被 Playwright 换滚动对齐带偏；本段回归没出现，未改。
