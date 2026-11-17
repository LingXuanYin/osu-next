# 163：点 logo 后工具栏第一次出现那一帧 48–58 ms（强制样式与布局）

**Status:** done

**类别**：bug（流畅度） · **区域**：外壳工具栏 / 主菜单
**来源**：c-perfx（152/155，2026-11-17）的范围外发现，见 `close-2026-11-14/c-perfx.md`。

## 现象

- 155 改完之后，点击后主线程上最长的任务是 200 ms 时工具栏第一次出现的那一帧：48–58 ms，其中强制样式与布局约 36 ms，在 `App.svelte` 的 `applyToolbarStep`。出现的时机照官方 `ButtonSystem.cs`，点击后 200 ms 才显示工具栏，时机本身不改。
- 冷浏览器、菜单一出现就点时，点击处理本身要 58–88 ms（3 次 trace 里有 2 次），其中强制布局 26 ms。实现方推断与 `MainMenu.svelte` `handleActivateLogo` 里的 `buttonEls[1]?.focus()` 有关，没有核实。

## Agent Brief

**Category:** bug
**Summary:** 用 trace 定位两处强制同步布局：先读后写、在动画帧里读几何、`focus()` 触发滚动入视等。改成不强制布局的写法，例如用 transform 驱动工具栏的出现、`focus({ preventScroll: true })`、把几何读取挪出写入之后。时机、曲线、焦点落点照旧。
**Acceptance criteria:**
- [ ] 远端成对 ×20 读数（冷 / 暖分档，见 `tools/local/README.md`「量长帧先分冷暖」）：工具栏出现那一帧的强制布局降到 ≤ 10 ms，点击处理 ≤ 30 ms（暖档）。
- [ ] 117、118、05d、155、131 的逐帧采样用例保持绿；`npm run check` 退出 0。

## Comments

- 2026-11-17 leader 关票：并入集成分支 `dd69569c`。c-shell4：brief 的路径证伪。点击处理那半不成立（focus() 0.5 ms，点击处理 13–32 ms，12 次里 11 次已 ≤ 30 ms）；工具栏出现那帧成立（新子树第一次 getComputedStyle 同步重算 11–32 ms），但把三处强制读挪走后，工具栏自己的强制读降到 0，共享 logo 读几何的耗时等量上涨，帧间隔没改善，源码改动已撤回，只留仪器用例 tests/163-toolbar-first-show-layout.spec.ts。leader 裁定转两张票：169 照官方让工具栏常驻挂载、隐藏态切换（官方 Toolbar 本就常驻）；170 理顺滑入期间每帧先写舞台尺寸、后读 logo 几何的双布局。
